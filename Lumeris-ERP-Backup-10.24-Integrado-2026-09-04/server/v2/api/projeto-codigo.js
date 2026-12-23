"use strict";

// Identificação comercial do projeto (23/12/2026, pedido do Rayan): a
// identificação visível de cada projeto é o código comercial (MN, LE, LSS,
// LEV, IE...), nunca o código interno APP1-xxxx gerado pela ponte quando o
// projeto legado não tinha código próprio. O código comercial pode estar no
// campo de código (id_projeto/id_contrato/numero) ou embutido no começo do
// nome gravado no projeto ("MN 356-11-26 Laercio", "00 MN 030-1-24 Santa
// Casa"). Só exibição e busca: nenhum dado gravado é alterado aqui.
const SIGLAS = ["IEV", "IEP", "LEV", "LMN", "LSS", "ISS", "IMS", "MAT", "IE", "MN", "MP", "LE"];
const RE_SIGLA = SIGLAS.join("|");
// código inteiro no campo: "MN 356-11-26", "IE-100", "LSS 12-1-26"
const RE_CAMPO = new RegExp(`^\\s*(${RE_SIGLA})[\\s-]*(\\d+(?:-\\d{1,2}-\\d{2,4})?)\\s*$`, "i");
// código embutido no nome: exige a data curta para não confundir com palavra
const RE_NOME = new RegExp(`(^|[^A-Za-z0-9])(${RE_SIGLA})[\\s-]*(\\d{1,5}-\\d{1,2}-\\d{2,4})(?![0-9-])`, "i");
const RE_APP1 = /^\s*APP1-[0-9A-Fa-f]{4,}\s*$/;

// venda de material (MAT 0103-12-26): fica na tabela de manutenções e a sigla separa nos relatórios
const ehVendaMaterial = (codigo) => /^\s*MAT[\s-]*\d/i.test(String(codigo || ""));

const txt = (v) => String(v === null || v === undefined ? "" : v).trim();

// Extrai { codigo, nome }: codigo comercial normalizado ("MN 356-11-26") ou
// "" quando não há; nome sem o código embutido (e sem resíduo tipo "00 ").
function extrairCodigoProjeto(codigo, nome) {
  const cod = txt(codigo);
  const nom = txt(nome);
  const mCampo = RE_CAMPO.exec(cod);
  if (mCampo) return { codigo: cod, nome: nom }; // já é comercial: mostra como está gravado
  const mNome = RE_NOME.exec(nom);
  if (mNome && mNome.index <= 12) {
    const comercial = `${mNome[2].toUpperCase()} ${mNome[3]}`;
    let limpo = (nom.slice(0, mNome.index) + nom.slice(mNome.index + mNome[0].length))
      .replace(/^\s*\d{1,3}\s+(?=[A-Za-zÀ-ÿ])/, "") // resíduo "00 " antes do código
      .replace(/^[\s\-–—·:|]+/, "").replace(/\s+/g, " ").trim();
    return { codigo: comercial, nome: limpo || nom };
  }
  // sem código comercial: APP1 interno some da frente do usuário
  return { codigo: RE_APP1.test(cod) ? "" : cod, nome: nom };
}

// Rótulo de exibição: código comercial; sem ele, o nome limpo; nunca APP1.
function identificacaoProjeto(codigo, nome) {
  const e = extrairCodigoProjeto(codigo, nome);
  return e.codigo || e.nome || "";
}
function rotuloProjeto(codigo, nome) {
  const e = extrairCodigoProjeto(codigo, nome);
  if (e.codigo && e.nome) return `${e.codigo} — ${e.nome}`;
  return e.codigo || e.nome || "";
}

module.exports = { ehVendaMaterial, extrairCodigoProjeto, identificacaoProjeto, rotuloProjeto };
