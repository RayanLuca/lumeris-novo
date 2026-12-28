import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, MESES_LONGOS, useApp } from '../lib'
import { Modal, useToast } from '../components/ui'
import { rotuloTipo } from '../components/PessoasParam'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'

// Controle de presença.
//  • Dia (celular): um cartão por pessoa, botões grandes; o local vem sugerido (último local da pessoa ou Escritório).
//  • Mês: grade pessoa × dia com pincel (clique/arraste), alocação por período e totais de horas.
// Situações: Presente (jornada), Meio período (4 h), Falta, Atestado, Férias, Folga. Fim de semana/feriado = +50%.
const SEM = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
const SEM1 = ['S', 'T', 'Q', 'Q', 'S', 'S', 'D']
const COR_SIT = { M: 'meio', F: 'falta', A: 'atestado', FE: 'ferias', FO: 'folga' }
const CURTO_SIT = { P: '●', M: '½', F: 'F', A: 'AT', FE: 'FÉ', FO: 'FO' }
const ORDEM_SIT = ['P', 'M', 'F', 'A', 'FE', 'FO']
const PALETA = ['#2F5D7C', '#26774A', '#9A7000', '#7A3E9D', '#B5551D', '#1F7A7A', '#8C2D5A', '#4E6E1E', '#3D4E9C', '#9C3D3D']
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const hojeISO = () => iso(new Date())
const somaDias = (s, k) => { const [y, m, d] = s.split('-').map(Number); return iso(new Date(y, m - 1, d + k)) }
const curto = (d) => (!d ? '?' : d.valor === 'escritorio' ? 'ESC' : (d.rotulo.match(/\d{3,4}/) || [d.rotulo.slice(0, 4)])[0])
const trabalha = (s) => s === 'P' || s === 'M'
// atraso / saída antecipada (2/12/2026): digita "30" (minutos) ou "0:30" / "1:15" (horas:minutos); grava em minutos
const paraMin = (s) => { const t = String(s ?? '').trim(); if (!t) return 0; const m = t.match(/^(\d+):(\d{1,2})$/); return m ? Number(m[1]) * 60 + Number(m[2]) : Math.round(Number(t.replace(',', '.'))) }
const fmtMin = (m) => (m ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : '')

const EXTRA_TIPO = new Set(['Preventiva', 'Seguro', 'Monitoramento'])
function LocalPicker({ destinos, value, onChange }) {
  const [q, setQ] = useState('')
  const sel = new Set(value || [])
  // projeto repetido (oculto) não aparece, a não ser que já esteja marcado neste dia
  const lista = filtraBusca(destinos.filter((d) => !d.oculto || sel.has(d.valor)), q, (d) => [d.rotulo, d.tipo, d.cliente_codigo, ...(d.outros_nomes || [])], (d) => casaCodigoCliente(q, d))
  const toggle = (v) => { const n = new Set(sel); n.has(v) ? n.delete(v) : n.add(v); onChange([...n]) }
  return (
    <div className="lp">
      <input type="search" placeholder="Buscar obra / projeto ou ID L001…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="lp-list">
        {lista.map((d) => (
          <label key={d.valor} className={sel.has(d.valor) ? 'on' : ''}>
            <input type="checkbox" checked={sel.has(d.valor)} onChange={() => toggle(d.valor)} />
            <span className="lp-cod" style={{ background: d.cor }}>{curto(d)}</span>
            <span>{d.rotulo}<span className="muted">{EXTRA_TIPO.has(d.tipo) ? ` · ${d.tipo.toLowerCase()}` : ''}{d.status === 'FINALIZADO' ? ' · finalizado' : ''}</span></span>
          </label>))}
      </div>
    </div>
  )
}

function Chips({ locais, dmap }) {
  return locais.map((l) => <span key={l} className="lp-cod" style={{ background: dmap[l]?.cor }} title={dmap[l]?.rotulo}>{curto(dmap[l])}</span>)
}

