// RH: fechamento do mês guiado (com a agenda de pagamentos da folha), painel de custo de pessoal e ficha do funcionário.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, brl, dateBR, MESES_LONGOS, money, pct, useApp } from '../lib'
import { Badge, Kpi } from '../components/ui'
import { rotuloArea, rotuloTipo } from '../components/PessoasParam'

const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const VERBA = { salario_bruto: 'Salário bruto', remuneracao: 'Remuneração', vale_alimentacao: 'Vale-alimentação', vt: 'Vale-transporte (vales − desconto 6%)', flash: 'Cartão Flash', fgts: 'FGTS', inss_patronal: 'INSS patronal',
  provisao_ferias: 'Provisão de férias', provisao_13: 'Provisão de 13º', encargos_provisoes: 'Encargos sobre provisões', taxa_cooperativa: 'Taxa da cooperativa', outros_beneficios: 'Outros benefícios' }

export function useMesRh() {
  const { ano, mesFech } = useApp()
  // 4/12/2026 (usuário): abre e acompanha o Ano / Fechamento escolhidos no alto da tela
  const [ym, setYm] = useState(() => [Number(ano), Number(mesFech)])
  useEffect(() => { setYm([Number(ano), Number(mesFech)]) }, [ano, mesFech])
  const mover = (k) => setYm(([y, m]) => { const t = y * 12 + (m - 1) + k; return [Math.floor(t / 12), (t % 12) + 1] })
  const nav = <div className="row" style={{ gap: 4 }}><button className="btn sm" onClick={() => mover(-1)} aria-label="Mês anterior">‹</button><b className="pres-mes">{MESES_LONGOS[ym[1] - 1]} {ym[0]}</b><button className="btn sm" onClick={() => mover(1)} aria-label="Próximo mês">›</button></div>
  return [ym, nav]
}

function Barras({ itens, cor = 'var(--slate)' }) {
  const mx = Math.max(...itens.map((i) => Math.abs(i.v)), 1)
  return <table className="t"><tbody>{itens.map((i) => <tr key={i.n}><td>{i.n}{i.s && <div className="muted" style={{ fontSize: 11.5 }}>{i.s}</div>}
    <div style={{ height: 6, marginTop: 3, borderRadius: 3, background: cor, width: `${Math.max(2, (Math.abs(i.v) / mx) * 100)}%` }} /></td><td className="num">{i.x || brl(i.v)}</td></tr>)}</tbody></table>
}

// prazos calculados pela data de admissão: [tom, título, detalhe]
export function prazos(f, tipo) {
  if (!f.admissao) return [['warn', 'Sem data de admissão', 'Sem a data não dá para acompanhar férias nem experiência.']]
  const dia = (s) => new Date(s + 'T00:00:00'), hoje = dia(hojeISO()), adm = dia(f.admissao), iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const dias = Math.round((hoje - adm) / 864e5), ate = (d) => Math.round((d - hoje) / 864e5), mais = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }, anosDepois = (n) => { const x = new Date(adm); x.setFullYear(x.getFullYear() + n); return x }
  const out = []
  if (dias >= 0 && dias <= 90) { const f45 = mais(adm, 45), f90 = mais(adm, 90), prox = ate(f45) >= 0 ? f45 : f90; out.push(['warn', `Em experiência: vence em ${dateBR(iso(prox))}`, `Admitido há ${dias} dias. Faltam ${ate(prox)} dias para decidir a efetivação.`]) }
  if (tipo === 'CLT') {
    const anos = Math.floor(dias / 365.25)
    if (anos >= 1) { const lim = anosDepois(anos + 1), n = ate(lim); out.push([n < 90 ? 'bad' : 'warn', `Férias: tirar até ${dateBR(iso(lim))}`, `${anos} período(s) completo(s) desde a admissão; prazo em ${n} dias. Estimativa pela data de admissão: não considera férias já tiradas.`]) }
    else { const c = anosDepois(1); out.push(['ok', `Primeiras férias a partir de ${dateBR(iso(c))}`, `Completa 1 ano em ${ate(c)} dias.`]) }
  }
  return out
}
const Aviso = ({ tom, titulo, children }) => <div className="row" style={{ gap: 8, alignItems: 'flex-start', padding: '6px 0', flexWrap: 'nowrap' }}><Badge tone={tom}>{tom === 'ok' ? '✓' : '!'}</Badge><div><b>{titulo}</b><div className="muted">{children}</div></div></div>

