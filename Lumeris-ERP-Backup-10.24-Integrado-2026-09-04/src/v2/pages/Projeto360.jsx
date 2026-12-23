// Projeto 360°: uma ficha por projeto com custos, materiais do estoque, equipe (presença e escala), recebimento e pendências.
// Consome o consolidado novo relatorios/projeto360?tab&id (contrato, recebimentos,
// custos por origem sem dupla contagem, margem simulada×real, NF, entrega,
// timeline) e cai para as rotas atuais (instalacao/manutencao/estoque/presença)
// se a rota nova falhar — a ficha continua completa com os dados de sempre.
import { useEffect, useMemo, useState } from 'react'
import { api, brl, cap, dateBR, MESES_LONGOS, pct, useApp } from '../lib'
import { Badge, Kpi } from '../components/ui'
import { arr, ehObj, fmtCelula, fracao, num, pick, rotulo, TabelaGenerica } from '../lib/generico'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { extrairCodigoProjeto } from '../lib/codigoProjeto'

const n = (v) => Number(v) || 0
const tomMargem = (m) => (m === null || m === undefined ? ['', '–'] : m > 0.30 ? ['ok', 'Boa'] : m > 0.20 ? ['warn', 'Atenção'] : ['bad', 'Baixa'])
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function montar(tab, r) {
  const inst = tab === 'instalacao'
  const comp = [['Kit fotovoltaico', n(r.compra_kit)], ['Estoque (requisições)', n(r.material)], ['Material externo', n(r.material_externo)],
    ['Instalação (terceiros / equipe)', n(inst ? r.instalacao_calc : r.instalacao)], ['Mão de obra própria (presença)', n(r.mao_obra)],
    ['Comissão', n(r.comissao_calc)], ['ART / engenharia', n(r.art)], ['Impostos (ISS)', n(inst ? r.iss : r.imposto)], ['Imposto s/ venda (PIS/COFINS ou Simples)', n(r.pis_cofins)]].filter((x) => x[1] > 0.005)
  const custo = n(r.custo_total) + n(r.pis_cofins), resto = Math.round((custo - comp.reduce((a, x) => a + x[1], 0)) * 100) / 100
  if (resto > 1) comp.push(['Outros custos', resto])
  const ident = extrairCodigoProjeto(r.id_projeto, r.cliente)
  return { chave: `${tab}:${r.id}`, tab, rid: r.id, id: r.id_projeto, codigo: ident.codigo || ident.nome, cli: ident.nome, cliente_codigo: r.cliente_codigo, cliente_codigo_legado: r.cliente_codigo_legado, tipo: inst ? 'Instalação' : 'Manutenção', st: String((inst ? r.status_projeto : r.status_fin) || '').toUpperCase(),
    emp: r.empresa, venda: n(r.venda_valor), custo, margem: r.margem ?? null,
    margemSimulada: fracao(pick(r, ['margem_simulada', 'margem_prevista', 'margem_meta'])),
    comp, equipe: r.equipe, nf: r.status_nf, inicio: r.inicio || r.data, fim: r.data_conclusao,
    areceber: n(r.a_receber), recebido: num(pick(r, ['recebido', 'valor_recebido'])), manual: r.estoque_manual === 1, maoObra: n(r.mao_obra) }
}

function Barras({ itens }) {
  const mx = Math.max(...itens.map((i) => Math.abs(i.v)), 1)
  return <table className="t"><tbody>{itens.map((i) => <tr key={i.n}><td>{i.n}<div className="muted" style={{ fontSize: 11.5 }}>{i.s}</div>
    <div style={{ height: 6, marginTop: 3, borderRadius: 3, background: i.c || 'var(--slate)', width: `${Math.max(2, (Math.abs(i.v) / mx) * 100)}%` }} /></td><td className="num">{brl(i.v)}</td></tr>)}</tbody></table>
}
const Item = ({ tom, titulo, children }) => <div className="row" style={{ gap: 8, alignItems: 'flex-start', padding: '6px 0', flexWrap: 'nowrap' }}><Badge tone={tom}>{tom === 'ok' ? '✓' : '!'}</Badge><div><b>{titulo}</b><div className="muted">{children}</div></div></div>

