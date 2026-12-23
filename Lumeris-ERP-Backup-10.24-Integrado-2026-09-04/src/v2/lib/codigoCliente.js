// ID do cliente (L001) como meio de pesquisa nas telas (23/12/2026).
// Mesma regra do servidor (server/v2/api/cliente-codigo.js): "L001",
// "l01", "L1" e "001" encontram o cliente nº 1, tanto pelo código novo
// (cliente_codigo/codigo_lumeris) quanto pelo da Aplicação 1
// (cliente_codigo_legado). Número puro só casa contra o campo de código,
// nunca como trecho de valor/data.
const RE_COM_L = /^l\s*0*(\d{1,6})$/i

export function numeroCodigo(termo) {
  const t = String(termo ?? '').trim()
  let m = RE_COM_L.exec(t)
  if (m) return Number(m[1])
  if (/^0\d+$/.test(t) || /^\d{3,6}$/.test(t)) return Number(t)
  return null
}
const numeroDoCodigo = (codigo) => {
  const m = RE_COM_L.exec(String(codigo || '').trim())
  return m ? Number(m[1]) : null
}
// A busca é o ID deste registro? Aceita a linha (cliente_codigo /
// cliente_codigo_legado / codigo_lumeris) ou códigos soltos.
export function casaCodigoCliente(termo, linha, ...codigos) {
  const n = numeroCodigo(termo)
  if (n === null) return false
  const todos = [...codigos]
  if (linha && typeof linha === 'object') {
    todos.push(linha.cliente_codigo, linha.cliente_codigo_legado, linha.codigo_lumeris, linha.codigo_cliente)
  } else if (linha) todos.push(linha)
  return todos.some((c) => numeroDoCodigo(c) === n)
}
