"use strict";
/* Modelos de proposta por tipo de negócio (28/12/2026, pedido do Rayan):
 * instalação -> LE (planilha IE, modelo atual), manutenção e manutenção
 * preventiva -> LMN (planilha MN), seguro -> LSS (planilha LSS).
 * Monitoramento e venda de material não têm modelo próprio: ficam sem
 * modelo (a tela explica), nunca caem num PDF errado.
 *
 * Cálculos fiéis às planilhas enviadas:
 *  LMN: serviços (qtd x valor) + materiais (qtd x valor) + deslocamento
 *       (km x R$ 0,98 + pedágios qtd x valor) - desconto; pagamento padrão
 *       metade no aceite e metade após finalizar (fórmulas =Y36/2).
 *  LSS: preços dos planos de 1, 2 e 3 anos informados (a planilha é
 *       visual, sem fórmula de preço); o preço da proposta é o plano
 *       escolhido (padrão 1 ano). */
const { ApiError } = require("../core/auth-util");

const MODELO_DO_TIPO = Object.freeze({
  instalacao: "LE", manutencao: "LMN", preventiva: "LMN", seguro: "LSS",
});
const ALIASES = Object.freeze({
  LE: "LE", IE: "LE", IEV: "LE", LEV: "LE",
  LMN: "LMN", MN: "LMN", LMS: "LMN",
  LSS: "LSS", ISS: "LSS", IEP: "LSS",
});
const VALOR_KM_LMN = 0.98;

const modeloDoTipo = (tipo) => MODELO_DO_TIPO[String(tipo || "").trim().toLowerCase()] || null;
const normalizarModelo = (m) => ALIASES[String(m || "").trim().toUpperCase()] || null;

const num = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const t = String(v == null ? "" : v).trim();
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const texto = (v, max = 300) => String(v == null ? "" : v).trim().slice(0, max);

function itens(lista, rotulo, maximo) {
  const out = [];
  for (const item of Array.isArray(lista) ? lista : []) {
    const descricao = texto(item && item.description != null ? item.description : item && item.descricao, 200);
    if (!descricao) continue;
    const quantidade = num(item.quantity != null ? item.quantity : item.quantidade);
    const valor = num(item.value != null ? item.value : item.valor);
    if (!(quantidade > 0)) throw new ApiError(`${rotulo} "${descricao}": informe a quantidade maior que zero.`);
    if (valor < 0) throw new ApiError(`${rotulo} "${descricao}": o valor não pode ser negativo.`);
    out.push({ description: descricao, quantity: quantidade, value: round2(valor) });
    if (out.length > maximo) throw new ApiError(`A proposta LMN comporta até ${maximo} itens de ${rotulo.toLowerCase()} por página.`);
  }
  return out;
}

/* Sanitiza e calcula a LMN. Devolve { dados, resultado } prontos para
 * gravar na entrada/resultado da precificação e para o gerador de PDF. */
function prepararLmn(bruto) {
  const d = bruto && typeof bruto === "object" ? bruto : {};
  const services = itens(d.services || d.servicos, "Serviço", 6);
  const materials = itens(d.materials || d.materiais, "Material", 7);
  if (!services.length && !materials.length) {
    throw new ApiError("Informe pelo menos um serviço ou material da proposta LMN (descrição, quantidade e valor).");
  }
  const distanceKm = num(d.distanceKm != null ? d.distanceKm : d.distancia_km);
  const tollQuantity = num(d.tollQuantity != null ? d.tollQuantity : d.pedagio_qtd);
  const tollValue = num(d.tollValue != null ? d.tollValue : d.pedagio_valor);
  const discount = num(d.discount != null ? d.discount : d.desconto);
  for (const [nome, v] of [["Distância", distanceKm], ["Pedágios", tollQuantity],
    ["Valor do pedágio", tollValue], ["Desconto", discount]]) {
    if (v < 0) throw new ApiError(`${nome} não pode ser negativo.`);
  }
  const soma = (rows) => round2(rows.reduce((s, r) => s + r.quantity * r.value, 0));
  const servicos = soma(services), materiais = soma(materials);
  const deslocamento = round2(distanceKm * VALOR_KM_LMN + tollQuantity * tollValue);
  const brutoTotal = round2(servicos + materiais + deslocamento);
  if (discount >= brutoTotal && brutoTotal > 0) {
    throw new ApiError("O desconto deve ser menor que o valor total da LMN.");
  }
  const total = round2(brutoTotal - discount);
  if (!(total > 0)) throw new ApiError("O total da proposta LMN precisa ser maior que zero.");
  // Pagamento: padrão da planilha, metade no aceite e metade após finalizar;
  // valores informados valem como estão (a soma é conferida na tela).
  let payment1 = num(d.payment1 != null ? d.payment1 : d.pagamento1);
  let payment2 = num(d.payment2 != null ? d.payment2 : d.pagamento2);
  let payment1Label = texto(d.payment1Label || d.pagamento1_rotulo, 80);
  let payment2Label = texto(d.payment2Label || d.pagamento2_rotulo, 80);
  if (!(payment1 > 0) && !(payment2 > 0)) {
    payment1 = round2(total / 2); payment2 = round2(total - payment1);
    payment1Label = payment1Label || "NO ACEITE DA PROPOSTA";
    payment2Label = payment2Label || "APÓS FINALIZAR";
  }
  const dados = {
    services, materials, distanceKm, tollQuantity, tollValue: round2(tollValue),
    discount: round2(discount), payment1: round2(payment1), payment2: round2(payment2),
    payment1Label, payment2Label, notes: texto(d.notes || d.obs, 500),
  };
  return { dados, resultado: { modelo: "LMN", servicos, materiais, deslocamento,
    bruto: brutoTotal, desconto: dados.discount, total } };
}

