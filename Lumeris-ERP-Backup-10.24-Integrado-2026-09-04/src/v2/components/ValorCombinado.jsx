// Valor combinado com o cliente (29/12/2026, pedido do usuário): muda num lugar só e o servidor leva para a proposta,
// o contrato, a venda, o projeto no Financeiro, a comissão e as parcelas em aberto. Antes de salvar, mostra o que muda.
import { useEffect, useState } from 'react'
import { api, brl, isNum } from '../lib'
import { Field, Modal } from './ui'

// aceita 18500, 18500,50, 18.500 e 18.500,50
export function valorDigitado(t) {
  const x = String(t ?? '').replace(/[R$\s]/g, '')
  const v = Number(x.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(x) ? x.replace(/\./g, '').replace(',', '.') : x)
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0
}

// o valor que aparece no CRM, com o botão de alterar
// curto: sem os centavos, para o card do quadro
export function ValorEditavel({ o, onClick, travado, curto }) {
  const txt = isNum(o.valor_estimado) && o.valor_estimado > 0 ? (curto ? brl(Math.round(o.valor_estimado)).replace(/,00$/, '') : brl(o.valor_estimado)) : 'Definir valor'
  if (travado) return <b>{txt === 'Definir valor' ? '–' : txt}</b>
  return <button type="button" className="valor-edit" title="Alterar o valor combinado com o cliente" aria-label={`${txt}: alterar o valor`}
    onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onClick() }}><b>{txt}</b><span>alterar</span></button>
}

export default function ValorCombinado({ o, onClose, onSalvo }) {
  const [txt, setTxt] = useState(isNum(o.valor_estimado) && o.valor_estimado > 0 ? o.valor_estimado.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '')
  const [motivo, setMotivo] = useState(''), [previa, setPrevia] = useState(null), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  const valor = valorDigitado(txt), igual = !!previa && !previa.mudou.length
  const rota = `crm/oportunidades/${o.id}/valor`
  useEffect(() => {
    setPrevia(null); setErro('')
    if (!valor) return undefined
    let vivo = true
    const t = setTimeout(() => api(rota, { method: 'PUT', body: { valor, simular: true } })
      .then((r) => { if (vivo) setPrevia(r) }).catch((e) => { if (vivo) setErro(e.message) }), 400)
    return () => { vivo = false; clearTimeout(t) }
  }, [valor, rota])
  async function salvar() {
    setOcupado(true); setErro('')
    try { onSalvo(await api(rota, { method: 'PUT', body: { valor, motivo: motivo.trim() } })) } catch (e) { setErro(e.message); setOcupado(false) }
  }
  return <Modal title={`Valor combinado · ${o.cliente_nome}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={ocupado || !previa || igual} onClick={salvar}>{ocupado ? 'Salvando…' : 'Salvar valor'}</button></>}>
    <Field label="Valor combinado com o cliente (R$)"><input autoFocus inputMode="decimal" value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="18.500,00" /></Field>
    {previa?.abaixo_minimo && <div style={{ marginTop: 10 }}><div className="note warn" style={{ marginBottom: 8 }}>Com esse valor o lucro fica abaixo do mínimo da configuração de propostas. Você pode salvar assim mesmo.</div>
      <Field label="Motivo (opcional, fica no histórico)"><input value={motivo} onChange={(e) => setMotivo(e.target.value)} /></Field></div>}
    {igual && <div className="muted" style={{ marginTop: 10 }}>É o valor de hoje. Escreva o novo valor para ver o que muda.</div>}
    {previa && !igual && <div className="valor-muda"><h4>O que muda</h4>
      <ul>{previa.mudou.map((x) => <li key={x}>{x}</li>)}</ul>
      {previa.avisos.map((x) => <div key={x} className="muted">{x}</div>)}</div>}
    {!previa && !erro && valor > 0 && <div className="muted" style={{ marginTop: 10 }}>Conferindo o que muda…</div>}
    {erro && <div className="err">{erro}</div>}
  </Modal>
}
