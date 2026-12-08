import { useEffect, useState } from 'react'
import { api, dateBR, money } from '../lib'
import { Badge } from './ui'

// Parcelas (boletos) de um contrato da Manutenção Preventiva — 23/11/2026.
// Cada parcela é um boleto em Contas a receber, com o nº da NF. As alterações ficam aqui até o Salvar do contrato.
const mais1Mes = (iso) => {
  if (!iso) return ''
  const [a, m, d] = iso.split('-').map(Number), alvo = new Date(a, m, 1), fim = new Date(a, m + 1, 0).getDate()
  return `${alvo.getFullYear()}-${String(alvo.getMonth() + 1).padStart(2, '0')}-${String(Math.min(d, fim)).padStart(2, '0')}`
}

export async function salvarParcelas(contrato, id, pp) {
  if (!pp || !pp.dirty) return
  const comuns = { contrato_id: id, cliente: contrato.cliente, empresa: contrato.empresa, equipe: contrato.equipe, id_contrato: contrato.id_contrato, mod_pagto: contrato.mod_pagto }
  for (const b of pp.removidos) await api(`continua/${b.id}`, { method: 'DELETE' })
  for (const b of pp.lista) {
    // o recebimento só muda quando a data "Recebido em" foi mexida (há boletos antigos PAGO sem data)
    const corpo = { vencimento: b.vencimento || null, venda_valor: Number(b.venda_valor) || 0, nf: b.nf || null,
      ...(!b.id || b.mudouPago ? { status: b.data_recebimento ? 'PAGO' : null, data_recebimento: b.data_recebimento || null } : {}) }
    if (!b.id) await api('continua', { method: 'POST', body: { ...comuns, ...corpo, status_nf: b.nf ? 'EMITIDA' : null } })
    else if (b.mudou) await api(`continua/${b.id}`, { method: 'PUT', body: corpo })
  }
}

export default function ParcelasPreventiva({ id, contrato, pp, setPp }) {
  const [erro, setErro] = useState('')
  useEffect(() => {
    if (!id) { setPp({ lista: [], removidos: [], dirty: false }); return }
    api('continua').then((rs) => setPp({ lista: rs.filter((b) => b.contrato_id === id).sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento))), removidos: [], dirty: false }))
      .catch((e) => setErro(e.message))
  }, [id]) // eslint-disable-line
  if (erro) return <div className="err">{erro}</div>
  if (!id) {
    const n = Number(contrato.parcelas) || 0, v = Number(contrato.venda_valor) || 0
    return <div className="note info">{n > 0 && v > 0 && contrato.primeiro_vencimento
      ? <>Ao salvar, o contrato já nasce com <b>{n} parcelas de {money(v / n)}</b>, mensais, a partir de {dateBR(contrato.primeiro_vencimento)}. Depois você ajusta cada uma aqui e coloca o nº da NF.</>
      : <>Preencha na aba Contrato o <b>valor total</b>, o <b>nº de parcelas</b> e o <b>1º vencimento</b>: ao salvar, o sistema divide o valor e cria os boletos.</>}</div>
  }
  if (!pp) return <div className="muted">Carregando parcelas…</div>
  const pago = (b) => String(b.status || '').toUpperCase() === 'PAGO' && b.id && !(b.mudouPago && !b.data_recebimento)
  const muda = (i, k, v) => setPp({ ...pp, dirty: true, lista: pp.lista.map((b, j) => (j === i ? { ...b, [k]: v, mudou: true, ...(k === 'data_recebimento' ? { mudouPago: true } : {}) } : b)) })
  const tirar = (i) => setPp({ ...pp, dirty: true, lista: pp.lista.filter((_, j) => j !== i), removidos: pp.lista[i].id ? [...pp.removidos, pp.lista[i]] : pp.removidos })
  const mais = () => { const u = pp.lista[pp.lista.length - 1]; setPp({ ...pp, dirty: true, lista: [...pp.lista, { vencimento: mais1Mes(u?.vencimento), venda_valor: u?.venda_valor || '', nf: '' }] }) }
  const total = pp.lista.reduce((a, b) => a + (Number(b.venda_valor) || 0), 0), dif = Math.round(((Number(contrato.venda_valor) || 0) - total) * 100) / 100
  if (pp.lista.length === 0) return <div className="note info">Este contrato ainda não tem parcelas. Preencha na aba Contrato o nº de parcelas e o 1º vencimento e salve: o sistema divide o valor total e cria os boletos. <button type="button" className="btn sm" onClick={mais}>Incluir parcela à mão</button></div>
  return (
    <div>
      <div className="tablewrap">
        <table className="t">
          <thead><tr><th>#</th><th>Vencimento</th><th className="num">Valor</th><th>Nº da NF</th><th>Recebido em</th><th /></tr></thead>
          <tbody>
            {pp.lista.map((b, i) => (
              <tr key={b.id || 'n' + i}>
                <td>{i + 1}</td>
                <td><input type="date" value={b.vencimento || ''} disabled={pago(b)} onChange={(e) => muda(i, 'vencimento', e.target.value)} /></td>
                <td className="num"><input type="number" step="0.01" style={{ width: 120 }} value={b.venda_valor ?? ''} disabled={pago(b)} onChange={(e) => muda(i, 'venda_valor', e.target.value)} /></td>
                <td><input type="text" style={{ width: 110 }} placeholder="nº da nota" value={b.nf || ''} onChange={(e) => muda(i, 'nf', e.target.value)} /></td>
                <td><input type="date" value={b.data_recebimento || ''} onChange={(e) => muda(i, 'data_recebimento', e.target.value)} /> {pago(b) && <Badge tone="ok">recebido</Badge>}</td>
                <td>{!pago(b) && <button type="button" className="btn sm" title="Tirar esta parcela" onClick={() => tirar(i)}>Excluir</button>}</td>
              </tr>))}
          </tbody>
          <tfoot><tr><td colSpan={2}>Total</td><td className="num">{money(total)}</td><td colSpan={3} /></tr></tfoot>
        </table>
      </div>
      <div className="row" style={{ marginTop: 8, gap: 10 }}>
        <button type="button" className="btn sm" onClick={mais}>+ Parcela</button>
        {Math.abs(dif) > 0.005 && <span className="badge warn">{dif > 0 ? `Faltam ${money(dif)} para o valor do contrato` : `Parcelas passam ${money(-dif)} do valor do contrato`}</span>}
        <span className="muted">Boleto recebido: valor e vencimento ficam travados (já estão na DRE). Com o nº da NF a parcela conta como NF emitida. Os custos do contrato são divididos em partes iguais entre as parcelas.</span>
      </div>
    </div>
  )
}