// ------------------------------------------------------------------ visão do DIA (celular)
function VisaoDia({ g, data, setData, dmap, destinos, salvar, sugestao, rg }) {
  const [pick, setPick] = useState(null)        // func para escolher local
  const [obs, setObs] = useState(null)
  const dia = g.dias.find((d) => d.data === data)
  const extra = dia && (dia.fim_semana || dia.feriado)
  const funcs = g.funcionarios.filter((f) => f.vinculo.includes(data))
  const m = (f) => g.marcacoes[`${f.id}:${data}`]
  const pend = funcs.filter((f) => !m(f))
  const set = (f, val) => salvar([{ func_id: f.id, data, ...val }])
  const marcarSit = (f, s) => {
    const atual = m(f)
    const locais = trabalha(s) ? (atual?.locais?.length ? atual.locais : sugestao(f, data)) : []
    set(f, { situacao: s, locais, horas_extra: trabalha(s) ? atual?.horas_extra || 0 : 0, atraso_min: trabalha(s) ? atual?.atraso_min || 0 : 0, obs: atual?.obs })
  }
  function todosPresentes() {
    salvar(pend.map((f) => ({ func_id: f.id, data, situacao: 'P', locais: sugestao(f, data), horas_extra: 0 })))
  }
  function copiarAnterior() {
    const ant = [...g.dias].reverse().find((d) => d.data < data && funcs.some((f) => g.marcacoes[`${f.id}:${d.data}`]))
    if (!ant) return window.alert('Não há dia anterior marcado neste mês.')
    salvar(pend.map((f) => g.marcacoes[`${f.id}:${ant.data}`] && { func_id: f.id, data, ...g.marcacoes[`${f.id}:${ant.data}`], horas_extra: 0, atraso_min: 0 }).filter(Boolean))
  }
  const cont = (s) => funcs.filter((f) => m(f)?.situacao === s).length
  return <>
    <div className="dia-nav">
      <button className="btn" onClick={() => setData(somaDias(data, -1))} aria-label="Dia anterior">‹</button>
      <div className="dia-tit"><input type="date" value={data} onChange={(e) => e.target.value && setData(e.target.value)} />
        <span>{dia ? SEM[dia.semana] : ''}{dia?.feriado ? ` · ${dia.feriado}` : ''}{extra ? ' · hora extra (+50%)' : ''}</span></div>
      <button className="btn" onClick={() => setData(somaDias(data, 1))} aria-label="Próximo dia">›</button>
      {data !== hojeISO() && <button className="btn sm" onClick={() => setData(hojeISO())}>Hoje</button>}
    </div>
    <div className="dia-resumo">
      <span><b>{cont('P') + cont('M')}</b> trabalhando</span><span className={cont('F') ? 'neg' : ''}><b>{cont('F')}</b> faltas</span>
      <span className={pend.length ? 'warn-t' : ''}><b>{pend.length}</b> sem marcação</span>
      <span className="spacer" />
      {pend.length > 0 && <><button className="btn" onClick={copiarAnterior}>Copiar dia anterior</button><button className="btn gold" onClick={todosPresentes}>✓ Todos presentes ({pend.length})</button></>}
    </div>
    <div className="dia-lista">
      {funcs.map((f) => {
        const x = m(f), sug = !x ? sugestao(f, data) : []
        return (
          <div key={f.id} className={'dia-card' + (!x ? ' pend' : '') + (x ? ' s-' + x.situacao : '')}>
            <div className="dc-top"><div><b>{f.nome}</b><div className="muted">{f.funcao || rotuloTipo(f.tipo)}</div></div>
              {x?.obs ? <button className="link" onClick={() => setObs({ f, txt: x.obs })}>📝</button> : x && <button className="link muted" onClick={() => setObs({ f, txt: '' })}>+ obs.</button>}</div>
            <div className="dc-sit">{ORDEM_SIT.map((s) => <button key={s} className={'sitb s-' + s + (x?.situacao === s ? ' on' : '')} onClick={() => (x?.situacao === s ? set(f, { situacao: null }) : marcarSit(f, s))}>{g.situacoes[s]}</button>)}</div>
            {(x ? trabalha(x.situacao) : true) && (
              <div className="dc-loc">
                {x ? <Chips locais={x.locais} dmap={dmap} /> : sug.length ? <span className="muted">sugestão: <Chips locais={sug} dmap={dmap} /></span> : null}
                {x && !x.locais.length && <span className="warn-t">sem local</span>}
                <button className="btn sm" onClick={() => setPick(f)}>{x?.locais?.length ? 'Trocar local' : 'Escolher local'}</button>
                {x && <span className="he">Horas extras
                  <button className="btn sm" disabled={!x.horas_extra} onClick={() => set(f, { ...x, horas_extra: Math.max(0, (x.horas_extra || 0) - 1) })}>−</button>
                  <b>{x.horas_extra || 0}h</b>
                  <button className="btn sm" onClick={() => set(f, { ...x, horas_extra: (x.horas_extra || 0) + 1 })}>+</button></span>}
                {x && <span className="he" title={`Atraso ou saída antes da hora. Até ${rg.tolerancia_atraso} min no dia não desconta.`}>Atraso
                  <input key={x.atraso_min || 0} className="min" placeholder="0:00" defaultValue={fmtMin(x.atraso_min)} inputMode="numeric" aria-label={`Atraso de ${f.nome}`}
                    onBlur={(e) => { const v = paraMin(e.target.value); if (Number.isFinite(v) && v >= 0 && v !== (x.atraso_min || 0)) set(f, { ...x, atraso_min: v }); else e.target.value = fmtMin(x.atraso_min) }}
                    onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} /></span>}
              </div>)}
            {x && trabalha(x.situacao) && <div className="muted dc-h">{x.situacao === 'M' ? rg.meio : rg.jornada} h{extra ? ' extras (+50%)' : ''}{x.horas_extra ? ` + ${x.horas_extra} h extras` : ''}{x.atraso_min ? (x.atraso_min > rg.tolerancia_atraso ? ` − ${fmtMin(x.atraso_min)} de atraso (desconta)` : ` · ${x.atraso_min} min de atraso (na tolerância)`) : ''}</div>}
          </div>)
      })}
      {funcs.length === 0 && <div className="card"><div className="empty"><b>Ninguém com vínculo neste dia</b>Cadastre os funcionários em Parâmetros › Funcionários.</div></div>}
    </div>
    {pick && <Modal title={`${pick.nome} · onde trabalhou?`} onClose={() => setPick(null)}
      footer={<button className="btn pri" onClick={() => setPick(null)}>Pronto</button>}>
      <LocalPicker destinos={destinos} value={m(pick)?.locais || sugestao(pick, data)}
        onChange={(l) => { const x = m(pick); set(pick, { situacao: x && trabalha(x.situacao) ? x.situacao : 'P', locais: l, horas_extra: x?.horas_extra || 0, obs: x?.obs }) }} />
    </Modal>}
    {obs && <Modal title={`Observação · ${obs.f.nome}`} onClose={() => setObs(null)}
      footer={<><button className="btn" onClick={() => setObs(null)}>Cancelar</button><button className="btn pri" onClick={() => { const x = m(obs.f); set(obs.f, { ...x, obs: obs.txt }); setObs(null) }}>Salvar</button></>}>
      <input autoFocus value={obs.txt} onChange={(e) => setObs({ ...obs, txt: e.target.value })} placeholder="Ex.: saiu às 14h, foi ao fornecedor…" />
    </Modal>}
  </>
}

