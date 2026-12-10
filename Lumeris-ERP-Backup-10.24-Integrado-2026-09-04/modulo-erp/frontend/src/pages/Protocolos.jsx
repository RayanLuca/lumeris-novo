// Central de Protocolos e Concessionárias (8/12/2026), no padrão do ERP oficial. Tudo em página inteira (nada de janela
// cortada): #protocolos = tabela com indicadores, alertas e filtros; #protocolos/novo e #protocolos/12 = formulário;
// #protocolos/status = a mesma central em quadro por status (arrastar muda o status); Tabela e Quadro são abas da mesma
// tela, com os mesmos filtros. Cada protocolo tem o checklist de documentos. Servidor: backend/lumeris/protocolos.py.
import { useEffect, useMemo, useState } from 'react'
import { api, dateBR } from '../lib'
import { Badge, Field, Modal, useToast } from '../components/ui'
import Quadro from '../components/Quadro'

const ir = (h) => { window.location.hash = h }
const hojeIso = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}` }
const TOM_COND = { aberto: '', atrasado: 'bad', cancelado: 'bad', fechado: 'ok' }
const PRAZOS = [['', 'Todos'], ['atraso', 'Em atraso'], ['hoje', 'Vence hoje'], ['semana', 'Vence esta semana'], ['dentro', 'Dentro do prazo']]
const PERIODOS = [['', 'Todos'], ['hoje', 'Hoje'], ['ontem', 'Ontem'], ['7dias', 'Últimos 7 dias'], ['30dias', 'Últimos 30 dias'], ['mes_atual', 'Mês atual'], ['mes_anterior', 'Mês anterior'], ['trimestre', 'Trimestre atual'], ['ano', 'Ano atual']]
const FILTRO_VAZIO = { busca: '', concessionaria: '', tipo: '', condicao: '', status: '', responsavel: '', cidade: '', projeto: '', prazo: '', prioridade: '', de: '', ate: '', periodo: '', parado: false, docs: false }
const PROT_VAZIO = { checklist: [], numero: '', tipo: '', concessionaria: '', cliente_nome: '', cliente_id: null, cidade: '', uc: '', vinc_tab: '', vinc_ref: '', condicao: 'aberto', status: 'Novo', responsavel: '', prioridade: 'media', abertura: '', prazo: '', data_prevista: '', obs: '' }
const TOM_DOC = { pendente: 'warn', enviado: '', aprovado: 'ok', rejeitado: 'bad' }
const modeloDo = (op, tipo) => { const t = semAcento(tipo); const k = Object.keys(op.modelos_checklist || {}).find((m) => t.includes(m)); return k ? op.modelos_checklist[k] : [] }
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function faixaPeriodo(p) {
  const n = new Date(), d = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
  const menos = (k) => { const x = new Date(n); x.setDate(x.getDate() - k); return d(x) }
  const y = n.getFullYear(), m = n.getMonth()
  return { hoje: [d(n), d(n)], ontem: [menos(1), menos(1)], '7dias': [menos(6), d(n)], '30dias': [menos(29), d(n)],
    mes_atual: [d(new Date(y, m, 1)), d(new Date(y, m + 1, 0))], mes_anterior: [d(new Date(y, m - 1, 1)), d(new Date(y, m, 0))],
    trimestre: [d(new Date(y, Math.floor(m / 3) * 3, 1)), d(new Date(y, Math.floor(m / 3) * 3 + 3, 0))], ano: [`${y}-01-01`, `${y}-12-31`] }[p] || null
}

function filtrar(rows, f) {
  const q = semAcento(f.busca.trim()), per = faixaPeriodo(f.periodo)
  return rows.filter((r) => {
    if (q && !semAcento([r.cliente, r.numero, r.numero_interno, r.uc, r.projeto, r.cidade].join(' ')).includes(q)) return false
    for (const k of ['concessionaria', 'tipo', 'status', 'responsavel', 'prioridade']) if (f[k] && r[k] !== f[k]) return false
    if (f.condicao && r.condicao_atual !== f.condicao) return false
    if (f.cidade && !semAcento(r.cidade).includes(semAcento(f.cidade))) return false
    if (f.projeto === 'com' && !r.vinc_ref) return false
    if (f.projeto === 'sem' && r.vinc_ref) return false
    const dp = r.dias_prazo, aberto = ['aberto', 'atrasado'].includes(r.condicao_atual)
    if (f.prazo === 'atraso' && !(aberto && dp !== null && dp < 0)) return false
    if (f.prazo === 'hoje' && !(aberto && dp === 0)) return false
    if (f.prazo === 'semana' && !(aberto && dp !== null && dp >= 0 && dp <= 7)) return false
    if (f.prazo === 'dentro' && !(aberto && (dp === null || dp >= 0))) return false
    if (f.de && (r.abertura || '') < f.de) return false
    if (f.ate && (r.abertura || '') > f.ate) return false
    if (per && !((r.ultima_mov || '') >= per[0] && (r.ultima_mov || '') <= per[1])) return false
    if (f.parado && !r.parado) return false
    if (f.docs && !(r.docs_pendentes > 0)) return false
    return true
  })
}

function Cadastros({ op, onClose, onMudou }) {
  const [nome, setNome] = useState({ concessionaria: '', tipo: '' }), [erro, setErro] = useState('')
  async function add(lista) { try { onMudou(await api('obras/protocolos-listas', { method: 'POST', body: { lista, nome: nome[lista] } })); setNome((n) => ({ ...n, [lista]: '' })) } catch (e) { setErro(e.message) } }
  async function tirar(x) { if (!window.confirm(`Tirar “${x.nome}” da lista? Os protocolos que já usam continuam como estão.`)) return; try { onMudou(await api(`obras/protocolos-listas/${x.id}`, { method: 'DELETE' })) } catch (e) { setErro(e.message) } }
  return <Modal title="Concessionárias e tipos de atividade" onClose={onClose} wide footer={<button className="btn" onClick={onClose}>Fechar</button>}>
    {erro && <div className="err">{erro}</div>}
    <div className="prot-cadastros">
      {[['concessionaria', 'Concessionárias', 'Nome da concessionária'], ['tipo', 'Tipos de atividade', 'Nome do tipo de atividade']].map(([k, t, ph]) => <div key={k}>
        <h3>{t}</h3>
        <div className="toolbar"><input value={nome[k]} maxLength={80} placeholder={ph} onChange={(e) => setNome((n) => ({ ...n, [k]: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && nome[k].trim() && add(k)} />
          <button className="btn" disabled={!nome[k].trim()} onClick={() => add(k)}>Adicionar</button></div>
        <ul className="prot-lista">{op.listas[k].map((x) => <li key={x.id}><span>{x.nome}</span><button className="link" onClick={() => tirar(x)}>remover</button></li>)}</ul>
      </div>)}
    </div>
  </Modal>
}

function Checklist({ op, itens, tipo, onChange }) {
  const [novo, setNovo] = useState('')
  const modelo = modeloDo(op, tipo).filter((n) => !itens.some((i) => i.nome === n))
  const mudar = (i, sit) => onChange(itens.map((x, j) => (j === i ? { ...x, situacao: sit } : x)))
  const add = (nomes) => onChange([...itens, ...nomes.map((nome) => ({ nome, situacao: 'pendente' }))])
  const pend = itens.filter((x) => ['pendente', 'rejeitado'].includes(x.situacao)).length
  return <div className="full prot-check">
    <div className="prot-check-head"><h3>Checklist de documentos</h3><small className="muted">{itens.length ? `${itens.length - pend} de ${itens.length} resolvidos${pend ? ` · ${pend} pendente(s)` : ''}` : 'Nenhum documento na lista.'}</small>
      {modelo.length > 0 && <button type="button" className="btn sm" onClick={() => add(modelo)}>Incluir documentos padrão do tipo ({modelo.length})</button>}</div>
    {itens.length > 0 && <ul>{itens.map((x, i) => <li key={i} className={'doc-' + x.situacao}>
      <span>{x.nome}</span>
      <select value={x.situacao} onChange={(e) => mudar(i, e.target.value)}>{Object.entries(op.situacoes_doc || {}).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
      <Badge tone={TOM_DOC[x.situacao]}>{(op.situacoes_doc || {})[x.situacao]}</Badge>
      <button type="button" className="link" onClick={() => onChange(itens.filter((_, j) => j !== i))}>remover</button></li>)}</ul>}
    <div className="toolbar"><input value={novo} maxLength={80} placeholder="Outro documento (ex.: Laudo, Foto do padrão)" onChange={(e) => setNovo(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (novo.trim()) { add([novo.trim()]); setNovo('') } } }} />
      <button type="button" className="btn" disabled={!novo.trim()} onClick={() => { add([novo.trim()]); setNovo('') }}>Adicionar documento</button></div>
  </div>
}

function Formulario({ id, op, rows, depois }) {
  const atual = id ? rows.find((r) => r.id === id) : null
  const [ed, setEd] = useState(() => (atual ? { ...PROT_VAZIO, ...atual, checklist: atual.checklist || [], vinc_ref: atual.vinc_ref ? String(atual.vinc_ref) : '' } : { ...PROT_VAZIO, abertura: hojeIso() }))
  const [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false), [hist, setHist] = useState(null)
  useEffect(() => { if (id) api(`obras/protocolos/${id}/historico`).then(setHist).catch(() => setHist([])) }, [id])
  if (id && !atual) return <div className="card"><div className="err">Protocolo não encontrado.</div><button className="btn" onClick={() => ir('protocolos')}>Voltar</button></div>
  const u = (k) => (e) => setEd((x) => ({ ...x, [k]: e.target.value }))
  const chaveProj = (p) => `${p.vinc_tab}:${p.vinc_ref}`
  function projeto(e) {
    const p = op.projetos.find((x) => chaveProj(x) === e.target.value)
    setEd((x) => ({ ...x, vinc_tab: p ? p.vinc_tab : '', vinc_ref: p ? String(p.vinc_ref) : '',
      cliente_nome: x.cliente_nome || (p && p.cliente) || '', cliente_id: x.cliente_id || (p && p.cliente_id) || null, cidade: x.cidade || (p && p.cidade) || '' }))
  }
  function cliente(e) {
    const v = e.target.value, c = op.clientes.find((x) => x.nome === v)
    setEd((x) => ({ ...x, cliente_nome: v, cliente_id: c ? c.id : null }))
  }
  async function salvar(e) {
    e.preventDefault(); setSalvando(true); setErro('')
    try {
      // novo protocolo sem checklist: o servidor põe os documentos padrão do tipo
      const body = { ...ed, checklist: ed.checklist.length || id ? ed.checklist : null, vinc_ref: ed.vinc_ref || null, vinc_tab: ed.vinc_ref ? ed.vinc_tab : null }
      if (id) await api(`obras/protocolos/${id}`, { method: 'PUT', body })
      else await api('obras/protocolos', { method: 'POST', body })
      depois('Protocolo salvo.'); ir('protocolos')
    } catch (e2) { setErro(e2.message) } finally { setSalvando(false) }
  }
  async function excluir() {
    if (!window.confirm('Excluir este protocolo? A exclusão fica registrada na trilha.')) return
    try { await api(`obras/protocolos/${id}`, { method: 'DELETE' }); depois('Protocolo excluído.'); ir('protocolos') } catch (e) { setErro(e.message) }
  }
  const valProj = ed.vinc_ref ? `${ed.vinc_tab || 'instalacao'}:${ed.vinc_ref}` : ''
  return <form className="card prot-form" onSubmit={salvar}>
    <div className="prot-form-head">
      <div><h2>{id ? 'Editar protocolo' : 'Novo protocolo'}</h2><small className="muted">{id ? `${atual.numero_interno} · aberto por ${atual.criado_por || '–'}` : 'Toda comunicação com a concessionária, com ou sem projeto vinculado.'}</small></div>
      <button type="button" className="btn" onClick={() => ir('protocolos')}>← Voltar para a central</button>
    </div>
    {erro && <div className="err">{erro}</div>}
    <div className="prot-grade">
      <Field label="Número interno"><input value={id ? atual.numero_interno : op.proximo} readOnly title="O sistema numera sozinho ao salvar" /></Field>
      <Field label="Número do protocolo na concessionária"><input value={ed.numero || ''} maxLength={15} placeholder="Até 15 caracteres" onChange={u('numero')} /></Field>
      <Field label="Tipo de atividade"><select value={ed.tipo || ''} onChange={u('tipo')} required><option value="">Selecione</option>{op.listas.tipo.map((t) => <option key={t.id}>{t.nome}</option>)}{ed.tipo && !op.listas.tipo.some((t) => t.nome === ed.tipo) && <option>{ed.tipo}</option>}</select></Field>
      <Field label="Concessionária"><select value={ed.concessionaria || ''} onChange={u('concessionaria')}><option value="">Selecione</option>{op.listas.concessionaria.map((t) => <option key={t.id}>{t.nome}</option>)}{ed.concessionaria && !op.listas.concessionaria.some((t) => t.nome === ed.concessionaria) && <option>{ed.concessionaria}</option>}</select></Field>
      <Field label="Cliente"><input list="prot-clientes" value={ed.cliente_nome || ''} onChange={cliente} placeholder="Nome do cliente (cadastro de clientes)" />
        <datalist id="prot-clientes">{op.clientes.map((c) => <option key={c.id} value={c.nome} />)}</datalist></Field>
      <Field label="Cidade"><input value={ed.cidade || ''} maxLength={80} onChange={u('cidade')} /></Field>
      <Field label="UC (Unidade Consumidora)"><input value={ed.uc || ''} maxLength={40} onChange={u('uc')} /></Field>
      <Field label="Projeto vinculado (opcional)"><select value={valProj} onChange={projeto}><option value="">Sem projeto</option>{op.projetos.map((p) => <option key={chaveProj(p)} value={chaveProj(p)}>{p.codigo || `#${p.vinc_ref}`} · {p.cliente}</option>)}</select></Field>
      <Field label="Condição"><select value={ed.condicao || 'aberto'} onChange={u('condicao')}>{Object.entries(op.condicoes).filter(([k]) => k !== 'atrasado').map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
      <Field label="Status"><select value={ed.status} onChange={u('status')}>{op.status.map((s) => <option key={s.nome}>{s.nome}</option>)}</select></Field>
      <Field label="Responsável"><select value={ed.responsavel || ''} onChange={u('responsavel')}><option value="">–</option>{op.responsaveis.map((p) => <option key={p}>{p}</option>)}{ed.responsavel && !op.responsaveis.includes(ed.responsavel) && <option>{ed.responsavel}</option>}</select></Field>
      <Field label="Prioridade"><select value={ed.prioridade || 'media'} onChange={u('prioridade')}>{Object.entries(op.prioridades).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
      <Field label="Data de abertura"><input type="date" value={ed.abertura || ''} onChange={u('abertura')} /></Field>
      <Field label="Prazo informado pela concessionária"><input type="date" value={ed.prazo || ''} onChange={u('prazo')} /></Field>
      <Field label="Data prevista"><input type="date" value={ed.data_prevista || ''} onChange={u('data_prevista')} /></Field>
      <div className="full"><Field label="Observações"><textarea rows={4} maxLength={2000} value={ed.obs || ''} onChange={u('obs')} /></Field></div>
      <Checklist op={op} itens={ed.checklist || []} tipo={ed.tipo} onChange={(l) => setEd((x) => ({ ...x, checklist: l }))} />
    </div>
    <div className="toolbar prot-form-acoes">
      {id && <button type="button" className="btn danger" onClick={excluir}>Excluir</button>}
      <span style={{ marginLeft: 'auto' }} />
      <button type="button" className="btn" onClick={() => ir('protocolos')}>Cancelar</button>
      <button className="btn pri" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar protocolo'}</button>
    </div>
    {id && <div className="prot-hist"><h3>Histórico</h3>
      {!hist ? <div className="muted">Carregando…</div> : hist.length === 0 ? <div className="muted">Sem histórico registrado.</div>
        : <ul>{hist.map((h, i) => <li key={i}><b>{h.acao === 'criar' ? 'Abertura do protocolo' : h.acao === 'alterar' ? 'Alteração' : h.acao}</b>
          <span className="muted"> · {dateBR(String(h.quando || '').slice(0, 10))} {String(h.quando || '').slice(11, 16)} · {h.papel}</span>
          {h.depois && <div className="muted prot-hist-det">{(() => { try { const dd = JSON.parse(h.depois), aa = JSON.parse(h.antes || '{}'); return Object.keys(dd).filter((k) => !['id', 'atualizado_em', 'ultima_mov'].includes(k)).map((k) => `${k}: ${aa[k] ?? '–'} → ${dd[k] ?? '–'}`).join(' · ') } catch { return '' } })()}</div>}</li>)}</ul>}
    </div>}
  </form>
}

export default function Protocolos({ rota = 'protocolos' }) {
  const sub = rota.split('/')[1] || ''
  const [rows, setRows] = useState(null), [op, setOp] = useState(null), [erro, setErro] = useState(''), [cad, setCad] = useState(false)
  const [f, setF] = useState(() => { try { return { ...FILTRO_VAZIO, ...JSON.parse(localStorage.getItem('protFiltros') || '{}') } } catch { return FILTRO_VAZIO } })
  useEffect(() => { try { localStorage.setItem('protFiltros', JSON.stringify(f)) } catch { /* ok */ } }, [f])
  const [toast, setToast] = useToast()
  const load = () => Promise.all([api('obras/protocolos'), api('obras/protocolos-opcoes')]).then(([r, o]) => { setRows(r); setOp(o) }).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [sub]) // eslint-disable-line
  const lista = useMemo(() => filtrar(rows || [], f), [rows, f])
  if (!rows || !op) return <div className="card">{erro || 'Carregando…'}</div>
  const depois = (msg) => { setToast(msg); load() }
  if (sub === 'novo') return <Formulario key="novo" op={op} rows={rows} depois={depois} />
  if (/^\d+$/.test(sub)) return <Formulario key={sub} id={Number(sub)} op={op} rows={rows} depois={depois} />
  const u = (k) => (e) => { const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value; setF((x) => ({ ...x, [k]: v })) }
  const aplicar = (x) => setF({ ...FILTRO_VAZIO, ...x })
  const abertos = rows.filter((r) => ['aberto', 'atrasado'].includes(r.condicao_atual))
  const alertas = [['Vencidos', abertos.filter((r) => r.dias_prazo !== null && r.dias_prazo < 0).length, { prazo: 'atraso' }],
    ['Prazo termina hoje', abertos.filter((r) => r.dias_prazo === 0).length, { prazo: 'hoje' }],
    ['Prazo termina amanhã', abertos.filter((r) => r.dias_prazo === 1).length, { prazo: 'semana' }],
    ['Cliente aguardando resposta', abertos.filter((r) => r.status === 'Aguardando cliente').length, { status: 'Aguardando cliente' }],
    ['Concessionária aguardando documentos', abertos.filter((r) => r.status === 'Aguardando documentos').length, { status: 'Aguardando documentos' }],
    ['Parado há mais de 15 dias', abertos.filter((r) => r.parado).length, { parado: true }],
    ['Com documentos pendentes', abertos.filter((r) => r.docs_pendentes > 0).length, { docs: true }]]
  const porStatus = op.status.map((s) => [s, rows.filter((r) => r.status === s.nome).length]).filter(([, n]) => n > 0)
  const responsaveis = [...new Set(rows.map((r) => r.responsavel).filter(Boolean))].sort()
  const mover = async (r, status) => { try { await api(`obras/protocolos/${r.id}`, { method: 'PUT', body: { status } }); load() } catch (e) { setToast(e.message) } }
  const filtrando = JSON.stringify(f) !== JSON.stringify(FILTRO_VAZIO)
  return <div className="prot-pagina">
    {toast}
    <div className="card">
      <div className="panel-head">
        <div><h2>Central de Protocolos e Concessionárias</h2><small className="muted">Toda comunicação com as concessionárias, com ou sem projeto vinculado. Em tabela ou em quadro por status, com os mesmos filtros.</small></div>
        <div className="toolbar" style={{ marginLeft: 'auto' }}>
          <div className="tabs prot-abas" role="tablist"><button type="button" role="tab" className={sub !== 'status' ? 'on' : ''} onClick={() => ir('protocolos')}>Tabela</button><button type="button" role="tab" className={sub === 'status' ? 'on' : ''} onClick={() => ir('protocolos/status')}>Quadro por status</button></div>
          <button className="btn" onClick={() => setCad(true)}>Concessionárias e tipos</button>
          <button className="btn pri" onClick={() => ir('protocolos/novo')}>Novo protocolo</button>
        </div>
      </div>
      {erro && <div className="err">{erro}</div>}
      <div className="prot-kpi-titulo">Condição</div>
      <div className="prot-kpis">{Object.entries(op.condicoes).map(([k, n]) => <button key={k} type="button" className={'prot-kpi ' + (TOM_COND[k] || '') + (f.condicao === k ? ' on' : '')} onClick={() => setF((x) => ({ ...x, condicao: x.condicao === k ? '' : k }))}>
        <span>{n}</span><b>{rows.filter((r) => r.condicao_atual === k).length}</b></button>)}</div>
      {porStatus.length > 0 && <><div className="prot-kpi-titulo">Status</div>
        <div className="prot-kpis">{porStatus.map(([s, n]) => <button key={s.nome} type="button" className={'prot-kpi ' + s.tom + (f.status === s.nome ? ' on' : '')} onClick={() => setF((x) => ({ ...x, status: x.status === s.nome ? '' : s.nome }))}><span>{s.nome}</span><b>{n}</b></button>)}</div></>}
      <div className="prot-kpi-titulo">Alertas</div>
      <div className="prot-alertas">{alertas.map(([n, c, x]) => <button key={n} type="button" className={'prot-chip ' + (c ? 'bad' : 'ok')} onClick={() => aplicar(x)}><span>{n}</span><b>{c}</b></button>)}</div>
    </div>

    <div className="card">
      <div className="prot-filtros">
        <Field label="Buscar"><input type="search" value={f.busca} onChange={u('busca')} placeholder="Cliente, protocolo, número interno, UC" /></Field>
        <Field label="Concessionária"><select value={f.concessionaria} onChange={u('concessionaria')}><option value="">Todas</option>{op.listas.concessionaria.map((x) => <option key={x.id}>{x.nome}</option>)}</select></Field>
        <Field label="Tipo de atividade"><select value={f.tipo} onChange={u('tipo')}><option value="">Todos</option>{op.listas.tipo.map((x) => <option key={x.id}>{x.nome}</option>)}</select></Field>
        <Field label="Condição"><select value={f.condicao} onChange={u('condicao')}><option value="">Todas</option>{Object.entries(op.condicoes).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Status"><select value={f.status} onChange={u('status')}><option value="">Todos</option>{op.status.map((s) => <option key={s.nome}>{s.nome}</option>)}</select></Field>
        <Field label="Responsável"><select value={f.responsavel} onChange={u('responsavel')}><option value="">Todos</option>{responsaveis.map((p) => <option key={p}>{p}</option>)}</select></Field>
        <Field label="Cidade"><input value={f.cidade} onChange={u('cidade')} placeholder="Cidade" /></Field>
        <Field label="Projeto"><select value={f.projeto} onChange={u('projeto')}><option value="">Todos</option><option value="com">Com projeto</option><option value="sem">Sem projeto</option></select></Field>
        <Field label="Prazo"><select value={f.prazo} onChange={u('prazo')}>{PRAZOS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Prioridade"><select value={f.prioridade} onChange={u('prioridade')}><option value="">Todas</option>{Object.entries(op.prioridades).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Data inicial"><input type="date" value={f.de} onChange={u('de')} /></Field>
        <Field label="Data final"><input type="date" value={f.ate} onChange={u('ate')} /></Field>
        <Field label="Período rápido de movimentação"><select value={f.periodo} onChange={u('periodo')}>{PERIODOS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <div className="prot-filtros-fim"><button className="btn" disabled={!filtrando} onClick={() => setF(FILTRO_VAZIO)}>Limpar filtros</button><span className="muted">{lista.length} de {rows.length}</span></div>
      </div>
    </div>

    {sub === 'status'
      ? <Quadro colunas={op.status.map((s) => [s.nome, s.nome])} rows={lista} onOpen={(r) => ir(`protocolos/${r.id}`)} onMove={mover} vazio="Nenhum protocolo"
        cartao={(r) => <>
          <div className="ktop"><div className="kid">{r.numero_interno} · {r.tipo}</div>{r.atrasado && <Badge tone="bad">em atraso</Badge>}</div>
          <div className="kcli">{r.cliente || 'sem cliente'}</div>
          <div className="kmeta">{r.concessionaria && <span>{r.concessionaria}</span>}{r.numero && <span>nº {r.numero}</span>}{r.prazo && <span>prazo {dateBR(r.prazo)}</span>}{r.docs_pendentes > 0 && <span className="neg">{r.docs_pendentes} doc. pendente(s)</span>}</div>
        </>} />
      : <div className="card"><div className="tablewrap"><table className="t prot-tabela"><thead><tr><th>Condição</th><th>Status</th><th>Prazo</th><th>Concessionária</th><th>Cliente</th><th>Projeto</th><th>Protocolo</th><th>Responsável</th><th>Tipo de atividade</th><th>Documentos</th><th>Última movimentação</th><th>Prioridade</th></tr></thead><tbody>
        {lista.map((r) => <tr key={r.id} className="click" onClick={() => ir(`protocolos/${r.id}`)}>
          <td><Badge tone={TOM_COND[r.condicao_atual]}>{op.condicoes[r.condicao_atual]}</Badge></td>
          <td><Badge tone={r.tom}>{r.status}</Badge></td>
          <td>{r.prazo ? <>{dateBR(r.prazo)}{['aberto', 'atrasado'].includes(r.condicao_atual) && r.dias_prazo !== null && <small className={r.dias_prazo < 0 ? 'neg' : 'muted'}> · {r.dias_prazo < 0 ? `${-r.dias_prazo}d atrasado` : r.dias_prazo === 0 ? 'hoje' : `${r.dias_prazo}d`}</small>}</> : '–'}</td>
          <td>{r.concessionaria || '–'}</td><td>{r.cliente || '–'}</td><td>{r.projeto || '–'}</td>
          <td><b>{r.numero_interno}</b>{r.numero && <small className="muted"> · {r.numero}</small>}</td>
          <td>{r.responsavel || '–'}</td><td>{r.tipo}</td><td>{r.checklist?.length ? (r.docs_pendentes ? <Badge tone="warn">{r.docs_pendentes} pendente(s)</Badge> : <Badge tone="ok">completo</Badge>) : '–'}</td><td>{dateBR(r.ultima_mov)}</td><td>{op.prioridades[r.prioridade] || '–'}</td></tr>)}
        {lista.length === 0 && <tr><td colSpan={12} className="muted">{rows.length ? 'Nenhum protocolo com estes filtros.' : 'Nenhum protocolo ainda. Clique em “Novo protocolo”.'}</td></tr>}
      </tbody></table></div></div>}
    {cad && <Cadastros op={op} onClose={() => setCad(false)} onMudou={(l) => setOp((o) => ({ ...o, listas: l }))} />}
  </div>
}
