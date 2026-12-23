import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, brl, dateBR, isNum, money, useApp } from '../lib'
import { readStockXlsxFile } from '../../utils/stockXlsxReader'
import { parseStockSpreadsheetRows } from '../../utils/stockSpreadsheetRows'
import { Badge, Empty, Field, Kpi, Modal, Tabs, useToast } from '../components/ui'
import { BuscaDestino, CompraNota, RequisicaoRapida, Saude, opcoesDestino } from './EstoqueNovo'
import { LeitorNota } from './EstoqueNota'
import { Patrimonio, UsoInterno } from './EstoqueInterno'
import Controle from './EstoqueControle'
import './EstoqueVisual.css'
import { casaCodigoCliente } from '../lib/codigoCliente'

// Estoque e Requisições: início, requisições de obra (retirada, devolução, entrada de mercadoria) e contagem/destinos.
// 4/12/2026: o cadastro de itens e a lista de compras foram para Produtos; o controle financeiro, para Relatórios › Estoque.
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const qtdFmt = (v) => (isNum(v) ? (Number.isInteger(v) ? String(v) : v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })) : '')
const busca = (txt, q) => !q.trim() || String(txt || '').toLowerCase().includes(q.trim().toLowerCase())

function ItemPicker({ itens, value, onChange }) {
  const atual = itens.find((i) => i.id === Number(value))
  const [txt, setTxt] = useState(atual ? atual.nome : '')
  useEffect(() => { setTxt(atual ? atual.nome : '') }, [value]) // eslint-disable-line
  return <>
    <input type="text" list="dl-itens-est" value={txt} placeholder="Digite para buscar o item…"
      onChange={(e) => { setTxt(e.target.value); const it = itens.find((i) => i.nome === e.target.value); onChange(it ? it.id : '') }} />
    <datalist id="dl-itens-est">{itens.filter((i) => i.ativo !== 0).map((i) => <option key={i.id} value={i.nome}>{i.codigo || ''} · saldo {qtdFmt(i.saldo)}</option>)}</datalist>
    {atual && <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>Saldo {qtdFmt(atual.saldo)} · custo médio {brl(atual.custo_medio)}</div>}
  </>
}

function DestinoSelect({ opc, value, onChange, vazio = 'Sem vínculo (só baixa o estoque)' }) {
  const inst = opc.projetos.filter((p) => p.tipo === 'Instalação'), man = opc.projetos.filter((p) => p.tipo === 'Manutenção')
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{vazio}</option>
      <optgroup label="Centros internos (DRE no mês da retirada)">{opc.centros.filter((c) => c.ativo !== 0).map((c) => <option key={c.id} value={`centro:${c.id}`}>{c.nome}</option>)}</optgroup>
      <optgroup label="Projetos instalação">{inst.map((p) => <option key={p.valor} value={p.valor}>{p.rotulo}{p.status === 'FINALIZADO' ? ' (finalizado)' : ''}</option>)}</optgroup>
      <optgroup label="Projetos manutenção">{man.map((p) => <option key={p.valor} value={p.valor}>{p.rotulo}{p.status === 'FINALIZADO' ? ' (finalizado)' : ''}</option>)}</optgroup>
    </select>
  )
}


