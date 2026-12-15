import { useState } from 'react'
import { brl, isNum } from '../lib'
import { Badge, Field } from './ui'

// Aba "Forma de pagamento" do cadastro: entrada + parcelas, cada uma com vencimento, valor, forma e conta.
// O que fica aqui é exatamente o que aparece em Contas a receber (mesma tabela no servidor).

const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
function somaData(iso, dias) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  if (dias % 30 === 0) {                      // mensal: mesmo dia nos meses seguintes (ajusta fim de mês)
    const k = dias / 30, alvo = new Date(y, m - 1 + k, 1)
    const ult = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate()
    alvo.setDate(Math.min(d, ult))
    return `${alvo.getFullYear()}-${String(alvo.getMonth() + 1).padStart(2, '0')}-${String(alvo.getDate()).padStart(2, '0')}`
  }
  const dt = new Date(y, m - 1, d + dias)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100
export const valorEfetivo = (x) => (x.baixa_data ? r2(isNum(x.baixa_valor) && x.baixa_valor > 0 ? x.baixa_valor : x.valor) : r2(x.valor))

/** Texto curto para "Mod. pagamento": Entrada PIX + 3x Boleto + Cartão 10x (antecipado). */
export function resumoForma(parcelas) {
  const partes = []
  const ent = parcelas.filter((x) => x.tipo === 'entrada')
  if (ent.length) partes.push('Entrada' + (ent[0].forma ? ' ' + ent[0].forma : ''))
  const grupos = []
  parcelas.filter((x) => x.tipo !== 'entrada').forEach((x) => {
    const f = x.forma || 'Parcela'
    if (x.antecipado && x.vezes > 1) { grupos.push({ f: `${f} ${x.vezes}x (antecipado)`, n: 0 }); return }
    const g = grupos.find((y) => y.f === f && y.n > 0)
    if (g) g.n++; else grupos.push({ f, n: 1 })
  })
  grupos.forEach((g) => partes.push(g.n === 0 ? g.f : `${g.n}x ${g.f}`))
  return partes.join(' + ')
}

export function totaisForma(parcelas, venda, antigo) {
  const recebido = r2(parcelas.filter((x) => x.baixa_data).reduce((a, x) => a + valorEfetivo(x), 0) + (antigo || 0))
  const aberto = r2(parcelas.filter((x) => !x.baixa_data).reduce((a, x) => a + r2(x.valor), 0))
  return { recebido, aberto, falta: r2((Number(venda) || 0) - recebido - aberto) }
}

