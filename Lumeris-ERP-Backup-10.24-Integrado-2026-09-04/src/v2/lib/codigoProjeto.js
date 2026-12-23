// Identificação comercial do projeto (23/12/2026, pedido do Rayan): a
// identificação visível é o código comercial (MN, LE, LSS, LEV, IE...),
// nunca o APP1-xxxx interno. Mesma regra do servidor
// (server/v2/api/projeto-codigo.js). Só exibição e busca.
const SIGLAS = ['IEV', 'IEP', 'LEV', 'LMN', 'LSS', 'ISS', 'IMS', 'MAT', 'IE', 'MN', 'MP', 'LE']
const RE_SIGLA = SIGLAS.join('|')
const RE_CAMPO = new RegExp(`^\\s*(${RE_SIGLA})[\\s-]*(\\d+(?:-\\d{1,2}-\\d{2,4})?)\\s*$`, 'i')
const RE_NOME = new RegExp(`(^|[^A-Za-z0-9])(${RE_SIGLA})[\\s-]*(\\d{1,5}-\\d{1,2}-\\d{2,4})(?![0-9-])`, 'i')
const RE_APP1 = /^\s*APP1-[0-9A-Fa-f]{4,}\s*$/
const txt = (v) => String(v === null || v === undefined ? '' : v).trim()

export function extrairCodigoProjeto(codigo, nome) {
  const cod = txt(codigo)
  const nom = txt(nome)
  if (RE_CAMPO.test(cod)) return { codigo: cod, nome: nom }
  const m = RE_NOME.exec(nom)
  if (m && m.index <= 12) {
    const comercial = `${m[2].toUpperCase()} ${m[3]}`
    const limpo = (nom.slice(0, m.index) + nom.slice(m.index + m[0].length))
      .replace(/^\s*\d{1,3}\s+(?=[A-Za-zÀ-ÿ])/, '')
      .replace(/^[\s\-–—·:|]+/, '').replace(/\s+/g, ' ').trim()
    return { codigo: comercial, nome: limpo || nom }
  }
  return { codigo: RE_APP1.test(cod) ? '' : cod, nome: nom }
}
export function identificacaoProjeto(codigo, nome) {
  const e = extrairCodigoProjeto(codigo, nome)
  return e.codigo || e.nome || ''
}
