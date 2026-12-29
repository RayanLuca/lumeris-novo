import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { api, brl, dateBR, download, MESES_LONGOS, money, useApp } from '../lib'
import { Badge, Kpi, Modal, Tabs, useToast } from '../components/ui'
import { brlz, FuncionarioModal, fmtVerba, rotuloArea, rotuloTipo } from '../components/PessoasParam'
import { hojeISO, RescisaoModal, StatusRescisao } from '../components/Rescisao'
import { Ficha, PainelRh } from './RhNovo'
import { Admissao, AlertasRh, Avaliacoes, BancoHoras, Clima, Epi, Ferias, Indicadores, Vencimentos } from './RhGestao'
import Terceiros from './RhTerceiros'

// RH e Pessoas: fichas (salário e benefícios), folha do mês (calculadora ligada à presença) e custo por projeto.
function useMes() {
  const { ano, mesFech } = useApp()
  // 4/12/2026 (usuário): abre e acompanha o Ano / Fechamento escolhidos no alto da tela
  const [ym, setYm] = useState(() => [Number(ano), Number(mesFech)])
  useEffect(() => { setYm([Number(ano), Number(mesFech)]) }, [ano, mesFech])
  const mover = (k) => setYm(([y, m]) => { const t = y * 12 + (m - 1) + k; return [Math.floor(t / 12), (t % 12) + 1] })
  const nav = <div className="row" style={{ gap: 4 }}><button className="btn sm" onClick={() => mover(-1)}>‹</button><b className="pres-mes">{MESES_LONGOS[ym[1] - 1]} {ym[0]}</b><button className="btn sm" onClick={() => mover(1)}>›</button></div>
  return [ym, nav]
}

// CLT e cooperados são contas diferentes: cooperado trabalha como PJ (serviços prestados), CLT tem salário e encargos
const GRUPOS_FUNC = [['CLT', 'CLT'], ['COOPERADO', 'Cooperados (PJ · serviços prestados)'], ['ESTAGIARIO', 'Estagiários'], ['TERCEIRIZADO', 'Terceirizados (só presença)']]

