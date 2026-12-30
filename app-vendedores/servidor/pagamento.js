"use strict";
// Pagamento dividido em mais de uma forma (dinheiro + cartão, dinheiro + boleto...). As partes somam o preço à vista;
// a última é sempre o restante. No ERP vira a proposta à vista com parcelas próprias, que o contrato já sabe ler.
const { ErroApp } = require("./erp");
const { cobrar, parcela, escolher } = require("./cartao");
const PARTES = { dinheiro: "Dinheiro", pix: "PIX", boleto: "Boleto", cartao: "Cartão", financiamento: "Financiamento" };
const NO_CONTRATO = { dinheiro: "em dinheiro", pix: "por PIX", boleto: "por boleto bancário", financiamento: "por financiamento bancário" };
const MODELO = { 2: "50_50", 3: "50_25_25" };   // modelos de duas e três partes do ERP; os valores e os textos são os daqui
const tem = (k) => Object.prototype.hasOwnProperty.call(PARTES, k);
const c = (v) => Math.round((Number(v) || 0) * 100);

/** `falta`: o que ainda impede de gerar, em palavras; vazio quando a divisão fecha. */
function dividir(lista, avista, cartao) {
  const l = Array.isArray(lista) ? lista : [];
  if (l.length < 2 || l.length > 3) throw new ErroApp("Divida o pagamento em 2 ou 3 partes.");
  let usado = 0, falta = "";
  const itens = l.map((p, i) => {
    const ultima = i === l.length - 1, valor = (ultima ? c(avista) - usado : c(p && p.valor)) / 100, forma = tem(p && p.forma) ? p.forma : "";
    usado += c(valor);
    const item = { forma, nome: forma ? PARTES[forma] : "", valor, total: valor };
    if (!(valor > 0)) falta = falta || (ultima ? "As partes passam do valor. Diminua uma delas." : "Informe o valor de cada parte.");
    else if (forma === "cartao" && cartao) {
      const e = escolher(cartao, p.parcelas);
      item.opcoes = cartao.taxas.map(([n, t]) => parcela(n, cobrar(valor, t)));
      item.parcela = item.opcoes.find((x) => x.vezes === e[0]); item.taxa = e[1]; item.total = item.parcela.total;
    }
    return item;
  });
  if (!falta && itens.some((x) => !x.forma)) falta = "Escolha a forma de cada parte.";
  return { itens, falta, total: itens.reduce((s, x) => s + c(x.total), 0) / 100, sem_taxa: itens.some((x) => x.forma === "cartao") && !cartao };
}
const textoParte = (x, brl) => (x.parcela ? `no cartão de crédito em ${x.parcela.vezes}x de ${brl(x.parcela.valor)}, com a taxa do parcelamento por conta do cliente` : x.forma === "cartao" ? "no cartão de crédito, com a taxa do parcelamento por conta do cliente" : NO_CONTRATO[x.forma]);
const paraErp = (itens, brl) => ({ modelo: MODELO[itens.length], parcelas: itens.map((x, i) => ({ valor: i === itens.length - 1 ? "" : x.valor, quando: textoParte(x, brl) })) });
const resumo = (itens, brl, pct) => itens.map((x) => `${brl(x.valor)} ${x.parcela ? `no cartão em ${x.parcela.vezes}x de ${brl(x.parcela.valor)} (total ${brl(x.total)}, taxa da operadora ${pct(x.taxa)})` : x.forma === "cartao" ? "no cartão" : NO_CONTRATO[x.forma]}`).join("; ");
module.exports = { PARTES, dividir, paraErp, resumo };
