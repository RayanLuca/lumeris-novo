// O que é isto que a pessoa digitou ou colou? Telefone, CPF/CNPJ, CEP, e-mail, nome, ou vários juntos (30/12/2026).
const dig = (v) => String(v ?? '').replace(/\D/g, '')
function conta(d, pesos) { const r = pesos.reduce((a, p, i) => a + Number(d[i]) * p, 0) % 11; return r < 2 ? 0 : 11 - r }
export function docValido(v) {
  const d = dig(v)
  if (/^(\d)\1+$/.test(d)) return false
  if (d.length === 11) { const p = [10, 9, 8, 7, 6, 5, 4, 3, 2]; return conta(d, p) === Number(d[9]) && conta(d, [11, ...p]) === Number(d[10]) }
  if (d.length === 14) { const p = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; return conta(d, p) === Number(d[12]) && conta(d, [6, ...p]) === Number(d[13]) }
  return false
}
export const docBR = (v) => { const d = dig(v); return d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : String(v ?? '') }
export function foneBR(v) {
  let d = dig(v).replace(/^0+/, '')
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2)
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : ''
}
const foneOk = (d) => /^[1-9][1-9](9\d{8}|[2-5]\d{7})$/.test(d)
const cepBR = (d) => `${d.slice(0, 5)}-${d.slice(5)}`

/** Devolve só as partes achadas. `duvida`: os 11 números valem como CPF e como celular. */
export function reconhecer(texto) {
  let t = String(texto ?? '').trim(); const r = {}
  t = t.replace(/[^\s,;<>()]+@[^\s,;<>()]+\.[a-z]{2,}/i, (m) => { r.email = m.toLowerCase(); return ' ' })
  t = t.replace(/\+?\d[\d.\-/() ]*\d|\(\d[\d.\-/() ]*\d/g, (m) => {
    const d = dig(m), f = d.length > 11 && d.startsWith('55') ? d.slice(2) : d
    if (!r.cpf_cnpj && docValido(d) && (d.length === 14 || !foneOk(d) || /^\s*\d{3}\.\d{3}\.\d{3}-\d{2}\s*$/.test(m))) { r.cpf_cnpj = docBR(d); return ' ' }
    if (!r.telefone && foneOk(f)) { r.telefone = foneBR(f); if (docValido(d)) { r.cpf_cnpj = docBR(d); r.duvida = true } return ' ' }
    if (!r.cep && d.length === 8) { r.cep = cepBR(d); return ' ' }
    return m
  })
  t = t.replace(/\b(tel(efone)?|cel(ular)?|fone|whats(app)?|zap|e-?mail|cpf|cnpj|cep|nome)\b\s*:?/gi, ' ').replace(/[,;|:<>]+/g, ' ').replace(/\s+-\s+|\s+-\s*$|^\s*-\s+/g, ' ').replace(/\s+/g, ' ').trim()
  if (/\p{L}|\d/u.test(t)) r.nome = t
  return r
}