// 4/12/2026: ativos e desligados viraram duas abas em Pessoas ("Funcionários e benefícios" e "Desligados e rescisões")
function Fichas({ salvo, vista = 'ativa' }) {
  const [lista, setLista] = useState([]), [resc, setResc] = useState([]), [ed, setEd] = useState(null), [rs, setRs] = useState(null)
  const load = () => Promise.all([api('pessoas/funcionarios'), api('pessoas/rescisoes')]).then(([f, r]) => { setLista(f); setResc(r) })
  useEffect(() => { load() }, [])
  const hoje = hojeISO()
  const desligado = (f) => !f.ativo || (f.desligamento && f.desligamento <= hoje)
  const ultimaResc = (fid) => resc.find((r) => r.func_id === fid)          // a lista já vem da saída mais recente
  const ativos = lista.filter((f) => !desligado(f)), fora = lista.filter(desligado)
  const diarista = (f) => f.remuneracao_base === 'dia' && f.tipo !== 'CLT'
  const base = (f) => f.tipo === 'TERCEIRIZADO' ? '–' : diarista(f) ? `${brlz(f.salario)}/dia` : brlz(f.salario)
  const beneficios = (f) => [f.vt_dia && `VT ${brl(f.vt_dia)}/dia`, f.flash_valor && `Flash ${brl(f.flash_valor)}${f.flash_base === 'dia' ? '/dia' : '/mês'}`,
    f.taxa_coop_pct && `taxa coop. ${f.taxa_coop_pct}%`, f.outros_beneficios && `outros ${brl(f.outros_beneficios)}`, f.tipo === 'CLT' && `adiant. ${f.adiantamento_pct ?? 40}%`].filter(Boolean).join(' · ')
  const abrirResc = (e, f) => { e.stopPropagation(); const r = ultimaResc(f.id); setRs({ f, rid: r && (r.status === 'rascunho' || desligado(f)) ? r.id : null }) }
  const fechar = (m) => { setEd(null); setRs(null); load(); if (m) salvo(m) }
  const cab = <tr><th>Nome</th><th>Função</th><th>Área</th><th>Empresa</th><th className="num">Salário / valor</th><th className="num" title="Salário ÷ 220; CLT ÷ 210. É a mesma hora na folha e no custo das obras">Valor da hora</th><th>Benefícios</th><th /></tr>
  return <>
    <div className="row" style={{ marginBottom: 10 }}>
      <div className="muted">{vista === 'ativa' ? `${ativos.length} na folha. Clique no funcionário para lançar salário e benefícios; para desligar, use o botão da linha.` : `${fora.length} desligado(s). Abra a rescisão (CLT) ou o acerto de saída (cooperado/estagiário), confira os valores e confirme.`}</div>
      <span className="spacer" />{vista === 'ativa' && <><button className="btn" onClick={() => download('export/funcionarios.xlsx')} title="Lista dos funcionários ativos">Excel</button>
      <button className="btn gold" onClick={() => setEd({})}>+ Novo funcionário</button></>}</div>
    {vista === 'ativa' && <div className="tablewrap big"><table className="t"><thead>{cab}</thead><tbody>
      {GRUPOS_FUNC.map(([tipo, titulo]) => {
        const fs = ativos.filter((f) => (f.tipo || 'CLT') === tipo)
        if (!fs.length) return null
        const mensal = fs.filter((f) => !diarista(f) && tipo !== 'TERCEIRIZADO').reduce((s, f) => s + Number(f.salario || 0), 0)
        const nDia = fs.filter(diarista).length
        return <Fragment key={tipo}>
          <tr style={{ background: 'var(--paper)' }}><td colSpan={8}><b>{titulo}</b> <span className="muted">· {fs.length} pessoa(s){tipo !== 'TERCEIRIZADO' ? ` · ${brl(mensal)}/mês em valores fixos` : ''}{nDia ? ` · ${nDia} diarista(s)` : ''}</span></td></tr>
          {fs.map((f) => <tr key={f.id} className="click" onClick={() => setEd(f)}>
            <td><b>{f.nome}</b></td><td>{f.funcao}</td><td>{rotuloArea(f.area)}</td><td>{f.empresa}</td>
            <td className="num">{base(f)}</td><td className="num">{f.tipo === 'TERCEIRIZADO' ? '–' : f.salario ? brl(Number(f.salario) / (diarista(f) ? 8 : f.tipo === 'CLT' ? 210 : 220)) : <span className="warn-t">sem salário</span>}</td><td className="muted" style={{ maxWidth: 360 }}>{beneficios(f) || (f.tipo === 'TERCEIRIZADO' ? 'custo no cadastro do projeto' : 'a preencher')}</td>
            <td>{f.tipo !== 'TERCEIRIZADO' && <button className="btn sm" onClick={(e) => abrirResc(e, f)}>{ultimaResc(f.id)?.status === 'rascunho' ? 'Rescisão (rascunho)' : 'Desligar…'}</button>}</td></tr>)}
        </Fragment>
      })}
      {ativos.length === 0 && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>Nenhum funcionário ativo.</td></tr>}
    </tbody></table></div>}
    {vista === 'desligados' && <div className="tablewrap big"><table className="t"><thead><tr><th>Nome</th><th>Tipo</th><th>Área</th><th>Empresa</th><th>Admissão</th><th>Saída</th><th>Rescisão / acerto</th><th className="num">Líquido</th><th className="num">Custo total</th><th /></tr></thead><tbody>
      {fora.map((f) => { const r = ultimaResc(f.id); return <tr key={f.id} className="click" onClick={() => setEd(f)}>
        <td><b>{f.nome}</b></td><td>{rotuloTipo(f.tipo)}</td><td>{rotuloArea(f.area)}</td><td>{f.empresa}</td><td>{dateBR(f.admissao)}</td><td>{dateBR(f.desligamento) || '—'}</td>
        <td><StatusRescisao r={r} />{r && <span className="muted"> · {r.motivo_nome}</span>}</td>
        <td className="num">{r?.liquido != null ? brl(r.liquido) : '–'}</td><td className="num">{r?.custo_total != null ? brl(r.custo_total) : '–'}</td>
        <td>{f.tipo !== 'TERCEIRIZADO' && <button className="btn sm" onClick={(e) => abrirResc(e, f)}>{r ? 'Abrir' : f.tipo === 'CLT' ? 'Calcular rescisão' : 'Calcular acerto'}</button>}</td></tr> })}
      {fora.length === 0 && <tr><td colSpan={10} className="muted" style={{ padding: 14 }}>Nenhum funcionário desligado.</td></tr>}
    </tbody></table></div>}
    {ed && <FuncionarioModal rh f={ed} onClose={() => setEd(null)} onSalvo={fechar} />}
    {rs && <RescisaoModal f={rs.f} rid={rs.rid} onClose={() => fechar()} onSalvo={fechar} />}
  </>
}

