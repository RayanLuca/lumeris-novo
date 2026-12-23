// Auxiliares para mostrar respostas do servidor sem formato fixo (Projeto 360° e Parâmetros).
import { brl, dateBR, dec, pct } from '../lib'
import { Badge } from '../components/ui'

export const ehObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
export function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    const s = v.replace(/[R$\s%]/g, '')
    if (!s || !/^-?[\d.,]+$/.test(s)) return null
    const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s)
    return Number.isFinite(n) ? n : null
  }
  return null
}
export const arr = (v) => {
  if (Array.isArray(v)) return v
  if (ehObj(v)) for (const k of ['linhas', 'itens', 'dados', 'rows', 'lista', 'registros']) if (Array.isArray(v[k])) return v[k]
  return []
}
export const pick = (o, ks) => { if (!ehObj(o)) return undefined; for (const k of ks) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined }
// percentual: fração (0,31) ou já em % (31) — normaliza para fração
export const fracao = (v) => { const n = num(v); return n === null ? null : Math.abs(n) > 1.5 ? n / 100 : n }
export const rotulo = (k) => String(k).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
const RE_DINHEIRO = /valor|total|receita|custo|despesa|saldo|preco|preço|ticket|margem_r|lucro|ebit|cmv|pagar|receber|orcado|orçado|realizado|meta_r|venda/i
const RE_PCT = /pct|percent|convers|margem(?!_r)|taxa|av$|particip/i
export function fmtCelula(k, v) {
  if (v === null || v === undefined || v === '') return '–'
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não'
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return dateBR(v)
  const n = num(v)
  if (n !== null && (typeof v === 'number' || /^-?[\d.,]+$/.test(String(v).trim()))) {
    if (RE_PCT.test(k)) return pct(fracao(n))
    if (RE_DINHEIRO.test(k)) return brl(n)
    return Number.isInteger(n) ? String(n) : dec(n)
  }
  if (ehObj(v) || Array.isArray(v)) return JSON.stringify(v)
  return String(v)
}
export function TabelaGenerica({ linhas, maxCol = 14 }) {
  const rows = arr(linhas).filter((r) => r !== null && r !== undefined)
  if (!rows.length) return <div className="muted">Sem registros.</div>
  if (!ehObj(rows[0])) return <div className="row" style={{ gap: 6 }}>{rows.map((r, i) => <Badge key={i}>{String(r)}</Badge>)}</div>
  const cols = [...new Set(rows.flatMap((r) => Object.keys(ehObj(r) ? r : {})))]
    .filter((c) => rows.some((r) => !ehObj(r[c]) && !Array.isArray(r[c]))).slice(0, maxCol)
  return (
    <div className="tablewrap big"><table className="t">
      <thead><tr>{cols.map((c) => <th key={c} className={RE_DINHEIRO.test(c) || RE_PCT.test(c) ? 'num' : ''}>{rotulo(c)}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{cols.map((c) => (
        <td key={c} className={num(r[c]) !== null && typeof r[c] !== 'string' ? 'num' : ''}>{fmtCelula(c, r[c])}</td>))}</tr>)}</tbody>
    </table></div>
  )
}