// ------------------------------------------------------------------ alocar período (várias pessoas)
function AlocarModal({ g, destinos, onClose, feito }) {
  const ini = g.dias.find((d) => d.data >= hojeISO())?.data || g.dias[0].data
  const [a, setA] = useState({ funcionarios: [], locais: [], de: ini, ate: ini, fins_de_semana: false, sobrescrever: false, situacao: 'P' })
  const [erro, setErro] = useState('')
  const sel = new Set(a.funcionarios)
  const tog = (id) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setA({ ...a, funcionarios: [...n] }) }
  async function ok() {
    try { const r = await api('pessoas/alocar', { method: 'POST', body: a }); feito(`${r.marcados} dias marcados.`) } catch (e) { setErro(e.message) }
  }
  return <Modal wide title="Alocar período" onClose={onClose}
    footer={<><span className="muted" style={{ marginRight: 'auto' }}>{a.funcionarios.length} pessoas · {a.locais.length} local(is)</span><button className="btn" onClick={onClose}>Cancelar</button>
      <button className="btn pri" disabled={!a.funcionarios.length || (trabalha(a.situacao) && !a.locais.length)} onClick={ok}>Marcar</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="note info">Marca de uma vez vários dias para várias pessoas (ex.: toda a equipe numa obra de segunda a sexta). Por padrão só dias úteis e só onde ainda não há marcação.</div>
    <div className="aloc">
      <div>
        <h4>Pessoas <button className="link" onClick={() => setA({ ...a, funcionarios: sel.size === g.funcionarios.length ? [] : g.funcionarios.map((f) => f.id) })}>{sel.size === g.funcionarios.length ? 'nenhuma' : 'todas'}</button></h4>
        <div className="lp-list">{g.funcionarios.map((f) => <label key={f.id} className={sel.has(f.id) ? 'on' : ''}><input type="checkbox" checked={sel.has(f.id)} onChange={() => tog(f.id)} />{f.nome}<span className="muted">· {f.funcao || rotuloTipo(f.tipo)}</span></label>)}</div>
      </div>
      <div>
        <h4>Situação</h4>
        <div className="sit-bar">{['P', 'M', 'FE', 'FO'].map((s) => <button key={s} className={'btn sm' + (a.situacao === s ? ' on' : '')} onClick={() => setA({ ...a, situacao: s })}>{g.situacoes[s]}</button>)}</div>
        <div className="row" style={{ margin: '10px 0' }}>
          <label>De <input type="date" value={a.de} onChange={(e) => setA({ ...a, de: e.target.value })} /></label>
          <label>até <input type="date" value={a.ate} onChange={(e) => setA({ ...a, ate: e.target.value })} /></label>
        </div>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={a.fins_de_semana} onChange={(e) => setA({ ...a, fins_de_semana: e.target.checked })} /> Incluir sábados, domingos e feriados (contam como extra)</label>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={a.sobrescrever} onChange={(e) => setA({ ...a, sobrescrever: e.target.checked })} /> Substituir dias já marcados</label>
        {trabalha(a.situacao) && <><h4 style={{ marginTop: 10 }}>Local</h4><LocalPicker destinos={destinos} value={a.locais} onChange={(l) => setA({ ...a, locais: l })} /></>}
      </div>
    </div>
  </Modal>
}