// Extrato Mensal da contabilidade (folha e adiantamento): lido no navegador e gravado; a folha passa a usar os valores
// reais e o recibo sai igual ao da contabilidade (18/11/2026)
function ImportarContabil({ salvo }) {
  const [busy, setBusy] = useState(false), [res, setRes] = useState(null), [lista, setLista] = useState(null)
  const carregar = () => api('pessoas/contabil').then(setLista)
  async function importar(files) {
    if (!files?.length) return
    setBusy(true)
    const out = []
    const { extrairTextoPdf } = await import('../lib/lerNota')
    for (const file of files) {
      try { out.push({ arquivo: file.name, ...(await api('pessoas/contabil/importar', { method: 'POST', body: await extrairTextoPdf(file) })) }) } catch (e) { out.push({ arquivo: file.name, erro: e.message }) }
    }
    setRes(out); setBusy(false); carregar(); salvo()
  }
  async function excluir(x) { if (window.confirm(`Apagar a importação ${x.calculo} ${x.competencia.split('-').reverse().join('/')} da ${x.empresa}? A folha volta a usar os valores estimados.`)) { await api(`pessoas/contabil?empresa=${x.empresa}&competencia=${x.competencia}&calculo=${x.calculo}`, { method: 'DELETE' }); carregar(); salvo() } }
  return <>
    <label className={'btn' + (busy ? ' disabled' : '')} title="Extrato Mensal (folha ou adiantamento) que a contabilidade manda todo mês, em PDF">
      {busy ? 'Lendo…' : 'Importar extrato da contabilidade'}<input type="file" accept=".pdf" multiple hidden onChange={(e) => { importar([...e.target.files]); e.target.value = '' }} /></label>
    <button className="btn sm" onClick={() => { carregar(); setRes([]) }} title="Ver o que já foi importado">Importados</button>
    {res && <Modal wide title="Extratos da contabilidade" onClose={() => setRes(null)}>
      {res.map((r) => <div key={r.arquivo} className={r.erro ? 'err' : 'note info'} style={{ marginBottom: 8 }}><b>{r.arquivo}</b>: {r.erro ? r.erro : <>
        {r.calculo === 'adiantamento' ? 'Adiantamento' : 'Folha mensal'} {r.competencia.split('-').reverse().join('/')} · {r.empresa} · {r.gravados.length} funcionário(s) com os valores reais.
        {r.salarios.length > 0 && <div>Salário atualizado no cadastro: {r.salarios.map((s) => `${s.nome} (${brl(s.de)} → ${brl(s.para)})`).join(', ')}.</div>}
        {r.sem_cadastro.length > 0 && <div className="warn-t">Sem cadastro no sistema: {r.sem_cadastro.map((s) => s.nome).join(', ')} — cadastre em Funcionários e benefícios e importe de novo.</div>}
        {r.ignorados.length > 0 && <div className="muted">Fora do sistema (pró-labore): {r.ignorados.join(', ')}.</div>}
        {r.nao_confere.length > 0 && <div className="warn-t">A soma das rubricas não bateu com o total para: {r.nao_confere.join(', ')}. Confira o recibo.</div>}</>}</div>)}
      {lista && <table className="t" style={{ marginTop: 8 }}><thead><tr><th>Competência</th><th>Cálculo</th><th>Empresa</th><th className="num">Pessoas</th><th className="num">Líquido</th><th>Importado em</th><th /></tr></thead><tbody>
        {lista.map((x) => <tr key={x.empresa + x.competencia + x.calculo}><td>{x.competencia.split('-').reverse().join('/')}</td><td>{x.calculo === 'adiantamento' ? 'Adiantamento' : 'Folha mensal'}</td><td>{x.empresa}</td>
          <td className="num">{x.n}{x.sem ? <span className="warn-t"> ({x.sem} sem cadastro)</span> : ''}</td><td className="num">{money(x.liq)}</td><td className="muted">{dateBR((x.quando || '').slice(0, 10))}</td>
          <td className="num"><button className="btn sm danger" onClick={() => excluir(x)}>×</button></td></tr>)}
        {!lista.length && <tr><td colSpan={7} className="muted">Nada importado ainda.</td></tr>}</tbody></table>}
      <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Folha mensal de outubro = salário de outubro (pago em novembro). Adiantamento de novembro entra na folha de novembro. Importar de novo o mesmo arquivo substitui.</div>
    </Modal>}
  </>
}

