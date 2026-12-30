// Vendedor depois da venda (30/12/2026, pedido do usuário): troca num lugar só e o servidor leva para a venda,
// o projeto no Financeiro e a comissão. Antes de salvar, mostra o que muda.
import { useEffect, useState } from 'react'
import { api } from '../lib'
import { Field, Modal } from './ui'

export default function VendedorVenda({ o, vendedores, onClose, onSalvo }) {
  const [nome, setNome] = useState(o.vendedor || ''), [previa, setPrevia] = useState(null), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  const rota = `crm/oportunidades/${o.id}/vendedor`, igual = !!previa && !previa.mudou.length
  useEffect(() => {
    setPrevia(null); setErro('')
    if (!nome) return undefined
    let vivo = true
    api(rota, { method: 'PUT', body: { vendedor: nome, simular: true } })
      .then((r) => { if (vivo) setPrevia(r) }).catch((e) => { if (vivo) setErro(e.message) })
    return () => { vivo = false }
  }, [nome, rota])
  async function salvar() {
    setOcupado(true); setErro('')
    try { onSalvo(await api(rota, { method: 'PUT', body: { vendedor: nome } })) } catch (e) { setErro(e.message); setOcupado(false) }
  }
  return <Modal title={`Vendedor · ${o.cliente_nome}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={ocupado || !previa || igual} onClick={salvar}>{ocupado ? 'Salvando…' : 'Salvar vendedor'}</button></>}>
    <Field label="Quem fez a venda"><select autoFocus value={nome} onChange={(e) => setNome(e.target.value)}>
      {!vendedores.includes(nome) && <option value={nome}>{nome || 'Escolha'}</option>}
      {vendedores.map((x) => <option key={x}>{x}</option>)}</select></Field>
    {igual && <div className="muted" style={{ marginTop: 10 }}>É o vendedor de hoje. Escolha outro para ver o que muda.</div>}
    {previa && !igual && <div className="valor-muda"><h4>O que muda</h4>
      <ul>{previa.mudou.map((x) => <li key={x}>{x}</li>)}</ul>
      {previa.avisos.map((x) => <div key={x} className="muted">{x}</div>)}</div>}
    {!previa && !erro && nome && <div className="muted" style={{ marginTop: 10 }}>Conferindo o que muda…</div>}
    {erro && <div className="err">{erro}</div>}
  </Modal>
}
