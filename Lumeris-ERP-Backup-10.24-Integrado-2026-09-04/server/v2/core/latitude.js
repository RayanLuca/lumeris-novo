"use strict";
// Latitude da proposta pela cidade do cliente (28/12/2026). latitudes.json: centro de cada município pelas malhas do IBGE,
// em graus com 2 casas (negativo = sul). Aceita "Sorocaba", "Sorocaba/SP" e "SOROCABA - SP"; sem o estado, vale São Paulo e,
// se não houver cidade com esse nome lá, a única do Brasil. Nome repetido em outros estados fica sem latitude.
const CIDADES = require("./latitudes.json");
const chave = (t) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const texto = (g) => `${Math.abs(g).toFixed(2).replace(".", ",")} Graus${g > 0 ? " Norte" : ""}`;
function latitudeDaCidade(cidade) {
  const nome = chave(cidade);
  if (!nome) return "";
  const comUf = nome.match(/^(.+) ([a-z]{2})$/), uf = comUf && CIDADES[comUf[2].toUpperCase()];
  if (uf) return comUf[1] in uf ? texto(uf[comUf[1]]) : "";
  if (nome in CIDADES.SP) return texto(CIDADES.SP[nome]);
  const achadas = Object.values(CIDADES).filter((u) => nome in u);
  return achadas.length === 1 ? texto(achadas[0][nome]) : "";
}
module.exports = { latitudeDaCidade };
