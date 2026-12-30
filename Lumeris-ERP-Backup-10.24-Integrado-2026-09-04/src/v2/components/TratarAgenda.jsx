// Agenda (30/12/2026): janela para tratar o que foi agendado (concluir, reagendar, abrir o cliente) e o aviso que abre sozinho
// ao entrar e perto da hora. O aviso existia no sistema antigo (Sino) e não tinha vindo para o GK2.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, dateBR } from '../lib'
import { Field, Modal } from './ui'

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const em = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d) }
const minutos = (h) => { const [a, b] = String(h).split(':').map(Number); return a * 60 + b }
const chaveDe = (o) => `${o.tipo}:${o.ref}:${o.data}:${o.hora_ini || ''}`
const cliente = (o) => (o.tipo === 'crm' ? String(o.descricao || '').replace(/^CRM · /, '') : '')
// a tela só tem botão para quem a tem no menu
const temMenu = (view) => !!document.querySelector(`.nav-item[data-view="${view}"]:not(.hidden)`)
const quando = (o) => `${dateBR(o.data)}${o.hora_ini ? `, ${o.hora_ini}${o.hora_fim ? ` às ${o.hora_fim}` : ''}` : ''}`

/** `editar` só existe dentro da Agenda (abre o cadastro do compromisso ou da rotina). */
export function TratarAgenda({ o, onClose, onSalvo, go, editar, nomeTela }) {
  const crm = o.tipo === 'crm', podeReagendar = !o.feito && !o.bloqueio && (crm || (o.tipo === 'cal' && (!o.rec || o.rec === 'unica')))
  const [obs, setObs] = useState(''), [novo, setNovo] = useState(null), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false), [concluida, setConcluida] = useState(false)
  async function fazer(fn) { setErro(''); setOcupado(true); try { await fn() } catch (e) { setErro(e.message); setOcupado(false) } }
  const mudou = (m) => { window.dispatchEvent(new Event('agenda-mudou')); window.dispatchEvent(new Event('agenda-concluida')); onSalvo(m) }
  const marcar = (feito) => api('agenda/feito', { method: 'POST', body: { tipo: o.tipo, ref: o.ref, data: o.data, feito, obs: crm ? undefined : obs.trim() || undefined } })
  const concluir = () => fazer(async () => {
    if (!concluida) { await marcar(true); setConcluida(true) }
    if (crm && obs.trim()) {
      try { await api(`crm/oportunidades/${o.op_id}/atividades`, { method: 'POST', body: { tipo: 'Nota', data: em(0), descricao: obs.trim(), tarefa: false } }) } catch (e) { throw new Error(`A tarefa foi concluída, mas a anotação não foi guardada: ${e.message}`) }
    }
    mudou('Concluído.')
  })
  const reagendar = () => fazer(async () => {
    if (!novo.data) throw new Error('Escolha a nova data.')
    await api('agenda/reagendar', { method: 'PUT', body: { tipo: o.tipo, ref: o.ref, data: novo.data, hora: novo.hora } })
    mudou(`Reagendado para ${dateBR(novo.data)}${novo.hora ? ` às ${novo.hora}` : ''}.`)
  })
  const fechar = () => { if (concluida) mudou('Concluído.'); else onClose() }
  return <Modal title={o.titulo} onClose={fechar} footer={<>
    {editar && <button className="btn" style={{ marginRight: 'auto' }} onClick={() => { onClose(); editar(o) }}>Editar cadastro</button>}
    {crm && temMenu('v2-crm') && <button className="btn" onClick={() => { fechar(); go(`crm/op/${o.op_id}/conversas`) }}>Abrir o cliente</button>}
    {!crm && o.tela && <button className="btn" onClick={() => { fechar(); go(o.tela) }}>Abrir {nomeTela || 'a tela'}</button>}
    {o.bloqueio ? <button className="btn pri" onClick={onClose}>Fechar</button>
      : o.feito ? <button className="btn" disabled={ocupado} onClick={() => fazer(async () => { await marcar(false); mudou('Reaberto.') })}>Reabrir</button>
        : novo ? <><button className="btn" onClick={() => setNovo(null)}>Voltar</button><button className="btn pri" disabled={ocupado} onClick={reagendar}>Salvar nova data</button></>
          : <>{podeReagendar && !concluida && <button className="btn" onClick={() => setNovo({ data: o.data < em(0) ? em(0) : em(1), hora: o.hora_ini || '' })}>Reagendar</button>}
            <button className="btn pri" disabled={ocupado} onClick={concluir}>{concluida ? 'Guardar a anotação' : 'Concluir'}</button></>}</>}>
    {erro && <div className="err" role="alert">{erro}</div>}
    <dl className="tratar-ag">
      <div><dt>Quando</dt><dd className={o.atrasada ? 'atrasada' : ''}>{o.bloqueio && !o.hora_ini ? `${dateBR(o.data)}, o dia todo` : quando(o)}{o.atrasada ? ' (atrasado)' : ''}</dd></div>
      {crm && <div><dt>Cliente</dt><dd>{cliente(o)}</dd></div>}
      {o.responsavel && <div><dt>Responsável</dt><dd>{o.responsavel}</dd></div>}
      {!crm && o.categoria && <div><dt>Categoria</dt><dd>{o.categoria}</dd></div>}
    </dl>
    {!crm && o.descricao && <p className="tratar-ag-desc">{o.descricao}</p>}
    {o.feito && <p className="muted">Feito{o.por ? ` por ${o.por}` : ''}{o.feito_em ? ` em ${dateBR(o.feito_em.slice(0, 10))} às ${o.feito_em.slice(11, 16)}` : ''}{o.obs ? `: ${o.obs}` : '.'}</p>}
    {novo ? <><div className="fields"><Field label="Nova data"><input type="date" autoFocus min={em(0)} value={novo.data} onChange={(e) => setNovo({ ...novo, data: e.target.value })} /></Field>
      <Field label="Hora (opcional)"><input type="time" step="900" value={novo.hora} onChange={(e) => setNovo({ ...novo, hora: e.target.value })} /></Field></div>
      <div className="wpp-dias">{[['Amanhã', 1], ['Em 3 dias', 3], ['Em 1 semana', 7]].map(([t, n]) => <button key={n} type="button" className="btn sm" aria-pressed={novo.data === em(n)} onClick={() => setNovo({ ...novo, data: em(n) })}>{t}</button>)}</div></>
      : !o.feito && !o.bloqueio && <Field label="O que foi feito (opcional)"><textarea rows={3} maxLength={1500} value={obs} onChange={(e) => setObs(e.target.value)} placeholder={crm ? 'Fica no histórico do cliente' : 'Fica junto do compromisso'} /></Field>}
  </Modal>
}