export default function FormaPagamento({ venda, fp, setFp, opc }) {
  const parcelas = fp.parcelas
  const contas = opc.contas || [], formas = opc.formas || []
  const t = totaisForma(parcelas, venda, opc.recebido_antigo)
  const temEntrada = parcelas.some((x) => x.tipo === 'entrada')
  const [g, setG] = useState({ forma: 'Boleto', vezes: 3, valor: '', primeiro: '', dias: 30, conta_id: '', antecipado: false })
  const muda = (lista) => setFp({ ...fp, parcelas: lista, dirty: true })
  const upd = (i, k, v) => muda(parcelas.map((x, j) => (j === i ? { ...x, [k]: v } : x)))

  const valorSugerido = g.vezes > 0 && t.falta > 0 ? r2(t.falta / g.vezes) : ''
  function gerar() {
    const n = parseInt(g.vezes, 10) || 0
    const v = r2(g.valor === '' ? valorSugerido : g.valor)
    if (n < 1 || v <= 0 || !g.primeiro) return
    const base = { tipo: 'parcela', forma: g.forma, conta_id: g.conta_id || null, baixa_data: null, baixa_valor: null }
    if (g.antecipado) {
      muda([...parcelas, { ...base, valor: r2(v * n), data_prevista: g.primeiro, antecipado: true, vezes: n }])
    } else {
      const novas = Array.from({ length: n }, (_, k) => ({ ...base, valor: v, data_prevista: somaData(g.primeiro, k * (parseInt(g.dias, 10) || 30)), antecipado: false, vezes: null }))
      // centavos que sobram da divisão vão na última parcela
      if (g.valor === '' && t.falta > 0) novas[n - 1].valor = r2(t.falta - v * (n - 1))
      muda([...parcelas, ...novas])
    }
    setG({ ...g, valor: '' })
  }
  const addEntrada = () => muda([{ tipo: 'entrada', valor: '', data_prevista: hojeISO(), forma: 'PIX', conta_id: null, baixa_data: null, baixa_valor: null }, ...parcelas])
  const addParcela = () => muda([...parcelas, { tipo: 'parcela', valor: t.falta > 0 ? t.falta : '', data_prevista: '', forma: g.forma, conta_id: null, baixa_data: null, baixa_valor: null }])
  const ordem = parcelas.map((x, i) => ({ x, i }))
  let nParc = 0
  const totParc = parcelas.filter((x) => x.tipo !== 'entrada').length

  return (
    <div className="fp">
      <div className="fp-res">
        <div><span>Venda</span><b>{brl(Number(venda) || 0)}</b></div>
        <div><span>Recebido</span><b className="pos">{brl(t.recebido)}</b></div>
        <div><span>Programado em aberto</span><b>{brl(t.aberto)}</b></div>
        <div className={t.falta < -0.005 ? 'bad' : t.falta > 0.005 ? 'warn' : 'ok'}><span>{t.falta < -0.005 ? 'Passou da venda' : 'Falta programar'}</span><b>{brl(Math.abs(t.falta))}</b></div>
      </div>
      {opc.recebido_antigo > 0 && <div className="fp-nota">Inclui {brl(opc.recebido_antigo)} recebidos registrados nos campos antigos (Entrada/Final).</div>}

      <div className="fp-gerar">
        <h5>Gerar parcelas</h5>
        <div className="fields">
          <Field label="Tipo de pagamento"><select value={g.forma} onChange={(e) => setG({ ...g, forma: e.target.value })}>{formas.map((f) => <option key={f}>{f}</option>)}</select></Field>
          <Field label="Nº de vezes"><input type="number" min="1" max="120" value={g.vezes} onChange={(e) => setG({ ...g, vezes: e.target.value })} /></Field>
          <Field label="Valor de cada parcela"><input type="number" step="0.01" placeholder={valorSugerido ? String(valorSugerido).replace('.', ',') + ' (divide o que falta)' : ''} value={g.valor} onChange={(e) => setG({ ...g, valor: e.target.value })} /></Field>
          <Field label="1º vencimento"><input type="date" value={g.primeiro} onChange={(e) => setG({ ...g, primeiro: e.target.value })} /></Field>
          <Field label="Intervalo"><select value={g.dias} onChange={(e) => setG({ ...g, dias: Number(e.target.value) })}><option value={30}>Mensal</option><option value={15}>A cada 15 dias</option><option value={7}>Semanal</option><option value={1}>Diário</option></select></Field>
          <Field label="Banco / conta"><select value={g.conta_id} onChange={(e) => setG({ ...g, conta_id: e.target.value })}><option value="">Definir depois</option>{contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
        </div>
        <div className="row" style={{ marginTop: 10, gap: 14 }}>
          <label className="row" style={{ gap: 6 }} title="Marque quando a operadora/financeira paga tudo de uma vez: entra uma só conta a receber, guardando as vezes do cliente.">
            <input type="checkbox" checked={g.antecipado} onChange={(e) => setG({ ...g, antecipado: e.target.checked })} /> Antecipado (cai de uma vez na conta)
          </label>
          <span className="spacer" />
          <button className="btn gold" onClick={gerar} disabled={!g.primeiro || !(parseInt(g.vezes, 10) > 0) || !(g.valor !== '' ? Number(g.valor) > 0 : valorSugerido > 0)}>
            Gerar {g.antecipado ? `1 recebimento (${g.vezes}x antecipado)` : `${g.vezes || 0} parcela(s)`}
          </button>
        </div>
      </div>

      <div className="tablewrap">
        <table className="t fp-tab">
          <thead><tr><th>Parcela</th><th>Tipo</th><th>Vencimento</th><th className="num">Valor</th><th>Forma</th><th>Banco / conta</th><th>Recebida em</th><th /></tr></thead>
          <tbody>
            {ordem.map(({ x, i }) => {
              const rot = x.tipo === 'entrada' ? 'Entrada' : `${++nParc}/${totParc}`
              const trava = x.conciliada
              return (
                <tr key={i} className={x.baixa_data ? 'fp-ok' : ''}>
                  <td>{rot}{x.antecipado && x.vezes > 1 && <div className="fp-sub">{x.vezes}x antecipado</div>}{trava && <div><Badge tone="ok">Conciliada</Badge></div>}</td>
                  <td><select value={x.tipo} onChange={(e) => upd(i, 'tipo', e.target.value)}><option value="entrada">Entrada</option><option value="parcela">Parcela</option></select></td>
                  <td><input type="date" value={x.data_prevista || ''} onChange={(e) => upd(i, 'data_prevista', e.target.value)} /></td>
                  <td className="num"><input type="number" step="0.01" style={{ width: 100, textAlign: 'right' }} value={x.valor} disabled={trava} onChange={(e) => upd(i, 'valor', e.target.value)} /></td>
                  <td><select value={x.forma || ''} onChange={(e) => upd(i, 'forma', e.target.value)}><option value="" />{formas.map((f) => <option key={f}>{f}</option>)}</select></td>
                  <td><select value={x.conta_id || ''} onChange={(e) => upd(i, 'conta_id', e.target.value || null)}><option value="">Definir depois</option>{contas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></td>
                  <td>
                    <label className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                      <input type="checkbox" checked={!!x.baixa_data} disabled={trava} title="Marcar como recebida"
                        onChange={(e) => muda(parcelas.map((y, j) => (j === i ? { ...y, baixa_data: e.target.checked ? (y.data_prevista && y.data_prevista <= hojeISO() ? y.data_prevista : hojeISO()) : null, baixa_valor: null } : y)))} />
                      {x.baixa_data ? <input type="date" value={x.baixa_data} disabled={trava} onChange={(e) => upd(i, 'baixa_data', e.target.value || null)} /> : <span className="muted">em aberto</span>}
                    </label>
                  </td>
                  <td><button className="btn sm danger" disabled={trava} aria-label="Excluir parcela" title={trava ? 'Conciliada no banco: desfaça a conciliação para excluir' : 'Excluir parcela'} onClick={() => muda(parcelas.filter((_, j) => j !== i))}>✕</button></td>
                </tr>)
            })}
            {parcelas.length === 0 && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>Nenhuma parcela programada. Em Contas a receber o valor aparece como "saldo do contrato", sem vencimento.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ gap: 8 }}>
        {!temEntrada && <button className="btn" onClick={addEntrada}>+ Entrada</button>}
        <button className="btn" onClick={addParcela}>+ Parcela avulsa</button>
        <span className="spacer" />
        <span className="muted" style={{ fontSize: 12.5 }}>Tudo aqui aparece igual em Contas a receber. As alterações valem ao clicar em Salvar.</span>
      </div>
    </div>
  )
}
