// Mesma regra de server/v2/core/pagamento-contrato.js (o teste confere que as duas dão o mesmo resultado).
// Parcelas do contrato (28/12/2026), pelos modelos usados nos contratos assinados. A última parcela é sempre o
// saldo, então a soma fecha com o valor da proposta mesmo quando o preço muda ou um valor é digitado.
const ASSINATURA = 'como entrada, na assinatura do contrato, com recursos próprios'
const CONCLUSAO = 'na conclusão da instalação, com recursos próprios'
const APOS30 = '30 (trinta) dias após a instalação, com recursos próprios'
export const MODELOS = {
  '': { nome: 'À vista, de uma vez' },
  '50_50': { nome: '50% na assinatura e 50% na conclusão', partes: [[50, ASSINATURA], [50, CONCLUSAO]] },
  '50_25_25': { nome: '50% na assinatura, 25% na conclusão e 25% após 30 dias', partes: [[50, ASSINATURA], [25, CONCLUSAO], [25, APOS30]] },
  boletos: { nome: 'Boletos mensais' },
}
const num = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  const t = String(v ?? '').trim()
  return Number(t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t) || 0
}
const cent = (v) => Math.round((v + Number.EPSILON) * 100)
function somaMeses(iso, n) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return ''
  const alvo = new Date(Date.UTC(+m[1], +m[2] - 1 + n, 1))
  const fim = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate()
  alvo.setUTCDate(Math.min(+m[3], fim))
  return alvo.toISOString().slice(0, 10)
}

// { parcelas: [{ valor, quando, vencimento? }], erro }
export function parcelasDoContrato(valor, pagamento) {
  const p = pagamento && typeof pagamento === 'object' ? pagamento : {}
  const total = cent(num(valor)), digitadas = Array.isArray(p.parcelas) ? p.parcelas : []
  let partes
  if (p.modelo === 'boletos') {
    const qtd = Math.trunc(num(p.qtd))
    if (!(qtd >= 1 && qtd <= 60)) return { parcelas: [], erro: 'Informe a quantidade de boletos (1 a 60).' }
    if (!somaMeses(p.primeiro, 0)) return { parcelas: [], erro: 'Informe o vencimento do primeiro boleto.' }
    partes = Array.from({ length: qtd }, (_, i) => [100 / qtd, '', somaMeses(p.primeiro, i)])
  } else partes = (MODELOS[p.modelo] || {}).partes
  if (!partes || !(total > 0)) return { parcelas: [], erro: '' }
  let usado = 0
  const parcelas = partes.map(([pct, quando, vencimento], i) => {
    const d = digitadas[i] || {}, ultima = i === partes.length - 1
    const v = ultima ? total - usado : num(d.valor) > 0 ? cent(num(d.valor)) : Math.round((total * pct) / 100)
    usado += v
    return { valor: v / 100, quando: String(d.quando || '').trim() || quando, ...(vencimento ? { vencimento } : {}) }
  })
  if (parcelas.some((x) => !(x.valor > 0))) return { parcelas, erro: 'As parcelas passam do valor da proposta: ajuste os valores.' }
  return { parcelas, erro: '' }
}
