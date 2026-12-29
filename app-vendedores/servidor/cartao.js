"use strict";
// Taxa do cartão por número de parcelas: arquivo cartao.json na pasta de dados, {"taxas": {"1": 0.03, "12": 0.12}}.
// Sem o arquivo não há parcelamento e o app avisa que a taxa não está no preço. As taxas de exemplo só valem
// quando o app é ligado em modo de treino (APP_TREINO=1): nunca no endereço que os vendedores usam com clientes.
const fs = require("fs");
const path = require("path");
const EXEMPLO = { 1: 0.03, 2: 0.045, 3: 0.055, 6: 0.08, 10: 0.11, 12: 0.125, 18: 0.17 };

function validas(taxas) {
  return Object.entries(taxas || {}).map(([n, t]) => [Number(n), Number(t)])
    .filter(([n, t]) => Number.isInteger(n) && n >= 1 && n <= 36 && t >= 0 && t < 0.5).sort((a, b) => a[0] - b[0]);
}
function abrir(pasta, treino) {
  return () => {
    let l = [];
    try { l = validas(JSON.parse(fs.readFileSync(path.join(pasta, "cartao.json"), "utf8")).taxas); } catch { /* sem tabela cadastrada */ }
    if (l.length) return { exemplo: false, taxas: l };
    return treino ? { exemplo: true, taxas: validas(EXEMPLO) } : null;
  };
}
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
/** Mesma conta do ERP (precificacao.js, noCartao): quem paga a taxa é o cliente e a empresa recebe o preço à vista. */
const noCartao = (preco, taxa, imposto) => (taxa === 0 ? r2(preco) : r2((preco * (1 - imposto)) / (1 - taxa - imposto)));
const escolher = (tabela, n) => tabela.taxas.find(([x]) => x === Number(n)) || tabela.taxas.find(([x]) => x === 12) || tabela.taxas[tabela.taxas.length - 1];
module.exports = { abrir, noCartao, escolher };