// ---- consolidado relatorios/projeto360 (defensivo: nomes alternativos) ----
// custos por origem: array [{origem|nome, valor}] ou objeto {origem: valor}.
// Linha de "total" dentro da lista é descartada (é a soma, não uma origem —
// contar de novo era a dupla contagem do kit vista no Lumeris Financeiro) e
// os percentuais são renormalizados para somar exatamente 100% do custo.
function custosPorOrigem(det) {
  const fonte = pick(det, ['custos_por_origem', 'custos_origem', 'custos', 'composicao_custos', 'composicao'])
  let itens = []
  if (Array.isArray(fonte)) itens = fonte.filter(ehObj).map((x) => ({
    nome: String(pick(x, ['origem', 'nome', 'categoria', 'descricao', 'rotulo']) ?? '—'),
    valor: num(pick(x, ['valor', 'total', 'custo', 'montante'])) ?? 0,
  }))
  else if (ehObj(fonte)) itens = Object.entries(fonte).map(([nome, v]) => ({
    nome: rotulo(nome), valor: num(ehObj(v) ? pick(v, ['valor', 'total']) : v) ?? 0,
  }))
  itens = itens.filter((x) => Math.abs(x.valor) > 0.005)
  const soma = itens.reduce((a, x) => a + x.valor, 0)
  itens = itens.filter((x) => !(/^total\b/i.test(x.nome.trim()) && Math.abs(x.valor - (soma - x.valor)) < 1))
  const total = itens.reduce((a, x) => a + x.valor, 0)
  let acumulado = 0
  return itens.sort((a, b) => b.valor - a.valor).map((x, i) => {
    // último item fecha os 100% (sem resíduo de arredondamento)
    const share = total ? (i === itens.length - 1 ? 1 - acumulado : x.valor / total) : 0
    acumulado += x.valor / (total || 1)
    return { ...x, share }
  })
}
function Consolidado({ det, p }) {
  const contrato = ehObj(det.contrato) ? det.contrato : ehObj(det.projeto) ? det.projeto : {}
  const resumo = ehObj(det.resumo) ? det.resumo : {}
  const venda = num(pick(contrato, ['valor', 'venda_valor', 'valor_contrato', 'total'])) ?? num(pick(resumo, ['venda', 'contrato', 'valor'])) ?? num(det.venda) ?? p.venda
  const recebido = num(pick(det, ['recebido', 'valor_recebido'])) ?? num(pick(resumo, ['recebido'])) ?? p.recebido
  const areceber = num(pick(det, ['a_receber', 'areceber', 'saldo_receber'])) ?? num(pick(resumo, ['a_receber'])) ?? p.areceber
  const parcelas = arr(pick(det, ['recebimentos', 'parcelas', 'contas_receber', 'receber']))
  const custos = custosPorOrigem(det)
  const custoTotal = custos.reduce((a, x) => a + x.valor, 0)
  const margemObj = ehObj(det.margem) ? det.margem : {}
  const margemReal = fracao(pick(margemObj, ['real', 'atual'])) ?? fracao(pick(det, ['margem_real'])) ?? fracao(p.margem)
  const margemSim = fracao(pick(margemObj, ['simulada', 'prevista', 'meta', 'orcada'])) ?? fracao(pick(det, ['margem_simulada', 'margem_prevista'])) ?? p.margemSimulada
  const nf = pick(det, ['nf', 'notas', 'nota_fiscal', 'fiscal'])
  const entrega = pick(det, ['entrega', 'entrega_tecnica'])
  const timeline = arr(pick(det, ['timeline', 'eventos', 'historico', 'linha_do_tempo']))
  const blocoStatus = (titulo, v) => {
    if (v === undefined || v === null || v === '') return null
    if (Array.isArray(v)) return <div className="card"><h2>{titulo}</h2>{v.length ? <TabelaGenerica linhas={v} maxCol={8} /> : <div className="muted">Nada registrado.</div>}</div>
    if (ehObj(v)) return <div className="card"><h2>{titulo}</h2><table className="t"><tbody>
      {Object.entries(v).filter(([, x]) => x !== null && x !== '' && !ehObj(x) && !Array.isArray(x))
        .map(([k, x]) => <tr key={k}><td>{rotulo(k)}</td><td className="num">{fmtCelula(k, x)}</td></tr>)}</tbody></table></div>
    return <div className="card"><h2>{titulo}</h2><Badge tone="info">{String(v)}</Badge></div>
  }
  return <>
    <div className="grid g4" style={{ marginTop: 14 }}>
      <Kpi small label="Contrato" value={brl(venda)} hint={contrato.numero ? `nº ${contrato.numero}` : (contrato.data ? `assinado em ${dateBR(contrato.data)}` : '')} />
      <Kpi small label="Recebido" value={brl(recebido)} hint={venda && recebido !== null ? `${pct(recebido / venda)} do contrato` : ''} neg={false} />
      <Kpi small label="A receber" value={brl(areceber)} neg={false} />
      <Kpi small label="Margem simulada × real"
        value={`${margemSim !== null ? pct(margemSim) : '–'} × ${margemReal !== null ? pct(margemReal) : '–'}`}
        hint={margemSim !== null && margemReal !== null ? (margemReal >= margemSim ? 'real acima do simulado' : 'real abaixo do simulado') : 'simulada da precificação × real dos lançamentos'}
        neg={margemSim !== null && margemReal !== null && margemReal < margemSim} />
    </div>
    {(custos.length > 0 || parcelas.length > 0) && (
      <div className="grid g2" style={{ marginTop: 14, gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
        {custos.length > 0 && (
          <div className="card"><h2>Custos por origem</h2>
            <div className="sub">Sem dupla contagem: as origens somam {brl(custoTotal)} = 100% do custo
              {venda ? ` (${pct(custoTotal / venda)} da venda)` : ''}.</div>
            <table className="t"><thead><tr><th>Origem</th><th className="num">Valor</th><th className="num">% do custo</th><th className="num">% da venda</th></tr></thead>
              <tbody>{custos.map((x) => <tr key={x.nome}><td>{x.nome}</td><td className="num">{brl(x.valor)}</td>
                <td className="num">{pct(x.share)}</td><td className="num">{venda ? pct(x.valor / venda) : '–'}</td></tr>)}
                <tr style={{ fontWeight: 700 }}><td>Total</td><td className="num">{brl(custoTotal)}</td>
                  <td className="num">{pct(custos.reduce((a, x) => a + x.share, 0))}</td>
                  <td className="num">{venda ? pct(custoTotal / venda) : '–'}</td></tr></tbody></table>
          </div>)}
        {parcelas.length > 0 && (
          <div className="card"><h2>Recebimentos do contrato</h2>
            <div className="sub">Parcelas programadas e baixas.</div>
            <TabelaGenerica linhas={parcelas} maxCol={8} /></div>)}
      </div>)}
    {(nf !== undefined || entrega !== undefined || timeline.length > 0) && (
      <div className="grid g2" style={{ marginTop: 14 }}>
        {blocoStatus('Nota fiscal', nf)}
        {blocoStatus('Entrega técnica', entrega)}
      </div>)}
    {timeline.length > 0 && (
      <div className="card" style={{ marginTop: 14 }}><h2>Linha do tempo</h2>
        <table className="t"><tbody>{timeline.map((ev, i) => ehObj(ev)
          ? <tr key={i}><td style={{ whiteSpace: 'nowrap' }}>{dateBR(pick(ev, ['data', 'quando', 'criado_em']) || '')}</td>
            <td><b>{pick(ev, ['titulo', 'evento', 'descricao', 'texto']) ?? ''}</b>
              {ev.detalhe && <div className="muted">{ev.detalhe}</div>}</td>
            <td className="num">{ev.valor !== undefined ? brl(num(ev.valor)) : ''}</td></tr>
          : <tr key={i}><td colSpan={3}>{String(ev)}</td></tr>)}</tbody></table>
      </div>)}
  </>
}

export default function Projeto360() {
  const { refreshKey, go, visao } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [sel, setSel] = useState(() => { try { return sessionStorage.getItem('p360') || '' } catch { return '' } }), [q, setQ] = useState(''), [soAbertos, setSoAbertos] = useState(true), [mesFim, setMesFim] = useState('')
  useEffect(() => {
    Promise.all([api('instalacao'), api('manutencao'), api('estoque/saidas'), api('pessoas/rateio'), api('pessoas/escala')])
      .then(([inst, man, saidas, rateio, escala]) => { setD({ projetos: [...inst.map((r) => montar('instalacao', r)), ...man.map((r) => montar('manutencao', r))].filter((p) => p.venda > 0), saidas, rateio, escala }); setErro('') })
      .catch((e) => setErro(e.message))
  }, [refreshKey])
  const lista = useMemo(() => (d ? d.projetos.filter((p) => (visao === 'TOTAL' || p.emp === visao) && (mesFim ? String(p.fim || '').slice(0, 7) === mesFim : !soAbertos || p.st !== 'FINALIZADO' || p.chave === sel)
    && (!q.trim() || casaCodigoCliente(q, p) ||
      semAcento(`${p.codigo} ${p.cli} ${p.cliente_codigo || ''}`).includes(semAcento(q.trim())))).sort((a, b) => b.venda - a.venda) : []), [d, visao, soAbertos, q, sel, mesFim])
  const mesesFim = useMemo(() => { const c = {}; (d ? d.projetos : []).forEach((p) => { if ((visao === 'TOTAL' || p.emp === visao) && p.fim) { const k = String(p.fim).slice(0, 7); c[k] = (c[k] || 0) + 1 } }); return Object.entries(c).sort((a, b) => (a[0] < b[0] ? 1 : -1)) }, [d, visao])
  // consolidado novo do projeto selecionado; se a rota falhar, a ficha segue
  // com os dados das rotas atuais (fallback) e só avisa discretamente
  const [det, setDet] = useState(null), [detErro, setDetErro] = useState('')
  const alvo = (d ? d.projetos.find((x) => x.chave === sel) : null) || lista[0] || null
  const alvoChave = alvo ? alvo.chave : ''
  useEffect(() => {
    if (!alvo) { setDet(null); return }
    let vivo = true
    setDet(null); setDetErro('')
    api(`relatorios/projeto360?tab=${encodeURIComponent(alvo.tab)}&id=${encodeURIComponent(alvo.rid)}&id_projeto=${encodeURIComponent(alvo.id ?? '')}`)
      .then((r) => { if (vivo) setDet(ehObj(r) ? (ehObj(r.projeto360) ? r.projeto360 : r) : null) })
      .catch((e) => { if (vivo) { setDet(null); setDetErro(e.message) } })
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alvoChave, refreshKey])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const p = (mesFim ? lista : d.projetos).find((x) => x.chave === sel) || lista[0]
  const escolher = (v) => { setSel(v); try { sessionStorage.setItem('p360', v) } catch { /* ok */ } }
  const barra = (
    <div className="card filtros noprint" style={{ marginBottom: 12 }}><div className="row">
      <input type="search" placeholder="Buscar projeto, cliente ou ID L001…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 220px' }} />
      <select value={p ? p.chave : ''} onChange={(e) => escolher(e.target.value)} style={{ flex: '2 1 320px' }} aria-label="Projeto">
        {lista.map((x) => <option key={x.chave} value={x.chave}>{x.codigo} · {(x.cli || '').slice(0, 44)} ({cap(x.st)})</option>)}</select>
      <select value={mesFim} onChange={(e) => setMesFim(e.target.value)} aria-label="Concluídos em" title="Mostra só os projetos com data de conclusão no mês escolhido">
        <option value="">Concluídos em: qualquer mês</option>
        {mesesFim.map(([k, qt]) => <option key={k} value={k}>Concluídos em {MESES_LONGOS[Number(k.slice(5)) - 1].toLowerCase()}/{k.slice(0, 4)} ({qt})</option>)}</select>
      {!mesFim && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={soAbertos} onChange={(e) => setSoAbertos(e.target.checked)} /> Só em aberto</label>}
      <span className="muted">{lista.length} projeto(s)</span>
    </div></div>)
  if (!p) return <>{barra}<div className="card"><div className="empty"><b>Nenhum projeto neste filtro</b>Ajuste a busca, o mês de conclusão ou desmarque “Só em aberto”.</div></div></>

  const req = d.saidas.filter((s) => s.destino === p.chave), mo = d.rateio.filter((x) => x.destino === p.chave), esc = d.escala.filter((x) => x.destino === p.chave)
  // sem a aba RH o servidor não manda o custo de cada pessoa (dá para deduzir o salário): o total vem do próprio projeto
  const custoPessoa = mo.some((x) => x.valor !== undefined)
  const totReq = req.reduce((a, s) => a + n(s.valor_liquido), 0), totMo = custoPessoa ? mo.reduce((a, x) => a + n(x.valor), 0) : p.maoObra
  const grupos = {}; req.forEach((s) => { const k = `${s.data}|${s.quem || ''}`; (grupos[k] = grupos[k] || { data: s.data, quem: s.quem, itens: [], v: 0 }); grupos[k].itens.push(s); grupos[k].v += n(s.valor_liquido) })
  const retiradas = Object.values(grupos).sort((a, b) => (a.data < b.data ? 1 : -1))
  const sobra = p.venda - p.custo, [tom, rot] = tomMargem(p.margem), feito = ['EXECUTADO', 'FINALIZADO'].includes(p.st), hoje = new Date().toISOString().slice(0, 10)
  const comp = [...p.comp.map(([nome, v]) => ({ n: nome, v, s: `${pct(v / p.venda)} da venda` })),
    { n: sobra >= 0 ? 'Sobra (venda − custos)' : 'Falta (custos acima da venda)', v: Math.abs(sobra), s: `${pct(sobra / p.venda)} da venda`, c: sobra >= 0 ? 'var(--ok)' : 'var(--bad)' }]
  const falta = []
  if (p.st === 'A INICIAR') falta.push(['warn', 'Projeto ainda não começou', esc.length ? `${esc.length} pessoa(s) já escalada(s).` : 'Defina a equipe e o período na escala para a presença nascer preenchida.'])
  if (req.length) falta.push(['ok', `${req.length} itens retirados do estoque`, `${brl(totReq)} em ${retiradas.length} retirada(s)${p.manual ? ' · o valor do Estoque foi digitado à mão no cadastro' : ''}.`])
  else if (p.st !== 'A INICIAR') falta.push(['warn', 'Nenhuma requisição de estoque ligada', 'Se houve retirada, ela está sem vínculo com o projeto e o custo não entrou.'])
  if (p.equipe === 'Própria' || p.equipe === 'Mista') {
    if (mo.length) falta.push(['ok', 'Mão de obra própria lançada', `${brl(totMo)} pelas horas do Controle de presença.`])
    else if (p.st !== 'A INICIAR') falta.push(['bad', 'Equipe própria sem dias de presença', 'O custo da mão de obra própria não está entrando neste projeto.'])
    if (p.equipe === 'Mista') falta.push(['ok', 'Equipe mista', 'A parte dos terceirizados vem do valor de Instalação do cadastro.'])
  } else if (p.equipe) falta.push(['ok', `Equipe ${p.equipe.toLowerCase()}`, 'O custo de instalação vem do valor informado no cadastro.'])
  if (feito && p.nf !== 'EMITIDA') falta.push(['bad', 'Concluído sem NF emitida', `Situação da nota: ${p.nf || 'não informada'}.`]); else if (p.nf === 'EMITIDA') falta.push(['ok', 'NF emitida', ''])
  if (p.areceber > 0.5) falta.push(['warn', `${brl(p.areceber)} a receber`, 'Parcelas em aberto em Contas a receber.']); else falta.push(['ok', 'Tudo recebido', ''])
  if (p.margem !== null && p.margem <= 0.20) falta.push(['bad', `Margem de ${pct(p.margem)}`, 'Abaixo de 20%: vale revisar os custos lançados.'])
  if (p.st === 'FINALIZADO' && !p.fim) falta.push(['warn', 'Finalizado sem data de conclusão', 'Sem a data, a receita não entra no mês certo da DRE.'])
  const pend = falta.filter((x) => x[0] !== 'ok').length

  return <>
    {barra}
    <div className="card">
      <div className="row" style={{ gap: 6 }}><h2 style={{ margin: 0 }}>{p.codigo} · {p.cli}</h2><span className="spacer" />
        <button className="btn sm noprint" onClick={() => go('estoque')}>Requisitar material</button><button className="btn sm noprint" onClick={() => go('presenca')}>Escalar equipe</button>
        <button className="btn sm noprint" onClick={() => go(p.tab)}>Abrir cadastro</button><button className="btn sm noprint" onClick={() => window.print()}>Imprimir</button></div>
      <div className="row" style={{ gap: 6, marginTop: 6 }}><Badge>{p.tipo}</Badge><Badge>{p.emp}</Badge><Badge tone="info">{cap(p.st)}</Badge>{p.equipe && <Badge>equipe {p.equipe.toLowerCase()}</Badge>}
        {p.inicio && <Badge>início {dateBR(p.inicio)}</Badge>}{p.fim && <Badge>concluído {dateBR(p.fim)}</Badge>}<Badge tone={pend ? 'warn' : 'ok'}>{pend ? `${pend} pendência(s)` : 'sem pendências'}</Badge></div>
      <div className="grid g4" style={{ marginTop: 12 }}>
        <Kpi small label="Venda" value={brl(p.venda)} hint={`a receber ${brl(p.areceber)}`} neg={false} />
        <Kpi small label="Custos lançados" value={brl(p.custo)} hint={`${pct(p.custo / p.venda)} da venda`} neg={false} />
        <Kpi small label="Sobra até agora" value={brl(sobra)} hint="venda − custos e impostos lançados" />
        <Kpi small label="Margem (com impostos)" value={pct(p.margem)} hint={tom ? rot + ' · igual ao Kanban e à DRE do projeto' : ''} neg={p.margem !== null && p.margem <= 0.2} />
      </div>
    </div>
    {det ? <Consolidado det={det} p={p} />
      : detErro ? <div className="note" style={{ marginTop: 14 }}>Consolidado novo (relatorios/projeto360) indisponível agora ({detErro}); mostrando a ficha com os dados das rotas atuais.</div>
        : null}
    <div className="grid g2" style={{ marginTop: 14, gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr)' }}>
      <div className="card"><h2>Para onde vai cada real da venda</h2><div className="sub">Custos já lançados no projeto, pelo peso sobre a venda.</div><Barras itens={comp} /></div>
      <div className="card"><h2>O que falta neste projeto</h2><div className="sub">Gerado sozinho a partir dos lançamentos.</div>{falta.map(([t, titulo, det]) => <Item key={titulo} tom={t} titulo={titulo}>{det}</Item>)}</div>
    </div>
    <div className="grid g2" style={{ marginTop: 14 }}>
      <div className="card"><h2>Materiais retirados do estoque</h2><div className="sub">{retiradas.length} retirada(s) · {brl(totReq)}. Clique para ver os itens.</div>
        <div className="tablewrap" style={{ maxHeight: 420, border: 0 }}>{retiradas.map((g) => (
          <details key={g.data + g.quem}><summary style={{ cursor: 'pointer', padding: '5px 0' }}><b>{dateBR(g.data)}</b> · {g.quem || '—'} · {g.itens.length} itens · {brl(g.v)}</summary>
            <table className="t"><tbody>{g.itens.map((s) => <tr key={s.id}><td>{s.item}</td><td className="num">{s.qtd - (s.devolvido || 0)}</td><td className="num">{brl(s.valor_liquido)}</td></tr>)}</tbody></table></details>))}
          {retiradas.length === 0 && <div className="muted">Nenhuma requisição ligada a este projeto.</div>}</div></div>
      <div className="card"><h2>Equipe no projeto</h2><div className="sub">Dias e horas do Controle de presença · {brl(totMo)}.</div>
        {mo.length ? <table className="t"><thead><tr><th>Mês</th><th>Pessoa</th><th className="num">Dias</th><th className="num">Horas</th><th className="num">Custo</th></tr></thead><tbody>
          {mo.map((x) => <tr key={`${x.ano}-${x.mes}-${x.func_id}`}><td>{String(x.mes).padStart(2, '0')}/{x.ano}</td><td>{x.nome}</td><td className="num">{x.dias}</td><td className="num">{x.horas}</td><td className="num">{custoPessoa ? brl(x.valor) : '—'}</td></tr>)}</tbody></table>
          : <div className="muted">Nenhum dia de presença lançado neste projeto{p.equipe === 'Própria' || p.equipe === 'Mista' ? ' (equipe própria: o custo está faltando)' : ''}.</div>}
        <h2 style={{ marginTop: 16 }}>Escala</h2><div className="sub">Quem está previsto neste projeto (Controle de presença › Escala por projeto).</div>
        {esc.length ? <table className="t"><tbody>{esc.map((x) => <tr key={x.id}><td>{x.nome}</td><td>{dateBR(x.de)} a {dateBR(x.ate)}</td><td>{x.ate < hoje ? <span className="muted">encerrada</span> : x.de > hoje ? <Badge tone="info">futura</Badge> : <Badge tone="ok">em vigor</Badge>}</td></tr>)}</tbody></table>
          : <div className="muted">Ninguém escalado para este projeto.</div>}</div>
    </div>
  </>
}
