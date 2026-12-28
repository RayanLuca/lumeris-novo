"use strict";
// Comercial — porte Java->Node de comercial/Comercial.java,
// comercial/ComercialRegras.java e relatorios/ComercialMetas.java
// (rotas comercial/metas, comercial/orcado, comercial/regras*), com o mesmo
// contrato JSON do Java. O relatório GET /comercial (RelatoriosMensais) não
// entra aqui: relatorioComercial/vendasComercial ficam exportados para ele e
// para o CRM (listarVendas/ranking/RankingTv usam Comercial.vendas).
//
// Gancho _regras_com (base/Params.java + BlocoRelatorios.ligar):
//   Params.regrasComerciais = con -> ComercialRegras.carregar(con)
// ou seja, _regras_com é a LISTA de regras (carregarRegras()), não um mapa.
// Para ligar em cadastros.js paramsGet:  out._regras_com = await regrasParams();
// (require preguiçoso de ./comercial dentro de paramsGet, ou no topo de
// cadastros — este módulo só lê cadastros/indicadores com require preguiçoso,
// então não há ciclo de carga). Indicadores já consome p._regras_com como
// lista em comissaoEfetiva; itensDreBonus() abaixo é o ComercialMetas.itensDre
// (linha 70 da DRE) para ligar no gancho bonus_comercial de indicadores.js.
//
// Erros como no Java via Rotas.chamar(VALOR|PERM): IllegalArgumentException
// vira ApiError 400, SecurityException vira 403. Trilha gravada dentro da
// mesma transação (base/Trilha.registrar, com antes/depois reduzidos ao que
// mudou), mesmo padrão de cadastros.js/financeiro.js.
const { query, one, all, transacao } = require("../core/database");
const { ApiError, papelRotas } = require("../core/auth-util");
const {
  truthy, ou, s, str, toInt, parseDate, diasNoMes, mm, isoDia, hojeIso,
  normEmpresa, asList, asMap, somarDias,
} = require("./_util");

const poolDb = { query, one, all };