function useFolha(ym, extra) {
  const { refreshKey } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const load = useCallback(() => {
    const qs = `ano=${ym[0]}&mes=${ym[1]}`
    Promise.all([api(`pessoas/folha?${qs}`), ...(extra || []).map((f) => f(qs))]).then(([folha, ...r]) => { setD({ folha, r }); setErro('') }).catch((e) => setErro(e.message))
  }, [ym[0], ym[1]]) // eslint-disable-line
  useEffect(() => { setD(null); load() }, [load, refreshKey])
  return [d, erro, load]
}

// ------------------------------------------------------------------ fechamento do mês guiado + agenda de pagamentos
export function Fechamento({ ir, salvo }) {
  const { go } = useApp()
  const [ym, nav] = useMesRh()
  const [d, erro, load] = useFolha(ym, [(qs) => api(`pessoas/presenca?${qs}`), () => api('pessoas/folha/gerar', { method: 'POST', body: { ano: ym[0], mes: ym[1], simular: true } })])
  const [busy, setBusy] = useState(false)
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const fo = d.folha, [g, sim] = d.r, L = fo.linhas, hoje = hojeISO(), nomeMes = `${MESES_LONGOS[ym[1] - 1].toLowerCase()}/${ym[0]}`
  const marcados = Object.keys(g.marcacoes).length, naoMarc = L.reduce((a, l) => a + l.contagem.nao_marcados, 0), esperados = marcados + naoMarc, pp = esperados ? marcados / esperados : 0
  const prevPend = Object.keys(g.previstos || {}).filter((k) => k.split(':')[1] <= hoje).length
  const semLocal = Object.values(g.marcacoes).filter((m) => ['P', 'M'].includes(m.situacao) && !m.locais.length).length
  const semValor = L.filter((l) => l.tipo !== 'TERCEIRIZADO' && !l.funcionario.salario), semDiaria = []          // 4/12/2026: a hora da obra é salário ÷ 220; não há mais diária de obra a preencher
  const semAdm = L.filter((l) => !l.funcionario.admissao), pendCad = semValor.length + semDiaria.length
  const contas = sim.contas || [], dup = contas.filter((c) => c.manuais?.length)
  const faltam = contas.filter((c) => c.sugerir && (!c.situacao || c.situacao === 'nova'))            // ainda não existem em Contas a pagar
  const manter = contas.filter((c) => c.sugerir && !['paga', 'conciliada'].includes(c.situacao))      // as novas + as já geradas (para não removê-las)
  const existentes = contas.filter((c) => c.situacao && c.situacao !== 'nova')
  const esperando = contas.filter((c) => c.pendente && c.situacao === 'nova')                 // saldo/cooperado/estágio sem presença completa
  const agenda = {}; contas.forEach((c) => (agenda[c.vencimento] = agenda[c.vencimento] || []).push(c))
  const soma = (a) => a.reduce((s, c) => s + c.valor, 0)
  async function confirmar() {
    setBusy(true)
    try { const r = await api('pessoas/confirmar', { method: 'POST', body: { de: g.dias[0].data, ate: g.dias[g.dias.length - 1].data } }); salvo(`${r.confirmados} presença(s) confirmada(s) no local previsto.`); load() } catch (e) { window.alert(e.message) }
    setBusy(false)
  }
  async function gerar() {
    if (!window.confirm(`Gerar ${faltam.length} conta(s) a pagar da folha de ${nomeMes}, somando ${brl(soma(faltam))}?\n\n${dup.length ? `As ${dup.length} que já existem digitadas à mão em Custos ficam de fora.` : 'Cada uma entra em Custos no mês em que é paga.'}`)) return
    setBusy(true)
    try { const r = await api('pessoas/folha/gerar', { method: 'POST', body: { ano: ym[0], mes: ym[1], refs: manter.map((c) => c.ref) } }); salvo(`Contas a pagar da folha geradas: ${faltam.length} novas (${brl(soma(faltam))}).`); load() } catch (e) { window.alert(e.message) }
    setBusy(false)
  }
  const passos = [
    { st: pp >= 0.999 ? 'ok' : marcados ? 'warn' : 'bad', t: 'Presença do mês lançada', d: <>{marcados} de {esperados} dias úteis{ym[1] === new Date().getMonth() + 1 ? ' até hoje' : ''} ({pct(pp)}). {naoMarc} sem marcação{semLocal ? ` · ${semLocal} presença(s) sem obra` : ''}.
        <div style={{ height: 8, background: 'var(--line-2)', borderRadius: 4, marginTop: 6, maxWidth: 420 }}><div style={{ height: 8, borderRadius: 4, background: 'var(--slate)', width: `${pp * 100}%` }} /></div></>,
      b: <>{prevPend > 0 && <button className="btn sm gold" disabled={busy} onClick={confirmar}>Confirmar {prevPend} previstos</button>}<button className="btn sm" onClick={() => go('presenca')}>Abrir presença</button></> },
    { st: !pendCad ? 'ok' : semValor.length ? 'bad' : 'warn', t: 'Cadastro das pessoas completo', d: pendCad ? <>{semValor.length > 0 && <>Sem salário ou valor: {semValor.map((l) => l.funcionario.nome).join(', ')}. </>}{semDiaria.length > 0 && <>Em obra sem diária de obra: {semDiaria.map((l) => l.funcionario.nome).join(', ')}. </>}</> : 'Salários e benefícios preenchidos.', b: <button className="btn sm" onClick={() => ir('fichas')}>Abrir fichas</button> },
    { st: pp >= 0.999 && !semValor.length ? 'ok' : 'warn', t: 'Folha calculada', d: <>A pagar {brl(fo.total_pagar)} · custo da empresa {brl(fo.total_custo)}.{pp < 0.999 ? ' Valor provisório: muda quando a presença for completada.' : ''}</>, b: <button className="btn sm" onClick={() => ir('folha')}>Ver a folha</button> },
    { st: !faltam.length && contas.length ? 'ok' : existentes.length ? 'warn' : 'bad', t: 'Contas a pagar da folha geradas', d: !contas.length ? 'Ninguém na folha deste mês.' : faltam.length ? <>{faltam.length} de {contas.length} ainda não existem em Contas a pagar ({brl(soma(faltam))}).{dup.length ? ` ${dup.length} já parecem digitadas à mão em Custos e ficam de fora.` : ''}{esperando.length ? ` ${esperando.length} (saldo, cooperado ou estágio) esperam a presença do mês completa: ${[...new Set(esperando.map((c) => c.fornecedor))].join(', ')}.` : ''}</> : `Todas as ${contas.length} contas já existem${dup.length ? ` (${dup.length} lançadas à mão)` : ''}.`,
      b: faltam.length > 0 && <button className="btn sm gold" disabled={busy} onClick={gerar}>Gerar as {faltam.length} que faltam</button> },
    { st: fo.contas_geradas > 0 && fo.contas_pagas >= fo.contas_geradas ? 'ok' : fo.contas_pagas ? 'warn' : 'bad', t: 'Pagas e conciliadas', d: fo.contas_geradas ? `${fo.contas_pagas} de ${fo.contas_geradas} contas geradas pelo sistema já foram pagas.` : 'Depende do passo anterior.', b: <button className="btn sm" onClick={() => go('pagar')}>Contas a pagar</button> },
  ]
  const feitos = passos.filter((p) => p.st === 'ok').length
  const pessoasPend = L.filter((l) => l.contagem.nao_marcados > 0).sort((a, b) => b.contagem.nao_marcados - a.contagem.nao_marcados).map((l) => ({ n: l.funcionario.nome, s: `${l.contagem.presentes} dia(s) lançado(s)`, v: l.contagem.nao_marcados, x: `${l.contagem.nao_marcados} dias` }))
  return <>
    <div className="row" style={{ marginBottom: 12 }}>{nav}<Badge tone={feitos === 5 ? 'ok' : feitos ? 'warn' : 'bad'}>{feitos} de 5 passos concluídos</Badge><span className="spacer" /><span className="muted">Cada passo fica verde quando os dados confirmam.</span></div>
    <div className="grid g2" style={{ gridTemplateColumns: 'minmax(0,2fr) minmax(0,1fr)' }}>
      <div className="card">{passos.map((p, i) => (
        <div key={p.t} className="row" style={{ gap: 12, padding: '12px 0', borderBottom: i < 4 ? '1px solid var(--line-2)' : 0, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
          <Badge tone={p.st}>{p.st === 'ok' ? '✓' : i + 1}</Badge><div style={{ flex: 1 }}><b>{p.t}</b><div className="muted">{p.d}</div></div><div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>{p.b}</div></div>))}</div>
      <div className="card"><h2>Dias sem marcação por pessoa</h2><div className="sub">Quem está segurando o fechamento.</div>{pessoasPend.length ? <Barras itens={pessoasPend} cor="var(--gold)" /> : <div className="muted">Ninguém com pendência.</div>}
        {semAdm.length > 0 && <div className="note" style={{ marginTop: 10 }}>{semAdm.length} pessoa(s) sem data de admissão: {semAdm.map((l) => l.funcionario.nome).join(', ')}.</div>}</div>
    </div>
    <div className="card" style={{ marginTop: 14 }}>
      <h2>Agenda de pagamentos da folha</h2><div className="sub">Cada pagamento na data em que é feito: adiantamento, saldo, VT e Flash, encargos e cooperados.</div>
      {dup.length > 0 && <div className="note" style={{ marginBottom: 10 }}><b>{dup.length} de {contas.length}</b> pagamentos já parecem existir digitados à mão em Custos no mesmo mês e linha. Eles não são gerados de novo, para não contar duas vezes.</div>}
      {Object.keys(agenda).sort().map((dt) => (
        <details key={dt} open={dt >= hoje && Object.keys(agenda).sort().find((x) => x >= hoje) === dt}>
          <summary style={{ cursor: 'pointer', padding: '6px 0' }}><b>{dateBR(dt)}</b> · {agenda[dt].length} pagamento(s) · {brl(soma(agenda[dt]))} {dt < hoje ? <Badge tone="bad">data já passou</Badge> : (new Date(dt) - new Date(hoje)) / 864e5 <= 7 ? <Badge tone="warn">nos próximos 7 dias</Badge> : null}</summary>
          <table className="t"><tbody>{agenda[dt].map((c) => <tr key={c.ref}><td>{c.descricao}{c.manuais?.length > 0 && <div><Badge tone="warn">já existe à mão</Badge> <span className="muted">{c.manuais[0]}</span></div>}</td><td>{c.empresa}</td>
            <td>{c.situacao && c.situacao !== 'nova' ? <Badge tone={['paga', 'conciliada'].includes(c.situacao) ? 'ok' : 'info'}>{c.situacao}</Badge> : <span className="muted">a gerar</span>}</td><td className="num">{money(c.valor)}</td></tr>)}</tbody></table>
        </details>))}
      {contas.length === 0 && <div className="muted">Nenhum pagamento neste mês.</div>}
    </div>
  </>
}

// ------------------------------------------------------------------ painel de custo de pessoal
export function PainelRh() {
  const [ym, nav] = useMesRh()
  const [d, erro] = useFolha(ym)
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const L = d.folha.linhas, custo = L.reduce((a, l) => a + l.custo, 0), prov = L.reduce((a, l) => a + (l.verbas.provisao_ferias || 0) + (l.verbas.provisao_13 || 0), 0)
  const por = (chave, rot) => { const o = {}; L.forEach((l) => { const k = rot(chave(l)); o[k] = o[k] || { n: k, v: 0, q: 0 }; o[k].v += l.custo; o[k].q++ }); return Object.values(o).sort((a, b) => b.v - a.v).map((x) => ({ n: x.n, s: `${x.q} pessoa(s) · ${pct(x.v / (custo || 1))}`, v: x.v })) }
  const tipos = {}; L.forEach((l) => { tipos[rotuloTipo(l.tipo)] = (tipos[rotuloTipo(l.tipo)] || 0) + 1 })
  const avisos = L.flatMap((l) => prazos(l.funcionario, l.tipo).filter((a) => a[0] !== 'ok').map((a) => [l.funcionario.nome, ...a]))
  return <>
    <div className="row" style={{ marginBottom: 12 }}>{nav}</div>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Custo de pessoal no mês" value={brl(custo)} hint="salários, benefícios, encargos e provisões" neg={false} />
      <Kpi label="A pagar" value={brl(d.folha.total_pagar)} hint="o que sai do caixa pela folha do mês" neg={false} />
      <Kpi label="Provisão de férias e 13º" value={brl(prov)} hint="reservado no mês, pago depois" neg={false} />
      <Kpi label="Pessoas na folha" value={L.length} hint={Object.entries(tipos).map(([k, v]) => `${v} ${k}`).join(' · ')} neg={false} />
    </div>
    <div className="grid g3">
      <div className="card"><h2>Custo por área</h2><div className="sub">Quanto cada área pesa no custo do mês.</div><Barras itens={por((l) => l.funcionario.area, rotuloArea)} /></div>
      <div className="card"><h2>Custo por tipo de vínculo</h2><div className="sub">CLT, cooperados e estagiários.</div><Barras itens={por((l) => l.tipo, rotuloTipo)} cor="var(--gold)" /></div>
      <div className="card"><h2>Custo por pessoa</h2><div className="sub">Do maior para o menor.</div><div className="tablewrap" style={{ maxHeight: 320, border: 0 }}><Barras itens={[...L].sort((a, b) => b.custo - a.custo).map((l) => ({ n: l.funcionario.nome, s: `${rotuloTipo(l.tipo)} · ${rotuloArea(l.funcionario.area)}`, v: l.custo }))} /></div></div>
    </div>
    <div className="card" style={{ marginTop: 14 }}><h2>Alertas do RH</h2><div className="sub">Prazos calculados pela data de admissão de cada pessoa.</div>
      <div className="grid g3">{avisos.map(([n, tom, t, det]) => <Aviso key={n + t} tom={tom} titulo={`${n}: ${t}`}>{det}</Aviso>)}{avisos.length === 0 && <div className="muted">Nenhum alerta.</div>}</div></div>
  </>
}

// ------------------------------------------------------------------ ficha do funcionário
// Recibo de pagamento no mesmo layout do recibo da contabilidade (2 vias). Com o Extrato Mensal importado sai IGUAL ao
// da contabilidade; sem ele, sai a prévia calculada pelo sistema, marcada como prévia (18/11/2026).
async function recibo(l, ym, calculo = 'mensal') {
  const w = window.open('', '_blank'); if (!w) return window.alert('O navegador bloqueou a janela do recibo. Libere os pop-ups para este endereço.')
  let h
  try { h = await api(`pessoas/holerite?func_id=${l.funcionario.id}&ano=${ym[0]}&mes=${ym[1]}&calculo=${calculo}`) } catch (e) { w.close(); return window.alert(e.message) }
  const e = (s) => String(s ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))
  const m = (v) => (v == null || v === '' ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  const f = h.funcionario, b = h.bases, mesRot = `${MESES_LONGOS[ym[1] - 1]} de ${ym[0]}`
  const linhas = h.rubricas.map((r) => `<tr><td class="c">${e(r.codigo)}</td><td>${e(r.descricao)}</td><td class="n">${e(r.referencia)}</td><td class="n">${r.tipo === 'P' ? m(r.valor) : ''}</td><td class="n">${r.tipo === 'D' ? m(r.valor) : ''}</td></tr>`).join('')
  const vazio = '<tr class="vz"><td class="c"></td><td></td><td></td><td></td><td></td></tr>'.repeat(Math.max(0, 12 - h.rubricas.length))
  const via = `<div class="via"><div class="rec"><div class="cab"><div><b>${e(h.empresa.nome)}</b><br>CNPJ: ${e(h.empresa.cnpj)}</div><div class="cc">CC: GERAL<br>Mensalista</div><div class="dir">${e(h.calculo_rotulo)}<br>${mesRot}</div></div>
    <div class="func"><div><small>Código</small>${e(f.codigo)}</div><div class="nm"><small>Nome do Funcionário</small>${e(f.nome)}<br>${e(f.cargo)}</div><div><small>CBO</small>${e(f.cbo)}</div><div><small>Admissão</small>${f.admissao ? f.admissao.split('-').reverse().join('/') : ''}</div></div>
    <table><thead><tr><th class="c">Código</th><th>Descrição</th><th>Referência</th><th>Vencimentos</th><th>Descontos</th></tr></thead><tbody>${linhas}${vazio}</tbody>
    <tfoot><tr><td colspan="3" rowspan="2" class="msg">${h.fonte === 'previa' ? 'PRÉVIA calculada pelo sistema — o recibo oficial é o da contabilidade.' : ''}</td><td class="n"><small>Total de Vencimentos</small>${m(h.proventos)}</td><td class="n"><small>Total de Descontos</small>${m(h.descontos)}</td></tr>
    <tr><td class="n"><small>Valor Líquido</small>⇨</td><td class="n liq">${m(h.liquido)}</td></tr></tfoot></table>
    <div class="bases"><div><small>Salário Base</small>${m(b.salario_base)}</div><div><small>Sal. Contr. INSS</small>${m(b.sal_contr_inss)}</div><div><small>Base Cálc. FGTS</small>${m(b.base_fgts)}</div><div><small>F.G.T.S do Mês</small>${m(b.fgts_mes)}</div><div><small>Base Cálc. IRRF</small>${m(b.base_irrf)}</div></div></div>
    <div class="ass"><div class="txt">Declaro ter recebido a importância líquida discriminada neste recibo.</div><div>____/____/______<br><small>Data</small></div><div>________________________<br><small>Assinatura do Funcionário</small></div></div></div>`
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Recibo ${e(f.nome)} ${ym[1]}/${ym[0]}</title><style>
    @page{size:A4;margin:10mm}body{font:11px "Courier New",monospace;color:#111;margin:0}.via{display:flex;gap:6px;margin-bottom:14mm;page-break-inside:avoid}.rec{flex:1;border:1px solid #333}
    .cab{display:flex;justify-content:space-between;padding:4px 6px;border-bottom:1px solid #333}.cab .cc{text-align:center}.cab .dir{text-align:right}
    .func{display:flex;gap:10px;padding:3px 6px;border-bottom:1px solid #333}.func .nm{flex:1}small{display:block;font:8px Arial,sans-serif;color:#444}
    table{width:100%;border-collapse:collapse}th{font:9px Arial,sans-serif;border-bottom:1px solid #333;border-right:1px solid #333;padding:2px 4px}td{padding:1px 4px;border-right:1px solid #333}
    td.c,th.c{width:40px;text-align:right}td.n{text-align:right;width:90px}tr.vz td{height:13px}tfoot td{border-top:1px solid #333}.liq{font-weight:bold}.msg{font:bold 10px Arial,sans-serif;color:#9C0006;vertical-align:middle}
    .bases{display:flex;border-top:1px solid #333}.bases div{flex:1;text-align:center;padding:2px}.ass{width:38px;border:1px solid #333;writing-mode:vertical-rl;transform:rotate(180deg);display:flex;justify-content:space-around;font:8px Arial,sans-serif;padding:4px 2px}
  </style></head><body>${via}${via}</body></html>`)
  w.document.close()
  w.focus(); setTimeout(() => w.print(), 300)          // impressão chamada daqui: a CSP não deixa script dentro da janela
}

export function Ficha() {
  const [ym, nav] = useMesRh()
  const [d, erro] = useFolha(ym, [() => api('estoque/saidas')])
  const [nome, setNome] = useState('')
  const entregasTodas = useMemo(() => (d ? d.r[0].filter((s) => s.centro) : []), [d])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const L = d.folha.linhas, l = L.find((x) => x.funcionario.nome === nome) || L[0]
  if (!l) return <div className="card"><div className="empty"><b>Ninguém na folha deste mês</b></div></div>
  const f = l.funcionario, p1 = semAcento(f.nome).split(' ')[0]
  const comp = Object.keys(VERBA).filter((k) => l.verbas[k] > 0 && !(k === 'salario_bruto' && l.verbas.remuneracao)).map((k) => ({ n: VERBA[k], v: l.verbas[k], s: `${pct(l.verbas[k] / (l.custo || 1))} do custo` })).sort((a, b) => b.v - a.v)
  const entregas = entregasTodas.filter((s) => semAcento(s.quem || '').split(' ')[0] === p1)
  const pr = prazos(f, l.tipo)
  return <>
    <div className="row" style={{ marginBottom: 12 }}>{nav}
      <select value={l.funcionario.nome} onChange={(e) => setNome(e.target.value)} aria-label="Funcionário">{L.map((x) => <option key={x.funcionario.id}>{x.funcionario.nome}</option>)}</select>
      <span className="spacer" /><button className="btn" onClick={() => recibo(l, ym)}>Imprimir recibo do mês</button>{l.tipo === 'CLT' && <button className="btn" onClick={() => recibo(l, ym, 'adiantamento')}>Recibo do adiantamento</button>}{l.fonte === 'contabilidade' ? <Badge tone="ok">valores da contabilidade</Badge> : l.tipo === 'CLT' ? <Badge tone="warn">prévia (extrato não importado)</Badge> : null}</div>
    <div className="card">
      <div className="row" style={{ gap: 6 }}><h2 style={{ margin: 0 }}>{f.nome}</h2><Badge>{f.funcao || '–'}</Badge><Badge>{rotuloTipo(l.tipo)}</Badge><Badge>{rotuloArea(f.area)}</Badge><Badge>{f.empresa}</Badge>
        <Badge tone={f.admissao ? '' : 'warn'}>{f.admissao ? `admissão ${dateBR(f.admissao)}` : 'sem data de admissão'}</Badge></div>
      <div className="grid g4" style={{ marginTop: 12 }}>
        <Kpi small label="Custo no mês" value={brl(l.custo)} hint={`a pagar ${brl(l.pagar)}`} neg={false} />
        <Kpi small label="Valor da hora" value={l.valor_hora ? brl(l.valor_hora) : '–'} hint={l.valor_hora_extra ? `hora extra ${brl(l.valor_hora_extra)}` : ''} neg={false} />
        <Kpi small label="Dias lançados" value={l.contagem.presentes} hint={`${l.contagem.horas_normais} h normais${l.contagem.horas_extras ? ` + ${l.contagem.horas_extras} h extras` : ''}`} neg={false} />
        <Kpi small label="Faltas e atestados" value={`${l.contagem.faltas} / ${l.contagem.atestados}`} hint={`${l.contagem.ferias} dia(s) de férias · ${l.contagem.folgas} folga(s)`} neg={l.contagem.faltas > 0} />
      </div>
      {l.contagem.nao_marcados > 0 && <div className="note" style={{ marginTop: 10 }}>{l.contagem.nao_marcados} dias úteis sem presença neste mês: o custo por dia ({l.custo_dia ? brl(l.custo_dia) : '–'}) fica inflado, porque divide o mês inteiro pelos poucos dias lançados.</div>}
    </div>
    <div className="grid g3" style={{ marginTop: 14 }}>
      <div className="card"><h2>Composição do custo</h2><div className="sub">De onde vem o custo desta pessoa no mês.</div><Barras itens={comp} /></div>
      <div className="card"><h2>Prazos e pendências</h2><div className="sub">Calculados pela data de admissão.</div>{pr.map(([tom, t, det]) => <Aviso key={t} tom={tom} titulo={t}>{det}</Aviso>)}{pr.length === 0 && <Aviso tom="ok" titulo="Nada pendente" />}
        {!f.salario && l.tipo !== 'TERCEIRIZADO' && <Aviso tom="bad" titulo="Sem salário ou valor cadastrado">Preencha em Funcionários e benefícios.</Aviso>}</div>
      <div className="card"><h2>EPI, uniforme e ferramentas</h2><div className="sub">Requisições do estoque para centros internos com o primeiro nome desta pessoa.</div>
        {entregas.length ? <div className="tablewrap" style={{ maxHeight: 300, border: 0 }}><table className="t"><tbody>{entregas.map((s) => <tr key={s.id}><td>{dateBR(s.data)}</td><td>{s.item}<div className="muted" style={{ fontSize: 11.5 }}>{s.centro}</div></td><td className="num">{s.qtd}</td></tr>)}</tbody></table></div>
          : <div className="muted">Nenhuma entrega encontrada com este nome. Ao lançar a requisição para EPI, Uniforme ou Ferramentas, use o nome da pessoa em “Quem retirou”.</div>}</div>
    </div>
  </>
}
