"use strict";
// ID do cliente (L001) como meio de pesquisa em toda a aplicação
// (23/12/2026, pedido do Rayan). O cliente tem dois códigos históricos:
// o novo imutável da tela Clientes e serviços (fiscal_tomadores.
// codigo_lumeris, L001) e o da Aplicação 1 (people.clientCode, L01),
// que a ponte guarda em fiscal_tomadores.dados.codigo_cliente. A busca
// trata os dois como o mesmo número: "L001", "l01", "L1" e "001"
// encontram o cliente nº 1. Número puro só casa contra o campo de
// código (comparação exata do número), nunca como trecho de valor/data,
// para não gerar falso positivo.

const RE_COM_L = /^l\s*0*(\d{1,6})$/i;
const RE_SO_NUMERO = /^0*(\d{1,6})$/;

// Número do código procurado, ou null se o termo não é um ID de cliente.
// Com L na frente aceita qualquer número; número puro só com zero à
// esquerda ("001") ou 3+ dígitos, para "1" e "12" seguirem sendo busca
// comum (valor, quantidade) nas telas financeiras.
function numeroCodigo(termo) {
  const t = String(termo === null || termo === undefined ? "" : termo).trim();
  let m = RE_COM_L.exec(t);
  if (m) return Number(m[1]);
  if (/^0\d+$/.test(t) || /^\d{3,6}$/.test(t)) {
    m = RE_SO_NUMERO.exec(t);
    if (m) return Number(m[1]);
  }
  return null;
}
const numeroDoCodigo = (codigo) => {
  const m = RE_COM_L.exec(String(codigo || "").trim());
  return m ? Number(m[1]) : null;
};
// O termo casa com algum destes códigos do cliente?
function casaCodigo(termo, ...codigos) {
  const n = numeroCodigo(termo);
  if (n === null) return false;
  return codigos.some((c) => numeroDoCodigo(c) === n);
}
// Formas gravadas do mesmo número, para comparar no SQL.
const formasCodigo = (n) => [...new Set([
  `L${String(n).padStart(3, "0")}`,
  `L${String(n).padStart(2, "0")}`,
  `L${n}`,
])];

// Código legado dentro de fiscal_tomadores.dados. A coluna dados é TEXT
// (JSON gravado como texto, migração 001), não jsonb: dados->>'...' dá
// "operator does not exist: text ->> unknown" e derrubava a tela de
// Clientes (erro 283E34, 23/12/2026). Extrair por substring nunca
// falha: dados vazio, nulo ou JSON inválido devolve NULL e o registro
// segue na lista, sem derrubar a tela inteira por um cadastro ruim.
const SQL_CODIGO_LEGADO =
  "substring(COALESCE(dados::text,'') from '\"codigo_cliente\"[[:space:]]*:[[:space:]]*\"([^\"]*)\"')";

// Mapa id do cliente -> { codigo (L001), legado (L01) }.
async function mapaCodigos(all) {
  const mapa = new Map();
  for (const r of await all(
    `SELECT id, codigo_lumeris, ${SQL_CODIGO_LEGADO} AS legado FROM fiscal_tomadores`)) {
    mapa.set(Number(r.id), { codigo: r.codigo_lumeris || null, legado: r.legado || null });
  }
  return mapa;
}
// Carimba cliente_codigo/cliente_codigo_legado nas linhas que têm o id
// do cliente (campoId), para a busca da tela encontrar pelo L001.
async function enriquecerCodigos(all, rows, campoId = "cliente_id") {
  const lista = Array.isArray(rows) ? rows : [];
  if (!lista.some((r) => r && r[campoId] !== null && r[campoId] !== undefined && r[campoId] !== "")) return lista;
  const mapa = await mapaCodigos(all);
  for (const r of lista) {
    const c = mapa.get(Number(r[campoId]));
    r.cliente_codigo = c ? c.codigo : null;
    r.cliente_codigo_legado = c ? c.legado : null;
  }
  return lista;
}
// Cliente pelo ID pesquisado (L001/l01/001), ou null.
async function clientePorCodigo(all, termo) {
  const n = numeroCodigo(termo);
  if (n === null) return null;
  const formas = formasCodigo(n);
  const rows = await all(
    `SELECT id, nome, cpf_cnpj, codigo_lumeris, ${SQL_CODIGO_LEGADO} AS legado ` +
    "FROM fiscal_tomadores WHERE upper(COALESCE(codigo_lumeris,'')) = ANY($1) " +
    `OR upper(COALESCE(${SQL_CODIGO_LEGADO},'')) = ANY($1) ORDER BY id LIMIT 2`,
    [formas]);
  return rows.length ? rows[0] : null;
}

module.exports = {
  numeroCodigo, numeroDoCodigo, casaCodigo, formasCodigo,
  mapaCodigos, enriquecerCodigos, clientePorCodigo, SQL_CODIGO_LEGADO,
};