// ------------------------------------------------------------------ Py.java
const FLOAT_PY = /^[+-]?((\d(_?\d)*)?\.?\d(_?\d)*([eE][+-]?\d(_?\d)*)?|\d(_?\d)*\.|inf|infinity|nan)$/i;
function pyFloat(txt) {
  if (txt === null || txt === undefined) return null;
  const t = String(txt).trim();
  if (t === "" || !FLOAT_PY.test(t)) return null;
  const low = t.toLowerCase();
  if (low.endsWith("inf") || low.endsWith("infinity")) return low.startsWith("-") ? -Infinity : Infinity;
  if (low.endsWith("nan")) return NaN;
  const v = Number(t.replace(/_/g, ""));
  return Number.isNaN(v) ? null : v;
}
function numOrNoneComVirgula(x) {
  if (x === null || x === undefined || x === "") return null;
  let v;
  if (typeof x === "boolean") v = x ? 1 : 0;
  else if (typeof x === "number") v = x;
  else v = pyFloat(String(x).replace(",", "."));
  return v === null || Number.isNaN(v) || !Number.isFinite(v) ? null : v;
}
// Py.num: vírgula vale como ponto; vazio/inválido/infinito vira 0.
const num = (x) => { const v = numOrNoneComVirgula(x); return v === null ? 0 : v; };
// Py.numOrNone: sem trocar vírgula por ponto.
function numOrNone(x) {
  if (x === null || x === undefined || x === "") return null;
  let v;
  if (typeof x === "boolean") v = x ? 1 : 0;
  else if (typeof x === "number") v = x;
  else v = pyFloat(String(x));
  return v === null || Number.isNaN(v) || !Number.isFinite(v) ? null : v;
}
// Py.toFloat: float(x) do Python, com as mensagens do Java.
function toFloatPy(x) {
  if (x === null || x === undefined) {
    throw new ApiError("float() argument must be a string or a real number, not 'NoneType'");
  }
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "number") return x;
  const v = pyFloat(String(x));
  if (v === null) throw new ApiError(`could not convert string to float: '${x}'`);
  return v;
}
// Py.round(x, n): HALF_EVEN sobre o valor binário EXATO do double (CPython /
// BigDecimal(x) do Java). Generaliza o centavos() de financeiro.js.
function roundN(x, n) {
  const v = typeof x === "number" ? x : toFloatPy(x);
  if (!Number.isFinite(v) || v === 0) return v;
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, v);
  const bits = buf.getBigUint64(0);
  const sinal = (bits >> 63n) !== 0n ? -1n : 1n;
  const exp = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  let mant, e;
  if (exp === 0) { mant = frac; e = -1074; } else { mant = frac | (1n << 52n); e = exp - 1075; }
  const numerador = mant * (10n ** BigInt(n)); // valor = mant * 2^e
  let esc;
  if (e >= 0) {
    esc = numerador << BigInt(e);
  } else {
    const den = 1n << BigInt(-e);
    const q = numerador / den, r = numerador % den, metade = den / 2n;
    esc = r > metade || (r === metade && (q & 1n) === 1n) ? q + 1n : q;
  }
  if (esc === 0n) return v < 0 ? -0 : 0;
  return Number(sinal * esc) / (10 ** n);
}
const round2 = (x) => roundN(x, 2);
// Py.brl: 1.234,56 com o mesmo arredondamento.
function brl(x) {
  const v = num(x);
  const c = Math.round(Math.abs(round2(v)) * 100);
  const inteiro = String(Math.trunc(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${v < 0 || Object.is(v, -0) ? "-" : ""}${inteiro},${String(c % 100).padStart(2, "0")}`;
}
function agoraTxt() { // ComercialRegras.agora: "yyyy-MM-dd HH:mm:ss"
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// Trilha dentro da mesma transação (base/Trilha.registrar).
async function registrarTrilha(ctx, quem, ip, acao, tabela, ref, antes, depois) {
  let a = antes, d = depois;
  if (a && d) {
    const na = {}, nd = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(d)])) {
      const va = a[k] === undefined ? null : a[k];
      const vd = d[k] === undefined ? null : d[k];
      if (va !== vd) { na[k] = va; nd[k] = vd; }
    }
    if (Object.keys(na).length === 0) return;
    a = na; d = nd;
  }
  const agora = new Date(), p = (n) => String(n).padStart(2, "0");
  const quando = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}T${p(agora.getHours())}:${p(agora.getMinutes())}:${p(agora.getSeconds())}`;
  await ctx.query(
    "INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [quando, quem || null, ip || null, acao, tabela, ref === null || ref === undefined ? null : str(ref),
     a ? JSON.stringify(a) : null, d ? JSON.stringify(d) : null]
  );
}

// Params.get com o gancho ligado: se paramsGet ainda devolve _regras_com {}
// (cadastros sem a ligação), carrega as regras aqui — no Java o gancho está
// sempre ligado pelo BlocoRelatorios. Require preguiçoso: cadastros pode
// importar este módulo para ligar o gancho sem ciclo de carga.
async function paramsComercial() {
  const { paramsGet } = require("./cadastros");
  const p = await paramsGet();
  if (!Array.isArray(p._regras_com)) p._regras_com = await carregarRegras();
  return p;
}

// ================================================================== Comercial
const LEGADO = "Legado (sem vendedor)";
const TIPOS = {
  instalacao: "Instalação", manutencao: "Manutenção", preventiva: "Manutenção Preventiva",
  seguro: "Seguro", monitoramento: "Monitoramento", material: "Venda de material",
};

// Comercial.chave: sem acento, maiúsculo, espaços simples.
function chaveNome(nome) {
  const t = s(nome).normalize("NFKD").replace(/[^\x00-\x7F]/g, "").toUpperCase();
  return t.trim().split(/\s+/).filter(Boolean).join(" ");
}
const ehVendedor = (area) => s(area).trim().toUpperCase() === "COMERCIAL";

// Comercial.listaVendedores: RH área Comercial + Parâmetros › Vendedores.
async function listaVendedores(p, hoje, db = poolDb) {
  const params = p || await paramsComercial();
  const hojeD = hoje || hojeIso();
  const out = [], vistos = new Set();
  for (const r of await db.all(
    "SELECT nome, funcao, area, admissao, desligamento, ativo FROM funcionarios ORDER BY lower(nome)")) {
    if (s(r.nome).trim() === "" || !ehVendedor(r.area)) continue;
    const desl = parseDate(r.desligamento);
    out.push({
      nome: str(r.nome).trim(), origem: "rh",
      admissao: truthy(r.admissao) ? r.admissao : null,
      desligamento: truthy(r.desligamento) ? r.desligamento : null,
      desligado: (desl !== null && desl < hojeD) || !truthy(r.ativo),
    });
    vistos.add(chaveNome(r.nome));
  }
  for (const n of s(params.vendedores).replace(/;/g, "\n").split(/\r?\n|\r/)) {
    if (n.trim() !== "" && !vistos.has(chaveNome(n))) {
      out.push({ nome: n.trim(), origem: "parametros", admissao: null, desligamento: null, desligado: false });
      vistos.add(chaveNome(n));
    }
  }
  return out;
}

// fin/Projetos.comissaoEfetiva (mesma réplica de indicadores.js, usando a
// aliquota daqui): comissão digitada na instalação vale; senão base × taxa da
// regra vigente na data da venda.
const DATA_VENDA = { instalacao: "inicio", manutencao: "data", preventiva: "vig_inicio", continua: "vencimento", seguros: "data" };
function comissaoEfetiva(r, p, tab = "instalacao", dataVenda = null, base = null) {
  const manual = tab === "instalacao" ? numOrNone(r.comissao) : null;
  if (manual !== null) return manual;
  let dv = dataVenda;
  if (dv === null || dv === undefined) {
    dv = ou(r[DATA_VENDA[tab] || "inicio"], tab === "preventiva" ? r.primeiro_vencimento : null);
    if (!truthy(dv)) dv = null;
  }
  const regras = Array.isArray(p._regras_com) ? p._regras_com : [];
  const taxa = aliquota(regras, p, r.vendedor, dv, tab);
  return (base === null ? num(r.venda_valor) : base) * taxa;
}

const { ehVendaMaterial, converterCodigoComercial } = require("./projeto-codigo");
// Comercial.vendas: vendas do ano (ano=null: todos) pela data de INÍCIO do
// projeto, nas 4 tabelas do Financeiro.
async function vendasComercial(ano, p0, db = poolDb) {
  const p = p0 || await paramsComercial();
  const padrao = normEmpresa(p.empresa_conta_azul, "ILUMINAR");
  const padraoAbas = normEmpresa(p.empresa_padrao_abas, padrao);
  const wp = num(p.wp_modulo);
  const canon = new Map();
  for (const v of await listaVendedores(p, null, db)) canon.set(chaveNome(v.nome), str(v.nome));
  const out = [];
  const add = (tab, tipo, r, data, valor, codigo, status, empPadrao) => {
    const d = parseDate(data);
    if (d === null || (ano !== null && ano !== undefined && Number(d.slice(0, 4)) !== ano) || num(valor) <= 0) return;
    const mods = num(r.modulos);
    const com = comissaoEfetiva(r, p, tipo === "preventiva" ? "preventiva" : tab, d, num(valor));
    const vendBruto = s(r.vendedor).trim();
    const vend = canon.has(chaveNome(vendBruto)) ? canon.get(chaveNome(vendBruto)) : vendBruto;
    out.push({
      tab, tipo, tipo_nome: TIPOS[tipo], id: r.id, codigo: converterCodigoComercial(codigo),
      cliente: s(r.cliente), cliente_id: r.cliente_id === undefined ? null : r.cliente_id,
      data: d, ano: Number(d.slice(0, 4)), mes: Number(d.slice(5, 7)),
      valor: round2(num(valor)), empresa: normEmpresa(r.empresa, empPadrao),
      vendedor: vend === "" ? LEGADO : vend,
      mod_pagto: s(r.mod_pagto).trim() === "" ? "(não informada)" : s(r.mod_pagto).trim(),
      status: s(status), modulos: mods !== 0 ? mods : null,
      kwp: mods !== 0 && wp !== 0 ? round2(mods * wp / 1000) : null,
      comissao: round2(com),
      comissao_digitada: tab === "instalacao" && numOrNone(r.comissao) !== null,
    });
  };
  for (const r of await db.all("SELECT * FROM instalacao")) {
    add("instalacao", "instalacao", r, r.inicio, r.venda_valor, r.id_projeto, r.status_projeto, padrao);
  }
  for (const r of await db.all("SELECT * FROM manutencao")) {
    add("manutencao", ehVendaMaterial(r.id_projeto) ? "material" : "manutencao", r, r.data, r.venda_valor, r.id_projeto, r.status_fin, padrao);
  }
  for (const r of await db.all("SELECT * FROM preventiva")) {
    add("continua", "preventiva", r, ou(r.vig_inicio, r.primeiro_vencimento), r.venda_valor,
      r.id_contrato, r.status_fin, padraoAbas);
  }
  for (const r of await db.all("SELECT * FROM seguros")) {
    const n = s(r.numero).trim().toUpperCase();
    add("seguros", n.startsWith("IMS") ? "monitoramento" : "seguro", r, r.data, r.valor, r.numero,
      r.status_fin, padraoAbas);
  }
  out.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1
    : a.codigo < b.codigo ? -1 : a.codigo > b.codigo ? 1 : 0));
  return out;
}