function AjusteInput({ ym, l, campo, salvo }) {
  const atual = l.ajustes[campo]
  const [v, setV] = useState(atual ?? '')
  useEffect(() => { setV(atual ?? '') }, [atual])
  async function gravar() {
    if (String(v) === String(atual ?? '')) return
    await api('pessoas/folha/ajuste', { method: 'PUT', body: { ano: ym[0], mes: ym[1], func_id: l.funcionario.id, campo, valor: v === '' ? null : v } }); salvo()
  }
  return <input className="aj" type="number" step="0.01" placeholder="contab." value={v} title="Valor informado pela contabilidade (vazio = estimado)"
    onChange={(e) => setV(e.target.value)} onBlur={gravar} onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
}

function Folha({ salvo }) {
  const [ym, nav] = useMes()
  const [d, setD] = useState(null), [aberto, setAberto] = useState(null), [res, setRes] = useState(null), [busy, setBusy] = useState(false)
  const load = useCallback(() => api(`pessoas/folha?ano=${ym[0]}&mes=${ym[1]}`).then(setD), [ym])
  useEffect(() => { load(); setRes(null) }, [load])
  const [prev, setPrev] = useState(null)       // prévia: {contas, total, sel:Set}
  async function gerar() {
    try {
      const r = await api('pessoas/folha/gerar', { method: 'POST', body: { ano: ym[0], mes: ym[1], simular: true } })
      setPrev({ ...r, sel: new Set(r.contas.filter((c) => c.sugerir).map((c) => c.ref)) })
    } catch (e) { window.alert(e.message) }
  }
  async function confirmar() {
    setBusy(true)
    try {
      const r = await api('pessoas/folha/gerar', { method: 'POST', body: { ano: ym[0], mes: ym[1], refs: [...prev.sel] } })
      setPrev(null); setRes(r); load(); salvo(`${r.criadas} contas a pagar geradas.`)
    } catch (e) { window.alert(e.message) }
    setBusy(false)
  }  if (!d) return <div className="empty">Carregando…</div>
  const L = d.linhas
  const naoMarc = L.reduce((a, l) => a + l.contagem.nao_marcados, 0)
  const semValor = L.filter((l) => l.tipo !== 'TERCEIRIZADO' && !l.funcionario.salario)
  const col = (l, k) => l.verbas[k]
  return <>
    <div className="row" style={{ marginBottom: 12 }}>{nav}<ImportarContabil salvo={() => { load(); salvo() }} /><span className="spacer" />
      <span className="muted">{d.contas_geradas ? `${d.contas_geradas} contas geradas (${d.contas_pagas} pagas)` : 'Contas a pagar ainda não geradas'}</span>
      <button className="btn gold" disabled={busy || !L.length} onClick={gerar}>{d.contas_geradas ? 'Recalcular contas a pagar…' : 'Gerar contas a pagar…'}</button></div>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Total a pagar (mês)" value={brl(d.total_pagar)} hint="salários, benefícios, encargos e cooperados" />
      <Kpi label="Custo total da empresa" value={brl(d.total_custo)} hint="inclui provisões de férias e 13º" />
      <Kpi label="Pessoas na folha" value={L.filter((l) => l.tipo !== 'TERCEIRIZADO').length} hint={`${L.filter((l) => l.tipo === 'COOPERADO').length} cooperados · ${L.filter((l) => l.tipo === 'CLT').length} CLT`} />
      <Kpi label="Dias úteis sem marcação" value={naoMarc} hint="até hoje, no Controle de presença" neg={naoMarc > 0} />
    </div>
    {semValor.length > 0 && <div className="note" style={{ marginBottom: 10 }}>Sem salário/valor cadastrado: {semValor.map((l) => l.funcionario.nome).join(', ')}. Preencha na aba Funcionários e benefícios.</div>}
    {res && <div className="note info" style={{ marginBottom: 10 }}>{res.criadas} contas a pagar criadas ({brl(res.total)}){res.mantidas_pagas ? `, ${res.mantidas_pagas} já pagas mantidas` : ''}{res.puladas ? `, ${res.puladas} deixadas de fora` : ''}. Elas aparecem em Contas a pagar, cada uma no mês do pagamento, e entram na DRE quando pagas.</div>}
    {prev && <Modal wide title={`Contas a pagar da folha de ${MESES_LONGOS[ym[1] - 1]}/${ym[0]}`} onClose={() => setPrev(null)}
      footer={<><span className="muted" style={{ marginRight: 'auto' }}>{prev.sel.size} marcadas · {brl(prev.contas.filter((c) => prev.sel.has(c.ref) && !['paga', 'conciliada'].includes(c.situacao)).reduce((a, c) => a + c.valor, 0))}</span>
        <button className="btn" onClick={() => setPrev(null)}>Cancelar</button><button className="btn pri" disabled={busy} onClick={confirmar}>Gerar as marcadas</button></>}>
      <div className="note info">Cada conta entra em Custos no mês em que é paga: adiantamento no dia 15 deste mês; saldo, estágio e cooperados no dia 5 do mês seguinte; encargos no mês seguinte; VT e Flash no fim deste mês, referentes ao mês seguinte. As contas que já existem lançadas à mão no mesmo mês e linha vêm <b>desmarcadas</b>.</div>
      <div className="tablewrap" style={{ maxHeight: 460 }}><table className="t"><thead><tr><th /><th>Conta</th><th>Linha DRE</th><th>Empresa</th><th>Vencimento</th><th className="num">Valor</th><th>Já existe à mão no mês?</th></tr></thead><tbody>
        {prev.contas.map((c) => {
          const trava = ['paga', 'conciliada'].includes(c.situacao)
          return <tr key={c.ref} className={trava ? 'vazio' : ''}>
            <td><input type="checkbox" disabled={trava} checked={trava || prev.sel.has(c.ref)} onChange={() => setPrev((p) => { const s = new Set(p.sel); s.has(c.ref) ? s.delete(c.ref) : s.add(c.ref); return { ...p, sel: s } })} /></td>
            <td>{c.descricao}{trava && <span className="muted"> · {c.situacao}</span>}</td><td>{c.codigo}</td><td>{c.empresa}</td>
            <td>{c.vencimento.split('-').reverse().join('/')}</td><td className="num">{money(c.valor)}</td>
            <td className="resumo">{c.manuais.length ? <span className="neg" title={c.manuais.join('\n')}>Sim: {c.manuais.slice(0, 2).join('; ')}{c.manuais.length > 2 ? '…' : ''}</span> : <span className="muted">não</span>}</td></tr>
        })}
      </tbody></table></div>
    </Modal>}
    <div className="tablewrap big"><table className="t folha-t"><thead><tr>
      <th>Funcionário</th><th className="num" title="Dias trabalhados · horas normais + horas extras (+50%)">Dias / horas</th><th className="num">Faltas</th><th className="num">Salário / valor</th><th className="num">Adiant.</th>
      <th className="num">Saldo <small>(contab.)</small></th><th className="num">VT / Flash <small>(mês seg.)</small></th><th className="num">FGTS <small>(contab.)</small></th><th className="num">INSS <small>(contab.)</small></th><th className="num">Taxa coop.</th>
      <th className="num">A pagar</th><th className="num">Custo empresa</th><th className="num">Custo/dia</th></tr></thead><tbody>
      {L.map((l) => {
        const clt = l.tipo === 'CLT', terc = l.tipo === 'TERCEIRIZADO'
        return <Fragment key={l.funcionario.id}>
          <tr className="click" onClick={() => setAberto(aberto === l.funcionario.id ? null : l.funcionario.id)}>
            <td><b>{l.funcionario.nome}</b> <span className="muted">· {rotuloTipo(l.tipo)}</span>{l.fonte === 'contabilidade' && <div className="dev-tag" style={{ background: 'var(--ok-bg, #e6f4ea)', color: 'var(--ok)' }} title="Valores do Extrato Mensal da contabilidade">contabilidade</div>}
              {l.rescisao && <div className="dev-tag" title="As contas deste mês saem na rescisão; a folha gera só o adiantamento já vencido">saída {dateBR(l.rescisao.data_saida)} · pago na rescisão</div>}</td>
            <td className="num">{l.contagem.presentes} d · {l.contagem.horas_normais} h{l.contagem.horas_extras ? <div className="dev-tag">+{l.contagem.horas_extras} h extras</div> : ''}</td><td className={'num' + (l.contagem.faltas ? ' neg' : '')}>{l.contagem.faltas || ''}</td>
            <td className="num">{terc ? '–' : money(clt ? col(l, 'salario_bruto') : col(l, 'remuneracao'))}</td><td className="num">{clt ? money(col(l, 'adiantamento')) : ''}</td>
            <td className="num" onClick={(e) => e.stopPropagation()}>{clt ? <>{money(col(l, 'saldo_salario'))}<AjusteInput ym={ym} l={l} campo="saldo" salvo={load} /></> : ''}</td>
            <td className="num" title="Pago no fim do mês, referente ao mês seguinte">{money(col(l, 'vt_a_pagar') || col(l, 'flash_a_pagar') || 0)}</td>
            <td className="num" onClick={(e) => e.stopPropagation()}>{clt ? <>{money(col(l, 'fgts'))}<AjusteInput ym={ym} l={l} campo="fgts" salvo={load} /></> : ''}</td>
            <td className="num" onClick={(e) => e.stopPropagation()}>{clt ? <>{money(col(l, 'inss_patronal'))}<AjusteInput ym={ym} l={l} campo="inss" salvo={load} /></> : ''}</td>
            <td className="num">{money(col(l, 'taxa_cooperativa') || 0) || ''}</td>
            <td className="num"><b>{money(l.pagar)}</b></td><td className="num">{money(l.custo)}</td><td className="num">{l.custo_dia ? money(l.custo_dia) : '–'}</td>
          </tr>
        </Fragment>
      })}
      {L.length === 0 && <tr><td colSpan={13} className="muted" style={{ padding: 14 }}>Ninguém na folha deste mês.</td></tr>}
    </tbody>{L.length > 0 && <tfoot><tr><td>Total</td><td colSpan={9} /><td className="num">{money(d.total_pagar)}</td><td className="num">{money(d.total_custo)}</td><td /></tr></tfoot>}</table></div>
    {(() => { const l = L.find((x) => x.funcionario.id === aberto); return l ? <FolhaDetalhe l={l} d={d} ym={ym} onClose={() => setAberto(null)} /> : null })()}
  </>
}