// [estoque-visual-inicio]
// Visual da tela de estoque do zip (banner + cards por categoria com foto e
// saúde do saldo), aplicado sobre os dados atuais da tela v2. Função pura:
// agrupa itens ativos por categoria, soma o valor em estoque e classifica a
// saúde de cada item (urgente: saldo zerado/negativo; atenção: saldo no
// mínimo ou abaixo dele; ok: acima do mínimo).
function fotoCategoriaEstoque(categoria) {
  const v = String(categoria || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  if (v.includes('eletrica') || v.includes('cabo') || v.includes('eletrico')) return 'eletrica'
  if (v.includes('estrutura')) return 'estrutura'
  if (v.includes('modulo') || v.includes('placa')) return 'modulos'
  if (v.includes('epi') || v.includes('seguranca')) return 'epi'
  if (v.includes('limpeza')) return 'limpeza'
  if (v.includes('uniforme')) return 'uniforme'
  if (v.includes('escritorio')) return 'escritorio'
  if (v.includes('carro') || v.includes('veiculo')) return 'carro'
  if (v.includes('copa')) return 'copa'
  return 'diversos'
}
function agruparCategoriasEstoque(itens) {
  const grupos = new Map()
  ;(Array.isArray(itens) ? itens : []).filter((i) => i && i.ativo !== 0).forEach((i) => {
    const categoria = String(i.categoria || '').trim() || 'Sem categoria'
    if (!grupos.has(categoria)) grupos.set(categoria, { categoria, foto: fotoCategoriaEstoque(categoria), itens: 0, valor: 0, ok: 0, atencao: 0, urgente: 0 })
    const g = grupos.get(categoria)
    g.itens += 1
    g.valor += (Number(i.saldo) || 0) * (Number(i.custo_medio) || 0)
    if ((Number(i.saldo) || 0) <= 0) g.urgente += 1
    else if (Number(i.minimo) > 0 && Number(i.saldo) <= Number(i.minimo)) g.atencao += 1
    else g.ok += 1
  })
  return [...grupos.values()]
    .map((g) => ({ ...g, nivel: g.urgente ? 'urgent' : g.atencao ? 'warning' : 'good' }))
    .sort((a, b) => a.categoria.localeCompare(b.categoria, 'pt-BR'))
}
// [estoque-visual-fim]

// Planilha de controle atualizada (aba Base_Estoque): lê o .xlsx no
// navegador, pede a prévia ao servidor e só grava após a confirmação.
// Item fora da planilha é mantido; saldo vira ajuste pela diferença.
function ImportarPlanilhaEstoque({ salvo, compacto = false }) {
  const arquivoRef = useRef(null)
  const [payload, setPayload] = useState(null)
  const [previa, setPrevia] = useState(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState('')
  const fechar = () => { if (!ocupado) { setPayload(null); setPrevia(null); setErro('') } }
  const escolher = async (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setErro(''); setPrevia(null); setPayload(null); setOcupado('lendo')
    try {
      if (!/\.xlsx$/i.test(file.name || '')) {
        throw new Error('Selecione a planilha Excel .xlsx no formato atual, com a aba Base_Estoque.')
      }
      const rows = await readStockXlsxFile(file)
      const dados = parseStockSpreadsheetRows(rows, file.name)
      setPayload(dados)
      setOcupado('previa')
      setPrevia(await api('estoque/importar-planilha/previa', { method: 'POST', body: dados }))
    } catch (e) {
      setErro(e.message || 'Não foi possível ler a planilha.')
      setPayload({ arquivo: file.name, linhas: [] })
    } finally { setOcupado('') }
  }
  const confirmar = async () => {
    if (!payload || !previa?.validas) return
    setErro(''); setOcupado('importando')
    try {
      const r = await api('estoque/importar-planilha', { method: 'POST', body: payload })
      setPayload(null); setPrevia(null)
      salvo(`Planilha importada: ${r.itens_criados} item(ns) novo(s), ${r.itens_atualizados} atualizado(s), ${r.ajustes_saldo} ajuste(s) de saldo. ${r.ausentes_mantidos} item(ns) fora da planilha foram mantidos.`)
    } catch (e) { setErro(e.message || 'Não foi possível importar a planilha.') }
    finally { setOcupado('') }
  }
  const lista = (titulo, itens, render) => itens?.length > 0 && (
    <div style={{ marginTop: 12 }}>
      <h3 style={{ margin: '0 0 6px' }}>{titulo} ({itens.length})</h3>
      <div className="tablewrap" style={{ maxHeight: 220 }}>
        <table className="t"><tbody>{itens.slice(0, 80).map(render)}</tbody></table>
      </div>
      {itens.length > 80 && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Mostrando 80 de {itens.length}.</div>}
    </div>
  )
  return <>
    <input ref={arquivoRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      style={{ display: 'none' }} onChange={escolher} aria-label="Planilha de estoque atualizada" />
    <button type="button" className={'btn gold' + (compacto ? ' sm' : '')} disabled={!!ocupado}
      onClick={() => arquivoRef.current?.click()}>
      {ocupado === 'lendo' || ocupado === 'previa' ? 'Lendo planilha…' : '＋ Adicionar planilha de estoque atualizada'}
    </button>
    {(payload || erro) && (
      <Modal wide title="Adicionar planilha de estoque atualizada" onClose={fechar}
        footer={<>
          <button className="btn" onClick={fechar} disabled={!!ocupado}>Cancelar</button>
          <button className="btn gold" onClick={confirmar} disabled={!!ocupado || !previa?.validas}>
            {ocupado === 'importando' ? 'Importando…' : 'Confirmar importação'}
          </button>
        </>}>
        <div className="sub" style={{ marginBottom: 10 }}>
          Arquivo: <b>{payload?.arquivo || 'planilha de estoque'}</b> · aba Base_Estoque.
          Nada é gravado antes da confirmação. Item que não está na planilha é mantido como está.
        </div>
        {erro && <div className="err" role="alert">{erro}</div>}
        {!previa && !erro && <div className="empty">Lendo a planilha e montando a prévia…</div>}
        {previa && <>
          <div className="grid g4">
            <Kpi label="Itens válidos" value={previa.validas} hint={`${previa.total_linhas} linha(s) na planilha`} />
            <Kpi label="Novos" value={previa.novos} hint="entram no cadastro" />
            <Kpi label="Atualizados" value={previa.atualizados} hint={`${previa.ajustes_saldo} com ajuste de saldo`} />
            <Kpi label="Sem alteração" value={previa.sem_alteracao} hint="já estavam iguais" />
          </div>
          <div className="note info" style={{ marginTop: 12 }}>
            Saldo total da planilha: <b>{qtdFmt(previa.saldo_total_planilha)}</b> · valor pela planilha: <b>{brl(previa.valor_total_planilha)}</b>.
            {previa.aviso_ausentes ? <> {previa.aviso_ausentes}</> : null}
          </div>
          {lista('Divergências e avisos', previa.divergencias, (x, i) => (
            <tr key={i}><td>Linha {x.linha}</td><td>{x.codigo || '—'} · {x.nome}</td><td>{x.detalhe}</td></tr>))}
          {lista('Linhas ignoradas', previa.ignoradas, (x, i) => (
            <tr key={i}><td>Linha {x.linha}</td><td>{x.codigo || '—'} · {x.nome || 'sem item'}</td><td>{x.motivo}</td></tr>))}
          {lista('Itens da planilha', previa.itens, (x) => (
            <tr key={x.linha}>
              <td>{x.codigo || '—'}</td><td>{x.nome}</td><td>{x.situacao}</td>
              <td className="num">{x.saldo_sistema === null ? '—' : qtdFmt(x.saldo_sistema)} → {qtdFmt(x.saldo_planilha)}</td>
              <td className="num">{brl(x.custo_planilha)}</td>
            </tr>))}
          {previa.ausentes_amostra?.length > 0 && lista('Fora da planilha, serão mantidos', previa.ausentes_amostra, (x, i) => (
            <tr key={i}><td>{x.codigo || '—'}</td><td>{x.nome}</td><td className="num">saldo {qtdFmt(x.saldo)}</td></tr>))}
        </>}
      </Modal>)}
  </>
}

// Início: só 3 números, o que precisa de ação e o consumo do mês por projeto. Os detalhes ficam em Análises.
function Inicio({ d, irPara, financeiro, salvo }) {
  const p = d.painel
  const mes = hoje().slice(0, 7)
  const doMes = d.saidas.filter((s) => s.data?.startsWith(mes))
  const porProj = Object.values(doMes.reduce((a, s) => {
    const k = s.destino || 'sem'
    a[k] = a[k] || { nome: s.destino ? s.destino_rotulo : 'Sem projeto ligado', v: 0, n: 0, sem: !s.destino }
    a[k].v += s.valor_liquido ?? s.valor ?? 0; a[k].n += 1; return a
  }, {})).sort((a, b) => b.v - a.v)
  const maxV = Math.max(1, ...porProj.map((x) => x.v))
  const negativos = d.itens.filter((i) => i.ativo !== 0 && i.saldo < 0).length
  const semMes = doMes.filter((s) => !s.destino && !s.interno).length
  const nTipo = (t) => d.itens.filter((i) => i.tipo === t && i.ativo !== 0).length
  const acoes = [
    semMes > 0 && { tom: 'bad', txt: <><b>{semMes} retirada{semMes === 1 ? '' : 's'} deste mês sem projeto</b> · o custo não entra em nenhuma obra</>, btn: 'Ver retiradas', ir: 'saidas' },
    negativos > 0 && { tom: 'bad', txt: <><b>{negativos} itens com saldo negativo</b> · saiu mais do que entrou: precisa de contagem</>, btn: 'Fazer contagem', ir: 'saude' },
    financeiro && p.sem_vinculo.destinos > 0 && { tom: 'info', txt: <><b>{p.sem_vinculo.destinos} destinos antigos sem projeto</b> · {brl(p.sem_vinculo.valor)} fora do custo das obras</>, btn: 'Vincular', ir: 'destinos' },
  ].filter(Boolean)
  const categorias = agruparCategoriasEstoque(d.itens)
  const abrirCategoria = (categoria) => {
    try { localStorage.setItem('filtro_req', JSON.stringify({ cat: categoria === 'Sem categoria' ? '' : categoria })) } catch { /* ok */ }
    irPara('saidas')
  }
  return (
    <div className="grid estv" style={{ gap: 14 }}>
      <header className="estv-hero">
        <span className="estv-eyebrow">Controle operacional</span>
        <h2>Estoque</h2>
        <p>Gerencie materiais, movimentações, níveis mínimos e necessidades de compra em um único lugar.</p>
        {financeiro && <div style={{ marginTop: 12 }}><ImportarPlanilhaEstoque salvo={salvo} /></div>}
      </header>
      <div className="grid g4">
        <Kpi label="Estoque de obra" value={brl(p.valor_total)} hint={`${nTipo('MATERIAL')} produtos que vão para obra`} />
        <Kpi label="Uso interno" value={brl(p.valor_uso_interno)} hint={`${nTipo('USO_INTERNO')} produtos · conta à parte`} />
        <Kpi label="Patrimônio" value={brl(p.valor_patrimonio)} hint={`${nTipo('PATRIMONIO')} produtos · valor de compra, sem depreciação`} />
        <Kpi label="Retiradas no mês" value={brl(p.saidas_mes)} hint={`${doMes.length} retiradas · compras no mês ${brl(p.entradas_mes)}`} />
      </div>
      {categorias.length > 0 && (
        <section className="estv-categorias" aria-labelledby="estv-categorias-titulo">
          <div className="estv-categorias-head">
            <div>
              <span className="estv-eyebrow">Materiais por categoria</span>
              <h2 id="estv-categorias-titulo">Navegue pelo estoque visualmente</h2>
              <p>Selecione uma categoria para ver as retiradas dela e a situação de cada saldo.</p>
            </div>
            <div className="estv-legenda">
              <span className="health-good"><i />Estoque saudável</span>
              <span className="health-warning"><i />Acabando</span>
              <span className="health-urgent"><i />Compra urgente</span>
            </div>
          </div>
          <div className="estv-grade">
            {categorias.map((g) => (
              <button key={g.categoria} type="button" className={'estv-card health-' + g.nivel} onClick={() => abrirCategoria(g.categoria)}
                aria-label={`Ver retiradas da categoria ${g.categoria}`}>
                <span className={'estv-foto estv-foto-' + g.foto} aria-hidden="true" />
                <span className="estv-veu" aria-hidden="true" />
                <span className="estv-conteudo">
                  <span className="estv-kicker">{g.itens} item(ns)</span>
                  <strong>{g.categoria}</strong>
                  <span className="estv-valor">{brl(g.valor)}</span>
                  <span className="estv-saude"><i />{g.ok} ok · {g.atencao} atenção · {g.urgente} urgente</span>
                </span>
              </button>))}
          </div>
        </section>)}
      <div className="card est-acoes"><h2>O que precisa de atenção</h2>
        {acoes.length === 0 ? <div className="muted">Tudo em dia.</div> : acoes.map((a) => (
          <div key={a.ir} className={'est-acao ' + a.tom}><span className="est-ponto" /><span className="est-txt">{a.txt}</span>
            <button className="btn sm" onClick={() => {
              // retiradas sem projeto: já abre a lista filtrada neste mês
              if (a.ir === 'saidas') { try { localStorage.setItem('filtro_req', JSON.stringify({ dest: 'sem', de: mes + '-01', ate: '' })) } catch { /* ok */ } }
              irPara(a.ir)
            }}>{a.btn} →</button></div>))}
      </div>
      <div className="card"><h2>Consumo do mês por projeto</h2>
        <div className="sub">Retiradas de {MESES[Number(mes.slice(5)) - 1]}, já descontadas as devoluções</div>
        {porProj.length === 0 ? <div className="muted">Nenhuma retirada neste mês.</div> : porProj.slice(0, 8).map((x) => (
          <div key={x.nome} className="est-barra">
            <div className="est-barra-top"><span className={x.sem ? 'muted' : ''}>{x.nome}</span><span className="num">{brl(x.v)}</span></div>
            <div className="est-barra-fundo"><div className={'est-barra-v' + (x.sem ? ' sem' : '')} style={{ width: `${(x.v / maxV) * 100}%` }} /></div>
          </div>))}
        {porProj.length > 8 && <button className="link" style={{ marginTop: 8 }} onClick={() => irPara('saidas')}>Ver todas as retiradas do mês</button>}
      </div>
    </div>
  )
}
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']

// ---- pesquisa: várias palavras (todas precisam aparecer), sem diferença de acento e maiúscula
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const casa = (campos, q) => { const t = semAcento(q).split(/\s+/).filter(Boolean); if (!t.length) return true; const alvo = semAcento(campos.join(' ')); return t.every((w) => alvo.includes(w)) }
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
function Periodo({ de, ate, onChange }) {
  const atalho = (k) => {
    const h = new Date()
    if (k === 'mes') return onChange(ymd(new Date(h.getFullYear(), h.getMonth(), 1)), ymd(new Date(h.getFullYear(), h.getMonth() + 1, 0)))
    if (k === 'ant') return onChange(ymd(new Date(h.getFullYear(), h.getMonth() - 1, 1)), ymd(new Date(h.getFullYear(), h.getMonth(), 0)))
    if (k === '30') return onChange(ymd(new Date(h.getFullYear(), h.getMonth(), h.getDate() - 30)), ymd(h))
    onChange('', '')
  }
  return <span className="row" style={{ gap: 4 }}>
    <input type="date" value={de} onChange={(e) => onChange(e.target.value, ate)} aria-label="De" />
    <span className="muted">até</span>
    <input type="date" value={ate} onChange={(e) => onChange(de, e.target.value)} aria-label="Até" />
    <button className="btn sm" onClick={() => atalho('mes')}>Este mês</button><button className="btn sm" onClick={() => atalho('ant')}>Mês passado</button>
    <button className="btn sm" onClick={() => atalho('30')}>30 dias</button>{(de || ate) && <button className="btn sm" onClick={() => atalho('')}>Tudo</button>}
  </span>
}

function DevolverModal({ s, onClose, salvo }) {
  const resta = Math.round((s.qtd - (s.devolvido || 0)) * 1000) / 1000
  const [d, setD] = useState({ qtd: resta, data: hoje(), quem: '', obs: '' }), [erro, setErro] = useState('')
  async function ok() {
    try { await api('estoque/devolucoes', { method: 'POST', body: { saida_id: s.id, ...d } }); onClose(); salvo(`Devolução de ${qtdFmt(Number(d.qtd))} × ${s.item} registrada.`) } catch (e) { setErro(e.message) }
  }
  return <Modal title={`Devolver · ${s.item}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={!(Number(d.qtd) > 0)} onClick={ok}>Registrar devolução</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="muted">Retirado em {dateBR(s.data)} por {s.quem || '—'} · {qtdFmt(s.qtd)} un. para {s.destino_rotulo || s.destino_texto || 'sem vínculo'}{s.devolvido ? ` · já devolvido ${qtdFmt(s.devolvido)}` : ''}. O material volta ao estoque pelo mesmo custo ({brl(s.custo_unit)}) e o valor sai do projeto/centro.</div>
    <div className="fields">
      <Field label={`Quantidade devolvida (máx. ${qtdFmt(resta)})`}><input type="number" step="any" value={d.qtd} onChange={(e) => setD({ ...d, qtd: e.target.value })} />
        <div className="row" style={{ gap: 6, marginTop: 4 }}><button className="btn sm" onClick={() => setD({ ...d, qtd: resta })}>Tudo ({qtdFmt(resta)})</button>{resta >= 2 && <button className="btn sm" onClick={() => setD({ ...d, qtd: Math.floor(resta / 2) })}>Metade</button>}</div></Field>
      <Field label="Data da devolução"><input type="date" value={d.data} onChange={(e) => setD({ ...d, data: e.target.value })} /></Field>
      <Field label="Quem devolveu"><input value={d.quem} onChange={(e) => setD({ ...d, quem: e.target.value })} /></Field>
      <Field label="Observação"><input value={d.obs} onChange={(e) => setD({ ...d, obs: e.target.value })} /></Field>
    </div>
    {Number(d.qtd) > 0 && <div className="muted">Valor que sai do destino: {brl(Number(d.qtd) * s.custo_unit)}</div>}
  </Modal>
}

function Requisicoes({ itens, opc, saidas, pessoas, salvo, financeiro }) {
  const [f, setF] = useState(() => { try { return JSON.parse(localStorage.getItem('filtro_req')) || {} } catch { return {} } })
  const setFiltro = (n) => { const x = { ...f, ...n }; setF(x); try { localStorage.setItem('filtro_req', JSON.stringify(x)) } catch { /* ok */ } }
  const q = f.q || '', de = f.de || '', ate = f.ate || '', fDest = f.dest || '', fCat = f.cat || '', fOrig = f.orig || ''
  const vazio = () => ({ data: hoje(), quem: '', item_id: '', qtd: '', destino: '', obs: '' })
  const [nova, setNova] = useState(vazio()), [ed, setEd] = useState(null), [dev, setDev] = useState(null), [erro, setErro] = useState(''), [erroEd, setErroEd] = useState('')
  const [abrirNova, setAbrirNova] = useState(false)
  const itemDe = (id) => itens.find((i) => i.id === Number(id))
  const catDe = useMemo(() => Object.fromEntries(itens.map((i) => [i.id, i.categoria || ''])), [itens])
  async function lancar() {
    const it = itemDe(nova.item_id)
    if (it && Number(nova.qtd) > it.saldo && !window.confirm(`O saldo de "${it.nome}" é ${qtdFmt(it.saldo)} e a retirada é de ${nova.qtd}. O estoque vai ficar negativo. Lançar assim mesmo?`)) return
    try { await api('estoque/saidas', { method: 'POST', body: { ...nova, confirmar_negativo: !!(it && Number(nova.qtd) > it.saldo) } }); setNova({ ...vazio(), data: nova.data, quem: nova.quem, destino: nova.destino }); setErro(''); salvo('Requisição lançada.') } catch (e) { setErro(e.message) }
  }
  async function salvarEd() {
    try { await api(`estoque/saidas/${ed.id}`, { method: 'PUT', body: ed }); setEd(null); setErroEd(''); salvo('Requisição alterada.') }
    catch (e) {
      if (/saldo negativo/i.test(e.message) && window.confirm(e.message + '\n\nSalvar assim mesmo?')) {
        try { await api(`estoque/saidas/${ed.id}`, { method: 'PUT', body: { ...ed, confirmar_negativo: true } }); setEd(null); setErroEd(''); salvo('Requisição alterada.') }
        catch (e2) { setErroEd(e2.message) }
      } else setErroEd(e.message)
    }
  }
  async function excluir() {
    if (!window.confirm(`Excluir esta requisição${ed.devolvido ? ' e as devoluções dela' : ''}? O item volta para o estoque.`)) return
    try { await api(`estoque/saidas/${ed.id}`, { method: 'DELETE' }); setEd(null); salvo('Requisição excluída.') } catch (e) { setErroEd(e.message) }
  }
  async function excluirDev(x) {
    if (!window.confirm(`Desfazer a devolução de ${qtdFmt(x.qtd)} em ${dateBR(x.data)}?`)) return
    try { await api(`estoque/devolucoes/${x.id}`, { method: 'DELETE' }); setEd(null); salvo('Devolução desfeita.') } catch (e) { setErroEd(e.message) }
  }
  const lista = saidas.filter((s) => (casaCodigoCliente(q, s) || casa([s.item, s.item_codigo, s.quem, s.destino_texto, s.destino_rotulo, s.cliente_codigo, s.obs, dateBR(s.data), catDe[s.item_id]], q))
    && (!de || s.data >= de) && (!ate || s.data <= ate)
    && (!fDest || (fDest === 'sem' ? !s.destino : fDest === 'dev' ? s.devolvido > 0 : s.destino === fDest))
    && (!fCat || catDe[s.item_id] === fCat) && (!fOrig || s.origem === fOrig))
  const tot = lista.reduce((a, s) => ({ v: a.v + (s.valor || 0), d: a.d + (s.valor - s.valor_liquido || 0), l: a.l + (s.valor_liquido || 0) }), { v: 0, d: 0, l: 0 })
  const filtros = q || de || ate || fDest || fCat || fOrig
  const it = itemDe(nova.item_id)
  return <>
    <RequisicaoRapida itens={itens} opc={opc} saidas={saidas} pessoas={pessoas} salvo={salvo} />
    <div className="card filtros" style={{ marginBottom: 10 }}>
      <div className="row">
        <input type="search" placeholder="Pesquisar: item, código, projeto, cliente, ID L001, pessoa, data…" value={q} onChange={(e) => setFiltro({ q: e.target.value })} style={{ flex: '1 1 320px' }} autoFocus />
        <Periodo de={de} ate={ate} onChange={(a, b) => setFiltro({ de: a, ate: b })} />
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <span style={{ maxWidth: 320 }}><DestinoSelect opc={opc} value={['sem', 'dev'].includes(fDest) ? '' : fDest} onChange={(v) => setFiltro({ dest: v })} vazio="Todos os destinos" /></span>
        <select value={fCat} onChange={(e) => setFiltro({ cat: e.target.value })}><option value="">Todas as categorias</option>{opc.categorias.map((c) => <option key={c}>{c}</option>)}</select>
        <select value={fOrig} onChange={(e) => setFiltro({ orig: e.target.value })}><option value="">Planilha e sistema</option><option value="planilha">Só da planilha</option><option value="sistema">Só lançadas no sistema</option></select>
        <button className={'btn sm' + (fDest === 'sem' ? ' on' : '')} onClick={() => setFiltro({ dest: fDest === 'sem' ? '' : 'sem' })}>Sem vínculo</button>
        <button className={'btn sm' + (fDest === 'dev' ? ' on' : '')} onClick={() => setFiltro({ dest: fDest === 'dev' ? '' : 'dev' })}>Com devolução</button>
        {filtros && <button className="btn sm" onClick={() => { setF({}); try { localStorage.removeItem('filtro_req') } catch { /* ok */ } }}>Limpar filtros</button>}
        <span className="spacer" /><span className="muted">{lista.length} requisições · retirado {brl(tot.v)}{tot.d > 0.004 ? ` · devolvido ${brl(tot.d)} · líquido ${brl(tot.l)}` : ''}</span>
      </div>
    </div>
    <div className="tablewrap big"><table className="t"><thead><tr><th>Data</th><th>Quem</th><th>Item</th><th className="num">Qtd</th><th className="num">Custo do dia</th><th className="num">Valor</th><th>Centro de custo</th><th>Origem</th><th /></tr></thead><tbody>
      {lista.slice(0, 1500).map((s) => <tr key={s.id} className="click" onClick={() => setEd({ ...s })}>
        <td>{dateBR(s.data)}</td><td>{s.quem}</td><td style={{ maxWidth: 320 }}>{s.item}</td>
        <td className="num">{qtdFmt(s.qtd)}{s.devolvido > 0 && <div className="dev-tag">−{qtdFmt(s.devolvido)} devolv.</div>}</td>
        <td className="num">{money(s.custo_unit)}</td><td className="num">{s.devolvido > 0 ? <><s className="muted">{money(s.valor)}</s><br />{money(s.valor_liquido)}</> : money(s.valor)}</td>
        <td>{s.destino ? s.destino_rotulo : <span className="muted">sem vínculo · {s.destino_texto || '—'}</span>}</td>
        <td><span className="muted">{s.origem === 'planilha' ? 'planilha' : 'sistema'}</span></td>
        <td onClick={(e) => e.stopPropagation()}>{s.nfe ? <Badge tone="info">venda NF-e</Badge> : s.devolvido < s.qtd ? <button className="btn sm" onClick={() => setDev(s)}>Devolver</button> : <Badge tone="info">devolvido</Badge>}</td></tr>)}
      {lista.length === 0 && <tr><td colSpan={9} className="muted" style={{ padding: 14 }}>Nenhuma requisição encontrada{filtros ? ' com esses filtros' : ''}.</td></tr>}
    </tbody></table></div>
    {lista.length > 1500 && <div className="muted" style={{ marginTop: 6 }}>Mostrando as 1.500 mais recentes: refine a pesquisa para ver as demais.</div>}
    {dev && <DevolverModal s={dev} onClose={() => setDev(null)} salvo={salvo} />}
    {ed && <Modal title="Requisição" onClose={() => { setEd(null); setErroEd('') }}
      footer={(ed.nfe && !financeiro) ? <button className="btn" onClick={() => setEd(null)}>Fechar</button> : <><button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>
        {ed.devolvido < ed.qtd && <button className="btn" onClick={() => { setDev(ed); setEd(null) }}>Devolver…</button>}
        <button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={salvarEd}>Salvar</button></>}>
      {ed.nfe && <div className="note info">Baixa de uma NF-e de venda (Fiscal). {financeiro ? 'Se a venda for cancelada no Fiscal, o material volta sozinho para o estoque.' : 'Só o financeiro altera esta saída.'}</div>}
      {erroEd && <div className="err">{erroEd}</div>}
      {ed.origem === 'planilha' && <div className="note warn">Veio da planilha: ao adicionar a planilha atualizada no Início do Estoque, o saldo é ajustado pela diferença (as devoluções são mantidas). Para mudar o destino de vez, use a aba Destinos.</div>}
      <div className="fields">
        <Field label="Data"><input type="date" value={ed.data} onChange={(e) => setEd({ ...ed, data: e.target.value })} /></Field>
        <Field label="Quem retirou"><input value={ed.quem || ''} onChange={(e) => setEd({ ...ed, quem: e.target.value })} /></Field>
        <Field label="Item"><ItemPicker itens={itens} value={ed.item_id} onChange={(v) => setEd({ ...ed, item_id: v })} /></Field>
        <Field label="Quantidade"><input type="number" step="any" value={ed.qtd} onChange={(e) => setEd({ ...ed, qtd: e.target.value })} /></Field>
        <Field label="Centro de custo"><DestinoSelect opc={opc} value={ed.destino} onChange={(v) => setEd({ ...ed, destino: v })} /></Field>
        <Field label="Observação"><input value={ed.obs || ''} onChange={(e) => setEd({ ...ed, obs: e.target.value })} /></Field>
      </div>
      <div className="muted">Texto original do destino: {ed.destino_texto || '—'} · custo do dia {brl(ed.custo_unit)} (fica fixo se data e item não mudarem)</div>
      {ed.devolucoes?.length > 0 && <div className="fgrp"><h4>Devoluções</h4>
        <table className="t"><tbody>{ed.devolucoes.map((x) => <tr key={x.id}><td>{dateBR(x.data)}</td><td className="num">{qtdFmt(x.qtd)} un.</td><td className="num">{brl(x.qtd * ed.custo_unit)}</td><td>{x.quem}</td><td className="muted">{x.obs}</td>
          <td><button className="btn sm danger" onClick={() => excluirDev(x)}>Desfazer</button></td></tr>)}</tbody></table></div>}
    </Modal>}
  </>
}

// 4/12/2026: devolução pelo projeto: escolhe o projeto, aparecem os produtos que ainda podem voltar e se informa a
// quantidade de cada um (o servidor reparte pelas retiradas, das mais recentes para as mais antigas)
function Devolucoes({ saidas, opc, pessoas, salvo }) {
  const [destino, setDestino] = useState(''), [qtd, setQtd] = useState({}), [f, setF] = useState({ data: hoje(), quem: '', obs: '' })
  const [erro, setErro] = useState(''), [busy, setBusy] = useState(false), [q, setQ] = useState(''), [per, setPer] = useState(['', ''])
  const comSaldo = useMemo(() => {
    const m = {}
    saidas.forEach((s) => { if (s.destino && !s.nfe && s.qtd - (s.devolvido || 0) > 1e-9) { m[s.destino] = (m[s.destino] || 0) + (s.qtd - (s.devolvido || 0)) * (s.custo_unit || 0) } })
    return m
  }, [saidas])
  const opcoes = useMemo(() => opcoesDestino(opc).filter((o) => comSaldo[o.valor]), [opc, comSaldo])
  const produtos = useMemo(() => Object.values(saidas.filter((s) => s.destino === destino && !s.nfe).reduce((a, s) => {
    const x = a[s.item_id] = a[s.item_id] || { item_id: s.item_id, nome: s.item, codigo: s.item_codigo, retirado: 0, devolvido: 0, custo: 0 }
    x.retirado += s.qtd; x.devolvido += s.devolvido || 0; x.custo += (s.qtd - (s.devolvido || 0)) * (s.custo_unit || 0); return a
  }, {})).map((x) => ({ ...x, pode: Math.round((x.retirado - x.devolvido) * 1000) / 1000 })).filter((x) => x.pode > 0).sort((a, b) => a.nome.localeCompare(b.nome)), [saidas, destino])
  const marcados = produtos.filter((p) => Number(qtd[p.item_id]) > 0)
  const valor = marcados.reduce((a, p) => a + Number(qtd[p.item_id]) * (p.custo / p.pode), 0)
  const passou = marcados.filter((p) => Number(qtd[p.item_id]) > p.pode + 1e-9)
  async function registrar() {
    if (!f.quem.trim()) return setErro('Informe quem devolveu.')
    setBusy(true)
    try {
      const r = await api('estoque/devolucoes-lote', { method: 'POST', body: { destino, ...f, itens: marcados.map((p) => ({ item_id: p.item_id, qtd: Number(qtd[p.item_id]) })) } })
      setQtd({}); setErro(''); salvo(`Devolução registrada: ${marcados.length} produto(s), ${brl(r.valor)} saíram do custo do projeto.`)
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  const feitas = saidas.flatMap((s) => (s.devolucoes || []).map((x) => ({ ...x, s })))
    .filter((x) => casa([x.s.item, x.s.item_codigo, x.quem, x.s.destino_rotulo, x.s.destino_texto, x.obs, dateBR(x.data)], q) && (!per[0] || x.data >= per[0]) && (!per[1] || x.data <= per[1]))
    .sort((a, b) => (a.data < b.data ? 1 : -1))
  async function desfazer(x) {
    if (!window.confirm(`Desfazer a devolução de ${qtdFmt(x.qtd)} × ${x.s.item} em ${dateBR(x.data)}?`)) return
    try { await api(`estoque/devolucoes/${x.id}`, { method: 'DELETE' }); salvo('Devolução desfeita.') } catch (e) { setErro(e.message) }
  }
  return <>
    <div className="card" style={{ marginBottom: 12 }}>
      <h2>Nova devolução</h2><div className="sub">Escolha o projeto: aparecem os produtos que saíram para ele. Informe a quantidade que voltou de cada um; o material volta ao estoque pelo mesmo custo e o valor sai do projeto.</div>
      {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
      <Field label="Projeto ou centro de custo"><BuscaDestino opcoes={opcoes} value={destino} onChange={(v) => { setDestino(v); setQtd({}); setErro('') }} extra={(o) => `${o.grupo} · ${brl(comSaldo[o.valor])} na obra`} /></Field>
      {destino && <>
        <div className="tablewrap" style={{ marginTop: 10, maxHeight: 380 }}><table className="t"><thead><tr><th>Produto</th><th className="num">Retirado</th><th className="num">Já devolvido</th><th className="num">Pode voltar</th><th className="num">Volta agora</th><th /></tr></thead><tbody>
          {produtos.map((p) => <tr key={p.item_id}><td>{p.nome}<div className="muted" style={{ fontSize: 11.5 }}>{p.codigo}</div></td><td className="num">{qtdFmt(p.retirado)}</td><td className="num">{p.devolvido ? qtdFmt(p.devolvido) : ''}</td><td className="num">{qtdFmt(p.pode)}</td>
            <td className="num"><input type="number" min="0" step="any" value={qtd[p.item_id] ?? ''} onChange={(e) => setQtd({ ...qtd, [p.item_id]: e.target.value })} style={{ width: 84, textAlign: 'right' }} aria-label={`Quantidade devolvida de ${p.nome}`} /></td>
            <td><button className="btn sm" onClick={() => setQtd({ ...qtd, [p.item_id]: p.pode })}>Tudo</button></td></tr>)}
          {produtos.length === 0 && <tr><td colSpan={6} className="muted" style={{ padding: 12 }}>Nada a devolver deste projeto.</td></tr>}
        </tbody></table></div>
        <div className="fields" style={{ marginTop: 10 }}>
          <Field label="Data da devolução"><input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
          <Field label="Quem devolveu *"><input value={f.quem} onChange={(e) => setF({ ...f, quem: e.target.value })} list="dl-quem-dev" /><datalist id="dl-quem-dev">{pessoas.map((n) => <option key={n}>{n}</option>)}</datalist></Field>
          <Field label="Observação"><input value={f.obs} onChange={(e) => setF({ ...f, obs: e.target.value })} /></Field>
        </div>
        {passou.length > 0 && <div className="err" style={{ marginTop: 8 }}>Mais do que pode voltar: {passou.map((p) => p.nome).join(', ')}.</div>}
        <div className="row" style={{ marginTop: 10 }}><b>{marcados.length} produto(s) · {brl(valor)} saem do projeto</b><span className="spacer" />
          <button className="btn gold" disabled={busy || !marcados.length || passou.length > 0} onClick={registrar}>Registrar devolução</button></div>
      </>}
    </div>
    <div className="card filtros" style={{ marginBottom: 10 }}><div className="row">
      <input type="search" placeholder="Pesquisar devoluções…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 300px' }} />
      <Periodo de={per[0]} ate={per[1]} onChange={(a, b) => setPer([a, b])} />
      <span className="spacer" /><span className="muted">{feitas.length} devoluções · {brl(feitas.reduce((a, x) => a + x.qtd * (x.s.custo_unit || 0), 0))}</span></div></div>
    <div className="tablewrap big"><table className="t"><thead><tr><th>Data</th><th>Item</th><th className="num">Qtd</th><th className="num">Valor</th><th>Voltou de</th><th>Quem devolveu</th><th>Obs.</th><th /></tr></thead><tbody>
      {feitas.map((x) => <tr key={x.id}><td>{dateBR(x.data)}</td><td style={{ maxWidth: 320 }}>{x.s.item}</td><td className="num">{qtdFmt(x.qtd)}</td><td className="num">{money(x.qtd * (x.s.custo_unit || 0))}</td>
        <td>{x.s.destino_rotulo || x.s.destino_texto || '—'}<div className="muted" style={{ fontSize: 11.5 }}>retirado em {dateBR(x.s.data)}</div></td><td>{x.quem}</td><td className="muted">{x.obs}</td>
        <td><button className="btn sm danger" onClick={() => desfazer(x)}>Desfazer</button></td></tr>)}
      {feitas.length === 0 && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>Nenhuma devolução encontrada.</td></tr>}
    </tbody></table></div>
  </>
}

function Entradas({ itens, opc, entradas, salvo, inicial, limparInicial, financeiro }) {
  const vazio = () => ({ data: hoje(), fornecedor: '', nf: '', item_id: '', qtd: '', preco_unit: '' })
  const [nova, setNova] = useState(vazio()), [erro, setErro] = useState(''), [q, setQ] = useState(''), [per, setPer] = useState(['', ''])
  async function lancar() {
    try { await api('estoque/entradas', { method: 'POST', body: nova }); setNova({ ...vazio(), data: nova.data, fornecedor: nova.fornecedor, nf: nova.nf }); setErro(''); salvo('Compra lançada.') } catch (e) { setErro(e.message) }
  }
  async function excluir(e) {
    if (!window.confirm(`Excluir a compra de ${qtdFmt(e.qtd)} × ${e.item}?`)) return
    try { await api(`estoque/entradas/${e.id}`, { method: 'DELETE' }); salvo('Compra excluída.') } catch (err) { setErro(err.message) }
  }
  const lista = entradas.filter((e) => casa([e.item, e.item_codigo, e.fornecedor, e.nf, dateBR(e.data)], q) && (!per[0] || e.data >= per[0]) && (!per[1] || e.data <= per[1]))
  return <>
    <LeitorNota itens={itens} opc={opc} salvo={salvo} />
    <CompraNota key={inicial ? 'rep' : 'livre'} itens={itens} entradas={entradas} salvo={salvo} inicial={inicial} limparInicial={limparInicial} />
    <div className="card filtros" style={{ marginBottom: 10 }}><div className="row">
      <input type="search" placeholder="Pesquisar: item, código, fornecedor, NF, data…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 300px' }} />
      <Periodo de={per[0]} ate={per[1]} onChange={(a, b) => setPer([a, b])} />
      <span className="spacer" /><span className="muted">{lista.length} compras · {brl(lista.reduce((a, e) => a + (e.valor || 0), 0))}</span></div></div>
    <div className="tablewrap big"><table className="t"><thead><tr><th>Data</th><th>Fornecedor</th><th>NF</th><th>Item</th><th className="num">Qtd</th><th className="num">Preço un.</th><th className="num">Total</th><th>Origem</th><th /></tr></thead><tbody>
      {lista.map((e) => <tr key={e.id}><td>{dateBR(e.data)}</td><td>{e.fornecedor}</td><td>{e.nf}</td><td style={{ maxWidth: 320 }}>{e.item}</td><td className="num">{qtdFmt(e.qtd)}</td>
        <td className="num">{money(e.preco_unit)}</td><td className="num">{money(e.valor)}</td><td className="muted">{e.origem === 'planilha' ? 'planilha' : 'sistema'}</td>
        <td>{e.origem !== 'planilha' && (financeiro || !e.nf_id) && <button className="btn sm danger" onClick={() => excluir(e)}>Excluir</button>}{!financeiro && e.nf_id && <span className="muted" style={{ fontSize: 11.5 }}>nota de compra</span>}</td></tr>)}
      {lista.length === 0 && <tr><td colSpan={9} className="muted" style={{ padding: 14 }}>Nenhuma compra encontrada.</td></tr>}
    </tbody></table></div>
  </>
}

function Destinos({ destinos, opc, salvo }) {
  const [so, setSo] = useState(true), [q, setQ] = useState('')
  async function vincular(lista, msg) {
    try { await api('estoque/destinos', { method: 'PUT', body: { lista } }); salvo(msg) } catch (e) { window.alert(e.message) }
  }
  const lista = destinos.filter((d) => (!so || !d.vinculado) && casa([d.texto, d.rotulo], q))
  const fortes = destinos.filter((d) => !d.vinculado && d.sugestao?.forte)
  return <>
    <div className="note info" style={{ marginBottom: 10 }}>Cada texto de destino da planilha (coluna Projeto/Obra) pode ser ligado a um projeto ou a um centro interno. O vínculo vale para todas as requisições com esse texto e para as próximas atualizações da planilha. O sistema sugere o projeto pelo <b>número</b> (mesmo com prefixo ou mês diferentes) e pelo <b>nome do cliente</b>. Sem vínculo, a requisição só baixa o estoque.</div>
    <div className="row" style={{ marginBottom: 10 }}>
      <input type="search" placeholder="Pesquisar destino…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={so} onChange={(e) => setSo(e.target.checked)} /> Só os sem vínculo</label>
      {fortes.length > 0 && <button className="btn gold" onClick={() => window.confirm(`Aplicar ${fortes.length} sugestões fortes?\n\n` + fortes.map((d) => `${d.texto} → ${d.sugestao.candidatos[0].rotulo}`).join('\n'))
        && vincular(fortes.map((d) => ({ chave: d.chave, destino: d.sugestao.candidatos[0].destino })), `${fortes.length} destinos vinculados pelas sugestões.`)}>Aplicar {fortes.length} sugestões fortes</button>}
      <span className="spacer" /><span className="muted">{lista.length} destinos · {brl(lista.reduce((a, d) => a + d.valor, 0))}</span></div>
    {lista.length === 0 ? <div className="card"><Empty title="Tudo vinculado">Todas as requisições têm projeto ou centro interno.</Empty></div> :
      <div className="tablewrap big"><table className="t"><thead><tr><th>Texto do destino</th><th className="num">Retiradas</th><th className="num">Valor</th><th>Sugestão</th><th>Vincular a</th></tr></thead><tbody>
        {lista.map((d) => { const c = d.sugestao?.candidatos || []
          return <tr key={d.chave}><td>{d.texto}</td><td className="num">{d.qtd}</td><td className="num">{money(d.valor)}</td>
            <td className="resumo" style={{ minWidth: 260 }}>{d.vinculado ? <span className="muted">vinculado</span> : c.length ? c.slice(0, 3).map((x, i) => (
              <div key={x.destino} className="sug"><Badge tone={i === 0 && d.sugestao.forte ? 'ok' : ''}>{i === 0 && d.sugestao.forte ? 'forte' : 'possível'}</Badge> {x.rotulo}
                <div className="muted" style={{ fontSize: 11.5 }}>{x.motivo} <button className="link" onClick={() => vincular([{ chave: d.chave, destino: x.destino }], `“${d.texto}” vinculado a ${x.rotulo}.`)}>usar</button></div></div>))
              : <span className="muted">nenhum projeto parecido cadastrado</span>}</td>
            <td style={{ overflow: 'visible' }}><DestinoSelect opc={opc} value={d.destino} onChange={(v) => vincular([{ chave: d.chave, destino: v }], v ? 'Destino vinculado: as requisições foram recalculadas.' : 'Vínculo removido.')} vazio="— sem vínculo —" /></td></tr>
        })}
      </tbody></table></div>}
  </>
}
function Centros({ opc, salvo, financeiro }) {
  const [ed, setEd] = useState(null), [erro, setErro] = useState('')
  const linhas = opc.plano.filter((p) => /Custos de instalação|Despesas administrativas|Despesas comerciais|CMV/.test(p.grupo))
  async function salvar() {
    try { if (ed.id) await api(`estoque/centros/${ed.id}`, { method: 'PUT', body: ed }); else await api('estoque/centros', { method: 'POST', body: ed }); setEd(null); setErro(''); salvo('Centro salvo.') } catch (e) { setErro(e.message) }
  }
  return <>
    <div className="row" style={{ marginBottom: 10 }}><div className="muted">Destinos que não são projeto. A requisição entra na DRE na linha escolhida, no mês da retirada, na empresa do centro.</div><span className="spacer" />
      {financeiro ? <button className="btn gold" onClick={() => setEd({ empresa: 'ILUMINAR', ativo: 1 })}>+ Novo centro</button> : <span className="muted" style={{ fontSize: 12 }}>Criar e alterar centros é com o financeiro.</span>}</div>
    <div className="tablewrap"><table className="t"><thead><tr><th>Centro</th><th>Linha da DRE</th><th>Empresa</th><th>Situação</th></tr></thead><tbody>
      {opc.centros.map((c) => <tr key={c.id} className={financeiro ? 'click' : ''} onClick={() => financeiro && setEd({ ...c })}><td>{c.nome}</td><td>{c.codigo_dre ? `${c.codigo_dre} · ${c.linha_dre}` : <span className="muted">fora da DRE</span>}</td><td>{c.empresa}</td><td>{c.ativo === 0 ? 'desativado' : 'ativo'}</td></tr>)}
    </tbody></table></div>
    {ed && <Modal title={ed.id ? 'Editar centro interno' : 'Novo centro interno'} onClose={() => setEd(null)}
      footer={<><button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
      {erro && <div className="err">{erro}</div>}
      <div className="fields">
        <Field label="Nome *"><input value={ed.nome || ''} onChange={(e) => setEd({ ...ed, nome: e.target.value })} /></Field>
        <Field label="Linha da DRE"><select value={ed.codigo_dre || ''} onChange={(e) => setEd({ ...ed, codigo_dre: e.target.value })}><option value="">(fora da DRE)</option>{linhas.map((p) => <option key={p.codigo} value={p.codigo}>{p.codigo} · {p.nome}</option>)}</select></Field>
        <Field label="Empresa"><select value={ed.empresa || 'ILUMINAR'} onChange={(e) => setEd({ ...ed, empresa: e.target.value })}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
        <Field label="Situação"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={ed.ativo !== 0} onChange={(e) => setEd({ ...ed, ativo: e.target.checked ? 1 : 0 })} /> Ativo</label></Field>
      </div>
    </Modal>}
  </>
}

// telas que saíram daqui (4/12/2026): os links antigos levam para Produtos ou para Relatórios › Estoque
export function irEstoque(go, a) {
  try {
    if (a === 'reposicao') { localStorage.setItem('aba_produtos', 'compras'); return go('produtos') }
    if (a === 'itens') { localStorage.setItem('aba_produtos', 'cadastro'); return go('produtos') }
    if (a === 'controle') return go('estoque_controle')
    localStorage.setItem('aba_estoque', a)
  } catch { /* ok */ }
  go('estoque')
}

// Relatórios › Estoque: o controle financeiro do estoque (indicadores, compras e teto, perdas, pendências)
export function EstoqueRelatorio() {
  const { refreshKey, bump, go } = useApp()
  const [itens, setItens] = useState(null), [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  useEffect(() => { api('estoque/itens').then(setItens).catch((e) => setErro(e.message)) }, [refreshKey])
  if (erro) return <div className="err">{erro}</div>
  if (!itens) return <div className="empty">Carregando…</div>
  return <div><Controle itens={itens} irPara={(a) => irEstoque(go, a)} avisar={(m) => { setToast(m); bump() }} />{toast}</div>
}

export default function Estoque() {
  const { refreshKey, bump, go, meta } = useApp()
  const [aba, setAba] = useState(() => { try { return localStorage.getItem('aba_estoque') || 'painel' } catch { return 'painel' } })
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  // lista vinda de um pedido de compra (Produtos) para dar entrada da mercadoria
  const [nota, setNota] = useState(() => { try { const n = JSON.parse(sessionStorage.getItem('estoque_nota_inicial')); sessionStorage.removeItem('estoque_nota_inicial'); return n } catch { return null } })
  const carregar = useCallback(() => Promise.all(['painel', 'itens', 'saidas', 'entradas', 'destinos', 'opcoes', 'reposicao', 'nf/fila', 'pessoas'].map((k) => (k === 'nf/fila' || k === 'pessoas' ? api('estoque/' + k).catch(() => []) : api('estoque/' + k))))
    .then(([painel, itens, saidas, entradas, destinos, opcoes, reposicao, fila, pessoas]) => { setD({ painel, itens, saidas, entradas, destinos, opcoes, reposicao, fila, pessoas }); setErro('') })
    .catch((e) => setErro(e.message)), [])
  useEffect(() => { carregar() }, [carregar, refreshKey])
  const irPara = (a) => { if (['reposicao', 'itens', 'controle'].includes(a)) return irEstoque(go, a); setAba(a); try { localStorage.setItem('aba_estoque', a) } catch { /* ok */ } }
  const salvo = (msg) => { setToast(msg); carregar(); bump() }
  const semV = useMemo(() => (d ? d.destinos.filter((x) => !x.vinculado).length : 0), [d])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const financeiro = meta.papel !== 'operador'
  // 4/12/2026: Início, Requisições Obras (retirada, devolução, entrada de mercadoria) e Contagem e destinos.
  // Itens e lista de compras foram para Produtos; o controle financeiro, para Relatórios › Estoque.
  const nDev = d.saidas.reduce((a, s) => a + (s.devolucoes?.length || 0), 0)
  const grupos = [
    ['inicio', 'Início', [['painel', 'Início']]],
    ['req', 'Requisições Obras', [['saidas', 'Retirada'], ['devolucoes', `Devolução${nDev ? ` (${nDev})` : ''}`], ['entradas', `Entrada de mercadoria${d.fila.length ? ` (${d.fila.length} a conferir)` : ''}`]]],
    ['uso', 'Uso interno', [['uso', 'Uso interno']]],
    ['patrimonio', 'Patrimônio', [['patrimonio', 'Patrimônio']]],
    ['contagem', 'Contagem e destinos', [['saude', 'Saúde do estoque'], ['destinos', `Destinos${semV ? ` (${semV} sem projeto)` : ''}`], ['centros', 'Centros internos']]],
  ]
  const abaOk = grupos.some(([, , s]) => s.some(([k]) => k === aba)) ? aba : 'painel'
  const grupo = grupos.find(([, , s]) => s.some(([k]) => k === abaOk))
  const ultimaDe = (g) => { try { return localStorage.getItem('aba_estoque_' + g) } catch { return null } }
  const abrirGrupo = (g) => { const gr = grupos.find(([k]) => k === g); const u = ultimaDe(g); irPara(gr[2].some(([k]) => k === u) ? u : gr[2][0][0]) }
  const irSub = (k) => { try { localStorage.setItem('aba_estoque_' + grupo[0], k) } catch { /* ok */ } irPara(k) }
  return (
    <div>
      {d.itens.length === 0 && (
        <div className="note info row" style={{ marginBottom: 12 }}>
          <span>O estoque ainda está vazio. Adicione a planilha de estoque atualizada ou cadastre os produtos em Produtos.</span>
          <span className="spacer" />{financeiro && <ImportarPlanilhaEstoque salvo={salvo} compacto />}
        </div>)}
      {d.fila.length > 0 && abaOk !== 'entradas' && <div className="note warn row" style={{ marginBottom: 12 }}><span><b>{d.fila.length} nota(s) de compra aguardando conferência</b> (enviadas pelo financeiro): {d.fila.map((x) => `NF ${x.numero} · ${x.fornecedor}`).slice(0, 3).join(' · ')}{d.fila.length > 3 ? '…' : ''}</span>
        <span className="spacer" /><button className="btn sm gold" onClick={() => { try { localStorage.setItem('aba_estoque_req', 'entradas') } catch { /* ok */ } irPara('entradas') }}>Conferir agora</button></div>}
      <Tabs value={grupo[0]} onChange={abrirGrupo} tabs={grupos.map(([k, l]) => [k, l])} />
      {grupo[2].length > 1 && (
        <div className="seg est-sub" role="tablist" aria-label={grupo[1]}>
          {grupo[2].map(([k, l]) => <button key={k} role="tab" aria-selected={abaOk === k} className={abaOk === k ? 'on' : ''} onClick={() => irSub(k)}>{l}</button>)}
        </div>)}
      {abaOk === 'painel' && <Inicio d={d} irPara={irPara} financeiro={financeiro} salvo={salvo} />}
      {abaOk === 'saidas' && <Requisicoes itens={d.itens.filter((i) => i.tipo === 'MATERIAL')} opc={d.opcoes} saidas={d.saidas.filter((s) => !s.interno)} pessoas={d.pessoas} salvo={salvo} financeiro={financeiro} />}
      {abaOk === 'uso' && <UsoInterno itens={d.itens} opc={d.opcoes} saidas={d.saidas} pessoas={d.pessoas} salvo={salvo} />}
      {abaOk === 'patrimonio' && <Patrimonio itens={d.itens} salvo={salvo} refresh={d} />}
      {abaOk === 'devolucoes' && <Devolucoes saidas={d.saidas} opc={d.opcoes} pessoas={d.pessoas} salvo={salvo} />}
      {abaOk === 'entradas' && <Entradas itens={d.itens} opc={d.opcoes} entradas={d.entradas} salvo={salvo} financeiro={financeiro} inicial={nota} limparInicial={() => setNota(null)} />}
      {abaOk === 'saude' && <Saude itens={d.itens} rep={d.reposicao} destinos={d.destinos} salvo={salvo} irPara={irPara} />}
      {abaOk === 'destinos' && <Destinos destinos={d.destinos} opc={d.opcoes} salvo={salvo} />}
      {abaOk === 'centros' && <Centros opc={d.opcoes} salvo={salvo} financeiro={financeiro} />}
      {toast}
    </div>
  )
}