// Comercial.relatorio (GET /comercial do RelatoriosMensais; exportado para a
// fase que ligar essa rota — rotaComercial não a trata, como pedido).
async function relatorioComercial(ano, mes, visao, db = poolDb) {
  const p = await paramsComercial();
  let todas = await vendasComercial(ano, p, db);
  if (visao !== "TOTAL") todas = todas.filter((v) => visao === v.empresa);
  const porMes = [];
  for (let m = 0; m < 12; m++) porMes.push({ mes: m + 1, qtd: 0, valor: 0 });
  for (const v of todas) {
    const x = porMes[v.mes - 1];
    x.qtd += 1;
    x.valor = round2(x.valor + v.valor);
  }
  const ops = new Map();
  for (const r of await db.all("SELECT * FROM operacional WHERE ano=$1", [ano])) {
    if (truthy(r.mes)) ops.set(r.mes, r);
  }
  for (const x of porMes) {
    const o = ops.get(x.mes) || {};
    x.leads = o.leads === undefined ? null : o.leads;
    x.propostas = o.propostas === undefined ? null : o.propostas;
  }
  const lista = await listaVendedores(p, null, db);
  return {
    ano, mes: mes !== 0 ? mes : null, visao, vendas: todas, por_mes: porMes,
    vendedores: lista.map((v) => v.nome), vendedores_info: lista,
    legado: LEGADO, tipos: TIPOS, empresas: ["ILUMINAR", "LUMERIS"],
  };
}

// ============================================================ ComercialRegras
const BONUS = ["individual", "equipe", "nenhum"];
const CAMPOS_PCT = ["comissao_padrao", "mensal_pct", "mensal_faixa_min", "mensal_faixa_pct",
  "trimestre_pct", "semestre_pct", "anual_pct"];
const CAMPOS_RS = ["meta_individual", "meta_equipe", "decendio_valor", "decendio_minimo"];

function baseRegra() {
  return {
    comissao_padrao: 0.04, meta_individual: 200000, meta_equipe: null, decendio_valor: 400,
    decendio_minimo: 67000, mensal_pct: 0.005, mensal_faixa_min: 0.8, mensal_faixa_pct: 0.0025,
    trimestre_pct: 0.004, semestre_pct: 0.003, anual_pct: 0.002,
  };
}

// ComercialRegras.carregar: base + dados JSON + id/nome/inicio/agenda_id/
// alterado_em, com fim = véspera da regra seguinte (última: null).
// Tabela ausente/erro de leitura -> [] (como o catch do Java).
async function carregarRegras(db = poolDb) {
  let rows;
  try {
    rows = await db.all("SELECT * FROM comercial_regras ORDER BY inicio");
  } catch { return []; }
  const out = [];
  for (const r of rows) {
    const d = baseRegra();
    let dados = {};
    try { dados = JSON.parse(r.dados || "{}"); } catch { dados = {}; }
    Object.assign(d, asMap(dados));
    d.id = r.id;
    d.nome = r.nome;
    d.inicio = r.inicio;
    d.agenda_id = r.agenda_id === undefined ? null : r.agenda_id;
    d.alterado_em = r.alterado_em === undefined ? null : r.alterado_em;
    out.push(d);
  }
  for (let i = 0; i + 1 < out.length; i++) {
    const prox = parseDate(out[i + 1].inicio);
    out[i].fim = prox === null ? null : somarDias(prox, -1);
  }
  if (out.length > 0) out[out.length - 1].fim = null;
  return out;
}

// O que Params._regras_com deve conter (a lista de carregarRegras).
const regrasParams = () => carregarRegras();

// ComercialRegras.em: regra vigente na data (última com inicio <= data).
function emRegra(regras, data) {
  const d = parseDate(data);
  if (d === null) return null;
  let atual = null;
  for (const r of asList(regras)) {
    if (s(r.inicio) <= d) atual = r; else break;
  }
  return atual;
}

// ComercialRegras.pessoa: linha do vendedor dentro da regra.
function pessoaRegra(regra, nome) {
  if (!regra) return null;
  const k = chaveNome(nome);
  for (const x0 of asList(ou(regra.pessoas, []))) {
    const x = asMap(x0);
    if (chaveNome(x.nome) === k) return x;
  }
  return null;
}

// ComercialRegras.aliquota(regras, params, vendedor, dataVenda, tab):
// sem regra vigente, instalação cai na comissao_aliquota dos params e as
// outras abas ficam 0; com regra, vale a comissão da pessoa ou a padrão.
function aliquota(regras, p, vendedor, dataVenda, tab) {
  const params = asMap(p);
  const r = emRegra(regras, dataVenda);
  if (r === null) return tab === "instalacao" ? toFloatPy(ou(params.comissao_aliquota, 0)) : 0;
  const x = pessoaRegra(r, vendedor);
  return toFloatPy(x !== null && x.comissao !== null && x.comissao !== undefined
    ? x.comissao : ou(r.comissao_padrao, 0));
}

// ComercialRegras.aliquotaHoje(params): comissão padrão de hoje (params já
// com _regras_com; sem lista, cai na comissao_aliquota).
function aliquotaHoje(p) {
  const params = asMap(p);
  const regras = Array.isArray(params._regras_com) ? params._regras_com : [];
  const r = emRegra(regras, hojeIso());
  return r !== null ? toFloatPy(ou(r.comissao_padrao, 0)) : toFloatPy(ou(params.comissao_aliquota, 0));
}

function numeroRegra(v, nome, pct, vazio) {
  if (v === null || v === undefined || v === "") {
    if (vazio) return null;
    throw new ApiError(`Preencha ${nome}.`);
  }
  let x;
  try {
    x = typeof v === "string" ? toFloatPy(v.replace(",", ".")) : toFloatPy(v);
  } catch { throw new ApiError(`${nome}: número inválido.`); }
  if (Number.isNaN(x) || !Number.isFinite(x) || x < 0) {
    throw new ApiError(`${nome}: precisa ser maior ou igual a zero.`);
  }
  if (pct && x > 1) throw new ApiError(`${nome}: use a fração (4% = 0,04).`);
  return roundN(x, pct ? 6 : 2);
}

const NOMES_REGRA = {
  comissao_padrao: "a comissão de quem não está na lista",
  meta_individual: "a meta individual do mês", meta_equipe: "a meta da equipe",
  decendio_valor: "o bônus do decêndio", decendio_minimo: "a venda mínima do decêndio",
  mensal_pct: "o bônus do mês", mensal_faixa_min: "o início da faixa do mês",
  mensal_faixa_pct: "o bônus da faixa do mês", trimestre_pct: "o bônus do trimestre",
  semestre_pct: "o bônus do semestre", anual_pct: "o bônus do ano",
};

