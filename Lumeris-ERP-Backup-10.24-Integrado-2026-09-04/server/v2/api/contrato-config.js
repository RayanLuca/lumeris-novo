"use strict";
/* Dados do contrato (28/12/2026): o que se cadastra uma vez e sai em todo contrato — fornecedora padrão, representante,
 * contas para receber (uma padrão por empresa) e prazo de instalação. Fica em params, como a Configuração de propostas. */
const { one, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { asMap } = require("./_util");

const CHAVE = "contrato_config";
const EMPRESAS = ["ILUMINAR", "LUMERIS"];
const txt = (v, max = 200) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, max);
const dig = (v) => String(v ?? "").replace(/\D/g, "");
const FORN = ["nome", "documento", "endereco", "telefone"];
const REP = ["nome", "rg", "documento", "endereco", "cep", "cidade", "uf"];
const CONTA = ["empresa", "banco", "agencia", "conta", "tipo", "titular", "documento", "pix"];
const pega = (o, campos) => Object.fromEntries(campos.map((c) => [c, txt(asMap(o)[c])]));
const cheio = (o) => Object.values(o).some((v) => v !== "" && v !== false);

function normalizar(d0) {
  const d = asMap(d0);
  return {
    prazo_dias: Math.trunc(Number(d.prazo_dias)) || 20,
    fornecedor: pega(d.fornecedor, FORN),
    representante: pega(d.representante, REP),
    representante_iluminar: pega(d.representante_iluminar, REP),   // vazio: vale o mesmo da Lumeris
    contas: (Array.isArray(d.contas) ? d.contas : []).map((c) => ({ ...pega(c, CONTA), padrao: !!asMap(c).padrao })),
  };
}
async function configContrato(ctx) {
  const r = await (ctx || { one }).one("SELECT valor FROM params WHERE chave=$1", [CHAVE]);
  let v = {};
  try { v = JSON.parse((r && r.valor) || "{}"); } catch { /* ilegível: volta ao padrão */ }
  return normalizar(v);
}
function fornecedorValido(f0, dono) {
  const f = pega(f0, FORN);
  if (cheio(f) && (!f.nome || dig(f.documento).length !== 14)) throw new ApiError(`${dono}: informe o nome e o CNPJ da fornecedora.`);
  return f;
}
async function salvarConfigContrato(corpo, quem, ip) {
  const n = normalizar(corpo);
  if (!(n.prazo_dias >= 1 && n.prazo_dias <= 365)) throw new ApiError("Prazo de instalação: use de 1 a 365 dias.");
  fornecedorValido(n.fornecedor, "Fornecedora padrão");
  for (const r of [n.representante, n.representante_iluminar]) {
    if (cheio(r) && (!r.nome || dig(r.documento).length !== 11)) throw new ApiError("Representante: informe o nome e o CPF.");
    r.uf = r.uf.toUpperCase().slice(0, 2);
    r.rg = r.rg.replace(/\s*[-–,]?\s*SSP\s*[/-]?\s*SP\s*$/i, "");   // o texto do contrato já escreve SSP/SP
  }
  const com = new Set();
  n.contas = n.contas.filter((c) => CONTA.some((k) => k !== "empresa" && c[k]));
  for (const c of n.contas) {
    c.empresa = c.empresa.toUpperCase();
    if (!EMPRESAS.includes(c.empresa)) throw new ApiError("Conta para receber: escolha a empresa.");
    if (!c.banco || !(c.conta || c.pix)) throw new ApiError("Conta para receber: informe o banco e o número da conta ou o PIX.");
    if (c.padrao && com.has(c.empresa)) throw new ApiError(`Marque só uma conta padrão para a ${c.empresa}.`);
    if (c.padrao) com.add(c.empresa);
  }
  // sem padrão marcada, a primeira conta da empresa é a padrão
  for (const e of EMPRESAS) if (!com.has(e)) { const c = n.contas.find((x) => x.empresa === e); if (c) c.padrao = true; }
  return transacao(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [CHAVE]);
    const antes = await configContrato(tx);
    if (JSON.stringify(antes) === JSON.stringify(n)) return n;
    await tx.query("INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=excluded.valor", [CHAVE, JSON.stringify(n)]);
    await tx.query("INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [new Date().toISOString().slice(0, 19), quem || null, ip || null, "alterar", "params", CHAVE, JSON.stringify(antes), JSON.stringify(n)]);
    return n;
  });
}
const linhasConta = (c) => [["Banco", c.banco], ["Agência", c.agencia], ["Número da conta", c.conta], ["Tipo", c.tipo], ["CPF/CNPJ", c.documento],
  ["Nome", c.titular], ["PIX", c.pix]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);

module.exports = { configContrato, salvarConfigContrato, fornecedorValido, linhasConta };
