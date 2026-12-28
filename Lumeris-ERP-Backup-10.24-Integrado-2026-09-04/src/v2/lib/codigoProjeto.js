// Identificação comercial do projeto (23/12/2026, pedido do Rayan): a
// identificação visível é o código comercial (LMN, LE, LSS, LEV...), nunca
// o APP1-xxxx interno. Mesma regra do servidor
// (server/v2/api/projeto-codigo.js). Só exibição e busca.
// 28/12/2026: IE vira LE, MN vira LMN e ISS vira LSS na exibição, só no
// contexto de código comercial (sigla + número). LEV continua LEV.
const CONVERSAO = { IE: 'LE', MN: 'LMN', ISS: 'LSS' }
const siglaNova = (s) => CONVERSAO[String(s || '').toUpperCase()] || String(s || '').toUpperCase()
const SIGLAS = ['IEV', 'IEP', 'LEV', 'LMN', 'LSS', 'ISS', 'IMS', 'MAT', 'IE', 'MN', 'MP', 'LE']
const RE_SIGLA = SIGLAS.join('|')
const RE_CAMPO = new RegExp(`^\\s*(${RE_SIGLA})[\\s-]*(\\d+(?:-\\d{1,2}-\\d{2,4})?)\\s*$`, 'i')
const RE_NOME = new RegExp(`(^|[^A-Za-z0-9])(${RE_SIGLA})[\\s-]*(\\d{1,5}-\\d{1,2}-\\d{2,4})(?![0-9-])`, 'i')
const RE_APP1 = /^\s*APP1-[0-9A-Fa-f]{4,}\s*$/
const txt = (v) => String(v === null || v === undefined ? '' : v).trim()

export function extrairCodigoProjeto(codigo, nome) {
  const cod = txt(codigo)
  const nom = txt(nome)
  const mCampo = RE_CAMPO.exec(cod)
  if (mCampo) return { codigo: `${siglaNova(mCampo[1])} ${mCampo[2]}`, nome: nom }
  const m = RE_NOME.exec(nom)
  if (m && m.index <= 12) {
    const comercial = `${siglaNova(m[2])} ${m[3]}`
    const limpo = (nom.slice(0, m.index) + nom.slice(m.index + m[0].length))
      .replace(/^\s*\d{1,3}\s+(?=[A-Za-zÀ-ÿ])/, '')
      .replace(/^[\s\-–—·:|]+/, '').replace(/\s+/g, ' ').trim()
    return { codigo: comercial, nome: limpo || nom }
  }
  return { codigo: RE_APP1.test(cod) ? '' : cod, nome: nom }
}
export function converterCodigoComercial(codigo) {
  const cod = txt(codigo)
  const m = RE_CAMPO.exec(cod)
  return m ? `${siglaNova(m[1])} ${m[2]}` : cod
}
export function identificacaoProjeto(codigo, nome) {
  const e = extrairCodigoProjeto(codigo, nome)
  return e.codigo || e.nome || ''
}
