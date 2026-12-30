// WhatsApp no CRM (30/12/2026): abre a conversa com a mensagem pronta e, na volta, guarda o que ficou combinado.
// Nada é enviado sozinho e o CRM não lê a conversa.
import { useState } from 'react'
import { api } from '../lib'
import { foneBR } from '../lib/reconhecer.mjs'
import { Field, Modal } from './ui'

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const em = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d) }

export default function WhatsappCrm({ o, onClose, gravarFone, onFeito }) {
  const [fone, setFone] = useState(foneBR(o.telefone) || o.telefone || ''), [msg, setMsg] = useState(o.mensagem_whatsapp || ''), [passo, setPasso] = useState('mensagem')
  const [combinado, setCombinado] = useState(''), [prox, setProx] = useState(''), [data, setData] = useState(em(1)), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false), [guardada, setGuardada] = useState(false)
  const certo = foneBR(fone), fechada = ['GANHO', 'PERDIDO'].includes(o.etapa), link = `https://wa.me/55${certo.replace(/\D/g, '')}${msg.trim() ? `?text=${encodeURIComponent(msg.trim())}` : ''}`
  function abriu(e) {
    if (!certo) { e.preventDefault(); setErro('Informe o telefone com DDD.'); return }
    setErro(''); setPasso('combinado')
    if (!fechada && certo !== (foneBR(o.telefone) || o.telefone)) gravarFone(certo)
  }
  async function guardar() {
    if (!combinado.trim() && !prox.trim()) { setErro('Escreva o que ficou combinado ou a próxima ação.'); return }
    setOcupado(true); setErro('')
    try {
      if (combinado.trim() && !guardada) { await api(`crm/oportunidades/${o.id}/atividades`, { method: 'POST', body: { tipo: 'WhatsApp', data: em(0), descricao: combinado.trim(), tarefa: false } }); setGuardada(true) }
      if (prox.trim()) await api(`crm/oportunidades/${o.id}/atividades`, { method: 'POST', body: { tipo: 'Tarefa', tarefa: true, data, descricao: prox.trim() } })
      onFeito(prox.trim() ? 'Conversa guardada e próxima ação marcada.' : 'Conversa guardada no histórico.')
    } catch (e) { setErro(e.message); setOcupado(false) }
  }
  if (passo === 'mensagem') return <Modal title={`WhatsApp: ${o.cliente_nome}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><a className="btn pri" href={link} target="_blank" rel="noopener noreferrer" onClick={abriu}>Abrir no WhatsApp</a></>}>
    {erro && <div className="err" role="alert">{erro}</div>}
    <Field label="Telefone"><input value={fone} inputMode="tel" placeholder="(15) 90000-0000" onChange={(e) => setFone(e.target.value)} /></Field>
    <Field label="Mensagem"><textarea autoFocus rows={5} maxLength={1500} value={msg} onChange={(e) => setMsg(e.target.value)} /></Field>
    <p className="muted">A mensagem abre no seu WhatsApp. Quem envia é você.</p>
  </Modal>
  return <Modal title={`O que ficou combinado com ${o.cliente_nome}?`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Agora não</button><button className="btn pri" disabled={ocupado} onClick={guardar}>Guardar no histórico</button></>}>
    {erro && <div className="err" role="alert">{erro}</div>}
    <Field label="Conversa"><textarea autoFocus rows={4} maxLength={2000} value={combinado} disabled={guardada} onChange={(e) => setCombinado(e.target.value)} placeholder="Ex.: vai mandar a conta de luz hoje à noite" /></Field>
    {!fechada && <div className="fields"><Field label="Próxima ação"><input maxLength={300} value={prox} onChange={(e) => setProx(e.target.value)} placeholder="Ex.: cobrar a conta de luz" /></Field>
      <Field label="Quando"><input type="date" min={em(0)} value={data} onChange={(e) => setData(e.target.value)} /></Field></div>}
    {!fechada && <div className="wpp-dias">{[['Amanhã', 1], ['Em 3 dias', 3], ['Em 1 semana', 7]].map(([t, n]) => <button key={n} type="button" className="btn sm" aria-pressed={data === em(n)} onClick={() => setData(em(n))}>{t}</button>)}</div>}
  </Modal>
}
