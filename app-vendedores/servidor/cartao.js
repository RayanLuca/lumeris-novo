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
// centavo redondo sem o erro do ponto flutuante (15644,555 vira 15644,56)
const centavos = (v) => Math.round(Number((v * 100).toFixed(6))) / 100;
/** Conta do simulador da Rede, coluna "receber valor inteiro": o cliente paga a taxa e a empresa recebe o preço à vista. */
const cobrar = (preco, taxa) => centavos(preco / (1 - taxa));
const parcela = (vezes, total) => ({ vezes, total, valor: centavos(total / vezes) });
/** O ERP soma o imposto da taxa na conta dele: a taxa que faz o preço no cartão gravado lá sair igual ao da Rede. */
const taxaParaErp = (exato, total, imposto) => 1 - imposto - (exato * (1 - imposto)) / total;
const escolher = (tabela, n) => tabela.taxas.find(([x]) => x === Number(n)) || tabela.taxas.find(([x]) => x === 12) || tabela.taxas[tabela.taxas.length - 1];
module.exports = { abrir, cobrar, parcela, taxaParaErp, escolher };