// ------------------------------------------------------------------ escala por projeto (a presença nasce prevista)
function EscalaModal({ g, destinos, onClose, setToast }) {
  const [lista, setLista] = useState(null), [erro, setErro] = useState('')
  const [n, setN] = useState({ funcionarios: [], destino: '', de: hojeISO(), ate: hojeISO() })
  const carregar = () => api('pessoas/escala').then(setLista).catch((e) => setErro(e.message))
  useEffect(() => { carregar() }, [])
  const sel = new Set(n.funcionarios)
  const tog = (id) => { const s = new Set(sel); s.has(id) ? s.delete(id) : s.add(id); setN({ ...n, funcionarios: [...s] }) }
  const locais = destinos.filter((d) => !d.oculto)       // todos, inclusive finalizados (pós-venda)
  async function incluir() {
    try { setLista(await api('pessoas/escala', { method: 'POST', body: n })); setErro(''); setN({ ...n, funcionarios: [] }); setToast('Escala gravada: a presença desses dias já aparece como prevista.') } catch (e) { setErro(e.message) }
  }
  async function tirar(x) {
    if (!window.confirm(`Tirar ${x.nome} da escala de ${x.rotulo}? As presenças já confirmadas não mudam.`)) return
    try { setLista(await api(`pessoas/escala/${x.id}`, { method: 'DELETE' })) } catch (e) { setErro(e.message) }
  }
  const br = (s) => s.split('-').reverse().join('/')
  const hoje = hojeISO(), ativos = (lista || []).filter((x) => x.ate >= hoje), antigos = (lista || []).filter((x) => x.ate < hoje)
  return <Modal wide title="Escala por projeto" onClose={onClose} footer={<button className="btn pri" onClick={onClose}>Pronto</button>}>
    {erro && <div className="err">{erro}</div>}
    <div className="note info">Diga quem vai estar em qual projeto e em que período. Nos dias úteis desse período a presença já nasce <b>prevista</b> (tracejada na grade) e basta confirmar; só a exceção é digitada. Administrativo e comercial ficam previstos no Escritório sem precisar de escala.</div>
    <div className="aloc">
      <div>
        <h4>Pessoas</h4>
        <div className="lp-list">{g.funcionarios.map((f) => <label key={f.id} className={sel.has(f.id) ? 'on' : ''}><input type="checkbox" checked={sel.has(f.id)} onChange={() => tog(f.id)} />{f.nome}<span className="muted">· {f.funcao || rotuloTipo(f.tipo)}</span></label>)}</div>
      </div>
      <div>
        <h4>Projeto ou local</h4>
        <select value={n.destino} onChange={(e) => setN({ ...n, destino: e.target.value })} style={{ width: '100%' }}>
          <option value="">Escolha…</option>{locais.map((d) => <option key={d.valor} value={d.valor}>{d.rotulo}{EXTRA_TIPO.has(d.tipo) ? ` · ${d.tipo.toLowerCase()}` : ''}{d.status === 'FINALIZADO' ? ' · finalizado' : ''}</option>)}
        </select>
        <div className="row" style={{ margin: '10px 0' }}>
          <label>De <input type="date" value={n.de} onChange={(e) => setN({ ...n, de: e.target.value, ate: n.ate < e.target.value ? e.target.value : n.ate })} /></label>
          <label>até <input type="date" value={n.ate} onChange={(e) => setN({ ...n, ate: e.target.value })} /></label>
        </div>
        <button className="btn gold" disabled={!n.funcionarios.length || !n.destino} onClick={incluir}>Incluir na escala ({n.funcionarios.length})</button>
      </div>
    </div>
    <h4 style={{ marginTop: 14 }}>Escala em vigor e futura</h4>
    {!lista ? <div className="muted">Carregando…</div> : ativos.length === 0 ? <div className="muted">Ninguém escalado ainda.</div> :
      <div className="tablewrap" style={{ maxHeight: 260 }}><table className="t"><thead><tr><th>Pessoa</th><th>Projeto ou local</th><th>De</th><th>Até</th><th /></tr></thead><tbody>
        {ativos.map((x) => <tr key={x.id}><td>{x.nome}</td><td>{x.rotulo}</td><td>{br(x.de)}</td><td>{br(x.ate)}</td><td><button className="btn sm danger" onClick={() => tirar(x)}>Tirar</button></td></tr>)}
      </tbody></table></div>}
    {antigos.length > 0 && <div className="muted" style={{ marginTop: 8 }}>{antigos.length} período(s) já encerrado(s) ficam guardados no histórico.</div>}
  </Modal>
}

