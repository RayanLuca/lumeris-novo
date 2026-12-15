// Notificações do login (8/12/2026): o sino no topo mostra os compromissos e as tarefas do CRM de hoje e os atrasados,
// e as travas da agenda (reunião geral) dos próximos dias. Ao entrar no sistema, e quando uma tarefa com hora está a
// 15 minutos de começar, abre um aviso no canto da tela. Atualiza a cada 5 minutos e quando uma tarefa muda no CRM.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, dateBR } from '../lib'

const CINCO_MIN = 5 * 60 * 1000
const saudacao = () => { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite' }
const primeiro = (n) => String(n || '').split(' ')[0]
const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`
const minutos = (h) => { const [a, b] = String(h).split(':').map(Number); return a * 60 + b }

function abrir(o) {
  if (o.tipo === 'crm' && o.op_id) window.location.hash = `crm/op/${o.op_id}/conversas`
  else window.location.hash = 'agenda'
}

function Item({ o, concluir, fechar }) {
  return <div className={'sino-it' + (o.atrasada ? ' atrasada' : '')}>
    <div className="sino-q">{o.hora_ini ? <b>{o.hora_ini}</b> : <b>{dateBR(o.data).slice(0, 5)}</b>}<small>{o.tipo === 'crm' ? 'CRM' : 'Agenda'}</small></div>
    <div className="sino-tx"><div>{o.titulo}</div>{o.descricao && <small>{o.tipo === 'crm' ? o.descricao : o.categoria}</small>}</div>
    <div className="sino-ac"><button className="btn sm" onClick={() => { abrir(o); fechar() }}>Abrir</button><button className="btn sm pri" onClick={() => concluir(o)}>Concluir</button></div>
  </div>
}

function Trava({ t }) {
  const d = new Date(), hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return <div className="sino-trava"><b>Agenda travada</b> {t.data === hoje ? 'hoje' : dateBR(t.data)}{t.hora_ini ? `, ${t.hora_ini} às ${t.hora_fim}` : ', o dia todo'}: {t.titulo}</div>
}

function Lista({ d, concluir, fechar }) {
  if (!d) return <div className="muted" style={{ padding: 14 }}>Carregando…</div>
  const vazio = !d.atrasadas.length && !d.tarefas.length && !d.travas.length
  return <>
    {d.travas.map((t) => <Trava key={t.ref + t.data} t={t} />)}
    {d.atrasadas.length > 0 && <><div className="sino-grp bad">Atrasadas ({d.atrasadas.length})</div>{d.atrasadas.map((o) => <Item key={o.tipo + o.ref + o.data} o={o} concluir={concluir} fechar={fechar} />)}</>}
    {d.tarefas.length > 0 && <><div className="sino-grp">Hoje ({d.tarefas.length})</div>{d.tarefas.map((o) => <Item key={o.tipo + o.ref + o.data} o={o} concluir={concluir} fechar={fechar} />)}</>}
    {vazio && <div className="sino-vazio">Nada pendente para hoje.</div>}
  </>
}

export default function Sino({ usuario }) {
  const [d, setD] = useState(null), [aberto, setAberto] = useState(false), [pop, setPop] = useState(null)
  const caixa = useRef(null)
  const load = useCallback(() => api('agenda/avisos').then(setD).catch(() => {}), [])
  useEffect(() => {
    load()
    const t = setInterval(load, CINCO_MIN)
    const mudou = () => load()
    window.addEventListener('agenda-mudou', mudou)
    window.addEventListener('focus', mudou)
    return () => { clearInterval(t); window.removeEventListener('agenda-mudou', mudou); window.removeEventListener('focus', mudou) }
  }, [load])
  // aviso ao entrar: uma vez por sessão do navegador, se houver algo para hoje, atrasado ou agenda travada
  useEffect(() => {
    if (!d) return
    const chave = `sino_entrada_${usuario.id}_${d.hoje}`
    try { if (sessionStorage.getItem(chave)) return; sessionStorage.setItem(chave, '1') } catch { /* ok */ }
    if (d.total > 0 || d.travas.some((t) => t.data === d.hoje)) setPop({ tipo: 'entrada' })
  }, [d, usuario.id])
  // a 15 minutos de uma tarefa com hora (ou de uma trava com hora), um aviso só para ela
  useEffect(() => {
    if (!d) return
    const checar = () => {
      const agora = new Date(), m = agora.getHours() * 60 + agora.getMinutes()
      const hoje = d.hoje
      const perto = [...d.tarefas, ...d.travas.filter((t) => t.data === hoje)].find((o) => {
        if (!o.hora_ini || o.data !== hoje) return false
        const falta = minutos(o.hora_ini) - m
        if (falta < 0 || falta > 15) return false
        const k = `sino_hora_${usuario.id}_${o.tipo}_${o.ref}_${o.data}`
        try { if (localStorage.getItem(k)) return false; localStorage.setItem(k, '1') } catch { /* ok */ }
        return true
      })
      if (perto) setPop({ tipo: 'hora', o: perto })
    }
    checar()
    const t = setInterval(checar, 60 * 1000)
    return () => clearInterval(t)
  }, [d, usuario.id])
  useEffect(() => {
    if (!aberto) return
    const fora = (e) => { if (caixa.current && !caixa.current.contains(e.target)) setAberto(false) }
    document.addEventListener('mousedown', fora)
    return () => document.removeEventListener('mousedown', fora)
  }, [aberto])
  useEffect(() => { const base = document.title.replace(/^\(\d+\) /, ''); document.title = d && d.total ? `(${d.total}) ${base}` : base }, [d])

  async function concluir(o) {
    try { await api('agenda/feito', { method: 'POST', body: { tipo: o.tipo, ref: o.ref, data: o.data, feito: true } }); load(); window.dispatchEvent(new Event('agenda-concluida')) } catch (e) { window.alert(e.message) }
  }
  const total = d ? d.total : 0
  const atrasadas = d ? d.atrasadas.length : 0
  return <div className="sino" ref={caixa}>
    <button type="button" className={'sino-btn' + (total ? ' tem' : '')} onClick={() => { setAberto((a) => !a); setPop(null) }} aria-label={`Notificações: ${total} pendente(s)`} aria-expanded={aberto}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
      {total > 0 && <span className={'sino-n' + (atrasadas ? ' bad' : '')}>{total > 99 ? '99+' : total}</span>}
    </button>
    {aberto && <div className="sino-painel" role="dialog" aria-label="Notificações">
      <div className="sino-cab"><b>Minhas tarefas</b><button className="link" onClick={() => { window.location.hash = 'agenda'; setAberto(false) }}>Abrir minha agenda</button></div>
      <div className="sino-corpo"><Lista d={d} concluir={concluir} fechar={() => setAberto(false)} /></div>
    </div>}
    {pop && !aberto && <div className="sino-pop" role="alertdialog" aria-label="Aviso de tarefas">
      <button className="sino-x" onClick={() => setPop(null)} aria-label="Fechar">×</button>
      {pop.tipo === 'entrada' ? <>
        <div className="sino-pop-h">{saudacao()}, {primeiro(usuario.nome)}</div>
        <div className="sino-pop-s">{d.total === 0 ? 'Nenhuma tarefa pendente para hoje.' : <>Você tem {plural(d.tarefas.length, 'tarefa', 'tarefas')} para hoje{atrasadas ? <> e <b className="neg">{plural(atrasadas, 'atrasada', 'atrasadas')}</b></> : ''}.</>}</div>
        <div className="sino-corpo"><Lista d={{ ...d, travas: d.travas.filter((t) => t.data === d.hoje) }} concluir={concluir} fechar={() => setPop(null)} /></div>
        <div className="sino-pop-f"><button className="btn" onClick={() => setPop(null)}>Fechar</button><button className="btn pri" onClick={() => { window.location.hash = 'agenda'; setPop(null) }}>Ver minha agenda</button></div>
      </> : <>
        <div className="sino-pop-h">Daqui a pouco, às {pop.o.hora_ini}</div>
        <div className="sino-corpo">{pop.o.bloqueio ? <Trava t={pop.o} /> : <Item o={pop.o} concluir={(o) => { concluir(o); setPop(null) }} fechar={() => setPop(null)} />}</div>
      </>}
    </div>}
  </div>
}
