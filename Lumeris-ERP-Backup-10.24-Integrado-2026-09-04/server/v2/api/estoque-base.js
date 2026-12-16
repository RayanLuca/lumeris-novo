"use strict";
// Estoque (Fase 6) — peças comuns, porte de estoque/EstoqueBase.java +
// regras de saldo do Rayan: saldo é sempre recalculado do histórico
// (saldo_inicial + entradas − saídas + devoluções), nunca gravado;
// movimentações posteriores a uma importação somam normalmente; NF +
// fornecedor repetidos para o mesmo item geram alerta, sem apagar nada.
const { ApiError } = require("../core/auth-util");
const { query, one, all } = require("../core/database");
const { truthy, ou, s, str, num, parseDate, hojeIso, br } = require("./_util");

const PROJ_TABS = ["instalacao", "manutencao"];
const ROTULO_TAB = { instalacao: "Instalação", manutencao: "Manutenção" };
const TIPOS = ["MATERIAL", "USO_INTERNO", "PATRIMONIO"];
const VIDA_UTIL_PADRAO = 60;
const CATEGORIAS_USO_INTERNO = new Set(["EPI", "UNIFORME", "LIMPEZA", "COPA", "MATERIAL ESCRITORIO", "CARRO"]);
const AJUSTE = "Ajuste de inventário";
const PERDAS = "Perdas de estoque";
const DIAS_CONSUMO = 90, DIAS_MIN = 15, DIAS_MAX = 60, DIAS_ALERTA = 30;

const round = (x, casas = 2) => {
  const f = 10 ** casas;
  return Math.round((num(x) + Number.EPSILON) * f) / f;
};
const round2 = (x) => round(x, 2);
const round4 = (x) => round(x, 4);

// _norm: sem acento, espaços simples, MAIÚSCULAS.
function norm(v) {
  return s(v).normalize("NFKD").replace(/[^\x00-\x7F]/g, "")
    .replace(/\s+/g, " ").trim().toUpperCase();
}
const FORA_FORNECEDOR = new Set(["RETORNO OBRA", norm(AJUSTE)]);
const nomeFora = (fornecedor) => FORA_FORNECEDOR.has(norm(fornecedor));

// Busca textual multi-palavra sem acento/caixa, com sinônimo bateria↔BESS
// (pedido do Rayan: buscar "bateria" acha BESS e vice-versa).
function casaBusca(texto, busca) {
  const alvo = norm(texto);
  const termos = norm(busca).split(" ").filter(Boolean);
  if (!termos.length) return true;
  const expandido = alvo + (alvo.includes("BATERIA") ? " BESS" : "") + (alvo.includes("BESS") ? " BATERIA" : "");
  return termos.every((t) => expandido.includes(t) ||
    (t === "BATERIA" && expandido.includes("BESS")) ||
    (t === "BESS" && expandido.includes("BATERIA")));
}

function tipoPadrao(categoria) {
  return CATEGORIAS_USO_INTERNO.has(norm(categoria)) ? "USO_INTERNO" : "MATERIAL";
}
function tipoDe(item) {
  let t = item ? item.tipo : null;
  if (t === "FERRAMENTA") t = "PATRIMONIO";
  return truthy(t) ? str(t) : tipoPadrao(item ? item.categoria : null);
}
const deGiro = (item) => tipoDe(item) === "MATERIAL";

function dataOk(v, nome = "Data") {
  const d = parseDate(v);
  if (!d) throw new ApiError(`${nome} inválida.`);
  return d;
}
function agoraTxt() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const txtOuNulo = (v) => { const t = s(v).trim(); return t === "" ? null : t; };
const inteiroOuNull = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