function prepararLss(bruto) {
  const d = bruto && typeof bruto === "object" ? bruto : {};
  const price1Year = round2(num(d.price1Year != null ? d.price1Year : d.preco_1_ano));
  const price2Years = round2(num(d.price2Years != null ? d.price2Years : d.preco_2_anos));
  const price3Years = round2(num(d.price3Years != null ? d.price3Years : d.preco_3_anos));
  for (const [nome, v] of [["1 ano", price1Year], ["2 anos", price2Years], ["3 anos", price3Years]]) {
    if (!(v > 0)) throw new ApiError(`Informe o preço do plano LSS de ${nome}, maior que zero.`);
  }
  const anos = [1, 2, 3].includes(Math.trunc(num(d.anos || d.vigencia_anos)))
    ? Math.trunc(num(d.anos || d.vigencia_anos)) : 1;
  const total = anos === 1 ? price1Year : anos === 2 ? price2Years : price3Years;
  const dados = { price1Year, price2Years, price3Years, anos, notes: texto(d.notes || d.obs, 500) };
  return { dados, resultado: { modelo: "LSS", anos, total } };
}

const prepararModelo = (modelo, bruto) =>
  modelo === "LMN" ? prepararLmn(bruto) : modelo === "LSS" ? prepararLss(bruto) : null;

/* Valor combinado com o cliente (29/12/2026): o total fecha no valor pedido. Na LMN a diferença vira
 * desconto; valor acima da soma entra no primeiro serviço (ou material). Na LSS muda o plano escolhido. */
function ajustarTotal(modelo, dados0, valor) {
  const alvo = round2(valor), antes = prepararModelo(modelo, dados0), d = { ...antes.dados };
  if (modelo === "LSS") {
    d[["", "price1Year", "price2Years", "price3Years"][d.anos]] = alvo;
    return { ...prepararLss(d), aviso: "" };
  }
  let aviso = "";
  if (alvo <= antes.resultado.bruto) d.discount = round2(antes.resultado.bruto - alvo);
  else {
    const lista = d.services.length ? "services" : "materials", itens0 = d[lista];
    const i = Math.max(0, itens0.findIndex((x) => x.quantity === 1)), it = itens0[i];
    const novo = Math.ceil(round2(((it.quantity * it.value + alvo - antes.resultado.bruto) / it.quantity) * 100)) / 100;
    d[lista] = itens0.map((x, j) => (j === i ? { ...x, value: novo } : x));
    d.discount = 0;
    d.discount = Math.max(0, round2(prepararLmn(d).resultado.bruto - alvo));
    aviso = `O valor ficou acima da soma dos itens: a diferença entrou em "${it.description}".`;
  }
  // as duas parcelas do modelo guardam a mesma proporção
  const p1 = antes.dados.payment1, soma = p1 + antes.dados.payment2;
  d.payment1 = soma > 0 ? round2((alvo * p1) / soma) : 0;
  d.payment2 = soma > 0 ? round2(alvo - d.payment1) : 0;
  return { ...prepararLmn(d), aviso };
}

module.exports = { ajustarTotal, MODELO_DO_TIPO, VALOR_KM_LMN, modeloDoTipo, normalizarModelo,
  prepararLmn, prepararLss, prepararModelo };
