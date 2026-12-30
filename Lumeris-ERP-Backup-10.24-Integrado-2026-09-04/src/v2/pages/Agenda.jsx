// Rotina do financeiro: Hoje (lista do dia), Calendário (compromissos em datas) e Cronograma semanal (atividades com horário).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, dateBR, MESES_LONGOS, useApp } from '../lib'
import { Badge, Field, Modal, Tabs, useToast } from '../components/ui'
import { TratarAgenda } from '../components/TratarAgenda'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'

const SEM = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'], SEM3 = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const dia = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d) }
const mais = (s, n) => { const d = dia(s); d.setDate(d.getDate() + n); return iso(d) }
const diaSem = (s) => (dia(s).getDay() + 6) % 7            // 0 = segunda
const segunda = (s) => mais(s, -diaSem(s))
const min = (h) => { const [a, b] = h.split(':').map(Number); return a * 60 + b }
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
const CORES = { 'Bancos': '#2F5D7C', 'Contas a pagar': '#B5551D', 'Contas a receber': '#26774A', 'Faturamento': '#7A3E9D', 'Folha e RH': '#8C2D5A', 'Contabilidade': '#3D4E9C',
  'Impostos': '#9C3D3D', 'Projetos': '#1F7A7A', 'Estoque': '#4E6E1E', 'Gestão': '#9A7000', 'Outros': '#6b6b63' }
const cor = (c) => CORES[c] || CORES.Outros
const textoRec = (i) => i.rec === 'unica' ? `Uma vez, em ${dateBR(i.data)}` : i.rec === 'anual' ? `Todo ano, em ${dateBR(i.data).slice(0, 5)}`
  : i.rec === 'semanal' ? `Toda semana, ${(SEM[i.dia] || '').toLowerCase()}${i.ajuste === 'manter' ? '' : i.ajuste === 'adiar' ? ' (feriado: dia útil seguinte)' : ' (feriado: dia útil anterior)'}`
  : i.modo === 'ultimo_util' ? 'Todo mês, no último dia útil' : i.modo === 'dia_util' ? `Todo mês, no ${i.dia}º dia útil`
    : `Todo mês, no dia ${i.dia}${i.ajuste === 'manter' ? '' : i.ajuste === 'adiar' ? ' (fim de semana: dia útil seguinte)' : ' (fim de semana: dia útil anterior)'}`

// ------------------------------------------------------------------ cadastro de compromisso (agenda)
// dono da agenda: acesso total escolhe qualquer login; o gestor de área, alguém da equipe; os demais, só a própria agenda
function DonoCampo({ f, setF, d }) {
  const op = d.dono_opcoes || []
  if (op.length < 2) return null
  return <Field label="Na agenda de"><select value={f.dono_id ?? d.eu ?? ''} onChange={(e) => setF({ ...f, dono_id: e.target.value ? Number(e.target.value) : null })}>
    {op.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.id === d.eu ? ' (eu)' : ''}</option>)}</select></Field>
}

