"use strict";
// Conta de energia da oportunidade (28/12/2026): titular, endereço, UC e consumo mês a mês lidos do PDF no CRM.
// Guardada em crm_oportunidades.conta_energia (JSON). Daqui saem o consumo do gráfico da proposta e a UC da homologação.
const TEXTOS = { titular: 120, logradouro: 150, numero: 20, complemento: 80, bairro: 80, cep: 10, municipio: 80, uf: 2,
  distribuidora: 80, uc: 40, ligacao: 20 };

const kwh = (v) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 1e7 ? Math.round(n) : NaN;
};

/** Devolve a conta conferida; lança Error com a mensagem para a tela. */
function limparConta(d) {
  const e = d && typeof d === "object" && !Array.isArray(d) ? d : {};
  const out = {};
  for (const [k, max] of Object.entries(TEXTOS)) out[k] = String(e[k] ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  out.uf = out.uf.toUpperCase();
  const consumo = (Array.isArray(e.consumo) ? e.consumo : []).slice(0, 12).map(kwh);
  while (consumo.length < 12) consumo.push(null);
  if (consumo.some(Number.isNaN)) throw new Error("O consumo de cada mês precisa ser um número em kWh.");
  out.consumo = consumo;
  out.historico = (Array.isArray(e.historico) ? e.historico : []).slice(0, 24)
    .map((h) => ({ mes: String(h && h.mes), kwh: kwh(h && h.kwh), dias: Number(h && h.dias) || null }))
    .filter((h) => /^\d{4}-(0[1-9]|1[0-2])$/.test(h.mes) && Number.isInteger(h.kwh));
  if (!out.uc && !out.logradouro && !consumo.some((v) => v > 0)) throw new Error("Nada para salvar: informe a UC, o endereço ou o consumo.");
  return out;
}

function lerConta(texto) {
  if (!texto) return null;
  try { const c = typeof texto === "string" ? JSON.parse(texto) : texto; return c && typeof c === "object" ? c : null; } catch { return null; }
}

/** Consumo de jan a dez para o gráfico; mês sem leitura entra com a média dos lidos. null = sem consumo na conta. */
function consumoMensal(conta) {
  const c = lerConta(conta);
  const l = c && Array.isArray(c.consumo) ? c.consumo.slice(0, 12) : [];
  const lidos = l.filter((v) => v !== null && Number.isFinite(Number(v))).map(Number);
  if (!lidos.some((v) => v > 0)) return null;
  const media = Math.round(lidos.reduce((a, b) => a + b, 0) / lidos.length);
  return Array.from({ length: 12 }, (_, i) => (l[i] === null || l[i] === undefined ? media : Number(l[i])));
}

/** "R DAS FLORES, 42 LT 42 - JD TESTE" */
function enderecoLinha(c) {
  if (!c || !c.logradouro) return "";
  return [`${c.logradouro}${c.numero ? `, ${c.numero}` : ""}${c.complemento ? ` ${c.complemento}` : ""}`, c.bairro].filter(Boolean).join(" - ");
}
module.exports = { limparConta, lerConta, consumoMensal, enderecoLinha };