// Trilha dentro da mesma transação (mesmo padrão de financeiro/banco).
async function registrarTrilha(ctx, quem, ip, acao, tabela, ref, antes, depois) {
  let a = antes, d = depois;
  if (a && d) {
    const na = {}, nd = {};
    for (const chave of new Set([...Object.keys(a), ...Object.keys(d)])) {
      const va = a[chave] === undefined ? null : a[chave];
      const vd = d[chave] === undefined ? null : d[chave];
      if (va !== vd) { na[chave] = va; nd[chave] = vd; }
    }
    if (Object.keys(na).length === 0) return;
    a = na; d = nd;
  }
  const agora = new Date(), p = (n) => String(n).padStart(2, "0");
  const quando = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}T${p(agora.getHours())}:${p(agora.getMinutes())}:${p(agora.getSeconds())}`;
  await ctx.query(
    "INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [quando, quem || null, ip || null, acao, tabela,
     ref === null || ref === undefined ? null : str(ref),
     a ? JSON.stringify(a) : null, d ? JSON.stringify(d) : null]
  );
}

async function paramsMapa(db) {
  const out = {};
  for (const r of await db.all("SELECT chave, valor FROM params")) out[r.chave] = r.valor;
  return out;
}
async function paramSet(ctx, chave, valor) {
  await ctx.query(
    "INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor",
    [chave, valor === null || valor === undefined ? null : str(valor)]
  );
}

// ------------------------------------------------------------------ saldo/custo
async function entradasPorItem(db) {
  const out = new Map();
  for (const e of await db.all(
    "SELECT id, item_id, data, qtd, preco_unit, fornecedor, nf, origem, criado_em, nf_id FROM estoque_entradas ORDER BY data, criado_em, id")) {
    if (!out.has(e.item_id)) out.set(e.item_id, []);
    out.get(e.item_id).push(e);
  }
  return out;
}

// Custo médio ponderado sobre saldo inicial + entradas até o dia (Java).
function custoNoDia(item, entradas, data) {
  const si = num(item.saldo_inicial), ci = num(item.custo_inicial);
  let q = si, v = si * ci;
  for (const e of entradas || []) {
    if (!data || String(e.data) <= data) { q += num(e.qtd); v += num(e.qtd) * num(e.preco_unit); }
  }
  return q > 0 ? round4(v / q) : round4(ci);
}

// NF + fornecedor repetidos p/ o mesmo item: alerta, nunca apaga.
function duplicadasNF(entradas) {
  const vistos = new Map();
  const dup = new Set();
  for (const e of entradas || []) {
    const nf = s(e.nf).trim().replace(/^0+/, "");
    const forn = norm(e.fornecedor);
    if (!nf || !forn) continue;
    const chave = `${forn}|${nf}`;
    if (vistos.has(chave)) { dup.add(e.id); dup.add(vistos.get(chave)); }
    else vistos.set(chave, e.id);
  }
  return dup;
}

async function itensCalculados(db) {
  const ent = await entradasPorItem(db);
  const sai = new Map();
  for (const r of await db.all("SELECT item_id, SUM(qtd) AS q FROM estoque_saidas GROUP BY item_id")) {
    sai.set(r.item_id, num(r.q));
  }
  for (const r of await db.all(
    "SELECT s.item_id, SUM(d.qtd) AS q FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id GROUP BY s.item_id")) {
    sai.set(r.item_id, (sai.get(r.item_id) || 0) - num(r.q));
  }
  const out = [];
  for (const it of await db.all("SELECT * FROM estoque_itens ORDER BY lower(nome), id")) {
    const e = ent.get(it.id) || [];
    const qEnt = e.reduce((a, x) => a + num(x.qtd), 0);
    const qSai = sai.get(it.id) || 0;
    const saldo = round4(num(it.saldo_inicial) + qEnt - qSai);
    const cm = custoNoDia(it, e, null);
    const mn = num(it.minimo), mx = num(it.maximo);
    const abaixo = mn > 0 && saldo < mn;
    const dup = duplicadasNF(e);
    out.push({
      ...it,
      tipo: tipoDe(it),
      entradas: round4(qEnt),
      saidas: round4(qSai),
      saldo,
      custo_medio: cm,
      valor: round2(Math.max(saldo, 0) * cm),
      status: saldo < 0 ? "NEGATIVO" : abaixo ? "COMPRAR" : "OK",
      abaixo_min: abaixo,
      acima_max: mx > 0 && saldo > mx,
      zerado: saldo <= 0,
      nf_duplicada: dup.size > 0,
      entradas_duplicadas: [...dup],
    });
  }
  return out;
}
const porId = (its) => new Map(its.map((i) => [i.id, i]));

// Histórico completo do item com a cadeia de saldos recalculada por
// data/criação — é a conciliação: o saldo final da cadeia é o saldo do item.
async function historicoItem(db, itemId) {
  const item = await db.one("SELECT * FROM estoque_itens WHERE id=$1", [itemId]);
  if (!item) throw new ApiError("Item não encontrado.", 404);
  const entradas = await db.all(
    "SELECT * FROM estoque_entradas WHERE item_id=$1 ORDER BY data, criado_em, id", [itemId]);
  const saidas = await db.all(
    "SELECT * FROM estoque_saidas WHERE item_id=$1 ORDER BY data, criado_em, id", [itemId]);
  const devolucoes = await db.all(
    `SELECT d.* FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id
     WHERE s.item_id=$1 ORDER BY d.data, d.criado_em, d.id`, [itemId]);
  const dup = duplicadasNF(entradas);
  const movs = [];
  for (const e of entradas) movs.push({
    tipo: "entrada", id: e.id, data: e.data, criado_em: e.criado_em,
    qtd: num(e.qtd), delta: num(e.qtd), preco_unit: num(e.preco_unit),
    valor: round2(num(e.qtd) * num(e.preco_unit)),
    fornecedor: e.fornecedor, nf: e.nf, origem: e.origem, nf_id: e.nf_id,
    nf_duplicada: dup.has(e.id),
    alerta: dup.has(e.id) ? "NF duplicada para este item (mesma NF e fornecedor)" : null,
  });
  for (const x of saidas) movs.push({
    tipo: "saida", id: x.id, data: x.data, criado_em: x.criado_em,
    qtd: num(x.qtd), delta: -num(x.qtd), custo_unit: num(x.custo_unit),
    valor: num(x.valor), quem: x.quem, destino_texto: x.destino_texto,
    vinc_tab: x.vinc_tab, vinc_ref: x.vinc_ref, centro_id: x.centro_id,
    obs: x.obs, origem: x.origem, motivo: x.motivo,
  });
  for (const d of devolucoes) movs.push({
    tipo: "devolucao", id: d.id, saida_id: d.saida_id, data: d.data,
    criado_em: d.criado_em, qtd: num(d.qtd), delta: num(d.qtd),
    quem: d.quem, obs: d.obs,
  });
  movs.sort((a, b) =>
    String(a.data).localeCompare(String(b.data)) ||
    String(a.criado_em || "").localeCompare(String(b.criado_em || "")) ||
    a.id - b.id);
  let saldo = num(item.saldo_inicial);
  const abertura = saldo;
  for (const m of movs) {
    m.saldo_antes = round4(saldo);
    saldo = round4(saldo + m.delta);
    m.saldo_depois = saldo;
  }
  const calc = (await itensCalculados(db)).find((i) => i.id === itemId);
  return {
    item: calc,
    saldo_inicial: abertura,
    saldo_final: saldo,
    confere: Math.abs(saldo - (calc ? calc.saldo : saldo)) < 0.0001,
    movimentacoes: movs,
    alertas: [...dup].map((id) => {
      const e = entradas.find((x) => x.id === id);
      return { entrada_id: id, nf: e ? e.nf : null, fornecedor: e ? e.fornecedor : null,
        alerta: "NF duplicada para este item (mesma NF e fornecedor)" };
    }),
  };
}

// Saídas que são baixa de NF-e de venda (fiscal_notas.servico JSON).
async function saidasNfe(db) {
  const out = new Set();
  let linhas = [];
  try {
    linhas = await db.all("SELECT servico FROM fiscal_notas WHERE servico IS NOT NULL AND servico <> ''");
  } catch { return out; }
  for (const r of linhas) {
    try {
      const j = typeof r.servico === "string" ? JSON.parse(r.servico) : r.servico;
      for (const id of (j && j.saidas_estoque) || []) out.add(Math.trunc(num(id)));
    } catch { /* servico não-JSON */ }
  }
  return out;
}

// Recalcula instalacao.material/manutencao.material a partir das saídas.
async function sincronizarProjetos(ctx) {
  for (const tab of PROJ_TABS) {
    const linhas = await ctx.all(
      `SELECT s.vinc_ref AS ref,
              SUM(s.valor - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id),0) * COALESCE(s.custo_unit,0)) AS total
       FROM estoque_saidas s WHERE s.vinc_tab=$1 AND s.vinc_ref IS NOT NULL GROUP BY s.vinc_ref`, [tab]);
    const comSaida = new Set();
    for (const l of linhas) {
      comSaida.add(l.ref);
      await ctx.query(
        `UPDATE ${tab} SET material=$1, estoque_auto=1 WHERE id=$2 AND COALESCE(estoque_manual,0)=0`,
        [round2(l.total), l.ref]);
    }
    await ctx.query(
      `UPDATE ${tab} SET material=0 WHERE COALESCE(estoque_auto,0)=1 AND COALESCE(estoque_manual,0)=0
       AND id NOT IN (SELECT DISTINCT vinc_ref FROM estoque_saidas WHERE vinc_tab=$1 AND vinc_ref IS NOT NULL)`,
      [tab]);
  }
}

async function centroEspecial(ctx, nome, codigoDre) {
  const achado = await ctx.one("SELECT * FROM estoque_centros WHERE lower(nome)=lower($1)", [nome]);
  if (achado) return achado;
  const r = await ctx.one(
    "INSERT INTO estoque_centros (nome, codigo_dre, empresa, ativo) VALUES ($1,$2,'ILUMINAR',1) RETURNING *",
    [nome, codigoDre === undefined ? null : codigoDre]);
  return r;
}

// Destino "instalacao:id|manutencao:id|centro:id|" validado (Estoque.java).
async function resolverDestino(db, destino) {
  const t = s(destino).trim();
  if (!t) return { vinc_tab: null, vinc_ref: null, centro_id: null, rotulo: "" };
  const m = t.match(/^(instalacao|manutencao|centro):(\d+)$/);
  if (!m) throw new ApiError("Destino inválido.");
  const id = Number(m[2]);
  if (m[1] === "centro") {
    const c = await db.one("SELECT * FROM estoque_centros WHERE id=$1", [id]);
    if (!c) throw new ApiError("Centro de custo não encontrado.");
    return { vinc_tab: null, vinc_ref: null, centro_id: id, rotulo: c.nome, centro: c };
  }
  const p = await db.one(`SELECT * FROM ${m[1]} WHERE id=$1`, [id]);
  if (!p) throw new ApiError("Projeto não encontrado.");
  return { vinc_tab: m[1], vinc_ref: id, centro_id: null, projeto: p,
    rotulo: `${ou(p.id_projeto, p.id)} ${s(p.cliente)}`.trim() };
}

async function exigirProjeto(db, destino) {
  const t = s(destino).trim();
  if (!/^(instalacao|manutencao):\d+$/.test(t)) {
    throw new ApiError("Escolha o projeto vendido para a retirada do estoque.");
  }
  await resolverDestino(db, t);
}

const poolDb = { query, one, all };

module.exports = {
  PROJ_TABS, ROTULO_TAB, TIPOS, VIDA_UTIL_PADRAO, AJUSTE, PERDAS,
  DIAS_CONSUMO, DIAS_MIN, DIAS_MAX, DIAS_ALERTA,
  round, round2, round4, norm, nomeFora, casaBusca, tipoPadrao, tipoDe, deGiro,
  dataOk, agoraTxt, txtOuNulo, inteiroOuNull, registrarTrilha,
  paramsMapa, paramSet, entradasPorItem, custoNoDia, duplicadasNF,
  itensCalculados, porId, historicoItem, saidasNfe, sincronizarProjetos,
  centroEspecial, resolverDestino, exigirProjeto, poolDb,
};
