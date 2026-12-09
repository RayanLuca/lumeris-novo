// RH – gestão de pessoas (18/11/2026): vencimentos e documentos, férias, EPI (NR-6), indicadores, admissão,
// banco de horas, avaliação de desempenho e clima (NR-1). Servidor: backend/lumeris/rh.py (rotas /api/rh/*).
import { Fragment, useCallback, useEffect, useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api, brl, dateBR, download, fileToBase64, MESES_LONGOS, useApp } from '../lib'
import { Badge, ChartTip, COLORS, Field, Kpi, Legend, Modal } from '../components/ui'
import { useMesRh } from './RhNovo'

const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const somaDias = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const somaMeses = (iso, n) => { const d = new Date(iso + 'T00:00:00'); const dia = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); const ult = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); d.setDate(Math.min(dia, ult)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const rotMes = (ym) => `${MESES_LONGOS[Number(ym.slice(5)) - 1].slice(0, 3)}/${ym.slice(2, 4)}`
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const TOM = { ok: 'ok', vence: 'warn', vencido: 'bad', falta: 'bad', sem: '' }
const ROT_SIT = { ok: 'em dia', vence: 'vence em breve', vencido: 'vencido', falta: 'falta', sem: 'sem validade' }

function useRh(rota) {
  const { refreshKey } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const load = useCallback(() => api(rota).then((x) => { setD(x); setErro('') }).catch((e) => setErro(e.message)), [rota])
  useEffect(() => { load() }, [load, refreshKey])
  return [d, load, erro]
}
const Carregando = ({ erro }) => erro ? <div className="err">{erro}</div> : <div className="empty">Carregando…</div>

function imprimir(titulo, corpo) {
  const w = window.open('', '_blank'); if (!w) return window.alert('O navegador bloqueou a janela de impressão. Libere os pop-ups para este endereço.')
  w.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><style>body{font:13px system-ui,sans-serif;margin:32px;color:#111}h1{font-size:17px;margin:0 0 4px}h2{font-size:14px;margin:18px 0 6px}table{border-collapse:collapse;width:100%;margin-top:10px}th,td{padding:6px 7px;border:1px solid #bbb;text-align:left;vertical-align:top}th{background:#eee}.ass{margin-top:60px;display:flex;gap:50px}.ass div{flex:1;border-top:1px solid #111;padding-top:6px;text-align:center}.q td.op{width:42px;text-align:center}.mut{color:#555}</style></head><body>${corpo}</body></html>`)
  w.document.close()
  w.focus(); setTimeout(() => w.print(), 300)          // impressão chamada daqui: a CSP não deixa script dentro da janela
}

// ================================================================== alertas (topo do painel de pessoal)
export function AlertasRh({ ir }) {
  const [a] = useRh('rh/alertas')
  if (!a) return null
  const bloq = a.documentos.filter((x) => x.bloqueia).length
  const itens = [
    ['vencimentos', 'Documentos de segurança', a.documentos.filter((x) => x.situacao !== 'falta').length, a.documentos.filter((x) => x.situacao === 'falta').length, bloq ? `${bloq} bloqueio(s) na escala de obra` : null],
    ['ferias', 'Férias', a.ferias.filter((x) => x.situacao === 'vencido').length, a.ferias.filter((x) => x.situacao === 'vence').length, null],
    ['epi', 'EPI: troca / CA', a.epi.filter((x) => x.situacao === 'vencido').length, a.epi.filter((x) => x.situacao === 'vence').length, null],
    ['admissao', 'Admissão incompleta', a.admissao.length, 0, null],
    ['banco', 'Banco de horas', a.banco_horas.filter((x) => x.vencidas > 0).length, a.banco_horas.filter((x) => x.a_vencer > 0).length, null],
  ]
  const tot = itens.reduce((s, x) => s + x[2] + x[3], 0)
  return <div className="card" style={{ marginBottom: 14 }}>
    <div className="row"><h2 style={{ margin: 0 }}>Central de alertas do RH</h2>{tot ? <Badge tone="warn">{tot} pendência(s)</Badge> : <Badge tone="ok">tudo em dia</Badge>}</div>
    <div className="grid g5" style={{ marginTop: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>{itens.map(([aba, t, urg, at, extra]) => (
      <button key={aba} className="card kpi small" style={{ textAlign: 'left', cursor: 'pointer', border: urg ? '1px solid var(--bad)' : undefined }} onClick={() => ir(aba)}>
        <div className="lab">{t}</div><div className={'val' + (urg ? ' neg' : '')}>{urg + at}</div>
        <div className="hint">{urg ? `${urg} vencido(s)` : 'nada vencido'}{at ? ` · ${at} a vencer/pendente(s)` : ''}{extra ? ` · ${extra}` : ''}</div></button>))}</div>
  </div>
}

// ================================================================== documentos e vencimentos
const COLS_DOC = ['ASO', 'NR35', 'NR10', 'NR10SEP', 'NR06', 'CNH']
function DocModal({ inicial, tipos, pessoas, onClose, feito }) {
  const [f, setF] = useState({ emissao: hoje(), ...inicial }), [arq, setArq] = useState(null), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const t = tipos.find((x) => x.tipo === f.tipo)
  const validadeAuto = !f.validade && f.emissao && t?.meses ? somaMeses(f.emissao, t.meses) : null
  async function salvar() {
    setBusy(true); setErro('')
    try {
      const corpo = { ...f, ...(arq ? { arquivo_nome: arq.name, arquivo_base64: await fileToBase64(arq) } : {}) }
      if (f.id) await api(`rh/documentos/${f.id}`, { method: 'PUT', body: corpo }); else await api('rh/documentos', { method: 'POST', body: corpo })
      feito('Documento salvo.')
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  return <Modal title={f.id ? 'Editar documento' : 'Novo documento / renovação'} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy || !f.func_id || !f.tipo} onClick={salvar}>{busy ? 'Salvando…' : 'Salvar'}</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="fields">
      <Field label="Pessoa *"><select value={f.func_id || ''} disabled={!!f.id} onChange={(e) => setF({ ...f, func_id: Number(e.target.value) })}><option value="">— escolher —</option>{pessoas.map((p) => <option key={p.func_id} value={p.func_id}>{p.nome}</option>)}</select></Field>
      <Field label="Tipo *"><select value={f.tipo || ''} disabled={!!f.id} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="">— escolher —</option>{tipos.map((x) => <option key={x.tipo} value={x.tipo}>{x.rotulo}</option>)}</select></Field>
      <Field label="Emissão / realização"><input type="date" value={f.emissao || ''} onChange={(e) => setF({ ...f, emissao: e.target.value })} /></Field>
      <Field label="Validade"><input type="date" value={f.validade || ''} onChange={(e) => setF({ ...f, validade: e.target.value })} />
        {validadeAuto && <div className="muted" style={{ fontSize: 11.5 }}>vazio = {dateBR(validadeAuto)} ({t.meses} meses, padrão)</div>}</Field>
      <Field label="Descrição (curso, clínica, nº)"><input value={f.descricao || ''} onChange={(e) => setF({ ...f, descricao: e.target.value })} /></Field>
      <Field label="Arquivo (PDF ou foto)"><input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp" onChange={(e) => setArq(e.target.files[0] || null)} />{f.tem_arquivo && !arq && <div className="muted" style={{ fontSize: 11.5 }}>já tem arquivo; escolha outro para trocar</div>}</Field>
      <Field label="Observação"><input value={f.obs || ''} onChange={(e) => setF({ ...f, obs: e.target.value })} /></Field>
    </div>
    {f.tipo && ['ASO', 'NR35', 'NR10'].includes(f.tipo) && <div className="note info" style={{ fontSize: 12.5 }}>Obrigatório para quem trabalha em obra. Vencido = a pessoa não entra na escala de obra até renovar.</div>}
  </Modal>
}

export function Vencimentos() {
  const [d, load, erro] = useRh('rh/vencimentos')
  const [ed, setEd] = useState(null), [docsDe, setDocsDe] = useState(null), [msg, setMsg] = useState('')
  const feito = (m) => { setEd(null); setMsg(m); load() }
  if (!d) return <Carregando erro={erro} />
  const al = d.alertas, venc = al.filter((a) => a.situacao === 'vencido'), vence = al.filter((a) => a.situacao === 'vence'), falta = al.filter((a) => a.situacao === 'falta')
  const tipoRot = Object.fromEntries(d.tipos.map((t) => [t.tipo, t.rotulo.split(' – ')[0]]))
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Vencidos" value={venc.length} hint={venc.filter((a) => a.bloqueia).length ? `${venc.filter((a) => a.bloqueia).length} bloqueiam a escala de obra` : 'nenhum bloqueio'} neg={venc.length > 0} />
      <Kpi label={`Vencem em até ${d.alerta_dias} dias`} value={vence.length} hint="renovar antes de vencer" neg={false} />
      <Kpi label="Obrigatórios faltando (obra)" value={falta.length} hint="ASO, NR-35, NR-10" neg={falta.length > 0} />
      <Kpi label="Pessoas em dia" value={d.pessoas.filter((p) => !p.pendencias).length} hint={`de ${d.pessoas.length} ativas`} neg={false} />
    </div>
    {msg && <div className="note info" style={{ marginBottom: 10 }}>{msg}</div>}
    <div className="row" style={{ marginBottom: 10 }}><span className="muted">Clique numa célula para lançar ou renovar. Vermelho em ASO/NR-35/NR-10 de quem é de obra bloqueia a escala.</span><span className="spacer" />
      <button className="btn gold" onClick={() => setEd({})}>+ Documento</button></div>
    <div className="tablewrap big"><table className="t"><thead><tr><th>Pessoa</th>{COLS_DOC.map((t) => <th key={t} style={{ textAlign: 'center' }}>{tipoRot[t]}</th>)}<th style={{ textAlign: 'center' }}>Outros</th></tr></thead><tbody>
      {d.pessoas.map((p) => <tr key={p.func_id}>
        <td><button className="link" onClick={() => setDocsDe(p)}><b>{p.nome}</b></button><div className="muted" style={{ fontSize: 11.5 }}>{p.funcao || p.tipo} · {p.area === 'OBRA' ? 'obra' : (p.area || '').toLowerCase()}</div></td>
        {COLS_DOC.map((t) => { const c = p.docs[t]; return <td key={t} style={{ textAlign: 'center', cursor: 'pointer' }} onClick={() => setEd({ func_id: p.func_id, tipo: t })} title="Lançar / renovar">
          {c ? <><Badge tone={TOM[c.situacao]}>{c.situacao === 'falta' ? 'falta' : c.validade ? dateBR(c.validade) : 'sem validade'}</Badge>{c.dias != null && c.situacao !== 'ok' && <div className="muted" style={{ fontSize: 11 }}>{c.dias < 0 ? `há ${-c.dias} d` : `em ${c.dias} d`}</div>}</> : <span className="muted">—</span>}</td> })}
        <td style={{ textAlign: 'center' }}>{Object.keys(p.docs).filter((t) => !COLS_DOC.includes(t)).length || <span className="muted">—</span>}</td></tr>)}
      {!d.pessoas.length && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>Nenhuma pessoa ativa.</td></tr>}
    </tbody></table></div>
    {al.length > 0 && <div className="card" style={{ marginTop: 14 }}><h2>O que fazer</h2><div className="sub">Do mais urgente para o menos urgente.</div>
      <table className="t"><tbody>{al.map((a, k) => <tr key={k}><td><b>{a.nome}</b></td><td>{a.rotulo}</td>
        <td><Badge tone={TOM[a.situacao]}>{ROT_SIT[a.situacao]}</Badge>{a.bloqueia && <Badge tone="bad">bloqueia escala de obra</Badge>}</td>
        <td className="muted">{a.validade ? `${dateBR(a.validade)} · ${a.dias < 0 ? `venceu há ${-a.dias} dia(s)` : `faltam ${a.dias} dia(s)`}` : 'não cadastrado'}</td>
        <td className="num"><button className="btn sm" onClick={() => setEd({ func_id: a.func_id, tipo: a.tipo })}>{a.situacao === 'falta' ? 'Lançar' : 'Renovar'}</button></td></tr>)}</tbody></table></div>}
    {ed && <DocModal inicial={ed} tipos={d.tipos} pessoas={d.pessoas} onClose={() => setEd(null)} feito={feito} />}
    {docsDe && <DocsPessoa p={docsDe} tipos={d.tipos} onClose={() => { setDocsDe(null); load() }} editar={(x) => { setDocsDe(null); setEd(x) }} />}
  </>
}

function DocsPessoa({ p, onClose, editar }) {
  const [docs, load] = useRh(`rh/documentos?func_id=${p.func_id}`)
  async function excluir(x) { if (window.confirm(`Excluir ${x.rotulo} de ${dateBR(x.emissao) || 'sem data'}? O arquivo anexado também é apagado.`)) { await api(`rh/documentos/${x.id}`, { method: 'DELETE' }); load() } }
  return <Modal wide title={`Documentos · ${p.nome}`} onClose={onClose} footer={<><button className="btn gold" onClick={() => editar({ func_id: p.func_id })}>+ Documento</button><button className="btn pri" onClick={onClose}>Fechar</button></>}>
    {!docs ? <div className="empty">Carregando…</div> : !docs.length ? <div className="muted">Nenhum documento lançado.</div> :
      <div className="tablewrap"><table className="t"><thead><tr><th>Documento</th><th>Emissão</th><th>Validade</th><th>Situação</th><th>Descrição</th><th /></tr></thead><tbody>
        {docs.map((x) => <tr key={x.id}><td>{x.rotulo}</td><td>{dateBR(x.emissao) || '—'}</td><td>{dateBR(x.validade) || '—'}</td><td><Badge tone={TOM[x.situacao]}>{ROT_SIT[x.situacao]}</Badge></td><td className="muted">{x.descricao}{x.obs ? ` · ${x.obs}` : ''}</td>
          <td className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>{x.tem_arquivo && <button className="btn sm" onClick={() => download(`rh/documentos/${x.id}/arquivo`)}>Arquivo</button>}
            <button className="btn sm" onClick={() => editar(x)}>Editar</button><button className="btn sm danger" onClick={() => excluir(x)}>Excluir</button></td></tr>)}</tbody></table></div>}
  </Modal>
}

// ================================================================== férias
const SIT_FER = { aquisicao: ['', 'em aquisição'], aberto: ['info', 'a tirar'], vence: ['warn', 'vence em breve'], vencido: ['bad', 'vencida (em dobro)'], quitado: ['ok', 'quitada'] }
function ProgramarFerias({ p, per, onClose, feito }) {
  const [f, setF] = useState({ inicio: '', dias: Math.min(per.saldo, 30), abono_dias: 0, obs: '' }), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const fim = f.inicio && f.dias > 0 ? somaDias(f.inicio, Number(f.dias) - 1) : null
  const valor = p.salario ? p.salario / 30 * (Number(f.dias || 0) + Number(f.abono_dias || 0)) * 4 / 3 : null
  async function salvar() {
    setBusy(true); setErro('')
    try { const r = await api('rh/ferias', { method: 'POST', body: { ...f, func_id: p.func_id, periodo_inicio: per.periodo_inicio } }); feito(`Férias de ${p.nome} programadas: ${dateBR(f.inicio)} a ${dateBR(r.fim)}, retorno ${dateBR(r.retorno)}. Pagar até ${dateBR(r.pagar_ate)}.`) } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  return <Modal title={`Programar férias · ${p.nome}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={busy || !f.inicio} onClick={salvar}>{busy ? 'Salvando…' : 'Programar'}</button></>}>
    <div className="muted">Período aquisitivo {dateBR(per.periodo_inicio)} a {dateBR(per.periodo_fim)} · direito {per.direito} dias{per.faltas ? ` (${per.faltas} falta(s) no período)` : ''} · já tirados {per.tirados} · <b>saldo {per.saldo}</b> · tirar até {dateBR(per.limite)}</div>
    {per.situacao === 'vencido' && <div className="note warn" style={{ marginTop: 8 }}>Passou do prazo: estas férias são pagas <b>em dobro</b> (CLT art. 137).</div>}
    {erro && <div className="err" style={{ marginTop: 8 }}>{erro}</div>}
    <div className="fields" style={{ marginTop: 10 }}>
      <Field label="Início *"><input type="date" value={f.inicio} onChange={(e) => setF({ ...f, inicio: e.target.value })} /></Field>
      <Field label="Dias de descanso *"><input type="number" min="5" max={per.saldo} value={f.dias} onChange={(e) => setF({ ...f, dias: e.target.value })} /></Field>
      <Field label="Vender dias (abono, até 1/3)"><input type="number" min="0" max={Math.floor(per.direito / 3)} value={f.abono_dias} onChange={(e) => setF({ ...f, abono_dias: e.target.value })} /></Field>
      <Field label="Observação"><input value={f.obs} onChange={(e) => setF({ ...f, obs: e.target.value })} /></Field>
    </div>
    {fim && <div className="note info" style={{ marginTop: 8 }}>De <b>{dateBR(f.inicio)}</b> a <b>{dateBR(fim)}</b> · volta em <b>{dateBR(somaDias(fim, 1))}</b> · pagar até <b>{dateBR(somaDias(f.inicio, -2))}</b> (2 dias antes){valor ? <> · valor estimado <b>{brl(valor)}</b> (salário + 1/3{Number(f.abono_dias) ? ' + abono' : ''})</> : null}.</div>}
    <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>Regras conferidas ao salvar: até 3 partes, uma com pelo menos 14 dias e as outras com 5 ou mais; abono de até 1/3; não começar nos 2 dias antes de feriado ou domingo; avisar o funcionário com 30 dias de antecedência. Os dias aparecem como <b>Férias</b> no Controle de presença.</div>
  </Modal>
}

export function Ferias() {
  const [d, load, erro] = useRh('rh/ferias')
  const [prog, setProg] = useState(null), [msg, setMsg] = useState('')
  if (!d) return <Carregando erro={erro} />
  const venc = d.alertas.filter((a) => a.situacao === 'vencido'), vence = d.alertas.filter((a) => a.situacao === 'vence')
  const h = hoje(), proximas = d.programadas.filter((g) => g.fim >= h)
  async function excluir(g) { if (window.confirm(`Excluir as férias de ${g.nome} (${dateBR(g.inicio)} a ${dateBR(g.fim)})? As marcações de Férias da presença voltam a ficar vazias.`)) { await api(`rh/ferias/${g.id}`, { method: 'DELETE' }); load() } }
  const aviso = (g) => { const dias = Math.round((new Date(g.inicio) - new Date(h)) / 864e5); return dias > 30 ? null : dias >= 0 ? <Badge tone="warn">começa em {dias} d</Badge> : <Badge tone="info">em andamento</Badge> }
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Férias vencidas" value={venc.length} hint="passou do prazo: pagas em dobro" neg={venc.length > 0} />
      <Kpi label="Vencem em até 60 dias" value={vence.length} hint="programar já" neg={false} />
      <Kpi label="Programadas" value={proximas.length} hint={proximas[0] ? `próxima: ${proximas[0].nome} em ${dateBR(proximas[0].inicio)}` : 'nenhuma'} neg={false} />
      <Kpi label="Saldo total (dias)" value={d.pessoas.reduce((s, p) => s + p.saldo_total, 0)} hint="períodos completos ainda não tirados" neg={false} />
    </div>
    {msg && <div className="note info" style={{ marginBottom: 10 }}>{msg}</div>}
    {proximas.length > 0 && <div className="card" style={{ marginBottom: 14 }}><h2>Férias programadas</h2>
      <table className="t"><thead><tr><th>Pessoa</th><th>Período</th><th className="num">Dias</th><th>Retorno</th><th>Pagar até</th><th /></tr></thead><tbody>
        {proximas.map((g) => <tr key={g.id}><td><b>{g.nome}</b> {aviso(g)}</td><td>{dateBR(g.inicio)} a {dateBR(g.fim)}</td><td className="num">{g.dias}{g.abono_dias ? ` + ${g.abono_dias} vendidos` : ''}</td><td>{dateBR(g.retorno)}</td><td>{dateBR(g.pagar_ate)}</td>
          <td className="num"><button className="btn sm danger" onClick={() => excluir(g)}>Excluir</button></td></tr>)}</tbody></table></div>}
    <div className="tablewrap big"><table className="t"><thead><tr><th>Pessoa</th><th>Período aquisitivo</th><th>Situação</th><th className="num">Direito</th><th className="num">Tirados</th><th className="num">Saldo</th><th>Tirar até</th><th /></tr></thead><tbody>
      {d.pessoas.map((p) => <Fragment key={p.func_id}>
        {!p.periodos.length && <tr><td><b>{p.nome}</b></td><td colSpan={7} className="warn-t">Sem data de admissão: preencha em Funcionários e benefícios.</td></tr>}
        {p.periodos.slice().reverse().map((per, i) => { const [tom, rot] = SIT_FER[per.situacao]
          return <tr key={per.periodo_inicio} className={per.situacao === 'quitado' ? 'vazio' : ''}>
            <td>{i === 0 ? <><b>{p.nome}</b><div className="muted" style={{ fontSize: 11.5 }}>{p.tipo === 'ESTAGIARIO' ? 'estágio (recesso)' : 'CLT'} · admissão {dateBR(p.admissao)}</div></> : ''}</td>
            <td>{dateBR(per.periodo_inicio)} a {dateBR(per.periodo_fim)}</td><td><Badge tone={tom}>{rot}</Badge>{per.faltas > 5 && <div className="muted" style={{ fontSize: 11 }}>{per.faltas} faltas: direito reduzido</div>}</td>
            <td className="num">{per.direito}</td><td className="num">{per.tirados}</td><td className="num"><b>{per.saldo}</b></td>
            <td>{per.situacao === 'aquisicao' ? <span className="muted">—</span> : <>{dateBR(per.limite)}{per.saldo > 0 && <div className={'muted' + (per.dias_limite < 60 ? ' neg' : '')} style={{ fontSize: 11 }}>{per.dias_limite < 0 ? `venceu há ${-per.dias_limite} d` : `faltam ${per.dias_limite} d`}</div>}</>}</td>
            <td className="num">{per.saldo > 0 && per.situacao !== 'aquisicao' && <button className="btn sm gold" onClick={() => setProg({ p, per })}>Programar</button>}</td></tr> })}
      </Fragment>)}
      {!d.pessoas.length && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>Nenhum CLT ou estagiário ativo.</td></tr>}
    </tbody></table></div>
    <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>Direito pelas faltas sem justificativa no período (CLT art. 130): até 5 = 30 dias · 6 a 14 = 24 · 15 a 23 = 18 · 24 a 32 = 12 · mais de 32 = perde. As faltas vêm do Controle de presença.</div>
    {prog && <ProgramarFerias p={prog.p} per={prog.per} onClose={() => setProg(null)} feito={(m) => { setProg(null); setMsg(m); load() }} />}
  </>
}

// ================================================================== EPI (NR-6)
function fichaEpiImprimir(fic) {
  const f = fic.funcionario, ent = fic.entregas
  imprimir(`Ficha de EPI ${f.nome}`, `<h1>Ficha de controle de entrega de EPI (NR-6)</h1><div>${esc(f.empresa || '')}</div>
    <p><b>${esc(f.nome)}</b> · ${esc(f.funcao || '')}${f.cpf ? ` · CPF ${esc(f.cpf)}` : ''}${f.admissao ? ` · admissão ${dateBR(f.admissao)}` : ''}</p>
    <table><thead><tr><th>Data</th><th>EPI</th><th>CA</th><th>Qtd</th><th>Motivo</th><th>Devolução</th><th>Assinatura</th></tr></thead><tbody>
    ${ent.map((e) => `<tr><td>${dateBR(e.data)}</td><td>${esc(e.item)}</td><td>${esc(e.ca || '')}</td><td>${e.qtd}</td><td>${esc(e.motivo || '')}</td><td>${e.devolvido_em ? dateBR(e.devolvido_em) : ''}</td><td style="width:160px"></td></tr>`).join('')}
    </tbody></table>
    <p style="margin-top:16px">Declaro que recebi gratuitamente os Equipamentos de Proteção Individual acima, fui treinado quanto ao seu uso correto, guarda e conservação, e me comprometo a usá-los apenas para a finalidade a que se destinam, comunicando qualquer dano ou extravio e devolvendo-os quando substituídos ou no desligamento (NR-6, item 6.7.1, e CLT art. 158). Estou ciente de que a recusa injustificada ao uso do EPI constitui ato faltoso.</p>
    <div class="ass"><div>${esc(f.nome)}</div><div>Responsável pela entrega</div><div>Data: ____/____/______</div></div>`)
}

export function Epi() {
  const [pessoas] = useRh('rh/vencimentos')
  const [fid, setFid] = useState(null)
  const [itens, loadItens] = useRh('rh/epi/itens')
  const [alertas, loadAl] = useRh('rh/epi/alertas')
  const [fic, setFic] = useState(null), [novo, setNovo] = useState(null), [erro, setErro] = useState(''), [verCa, setVerCa] = useState(false)
  const id = fid || pessoas?.pessoas[0]?.func_id
  const load = useCallback(() => { if (id) api(`rh/epi?func_id=${id}`).then(setFic) }, [id])
  useEffect(() => { load() }, [load])
  if (!pessoas || !itens) return <Carregando />
  const epiItens = itens.filter((i) => i.epi)
  async function trazer(lista) { setErro(''); try { await api('rh/epi', { method: 'POST', body: { func_id: id, lista: lista.map((s) => ({ saida_id: s.saida_id, data: s.data })) } }); load(); loadAl() } catch (e) { setErro(e.message) } }
  async function salvarNovo() { setErro(''); try { await api('rh/epi', { method: 'POST', body: { ...novo, func_id: id } }); setNovo(null); load(); loadAl() } catch (e) { setErro(e.message) } }
  async function devolver(e) { await api(`rh/epi/${e.id}`, { method: 'PUT', body: { ...e, devolvido_em: hoje() } }); load(); loadAl() }
  async function excluir(e) { if (window.confirm(`Tirar "${e.item}" de ${dateBR(e.data)} da ficha? (a requisição do estoque continua lá)`)) { await api(`rh/epi/${e.id}`, { method: 'DELETE' }); load(); loadAl() } }
  async function salvarCa(i, campo, v) { await api(`rh/epi/itens/${i.id}`, { method: 'PUT', body: { ...i, [campo]: v } }); loadItens(); load(); loadAl() }
  return <>
    {alertas?.length > 0 && <div className="note warn" style={{ marginBottom: 10 }}><b>{alertas.length} EPI(s) para trocar ou com CA vencido:</b> {alertas.slice(0, 6).map((a) => `${a.nome}: ${a.item} (${a.motivo} ${dateBR(a.quando)})`).join(' · ')}{alertas.length > 6 ? '…' : ''}</div>}
    <div className="row" style={{ marginBottom: 12 }}>
      <select value={id || ''} onChange={(e) => setFid(Number(e.target.value))} aria-label="Pessoa">{pessoas.pessoas.map((p) => <option key={p.func_id} value={p.func_id}>{p.nome}</option>)}</select>
      <span className="spacer" /><button className="btn" onClick={() => setVerCa(!verCa)}>{verCa ? 'Fechar CA dos itens' : 'CA dos itens de EPI'}</button>
      {fic && <button className="btn" onClick={() => fichaEpiImprimir(fic)}>Imprimir ficha para assinar</button>}
      <button className="btn gold" onClick={() => setNovo({ data: hoje(), qtd: 1, item_id: '', descricao: '', ca: '', motivo: 'Entrega inicial' })}>+ Entrega</button></div>
    {erro && <div className="err" style={{ marginBottom: 10 }}>{erro}</div>}
    {verCa && <div className="card" style={{ marginBottom: 14 }}><h2>CA dos itens de EPI do estoque</h2><div className="sub">Certificado de Aprovação (CA) do Ministério do Trabalho, validade do CA e vida útil (dias até a troca). Itens da categoria EPI/Uniforme ou com CA.</div>
      <div className="tablewrap" style={{ maxHeight: 360 }}><table className="t"><thead><tr><th>Item</th><th>CA</th><th>Validade do CA</th><th className="num">Vida útil (dias)</th></tr></thead><tbody>
        {epiItens.map((i) => <tr key={i.id}><td>{i.nome}<div className="muted" style={{ fontSize: 11 }}>{i.categoria}</div></td>
          <td><input defaultValue={i.ca || ''} style={{ width: 100 }} onBlur={(e) => e.target.value !== (i.ca || '') && salvarCa(i, 'ca', e.target.value)} aria-label={`CA de ${i.nome}`} /></td>
          <td><input type="date" defaultValue={i.ca_validade || ''} onBlur={(e) => e.target.value !== (i.ca_validade || '') && salvarCa(i, 'ca_validade', e.target.value)} aria-label="Validade do CA" /> {i.ca_validade && <Badge tone={TOM[i.ca_situacao]}>{ROT_SIT[i.ca_situacao]}</Badge>}</td>
          <td className="num"><input type="number" defaultValue={i.vida_util_dias || ''} style={{ width: 80, textAlign: 'right' }} onBlur={(e) => String(e.target.value) !== String(i.vida_util_dias || '') && salvarCa(i, 'vida_util_dias', e.target.value)} aria-label="Vida útil" /></td></tr>)}
        {!epiItens.length && <tr><td colSpan={4} className="muted">Nenhum item com categoria EPI/Uniforme no estoque.</td></tr>}</tbody></table></div></div>}
    {fic && fic.sugestoes.length > 0 && <div className="note info" style={{ marginBottom: 10 }}>
      <div className="row"><b>{fic.sugestoes.length} requisição(ões) do estoque para {fic.funcionario.nome.split(' ')[0]}</b> (EPI, uniforme, ferramentas) ainda fora da ficha.<span className="spacer" /><button className="btn sm gold" onClick={() => trazer(fic.sugestoes)}>Trazer todas para a ficha</button></div>
      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{fic.sugestoes.slice(0, 8).map((s) => `${dateBR(s.data)} ${s.item} ×${s.qtd}`).join(' · ')}</div></div>}
    {novo && <div className="card" style={{ marginBottom: 14 }}><h2>Nova entrega de EPI</h2><div className="fields">
      <Field label="Item do estoque"><select value={novo.item_id} onChange={(e) => { const it = itens.find((x) => x.id === Number(e.target.value)); setNovo({ ...novo, item_id: e.target.value, ca: it?.ca || novo.ca }) }}><option value="">— outro (escrever) —</option>
        {epiItens.length > 0 && <optgroup label="EPI / uniforme">{epiItens.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}</optgroup>}<optgroup label="Todos os itens">{itens.filter((i) => !i.epi).map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}</optgroup></select></Field>
      {!novo.item_id && <Field label="EPI entregue"><input value={novo.descricao} onChange={(e) => setNovo({ ...novo, descricao: e.target.value })} placeholder="ex.: Cinto paraquedista" /></Field>}
      <Field label="Data"><input type="date" value={novo.data} onChange={(e) => setNovo({ ...novo, data: e.target.value })} /></Field>
      <Field label="Qtd"><input type="number" min="1" value={novo.qtd} onChange={(e) => setNovo({ ...novo, qtd: e.target.value })} /></Field>
      <Field label="CA"><input value={novo.ca} onChange={(e) => setNovo({ ...novo, ca: e.target.value })} /></Field>
      <Field label="Motivo"><select value={novo.motivo} onChange={(e) => setNovo({ ...novo, motivo: e.target.value })}>{['Entrega inicial', 'Troca por desgaste', 'Troca por dano', 'Extravio', 'Vencimento do CA'].map((m) => <option key={m}>{m}</option>)}</select></Field></div>
      <div className="row" style={{ marginTop: 8 }}><span className="spacer" /><button className="btn" onClick={() => setNovo(null)}>Cancelar</button><button className="btn pri" onClick={salvarNovo}>Salvar entrega</button></div>
      <div className="muted" style={{ fontSize: 12 }}>Entrega lançada aqui não baixa o estoque. Se o EPI saiu do estoque, faça a requisição no Estoque e traga para a ficha.</div></div>}
    {fic && <div className="tablewrap big"><table className="t"><thead><tr><th>Data</th><th>EPI</th><th>CA</th><th>Validade do CA</th><th className="num">Qtd</th><th>Motivo</th><th>Troca prevista</th><th /></tr></thead><tbody>
      {fic.entregas.map((e) => <tr key={e.id} className={e.devolvido_em ? 'vazio' : ''}><td>{dateBR(e.data)}</td><td>{e.item}{e.saida_id && <div className="muted" style={{ fontSize: 11 }}>da requisição do estoque</div>}</td><td>{e.ca || <span className="warn-t">sem CA</span>}</td>
        <td>{e.ca_validade ? <Badge tone={TOM[e.ca_situacao]}>{dateBR(e.ca_validade)}</Badge> : '—'}</td><td className="num">{e.qtd}</td><td className="muted">{e.motivo}</td>
        <td>{e.devolvido_em ? <span className="muted">devolvido {dateBR(e.devolvido_em)}</span> : e.troca_prevista ? <Badge tone={TOM[e.troca_situacao]}>{dateBR(e.troca_prevista)}</Badge> : <span className="muted">—</span>}</td>
        <td className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>{!e.devolvido_em && <button className="btn sm" onClick={() => devolver(e)} title="Marcar como devolvido / substituído hoje">Devolvido</button>}<button className="btn sm danger" onClick={() => excluir(e)}>×</button></td></tr>)}
      {!fic.entregas.length && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>Nenhum EPI na ficha. Traga as requisições do estoque ou lance uma entrega.</td></tr>}
    </tbody></table></div>}
  </>
}

// ================================================================== indicadores (people analytics)
function BarrasSimples({ itens, fmt = (v) => v }) {
  const mx = Math.max(...itens.map((i) => i.v), 1)
  return <table className="t"><tbody>{itens.map((i) => <tr key={i.n}><td>{i.n}<div style={{ height: 6, marginTop: 3, borderRadius: 3, background: 'var(--slate)', width: `${Math.max(2, (i.v / mx) * 100)}%` }} /></td><td className="num">{fmt(i.v)}</td></tr>)}</tbody></table>
}

export function Indicadores() {
  const [ym, nav] = useMesRh()
  const [d, , erro] = useRh(`rh/indicadores?ano=${ym[0]}&mes=${ym[1]}`)
  if (!d) return <Carregando erro={erro} />
  const m = d.meses, atual = m[m.length - 1]
  const serie = m.map((x) => ({ ...x, rot: rotMes(x.mes) }))
  return <>
    <div className="row" style={{ marginBottom: 12 }}>{nav}<span className="spacer" /><span className="muted">Últimos 12 meses até o mês escolhido. Faltas e horas extras vêm do Controle de presença.</span></div>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Pessoas (fim do mês)" value={atual.headcount} hint={`${atual.admissoes} admissão(ões) · ${atual.desligamentos} desligamento(s) no mês`} neg={false} />
      <Kpi label="Turnover 12 meses" value={`${d.turnover_12m.toLocaleString('pt-BR')}%`} hint={`no mês: ${atual.turnover.toLocaleString('pt-BR')}% · (admissões + desligamentos) ÷ 2 ÷ média`} neg={false} />
      <Kpi label="Absenteísmo médio" value={`${d.absenteismo_12m.toLocaleString('pt-BR')}%`} hint={`no mês: ${atual.absenteismo.toLocaleString('pt-BR')}% · faltas + atestados ÷ dias úteis`} neg={d.absenteismo_12m > 3} />
      <Kpi label="Tempo médio de casa" value={d.tempo_medio_anos != null ? `${d.tempo_medio_anos.toLocaleString('pt-BR')} anos` : '–'} hint={`${atual.horas_extras.toLocaleString('pt-BR')} h extras no mês`} neg={false} />
    </div>
    <div className="grid g2">
      <div className="card"><h2 className="graf-tit">Quadro de pessoal</h2><div className="sub">Pessoas no fim de cada mês, admissões e desligamentos.</div>
        <div style={{ height: 240 }}><ResponsiveContainer><ComposedChart data={serie} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
          <CartesianGrid stroke={COLORS.grid} vertical={false} /><XAxis dataKey="rot" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
          <Tooltip content={<ChartTip />} /><Bar dataKey="admissoes" name="Admissões" fill={COLORS.pos} radius={[3, 3, 0, 0]} /><Bar dataKey="desligamentos" name="Desligamentos" fill={COLORS.neg} radius={[3, 3, 0, 0]} />
          <Line dataKey="headcount" name="Pessoas" stroke="#0D0C0A" strokeWidth={3} dot={{ r: 3.5 }} /></ComposedChart></ResponsiveContainer></div>
        <Legend items={[[COLORS.ink, 'Pessoas'], [COLORS.pos, 'Admissões'], [COLORS.neg, 'Desligamentos']]} /></div>
      <div className="card"><h2 className="graf-tit">Absenteísmo e horas extras</h2><div className="sub">% de dias úteis perdidos com faltas e atestados; horas extras lançadas.</div>
        <div style={{ height: 240 }}><ResponsiveContainer><ComposedChart data={serie} margin={{ top: 8, right: 0, left: -18, bottom: 0 }}>
          <CartesianGrid stroke={COLORS.grid} vertical={false} /><XAxis dataKey="rot" tick={{ fontSize: 11 }} /><YAxis yAxisId="h" tick={{ fontSize: 11 }} /><YAxis yAxisId="p" orientation="right" tick={{ fontSize: 11 }} unit="%" />
          <Tooltip content={<ChartTip />} /><Bar yAxisId="h" dataKey="horas_extras" name="Horas extras" fill={COLORS.gold} radius={[3, 3, 0, 0]} />
          <Line yAxisId="p" dataKey="absenteismo" name="Absenteísmo %" stroke={COLORS.slate} strokeWidth={3} dot={{ r: 3.5 }} /></ComposedChart></ResponsiveContainer></div>
        <Legend items={[[COLORS.gold, 'Horas extras'], [COLORS.slate, 'Absenteísmo %']]} /></div>
    </div>
    <div className="grid g3" style={{ marginTop: 14 }}>
      <div className="card"><h2>Tempo de casa</h2><BarrasSimples itens={Object.entries(d.tempo_de_casa).map(([n, v]) => ({ n, v }))} /></div>
      <div className="card"><h2>Horas extras no mês</h2><div className="sub">Por pessoa — atenção a quem passa de 2 h/dia em média.</div>{d.horas_extras_pessoa.length ? <BarrasSimples itens={d.horas_extras_pessoa.map((x) => ({ n: x.nome, v: x.horas }))} fmt={(v) => `${v.toLocaleString('pt-BR')} h`} /> : <div className="muted">Nenhuma hora extra lançada.</div>}</div>
      <div className="card"><h2>Faltas e atestados (12 meses)</h2>{d.faltas_pessoa_12m.length ? <table className="t"><tbody>{d.faltas_pessoa_12m.map((x) => <tr key={x.nome}><td>{x.nome}</td><td className="num">{x.faltas} falta(s)</td><td className="num muted">{x.atestados} atest.</td></tr>)}</tbody></table> : <div className="muted">Nenhuma.</div>}</div>
      <div className="card"><h2>Por vínculo e área</h2><BarrasSimples itens={[...Object.entries(d.por_tipo).map(([n, v]) => ({ n: n === 'COOPERADO' ? 'Cooperados' : n === 'ESTAGIARIO' ? 'Estagiários' : n, v })), ...Object.entries(d.por_area).map(([n, v]) => ({ n: `Área ${n.toLowerCase()}`, v }))]} /></div>
      <div className="card"><h2>Datas do mês</h2><div className="sub">Aniversários e tempo de empresa em {MESES_LONGOS[ym[1] - 1].toLowerCase()}.</div>
        {d.aniversarios.length ? d.aniversarios.map((a, k) => <div key={k} style={{ padding: '3px 0' }}><b>{String(a.dia).padStart(2, '0')}</b> · {a.nome} {a.empresa_anos ? <Badge tone="info">{a.empresa_anos} ano(s) de empresa</Badge> : <Badge tone="ok">aniversário</Badge>}</div>) : <div className="muted">Nenhuma (preencha o nascimento na ficha).</div>}</div>
      <div className="card"><h2>Como ler</h2><div className="muted" style={{ fontSize: 12.5 }}><b>Turnover</b> mensal saudável fica abaixo de 2–3%; acima disso, a empresa gasta com contratação e treinamento. <b>Absenteísmo</b> acima de 3% pede conversa e olhar para saúde e clima. Horas extras altas e constantes indicam equipe curta ou planejamento de obra apertado.</div></div>
    </div>
  </>
}

// ================================================================== admissão (checklist)
const ROT_VINCULO = { CLT: 'CLT', COOPERADO: 'Cooperado', ESTAGIARIO: 'Estagiário' }

// Ficha de onboarding (25/11/2026): preenchida com o cadastro ou em branco; o que falta sai como linha para escrever à mão
function fichaAdmissaoImprimir(fi) {
  const p = fi.pessoa, tipo = fi.tipo, clt = tipo === 'CLT', est = tipo === 'ESTAGIARIO'
  const v = (x, data) => (x ? esc(data ? dateBR(x) : x) : '')
  const cel = (rot, val, span = 1) => `<td colspan="${span}"><div class="rot">${rot}</div><div class="val">${val || '&nbsp;'}</div></td>`
  const quem = clt ? 'Funcionário(a)' : est ? 'Estagiário(a)' : 'Cooperado(a)'
  // 25/11/2026: "Ficha de Cadastro" numa folha A4 só com Dados pessoais, Uniforme e EPI, Checklist, Observações e Assinaturas
  imprimir(`Ficha de Cadastro ${p.nome || ROT_VINCULO[tipo]}`, `<style>
    @page{size:A4;margin:12mm}body{font-size:12px;margin:24px}h2{font-size:13px;margin:12px 0 4px}
    table{margin-top:0}th,td{padding:3px 6px}
    .cab{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #111;padding-bottom:5px;margin-bottom:4px}
    table.f{table-layout:fixed}table.f td{height:28px;padding:2px 6px}.rot{font-size:10px;color:#555}.val{font-size:12.5px;margin-top:1px}
    td.ck{width:24px;text-align:center;font-size:14px}.obs{border:1px solid #bbb;height:48px}
    .ass{margin-top:38px}
    @media print{body{margin:0}h2{break-after:avoid}}</style>
    <div class="cab"><div><b style="font-size:14px">${esc(fi.empresa.nome)}</b>${fi.empresa.cnpj ? `<div class="mut">CNPJ ${esc(fi.empresa.cnpj)}</div>` : ''}</div>
      <div style="text-align:right"><h1 style="margin:0">Ficha de Cadastro</h1><b>${ROT_VINCULO[tipo]}</b></div></div>
    <h2>Dados pessoais</h2><table class="f">
      <tr>${cel('Nome completo', v(p.nome), 3)}</tr>
      <tr>${cel('CPF', v(p.cpf))}${cel('RG', v(p.rg))}${cel('Nascimento', v(p.nascimento, true))}</tr>
      <tr>${cel('Endereço completo (rua, número, bairro, cidade, CEP)', v(p.endereco), 3)}</tr>
      <tr>${cel('Telefone', v(p.telefone))}${cel(est ? 'Curso e instituição de ensino' : 'Escolaridade', v(p.escolaridade))}${cel('CNH (categoria)', v(p.cnh_categoria))}</tr>
      <tr>${cel('Contato de emergência (nome e telefone)', v(p.contato_emergencia), 3)}</tr>
      <tr>${cel('Banco, agência e conta, ou chave PIX', v(p.banco_pix), 3)}</tr></table>
    <h2>Uniforme e EPI</h2><table class="f"><tr>${cel('Camiseta', v(p.tam_camiseta))}${cel('Calça', v(p.tam_calca))}${cel('Botina', v(p.tam_botina))}</tr></table>
    <h2>Checklist de entrada</h2><table><thead><tr><th class="ck"></th><th>Item</th><th style="width:80px">Data</th><th style="width:150px">Observação</th></tr></thead><tbody>
      ${fi.itens.map((it) => `<tr${it.na ? ' style="color:#888"' : ''}><td class="ck">${it.na ? 'n/a' : it.feito ? '&#10003;' : '&#9744;'}</td><td>${esc(it.texto)}</td><td>${it.feito_em ? dateBR(it.feito_em) : ''}</td><td>${esc(it.obs || '')}</td></tr>`).join('')}
    </tbody></table>
    <h2>Observações</h2><div class="obs"></div>
    <h2>Assinaturas</h2>
    <div>Declaro que as informações acima são verdadeiras. Sorocaba, ____/____/______</div>
    <div class="ass"><div>${p.nome ? esc(p.nome) : '&nbsp;'}<span class="mut" style="display:block;font-size:11px">${quem}</span></div><div>Responsável pela empresa<span class="mut" style="display:block;font-size:11px">${esc(fi.empresa.nome)}</span></div></div>`)
}

function FichaEmBranco({ onClose }) {
  const [tipo, setTipo] = useState('CLT'), [empresa, setEmpresa] = useState('ILUMINAR'), [erro, setErro] = useState('')
  async function gerar() {
    try { fichaAdmissaoImprimir(await api(`rh/ficha-admissao?tipo=${tipo}&empresa=${empresa}`)); onClose() } catch (e) { setErro(e.message) }
  }
  return <Modal title="Ficha de Cadastro em branco" onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={gerar}>Imprimir</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="fields">
      <Field label="Vínculo"><select value={tipo} onChange={(e) => setTipo(e.target.value)}>{Object.entries(ROT_VINCULO).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Empresa"><select value={empresa} onChange={(e) => setEmpresa(e.target.value)}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
    </div>
    <div className="muted" style={{ marginTop: 8 }}>Para quem ainda não está no sistema: a pessoa preenche à mão e depois você digita no cadastro.</div>
  </Modal>
}

export function Admissao() {
  const [d, load, erro] = useRh('rh/checklist')
  const [aberto, setAberto] = useState(null), [todos, setTodos] = useState(false), [branco, setBranco] = useState(false)
  async function imprimirFicha(c) {
    try { fichaAdmissaoImprimir(await api(`rh/ficha-admissao?func_id=${c.func_id}`)) } catch (e) { window.alert(e.message) }
  }
  if (!d) return <Carregando erro={erro} />
  const lista = todos ? d : d.filter((c) => c.recente || c.feitos < c.total)
  async function marcar(c, it, campo) { await api('rh/checklist', { method: 'PUT', body: { func_id: c.func_id, chave: it.chave, feito: campo === 'feito' ? !it.feito : it.feito, na: campo === 'na' ? !it.na : it.na, obs: it.obs } }); load() }
  return <>
    <div className="row" style={{ marginBottom: 10 }}><span className="muted">Checklist do que precisa estar pronto na entrada de cada pessoa (CLT, cooperado, estagiário). Admitidos nos últimos 90 dias e quem tem pendência aparecem primeiro.</span><span className="spacer" />
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> mostrar todos</label>
      <button className="btn" onClick={() => setBranco(true)}>Ficha em branco</button></div>
    {branco && <FichaEmBranco onClose={() => setBranco(false)} />}
    <div className="grid g2">{lista.map((c) => { const pp = c.total ? c.feitos / c.total : 0, ab = aberto === c.func_id || lista.length <= 2
      return <div key={c.func_id} className="card">
        <div className="row" style={{ cursor: 'pointer' }} onClick={() => setAberto(ab ? null : c.func_id)}><b>{c.nome}</b><Badge>{c.tipo === 'COOPERADO' ? 'cooperado' : c.tipo === 'ESTAGIARIO' ? 'estagiário' : 'CLT'}</Badge>{c.recente && <Badge tone="info">admitido {dateBR(c.admissao)}</Badge>}
          <span className="spacer" /><Badge tone={c.feitos >= c.total ? 'ok' : 'warn'}>{c.feitos} de {c.total}</Badge></div>
        <div style={{ height: 6, background: 'var(--line-2)', borderRadius: 3, marginTop: 8 }}><div style={{ height: 6, borderRadius: 3, width: `${pp * 100}%`, background: pp >= 1 ? 'var(--ok)' : 'var(--gold)' }} /></div>
        {ab && <div style={{ marginTop: 8 }}>{c.itens.map((it) => <div key={it.chave} className="row" style={{ gap: 8, padding: '4px 0', flexWrap: 'nowrap', opacity: it.na ? 0.5 : 1 }}>
          <input type="checkbox" checked={it.feito} disabled={it.na} onChange={() => marcar(c, it, 'feito')} aria-label={it.texto} style={{ width: 18, height: 18 }} />
          <div style={{ flex: 1, textDecoration: it.na ? 'line-through' : 'none' }}>{it.texto}{it.feito_em && <span className="muted" style={{ fontSize: 11 }}> · {dateBR(it.feito_em)}</span>}</div>
          <button className="link" style={{ fontSize: 11 }} onClick={() => marcar(c, it, 'na')}>{it.na ? 'aplica' : 'não se aplica'}</button></div>)}</div>}
        <div className="row" style={{ marginTop: 8 }}><span className="spacer" /><button className="btn sm" onClick={() => imprimirFicha(c)}>Imprimir ficha</button></div>
      </div> })}
      {!lista.length && <div className="card"><div className="empty"><b>Nenhuma admissão pendente</b>Marque "mostrar todos" para ver as fichas completas.</div></div>}</div>
  </>
}

// ================================================================== banco de horas
export function BancoHoras() {
  const [d, load, erro] = useRh('rh/banco-horas')
  const [f, setF] = useState(null), [ver, setVer] = useState(null), [msg, setMsg] = useState('')
  if (!d) return <Carregando erro={erro} />
  async function salvar() { try { await api('rh/banco-horas', { method: 'POST', body: { ...f, horas: Number(f.horas) * (f.sinal === '-' ? -1 : 1) } }); setF(null); setMsg('Lançamento feito.'); load() } catch (e) { window.alert(e.message) } }
  async function excluir(m) { if (window.confirm('Excluir este lançamento do banco de horas?')) { await api(`rh/banco-horas/${m.id}`, { method: 'DELETE' }); load() } }
  const hh = (v) => `${v > 0 ? '+' : ''}${Number(v).toLocaleString('pt-BR')} h`
  const p = ver && d.pessoas.find((x) => x.func_id === ver)
  return <>
    <div className="note info" style={{ marginBottom: 10, fontSize: 12.5 }}>Banco de horas por acordo individual escrito: as horas a mais viram folga em até <b>{d.validade_meses} meses</b> (CLT art. 59 §5º); o que não for compensado no prazo é pago como hora extra. Hoje a folha paga as extras do Controle de presença com +50%: use o banco só para quem tem o acordo.</div>
    {msg && <div className="note info" style={{ marginBottom: 10 }}>{msg}</div>}
    <div className="row" style={{ marginBottom: 10 }}><span className="spacer" /><button className="btn gold" onClick={() => setF({ func_id: d.pessoas[0]?.func_id, data: hoje(), horas: '', sinal: '+', motivo: '', folga: false })}>+ Lançamento</button></div>
    {f && <div className="card" style={{ marginBottom: 14 }}><div className="fields">
      <Field label="Pessoa"><select value={f.func_id} onChange={(e) => setF({ ...f, func_id: Number(e.target.value) })}>{d.pessoas.map((x) => <option key={x.func_id} value={x.func_id}>{x.nome}</option>)}</select></Field>
      <Field label="Tipo"><select value={f.sinal} onChange={(e) => setF({ ...f, sinal: e.target.value })}><option value="+">Crédito (trabalhou a mais)</option><option value="-">Compensação (folga / saiu mais cedo)</option></select></Field>
      <Field label="Data"><input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
      <Field label="Horas"><input type="number" step="0.25" min="0" value={f.horas} onChange={(e) => setF({ ...f, horas: e.target.value })} /></Field>
      <Field label="Motivo"><input value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} placeholder="ex.: sábado na obra X" /></Field></div>
      {f.sinal === '-' && <label className="row" style={{ gap: 6, marginTop: 6 }}><input type="checkbox" checked={f.folga} onChange={(e) => setF({ ...f, folga: e.target.checked })} /> Folga do dia inteiro (marca <b>Folga</b> no Controle de presença)</label>}
      <div className="row" style={{ marginTop: 8 }}><span className="spacer" /><button className="btn" onClick={() => setF(null)}>Cancelar</button><button className="btn pri" disabled={!(Number(f.horas) > 0)} onClick={salvar}>Lançar</button></div></div>}
    <div className="tablewrap big"><table className="t"><thead><tr><th>Pessoa</th><th className="num">Saldo</th><th>Vence em 30 dias</th><th>Vencidas (pagar)</th><th /></tr></thead><tbody>
      {d.pessoas.map((x) => <tr key={x.func_id} className="click" onClick={() => setVer(x.func_id)}><td><b>{x.nome}</b></td><td className={'num' + (x.saldo < 0 ? ' neg' : '')}><b>{hh(x.saldo)}</b></td>
        <td>{x.a_vencer.filter((a) => a.dias >= 0).map((a) => <Badge key={a.data} tone="warn">{a.horas} h em {dateBR(a.vence)}</Badge>)}</td><td>{x.vencidas > 0 ? <Badge tone="bad">{x.vencidas} h</Badge> : <span className="muted">—</span>}</td><td className="num muted">{x.movimentos.length} lançamento(s)</td></tr>)}
    </tbody></table></div>
    {p && <Modal title={`Banco de horas · ${p.nome}`} onClose={() => setVer(null)}>
      <div className="muted">Saldo <b>{hh(p.saldo)}</b></div>
      <table className="t"><tbody>{p.movimentos.map((m) => <tr key={m.id}><td>{dateBR(m.data)}</td><td className={'num' + (m.horas < 0 ? ' neg' : '')}>{hh(m.horas)}</td><td className="muted">{m.motivo}</td><td className="num"><button className="btn sm danger" onClick={() => excluir(m)}>×</button></td></tr>)}
        {!p.movimentos.length && <tr><td className="muted">Nenhum lançamento.</td></tr>}</tbody></table></Modal>}
  </>
}

// ================================================================== avaliação de desempenho
const Estrelas = ({ v }) => v == null ? <span className="muted">—</span> : <span title={`${v} de 5`} style={{ color: 'var(--gold)', letterSpacing: 1 }}>{'★'.repeat(Math.round(v))}<span style={{ color: 'var(--line)' }}>{'★'.repeat(5 - Math.round(v))}</span> <b style={{ color: 'var(--ink)' }}>{v.toLocaleString('pt-BR')}</b></span>

function AvaliarModal({ pessoa, criterios, inicial, onClose, feito }) {
  const crit = criterios[pessoa.area || 'OBRA'] || criterios.OBRA
  const [f, setF] = useState(inicial || { data: hoje(), periodo: '', avaliador: '', notas: {}, pontos_fortes: '', melhorar: '', plano: '' }), [erro, setErro] = useState('')
  const media = Object.values(f.notas).length ? Object.values(f.notas).reduce((a, b) => a + Number(b), 0) / Object.values(f.notas).length : null
  async function salvar() {
    setErro('')
    try { if (f.id) await api(`rh/avaliacoes/${f.id}`, { method: 'PUT', body: { ...f, func_id: pessoa.func_id } }); else await api('rh/avaliacoes', { method: 'POST', body: { ...f, func_id: pessoa.func_id } }); feito() } catch (e) { setErro(e.message) }
  }
  return <Modal wide title={`Avaliação de desempenho · ${pessoa.nome}`} onClose={onClose} footer={<><span className="muted" style={{ marginRight: 'auto' }}>Média: {media ? media.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '—'}</span><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar avaliação</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="fields"><Field label="Data"><input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
      <Field label="Período avaliado"><input value={f.periodo || ''} onChange={(e) => setF({ ...f, periodo: e.target.value })} placeholder="ex.: 2º semestre 2026 / experiência 45 dias" /></Field>
      <Field label="Avaliador"><input value={f.avaliador || ''} onChange={(e) => setF({ ...f, avaliador: e.target.value })} /></Field></div>
    <table className="t" style={{ marginTop: 10 }}><thead><tr><th>Critério</th>{[1, 2, 3, 4, 5].map((n) => <th key={n} style={{ textAlign: 'center', width: 54 }}>{n}</th>)}</tr></thead><tbody>
      {crit.map((c) => <tr key={c.chave}><td>{c.texto}</td>{[1, 2, 3, 4, 5].map((n) => <td key={n} style={{ textAlign: 'center' }}>
        <input type="radio" name={c.chave} checked={Number(f.notas[c.chave]) === n} onChange={() => setF({ ...f, notas: { ...f.notas, [c.chave]: n } })} aria-label={`${c.texto}: ${n}`} style={{ width: 18, height: 18 }} /></td>)}</tr>)}</tbody></table>
    <div className="muted" style={{ fontSize: 12 }}>1 = muito abaixo do esperado · 2 = abaixo · 3 = atende · 4 = acima · 5 = referência para a equipe</div>
    <div className="fields" style={{ marginTop: 10 }}>
      <Field label="Pontos fortes"><textarea rows={2} value={f.pontos_fortes || ''} onChange={(e) => setF({ ...f, pontos_fortes: e.target.value })} /></Field>
      <Field label="O que melhorar"><textarea rows={2} value={f.melhorar || ''} onChange={(e) => setF({ ...f, melhorar: e.target.value })} /></Field>
      <Field label="Plano de ação (treinamento, meta, prazo)"><textarea rows={2} value={f.plano || ''} onChange={(e) => setF({ ...f, plano: e.target.value })} /></Field></div>
  </Modal>
}

function avaliacaoImprimir(a, criterios) {
  const crit = criterios[a.area || 'OBRA'] || criterios.OBRA
  imprimir(`Avaliação ${a.nome}`, `<h1>Avaliação de desempenho</h1><p><b>${esc(a.nome)}</b> · ${dateBR(a.data)}${a.periodo ? ` · ${esc(a.periodo)}` : ''}${a.avaliador ? ` · avaliador: ${esc(a.avaliador)}` : ''}</p>
    <table><thead><tr><th>Critério</th><th>Nota (1 a 5)</th></tr></thead><tbody>${crit.map((c) => `<tr><td>${esc(c.texto)}</td><td>${a.notas[c.chave] ?? ''}</td></tr>`).join('')}<tr><th>Média</th><th>${a.media}</th></tr></tbody></table>
    <h2>Pontos fortes</h2><p>${esc(a.pontos_fortes || '—')}</p><h2>O que melhorar</h2><p>${esc(a.melhorar || '—')}</p><h2>Plano de ação</h2><p>${esc(a.plano || '—')}</p>
    <div class="ass"><div>${esc(a.nome)}</div><div>${esc(a.avaliador || 'Avaliador')}</div></div>`)
}

export function Avaliacoes() {
  const [d, load, erro] = useRh('rh/avaliacoes')
  const [av, setAv] = useState(null), [hist, setHist] = useState(null)
  if (!d) return <Carregando erro={erro} />
  const semAval = d.equipe.filter((e) => !e.ultima || (new Date() - new Date(e.ultima)) / 864e5 > 183)
  const comMedia = d.equipe.filter((e) => e.media != null)
  async function excluir(a) { if (window.confirm(`Excluir a avaliação de ${a.nome} de ${dateBR(a.data)}?`)) { await api(`rh/avaliacoes/${a.id}`, { method: 'DELETE' }); load() } }
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Média da equipe" value={comMedia.length ? (comMedia.reduce((s, e) => s + e.media, 0) / comMedia.length).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '–'} hint="última avaliação de cada pessoa" neg={false} />
      <Kpi label="Sem avaliação há 6 meses" value={semAval.length} hint="recomendado: a cada 6 meses e no fim da experiência" neg={semAval.length > 0} />
      <Kpi label="Avaliações feitas" value={d.avaliacoes.length} hint="histórico completo" neg={false} />
      <Kpi label="Abaixo do esperado" value={comMedia.filter((e) => e.media < 3).length} hint="média menor que 3: plano de ação" neg={comMedia.some((e) => e.media < 3)} />
    </div>
    <div className="tablewrap big"><table className="t"><thead><tr><th>Pessoa</th><th>Área</th><th>Última avaliação</th><th>Nota</th><th>Evolução</th><th /></tr></thead><tbody>
      {d.equipe.map((e) => <tr key={e.func_id}><td><b>{e.nome}</b></td><td>{(e.area || '').toLowerCase()}</td><td>{e.ultima ? dateBR(e.ultima) : <span className="warn-t">nunca</span>}</td><td><Estrelas v={e.media} /></td>
        <td className="muted">{e.historico.length > 1 ? e.historico.map((v) => v.toLocaleString('pt-BR')).join(' → ') : ''}</td>
        <td className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>{e.historico.length > 0 && <button className="btn sm" onClick={() => setHist(e)}>Histórico</button>}<button className="btn sm gold" onClick={() => setAv({ pessoa: e })}>Avaliar</button></td></tr>)}
    </tbody></table></div>
    {av && <AvaliarModal pessoa={av.pessoa} inicial={av.inicial} criterios={d.criterios} onClose={() => setAv(null)} feito={() => { setAv(null); load() }} />}
    {hist && <Modal wide title={`Avaliações · ${hist.nome}`} onClose={() => setHist(null)}>
      {d.avaliacoes.filter((a) => a.func_id === hist.func_id).map((a) => <div key={a.id} className="card" style={{ marginBottom: 8 }}>
        <div className="row"><b>{dateBR(a.data)}</b>{a.periodo && <span className="muted">· {a.periodo}</span>}{a.avaliador && <span className="muted">· {a.avaliador}</span>}<Estrelas v={a.media} /><span className="spacer" />
          <button className="btn sm" onClick={() => avaliacaoImprimir(a, d.criterios)}>Imprimir</button><button className="btn sm" onClick={() => { setHist(null); setAv({ pessoa: hist, inicial: a }) }}>Editar</button><button className="btn sm danger" onClick={() => excluir(a)}>×</button></div>
        {a.pontos_fortes && <div><b>Fortes:</b> {a.pontos_fortes}</div>}{a.melhorar && <div><b>Melhorar:</b> {a.melhorar}</div>}{a.plano && <div><b>Plano:</b> {a.plano}</div>}</div>)}
    </Modal>}
  </>
}

// ================================================================== clima e riscos psicossociais (NR-1)
const RISCO = { baixo: ['ok', 'risco baixo'], moderado: ['warn', 'risco moderado'], alto: ['bad', 'risco alto'] }
function Questionario({ pesquisa, perguntas, onClose, feito }) {
  const [r, setR] = useState({}), [setor, setSetor] = useState(''), [com, setCom] = useState(''), [erro, setErro] = useState(''), [n, setN] = useState(0)
  const faltam = perguntas.filter((p) => !r[p.i]).length
  async function enviar() {
    setErro('')
    try { await api(`rh/clima/${pesquisa.id}/responder`, { method: 'POST', body: { respostas: r, setor, comentario: com } }); setR({}); setCom(''); setSetor(''); setN(n + 1); window.scrollTo(0, 0) } catch (e) { setErro(e.message) }
  }
  return <Modal wide title={`${pesquisa.titulo} · resposta anônima`} onClose={() => { onClose(); if (n) feito(n) }}
    footer={<><span className="muted" style={{ marginRight: 'auto' }}>{n ? `${n} resposta(s) registrada(s) agora · ` : ''}{faltam ? `faltam ${faltam}` : 'pronto para enviar'}</span><button className="btn" onClick={() => { onClose(); if (n) feito(n) }}>Fechar</button><button className="btn pri" disabled={faltam > 0} onClick={enviar}>Enviar e abrir para a próxima pessoa</button></>}>
    <div className="note info" style={{ fontSize: 12.5 }}>Não há nome nem horário: a resposta é anônima. Responda pensando nos últimos 3 meses. 1 = discordo totalmente · 5 = concordo totalmente.</div>
    {erro && <div className="err">{erro}</div>}
    <Field label="Onde você trabalha mais (opcional)"><select value={setor} onChange={(e) => setSetor(e.target.value)}><option value="">prefiro não dizer</option><option value="OBRA">Obra / campo</option><option value="ESCRITORIO">Escritório</option></select></Field>
    <table className="t q" style={{ marginTop: 8 }}><thead><tr><th>Afirmação</th>{[1, 2, 3, 4, 5].map((v) => <th key={v} style={{ textAlign: 'center', width: 46 }}>{v}</th>)}</tr></thead><tbody>
      {perguntas.map((p) => <tr key={p.i}><td>{p.texto}</td>{[1, 2, 3, 4, 5].map((v) => <td key={v} style={{ textAlign: 'center' }}><input type="radio" name={`q${p.i}`} checked={r[p.i] === v} onChange={() => setR({ ...r, [p.i]: v })} aria-label={`${p.texto}: ${v}`} style={{ width: 18, height: 18 }} /></td>)}</tr>)}</tbody></table>
    <Field label="Quer dizer mais alguma coisa? (opcional)"><textarea rows={2} value={com} onChange={(e) => setCom(e.target.value)} /></Field>
  </Modal>
}

function questionarioImprimir(c) {
  imprimir('Pesquisa de clima', `<h1>Pesquisa de clima e bem-estar no trabalho</h1><p class="mut">Anônima: não escreva seu nome. Responda pensando nos últimos 3 meses. Marque um X: 1 = discordo totalmente … 5 = concordo totalmente.</p>
    <p>Onde trabalha mais: ( ) Obra / campo &nbsp; ( ) Escritório &nbsp; ( ) Prefiro não dizer</p>
    <table class="q"><thead><tr><th>Afirmação</th><th>1</th><th>2</th><th>3</th><th>4</th><th>5</th></tr></thead><tbody>${c.perguntas.map((p) => `<tr><td>${esc(p.texto)}</td>${'<td class="op"></td>'.repeat(5)}</tr>`).join('')}</tbody></table>
    <h2>Comentários</h2><div style="border:1px solid #bbb;height:90px"></div>`)
}

export function Clima() {
  const [c, load, erro] = useRh('rh/clima')
  const [resp, setResp] = useState(null), [msg, setMsg] = useState('')
  const [acoes, setAcoes] = useState({})
  if (!c) return <Carregando erro={erro} />
  async function nova() { const t = window.prompt('Nome da pesquisa:', `Pesquisa de clima ${MESES_LONGOS[new Date().getMonth()].toLowerCase()}/${new Date().getFullYear()}`); if (t) { await api('rh/clima', { method: 'POST', body: { titulo: t } }); load() } }
  async function status(p, s) { await api(`rh/clima/${p.id}`, { method: 'PUT', body: { titulo: p.titulo, status: s } }); load() }
  async function salvarAcoes(p) { await api(`rh/clima/${p.id}`, { method: 'PUT', body: { titulo: p.titulo, status: p.status, acoes: { ...p.acoes, ...(acoes[p.id] || {}) } } }); setMsg('Plano de ação salvo.'); load() }
  async function excluir(p) { if (window.confirm(`Excluir "${p.titulo}" e as ${p.n} resposta(s)? Não dá para desfazer.`)) { await api(`rh/clima/${p.id}`, { method: 'DELETE' }); load() } }
  return <>
    <div className="note info" style={{ marginBottom: 10, fontSize: 12.5 }}>Desde <b>26/05/2026</b> a NR-1 exige que o Gerenciamento de Riscos Ocupacionais (GRO/PGR) inclua os <b>riscos psicossociais</b>: sobrecarga, falta de apoio, assédio, metas e jornadas excessivas. Esta pesquisa anônima mede 9 dimensões, aponta o nível de risco e guarda o plano de ação — leve o resultado para o responsável pelo PGR.</div>
    {msg && <div className="note info" style={{ marginBottom: 10 }}>{msg}</div>}
    <div className="row" style={{ marginBottom: 10 }}><button className="btn" onClick={() => questionarioImprimir(c)}>Imprimir questionário em papel</button><span className="spacer" /><button className="btn gold" onClick={nova}>+ Nova pesquisa</button></div>
    {c.pesquisas.map((p) => <div key={p.id} className="card" style={{ marginBottom: 14 }}>
      <div className="row"><h2 style={{ margin: 0 }}>{p.titulo}</h2><Badge tone={p.status === 'aberta' ? 'info' : ''}>{p.status === 'aberta' ? 'aberta' : 'encerrada'}</Badge><span className="muted">desde {dateBR(p.inicio)} · {p.n} resposta(s)</span><span className="spacer" />
        {p.status === 'aberta' ? <><button className="btn gold" onClick={() => setResp(p)}>Responder (anônimo)</button><button className="btn" onClick={() => status(p, 'encerrada')}>Encerrar</button></> : <button className="btn" onClick={() => status(p, 'aberta')}>Reabrir</button>}
        <button className="btn sm danger" onClick={() => excluir(p)}>Excluir</button></div>
      {!p.resultado ? <div className="muted" style={{ marginTop: 8 }}>O resultado aparece a partir de {c.minimo} respostas (para ninguém ser identificado).</div> : <>
        <table className="t" style={{ marginTop: 10 }}><thead><tr><th>Dimensão</th><th style={{ width: '40%' }}>Média (1 a 5)</th><th>Nível</th><th>Plano de ação</th></tr></thead><tbody>
          {p.resultado.sort((a, b) => a.media - b.media).map((x) => { const [tom, rot] = RISCO[x.risco]
            return <tr key={x.dimensao}><td>{x.nome}</td><td><div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><div style={{ flex: 1, height: 8, background: 'var(--line-2)', borderRadius: 4 }}><div style={{ height: 8, borderRadius: 4, width: `${(x.media / 5) * 100}%`, background: x.risco === 'alto' ? 'var(--bad)' : x.risco === 'moderado' ? 'var(--gold)' : 'var(--ok)' }} /></div><b>{x.media.toLocaleString('pt-BR')}</b></div></td>
              <td><Badge tone={tom}>{rot}</Badge></td>
              <td>{x.risco !== 'baixo' ? <input defaultValue={p.acoes[x.dimensao] || ''} placeholder="o que fazer, quem, até quando" style={{ width: '100%' }} onChange={(e) => setAcoes({ ...acoes, [p.id]: { ...(acoes[p.id] || {}), [x.dimensao]: e.target.value } })} aria-label={`Plano de ação: ${x.nome}`} /> : <span className="muted">manter</span>}</td></tr> })}</tbody></table>
        <div className="row" style={{ marginTop: 6 }}><span className="muted" style={{ fontSize: 12 }}>4 ou mais = baixo · 3 a 4 = moderado · abaixo de 3 = alto (perguntas negativas já invertidas)</span><span className="spacer" /><button className="btn sm pri" onClick={() => salvarAcoes(p)}>Salvar plano de ação</button></div>
        {p.comentarios.length > 0 && <details style={{ marginTop: 8 }}><summary style={{ cursor: 'pointer' }}>{p.comentarios.length} comentário(s)</summary>{p.comentarios.map((t, k) => <div key={k} className="muted" style={{ padding: '4px 0', borderBottom: '1px solid var(--line-2)' }}>“{t}”</div>)}</details>}
      </>}
    </div>)}
    {!c.pesquisas.length && <div className="card"><div className="empty"><b>Nenhuma pesquisa ainda</b>Crie a primeira: cada pessoa responde no computador (anônimo) ou no papel, e você digita as folhas aqui.</div></div>}
    {resp && <Questionario pesquisa={resp} perguntas={c.perguntas} onClose={() => setResp(null)} feito={(n) => { setMsg(`${n} resposta(s) anônima(s) registrada(s).`); load() }} />}
  </>
}