function validarRegra(d0, nomesVendedores) {
  const d = asMap(d0);
  const nome = s(d.nome).trim();
  if (nome === "") throw new ApiError("Dê um nome à regra (ex.: Regras comerciais 2027).");
  const ini = parseDate(d.inicio);
  if (ini === null || Number(ini.slice(0, 4)) < 2000 || Number(ini.slice(0, 4)) > 2100) {
    throw new ApiError("Informe a data em que a regra começa a valer.");
  }
  const out = {};
  for (const k of CAMPOS_PCT) out[k] = numeroRegra(d[k], NOMES_REGRA[k], true, false);
  for (const k of CAMPOS_RS) out[k] = numeroRegra(d[k], NOMES_REGRA[k], false, k === "meta_equipe");
  if (out.mensal_faixa_min > 1) {
    throw new ApiError("O início da faixa do mês é uma fração da meta (80% = 0,8).");
  }
  const pessoas = [], vistos = new Set();
  for (const x0 of asList(ou(d.pessoas, []))) {
    const x = asMap(x0);
    const n = s(x.nome).trim();
    if (n === "") continue;
    const k = chaveNome(n);
    if (vistos.has(k)) throw new ApiError(`${n} aparece duas vezes na regra.`);
    if (!nomesVendedores.has(k)) {
      throw new ApiError(`${n} não está na lista de vendedores (RH área Comercial ou Parâmetros).`);
    }
    vistos.add(k);
    const b = truthy(x.bonus) ? str(x.bonus) : "nenhum";
    if (!BONUS.includes(b)) throw new ApiError(`Tipo de bônus inválido para ${n}.`);
    pessoas.push({
      nome: nomesVendedores.get(k),
      comissao: numeroRegra(x.comissao, `a comissão de ${n}`, true, false),
      bonus: b, meta: truthy(x.meta),
    });
  }
  out.pessoas = pessoas;
  return { nome, inicio: ini, dados: out };
}

const brlOuSemMeta = (v) => (v === null || v === undefined ? "sem meta" : brl(num(v)));
function pctTxt(v) {
  let t = (num(v) * 100).toFixed(2);
  t = t.replace(/0+$/, "").replace(/[,.]+$/, "");
  return `${t.replace(".", ",")}%`;
}

// ComercialRegras.resumo: texto do compromisso da Agenda.
function resumoRegra(nome, inicio, d) {
  const ini = parseDate(inicio);
  const l = [];
  l.push(`A partir de ${ini.slice(8, 10)}/${ini.slice(5, 7)}/${ini.slice(0, 4)} o sistema passa a usar "${nome}" no Comercial (Orçado × Realizado) e na DRE.`);
  l.push(`Meta individual do mês: ${brlOuSemMeta(d.meta_individual)}. Meta da equipe: ${brlOuSemMeta(d.meta_equipe)}.`);
  l.push(`Decêndio: ${brlOuSemMeta(d.decendio_valor)} com venda de ${brlOuSemMeta(d.decendio_minimo)} ou mais.`);
  l.push(`Mês: ${pctTxt(d.mensal_pct)} com a meta batida; ${pctTxt(d.mensal_faixa_pct)} a partir de ${pctTxt(d.mensal_faixa_min)} da meta.`);
  l.push(`Trimestre ${pctTxt(d.trimestre_pct)}, semestre ${pctTxt(d.semestre_pct)}, ano ${pctTxt(d.anual_pct)} com a meta batida.`);
  l.push(`Comissão de quem não está na lista: ${pctTxt(d.comissao_padrao)}.`);
  for (const x0 of asList(ou(d.pessoas, []))) {
    const x = asMap(x0);
    const b = s(x.bonus) === "individual" ? "bônus pela meta individual"
      : s(x.bonus) === "equipe" ? "bônus pela meta da equipe" : "sem bônus";
    l.push(`${x.nome}: comissão ${pctTxt(x.comissao)}, ${b}${truthy(x.meta) ? "" : ", sem meta individual"}.`);
  }
  return l.join("\n");
}

async function agendaRegra(ctx, agendaId, nome, inicio, d) {
  const titulo = nome.toLowerCase().startsWith("regras") ? `Entram em vigor as ${nome}` : `Entra em vigor: ${nome}`;
  const desc = resumoRegra(nome, inicio, d);
  if (agendaId !== null && agendaId !== undefined &&
      await ctx.one("SELECT 1 AS ok FROM agenda_itens WHERE id=$1", [agendaId])) {
    await ctx.query(
      "UPDATE agenda_itens SET titulo=$1, descricao=$2, data=$3, rec='unica', modo='dia', tela='comercial' WHERE id=$4",
      [titulo, desc, inicio, agendaId]);
    return agendaId;
  }
  const r = await ctx.one(
    "INSERT INTO agenda_itens (titulo, descricao, categoria, rec, data, modo, ajuste, responsavel, tela, ativo, criado_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10) RETURNING id",
    [titulo, desc, "Gestão", "unica", inicio, "dia", "manter", null, "comercial", agoraTxt()]);
  return r.id;
}

// ComercialRegras.salvar: valida, barra outra regra na mesma data, grava o
// compromisso da Agenda e a trilha, tudo numa transação.
async function salvarRegra(d, rid, quem, ip) {
  const p = await paramsComercial();
  const nomes = new Map();
  for (const v of await listaVendedores(p)) nomes.set(chaveNome(v.nome), str(v.nome));
  const v = validarRegra(d || {}, nomes);
  const ag0 = agoraTxt();
  const dadosTxt = JSON.stringify(v.dados);
  return transacao(async (ctx) => {
    const outra = await ctx.one("SELECT id FROM comercial_regras WHERE inicio=$1", [v.inicio]);
    if (outra && (!rid || outra.id !== rid)) {
      throw new ApiError("Já existe uma regra começando nessa data: edite a regra existente.");
    }
    if (rid) {
      const antes = await ctx.one("SELECT * FROM comercial_regras WHERE id=$1", [rid]);
      if (!antes) throw new ApiError("Regra não encontrada.");
      const ag = await agendaRegra(ctx, antes.agenda_id, v.nome, v.inicio, v.dados);
      await ctx.query(
        "UPDATE comercial_regras SET nome=$1, inicio=$2, dados=$3, agenda_id=$4, alterado_em=$5 WHERE id=$6",
        [v.nome, v.inicio, dadosTxt, ag, ag0, rid]);
      await registrarTrilha(ctx, quem, ip, "regra comercial", "comercial_regras", rid,
        { nome: antes.nome, inicio: antes.inicio, dados: antes.dados },
        { nome: v.nome, inicio: v.inicio, dados: dadosTxt });
      return rid;
    }
    const ag = await agendaRegra(ctx, null, v.nome, v.inicio, v.dados);
    const r = await ctx.one(
      "INSERT INTO comercial_regras (nome, inicio, dados, agenda_id, criado_em, alterado_em) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
      [v.nome, v.inicio, dadosTxt, ag, ag0, ag0]);
    await registrarTrilha(ctx, quem, ip, "regra comercial", "comercial_regras", r.id, {},
      { nome: v.nome, inicio: v.inicio, dados: dadosTxt });
    return r.id;
  });
}