// ------------------------------------------------------------------ página
export default function Presenca() {
  const { meta } = useApp()
  const operador = meta.papel === 'operador'
  const [vis, setVis] = useState(() => { try { return localStorage.getItem('pres_vis') || (operador ? 'dia' : 'mes') } catch { return operador ? 'dia' : 'mes' } })
  const [data, setData] = useState(hojeISO())
  const ym = [Number(data.slice(0, 4)), Number(data.slice(5, 7))]
  const [g, setG] = useState(null), [erro, setErro] = useState('')
  const [pincel, setPincel] = useState(null)
  const [pickLocal, setPickLocal] = useState(false), [aloc, setAloc] = useState(false), [escala, setEscala] = useState(false)
  const [ed, setEd] = useState(null)
  const pintando = useRef(false), pend = useRef([]), antes = useRef([]), desfazer = useRef([])
  const [toast, setToast] = useToast()
  const trocarVis = (v) => { setVis(v); try { localStorage.setItem('pres_vis', v) } catch { /* ok */ } }

  const load = useCallback(() => api(`pessoas/presenca?ano=${ym[0]}&mes=${ym[1]}`).then((r) => { setG(r); setErro('') }).catch((e) => setErro(e.message)), [ym[0], ym[1]]) // eslint-disable-line
  useEffect(() => { load() }, [load])
  const destinos = useMemo(() => (g ? g.destinos.map((d, i) => ({ ...d, cor: d.valor === 'escritorio' ? '#6b6b63' : PALETA[(i - 1) % PALETA.length] })) : []), [g])
  const dmap = useMemo(() => Object.fromEntries(destinos.map((d) => [d.valor, d])), [destinos])

  // local sugerido: último local da pessoa antes do dia (no mês, ou do mês anterior); administrativo = Escritório
  const sugestao = useCallback((f, dia) => {
    if (!g) return []
    const prev = g.previstos?.[`${f.id}:${dia}`]          // escala do projeto (ou Escritório para o administrativo)
    if (prev?.length) return prev
    const ant = [...g.dias].reverse().find((d) => d.data < dia && g.marcacoes[`${f.id}:${d.data}`]?.locais?.length)
    if (ant) return g.marcacoes[`${f.id}:${ant.data}`].locais
    if (f.ultimo_local?.length) return f.ultimo_local
    return f.area === 'ADM' ? ['escritorio'] : []
  }, [g])

  function aplicarLocal(lista) {
    setG((x) => {
      const m = { ...x.marcacoes }
      lista.forEach((v) => { const k = `${v.func_id}:${v.data}`; if (!v.situacao) delete m[k]; else m[k] = { situacao: v.situacao, locais: v.locais || [], obs: v.obs || null, horas_extra: v.horas_extra || 0, atraso_min: trabalha(v.situacao) ? (v.atraso_min ?? x.marcacoes[k]?.atraso_min ?? 0) : 0 } })
      return { ...x, marcacoes: m }
    })
  }
  async function salvar(lista, semUndo) {
    if (!lista.length) return
    if (!semUndo) desfazer.current.push(lista.map((v) => ({ func_id: v.func_id, data: v.data, ...(g.marcacoes[`${v.func_id}:${v.data}`] || { situacao: null }) })))
    aplicarLocal(lista)
    try { const r = await api('pessoas/presenca', { method: 'PUT', body: { ano: ym[0], mes: ym[1], marcacoes: lista } }); if (r.avisos_documento?.length) setErro('Aviso: ' + r.avisos_documento.join('; ')) } catch (e) { setErro(e.message); load() }
  }
  useEffect(() => {
    const k = (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'z' && desfazer.current.length && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) { e.preventDefault(); salvar(desfazer.current.pop(), true); setToast('Desfeito.') } }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }) // eslint-disable-line

  function pintar(f, d) {
    if (!pincel || !f.vinculo.includes(d.data)) return
    if (pend.current.some((x) => x.func_id === f.id && x.data === d.data)) return
    const atual = g.marcacoes[`${f.id}:${d.data}`]
    antes.current.push({ func_id: f.id, data: d.data, ...(atual || { situacao: null }) })
    const val = { func_id: f.id, data: d.data, situacao: pincel.situacao, locais: trabalha(pincel.situacao) ? (pincel.locais.length ? pincel.locais : sugestao(f, d.data)) : [], horas_extra: 0, atraso_min: 0, obs: atual?.obs || null }
    pend.current.push(val)
    aplicarLocal([val])
  }
  useEffect(() => {
    const up = () => { if (pintando.current) { pintando.current = false; const l = pend.current, a = antes.current; pend.current = []; antes.current = []; if (l.length) salvarPintura(l, a) } }
    window.addEventListener('mouseup', up); return () => window.removeEventListener('mouseup', up)
  }) // eslint-disable-line
  async function salvarPintura(l, a) {
    desfazer.current.push(a)
    try { const r = await api('pessoas/presenca', { method: 'PUT', body: { ano: ym[0], mes: ym[1], marcacoes: l } }); if (r.avisos_documento?.length) setErro('Aviso: ' + r.avisos_documento.join('; ')) } catch (e) { setErro(e.message); load() }
  }
  function abrirEditor(f, d) {
    if (!f.vinculo.includes(d.data)) return
    const m = g.marcacoes[`${f.id}:${d.data}`]
    setEd({ f, d, situacao: m?.situacao || 'P', locais: m ? m.locais : sugestao(f, d.data), horas_extra: m?.horas_extra || 0, atraso: fmtMin(m?.atraso_min || 0), obs: m?.obs || '' })
  }
  async function salvarEditor(limpar) {
    await salvar([limpar ? { func_id: ed.f.id, data: ed.d.data, situacao: null } : { func_id: ed.f.id, data: ed.d.data, situacao: ed.situacao, locais: trabalha(ed.situacao) ? ed.locais : [], horas_extra: trabalha(ed.situacao) ? Number(ed.horas_extra) || 0 : 0, atraso_min: trabalha(ed.situacao) ? paraMin(ed.atraso) || 0 : 0, obs: ed.obs }])
    setEd(null)
  }
  const moverMes = (k) => { const d = new Date(ym[0], ym[1] - 1 + k, 1); setData(iso(d)) }

  if (erro && !g) return <div className="err">{erro}</div>
  if (!g) return <div className="empty">Carregando…</div>
  const hoje = hojeISO()
  const rg = g.regras
  const prevPend = Object.keys(g.previstos || {}).filter((k) => k.split(':')[1] <= hoje).length
  async function confirmarPrevistos() {
    try {
      const r = await api('pessoas/confirmar', { method: 'POST', body: { de: g.dias[0].data, ate: g.dias[g.dias.length - 1].data } })
      setToast(`${r.confirmados} presença(s) confirmada(s) no local previsto. Ajuste só as exceções (falta, troca de obra, hora extra).`); load()
    } catch (e) { setErro(e.message) }
  }
  const resumo = (f) => {
    let dias = 0, h = 0, hx = 0, F = 0, pend = 0, at = 0
    g.dias.forEach((d) => {
      if (!f.vinculo.includes(d.data)) return
      const m = g.marcacoes[`${f.id}:${d.data}`]
      if (!m) { if (!d.fim_semana && !d.feriado && d.data <= hoje) pend++; return }
      if (m.situacao === 'F') F++
      if (!trabalha(m.situacao)) return
      dias++
      const base = m.situacao === 'M' ? rg.meio : rg.jornada
      if (d.fim_semana || d.feriado) hx += base; else h += base
      hx += m.horas_extra || 0
      if ((m.atraso_min || 0) > rg.tolerancia_atraso) at += m.atraso_min
    })
    return { dias, h, hx, F, pend, at }
  }
  const usoLocais = {}
  Object.values(g.marcacoes).forEach((m) => trabalha(m.situacao) && m.locais.forEach((l) => { usoLocais[l] = (usoLocais[l] || 0) + 1 / m.locais.length }))

  return (
    <div className="pres">
      <div className="row pres-top">
        <span className="seg" role="group" aria-label="Visão">
          <button className={vis === 'dia' ? 'on' : ''} onClick={() => trocarVis('dia')}>Dia</button>
          <button className={vis === 'mes' ? 'on' : ''} onClick={() => trocarVis('mes')}>Mês</button>
        </span>
        {vis === 'mes' && <div className="row" style={{ gap: 4 }}>
          <button className="btn sm" onClick={() => moverMes(-1)} aria-label="Mês anterior">‹</button>
          <b className="pres-mes">{MESES_LONGOS[ym[1] - 1]} {ym[0]}</b>
          <button className="btn sm" onClick={() => moverMes(1)} aria-label="Próximo mês">›</button>
        </div>}
        <span className="spacer" />
        {prevPend > 0 && <button className="btn gold" onClick={confirmarPrevistos} title="Marca como Presente, no local previsto, os dias até hoje que ainda não têm marcação">✓ Confirmar {prevPend} previsto{prevPend > 1 ? 's' : ''} até hoje</button>}
        <button className="btn" onClick={() => setEscala(true)}>Escala por projeto{g.escala?.length ? ` (${g.escala.length})` : ''}</button>
        {vis === 'mes' && <button className="btn" onClick={() => setAloc(true)}>+ Alocar período</button>}
      </div>
      {erro && <div className="err">{erro}</div>}

      {vis === 'dia' && <VisaoDia g={g} data={data} setData={setData} dmap={dmap} destinos={destinos} salvar={salvar} sugestao={sugestao} rg={rg} />}

      {vis === 'mes' && <>
        <div className="pincel">
          <span className="muted">Pincel:</span>
          <button className={'btn sm' + (!pincel ? ' on' : '')} onClick={() => setPincel(null)} title="Clique no dia para editar">✎ Editar</button>
          <button className={'btn sm' + (pincel?.situacao === 'P' ? ' on' : '')} onClick={() => setPickLocal(true)}>
            ● Presente{pincel?.situacao === 'P' ? (pincel.locais.length ? ` · ${pincel.locais.map((l) => curto(dmap[l])).join(' + ')}` : ' · local sugerido') : ''}</button>
          {['M', 'F', 'A', 'FE', 'FO'].map((k) => <button key={k} className={'btn sm' + (pincel?.situacao === k ? ' on' : '')} onClick={() => setPincel({ situacao: k, locais: [] })}><span className={'chip-sit ' + COR_SIT[k]}>{CURTO_SIT[k]}</span>{g.situacoes[k]}</button>)}
          <button className={'btn sm' + (pincel && pincel.situacao === null ? ' on' : '')} onClick={() => setPincel({ situacao: null, locais: [] })}>⌫ Limpar</button>
          <span className="spacer" /><span className="muted" title="Ctrl+Z desfaz a última marcação">Ctrl+Z desfaz</span>
        </div>
        {pincel && <div className="note info" style={{ margin: '8px 0' }}>Pincel ativo: clique ou arraste sobre os dias. “Presente” sem local escolhido usa o local sugerido de cada pessoa (último local, ou Escritório para administrativos).</div>}
        {g.funcionarios.length === 0 ? <div className="card"><div className="empty"><b>Nenhum funcionário ativo neste mês</b>Cadastre em Parâmetros › Funcionários.</div></div> : (
          <div className={'tablewrap pres-wrap' + (pincel ? ' pintando' : '')}>
            <table className="pres-t">
              <thead><tr>
                <th className="pres-nome">Funcionário</th>
                {g.dias.map((d) => <th key={d.data} className={(d.fim_semana || d.feriado ? 'off ' : '') + (d.data === hoje ? 'hoje' : '')} title={d.feriado || ''}
                  onClick={() => { setData(d.data); trocarVis('dia') }} style={{ cursor: 'pointer' }}>
                  <small>{SEM1[d.semana]}</small>{d.dia}{d.feriado && <i className="fer-dot" />}</th>)}
                <th className="pres-tot" title="Dias trabalhados">Dias</th><th className="pres-tot" title="Horas normais">Horas</th><th className="pres-tot" title="Horas extras (+50%), inclui fim de semana e feriado">Extra</th><th className="pres-tot" title="Faltas">Faltas</th><th className="pres-tot" title="Atrasos e saídas antecipadas que descontam (acima da tolerância), em horas:minutos">Atraso</th>
              </tr></thead>
              <tbody>
                {g.funcionarios.map((f) => {
                  const r = resumo(f)
                  return (
                    <tr key={f.id}>
                      <td className="pres-nome"><b>{f.nome}</b><div className="muted pres-fun">{f.funcao || rotuloTipo(f.tipo)}{r.pend ? <span className="warn-t"> · {r.pend} pendente{r.pend > 1 ? 's' : ''}</span> : ''}</div></td>
                      {g.dias.map((d) => {
                        const ok = f.vinculo.includes(d.data)
                        const m = g.marcacoes[`${f.id}:${d.data}`]
                        const locs = m?.locais || []
                        const pendente = ok && !m && !d.fim_semana && !d.feriado && d.data <= hoje
                        const prevLoc = ok && !m ? g.previstos?.[`${f.id}:${d.data}`] : null
                        const tit = !ok ? 'Fora do período de vínculo' : prevLoc ? `Previsto: ${prevLoc.map((l) => dmap[l]?.rotulo || l).join(' + ')}${pendente ? ' (ainda não confirmado)' : ''}` : m ? `${g.situacoes[m.situacao]}${locs.length ? ': ' + locs.map((l) => dmap[l]?.rotulo || l).join(' + ') : ''}${m.horas_extra ? ` · +${m.horas_extra}h extras` : ''}${m.atraso_min ? ` · atraso ${fmtMin(m.atraso_min)}` : ''}${m.obs ? ' — ' + m.obs : ''}` : pendente ? 'Pendente' : (d.feriado || 'Sem marcação')
                        return (
                          <td key={d.data} title={tit}
                            className={'pc' + (!ok ? ' fora' : '') + (d.fim_semana || d.feriado ? ' off' : '') + (d.data === hoje ? ' hoje' : '') + (pendente ? ' pend' : '') + (m ? ' ' + (COR_SIT[m.situacao] || 'pres') : '') + (m && trabalha(m.situacao) && (d.fim_semana || d.feriado) ? ' ext' : '')}
                            onMouseDown={(e) => { if (pincel) { e.preventDefault(); pintando.current = true; pintar(f, d) } }}
                            onMouseOver={() => { if (pincel && pintando.current) pintar(f, d) }}
                            onClick={() => { if (!pincel) abrirEditor(f, d) }}>
                            {m && trabalha(m.situacao) ? (locs.length
                              ? <span className="pc-loc" style={{ background: dmap[locs[0]]?.cor }}>{m.situacao === 'M' ? '½ ' : ''}{curto(dmap[locs[0]])}{locs.length > 1 && <sup>+{locs.length - 1}</sup>}</span>
                              : <span className="pc-ok">{CURTO_SIT[m.situacao]}</span>)
                              : m ? <span className="pc-sit">{CURTO_SIT[m.situacao]}</span>
                                : prevLoc ? <span className="pc-loc" style={{ background: 'transparent', color: dmap[prevLoc[0]]?.cor || '#555', border: `1.5px dashed ${dmap[prevLoc[0]]?.cor || '#999'}` }}>{curto(dmap[prevLoc[0]])}</span> : null}
                            {m?.horas_extra > 0 && <span className="pc-he">+{m.horas_extra}</span>}{m?.atraso_min > rg.tolerancia_atraso && <i className="pc-at" />}
                            {m?.obs && <i className="pc-obs" />}
                          </td>)
                      })}
                      <td className="pres-tot">{r.dias}</td><td className="pres-tot">{r.h}</td><td className="pres-tot">{r.hx || ''}</td><td className={'pres-tot' + (r.F ? ' neg' : '')}>{r.F || ''}</td><td className={'pres-tot' + (r.at ? ' neg' : '')}>{fmtMin(r.at)}</td>
                    </tr>)
                })}
              </tbody>
            </table>
          </div>)}
        <div className="row pres-leg">
          <span className="muted">Locais no mês:</span>
          {Object.entries(usoLocais).sort((a, b) => b[1] - a[1]).map(([l, n]) => <span key={l} className="leg-loc"><span className="lp-cod" style={{ background: dmap[l]?.cor }}>{curto(dmap[l])}</span>{dmap[l]?.rotulo || l} · {Math.round(n * 10) / 10} d</span>)}
          {Object.keys(usoLocais).length === 0 && <span className="muted">nenhum ainda</span>}
          <span className="spacer" /><span className="muted">½ meio período ({rg.meio} h) · +N horas extras · ponto vermelho = atraso que desconta · borda dourada = fim de semana/feriado (+50%) · amarelo = dia útil pendente · clique no dia do cabeçalho para abrir a visão do dia</span>
        </div>
      </>}

      {pickLocal && <Modal title="Pincel: Presente em…" onClose={() => setPickLocal(false)}
        footer={<><span className="muted" style={{ marginRight: 'auto' }}>Sem local marcado = local sugerido de cada pessoa.</span><button className="btn" onClick={() => setPickLocal(false)}>Cancelar</button>
          <button className="btn pri" onClick={() => { setPincel({ situacao: 'P', locais: pincel?.situacao === 'P' ? pincel.locais : [] }); setPickLocal(false) }}>Usar pincel</button></>}>
        <LocalPicker destinos={destinos} value={pincel?.situacao === 'P' ? pincel.locais : []} onChange={(l) => setPincel({ situacao: 'P', locais: l })} />
      </Modal>}

      {escala && <EscalaModal g={g} destinos={destinos} onClose={() => { setEscala(false); load() }} setToast={setToast} />}
      {aloc && <AlocarModal g={g} destinos={destinos} onClose={() => setAloc(false)} feito={(msg) => { setAloc(false); setToast(msg); load() }} />}

      {ed && <Modal title={`${ed.f.nome} · ${ed.d.dia}/${String(ym[1]).padStart(2, '0')} (${SEM[ed.d.semana]})${ed.d.feriado ? ' · ' + ed.d.feriado : ''}${ed.d.fim_semana || ed.d.feriado ? ' · +50%' : ''}`} onClose={() => setEd(null)}
        footer={<><button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => salvarEditor(true)}>Limpar dia</button><button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={() => salvarEditor(false)}>Salvar</button></>}>
        <div className="sit-bar">{ORDEM_SIT.map((k) => <button key={k} className={'btn' + (ed.situacao === k ? ' on' : '')} onClick={() => setEd({ ...ed, situacao: k })}>{k !== 'P' && <span className={'chip-sit ' + COR_SIT[k]}>{CURTO_SIT[k]}</span>}{g.situacoes[k]}{k === 'M' ? ` (${rg.meio} h)` : ''}</button>)}</div>
        {trabalha(ed.situacao) && <>
          <label className="row" style={{ gap: 8 }}>Horas extras no dia <input type="number" min="0" step="0.5" value={ed.horas_extra} onChange={(e) => setEd({ ...ed, horas_extra: e.target.value })} style={{ width: 90 }} /> <span className="muted">(além de {ed.situacao === 'M' ? rg.meio : rg.jornada} h)</span></label>
          <label className="row" style={{ gap: 8 }}>Atraso / saída antecipada <input className="min" placeholder="0:00" value={ed.atraso} onChange={(e) => setEd({ ...ed, atraso: e.target.value })} style={{ width: 90 }} /> <span className="muted">minutos (30) ou horas (1:15). Até {rg.tolerancia_atraso} min no dia não desconta</span></label>
          <div className="muted">Onde trabalhou (centro de custo). Pode marcar mais de um.</div>
          <LocalPicker destinos={destinos} value={ed.locais} onChange={(l) => setEd({ ...ed, locais: l })} /></>}
        <input placeholder="Observação (opcional)" value={ed.obs} onChange={(e) => setEd({ ...ed, obs: e.target.value })} />
      </Modal>}
      {toast}
    </div>
  )
}