function ItemModal({ it, d, onClose, salvo }) {
  const [f, setF] = useState({ rec: 'mensal', modo: 'dia', dia: 1, ajuste: 'antecipar', categoria: 'Outros', tela: '', ativo: 1, ...(it.bloqueio ? {} : { dono_id: typeof d.ver === 'number' ? d.ver : d.eu }), ...it }), [erro, setErro] = useState('')
  const u = (k) => (e) => setF({ ...f, [k]: e.target.value })
  // ao trocar para "Toda semana", o dia passa a ser o dia da semana (sexta por padrão); ao sair, volta ao dia do mês
  const uRec = (e) => { const rec = e.target.value; setF({ ...f, rec, dia: rec === 'semanal' ? (f.rec === 'semanal' ? f.dia : 4) : f.rec === 'semanal' ? 1 : f.dia }) }
  const trava = !!f.bloqueio
  async function salvar() {
    try { await api(f.id ? `agenda/itens/${f.id}` : 'agenda/itens', { method: f.id ? 'PUT' : 'POST', body: f }); salvo(trava ? 'Agenda travada para todos no período.' : f.id ? 'Compromisso alterado.' : 'Compromisso criado.') } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(trava ? 'Tirar a trava da agenda?' : 'Excluir este compromisso e o histórico do que já foi marcado como feito?\n\nPara só parar de aparecer daqui em diante, prefira preencher o “Vale até”.')) return
    try { await api(`agenda/itens/${f.id}`, { method: 'DELETE' }); salvo(trava ? 'Trava removida.' : 'Compromisso excluído.') } catch (e) { setErro(e.message) }
  }
  return <Modal wide title={trava ? (f.id ? 'Trava da agenda de todos' : 'Travar a agenda de todos') : f.id ? 'Editar compromisso' : 'Novo compromisso'} onClose={onClose}
    footer={<>{f.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>{trava ? 'Tirar a trava' : 'Excluir'}</button>}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>{trava ? 'Travar a agenda' : 'Salvar'}</button></>}>
    {erro && <div className="err">{erro}</div>}
    {d.pode_travar && !f.id && <label className="row note" style={{ gap: 8, marginBottom: 10 }}><input type="checkbox" checked={trava} onChange={(e) => setF({ ...f, bloqueio: e.target.checked ? 1 : 0, rec: 'unica' })} />
      <span><b>Travar a agenda de todos neste período</b> (ex.: reunião geral). Ninguém consegue marcar compromisso nem tarefa do CRM no horário travado.</span></label>}
    {trava ? <><div className="fields">
      <Field label="Motivo *"><input value={f.titulo || ''} onChange={u('titulo')} placeholder="Ex.: Reunião geral da empresa" autoFocus /></Field>
      <Field label="De *"><input type="date" value={f.data || ''} onChange={u('data')} /></Field>
      <Field label="Até (vazio = o mesmo dia)"><input type="date" value={f.ate_data || ''} onChange={u('ate_data')} /></Field>
      <Field label="Das (vazio = o dia todo)"><input type="time" step="900" value={f.hora_ini || ''} onChange={u('hora_ini')} /></Field>
      <Field label="Às"><input type="time" step="900" value={f.hora_fim || ''} onChange={u('hora_fim')} /></Field>
    </div><Field label="Detalhes (pauta, local)"><textarea rows={3} value={f.descricao || ''} onChange={u('descricao')} /></Field></> : <>
    <div className="fields">
      <Field label="O que precisa ser feito *"><input value={f.titulo || ''} onChange={u('titulo')} placeholder="Ex.: Pedir os documentos do mês à contabilidade" autoFocus /></Field>
      <DonoCampo f={f} setF={setF} d={d} />
      <Field label="Categoria"><select value={f.categoria || 'Outros'} onChange={u('categoria')}>{d.categorias.map((c) => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Repete"><select value={f.rec} onChange={uRec}><option value="unica">Uma vez</option><option value="semanal">Toda semana</option><option value="mensal">Todo mês</option><option value="anual">Todo ano</option></select></Field>
      {f.rec === 'unica' && <><Field label="Hora (opcional)"><input type="time" step="900" value={f.hora_ini || ''} onChange={u('hora_ini')} /></Field><Field label="Até (opcional)"><input type="time" step="900" value={f.hora_fim || ''} onChange={u('hora_fim')} /></Field></>}
      {f.rec === 'semanal' ? <>
        <Field label="Dia da semana"><select value={f.dia ?? 4} onChange={u('dia')}>{SEM.map((n, k) => <option key={n} value={k}>{n}</option>)}</select></Field>
        <Field label="Se cair em feriado"><select value={f.ajuste} onChange={u('ajuste')}><option value="antecipar">Antecipa para o dia útil anterior</option><option value="adiar">Adia para o dia útil seguinte</option><option value="manter">Mantém no dia</option></select></Field>
      </> : f.rec !== 'mensal' ? <Field label={f.rec === 'anual' ? 'Data (dia e mês que repetem)' : 'Data'}><input type="date" value={f.data || ''} onChange={u('data')} /></Field> : <>
        <Field label="Quando no mês"><select value={f.modo} onChange={u('modo')}><option value="dia">Num dia fixo</option><option value="dia_util">No N-ésimo dia útil</option><option value="ultimo_util">No último dia útil</option></select></Field>
        {f.modo !== 'ultimo_util' && <Field label={f.modo === 'dia' ? 'Dia do mês (1 a 31)' : 'Qual dia útil (1º, 2º, 5º…)'}><input type="number" min="1" max={f.modo === 'dia' ? 31 : 23} value={f.dia ?? ''} onChange={u('dia')} /></Field>}
        {f.modo === 'dia' && <Field label="Se cair em fim de semana ou feriado"><select value={f.ajuste} onChange={u('ajuste')}><option value="antecipar">Antecipa para o dia útil anterior</option><option value="adiar">Adia para o dia útil seguinte</option><option value="manter">Mantém no dia</option></select></Field>}
      </>}
      <Field label="Tela do sistema para abrir"><select value={f.tela || ''} onChange={u('tela')}>{Object.entries(d.telas).map(([k, v]) => <option key={k} value={k}>{v || '(nenhuma)'}</option>)}</select></Field>
      {f.rec !== 'unica' && <><Field label="Vale a partir de"><input type="date" value={f.inicio || ''} onChange={u('inicio')} /></Field>
        <Field label="Vale até (vazio = sem fim)"><input type="date" value={f.fim || ''} onChange={u('fim')} /></Field></>}
    </div>
    <Field label="Como fazer (passo a passo)"><textarea rows={4} value={f.descricao || ''} onChange={u('descricao')} placeholder="Ex.: enviar e-mail para a contabilidade pedindo as guias; conferir os valores; lançar em…" /></Field>
    {f.id && <label className="row" style={{ gap: 6, marginTop: 8 }}><input type="checkbox" checked={f.ativo !== 0} onChange={(e) => setF({ ...f, ativo: e.target.checked ? 1 : 0 })} /> Ativo (desmarque para pausar sem apagar)</label>}
    </>}
  </Modal>
}

// ------------------------------------------------------------------ cadastro / edição de rotina (cronograma)
function RotinaModal({ r, d, semana, onClose, salvo }) {
  const novo = !r.id
  const [f, setF] = useState({ categoria: 'Outros', tela: '', hora_ini: '08:00', hora_fim: '09:00', dias: r.dia_semana !== undefined ? [r.dia_semana] : [0, 1, 2, 3, 4], ativo: 1, dono_id: typeof d.ver === 'number' ? d.ver : d.eu, ...r }), [erro, setErro] = useState('')
  const [escopo, setEscopo] = useState('semana')        // ao editar: 'semana' = desta semana em diante · 'sempre' = em todas as semanas
  const u = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const tog = (k) => setF({ ...f, dias: f.dias.includes(k) ? f.dias.filter((x) => x !== k) : [...f.dias, k] })
  async function salvar() {
    try {
      if (novo) await api('agenda/rotinas', { method: 'POST', body: f })
      else await api(`agenda/rotinas/${f.id}`, { method: 'PUT', body: { ...f, a_partir: escopo === 'semana' ? semana : null } })
      salvo(novo ? 'Rotina criada.' : 'Rotina alterada.')
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    const tudo = escopo === 'sempre'
    if (!window.confirm(tudo ? 'Excluir esta rotina de todas as semanas, inclusive o histórico do que já foi feito?' : `Tirar esta rotina do cronograma a partir de ${dateBR(semana)}? As semanas anteriores continuam como estão.`)) return
    try { await api(`agenda/rotinas/${f.id}${tudo ? '' : `?a_partir=${semana}`}`, { method: 'DELETE' }); salvo('Rotina removida.') } catch (e) { setErro(e.message) }
  }
  return <Modal wide title={novo ? 'Nova rotina' : `Editar rotina · ${SEM[r.dia_semana]}`} onClose={onClose}
    footer={<>{!novo && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Remover</button>}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="fields">
      <Field label="Atividade *"><input value={f.titulo || ''} onChange={u('titulo')} placeholder="Ex.: Conciliação bancária" autoFocus /></Field>
      <Field label="Categoria"><select value={f.categoria || 'Outros'} onChange={u('categoria')}>{d.categorias.map((c) => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Início"><input type="time" step="900" value={f.hora_ini} onChange={u('hora_ini')} /></Field>
      <Field label="Fim"><input type="time" step="900" value={f.hora_fim} onChange={u('hora_fim')} /></Field>
      {!novo && <Field label="Dia da semana"><select value={f.dia_semana} onChange={(e) => setF({ ...f, dia_semana: Number(e.target.value) })}>{SEM.map((n, k) => <option key={n} value={k}>{n}</option>)}</select></Field>}
      <DonoCampo f={f} setF={setF} d={d} />
      <Field label="Tela do sistema para abrir"><select value={f.tela || ''} onChange={u('tela')}>{Object.entries(d.telas).map(([k, v]) => <option key={k} value={k}>{v || '(nenhuma)'}</option>)}</select></Field>
      {novo && <><Field label="Vale a partir de (vazio = sempre)"><input type="date" value={f.de || ''} onChange={u('de')} /></Field><Field label="Vale até (vazio = sem fim)"><input type="date" value={f.ate || ''} onChange={u('ate')} /></Field></>}
    </div>
    {novo && <Field label="Dias da semana"><div className="row" style={{ gap: 4 }}>{SEM3.map((n, k) => <button key={n} type="button" className={'btn sm' + (f.dias.includes(k) ? ' on' : '')} onClick={() => tog(k)}>{n}</button>)}
      <button type="button" className="link" onClick={() => setF({ ...f, dias: [0, 1, 2, 3, 4] })}>seg a sex</button></div></Field>}
    <Field label="Como fazer (passo a passo)"><textarea rows={3} value={f.descricao || ''} onChange={u('descricao')} placeholder="O que conferir, onde lançar, o que não esquecer…" /></Field>
    {!novo && <div className="note info" style={{ marginTop: 10 }}>
      <b>A mudança vale:</b>
      <label className="row" style={{ gap: 6, marginTop: 4 }}><input type="radio" checked={escopo === 'semana'} onChange={() => setEscopo('semana')} /> Da semana de {dateBR(semana)} em diante (as semanas anteriores ficam como estavam)</label>
      <label className="row" style={{ gap: 6 }}><input type="radio" checked={escopo === 'sempre'} onChange={() => setEscopo('sempre')} /> Em todas as semanas, inclusive as passadas</label>
      {(f.de || f.ate) && <div className="muted" style={{ marginTop: 4 }}>Vigência atual: {f.de ? `de ${dateBR(f.de)}` : 'desde sempre'}{f.ate ? ` até ${dateBR(f.ate)}` : ', sem fim'}.</div>}
    </div>}
  </Modal>
}

// uma tarefa na lista (Hoje): caixa de feito, horário, título, como fazer e atalho para a tela
function Tarefa({ o, marcar, go, d, editar, tratar }) {
  const [aberto, setAberto] = useState(false)
  const crm = o.tipo === 'crm'
  return (
    <div className={'ag-tarefa' + (o.feito ? ' feito' : '') + (o.atrasada ? ' atrasada' : '') + (o.travada ? ' travada' : '')}>
      <input type="checkbox" checked={o.feito} onChange={(e) => marcar(o, e.target.checked)} aria-label={`Feito: ${o.titulo}`} />
      <div className="ag-hora">{o.hora_ini ? <>{o.hora_ini}<small>{o.hora_fim}</small></> : <small>{dateBR(o.data).slice(0, 5)}</small>}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="row" style={{ gap: 6 }}><button type="button" className="ag-tit" onClick={() => tratar(o)}>{o.titulo}</button><span className="ag-cat" style={{ background: cor(o.categoria) }}>{o.categoria}</span>
          {o.atrasada && <Badge tone="bad">atrasado desde {dateBR(o.data).slice(0, 5)}</Badge>}{o.travada && <Badge tone="warn">no horário da agenda travada</Badge>}
          {o.responsavel && d.ver === 'todos' && <span className="muted">· {o.responsavel}</span>}</div>
        {o.feito ? <div className="muted">Feito{o.por ? ` por ${o.por}` : ''}{o.feito_em ? ` em ${dateBR(o.feito_em.slice(0, 10))} às ${o.feito_em.slice(11, 16)}` : ''}</div>
          : o.descricao && <div className={'muted ag-desc' + (aberto ? ' aberto' : '')} onClick={() => setAberto(!aberto)} title="Clique para ver tudo">{o.descricao}</div>}
      </div>
      <button className="btn sm" onClick={() => tratar(o)}>Tratar</button>
      {!crm && <>{o.tela && d.telas[o.tela] && <button className="btn sm" onClick={() => go(o.tela)} title={`Abrir ${d.telas[o.tela]}`}>Abrir tela</button>}
          <button className="btn sm" onClick={() => editar(o)} aria-label="Editar">✎</button></>}
    </div>
  )
}

// compromissos sem dono, vindos do sistema antigo: marcar e passar para a agenda de alguém de uma vez
function PassarModal({ d, onClose, salvo }) {
  const l = d.sem_dono_lista, k = (o) => o.tipo + o.id
  const [marcados, setMarcados] = useState(() => new Set(l.filter((o) => !o.outro).map(k))), [para, setPara] = useState(String(d.eu || '')), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  const troca = (o) => setMarcados((m) => { const n = new Set(m); if (!n.delete(k(o))) n.add(k(o)); return n })
  async function passar() {
    setErro(''); setOcupado(true)
    const ids = (tipo) => l.filter((o) => o.tipo === tipo && marcados.has(k(o))).map((o) => o.id)
    try { const r = await api('agenda/passar', { method: 'PUT', body: { dono_id: Number(para), itens: ids('cal'), rotinas: ids('rot') } }); salvo(`${r.total} ${r.total === 1 ? 'compromisso passou' : 'compromissos passaram'} para a agenda de ${r.nome}.`) } catch (e) { setErro(e.message); setOcupado(false) }
  }
  return <Modal wide title="Passar para a agenda de alguém" onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={ocupado || !marcados.size || !para} onClick={passar}>Passar {marcados.size}</button></>}>
    {erro && <div className="err" role="alert">{erro}</div>}
    <Field label="Passar os marcados para"><select value={para} onChange={(e) => setPara(e.target.value)}>{d.pessoas.map((p) => <option key={p.id} value={String(p.id)}>{p.nome}{p.id === d.eu ? ' (eu)' : ''}</option>)}</select></Field>
    <p className="muted">Desmarque o que não for dessa pessoa. <button type="button" className="link" onClick={() => setMarcados(new Set(marcados.size === l.length ? [] : l.map(k)))}>{marcados.size === l.length ? 'Desmarcar todos' : 'Marcar todos'}</button></p>
    {[[false, 'Da agenda do Financeiro'], [true, 'De projetos, instalação, CRM e comercial']].map(([outro, nome]) => l.some((o) => o.outro === outro) && <div className="ag-passar" key={nome}><h3>{nome}</h3>{outro && <p className="muted">Vêm desmarcados e continuam sem dono, a não ser que você marque.</p>}{l.filter((o) => o.outro === outro).map((o) => <label key={k(o)}><input type="checkbox" checked={marcados.has(k(o))} onChange={() => troca(o)} /><span><b>{o.titulo}</b>
      <small className="muted">{o.tipo === 'rot' ? `Toda ${(SEM[o.dia_semana] || '').toLowerCase()}, ${o.hora_ini}` : textoRec(o)}{o.responsavel ? ` · estava com o nome "${o.responsavel}"` : ''}</small></span></label>)}</div>)}
  </Modal>
}

// trava da agenda (reunião geral): faixa no topo do dia
function FaixaTrava({ t, d, editar }) {
  return <div className="ag-trava-faixa"><b>Agenda travada</b><span>{t.hora_ini ? `${t.hora_ini} às ${t.hora_fim}` : 'o dia todo'} · {t.titulo}</span>
    {t.descricao && <span className="muted">{t.descricao}</span>}<span className="spacer" />{d.pode_travar && <button className="btn sm" onClick={() => editar(t)}>Editar</button>}</div>
}

export default function Agenda() {
  const { go, refreshKey } = useApp()
  const [aba, setAba] = useState(() => { try { return localStorage.getItem('aba_agenda') || 'hoje' } catch { return 'hoje' } })
  // de quem é a agenda na tela
  // 30/12/2026: abre sempre na própria; a escolha vale enquanto a tela está aberta
  const [ver, setVer] = useState('')
  const hoje = iso(new Date())
  const [ref, setRef] = useState(hoje)                 // dia de referência do calendário (mês) e do cronograma (semana)
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [edItem, setEdItem] = useState(null), [edRot, setEdRot] = useState(null), [mover, setMover] = useState(null), [aTratar, setATratar] = useState(null), [passando, setPassando] = useState(false)
  const [toast, setToast] = useToast()
  const [buscaAg, setBuscaAg] = useState('')
  const arrasto = useRef(null)
  const ir = (a) => { setAba(a); try { localStorage.setItem('aba_agenda', a) } catch { /* ok */ } }

  const sem0 = segunda(ref), mes1 = iso(new Date(dia(ref).getFullYear(), dia(ref).getMonth(), 1)), mesN = iso(new Date(dia(ref).getFullYear(), dia(ref).getMonth() + 1, 0))
  const [de, ate] = aba === 'hoje' ? [hoje, mais(hoje, 7)] : aba === 'semana' ? [sem0, mais(sem0, 6)] : [segunda(mes1), mais(segunda(mesN), 6)]
  const load = useCallback(() => api(`agenda?de=${de}&ate=${ate}${ver ? `&ver=${encodeURIComponent(ver)}` : ''}`).then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message)), [de, ate, ver])
  useEffect(() => { load() }, [load, refreshKey])
  useEffect(() => { window.addEventListener('agenda-concluida', load); return () => window.removeEventListener('agenda-concluida', load) }, [load])
  const salvo = (m) => { setEdItem(null); setEdRot(null); setMover(null); setPassando(false); setToast(m); load(); window.dispatchEvent(new Event('agenda-mudou')) }

  async function marcar(o, feito) {
    setD((x) => ({ ...x, ocorrencias: x.ocorrencias.map((y) => (y.tipo === o.tipo && y.ref === o.ref && y.data === o.data ? { ...y, feito, atrasada: false } : y)),
      atrasadas: x.atrasadas.filter((y) => !(feito && y.tipo === o.tipo && y.ref === o.ref && y.data === o.data)) }))
    try { await api('agenda/feito', { method: 'POST', body: { tipo: o.tipo, ref: o.ref, data: o.data, feito } }); load(); window.dispatchEvent(new Event('agenda-mudou')) } catch (e) { setErro(e.message); load() }
  }
  const editar = (o) => {
    if (o.tipo === 'cal') { const it = d.itens.find((i) => i.id === o.ref); if (it && (!it.bloqueio || d.pode_travar)) setEdItem(it); return }
    setEdRot(d.rotinas.find((r) => r.id === o.ref))
  }
  // quem não pode mexer no cadastro não vê o botão Editar
  const temCadastro = (o) => (o.tipo === 'cal' ? d.itens.some((i) => i.id === o.ref && (!i.bloqueio || d.pode_travar)) : o.tipo === 'rot' && d.rotinas.some((r) => r.id === o.ref))
  async function modelo(qual) {
    try { const r = await api('agenda/modelo', { method: 'POST', body: { qual } }); setToast(`Modelo carregado: ${r.agenda} compromissos e ${r.rotinas} horários de rotina. Ajuste os dias e horários à sua realidade.`); load() } catch (e) { setErro(e.message) }
  }
  async function confirmarMover(sempre) {
    const { r, dia_semana, hora_ini, hora_fim } = mover
    try { await api(`agenda/rotinas/${r.id}`, { method: 'PUT', body: { dia_semana, hora_ini, hora_fim, a_partir: sempre ? null : sem0 } }); salvo(`“${r.titulo}” movida para ${SEM[dia_semana].toLowerCase()}, ${hora_ini} às ${hora_fim}.`) } catch (e) { setErro(e.message); setMover(null) }
  }

  const acharAg = (l) => filtraBusca(l, buscaAg, (o) => [o.titulo, o.descricao, o.responsavel, o.cliente_codigo], (o) => casaCodigoCliente(buscaAg, o))
  const porDia = useMemo(() => { const m = {}; (d ? acharAg(d.ocorrencias) : []).forEach((o) => (m[o.data] = m[o.data] || []).push(o)); return m }, [d, buscaAg]) // eslint-disable-line
  if (erro && !d) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const vazio = d.itens.filter((i) => !i.bloqueio).length === 0 && d.rotinas.length === 0

  // ---------------------------------------------------------------- HOJE
  const doDia = porDia[hoje] || [], rot = doDia.filter((o) => o.tipo === 'rot'), cal = doDia.filter((o) => o.tipo === 'cal' && !o.bloqueio)
  const crmHoje = doDia.filter((o) => o.tipo === 'crm'), travasHoje = doDia.filter((o) => o.bloqueio)
  const total = rot.length + cal.length + crmHoje.length + d.atrasadas.filter((o) => o.data !== hoje).length, feitas = doDia.filter((o) => o.feito && !o.bloqueio).length
  const agoraMin = new Date().getHours() * 60 + new Date().getMinutes()
  const proximos = d.ocorrencias.filter((o) => (o.tipo === 'cal' || o.tipo === 'crm') && o.data > hoje)
  const nomeVer = d.ver === 'sem' ? 'sem dono' : d.ver === 'todos' ? 'de todos' : d.ver === d.eu ? '' : `de ${d.pessoas.find((p) => p.id === d.ver)?.nome || ''}`
  const telaHoje = (
    <div className="grid" style={{ gap: 14 }}>
      <div className="card ag-topo">
        <div><div className="muted">{SEM[diaSem(hoje)]}, {dia(hoje).getDate()} de {MESES_LONGOS[dia(hoje).getMonth()].toLowerCase()} de {dia(hoje).getFullYear()}{d.feriados[hoje] ? ` · feriado: ${d.feriados[hoje]}` : ''}</div>
          <h2 style={{ margin: '2px 0 0' }}>{total === 0 ? 'Nada programado para hoje' : feitas >= total ? 'Tudo feito por hoje' : `${feitas} de ${total} tarefas feitas`}{nomeVer && <span className="muted" style={{ fontWeight: 500 }}> · agenda {nomeVer}</span>}</h2>
          {total > 0 && <div className="ag-prog"><i style={{ width: `${Math.min(100, (feitas / total) * 100)}%` }} /></div>}</div>
      </div>
      {travasHoje.map((t) => <FaixaTrava key={t.ref} t={t} d={d} editar={editar} />)}
      {acharAg(d.atrasadas.filter((o) => o.data !== hoje)).length > 0 && <div className="card"><h2>Atrasados</h2><div className="sub">Compromissos e tarefas do CRM que passaram da data e não foram concluídos.</div>
        {acharAg(d.atrasadas.filter((o) => o.data !== hoje)).map((o) => <Tarefa key={o.tipo + o.ref + o.data} o={o} marcar={marcar} go={go} d={d} editar={editar} tratar={setATratar} />)}</div>}
      {crmHoje.length > 0 && <div className="card"><h2>Tarefas do CRM</h2><div className="sub">Próximas ações das oportunidades. Concluir aqui conclui no CRM.</div>{crmHoje.map((o) => <Tarefa key={'crm' + o.ref} o={o} marcar={marcar} go={go} d={d} editar={editar} tratar={setATratar} />)}</div>}
      {cal.length > 0 && <div className="card"><h2>Compromissos de hoje</h2><div className="sub">Vêm da agenda (calendário).</div>{cal.map((o) => <Tarefa key={o.ref} o={o} marcar={marcar} go={go} d={d} editar={editar} tratar={setATratar} />)}</div>}
      <div className="card"><h2>Rotina de hoje</h2><div className="sub">Vem do cronograma semanal, na ordem dos horários.</div>
        {rot.map((o) => <div key={o.ref} className={!o.feito && min(o.hora_ini) <= agoraMin && agoraMin < min(o.hora_fim) ? 'ag-agora' : ''}><Tarefa o={o} marcar={marcar} go={go} d={d} editar={editar} tratar={setATratar} /></div>)}
        {rot.length === 0 && <div className="muted">{d.feriados[hoje] ? 'Feriado: sem rotina hoje.' : 'Nenhuma rotina cadastrada para este dia da semana.'}</div>}</div>
      {proximos.length > 0 && <div className="card"><h2>Próximos 7 dias</h2><div className="sub">Compromissos da agenda que estão chegando.</div>
        <table className="t"><tbody>{proximos.map((o) => <tr key={o.ref + o.data} className="click" onClick={() => setATratar(o)}><td style={{ width: 120 }}>{SEM3[diaSem(o.data)]} {dateBR(o.data).slice(0, 5)}</td><td>{o.titulo}</td>
          <td><span className="ag-cat" style={{ background: cor(o.categoria) }}>{o.categoria}</span></td><td>{o.feito ? <Badge tone="ok">feito</Badge> : ''}</td></tr>)}</tbody></table></div>}
    </div>)

  // ---------------------------------------------------------------- CALENDÁRIO
  const diasGrade = []; for (let x = segunda(mes1); x <= ate; x = mais(x, 1)) diasGrade.push(x)
  const moverMes = (n) => setRef(iso(new Date(dia(ref).getFullYear(), dia(ref).getMonth() + n, 1)))
  const telaCal = <>
    <div className="row noprint" style={{ marginBottom: 10 }}>
      <button className="btn sm" onClick={() => moverMes(-1)} aria-label="Mês anterior">‹</button><b className="pres-mes">{MESES_LONGOS[dia(ref).getMonth()]} {dia(ref).getFullYear()}</b><button className="btn sm" onClick={() => moverMes(1)} aria-label="Próximo mês">›</button>
      {ref.slice(0, 7) !== hoje.slice(0, 7) && <button className="btn sm" onClick={() => setRef(hoje)}>Hoje</button>}
      <span className="spacer" /><button className="btn" onClick={() => window.print()}>Imprimir</button>
      {d.pode_travar && <button className="btn" onClick={() => setEdItem({ bloqueio: 1, rec: 'unica' })}>Travar a agenda de todos</button>}<button className="btn gold" onClick={() => setEdItem({})}>+ Novo compromisso</button></div>
    <div className="ag-cal">
      {SEM3.map((n) => <div key={n} className="ag-cal-h">{n}</div>)}
      {diasGrade.map((x) => { const fora = x.slice(0, 7) !== ref.slice(0, 7), fds = diaSem(x) >= 5, lista = (porDia[x] || []).filter((o) => o.tipo !== 'rot')
        return <div key={x} className={'ag-dia' + (fora ? ' fora' : '') + (fds || d.feriados[x] ? ' off' : '') + (x === hoje ? ' hoje' : '')} onDoubleClick={() => setEdItem({ rec: 'unica', data: x })}>
          <div className="ag-dia-n"><b>{dia(x).getDate()}</b>{d.feriados[x] && <small>{d.feriados[x]}</small>}<button className="link noprint" title="Novo compromisso nesta data" onClick={() => setEdItem({ rec: 'unica', data: x })}>+</button></div>
          {lista.map((o) => o.bloqueio
            ? <div key={'t' + o.ref} className="ag-chip trava" title={o.titulo + (o.descricao ? '\n\n' + o.descricao : '')}><span onClick={() => setATratar(o)}><b>Travada</b> {o.hora_ini ? `${o.hora_ini}–${o.hora_fim}` : 'dia todo'} · {o.titulo}</span></div>
            : <div key={o.tipo + o.ref} className={'ag-chip' + (o.feito ? ' feito' : '') + (o.atrasada ? ' atrasada' : '')} style={{ borderLeftColor: cor(o.categoria) }} title={o.titulo + (o.descricao ? '\n\n' + o.descricao : '')}>
              <input type="checkbox" checked={o.feito} onChange={(e) => marcar(o, e.target.checked)} aria-label={`Feito: ${o.titulo}`} /><span role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setATratar(o)} onClick={() => setATratar(o)}>{o.hora_ini ? `${o.hora_ini} ` : ''}{o.titulo}{d.ver === 'todos' && o.responsavel ? <small className="muted"> {String(o.responsavel).split(' ')[0]}</small> : ''}</span></div>)}
        </div> })}
    </div>
    <div className="card noprint" style={{ marginTop: 14 }}><h2>Compromissos cadastrados</h2><div className="sub">Clique para editar. Dê dois cliques num dia do calendário para criar um compromisso naquela data.</div>
      <div className="tablewrap"><table className="t"><thead><tr><th>Compromisso</th><th>Quando</th><th>Categoria</th><th>Agenda de</th><th>Situação</th></tr></thead><tbody>
        {acharAg(d.itens).map((i) => <tr key={i.id} className={'click' + (i.ativo ? '' : ' vazio')} onClick={() => (!i.bloqueio || d.pode_travar) && setEdItem(i)}><td><b>{i.bloqueio ? 'Agenda travada: ' : ''}{i.titulo}</b>{i.descricao && <div className="muted ag-desc">{i.descricao}</div>}</td>
          <td>{i.bloqueio ? `${dateBR(i.data)}${i.ate_data && i.ate_data !== i.data ? ` a ${dateBR(i.ate_data)}` : ''}${i.hora_ini ? `, ${i.hora_ini} às ${i.hora_fim}` : ', o dia todo'}` : textoRec(i)}{i.fim ? <div className="muted">até {dateBR(i.fim)}</div> : null}</td>
          <td><span className="ag-cat" style={{ background: cor(i.categoria) }}>{i.categoria}</span></td><td>{i.responsavel}</td><td>{i.ativo ? <Badge tone="ok">ativo</Badge> : <Badge>pausado</Badge>}</td></tr>)}
        {d.itens.length === 0 && <tr><td colSpan={5} className="muted" style={{ padding: 14 }}>Nenhum compromisso cadastrado ainda.</td></tr>}
      </tbody></table></div></div>
  </>

  // ---------------------------------------------------------------- CRONOGRAMA SEMANAL
  const vig = d.rotinas.filter((r) => r.ativo && (!r.de || r.de <= mais(sem0, 6)) && (!r.ate || r.ate >= sem0))
  // compromisso único (calendário/CRM) também entra no cronograma da semana
  const unicosSem = d.ocorrencias.filter((o) => (o.tipo === 'cal' || o.tipo === 'crm') && !o.bloqueio && o.data >= sem0 && o.data <= mais(sem0, 6))
  const nDias = Math.max(vig.some((r) => r.dia_semana === 6) ? 7 : vig.some((r) => r.dia_semana === 5) ? 6 : 5,
    unicosSem.length ? Math.max(...unicosSem.map((o) => diaSem(o.data))) + 1 : 5)
  const horasUnicos = unicosSem.filter((o) => o.hora_ini)
  const h0 = Math.min(7, ...vig.map((r) => Math.floor(min(r.hora_ini) / 60)), ...horasUnicos.map((o) => Math.floor(min(o.hora_ini) / 60)))
  const h1 = Math.max(18, ...vig.map((r) => Math.ceil(min(r.hora_fim) / 60)), ...horasUnicos.map((o) => Math.ceil(min(o.hora_fim || o.hora_ini) / 60) || 0)), PX = 52
  const horas = []; for (let h = h0; h < h1; h++) horas.push(h)
  function blocos(k) {             // rotinas do dia k, com a coluna de cada uma quando os horários se sobrepõem
    const data = mais(sem0, k), l = vig.filter((r) => r.dia_semana === k && (!r.de || r.de <= data) && (!r.ate || r.ate >= data)).sort((a, b) => min(a.hora_ini) - min(b.hora_ini))
    const fins = []
    l.forEach((r) => { let c = fins.findIndex((f) => f <= min(r.hora_ini)); if (c < 0) c = fins.length; fins[c] = min(r.hora_fim); r._c = c })
    l.forEach((r) => { r._n = Math.max(...l.filter((o) => min(o.hora_ini) < min(r.hora_fim) && min(r.hora_ini) < min(o.hora_fim)).map((o) => o._c)) + 1 })
    return l
  }
  function soltar(e, k) {
    e.preventDefault(); const a = arrasto.current; arrasto.current = null; if (!a) return
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top - a.dy, dur = min(a.r.hora_fim) - min(a.r.hora_ini)
    let ini = Math.round((h0 * 60 + (y / PX) * 60) / 15) * 15; ini = Math.max(h0 * 60, Math.min(ini, 24 * 60 - dur - 1))
    if (k === a.r.dia_semana && ini === min(a.r.hora_ini)) return
    setMover({ r: a.r, dia_semana: k, hora_ini: hhmm(ini), hora_fim: hhmm(ini + dur) })
  }
  const telaSem = <>
    <div className="row noprint" style={{ marginBottom: 10 }}>
      <button className="btn sm" onClick={() => setRef(mais(sem0, -7))} aria-label="Semana anterior">‹</button><b className="pres-mes">Semana de {dateBR(sem0).slice(0, 5)} a {dateBR(mais(sem0, nDias - 1)).slice(0, 5)}</b><button className="btn sm" onClick={() => setRef(mais(sem0, 7))} aria-label="Próxima semana">›</button>
      {sem0 !== segunda(hoje) && <button className="btn sm" onClick={() => setRef(hoje)}>Esta semana</button>}
      <span className="muted">Arraste uma atividade para mudar o dia ou o horário. Clique para tratar</span>
      <span className="spacer" /><button className="btn" onClick={() => window.print()}>Imprimir</button><button className="btn gold" onClick={() => setEdRot({})}>+ Nova rotina</button></div>
    <div className="ag-sem" style={{ gridTemplateColumns: `52px repeat(${nDias}, minmax(0, 1fr))` }}>
      <div />
      {SEM.slice(0, nDias).map((n, k) => { const x = mais(sem0, k); return <div key={n} className={'ag-sem-h' + (x === hoje ? ' hoje' : '')}>{n}<small>{dateBR(x).slice(0, 5)}{d.feriados[x] ? ` · ${d.feriados[x]}` : ''}</small></div> })}
      <div className="ag-horas" style={{ height: horas.length * PX }}>{horas.map((h) => <div key={h} style={{ height: PX }}>{String(h).padStart(2, '0')}:00</div>)}</div>
      {SEM.slice(0, nDias).map((n, k) => { const x = mais(sem0, k), fer = d.feriados[x]
        return <div key={n} className={'ag-col' + (fer ? ' off' : '') + (x === hoje ? ' hoje' : '')} style={{ height: horas.length * PX, backgroundSize: `100% ${PX}px` }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => soltar(e, k)} onDoubleClick={(e) => { if (e.target === e.currentTarget) { const m0 = Math.floor((h0 * 60 + ((e.clientY - e.currentTarget.getBoundingClientRect().top) / PX) * 60) / 30) * 30; setEdRot({ dia_semana: undefined, dias: [k], hora_ini: hhmm(m0), hora_fim: hhmm(m0 + 60) }) } }}>
          {fer && <div className="ag-fer">Feriado: sem rotina</div>}
          {(porDia[x] || []).filter((t) => t.bloqueio).map((t) => { const a = t.hora_ini ? min(t.hora_ini) : h0 * 60, b = t.hora_fim ? min(t.hora_fim) : h1 * 60
            return <div key={'t' + t.ref} className="ag-trava-bloco" style={{ top: ((a - h0 * 60) / 60) * PX, height: Math.max(20, ((b - a) / 60) * PX) }} title={`Agenda travada: ${t.titulo}`}><b>Agenda travada</b><small>{t.titulo}</small></div> })}
          {(porDia[x] || []).filter((o) => (o.tipo === 'cal' || o.tipo === 'crm') && !o.bloqueio).map((o) => { const a = o.hora_ini ? min(o.hora_ini) : 8 * 60, b = o.hora_fim ? min(o.hora_fim) : a + 60
            return <div key={'u' + o.tipo + o.ref} className={'ag-bloco' + (o.feito ? ' feito' : '')} onClick={() => setATratar(o)}
              style={{ top: ((a - h0 * 60) / 60) * PX, height: Math.max(22, ((b - a) / 60) * PX - 3), left: 2, right: 2, background: cor(o.categoria), outline: '2px dashed rgba(255,255,255,.75)', outlineOffset: -4, cursor: 'pointer', zIndex: 1 }}
              title={`${o.titulo} · compromisso único${o.hora_ini ? ` · ${o.hora_ini}${o.hora_fim ? ' às ' + o.hora_fim : ''}` : ''}${o.responsavel ? ' · ' + o.responsavel : ''}`}>
              <input type="checkbox" checked={o.feito} onClick={(e) => e.stopPropagation()} onChange={(e) => marcar(o, e.target.checked)} aria-label={`Feito: ${o.titulo}`} />
              <span><b>{o.titulo}</b><small>{o.hora_ini || 'sem horário'}{o.responsavel ? ` · ${o.responsavel}` : ''}</small></span></div> })}
          {!fer && blocos(k).map((r) => { const o = (porDia[x] || []).find((y) => y.tipo === 'rot' && y.ref === r.id), top = ((min(r.hora_ini) - h0 * 60) / 60) * PX, alt = Math.max(22, ((min(r.hora_fim) - min(r.hora_ini)) / 60) * PX - 3)
            return <div key={r.id} className={'ag-bloco' + (o?.feito ? ' feito' : '') + (o?.travada ? ' travada' : '')} draggable onDragStart={(e) => { arrasto.current = { r, dy: e.clientY - e.currentTarget.getBoundingClientRect().top }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(r.id)) }}
              style={{ top, height: alt, left: `calc(${(r._c / r._n) * 100}% + 2px)`, width: `calc(${100 / r._n}% - 4px)`, background: cor(r.categoria) }} onClick={() => (o ? setATratar(o) : setEdRot(r))} title={`${r.titulo} · ${r.hora_ini} às ${r.hora_fim}${r.descricao ? '\n\n' + r.descricao : ''}`}>
              {o && <input type="checkbox" checked={o.feito} onClick={(e) => e.stopPropagation()} onChange={(e) => marcar(o, e.target.checked)} aria-label={`Feito: ${r.titulo}`} />}
              <span><b>{r.titulo}</b>{alt > 34 && <small>{r.hora_ini} – {r.hora_fim}</small>}</span></div> })}
        </div> })}
    </div>
    <div className="row" style={{ marginTop: 10, gap: 10 }}>{[...new Set(vig.map((r) => r.categoria))].map((c) => <span key={c} className="row" style={{ gap: 5 }}><i className="ag-cor" style={{ background: cor(c) }} />{c}</span>)}
      <span className="spacer" /><span className="muted noprint">Dois cliques num espaço vazio criam uma rotina naquele horário. A caixa em cada atividade marca como feita naquele dia.</span></div>
  </>

  const minha = d.ver === d.eu || (!d.eu && d.ver === 'todos')
  return (
    <div className="agenda">
      {d.pessoas.length > 1 && <div className="card row noprint ag-quem">
        <label htmlFor="ag-ver"><b>Ver a agenda de</b></label>
        <select id="ag-ver" value={ver} onChange={(e) => setVer(e.target.value)}><option value="">Minha agenda</option>
          {d.pessoas.filter((p) => p.id !== d.eu).map((p) => <option key={p.id} value={String(p.id)}>{p.nome}</option>)}
          <option value="todos">{d.gestor ? 'Toda a minha equipe' : 'Todos juntos'}</option>{(d.sem_dono > 0 || ver === 'sem') && <option value="sem">Sem dono ({d.sem_dono})</option>}</select>
        {ver && <button type="button" className="btn sm" onClick={() => setVer('')}>Voltar para a minha</button>}
        {!ver && d.chefe && d.sem_dono > 0 && <span className="muted">{d.sem_dono} {d.sem_dono === 1 ? 'compromisso está' : 'compromissos estão'} sem dono e não {d.sem_dono === 1 ? 'aparece' : 'aparecem'} na agenda de ninguém. <button type="button" className="link" onClick={() => setVer('sem')}>ver</button></span>}
        {ver === 'sem' && d.sem_dono_lista.length > 0 && <button type="button" className="btn sm pri" onClick={() => setPassando(true)}>Passar para a minha agenda</button>}</div>}
      {vazio && minha && d.chefe && <div className="note info row noprint" style={{ marginBottom: 12 }}><span>A agenda e o cronograma estão vazios. Você pode começar do zero ou carregar um <b>modelo sugerido</b> com as rotinas do financeiro (conciliação, contas a pagar e a receber, estoque, NFs, fechamento semanal…) e ajustar os dias e horários depois.</span><span className="spacer" /><button className="btn gold" onClick={() => modelo('tudo')}>Carregar modelo sugerido</button></div>}
      {vazio && !d.chefe && <div className="note info noprint" style={{ marginBottom: 12 }}>Esta é a sua agenda. Crie seus compromissos em Agenda (calendário) e suas rotinas no Cronograma semanal; as tarefas do CRM entram aqui sozinhas.</div>}
      {erro && <div className="err" style={{ marginBottom: 10 }}>{erro}</div>}
      <div className="row noprint" style={{ marginBottom: 10 }}>
        <input type="search" placeholder="Buscar na agenda: cliente, ID L001, compromisso ou responsável…" value={buscaAg}
          onChange={(e) => setBuscaAg(e.target.value)} style={{ flex: '1 1 320px' }} aria-label="Buscar na agenda" />
        {buscaAg.trim() && <span className="muted">{acharAg(d.ocorrencias).length} compromisso(s)/tarefa(s) no período</span>}
      </div>
      <Tabs value={aba} onChange={ir} tabs={[['hoje', `Hoje${total - feitas > 0 ? ` (${total - feitas})` : ''}`], ['cal', 'Agenda (calendário)'], ['semana', 'Cronograma semanal']]} />
      {aba === 'hoje' && telaHoje}{aba === 'cal' && telaCal}{aba === 'semana' && telaSem}
      {aTratar && <TratarAgenda o={aTratar} go={go} nomeTela={d.telas[aTratar.tela]} onClose={() => setATratar(null)} onSalvo={(m) => { setATratar(null); setToast(m); load() }} editar={temCadastro(aTratar) ? editar : null} />}
      {passando && <PassarModal d={d} onClose={() => setPassando(false)} salvo={(m) => { salvo(m); setVer('') }} />}
      {edItem && <ItemModal it={edItem} d={d} onClose={() => setEdItem(null)} salvo={salvo} />}
      {edRot && <RotinaModal r={edRot} d={d} semana={sem0} onClose={() => setEdRot(null)} salvo={salvo} />}
      {mover && <Modal title="Mover a atividade" onClose={() => setMover(null)}
        footer={<><button className="btn" onClick={() => setMover(null)}>Cancelar</button><button className="btn" onClick={() => confirmarMover(true)}>Em todas as semanas</button><button className="btn pri" onClick={() => confirmarMover(false)}>Desta semana em diante</button></>}>
        <p><b>{mover.r.titulo}</b></p>
        <p>De {SEM[mover.r.dia_semana].toLowerCase()}, {mover.r.hora_ini} às {mover.r.hora_fim}<br />para <b>{SEM[mover.dia_semana].toLowerCase()}, {mover.hora_ini} às {mover.hora_fim}</b>.</p>
        <p className="muted">“Desta semana em diante” vale a partir de {dateBR(sem0)} e mantém as semanas anteriores como estavam.</p>
      </Modal>}
      {toast}
    </div>
  )
}