async function excluirRegra(rid, quem, ip) {
  await transacao(async (ctx) => {
    const r = await ctx.one("SELECT * FROM comercial_regras WHERE id=$1", [rid]);
    if (!r) throw new ApiError("Regra não encontrada.");
    if (truthy(r.agenda_id)) {
      await ctx.query("DELETE FROM agenda_feitos WHERE tipo='cal' AND ref=$1", [r.agenda_id]);
      await ctx.query("DELETE FROM agenda_itens WHERE id=$1", [r.agenda_id]);
    }
    await ctx.query("DELETE FROM comercial_regras WHERE id=$1", [rid]);
    await registrarTrilha(ctx, quem, ip, "regra comercial excluída", "comercial_regras", rid,
      { nome: r.nome, inicio: r.inicio, dados: r.dados }, {});
  });
}

// ============================================================ ComercialMetas
const EQUIPE = "*";
const PROPRIOS = ["T1", "T2", "T3", "T4", "S1", "S2", "A"];
const PERIODOS = [];
const ROTULO_PERIODO = {};
for (let m = 1; m <= 12; m++) {
  PERIODOS.push(`M${mm(m)}`);
  ROTULO_PERIODO[`M${mm(m)}`] = `mês ${mm(m)}`;
}
PERIODOS.push(...PROPRIOS);
Object.assign(ROTULO_PERIODO, {
  T1: "1º trimestre", T2: "2º trimestre", T3: "3º trimestre", T4: "4º trimestre",
  S1: "1º semestre", S2: "2º semestre", A: "ano",
});
const CONTAS_CAC = [29, 30, 32];
const EMPRESAS_DRE = ["ILUMINAR", "LUMERIS"];

const decendioDe = (iso) => { const d = Number(iso.slice(8, 10)); return d <= 10 ? 1 : d <= 20 ? 2 : 3; };

async function metasGravadas(ano, db = poolDb) {
  const out = {};
  for (const r of await db.all("SELECT periodo, vendedor, valor FROM metas_vendas WHERE ano=$1", [ano])) {
    if (r.valor !== null && r.valor !== undefined) {
      const vend = str(r.vendedor);
      if (!out[vend]) out[vend] = {};
      out[vend][str(r.periodo)] = r.valor;
    }
  }
  return out;
}

function valorMeta(v) {
  if (v === null || v === undefined || v === "") return null;
  let x;
  if (typeof v === "string") {
    const d = pyFloat(v.replace(",", "."));
    if (d === null) throw new ApiError(`Valor inválido: '${v}'.`);
    x = d;
  } else if (typeof v === "number") x = v;
  else if (typeof v === "boolean") x = v ? 1 : 0;
  else throw new ApiError(`Valor inválido: ${str(v)}.`);
  if (Number.isNaN(x) || !Number.isFinite(x) || x < 0) {
    throw new ApiError("A meta precisa ser um número maior ou igual a zero.");
  }
  return round2(x);
}

// ComercialMetas.salvar (PUT comercial/metas): só grava o que mudou, com
// trilha por meta; vendedor fora da lista / período inválido desfaz tudo.
async function salvarMetas(ano0, metas, quem, ip) {
  let ano;
  try { ano = toInt(ano0); } catch { throw new ApiError("Ano inválido."); }
  if (ano < 2000 || ano > 2100) throw new ApiError("Ano inválido.");
  const p = await paramsComercial();
  const nomes = new Map();
  for (const v of await listaVendedores(p)) nomes.set(chaveNome(v.nome), str(v.nome));
  const atuais = await metasGravadas(ano);
  await transacao(async (ctx) => {
    for (const [vend0, perVal0] of Object.entries(asMap(ou(metas, {})))) {
      let vend = vend0;
      if (vend !== EQUIPE) {
        if (!nomes.has(chaveNome(vend))) {
          throw new ApiError(`${vend} não está na lista de vendedores (RH área Comercial ou Parâmetros).`);
        }
        vend = nomes.get(chaveNome(vend));
      }
      if (!perVal0 || typeof perVal0 !== "object" || Array.isArray(perVal0)) {
        throw new ApiError("Formato inválido das metas.");
      }
      for (const [per, valor0] of Object.entries(perVal0)) {
        if (!PERIODOS.includes(per)) throw new ApiError(`Período inválido: ${per}.`);
        const v = valorMeta(valor0);
        const antesO = (atuais[vend] || {})[per] === undefined ? null : atuais[vend][per];
        const antes = antesO === null ? null : num(antesO);
        if (v === antes) continue;
        if (v === null) {
          await ctx.query("DELETE FROM metas_vendas WHERE ano=$1 AND periodo=$2 AND vendedor=$3", [ano, per, vend]);
        } else {
          await ctx.query(
            "INSERT INTO metas_vendas (ano, periodo, vendedor, valor) VALUES ($1,$2,$3,$4) " +
            "ON CONFLICT (ano, periodo, vendedor) DO UPDATE SET valor=excluded.valor",
            [ano, per, vend, v]);
        }
        await registrarTrilha(ctx, quem, ip, "meta de vendas", "metas_vendas",
          `${ano}/${per}/${vend}`, { valor: antesO }, { valor: v });
      }
    }
  });
  return { ok: true };
}

const ating = (real, meta) => (meta !== null && meta !== 0 ? roundN(real / meta, 4) : null);
const vazioEmp = () => ({ ILUMINAR: 0, LUMERIS: 0 });

// ComercialMetas._Ano: vendas do ano em decêndios por empresa.
class AnoVendas {
  constructor(vendas) {
    this.rd = [];
    for (let m = 0; m < 12; m++) this.rd.push([vazioEmp(), vazioEmp(), vazioEmp()]);
    for (const v of vendas) {
      const e = EMPRESAS_DRE.includes(v.empresa) ? v.empresa : EMPRESAS_DRE[0];
      const x = this.rd[v.mes - 1][decendioDe(v.data) - 1];
      x[e] += num(v.valor);
    }
  }
  emp(meses, dec) {
    const out = vazioEmp();
    for (const m of meses) {
      for (const k of dec !== null && dec !== undefined ? [dec] : [0, 1, 2]) {
        for (const [e, val] of Object.entries(this.rd[m - 1][k])) out[e] += val;
      }
    }
    return out;
  }
  real(meses, dec) {
    let soma = 0;
    for (const v of Object.values(this.emp(meses, dec))) soma += v;
    return round2(soma);
  }
}