// Detalhe da folha de uma pessoa: blocos fixos, rótulo à esquerda e valor à direita (25/11/2026).
// Verba que não estiver em nenhum bloco cai em "Outros valores", para nada sumir da tela.
const BLOCOS_FOLHA = [
  ['Proventos', ['salario_base', 'horas_normais_valor', 'horas_extras', 'horas_extras_50', 'horas_extras_100', 'reflexo_dsr', 'ferias_pagas', 'salario_bruto', 'remuneracao']],
  ['Descontos do funcionário', ['desconto_faltas', 'desconto_dsr', 'desconto_atraso','inss_empregado', 'irrf', 'irrf_saldo', 'contribuicao', 'consignado', 'seguro', 'vt_desconto']],
  ['Pagamentos ao funcionário', ['adiantamento', 'adiantamento_liquido', 'saldo_salario', 'vt_a_pagar', 'flash_a_pagar', 'vale_alimentacao']],
  ['Encargos, provisões e benefícios (custo da empresa)', ['fgts', 'inss_patronal', 'provisao_ferias', 'provisao_13', 'encargos_provisoes', 'vt', 'flash', 'outros_beneficios', 'taxa_cooperativa']],
]

function FolhaDetalhe({ l, d, ym, onClose }) {
  const clt = l.tipo === 'CLT', c = l.contagem
  const usadas = new Set(BLOCOS_FOLHA.flatMap(([, ks]) => ks))
  const blocos = [...BLOCOS_FOLHA.map(([t, ks]) => [t, ks.filter((k) => k in l.verbas)]),
    ['Outros valores', Object.keys(l.verbas).filter((k) => !usadas.has(k))]].filter(([, ks]) => ks.length)
  const linha = (rot, v, cls) => <div className={'det-linha' + (cls ? ' ' + cls : '')} key={rot}><span>{rot}</span><b className={'num' + (v < 0 ? ' neg' : '')}>{brl(v)}</b></div>
  return <Modal title={`Folha de ${MESES_LONGOS[ym[1] - 1].toLowerCase()}/${ym[0]} · ${l.funcionario.nome} · ${rotuloTipo(l.tipo)}`} onClose={onClose}
    footer={<button className="btn pri" onClick={onClose}>Fechar</button>}>
    <div className="det-resumo">
      <div><span>Dias trabalhados</span><b>{c.presentes}</b></div>
      <div><span>Horas normais + extras</span><b>{c.horas_normais} h{c.horas_extras ? ` + ${c.horas_extras} h` : ''}</b></div>
      <div><span>Faltas</span><b className={c.faltas ? 'neg' : ''}>{c.faltas || 0}</b></div>
      <div><span>A pagar no mês</span><b>{brl(l.pagar)}</b></div>
      <div><span>Custo da empresa</span><b>{brl(l.custo)}</b></div>
      <div><span>Custo por dia</span><b>{l.custo_dia ? brl(l.custo_dia) : '–'}</b></div>
    </div>
    <div className="det-blocos">
      {blocos.map(([t, ks]) => <section className="det-bloco" key={t}><h4>{t}</h4>{ks.map((k) => linha(fmtVerba[k] || k, l.verbas[k], k === 'salario_bruto' ? 'tot' : ''))}</section>)}
    </div>
    <section className="det-bloco">
      <h4>Como foi calculado</h4>
      {l.valor_hora ? <div className="det-txt">Valor da hora {brl(l.valor_hora)} ({l.diarista ? `diária ÷ ${d.regras.jornada} h` : `salário ÷ ${l.divisor_hora || d.regras.horas_mes} h`}) · extra +{Math.round((clt ? d.regras.adicional_clt : d.regras.adicional) * 100)}% {brl(l.valor_hora_extra)} × {c.horas_extras_50 || 0} h · extra +100% {brl(l.valor_hora_extra_100)} × {c.horas_extras_100 || 0} h = {brl(l.valor_extras)} de extras · {c.sabados || 0} sábado(s) e {c.domingos || 0} domingo(s)/feriado(s) trabalhados · custo por hora {brl(l.custo_hora)}.{(c.por_divisor || []).length > 1 ? ' Os dias até 15/12/2026 usam salário ÷ 220.' : ''}</div> : null}
      <div className="det-txt">Dias: {c.presentes} trabalhados ({c.meio_periodo} meio período) · {c.faltas} faltas · {c.atestados} atestados · {c.ferias} férias · {c.folgas} folgas · {c.dias_uteis} dias úteis no vínculo{c.nao_marcados ? ` · ${c.nao_marcados} dias úteis sem marcação` : ''}.</div>
      {clt && <div className="det-txt">Saldo, FGTS e INSS: digite o valor da contabilidade na tabela para substituir o estimado (o saldo estimado não desconta INSS/IRRF do funcionário).</div>}
      {l.fonte === 'contabilidade' && <div className="det-txt">Valores do Extrato Mensal da contabilidade.</div>}
      {l.observacao ? <div className="det-txt">{l.observacao}</div> : null}
    </section>
  </Modal>
}

