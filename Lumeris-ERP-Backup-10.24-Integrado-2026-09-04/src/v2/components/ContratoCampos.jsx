// Pedaços usados pelo contrato em mais de uma tela (28/12/2026): baterias, fornecedora e parcelas.
import { useState } from 'react'
import { brl, dateBR, fmtCep, preencherCnpj } from '../lib'
import { Field } from './ui'
import { fmtDoc } from '../pages/FiscalEmissor'
import { MODELOS, parcelasDoContrato } from '../lib/pagamentoContrato'

export function Baterias({ lista, onChange }) {
  const bs = lista || []
  const muda = (j, c) => (e) => onChange(bs.map((b, i) => (i === j ? { ...b, [c]: e.target.value } : b)))
  return <>
    {bs.map((b, j) => <div key={j} className="fields pz-inv">
      <Field label="Bateria (marca)"><input value={b.marca || ''} onChange={muda(j, 'marca')} /></Field>
      <Field label="Modelo"><input value={b.modelo || ''} onChange={muda(j, 'modelo')} /></Field>
      <Field label="kWh (cada)"><input type="number" step="0.01" min="0" value={b.kwh ?? ''} onChange={muda(j, 'kwh')} /></Field>
      <Field label="Qtd"><input type="number" min="1" value={b.qtd ?? ''} onChange={muda(j, 'qtd')} /></Field>
    </div>)}
    <div className="row" style={{ gap: 8, margin: '6px 0 10px' }}>
      <button type="button" className="btn sm" onClick={() => onChange([...bs, { marca: '', modelo: '', kwh: '', qtd: '1' }])}>+ Bateria (sistema híbrido)</button>
      {bs.length > 0 && <button type="button" className="btn sm" style={{ color: 'var(--bad)' }} onClick={() => onChange(bs.slice(0, -1))}>remover a última bateria</button>}
    </div>
  </>
}

const enderecoDoCnpj = (d) => (d.logradouro ? [`${d.logradouro}, ${d.numero || 'S/N'}`, d.complemento, d.bairro, `${d.municipio}/${d.uf}`, d.cep && `CEP ${fmtCep(d.cep)}`].filter(Boolean).join(', ') : '')
// o CNPJ preenche nome, endereço e telefone
export function Fornecedora({ valor, onChange, travado }) {
  const f = valor || {}
  const [erro, setErro] = useState('')
  const u = (c) => (e) => onChange({ ...f, [c]: e.target.value })
  async function saiu(e) {
    const r = await preencherCnpj({}, e.target.value)
    setErro(r.erro ? 'CNPJ: ' + r.erro : '')
    if (r.dados) onChange({ documento: fmtDoc(e.target.value), nome: r.dados.razao || f.nome || '', endereco: enderecoDoCnpj(r.dados) || f.endereco || '', telefone: f.telefone || r.dados.telefone || '' })
  }
  return <>
    <div className="fields" style={{ gridTemplateColumns: '1fr 2fr' }}>
      <Field label="CNPJ da fornecedora"><input disabled={travado} value={f.documento || ''} onChange={u('documento')} onBlur={saiu} placeholder="preenche o resto" /></Field>
      <Field label="Nome"><input disabled={travado} value={f.nome || ''} onChange={u('nome')} /></Field>
    </div>
    <div className="fields" style={{ gridTemplateColumns: '2fr 1fr', marginTop: 10 }}>
      <Field label="Endereço completo"><input disabled={travado} value={f.endereco || ''} onChange={u('endereco')} /></Field>
      <Field label="Telefone"><input disabled={travado} value={f.telefone || ''} onChange={u('telefone')} /></Field>
    </div>
    {erro && <div className="err">{erro}</div>}
  </>
}

// como o cliente paga à vista: a última parcela é sempre o que falta para fechar o valor
export function Parcelas({ valor, pagamento, onChange }) {
  const p = pagamento || {}, { parcelas, erro } = parcelasDoContrato(valor, p)
  const mudaParcela = (i, c) => (e) => {
    const l = Array.from({ length: parcelas.length }, (_, j) => (p.parcelas || [])[j] || {})
    l[i] = { ...l[i], [c]: e.target.value }
    onChange({ ...p, parcelas: l })
  }
  return <>
    <Field label="Parcelas no contrato"><select value={p.modelo || ''} onChange={(e) => onChange(e.target.value === 'boletos' ? { modelo: 'boletos', qtd: '2', primeiro: '' } : { modelo: e.target.value })}>
      {Object.entries(MODELOS).map(([k, m]) => <option key={k} value={k}>{m.nome}</option>)}</select></Field>
    {p.modelo === 'boletos' && <div className="fields" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 10 }}>
      <Field label="Quantos boletos"><input type="number" min="1" max="60" value={p.qtd ?? ''} onChange={(e) => onChange({ ...p, qtd: e.target.value })} /></Field>
      <Field label="Primeiro vencimento"><input type="date" value={p.primeiro || ''} onChange={(e) => onChange({ ...p, primeiro: e.target.value })} /></Field>
    </div>}
    {parcelas.map((x, i) => (x.vencimento
      ? <div key={i} className="row" style={{ justifyContent: 'space-between', fontSize: 13, marginTop: 6 }}><span>{i + 1}º boleto · {dateBR(x.vencimento)}</span><b>{brl(x.valor)}</b></div>
      : <div key={i} className="fields" style={{ gridTemplateColumns: '1fr 2fr', marginTop: 10 }}>
        {i === parcelas.length - 1 ? <Field label="Saldo (R$)"><input readOnly value={brl(x.valor)} title="O que falta para fechar o valor da proposta" /></Field>
          : <Field label={`${i + 1}ª parcela (R$)`}><input inputMode="decimal" value={(p.parcelas || [])[i]?.valor ?? ''} placeholder={brl(x.valor)} onChange={mudaParcela(i, 'valor')} /></Field>}
        <Field label="Quando"><input value={(p.parcelas || [])[i]?.quando ?? ''} placeholder={x.quando} title={x.quando} onChange={mudaParcela(i, 'quando')} /></Field>
      </div>))}
    {erro && <div className="note warn" style={{ marginTop: 8 }}>{erro}</div>}
    {p.modelo && !(valor > 0) && <div className="muted" style={{ fontSize: 12 }}>Os valores aparecem depois do preço calculado.</div>}
  </>
}