function mesesDe(per) {
  const out = [];
  if (per.startsWith("M")) out.push(Number(per.slice(1)));
  else if (per.startsWith("T")) { const q = per.charCodeAt(1) - 49; for (let m = q * 3 + 1; m < q * 3 + 4; m++) out.push(m); }
  else if (per.startsWith("S")) { const q = per.charCodeAt(1) - 49; for (let m = q * 6 + 1; m < q * 6 + 7; m++) out.push(m); }
  else for (let m = 1; m <= 12; m++) out.push(m);
  return out;
}
const pctPeriodo = (R, per) => num(R[per.startsWith("M") ? "mensal_pct"
  : per.startsWith("T") ? "trimestre_pct" : per.startsWith("S") ? "semestre_pct" : "anual_pct"]);
const fimMesIso = (ano, m) => isoDia(ano, m, diasNoMes(ano, m));

// ComercialMetas.quadro: metas/bônus de uma pessoa (ou da equipe "*") no ano.
function quadro(ano, nome, grav, vendas, regras, hoje, p, equipeQ) {
  const ehEquipe = nome === EQUIPE;
  const metaMes = (m, R) => {
    const g = grav[`M${mm(m)}`];
    if (g !== null && g !== undefined) return num(g);
    if (ehEquipe) {
      if (R !== null) return R.meta_equipe === null || R.meta_equipe === undefined ? null : num(R.meta_equipe);
      const mv = num(p.meta_vendas_mes);
      return mv !== 0 ? mv : null;
    }
    const x = pessoaRegra(R, nome);
    return x !== null && truthy(x.meta) ? num(R.meta_individual) : null;
  };
  const tipoBonus = (R) => {
    if (ehEquipe) return "equipe";
    const x = pessoaRegra(R, nome);
    return x !== null ? str(x.bonus) : "nenhum";
  };
  const per = {};
  for (const k of PERIODOS) {
    const meses = mesesDe(k);
    const fim = fimMesIso(ano, meses[meses.length - 1]);
    const R = emRegra(regras, fim);
    let meta;
    if (k.startsWith("M")) meta = metaMes(meses[0], R);
    else {
      meta = grav[k] === null || grav[k] === undefined ? null : num(grav[k]);
      if (meta === null) {
        let soma = 0, falta = false;
        for (const m of meses) {
          const v = metaMes(m, R);
          if (v === null) falta = true; else soma += v;
        }
        meta = falta ? null : round2(soma);
      }
    }
    const real = vendas.real(meses, null);
    const t = R !== null ? tipoBonus(R) : "nenhum";
    let bonus = 0, baseEmp = null;
    const temMeta = meta !== null && meta !== 0;
    if (R !== null && t === "individual" && temMeta) {
      if (real >= meta) { bonus = real * pctPeriodo(R, k); baseEmp = vendas.emp(meses, null); }
      else if (k.startsWith("M") && real >= meta * num(R.mensal_faixa_min)) {
        bonus = real * num(R.mensal_faixa_pct); baseEmp = vendas.emp(meses, null);
      }
    } else if (R !== null && t === "equipe" && !ehEquipe && equipeQ !== null) {
      const eq = equipeQ._per[k];
      bonus = num(eq._bonus_equipe);
      baseEmp = eq._emp;
    } else if (ehEquipe && R !== null && temMeta && real >= meta) {
      bonus = real * pctPeriodo(R, k);
    }
    per[k] = {
      periodo: k, meta, meta_propria: !k.startsWith("M") && grav[k] !== null && grav[k] !== undefined,
      real, ating: ating(real, meta), bonus: !ehEquipe ? round2(bonus) : 0, tipo: t,
      regra: R !== null ? R.nome : null, fechado: fim < hoje,
      _emp: vendas.emp(meses, null), _base: baseEmp,
      _bonus_equipe: ehEquipe ? round2(bonus) : 0, _fim: fim,
    };
  }
  const meses = [];
  for (let m = 1; m <= 12; m++) {
    const x = per[`M${mm(m)}`];
    const decs = [];
    for (let k = 0; k < 3; k++) {
      const ult = k === 0 ? 10 : k === 1 ? 20 : diasNoMes(ano, m);
      const fim = isoDia(ano, m, ult);
      const R = emRegra(regras, fim);
      const real = vendas.real([m], k);
      const t = R !== null ? tipoBonus(R) : "nenhum";
      let md, bon;
      if (R !== null && t === "individual") {
        md = R.decendio_minimo === undefined ? null : R.decendio_minimo;
        bon = real >= num(md) ? num(R.decendio_valor) : 0;
      } else {
        md = truthy(x.meta) ? round2(num(x.meta) / 3) : null;
        bon = 0;
      }
      decs.push({
        decendio: k + 1, meta: md, real, ating: ating(real, md === null ? null : num(md)),
        bonus: bon, fechado: fim < hoje, tipo: t, _emp: vendas.emp([m], k), _fim: fim,
        regra: R !== null ? R.nome : null,
      });
    }
    meses.push({ ...x, mes: m, decendios: decs });
  }
  const tri = [1, 2, 3, 4].map((q) => per[`T${q}`]);
  const sem = [1, 2].map((q) => per[`S${q}`]);
  const anual = per.A;
  const porMes = new Array(12).fill(0);
  for (let i = 0; i < 12; i++) {
    let soma = 0;
    for (const d of meses[i].decendios) soma += num(d.bonus);
    porMes[i] = round2(soma + num(meses[i].bonus));
  }
  for (let q = 0; q < 4; q++) porMes[q * 3 + 2] = round2(porMes[q * 3 + 2] + num(tri[q].bonus));
  for (let q = 0; q < 2; q++) porMes[q * 6 + 5] = round2(porMes[q * 6 + 5] + num(sem[q].bonus));
  porMes[11] = round2(porMes[11] + num(anual.bonus));
  const tipos = new Set();
  for (const x of meses) for (const d of x.decendios) tipos.add(str(d.tipo));
  for (const x of Object.values(per)) tipos.add(str(x.tipo));
  tipos.delete("nenhum");
  return {
    meses, trimestres: tri, semestres: sem, ano: anual, bonus_por_mes: porMes,
    bonus_total: round2(porMes.reduce((a, b) => a + b, 0)),
    tipos_bonus: [...tipos].sort(), _per: per,
  };
}