function Rateio() {
  const [ym, nav] = useMes()
  const [lin, setLin] = useState(null), [dest, setDest] = useState([])
  useEffect(() => { api(`pessoas/rateio?ano=${ym[0]}&mes=${ym[1]}`).then(setLin); api(`pessoas/presenca?ano=${ym[0]}&mes=${ym[1]}`).then((g) => setDest(g.destinos)) }, [ym])
  const nome = useMemo(() => Object.fromEntries(dest.map((d) => [d.valor, d.rotulo])), [dest])
  if (!lin) return <div className="empty">Carregando…</div>
  const obras = lin.filter((x) => x.destino !== 'escritorio')          // escritório não é custo de obra: fica fora desta tela
  const grupos = {}
  obras.forEach((x) => { (grupos[x.destino] = grupos[x.destino] || []).push(x) })
  const soma = (xs, k) => xs.reduce((s, x) => s + x[k], 0)
  const um = (v) => Math.round(v * 10) / 10
  const ordem = Object.entries(grupos).sort((a, b) => soma(b[1], 'valor') - soma(a[1], 'valor'))
  const total = soma(obras, 'valor')
  const semSalario = [...new Set(obras.filter((x) => !x.valor_hora).map((x) => x.nome))]
  return <>
    <div className="row" style={{ marginBottom: 10 }}>{nav}<span className="spacer" /><span className="muted">hora = salário ÷ 220 (CLT ÷ 210 desde 16/12/2026) · extra +50% (CLT +60%) em dia útil e sábado, +100% em domingo e feriado</span></div>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Custo de mão de obra nas obras" value={brl(total)} hint={`${ordem.filter(([d]) => d !== '(sem local)').length} obras no mês`} />
      <Kpi label="Horas em obra" value={um(soma(obras, 'horas'))} hint={`${um(soma(obras, 'dias'))} dias · ${um(soma(obras, 'horas_extras'))} h extras`} />
      <Kpi label="Pessoas em obra" value={new Set(obras.map((x) => x.func_id)).size} />
      <Kpi label="Sem salário cadastrado" value={semSalario.length} hint={semSalario.join(', ') || 'todos preenchidos'} neg={semSalario.length > 0} />
    </div>
    {ordem.length === 0 ? <div className="card"><div className="empty"><b>Sem horas em obra neste mês</b>Lance a presença com o local (projeto) no Controle de presença.</div></div> : (
      <div className="obra-cards">
        {ordem.map(([d, xs]) => {
          const semLocal = d === '(sem local)'
          return (
            <div key={d} className={'card obra-card' + (semLocal ? ' aviso' : '')}>
              <div className="oc-top">
                <div><b>{semLocal ? 'Presença sem local' : nome[d] || d}</b>
                  <div className="muted">{um(soma(xs, 'dias'))} dias · {um(soma(xs, 'horas'))} h{soma(xs, 'horas_extras') ? ` · ${um(soma(xs, 'horas_extras'))} h extras` : ''} · {xs.length} pessoa{xs.length > 1 ? 's' : ''}</div></div>
                <div className="oc-total">{brl(soma(xs, 'valor'))}</div>
              </div>
              {semLocal && <div className="warn-t" style={{ fontSize: 12.5 }}>Dias marcados como presente sem obra escolhida: escolha o local no Controle de presença para o custo ir para o projeto certo.</div>}
              <div className="oc-pessoas">
                {xs.sort((a, b) => b.valor - a.valor).map((x) => (
                  <div key={x.func_id} className="oc-p">
                    <div><span>{x.nome}</span><div className={x.valor_hora ? 'muted' : 'warn-t'}>{x.dias} d · {x.horas} h{x.horas_extras ? ` (+${x.horas_extras} h extra)` : ''} · hora {brl(x.valor_hora)}</div></div>
                    <b>{brl(x.valor)}</b>
                  </div>))}
              </div>
              <div className="oc-bar"><i style={{ width: `${Math.max(3, (soma(xs, 'valor') / (total || 1)) * 100)}%` }} /></div>
            </div>)
        })}
      </div>)}
    <div className="muted" style={{ marginTop: 10, fontSize: 12.5 }}>Soma no custo e na DRE de cada projeto, não na DRE mensal (que recebe o valor pago pela folha). Dias no Escritório não aparecem aqui.</div>
  </>
}
export { Folha, ImportarContabil, AjusteInput, FolhaDetalhe, Rateio, useMes }
// abas do RH em 3 grupos. 4/12/2026: a folha saiu daqui e virou o item "Folha de pagamento" (pages/FolhaPagamento.jsx)
const GRUPOS_RH = [
  ['pessoas', 'Pessoas', [['painel', 'Painel de pessoal'], ['indicadores', 'Indicadores'], ['fichas', 'Funcionários e benefícios'], ['desligados', 'Desligados e rescisões'], ['terceiros', 'Terceiros'], ['ficha', 'Ficha do funcionário'], ['admissao', 'Admissão'], ['ferias', 'Férias'], ['banco', 'Banco de horas']]],
  ['sst', 'Segurança e saúde', [['vencimentos', 'Vencimentos e documentos'], ['epi', 'EPI (NR-6)'], ['clima', 'Clima e riscos (NR-1)']]],
  ['desenv', 'Desenvolvimento', [['avaliacoes', 'Avaliação de desempenho']]],
]
const ABAS_FOLHA = { fechamento: 'resumo', folha: 'completa', rateio: 'rateio' }     // abas antigas do RH que foram para a Folha
export default function Rh() {
  const { bump, go } = useApp()
  const [aba, setAba] = useState(() => { try { const a = localStorage.getItem('aba_rh') || 'painel'; return ABAS_FOLHA[a] ? 'painel' : a } catch { return 'painel' } })
  const [toast, setToast] = useToast()
  const ir = (a) => {
    if (ABAS_FOLHA[a]) { try { localStorage.setItem('aba_folha', ABAS_FOLHA[a]) } catch { /* ok */ } go('folha'); return }
    setAba(a); try { localStorage.setItem('aba_rh', a) } catch { /* ok */ }
  }
  const salvo = (m) => { if (m) setToast(m); bump() }
  const grupo = GRUPOS_RH.find((g) => g[2].some(([k]) => k === aba)) || GRUPOS_RH[0]
  return <div>
    <div className="seg" style={{ marginBottom: 8 }}>{GRUPOS_RH.map(([k, rot, abas]) => <button key={k} className={grupo[0] === k ? 'on' : ''} onClick={() => ir(abas[0][0])}>{rot}</button>)}</div>
    <Tabs value={aba} onChange={ir} tabs={grupo[2]} />
    {aba === 'painel' && <><AlertasRh ir={ir} /><PainelRh /></>}{aba === 'ficha' && <Ficha />}
    {aba === 'fichas' && <Fichas salvo={salvo} />}{aba === 'desligados' && <Fichas key="desl" salvo={salvo} vista="desligados" />}{aba === 'terceiros' && <Terceiros />}
    {aba === 'indicadores' && <Indicadores />}{aba === 'admissao' && <Admissao />}{aba === 'ferias' && <Ferias />}{aba === 'banco' && <BancoHoras />}
    {aba === 'vencimentos' && <Vencimentos />}{aba === 'epi' && <Epi />}{aba === 'clima' && <Clima />}{aba === 'avaliacoes' && <Avaliacoes />}
    {toast}
  </div>
}