/** Abre sozinho: uma vez por dia ao entrar (hoje e atrasados) e 15 minutos antes de cada compromisso com hora. */
export function AvisosAgenda({ usuario, go }) {
  const chave = `agendaAvisos:${usuario?.usuario || 'local'}`
  const [lista, setLista] = useState(null), [tratar, setTratar] = useState(null), [recado, setRecado] = useState('')
  const caixa = useRef(null), dados = useRef(null), tecla = useRef(0), aberto = useRef(false)
  aberto.current = !!(lista || tratar)
  const vistos = () => { try { const x = JSON.parse(localStorage.getItem(chave) || '{}'); return x.dia === em(0) ? x : { dia: em(0), ids: [] } } catch { return { dia: em(0), ids: [] } } }
  const guardar = (x) => { try { localStorage.setItem(chave, JSON.stringify(x)) } catch { /* ok */ } }
  const mostrar = useCallback(() => {
    const d = dados.current
    // não abre por cima de outra janela nem no meio da digitação: tenta de novo na próxima volta
    if (!d || document.hidden || d.hoje !== em(0) || Date.now() - tecla.current < 8000) return
    if ([...document.querySelectorAll('.overlay, .emi, dialog[open]')].some((x) => x.getClientRects().length)) return
    const v = vistos(), agora = new Date().getHours() * 60 + new Date().getMinutes()
    const falta = (o) => (o.hora_ini ? minutos(o.hora_ini) - agora : null)
    const naHora = d.tarefas.filter((o) => o.hora_ini && falta(o) <= 15 && falta(o) >= -60 && !v.ids.includes(chaveDe(o)))
    if (!v.entrada && d.total > 0) {
      guardar({ ...v, entrada: 1, ids: [...v.ids, ...naHora.map(chaveDe)] })
      setLista({ entrada: true })
    } else if (naHora.length) {
      guardar({ ...v, ids: [...v.ids, ...naHora.map(chaveDe)] })
      if (naHora.length === 1) setTratar(naHora[0]); else setLista({ chaves: naHora.map(chaveDe) })
    }
  }, [chave]) // eslint-disable-line
  const ler = useCallback(() => {
    if (document.hidden) return Promise.resolve()
    return api('agenda/avisos').then((r) => { dados.current = r; if (aberto.current) setLista((l) => l && { ...l }) }).catch(() => { /* sem login ou sem rede: tenta de novo depois */ })
  }, [])
  useEffect(() => {
    const inicio = setTimeout(() => ler().then(mostrar), 1500)   // depois do aviso de visita técnica, para não abrir os dois juntos
    const t1 = setInterval(ler, 5 * 60000), t2 = setInterval(mostrar, 20000)
    const volta = () => { if (!document.hidden) ler().then(mostrar) }, digitou = () => { tecla.current = Date.now() }
    window.addEventListener('agenda-mudou', ler); document.addEventListener('visibilitychange', volta); document.addEventListener('keydown', digitou, true)
    return () => { clearTimeout(inicio); clearInterval(t1); clearInterval(t2); window.removeEventListener('agenda-mudou', ler); document.removeEventListener('visibilitychange', volta); document.removeEventListener('keydown', digitou, true) }
  }, [ler, mostrar])
  // fechou a agenda: se um aviso de visita técnica estava esperando a vez, ele abre agora
  const abriu = useRef(false), naTela = !!tratar || (!!lista && (dados.current?.total || 0) > 0)
  useEffect(() => { if (naTela) abriu.current = true; else if (abriu.current) { abriu.current = false; window.dispatchEvent(new Event('visitas-mudou')) } }, [naTela])
  useEffect(() => { if (!recado) return undefined; const t = setTimeout(() => setRecado(''), 5000); return () => clearTimeout(t) }, [recado])
  const d = dados.current, todos = d ? [...d.atrasadas, ...d.tarefas] : []
  const itens = lista ? (lista.chaves ? todos.filter((o) => lista.chaves.includes(chaveDe(o))) : todos) : []
  const linha = (o) => <div key={chaveDe(o)} className="vis-aviso"><div><b>{o.titulo}</b>{cliente(o) && <p>{cliente(o)}</p>}<small className={o.atrasada ? 'ag-atraso' : 'muted'}>{o.atrasada ? `Atrasado desde ${dateBR(o.data)}` : o.hora_ini ? `Hoje, ${o.hora_ini}` : 'Hoje'}</small></div>
    <button className="btn pri" onClick={() => setTratar(o)}>Tratar</button></div>
  const atras = itens.filter((o) => o.atrasada), hoje = itens.filter((o) => !o.atrasada)
  return <div className="v2-app vis-avisos" ref={caixa}>
    {recado && <div className="toast" role="status">{recado}</div>}
    {tratar ? <TratarAgenda key={chaveDe(tratar)} o={tratar} go={(p) => { setTratar(null); setLista(null); go(p) }} onClose={() => setTratar(null)} onSalvo={async (m) => { setRecado(m); await ler(); setTratar(null) }} />
      : itens.length > 0 && <Modal title={lista.entrada ? 'Sua agenda de hoje' : 'Compromissos agora'} onClose={() => setLista(null)}
        footer={<><button className="btn" onClick={() => setLista(null)}>Ver depois</button>{temMenu('v2-agenda') && <button className="btn" onClick={() => { setLista(null); go('agenda') }}>Abrir a agenda</button>}</>}>
        {hoje.length > 0 && <><h4 className="ag-aviso-h">Hoje ({hoje.length})</h4>{hoje.map(linha)}</>}
        {atras.length > 0 && <><h4 className="ag-aviso-h">Atrasados ({atras.length})</h4>{atras.map(linha)}</>}
      </Modal>}
  </div>
}