const lp = (x) => {
  const o = {};
  for (const [k, v] of Object.entries(x)) if (!k.startsWith("_")) o[k] = v;
  return o;
};
function limpaQuadro(q) {
  const o = lp(q);
  o.meses = q.meses.map((x) => ({ ...lp(x), decendios: x.decendios.map(lp) }));
  o.trimestres = q.trimestres.map(lp);
  o.semestres = q.semestres.map(lp);
  o.ano = lp(q.ano);
  return o;
}

// ComercialMetas.quadros: equipe + pessoas do ano.
async function quadros(ano, hoje, p, todas, db = poolDb) {
  const regras = Array.isArray(p._regras_com) ? p._regras_com : await carregarRegras(db);
  const lista = await listaVendedores(p, hoje, db);
  const doAno = todas.filter((v) => v.ano === ano);
  const gravadas = await metasGravadas(ano, db);
  const nomes = lista.map((v) => str(v.nome));
  for (const v of doAno) if (!nomes.includes(str(v.vendedor))) nomes.push(str(v.vendedor));
  const info = new Map(lista.map((v) => [str(v.nome), v]));
  const equipe = quadro(ano, EQUIPE, gravadas[EQUIPE] || {}, new AnoVendas(doAno), regras, hoje, p, null);
  const pessoas = [];
  for (const n of nomes) {
    const legado = n === LEGADO;
    const dele = doAno.filter((v) => n === v.vendedor);
    const q = quadro(ano, n, legado ? {} : gravadas[n] || {}, new AnoVendas(dele),
      legado ? [] : regras, hoje, p, equipe);
    if (legado && !q.meses.some((x) => truthy(x.real))) continue;
    pessoas.push({
      nome: n, sem_bonus: !truthy(q.tipos_bonus), legado,
      desligado: truthy((info.get(n) || {}).desligado),
      origem: (info.get(n) || {}).origem === undefined ? null : info.get(n).origem,
      ...q,
    });
  }
  return { pessoas, equipe, gravadas, lista, regras };
}

// ComercialMetas.itensDre: bônus para a DRE (linha 70), dividido entre as
// empresas pela venda do período. Sem regras em params, devolve [] (Java).
async function itensDreBonus(p0, hoje0, db = poolDb) {
  const p = p0 || await paramsComercial();
  const regras = Array.isArray(p._regras_com) ? p._regras_com : [];
  if (regras.length === 0) return [];
  const hoje = hoje0 || hojeIso();
  const todas = await vendasComercial(null, p, db);
  const a0 = Number(str(regras[0].inicio).slice(0, 4));
  const a1 = Math.max(Number(hoje.slice(0, 4)), Number(str(regras[regras.length - 1].inicio).slice(0, 4)));
  const out = [];
  for (let ano = a0; ano <= a1; ano++) {
    const qd = await quadros(ano, hoje, p, todas, db);
    for (const pe of qd.pessoas) {
      const itens = [];
      for (const m of pe.meses) {
        for (const d of m.decendios) {
          if (truthy(d.bonus)) itens.push([d, `decêndio ${d.decendio} de ${mm(m.mes)}/${ano}`]);
        }
      }
      for (const [k, val] of Object.entries(pe._per)) {
        if (truthy(val.bonus)) {
          itens.push([val, !k.startsWith("M") ? `${ROTULO_PERIODO[k]} de ${ano}` : `mês ${k.slice(1)}/${ano}`]);
        }
      }
      for (const [x, rotulo] of itens) {
        let base = truthy(x._base) ? x._base : x._emp;
        let tot = 0;
        for (const v of Object.values(base)) tot += v;
        if (tot <= 0) { base = { [EMPRESAS_DRE[0]]: 1 }; tot = 1; }
        const bonus = num(x.bonus);
        const split = {};
        for (const [e, v] of Object.entries(base)) if (v !== 0) split[e] = round2(bonus * v / tot);
        let soma = 0;
        for (const v of Object.values(split)) soma += num(v);
        const dif = round2(bonus - soma);
        if (dif !== 0) {
          let k0 = null;
          for (const e of Object.keys(split)) if (k0 === null || num(split[e]) > num(split[k0])) k0 = e;
          split[k0] = round2(num(split[k0]) + dif);
        }
        const pelo = x.tipo === "equipe" ? " (pela meta da equipe)" : "";
        out.push({
          data: x._fim, valor: x.bonus, por_empresa: split, vendedor: pe.nome,
          rotulo: `Bônus ${rotulo} · ${pe.nome}${pelo}`, regra: x.regra,
        });
      }
    }
  }
  return out;
}

function novosClientes(todas) {
  const ord = [...todas].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1
    : a.tab < b.tab ? -1 : a.tab > b.tab ? 1 : toInt(a.id) - toInt(b.id)));
  const primeiro = new Map();
  for (const v of ord) {
    const chave = truthy(v.cliente_id) ? `id:${v.cliente_id}` : `nome:${chaveNome(v.cliente)}`;
    const c1 = truthy(v.cliente_id) ? v.cliente_id : chaveNome(v.cliente);
    if (c1 === null || c1 === "" || primeiro.has(chave)) continue;
    primeiro.set(chave, `${v.tab}:${v.id}`);
  }
  return new Set(primeiro.values());
}

function fechaCac(x) {
  const gasto = round2(num(x.comissao) + num(x.bonus) + num(x.marketing) + num(x.equipe) + num(x.viagens));
  const novos = toInt(x.novos);
  const cac = novos !== 0 ? round2(gasto / novos) : null;
  const ticket = novos !== 0 ? round2(num(x.valor_novos) / novos) : null;
  return {
    ...x, gasto, cac, ticket_novos: ticket,
    cac_ticket: cac !== null && cac !== 0 && ticket !== null && ticket !== 0 ? roundN(cac / ticket, 4) : null,
  };
}
function juntaCac(cacMes, de, ate, rotulo) {
  const x = { periodo: rotulo };
  for (const k of ["comissao", "bonus", "marketing", "equipe", "viagens", "novos", "vendas", "valor_novos"]) {
    let soma = 0;
    for (let m = de; m <= ate; m++) soma += k === "novos" || k === "vendas"
      ? toInt(cacMes[m - 1][k]) : num(cacMes[m - 1][k]);
    x[k] = k === "novos" || k === "vendas" ? soma : round2(soma);
  }
  return fechaCac(x);
}

// ComercialMetas.calcular (GET comercial/orcado). As linhas 29/30/32 do CAC
// vêm da DRE de indicadores.js (Dre.compute TOTAL) via rotaIndicadores com
// require preguiçoso — indicadores importa cadastros, que pode importar este
// módulo para o gancho; o require tardio evita ciclo de carga.
async function calcularOrcado(ano, hoje0, db = poolDb) {
  const hoje = hoje0 || hojeIso();
  const p = await paramsComercial();
  const todas = await vendasComercial(null, p, db);
  const qd = await quadros(ano, hoje, p, todas, db);
  const doAno = todas.filter((v) => v.ano === ano);
  const campos = ["data", "mes", "codigo", "cliente", "tipo_nome", "valor", "empresa", "comissao", "status"];
  for (const pe of qd.pessoas) {
    const vs = doAno.filter((v) => str(pe.nome) === v.vendedor);
    const com = [];
    for (let m = 1; m <= 12; m++) {
      let soma = 0;
      for (const v of vs) if (v.mes === m) soma += num(v.comissao);
      com.push(round2(soma));
    }
    pe.comissao_por_mes = com;
    pe.vendas = vs.map((v) => {
      const o = {};
      for (const k of campos) o[k] = v[k] === undefined ? null : v[k];
      return o;
    });
  }
  const novos = novosClientes(todas);
  const { rotaIndicadores } = require("./indicadores");
  const rDre = await rotaIndicadores("GET", "dre", {}, { ano: String(ano), visao: "TOTAL" }, {});
  const D = rDre.valor;
  const linhas = {};
  for (const r of asList(D.linhas)) if (r.tipo === "conta") linhas[r.codigo] = r.valores;
  const cacMes = [];
  for (let m = 0; m < 12; m++) {
    let bon = 0;
    for (const x of qd.pessoas) bon += num(asList(x.bonus_por_mes)[m]);
    const vs = doAno.filter((v) => v.mes === m + 1);
    let com = 0, valNovos = 0, nNovos = 0;
    for (const v of vs) {
      com += num(v.comissao);
      if (novos.has(`${v.tab}:${v.id}`)) { nNovos++; valNovos += num(v.valor); }
    }
    const contas = {};
    for (const c of CONTAS_CAC) contas[c] = round2(linhas[c] ? num(linhas[c][m]) : 0);
    cacMes.push({
      mes: m + 1, comissao: round2(com), bonus: round2(bon), marketing: contas[29],
      equipe: contas[30], viagens: contas[32], novos: nNovos, vendas: vs.length,
      valor_novos: round2(valNovos),
    });
  }
  const nomesC = {};
  for (const c of CONTAS_CAC) {
    let nome = String(c);
    for (const r of asList(D.linhas)) if (r.codigo === c) { nome = r.nome; break; }
    nomesC[c] = nome;
  }
  const cac = {
    meses: cacMes.map(fechaCac),
    trimestres: [0, 1, 2, 3].map((q) => juntaCac(cacMes, q * 3 + 1, q * 3 + 3, `T${q + 1}`)),
    ano: juntaCac(cacMes, 1, 12, "A"), contas: nomesC,
  };
  const doAnoRegras = qd.regras.filter((r) => str(r.inicio) <= `${ano}-12-31` &&
    (!truthy(r.fim) || str(r.fim) >= `${ano}-01-01`));
  const mv = num(p.meta_vendas_mes);
  return {
    ano, hoje, pessoas: qd.pessoas.map(limpaQuadro), equipe: limpaQuadro(qd.equipe),
    metas: qd.gravadas,
    vendedores: qd.lista.filter((v) => !truthy(v.desligado)).map((v) => v.nome),
    regras: doAnoRegras, meta_equipe_padrao: mv !== 0 ? mv : null, cac,
  };
}

// ComercialMetas.config (GET comercial/regras).
async function configComercial(db = poolDb) {
  const p = await paramsComercial();
  const vend = (await listaVendedores(p, null, db))
    .map((v) => ({ nome: v.nome, origem: v.origem, desligado: v.desligado }));
  return {
    regras: await carregarRegras(db), vendedores: vend, padrao: baseRegra(),
    comissao_parametros: num(p.comissao_aliquota),
  };
}

// ===================================================================== rotas
// ComercialMetas.rota: GET comercial/orcado · PUT comercial/metas ·
// GET/POST comercial/regras · PUT comercial/regras/{id} ·
// POST comercial/regras/{id}/excluir. Escrita só admin/master (403).
// No orçado, operacional sem a aba "financeiro" recebe cac=null
// (AcessoUsuarios.filtrarResposta; admin/master veem tudo).
async function rotaComercial(method, sub, body, queryParams, quem, ip, usuario) {
  const partes = String(sub || "").split("/").filter(Boolean);
  if (partes[0] !== "comercial") return { tratado: false };
  const p1 = partes[1] || "";
  const n = partes.length;
  const ehMetasOrcado = n === 2 && (p1 === "orcado" || p1 === "metas");
  const ehRegras = n >= 2 && n <= 4 && p1 === "regras";
  if (!ehMetasOrcado && !ehRegras) return { tratado: false };
  const q = queryParams || {};
  const corpo = asMap(body);
  const papel = usuario ? papelRotas(usuario) : "admin";

  if (p1 === "orcado" && method === "GET") {
    const p = await paramsComercial();
    const ano = toInt(ou(q.ano, p.ano));
    const valor = await calcularOrcado(ano, null);
    if (usuario && papel === "operacional" && !asList(usuario.abas).includes("financeiro")) {
      valor.cac = null;
    }
    return { tratado: true, valor };
  }
  if (p1 === "regras" && method === "GET" && n === 2) {
    return { tratado: true, valor: await configComercial() };
  }
  if (["PUT", "POST", "DELETE"].includes(method) && !["admin", "master"].includes(papel)) {
    throw new ApiError("Só o administrador ou um master pode mudar metas e regras comerciais.", 403);
  }
  if (p1 === "metas" && method === "PUT") {
    return { tratado: true, valor: await salvarMetas(corpo.ano, corpo.metas, quem, ip) };
  }
  if (p1 === "regras") {
    if (method === "POST" && n === 2) {
      return { tratado: true, valor: { id: await salvarRegra(corpo, null, quem, ip) } };
    }
    if (method === "PUT" && n === 3) {
      return { tratado: true, valor: { id: await salvarRegra(corpo, toInt(partes[2]), quem, ip) } };
    }
    if (method === "POST" && n === 4 && partes[3] === "excluir") {
      await excluirRegra(toInt(partes[2]), quem, ip);
      return { tratado: true, valor: { ok: true } };
    }
  }
  throw new ApiError("Rota inexistente.");
}

module.exports = {
  rotaComercial, carregarRegras, aliquota, aliquotaHoje, regrasParams,
  // para ligar nos outros módulos (CRM, relatório comercial, DRE linha 70):
  emRegra, pessoaRegra, chaveNome, listaVendedores, vendasComercial,
  relatorioComercial, comissaoEfetiva, configComercial, calcularOrcado,
  salvarMetas, salvarRegra, excluirRegra, itensDreBonus, paramsComercial,
  LEGADO, TIPOS_COMERCIAL: TIPOS,
};
