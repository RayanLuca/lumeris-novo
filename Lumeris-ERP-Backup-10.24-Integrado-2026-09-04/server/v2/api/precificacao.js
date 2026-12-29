"use strict";
// Precificação de projetos de instalação e orçamentos salvos: porte fiel de
// fin/Precificacao.java + fin/PropostaConfig.java (contrato JSON idêntico,
// markup divisor, arredondamento HALF_EVEN sobre o valor binário exato).
// Preço = (custos diretos − t·kit) ÷ (1 − comissão − t − margem), tudo em %
// do preço de venda; imposto incide sobre (venda − kit). O servidor sempre
// recalcula ao salvar.
//
// Ganchos (mesmo padrão seguro do Java sem o bloco ligado):
//  - comercial.js (paralelo): require preguiçoso dentro das funções; usa
//    aliquotaHoje(params) e carregarRegras() se existirem. Sem o módulo,
//    fallback fiel ao Java: regra vigente de params._regras_com (lista) ou,
//    sem regra vigente, comissao_aliquota dos params.
//  - motor da DRE (fin/MotorDre.java): o custo fixo trimestral precisa de
//    coletar/consolidar/series do bloco Relatórios. indicadores.js tem esse
//    motor, mas hoje só exporta rotaIndicadores; aqui o require é preguiçoso
//    e aceita loadAll/collect|coletar/consolidar/seriesFromLines|series se
//    forem exportados. Sem eles, vale o padrão do MotorDre.java (DRE vazia,
//    custo fixo 0%) — ver limites no relatório da fase.
//  - fin/Projetos.java (empresaDe/calcInstalacao, p/ histórico R$/Wp e
//    margem real do orçamento ligado) portado localmente abaixo, fiel.
const { query, one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { paramsGet } = require("./cadastros");
const {
  truthy, ou, s, str, toInt, idDaRota, parseDate, somarDias, hojeIso,
  normEmpresa, asList, asMap,
} = require("./_util");

const EMPRESAS = ["ILUMINAR", "LUMERIS"];
const GERACAO_KWH_KWP_MES = 105;
const GREENER_RWP = 2.84;
const LUCRO_BLOQUEIO = 0.12, LUCRO_ATENCAO = 0.15, LUCRO_PADRAO = 0.15;
const DESLOC_KM = 0.95, ART_PADRAO = 109.0;
const FORMAS = {
  avista: "À vista / PIX / boleto",
  financiamento: "Financiamento (o banco cobra do cliente)",
  cartao: "Cartão (taxa repassada ao cliente)",
};
const STATUS = ["ABERTO", "FECHADO", "PERDIDO"];
const OPCOES = ["essencial", "completa", "premium"];
const ADICIONAIS = {
  monitoramento: "Monitoramento (12 meses)",
  seguro: "Seguro (12 meses)",
  preventiva: "Manutenção preventiva (12 meses)",
};
const INCLUI = {
  essencial: [],
  completa: ["monitoramento"],
  premium: ["monitoramento", "seguro", "preventiva"],
};
const VALIDADE_PADRAO = 3;
const FORMAS_CLIENTE = { avista: "à vista, PIX ou boleto", financiamento: "financiamento", cartao: "cartão de crédito" };
const NOMES_OPCAO = {
  essencial: ["Essencial", "Sistema fotovoltaico instalado"],
  completa: ["Completa", "Sistema + monitoramento"],
  premium: ["Premium", "Sistema + monitoramento + seguro + manutenção preventiva"],
};
const INST_COD = [20, 21, 22, 23, 24, 25, 26, 27, 62, 73]; // MotorDre.INST_COD

// ------------------------------------------------------------------ Py.java
// num/numOrNone fiéis (o _util.num aceita "1.2.3" via Number e difere em
// textos inválidos); round HALF_EVEN exato igual ao de indicadores.js.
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
const num = (x) => { const v = numOrNoneComVirgula(x); return v === null ? 0 : v; };
function numOrNone(x) {
  if (x === null || x === undefined || x === "") return null;
  let v;
  if (typeof x === "boolean") v = x ? 1 : 0;
  else if (typeof x === "number") v = x;
  else v = pyFloat(String(x));
  return v === null || Number.isNaN(v) || !Number.isFinite(v) ? null : v;
}
// Py.toFloat: lança (ValueError -> 400) se não for número.
function toFloat(x) {
  if (x === null || x === undefined) {
    throw new ApiError("float() argument must be a string or a real number, not 'NoneType'");
  }
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "number") return x;
  const v = pyFloat(String(x));
  if (v === null) throw new ApiError(`could not convert string to float: '${x}'`);
  return v;
}
function inteiroEscalado(x, n) {
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const bits = buf.getBigUint64(0);
  const sinal = (bits >> 63n) === 1n ? -1n : 1n;
  const exp = Number((bits >> 52n) & 0x7ffn);
  let mant = bits & ((1n << 52n) - 1n);
  let e;
  if (exp === 0) { e = -1074; } else { mant |= 1n << 52n; e = exp - 1075; }
  let numer = mant * 10n ** BigInt(Math.max(n, 0));
  let denom = 10n ** BigInt(Math.max(-n, 0));
  if (e >= 0) numer <<= BigInt(e); else denom <<= BigInt(-e);
  let q = numer / denom;
  const r = numer % denom;
  const dobro = r * 2n;
  if (dobro > denom || (dobro === denom && q % 2n === 1n)) q += 1n;
  return sinal * q;
}
function round(x, n) {
  if (Number.isNaN(x) || !Number.isFinite(x)) return x;
  if (x === 0) return x;
  const r = Number(inteiroEscalado(x, n)) / 10 ** n;
  return r === 0 && x < 0 ? -0 : r;
}
const round2 = (x) => round(x, 2);
// Py.fmt: f"{x:.Nf}" HALF_EVEN exato.
function fmt(x, casas) {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  const q = inteiroEscalado(x, casas);
  const neg = q < 0n || (q === 0n && x < 0) || (x === 0 && 1 / x < 0);
  let dig = (q < 0n ? -q : q).toString().padStart(casas + 1, "0");
  if (casas > 0) dig = `${dig.slice(0, -casas)}.${dig.slice(-casas)}`;
  return (neg ? "-" : "") + dig;
}
const safeDiv = (a, b) =>
  (b === null || b === undefined || b === 0 || a === null || a === undefined ? null : a / b);
const em = (lista, x) => x !== null && x !== undefined && lista.includes(x); // Fin.em
const tab = (data, t) => asList(data[t]);

// Json.ler / Json.mapa do Java: texto inválido vira "JSON inválido" (400).
function jsonLer(texto) {
  try { return JSON.parse(texto); } catch { throw new ApiError("JSON inválido"); }
}
function jsonMapa(texto, padrao) {
  const t = truthy(texto) ? str(texto) : padrao;
  return asMap(jsonLer(t));
}
function agoraTxt() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ------------------------------------------------- fin/PropostaConfig.java
const CHAVE_CFG = "proposta_config";
// campo -> [nome, padrão, mínimo, máximo], na ordem do Java.
const CAMPOS_CFG = {
  fator_geracao: ["Fator de geração (kWh/kWp por mês)", 105.0, 1.0, 400.0],
  desloc_km: ["Deslocamento — valor por km (R$)", 0.95, 0.0, 1000.0],
  km_sorocaba: ["Deslocamento — km em Sorocaba", 50.0, 0.0, 10000.0],
  km_perto: ["Deslocamento — km em Votorantim, Itu, Iperó e Salto de Pirapora", 100.0, 0.0, 10000.0],
  km_longe: ["Deslocamento — km em Ibiúna, Piedade e outras cidades", 200.0, 0.0, 10000.0],
  art: ["ART por proposta (R$)", 109.0, 0.0, 100000.0],
  material_p: ["Material tipo A — inversor até 8 kW (R$)", 550.0, 0.0, 1000000.0],
  material_m: ["Material tipo B — inversor de 8 a 26 kW (R$)", 1455.0, 0.0, 1000000.0],
  material_g: ["Material tipo C — inversor acima de 26 kW (R$)", 6100.0, 0.0, 1000000.0],
  custos_extras: ["Custos extras por proposta (R$)", 0.0, 0.0, 1000000.0],
  lucro_bloqueio: ["Lucro líquido mínimo — abaixo bloqueia (%)", 0.12, 0.0, 0.9],
  lucro_atencao: ["Lucro líquido de atenção (%)", 0.15, 0.0, 0.9],
  lucro_padrao: ["Lucro líquido padrão da proposta (%)", 0.15, 0.0, 0.9],
};
async function cfgValores(ctxDb) {
  const db = ctxDb || { one };
  const r = await db.one("SELECT valor FROM params WHERE chave=$1", [CHAVE_CFG]);
  const salvo = jsonMapa(r ? r.valor : null, "{}");
  const out = {};
  for (const [k, campo] of Object.entries(CAMPOS_CFG)) {
    const v = salvo[k];
    out[k] = typeof v === "number" ? v : campo[1];
  }
  return out;
}
const cfgDe = (cfg, k, padrao) => (cfg && cfg[k] !== null && cfg[k] !== undefined ? cfg[k] : padrao);

async function configLer(p) {
  const campos = {};
  for (const [k, campo] of Object.entries(CAMPOS_CFG)) campos[k] = { nome: campo[0], padrao: campo[1] };
  return {
    valores: await cfgValores(),
    campos,
    outros: {
      margem_minima: num(p.margem_minima),
      custo_interno_modulo: num(p.custo_interno_modulo),
      valor_modulo_terceirizado: num(p.valor_modulo_terceirizado),
      iss_aliquota: num(p.iss_aliquota),
      comissao: await aliquotaHoje(p),
    },
  };
}
async function configSalvar(d0, quem, ip) {
  const d = asMap(d0);
  return transacao(async (ctx) => {
    const antes = await cfgValores(ctx);
    const novo = { ...antes };
    for (const [k, campo] of Object.entries(CAMPOS_CFG)) {
      if (!(k in d)) continue;
      const v = d[k];
      let n;
      try {
        n = v === null || v === "" ? campo[1] : toFloat(typeof v === "string" ? v.replace(",", ".") : v);
      } catch { throw new ApiError(`${campo[0]}: número inválido.`); }
      if (Number.isNaN(n) || !Number.isFinite(n) || n < campo[2] || n > campo[3]) {
        throw new ApiError(`${campo[0]}: valor fora do permitido.`);
      }
      novo[k] = n;
    }
    if (novo.lucro_atencao < novo.lucro_bloqueio) {
      throw new ApiError("O lucro de atenção não pode ser menor que o lucro mínimo (bloqueio).");
    }
    await ctx.query(
      "INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=excluded.valor",
      [CHAVE_CFG, JSON.stringify(novo)]
    );
    // Trilha.registrar do Java: só o que mudou; sem mudança, não grava.
    const a = {}, dep = {};
    for (const k of new Set([...Object.keys(antes), ...Object.keys(novo)])) {
      const va = antes[k] === undefined ? null : antes[k];
      const vd = novo[k] === undefined ? null : novo[k];
      if (va !== vd) { a[k] = va; dep[k] = vd; }
    }
    if (Object.keys(a).length > 0) {
      const agora = new Date(), p2 = (n) => String(n).padStart(2, "0");
      const quando = `${agora.getFullYear()}-${p2(agora.getMonth() + 1)}-${p2(agora.getDate())}T${p2(agora.getHours())}:${p2(agora.getMinutes())}:${p2(agora.getSeconds())}`;
      await ctx.query(
        "INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [quando, quem || null, ip || null, "alterar", "params", CHAVE_CFG, JSON.stringify(a), JSON.stringify(dep)]
      );
    }
    return novo;
  });
}

// ------------------------------------------- comercial (gancho preguiçoso)
function moduloOpcional(nome) {
  try { return require(nome); } catch (e) {
    if (e && e.code === "MODULE_NOT_FOUND" && String(e.message).includes(`Cannot find module '${nome}'`)) return null;
    throw e;
  }
}
// ComercialRegras.em + aliquotaHoje, fiéis, sobre params._regras_com.
function aliquotaHojeLocal(p) {
  const regras = Array.isArray(p._regras_com) ? p._regras_com : [];
  const hoje = hojeIso();
  let atual = null;
  for (const r of regras) {
    if (s(asMap(r).inicio) <= hoje) atual = asMap(r);
    else break;
  }
  return atual ? toFloat(ou(atual.comissao_padrao, 0)) : toFloat(ou(p.comissao_aliquota, 0));
}
async function aliquotaHoje(p) {
  const com = moduloOpcional("./comercial");
  if (com && typeof com.aliquotaHoje === "function") {
    const v = await com.aliquotaHoje(p);
    if (v !== null && v !== undefined) return toFloat(v);
  }
  return aliquotaHojeLocal(p);
}
// Params com _regras_com: paramsGet traz {} hoje e a lista quando o comercial
// ligar; se ainda vier vazio e comercial.carregarRegras existir, carrega.
async function carregarParams() {
  const p = await paramsGet();
  if (!Array.isArray(p._regras_com) || p._regras_com.length === 0) {
    try {
      const com = moduloOpcional("./comercial");
      if (com && typeof com.carregarRegras === "function") {
        const regras = await com.carregarRegras();
        if (Array.isArray(regras)) p._regras_com = regras;
      }
    } catch { /* sem regras: fallback do Java */ }
  }
  return p;
}

// ------------------------------------------------------- fin/Projetos.java
function empresaDe(r, p, tabela) {
  const chave = tabela === "continua" || tabela === "seguros" ? "empresa_padrao_abas" : "empresa_conta_azul";
  return normEmpresa(r.empresa, normEmpresa(ou(p[chave], p.empresa_conta_azul)));
}
const simplesProj = (r, p, tabela) =>
  Array.isArray(p._simples) && p._simples.includes(empresaDe(r, p, tabela));
function nfEmitida(tabela, r) {
  const t = s(r.status_nf).trim().toUpperCase();
  if (tabela === "continua") return !(t.startsWith("NÃO") || t.startsWith("NAO"));
  return t === "EMITIDA";
}
function valorNfInstalacao(r) {
  const manual = numOrNone(r.valor_nf);
  return manual !== null ? manual : Math.max(num(r.venda_valor) - num(r.compra_kit), 0);
}
function impostosInstalacao(r, p) {
  const smp = simplesProj(r, p, "instalacao");
  const aliqVenda = num(asMap(p._pis)[empresaDe(r, p, "instalacao")]);
  let reais = null;
  if (r.id !== null && r.id !== undefined && r.id !== "" && p._notas && typeof p._notas === "object") {
    const x = p._notas[`instalacao:${Math.trunc(num(r.id))}`];
    if (x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).length > 0) reais = x;
  }
  if (reais) {
    return { base: reais.base === undefined ? null : reais.base, iss: smp ? 0 : reais.iss, venda: num(reais.base) * aliqVenda };
  }
  const emitida = nfEmitida("instalacao", r);
  const sim = s(r.simular_impostos);
  const simulado = !emitida && (sim === "1" || sim === "1.0" || sim === "True" || r.simular_impostos === 1);
  const base = emitida || simulado ? valorNfInstalacao(r) : 0;
  return { base, iss: smp ? 0 : base * num(p.iss_aliquota), venda: base * aliqVenda };
}
function instalacaoEfetiva(r, p) {
  const manual = numOrNone(r.instalacao);
  if (manual !== null) return manual;
  const mod = num(r.modulos);
  if (mod <= 0) return 0;
  const eq = s(r.equipe);
  if (eq.toLowerCase().startsWith("terc")) return mod * num(p.valor_modulo_terceirizado);
  if (eq.trim().toLowerCase().startsWith("mist")) return 0;
  if (num(r.mao_obra) > 0) return 0;
  return mod * num(p.custo_interno_modulo);
}
function chaveNome(nome) {
  const t = s(nome).normalize("NFKD").replace(/[^\x00-\x7F]/g, "").toUpperCase();
  return t.trim().split(/\s+/).filter(Boolean).join(" ");
}
// ComercialRegras.aliquota (por vendedor/data) p/ a comissão do projeto real.
function aliquotaComissao(regras, p, vendedor, dataVenda) {
  const d = parseDate(dataVenda);
  let regra = null;
  if (d !== null) {
    for (const r0 of regras) {
      const r = asMap(r0);
      if (s(r.inicio) <= d) regra = r;
      else break;
    }
  }
  if (!regra) return toFloat(ou(p.comissao_aliquota, 0));
  const k = chaveNome(vendedor);
  let pessoa = null;
  for (const x0 of asList(ou(regra.pessoas, []))) {
    const x = asMap(x0);
    if (chaveNome(x.nome) === k) { pessoa = x; break; }
  }
  return toFloat(pessoa && pessoa.comissao !== null && pessoa.comissao !== undefined
    ? pessoa.comissao : ou(regra.comissao_padrao, 0));
}
function comissaoEfetiva(r, p) {
  const manual = numOrNone(r.comissao);
  if (manual !== null) return manual;
  let dv = r.inicio;
  if (!truthy(dv)) dv = null;
  const regras = Array.isArray(p._regras_com) ? p._regras_com : [];
  return num(r.venda_valor) * aliquotaComissao(regras, p, r.vendedor, dv);
}
// Só margem/resultado interessam aqui (orçado × real), mas o cálculo é o
// calcInstalacao inteiro do Java, centavo a centavo.
function calcInstalacao(r, p) {
  const venda = num(r.venda_valor);
  const imp = impostosInstalacao(r, p);
  const iss = num(imp.iss);
  const inst = instalacaoEfetiva(r, p);
  const comissao = comissaoEfetiva(r, p);
  const custoBruto = num(r.compra_kit) + inst + num(r.material) + num(r.material_externo) + num(r.art)
    + iss + comissao + num(r.mao_obra) + num(r.bonificacao);
  const custoTotal = custoBruto - num(r.repasse_valor);
  const lucro = venda - custoTotal;
  const res = lucro - num(imp.venda);
  return { resultado: round2(res), margem: safeDiv(res, venda) };
}

// ------------------------------------------------------------ carga (MotorDre)
// Motor da DRE se indicadores.js exportar; senão null (padrão MotorDre.java).
function motorDre() {
  const ind = moduloOpcional("./indicadores");
  if (!ind) return null;
  const coletar = ind.coletar || ind.collect;
  const series = ind.series || ind.seriesFromLines;
  if (typeof coletar !== "function" || typeof ind.consolidar !== "function" || typeof series !== "function") return null;
  return { coletar, consolidar: ind.consolidar, series, loadAll: ind.loadAll || ind.carregar };
}
// MotorDre.carregar: {p, data}; sem motor, carregarPadrao (tabelas cruas).
async function carregar(p0) {
  const p = p0 || (await carregarParams());
  const motor = motorDre();
  if (motor && typeof motor.loadAll === "function") {
    const carga = await motor.loadAll(p);
    if (carga && carga.data) return { p: carga.p || p, data: carga.data, motor };
  }
  const data = {};
  for (const t of ["instalacao", "manutencao", "continua", "seguros", "custos", "operacional"]) {
    data[t] = await all(`SELECT * FROM ${t}`);
  }
  data.plano = await all("SELECT * FROM plano_contas ORDER BY codigo");
  return { p, data, motor };
}

// ------------------------------------------------- custo fixo (DRE, trimestre)
const mesAntes = (a, m) => (m === 1 ? [a - 1, 12] : [a, m - 1]);
const cmpMes = (a1, m1, a2, m2) => (a1 !== a2 ? a1 - a2 : m1 - m2);

function serieMeses(p, data, motor, ate, n) {
  const cods = [];
  for (const c of tab(data, "plano")) {
    const cod = toInt(c.codigo);
    if (c.natureza === "Fixo" && !INST_COD.includes(cod)) cods.push(cod);
  }
  const meses = [];
  let am = ate;
  for (let i = 0; i < n; i++) { meses.push(am); am = mesAntes(am[0], am[1]); }
  meses.reverse();
  const porAno = new Map();
  const out = [];
  for (const [a, m] of meses) {
    if (!porAno.has(a)) {
      let lines = {}, series = { rb: Array(12).fill(0) };
      if (motor) {
        const col = motor.coletar(p, data, a);
        const L = (col && col.L) || col || {};
        const cons = motor.consolidar(L, "TOTAL");
        lines = (cons && cons.lines) || cons || {};
        series = motor.series(lines, tab(data, "plano")) || series;
      }
      porAno.set(a, { lines, series });
    }
    const { lines, series } = porAno.get(a);
    let f = 0;
    for (const c of cods) if (lines[c]) f += lines[c][m - 1];
    const rb = asList(series.rb);
    out.push([a, m, f, rb.length >= m ? rb[m - 1] : 0]);
  }
  return out;
}
function janela(serie, inicio, fim) {
  if (!inicio) return [];
  const l = serie.filter(([a, m]) => cmpMes(a, m, inicio[0], inicio[1]) >= 0 && cmpMes(a, m, fim[0], fim[1]) <= 0);
  return l.length > 12 ? l.slice(l.length - 12) : l;
}
function fixoTrimestral(p, data, motor, hoje) {
  const h = hoje || hojeIso();
  const ano = +h.slice(0, 4), mes = +h.slice(5, 7);
  const ultimoFechado = mesAntes(ano, mes);
  const serie = serieMeses(p, data, motor, ultimoFechado, 24);
  let maior = 0;
  for (const x of serie) maior = Math.max(maior, x[2]);
  let inicio = null;
  for (const x of serie) {
    if (maior > 0 && x[2] >= 0.2 * maior) { inicio = [x[0], x[1]]; break; }
  }
  const iniTri = Math.floor((mes - 1) / 3) * 3 + 1;
  const fimTri = mesAntes(ano, iniTri);
  const prox = `${ano + (iniTri === 10 ? 1 : 0)}-${String(iniTri === 10 ? 1 : iniTri + 3).padStart(2, "0")}-01`;
  let meses = janela(serie, inicio, fimTri);
  let regra = "trimestre";
  if (meses.length < 3) { meses = janela(serie, inicio, ultimoFechado); regra = "parcial"; }
  let fixos = 0, receita = 0;
  for (const x of meses) { fixos += x[2]; receita += x[3]; }
  const pct = safeDiv(fixos, receita);
  const rotulo = (x) => `${String(x[1]).padStart(2, "0")}/${x[0]}`;
  return {
    pct: pct === null || pct === 0 ? 0 : pct,
    fixos: round2(fixos), receita: round2(receita), n: meses.length,
    de: meses.length ? rotulo(meses[0]) : "",
    ate: meses.length ? rotulo(meses[meses.length - 1]) : "",
    regra, proxima_revisao: prox,
  };
}

// ------------------------------------------------- referências tiradas dos dados
function mediana(v) {
  const n = v.length;
  return n % 2 === 1 ? v[Math.floor(n / 2)] : (v[n / 2 - 1] + v[n / 2]) / 2;
}
function quartis(v0) {
  if (v0.length === 0) return { n: 0, mediana: null, p25: null, p75: null };
  const v = [...v0].sort((a, b) => a - b);
  const ld = v.length;
  if (ld < 4) return { n: ld, mediana: mediana(v), p25: v[0], p75: v[ld - 1] };
  const q = [0, 0, 0];
  const m = ld + 1;
  for (let i = 1; i < 4; i++) {
    let j = Math.floor((i * m) / 4);
    j = j < 1 ? 1 : Math.min(j, ld - 1);
    const delta = i * m - j * 4;
    q[i - 1] = (v[j - 1] * (4 - delta) + v[j] * delta) / 4;
  }
  return { n: ld, mediana: q[1], p25: q[0], p75: q[2] };
}
async function historicoRwp(p, data, empresa) {
  const wp = num(p.wp_modulo);
  const hoje = hojeIso();
  const limite = `${+hoje.slice(0, 4) - 2}-${hoje.slice(5, 7)}-01`;
  const v = [];
  const ligados = new Set();
  const rows = await all(
    "SELECT resultado, projeto_id, atualizado_em FROM precificacoes WHERE status='FECHADO' AND empresa=$1",
    [empresa]
  );
  for (const r of rows) {
    if (truthy(r.projeto_id)) ligados.add(toInt(r.projeto_id));
    const at = s(r.atualizado_em);
    if (at.slice(0, 10) < limite) continue;
    try {
      const res = jsonMapa(r.resultado, "{}");
      if (num(res.wp_total) > 0) {
        if (!("sugerido" in res)) continue;
        const sug = asMap(res.sugerido);
        if (!("preco" in sug)) continue;
        v.push(num(sug.preco) / num(res.wp_total));
      }
    } catch { /* resultado ilegível: ignora */ }
  }
  if (wp > 0) {
    for (const r of tab(data, "instalacao")) {
      const venda = num(r.venda_valor), mod = num(r.modulos);
      if (venda <= 0 || mod <= 0 || ligados.has(toInt(r.id)) || empresaDe(r, p, null) !== empresa) continue;
      let d = parseDate(r.inicio);
      if (d === null) d = parseDate(r.data_conclusao);
      if (d !== null && d < limite) continue;
      v.push(venda / (mod * wp));
    }
  }
  const out = quartis(v);
  out.wp_modulo = wp;
  return out;
}
function med(xs0) {
  const xs = xs0.filter((x) => x > 0).sort((a, b) => a - b);
  return xs.length === 0 ? 0 : round2(mediana(xs));
}
function adicionaisHistorico(data) {
  const out = {};
  for (const [chave, prefixos] of [["monitoramento", ["IMS"]], ["seguro", ["ISS", "LSS"]]]) { // ISS antigo = LSS
    const vendas = [], custos = [];
    for (const r of tab(data, "seguros")) {
      if (prefixos.some((prefixo) => s(r.numero).trim().toUpperCase().startsWith(prefixo))) {
        vendas.push(num(r.valor));
        custos.push(num(r.seguradora));
      }
    }
    out[chave] = { venda: med(vendas), custo: med(custos) };
  }
  const vendas = [], custos = [];
  for (const r of tab(data, "continua")) {
    vendas.push(num(r.venda_valor));
    custos.push(num(r.instalacao) + num(r.material) + num(r.material_externo) + num(r.art));
  }
  out.preventiva = { venda: round2(med(vendas) * 12), custo: round2(med(custos) * 12) };
  return out;
}
async function ultimo() {
  const r = await one("SELECT entrada FROM precificacoes ORDER BY id DESC LIMIT 1");
  try { return r ? asMap(jsonLer(str(r.entrada))) : {}; } catch { return {}; }
}
function stripChars(texto, chars) {
  let i = 0, j = texto.length;
  while (i < j && chars.includes(texto[i])) i++;
  while (j > i && chars.includes(texto[j - 1])) j--;
  return texto.slice(i, j);
}
async function base(ctx) {
  const { p, data, motor, cfg } = ctx;
  const ult = await ultimo();
  const adicUlt = asMap(ult.adicionais);
  const adic = {};
  for (const k of Object.keys(ADICIONAIS)) {
    const a = asMap(ou(adicUlt[k], {}));
    adic[k] = { venda: num(a.venda), custo: num(a.custo) };
  }
  const lucro = ult.lucro_pct !== null && ult.lucro_pct !== undefined && ult.lucro_pct !== ""
    ? num(ult.lucro_pct) : cfgDe(cfg, "lucro_padrao", LUCRO_PADRAO);
  const tarifa = num(ult.tarifa);
  const payback = num(ult.payback_max);
  const validade = num(ult.validade_dias);
  const inst = [...tab(data, "instalacao")].sort((x, y) => toInt(y.id) - toInt(x.id));
  const projetos = inst.map((r) => ({
    id: r.id === undefined ? null : r.id,
    rotulo: stripChars(`${s(r.id_projeto)} · ${s(r.cliente)}`, " ·"),
  }));
  return {
    empresas: [...EMPRESAS],
    empresa: em(EMPRESAS, ult.empresa) ? ult.empresa : EMPRESAS[EMPRESAS.length - 1],
    fixo: fixoTrimestral(p, data, motor, null),
    formas: { ...FORMAS },
    travas: { bloqueio: cfgDe(cfg, "lucro_bloqueio", LUCRO_BLOQUEIO), atencao: cfgDe(cfg, "lucro_atencao", LUCRO_ATENCAO) },
    padrao: {
      wp: num(p.wp_modulo),
      equipe: ou(ult.equipe, "Terceirizada"),
      lucro_pct: lucro,
      tarifa: tarifa !== 0 ? tarifa : 0.95,
      payback_max: payback !== 0 ? payback : 5,
      taxa_cartao: num(ult.taxa_cartao),
      validade_dias: validade !== 0 ? Math.trunc(validade) : VALIDADE_PADRAO,
      adicionais: adic,
    },
    adicionais_nomes: { ...ADICIONAIS },
    adicionais_historico: adicionaisHistorico(data),
    projetos,
    orcamentos: await listar(ctx),
  };
}
function taxas(p, empresa) {
  const smp = asList(p._simples).includes(empresa);
  const venda = num(asMap(p._pis)[empresa]);
  const iss = smp ? 0 : num(p.iss_aliquota);
  return { simples: smp, iss, venda, total: iss + venda };
}
function materialFaixa(cfg, inversorKw) {
  if (inversorKw < 8) return [cfgDe(cfg, "material_p", 550.0), "A"];
  if (inversorKw < 26) return [cfgDe(cfg, "material_m", 1455.0), "B"];
  return [cfgDe(cfg, "material_g", 6100.0), "C"];
}
// Deslocamento (28/12/2026): km fixo pela cidade do cliente, a partir da Lumeris em Sorocaba.
const CIDADES_PERTO = ["votorantim", "itu", "ipero", "salto de pirapora"];
function kmDaCidade(cfg, cidade) {
  const c = s(cidade).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/\s*[-/,(]\s*sp\)?\s*$/, "").replace(/\s+/g, " ").trim();
  if (!/[a-z]/.test(c)) return null;   // vazio ou CEP ainda não trocado pela cidade
  if (c === "sorocaba") return cfgDe(cfg, "km_sorocaba", 50);
  return CIDADES_PERTO.includes(c) ? cfgDe(cfg, "km_perto", 100) : cfgDe(cfg, "km_longe", 200);
}
// Cidade informada na proposta ou, sem ela, a do cadastro do cliente (só com o nome igual e uma cidade só).
async function cidadeDoCliente(e) {
  const dita = s(e.cidade).trim();
  if (dita !== "") return dita;
  const nome = s(e.cliente).trim();
  if (nome.length < 3) return "";
  const achadas = new Map();
  for (const r of await all("SELECT dados FROM fiscal_tomadores WHERE upper(trim(nome))=upper($1) LIMIT 20", [nome])) {
    let d = {};
    try { d = jsonMapa(r.dados, "{}"); } catch { /* cadastro ilegível */ }
    const m = s(d.municipio || d.cidade).trim();
    if (m !== "") achadas.set(m.toLowerCase(), m);
  }
  return achadas.size === 1 ? [...achadas.values()][0] : "";
}

// ------------------------------------------------------------------ cálculo
function precoPara(margem, D, K, c, t) {
  const den = 1 - c - t - margem;
  if (den <= 0) return null;
  return Math.max((D - t * K) / den, 0);
}
function trava(cfg, lucro) {
  if (lucro === null) return "";
  return lucro < cfgDe(cfg, "lucro_bloqueio", LUCRO_BLOQUEIO) - 1e-6 ? "BLOQUEADO"
    : lucro < cfgDe(cfg, "lucro_atencao", LUCRO_ATENCAO) - 1e-6 ? "ATENCAO" : "OK";
}
function resultado(cfg, P, D, K, c, t, fixo) {
  const imposto = t * Math.max(P - K, 0);
  const comissao = c * P;
  const res = P - D - comissao - imposto;
  const margem = safeDiv(res, P);
  const liq = margem === null ? null : margem - fixo;
  return {
    preco: round2(P), imposto: round2(imposto), comissao: round2(comissao),
    custo_fixo: round2(fixo * P), resultado: round2(res), margem,
    lucro_liquido: liq, lucro_reais: round2(res - fixo * P), trava: trava(cfg, liq),
  };
}
async function contexto() {
  const cfg = await cfgValores();
  const { p, data, motor } = await carregar();
  return { p, data, motor, cfg };
}
async function calcularInterno(e0, ctx) {
  const e = asMap(e0);
  const { p, data, motor, cfg } = ctx;
  const empresa = s(e.empresa).toUpperCase();
  if (!EMPRESAS.includes(empresa)) throw new ApiError("Escolha a empresa do orçamento.");
  const mod = num(e.modulos);
  let wp = num(e.wp);
  if (wp === 0) wp = num(p.wp_modulo);
  if (mod <= 0 || wp <= 0) throw new ApiError("Informe o número de módulos e a potência do módulo (Wp).");
  const kwp = (mod * wp) / 1000;
  const terc = str(ou(e.equipe, "Terceirizada")).toLowerCase().startsWith("terc");
  const inst0 = numOrNone(e.instalacao);
  const inst = inst0 !== null ? inst0
    : mod * num(p[terc ? "valor_modulo_terceirizado" : "custo_interno_modulo"]);
  let invKw = num(e.inversor_kw);
  if (invKw === 0) invKw = kwp;
  const [matAuto, faixa] = materialFaixa(cfg, invKw);
  const material = numOrNone(e.material);
  const cidade = await cidadeDoCliente(e);
  const kmManual = numOrNone(e.km), kmAuto = kmDaCidade(cfg, cidade);
  const km = kmManual !== null ? kmManual : num(kmAuto);
  if (km < 0) throw new ApiError("Distância não pode ser negativa.");
  const kit = num(e.kit);
  const artManual = numOrNone(e.art);
  // Custos diretos = kit + instalação, e a instalação soma instalador + material + ART + deslocamento.
  // Material externo saiu da conta (28/12/2026).
  const custos = {
    kit,
    instalacao: inst,
    material: material === null ? matAuto : material,
    art: artManual !== null ? artManual : cfgDe(cfg, "art", ART_PADRAO),
    deslocamento: cfgDe(cfg, "desloc_km", DESLOC_KM) * km,
  };
  if (cfgDe(cfg, "custos_extras", 0) > 0) custos.extras = cfgDe(cfg, "custos_extras", 0);
  let D = 0;
  for (const v of Object.values(custos)) if (v < 0) throw new ApiError("Custo não pode ser negativo.");
  for (const v of Object.values(custos)) D += v;
  if (kit <= 0) throw new ApiError("Informe o custo do kit.");
  const tx = taxas(p, empresa);
  const t = tx.total;
  const padraoCom = await aliquotaHoje(p);
  const c = e.comissao_pct !== null && e.comissao_pct !== undefined && e.comissao_pct !== ""
    ? num(e.comissao_pct) : padraoCom;
  const fx = fixoTrimestral(p, data, motor, null);
  const fixo = fx.pct;
  const lucro = e.lucro_pct !== null && e.lucro_pct !== undefined && e.lucro_pct !== ""
    ? num(e.lucro_pct) : cfgDe(cfg, "lucro_padrao", LUCRO_PADRAO);
  const mm = num(p.margem_minima);
  for (const [nome, v] of [["Comissão", c], ["Lucro", lucro]]) {
    if (!(v >= 0 && v < 1)) throw new ApiError(`${nome}: informe uma porcentagem entre 0 e 100.`);
  }
  const forma = Object.prototype.hasOwnProperty.call(FORMAS, s(e.forma)) && typeof e.forma === "string" ? e.forma : "avista";
  const taxaCartao = forma === "cartao" ? num(e.taxa_cartao) : 0;
  if (!(taxaCartao >= 0 && taxaCartao < 0.5)) {
    throw new ApiError("Taxa do cartão: informe uma porcentagem entre 0 e 50.");
  }
  const margemPiso = Math.max(mm, fixo + cfgDe(cfg, "lucro_bloqueio", LUCRO_BLOQUEIO));
  const pPiso = precoPara(margemPiso, D, kit, c, t);
  const pAlvo = precoPara(fixo + lucro, D, kit, c, t);
  if (pPiso === null || pAlvo === null) {
    throw new ApiError("Comissão + impostos + custo fixo + lucro passam de 100% da venda: não existe preço que feche a conta.");
  }
  const sugerido = Math.max(pPiso, pAlvo);
  const noCartao = (P) => (forma !== "cartao" || taxaCartao === 0
    ? round2(P) : round2((P * (1 - t)) / (1 - taxaCartao - t)));

  const fator = cfgDe(cfg, "fator_geracao", GERACAO_KWH_KWP_MES);
  const geracao = kwp * fator;
  let tarifa = num(e.tarifa);
  if (tarifa === 0) tarifa = 0.95;
  const econAno = geracao * tarifa * 12;
  const pbm = num(e.payback_max);
  const paybackMax = pbm !== 0 ? pbm : 5;
  const teto = econAno * (pbm !== 0 ? pbm : 5);
  const hist = await historicoRwp(p, data, empresa);
  const ref = (P) => {
    const r = resultado(cfg, P, D, kit, c, t, fixo);
    r.payback = safeDiv(P, econAno);
    r.rwp = P / (mod * wp);
    r.preco_cliente = noCartao(P);
    return r;
  };
  const adic = {};
  const adicE = asMap(ou(e.adicionais, {}));
  for (const k of Object.keys(ADICIONAIS)) {
    const a = asMap(ou(adicE[k], {}));
    const x = { venda: num(a.venda), custo: num(a.custo) };
    adic[k] = x;
    if (x.venda < 0 || x.custo < 0) throw new ApiError("Valor do adicional não pode ser negativo.");
  }
  const baseSis = resultado(cfg, sugerido, D, kit, c, t, fixo);
  const opcoes = {};
  for (const o of OPCOES) {
    let extraV = 0, extraC = 0;
    for (const k of INCLUI[o]) { extraV += adic[k].venda; extraC += adic[k].custo; }
    const preco = sugerido + extraV;
    const res = baseSis.resultado + extraV - extraC - t * extraV - c * extraV;
    const margem = safeDiv(res, preco);
    const liq = margem === null ? null : margem - fixo;
    opcoes[o] = {
      preco: round2(preco), preco_cliente: noCartao(preco), inclui: [...INCLUI[o]],
      resultado: round2(res), margem, lucro_liquido: liq,
      lucro_reais: round2(res - fixo * preco), trava: trava(cfg, liq),
      payback: safeDiv(preco, econAno),
    };
  }
  const umPct = 0.01 * sugerido * (1 - c - t - fixo);
  const descontoMax = sugerido !== 0 ? Math.max(1 - pPiso / sugerido, 0) : 0;
  const custosR = {};
  for (const [k, v] of Object.entries(custos)) custosR[k] = round2(v);
  const mercado = { ...hist };
  mercado.preco_mediana = hist.mediana !== null && num(hist.mediana) !== 0
    ? round2(num(hist.mediana) * mod * wp) : null;
  mercado.greener_rwp = GREENER_RWP;
  mercado.preco_greener = round2(GREENER_RWP * mod * wp);
  const semAdic = Object.values(adic).every((a) => a.venda === 0);
  const calculado = {
    empresa,
    kwp: round(kwp, 2),
    wp_total: round(mod * wp, 0),
    custos: custosR,
    custo_direto: round2(D),
    instalacao_total: round2(D - kit),
    instalador: { modulos: mod, valor: num(p[terc ? "valor_modulo_terceirizado" : "custo_interno_modulo"]), auto: inst0 === null },
    art_auto: artManual === null,
    deslocamento: { cidade, km, valor_km: cfgDe(cfg, "desloc_km", DESLOC_KM), auto: kmManual === null, sem_cidade: kmManual === null && kmAuto === null },
    material_faixa: faixa,
    material_auto: material === null,
    inversor_kw: invKw,
    taxas: tx,
    comissao_pct: c,
    fixo_pct: fixo,
    fixo_calc: fx,
    lucro_pct: lucro,
    margem_minima: mm,
    margem_piso: margemPiso,
    travas: { bloqueio: cfgDe(cfg, "lucro_bloqueio", LUCRO_BLOQUEIO), atencao: cfgDe(cfg, "lucro_atencao", LUCRO_ATENCAO) },
    forma,
    taxa_cartao: taxaCartao,
    piso: ref(pPiso),
    alvo: ref(pAlvo),
    sugerido: ref(sugerido),
    mercado,
    valor: {
      geracao_mes: round(geracao, 0), fator: round(fator, 2),
      economia_ano: round2(econAno), tarifa, payback_max: paybackMax, teto: round2(teto),
    },
    acima_do_teto: sugerido > teto && teto > 0,
    desconto: {
      um_pct_reais: round2(umPct),
      um_pct_do_lucro: safeDiv(umPct, baseSis.lucro_reais),
      maximo: descontoMax,
    },
    adicionais: adic,
    opcoes,
    sem_adicionais: semAdic,
  };
  // valor combinado com o cliente (29/12/2026): vale no lugar do preço calculado, na opção em que foi combinado
  const combinado = num(e.valor_combinado), daOpcao = s(e.valor_combinado_opcao);
  return combinado > 0 && OPCOES.includes(daOpcao) ? require("./crm-valor").aplicarCombinado(calculado, daOpcao, combinado) : calculado;
}
// Exportado p/ outros módulos (CRM): carrega params/dados/config e recalcula.
async function calcular(entrada) {
  return calcularInterno(entrada, await contexto());
}

// ------------------------------------------------------------ orçamentos salvos
function real(rProj, p) {
  if (!rProj || Object.keys(rProj).length === 0) return null;
  const c = calcInstalacao(rProj, p);
  return {
    venda: num(rProj.venda_valor), margem: c.margem, resultado: c.resultado,
    id_projeto: rProj.id_projeto === undefined ? null : rProj.id_projeto,
    concluido: truthy(rProj.data_conclusao),
  };
}
async function listar(ctx) {
  const { p, data } = ctx;
  const proj = new Map();
  for (const r of tab(data, "instalacao")) proj.set(toInt(r.id), r);
  const ops = new Map();
  // o ID do projeto vendido ou, antes da venda, o que nasceu com a oportunidade (nunca o OP antigo)
  const { idDaOportunidade } = require("./crm");
  for (const r of await all("SELECT o.id, o.numero, v.id_projeto FROM crm_oportunidades o LEFT JOIN vendas v ON v.oportunidade_id=o.id")) ops.set(Number(r.id), r.id_projeto || (idDaOportunidade(r.numero) ? str(r.numero).trim() : null));
  const out = [];
  for (const r of await all("SELECT * FROM precificacoes ORDER BY id DESC")) {
    const d = { ...r };
    const numero = d.oportunidade_id === null || d.oportunidade_id === undefined ? null : ops.get(Number(d.oportunidade_id));
    // venda feita: o código do projeto; antes disso, o número da proposta, se já saiu o PDF
    // (exibição na sigla nova: IE->LE, MN->LMN, ISS->LSS)
    const conv = require("./projeto-codigo").converterCodigoComercial;
    d.oportunidade_numero = numero ? conv(numero) : (d.numero_proposta ? conv(d.numero_proposta) : null);
    if (d.numero_proposta) d.numero_proposta = conv(d.numero_proposta);
    d.entrada = jsonLer(str(ou(d.entrada, "{}")));
    d.modelo = require("./proposta-modelos").normalizarModelo(asMap(d.entrada).modelo) || "LE";
    const res0 = d.resultado;
    delete d.resultado;
    try {
      const res = jsonMapa(res0, "{}");
      const op = asMap(asMap(ou(res.opcoes, {}))[s(d.opcao)] || {});
      d.lucro_liquido = op.lucro_liquido === undefined ? null : op.lucro_liquido;
    } catch { d.lucro_liquido = null; }
    d.real = real(truthy(d.projeto_id) ? proj.get(Number(d.projeto_id)) : null, p);
    out.push(d);
  }
  return out;
}
async function ler(oid) {
  const r = await one("SELECT * FROM precificacoes WHERE id=$1", [oid]);
  if (!r) throw new ApiError("Orçamento não encontrado.");
  const d = { ...r };
  d.entrada = jsonLer(str(ou(d.entrada, "{}")));
  d.resultado = jsonLer(str(ou(d.resultado, "{}")));
  return d;
}
function validadeDias(e) {
  const x = num(e.validade_dias);
  const v = x !== 0 ? Math.trunc(x) : VALIDADE_PADRAO;
  if (!(v >= 1 && v <= 90)) throw new ApiError("Validade da proposta: de 1 a 90 dias.");
  return v;
}
// Rascunho da proposta (29/12/2026, pedido do Rayan): grava o estado parcial
// para parar no meio e retomar depois. Sem cálculo obrigatório, sem cliente
// obrigatório, sem número de proposta e sem mexer na etapa do funil. Um
// rascunho por oportunidade+modelo: salvar de novo atualiza o mesmo.
async function salvarRascunho(body0, oid, ctx) {
  const body = asMap(body0), e = asMap(ou(body.entrada, {}));
  const modelos = require("./proposta-modelos");
  const modelo = modelos.normalizarModelo(e.modelo || body.modelo) || "LE";
  const op0 = Math.trunc(num(body.oportunidade_id));
  const opid = op0 !== 0 ? op0 : null;
  let cliente = s(e.cliente).trim().slice(0, 200);
  if (opid !== null) {
    const op = await one("SELECT cliente_nome FROM crm_oportunidades WHERE id=$1", [opid]);
    if (!op) throw new ApiError("Oportunidade do CRM não encontrada.");
    if (!cliente) cliente = s(op.cliente_nome).trim().slice(0, 200);
  }
  if (!cliente) cliente = "Rascunho";
  const empresa = EMPRESAS.includes(s(e.empresa).toUpperCase()) ? s(e.empresa).toUpperCase() : "LUMERIS";
  const entrada = { ...e, cliente, empresa, ...(modelo !== "LE" ? { modelo } : {}) };
  let resultado = {}, preco = null, margem = null;
  try {
    if (modelo === "LE") {
      resultado = await calcularInterno(entrada, ctx);
      const opcao = em(OPCOES, body.opcao) ? body.opcao : "completa";
      preco = resultado.opcoes[opcao].preco; margem = resultado.opcoes[opcao].margem;
    } else {
      resultado = modelos.prepararModelo(modelo, e.dados || e).resultado;
      preco = resultado.total;
    }
  } catch { /* parcial de verdade: guarda a entrada, o cálculo vem ao completar */ }
  const opcao = modelo !== "LE" ? modelo.toLowerCase() : (em(OPCOES, body.opcao) ? body.opcao : "completa");
  const obs = s(body.obs).trim().slice(0, 1000), agora = agoraTxt();
  const vals = [cliente, empresa, JSON.stringify(entrada), JSON.stringify(resultado), opcao, preco, margem, obs, agora];
  const id = await transacao(async (tx) => {
    let alvo = oid;
    if (alvo === null && opid !== null) {
      const r = await tx.one(
        "SELECT id, entrada FROM precificacoes WHERE oportunidade_id=$1 AND status='RASCUNHO' ORDER BY id DESC LIMIT 1", [opid]);
      if (r) {
        let m = "LE"; try { m = modelos.normalizarModelo(JSON.parse(r.entrada || "{}").modelo) || "LE"; } catch { /* antigo */ }
        if (m === modelo) alvo = Number(r.id);
      }
    }
    if (alvo !== null) {
      const antes = await tx.one("SELECT status FROM precificacoes WHERE id=$1", [alvo]);
      if (!antes) throw new ApiError("Orçamento não encontrado.");
      // 29/12/2026: rascunho nunca converte proposta já salva (o PDF passava a
      // ser recusado como "ainda é um rascunho"); proposta salva se edita pelo
      // Salvar alterações, e o rascunho é só para a proposta em criação.
      if (antes.status !== "RASCUNHO" && oid !== null) {
        throw new ApiError("Esta proposta já está salva: use Salvar alterações para gravar e o PDF continua liberado. O rascunho é só para parar no meio da criação.");
      }
      if (antes.status !== "RASCUNHO" && oid === null) alvo = null;
      else {
        await tx.query(
          "UPDATE precificacoes SET cliente=$1, empresa=$2, entrada=$3, resultado=$4, opcao=$5, preco=$6, margem=$7, " +
          "status='RASCUNHO', obs=$8, atualizado_em=$9, oportunidade_id=COALESCE($10, oportunidade_id) WHERE id=$11",
          [...vals, opid, alvo]);
        return alvo;
      }
    }
    const r = await tx.one(
      "INSERT INTO precificacoes (cliente, empresa, entrada, resultado, opcao, preco, margem, status, " +
      "projeto_id, obs, atualizado_em, criado_em, oportunidade_id) VALUES ($1,$2,$3,$4,$5,$6,$7,'RASCUNHO',NULL,$8,$9,$9,$10) RETURNING id",
      [...vals, opid]);
    return r.id;
  });
  return { id: Number(id), rascunho: true, atualizado_em: agora };
}
async function salvar(body0, oid, ctx) {
  const body = asMap(body0);
  const e = asMap(ou(body.entrada, {}));
  // 28/12/2026: proposta LMN (manutenção) e LSS (seguro) salvam na mesma
  // tabela, com modelo e dados próprios na entrada; o servidor recalcula
  // o total pelas fórmulas das planilhas (proposta-modelos.js).
  const modelos = require("./proposta-modelos");
  const modelo = modelos.normalizarModelo(e.modelo || body.modelo);
  if (modelo === "LMN" || modelo === "LSS") {
    const cliente = s(e.cliente).trim().slice(0, 200);
    if (cliente === "") throw new ApiError("Informe o cliente.");
    const empresa = s(e.empresa).toUpperCase();
    if (!EMPRESAS.includes(empresa)) throw new ApiError("Escolha a empresa da proposta.");
    validadeDias(e);
    const { dados, resultado } = modelos.prepararModelo(modelo, e.dados || e);
    const entrada = { cliente, empresa, modelo, validade_dias: num(e.validade_dias) || 5, dados };
    const op0 = Math.trunc(num(body.oportunidade_id));
    const opid = op0 !== 0 ? op0 : null;
    if (opid !== null && !(await one("SELECT 1 AS ok FROM crm_oportunidades WHERE id=$1", [opid]))) {
      throw new ApiError("Oportunidade do CRM não encontrada.");
    }
    const status = em(STATUS, body.status) ? body.status : "ABERTO";
    const obs = s(body.obs).trim().slice(0, 1000);
    const vals = [cliente, empresa, JSON.stringify(entrada), JSON.stringify(resultado),
      modelo.toLowerCase(), resultado.total, null, status, null, obs, agoraTxt()];
    return transacao(async (tx) => {
      if (oid !== null) {
        const antes = await tx.one("SELECT preco, status, oportunidade_id FROM precificacoes WHERE id=$1", [oid]);
        if (!antes) throw new ApiError("Orçamento não encontrado.");
        await require("./crm-valor").seguirProposta(tx, opid || antes.oportunidade_id, antes, { preco: resultado.total, status });
        await tx.query(
          "UPDATE precificacoes SET cliente=$1, empresa=$2, entrada=$3, resultado=$4, opcao=$5, preco=$6, margem=$7, " +
          "status=$8, projeto_id=$9, obs=$10, atualizado_em=$11, oportunidade_id=COALESCE($12, oportunidade_id) WHERE id=$13",
          [...vals, opid, oid]);
        return oid;
      }
      const r = await tx.one(
        "INSERT INTO precificacoes (cliente, empresa, entrada, resultado, opcao, preco, margem, status, " +
        "projeto_id, obs, atualizado_em, criado_em, oportunidade_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id",
        [...vals, agoraTxt(), opid]);
      await require("./crm-valor").seguirProposta(tx, opid, null, { preco: resultado.total, status });
      return r.id;
    });
  }
  const res = await calcularInterno(e, ctx);
  const opcao = em(OPCOES, body.opcao) ? body.opcao : "completa";
  const status = em(STATUS, body.status) ? body.status : "ABERTO";
  const pid0 = Math.trunc(num(body.projeto_id));
  const pid = pid0 !== 0 ? pid0 : null;
  if (pid !== null && !(await one("SELECT 1 AS ok FROM instalacao WHERE id=$1", [pid]))) {
    throw new ApiError("Projeto de instalação não encontrado.");
  }
  const cliente = s(e.cliente).trim().slice(0, 200);
  if (cliente === "") throw new ApiError("Informe o cliente.");
  const op0 = Math.trunc(num(body.oportunidade_id));
  const opid = op0 !== 0 ? op0 : null;
  if (opid !== null && !(await one("SELECT 1 AS ok FROM crm_oportunidades WHERE id=$1", [opid]))) {
    throw new ApiError("Oportunidade do CRM não encontrada.");
  }
  const obs = s(body.obs).trim().slice(0, 1000);
  validadeDias(e);
  const op = res.opcoes[opcao];
  if (op.trava === "BLOQUEADO" && status !== "PERDIDO" && obs.length < 10) {
    throw new ApiError(
      `Lucro líquido abaixo de ${fmt(cfgDe(ctx.cfg, "lucro_bloqueio", LUCRO_BLOQUEIO) * 100, 0)}% (bloqueado): ` +
      "escreva na observação o motivo dessa exceção para salvar."
    );
  }
  const vals = [cliente, res.empresa, JSON.stringify(e), JSON.stringify(res), opcao,
    op.preco, op.margem, status, pid, obs, agoraTxt()];
  return transacao(async (tx) => {
    if (oid !== null) {
      const antes = await tx.one("SELECT preco, status, oportunidade_id FROM precificacoes WHERE id=$1", [oid]);
      if (!antes) throw new ApiError("Orçamento não encontrado.");
      await require("./crm-valor").seguirProposta(tx, opid || antes.oportunidade_id, antes, { preco: op.preco, status });
      await tx.query(
        "UPDATE precificacoes SET cliente=$1, empresa=$2, entrada=$3, resultado=$4, opcao=$5, preco=$6, margem=$7, " +
        "status=$8, projeto_id=$9, obs=$10, atualizado_em=$11, oportunidade_id=COALESCE($12, oportunidade_id) WHERE id=$13",
        [...vals, opid, oid]
      );
      return oid;
    }
    const r = await tx.one(
      "INSERT INTO precificacoes (cliente, empresa, entrada, resultado, opcao, preco, margem, status, " +
      "projeto_id, obs, atualizado_em, criado_em, oportunidade_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id",
      [...vals, agoraTxt(), opid]
    );
    await require("./crm-valor").seguirProposta(tx, opid, null, { preco: op.preco, status });
    return r.id;
  });
}
function fmtCnpj(c) {
  const d = s(c).replace(/\D/g, "");
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return s(c);
}
async function impressao(oid) {
  const o = await ler(oid);
  const e = asMap(o.entrada), res = asMap(o.resultado);
  if (e.modelo && e.modelo !== "LE") {
    throw new ApiError(`A impressão em tela é do modelo LE; a proposta ${e.modelo} sai pelo botão de PDF.`);
  }
  if (!truthy(res.opcoes)) throw new ApiError("Orçamento sem cálculo salvo: abra e salve de novo.");
  const partes = [];
  const l1 = `${s(ed.logradouro)} ${s(ed.numero)}`.trim();
  if (l1 !== "") partes.push(l1);
  if (truthy(ed.bairro)) partes.push(str(ed.bairro));
  const l3 = stripChars(`${s(ed.municipio)}/${s(ed.uf)}`, "/");
  if (l3 !== "") partes.push(l3);
  const at = s(o.atualizado_em);
  let data = parseDate(at.slice(0, 10));
  if (data === null) data = hojeIso();
  const validade = validadeDias(e);
  const cartao = res.forma === "cartao" && num(res.taxa_cartao) > 0;
  const valor = asMap(ou(res.valor, {}));
  const opcoesRes = asMap(res.opcoes);
  const opcoes = OPCOES.map((k) => {
    const ok = asMap(opcoesRes[k]);
    const inclui = asList(ok.inclui).map((a) => {
      const nome = Object.prototype.hasOwnProperty.call(ADICIONAIS, str(a)) ? ADICIONAIS[str(a)] : "None";
      return nome.split(" (12 meses)").join("");
    });
    return {
      chave: k, nome: NOMES_OPCAO[k][0], descricao: NOMES_OPCAO[k][1], inclui,
      preco: ok.preco === undefined ? null : ok.preco,
      preco_cartao: cartao ? (ok.preco_cliente === undefined ? null : ok.preco_cliente) : null,
      payback: ok.payback === undefined ? null : ok.payback,
    };
  });
  const nomeEmp = ou(ed.fantasia, ou(ed.razao, o.empresa));
  const ouNulo = (v) => (v === undefined ? null : v);
  return {
    numero: o.id, data, validade_dias: validade, validade_ate: somarDias(data, validade),
    cliente: o.cliente,
    empresa: {
      chave: o.empresa, nome: nomeEmp, razao: ou(ed.razao, ""), cnpj: fmtCnpj(ed.cnpj),
      endereco: partes.join(", "), cep: ou(ed.cep, ""), telefone: ou(ed.telefone, ""),
      email: ou(ed.email, ""),
    },
    sistema: {
      modulos: Math.trunc(num(e.modulos)), wp: num(e.wp), kwp: ouNulo(res.kwp),
      inversor_kw: ouNulo(res.inversor_kw), geracao_mes: ouNulo(valor.geracao_mes),
      economia_ano: ouNulo(valor.economia_ano), tarifa: ouNulo(valor.tarifa),
    },
    forma: Object.prototype.hasOwnProperty.call(FORMAS_CLIENTE, str(ou(res.forma, "avista")))
      ? FORMAS_CLIENTE[str(ou(res.forma, "avista"))] : "",
    cartao, opcoes, recomendada: "completa", escolhida: o.opcao,
  };
}
// 21/12/2026: PDF da Proposta Comercial (modelo de 8 páginas). Só lê o que foi salvo; não recalcula nem altera nada.
// Fatores mensais de geração do gerador de propostas antigo (public/legacy/app.js PROPOSAL_GENERATION_FACTORS).
// PDF LMN/LSS (28/12/2026): mesmos geradores oficiais do fluxo legado
// (proposal-pdf-lmn-lss), alimentados pelo que foi salvo na etapa 3 do CRM
// ou pelo Lumerinho. Número reservado no 1º PDF, como na LE.
async function pdfModelo(o, e, op, modelo) {
  const modelos = require("./proposta-modelos");
  if (!e.dados) {
    throw new ApiError(`Esta proposta não tem os dados do modelo ${modelo}: salve a proposta ${modelo} na etapa 3 do CRM antes de imprimir.`);
  }
  const { dados, resultado } = modelos.prepararModelo(modelo, e.dados);
  let tom = {};
  if (op && op.cliente_id) {
    const t0 = await one("SELECT cpf_cnpj, dados FROM fiscal_tomadores WHERE id=$1", [op.cliente_id]);
    try { tom = t0 ? { ...jsonMapa(t0.dados, "{}"), cpf_cnpj: t0.cpf_cnpj } : {}; } catch { tom = {}; }
  }
  let emp = {};
  const fe = await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1", [o.empresa]).catch(() => null);
  try { emp = fe ? jsonMapa(fe.dados, "{}") : {}; } catch { emp = {}; }
  const at = s(o.atualizado_em);
  let data = parseDate(at.slice(0, 10));
  if (data === null) data = hojeIso();
  const numero = await require("./crm").numeroPropostaModelo(o.id, o.oportunidade_id || null, modelo);
  const endTom = [`${s(tom.logradouro)} ${s(tom.numero)}`.trim(), s(tom.bairro)].filter((x) => x !== "").join(" - ");
  const cidade = (tom.municipio ? `${s(tom.municipio)}/${s(tom.uf)}` : "") || (op ? s(op.cidade) : "");
  const corpo = {
    type: modelo, value: resultado.total, clientName: o.cliente,
    proposal: {
      code: numero, date: data, validity: `${validadeDias(e)} dias`,
      clientName: o.cliente,
      clientDocument: s(ou(tom.cpf_cnpj, op ? op.cpf_cnpj : "")),
      clientPhone: s(ou(tom.telefone, op ? op.telefone : "")),
      clientAddress: endTom, clientCityState: cidade,
      sellerName: s(ou(emp.fantasia, ou(emp.razao, "Lumeris Engenharia"))),
      sellerDocument: fmtCnpj(emp.cnpj),
      sellerAddress: [`${s(emp.logradouro)} ${s(emp.numero)}`.trim(), s(emp.bairro)].filter((x) => x !== "").join(" - "),
      sellerCityState: emp.municipio ? `${s(emp.municipio)}/${s(emp.uf)}` : "",
      sellerContact: s(emp.telefone),
      notes: dados.notes || "",
      ...(modelo === "LMN" ? { lmn: dados } : { lss: dados }),
    },
  };
  const gerador = require("../../services/proposal-pdf-lmn-lss");
  const pdf = modelo === "LMN"
    ? await gerador.generateLmnProposalPdf(corpo)
    : await gerador.generateLssProposalPdf(corpo);
  const nome = `Proposta ${numero} - ${o.cliente}`.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 120) + ".pdf";
  return { contentType: "application/pdf", nome, buffer: pdf };
}
const { latitudeDaCidade } = require("../core/latitude");
const { padraoDosInversores } = require("../core/padrao-entrada");
const { lerConta, consumoMensal, enderecoLinha } = require("../core/conta-energia");
const FATORES_MES = [1.08, 1.03, 1.13, 0.97, 0.92, 0.80, 0.88, 0.90, 0.93, 1.11, 1.15, 1.12];
async function pdfProposta(oid, modeloPedido) {
  const o = await ler(oid);
  if (o.status === "RASCUNHO") throw new ApiError("Esta proposta ainda é um rascunho: complete e salve a proposta antes de gerar o PDF.");
  const e = asMap(o.entrada), res = asMap(o.resultado);
  const op = o.oportunidade_id ? await one(
    "SELECT o.cliente_nome, o.cliente_id, o.cpf_cnpj, o.telefone, o.cidade, o.vendedor, o.tipo, o.conta_energia, v.id_projeto FROM crm_oportunidades o " +
    "LEFT JOIN vendas v ON v.oportunidade_id=o.id WHERE o.id=$1 ORDER BY v.id DESC LIMIT 1", [o.oportunidade_id]) : null;
  // 28/12/2026: o modelo sai do que foi salvo; sem modelo salvo, do tipo de
  // negócio da oportunidade; ?modelo= permite escolher outro na tela.
  const modelos = require("./proposta-modelos");
  const modelo = modelos.normalizarModelo(modeloPedido)
    || modelos.normalizarModelo(e.modelo)
    || modelos.modeloDoTipo(op && op.tipo) || "LE";
  if (modelo !== "LE") return pdfModelo(o, e, op, modelo);
  if (e.modelo && e.modelo !== "LE") {
    throw new ApiError(`Esta proposta foi salva no modelo ${e.modelo}: gere o PDF ${e.modelo} ou salve uma proposta LE na etapa 3.`);
  }
  if (!truthy(res.opcoes)) throw new ApiError("Orçamento sem cálculo salvo: abra e salve de novo.");
  let tom = {};
  if (op && op.cliente_id) {
    const t0 = await one("SELECT cpf_cnpj, dados FROM fiscal_tomadores WHERE id=$1", [op.cliente_id]);
    try { tom = t0 ? { ...jsonMapa(t0.dados, "{}"), cpf_cnpj: t0.cpf_cnpj } : {}; } catch { tom = {}; }
  }
  const at = s(o.atualizado_em);
  let data = parseDate(at.slice(0, 10));
  if (data === null) data = hojeIso();
  // Número: LE 0001-12-26 reservado no 1º PDF; depois da venda, o código do projeto.
  const numero = await require("./crm").numeroProposta(o.id, o.oportunidade_id || null);
  const valor = asMap(ou(res.valor, {}));
  const opc = asMap(asMap(res.opcoes)[o.opcao] || asMap(res.opcoes).completa);
  const conta = lerConta(op && op.conta_energia);   // fatura lida em Fotos e docs do CRM
  const endTom = [`${s(tom.logradouro)} ${s(tom.numero)}`.trim(), s(tom.bairro)].filter((x) => x !== "").join(" - ") || enderecoLinha(conta);
  const cidade = (tom.municipio ? `${s(tom.municipio)}/${s(tom.uf)}` : "") || (op ? s(op.cidade) : "") || (conta && conta.municipio ? `${conta.municipio}/${conta.uf}` : "") || s(asMap(res.deslocamento).cidade);
  const kit = await require("./kits-homologacoes").equipamentosDaProposta(e);
  const invs = kit && Array.isArray(kit.inversores) ? kit.inversores.filter((i) => num(i.kw) > 0) : [];
  const kwTxt = (v) => `${String(Math.round(num(v) * 100) / 100).replace(".", ",")} kW`;
  const inv0 = invs[0];
  // como na planilha original: RONMA BIFACIAL, ARESWATT MICRO; inversor comum leva o modelo
  const marcaModulo = kit ? s(kit.modulo_marca).trim().toUpperCase() : "";
  const nomeInversor = (i) => [s(i.marca).trim(), i.tipo === "micro" ? (/micro/i.test(s(i.marca)) ? "" : "MICRO") : s(i.modelo).trim()].filter(Boolean).join(" ").toUpperCase();
  const [bitola, ...restoCabo] = kit ? s(kit.cabos).toUpperCase().split(/\s+-\s+/) : [""];
  // Geração mês a mês: média do cálculo × fatores mensais do gerador antigo (Sorocaba).
  // Consumo: o da conta de energia da oportunidade; sem conta lida, entra a média de geração, como antes.
  const geracaoMes = num(valor.geracao_mes);
  const geracao = FATORES_MES.map((x) => Math.round(geracaoMes * x));
  const corpo = {
    type: "LE", value: num(opc.preco), clientName: o.cliente,
    proposal: {
      code: numero, date: data, validity: `${validadeDias(e)} dias`,
      clientName: o.cliente, clientDocument: s(ou(tom.cpf_cnpj, op ? op.cpf_cnpj : "")),
      clientAddress: endTom, clientCityState: cidade, city: cidade,
      powerKwp: num(res.kwp),
      moduleBrand: marcaModulo && kit.modulo_bifacial !== false && !/BIFACIAL/.test(marcaModulo) ? `${marcaModulo} BIFACIAL` : marcaModulo, modulePowerWp: num(e.wp), moduleQuantity: num(e.modulos),
      inverterBrand: inv0 && s(inv0.marca).trim() ? nomeInversor(inv0) : "",
      inverterPower: inv0 ? kwTxt(inv0.kw) : (num(res.inversor_kw) > 0 ? kwTxt(res.inversor_kw) : ""),
      inverterQuantity: inv0 ? num(inv0.qtd) || 1 : (num(res.inversor_kw) > 0 ? 1 : 0),
      extraEquipment: [...invs.slice(1).map((i) => ({ name: "INVERSOR SOLAR",
        detail: nomeInversor(i), extra: kwTxt(i.kw), quantity: String(num(i.qtd) || 1) })),
      ...(kit && Array.isArray(kit.baterias) ? kit.baterias : []).filter((b) => b.marca || b.modelo || num(b.kwh)).map((b) => ({ name: "BATERIA DE LÍTIO",
        detail: [s(b.marca).trim(), s(b.modelo).trim()].filter(Boolean).join(" ").toUpperCase(),
        extra: num(b.kwh) > 0 ? `${String(num(b.kwh)).replace(".", ",")} kWh` : "", quantity: String(num(b.qtd) || 1) }))].slice(0, 2),
      inverterWarranty: kit ? s(kit.garantia_inversor) : "",
      roofType: kit ? s(kit.estrutura) : "",
      cableGauge: s(bitola).trim(), cableKit: restoCabo.join(" - ").trim(), included: kit ? s(kit.inclusos).trim().toUpperCase() : "",
      // escolhido no kit ou na proposta; senão, automático pelos inversores
      serviceEntrance: (kit && s(kit.padrao_entrada).trim()) || padraoDosInversores(invs.length
        ? invs.map((i) => ({ kw: num(i.kw), qtd: num(i.qtd) })) : [{ kw: num(res.inversor_kw), qtd: 1 }]) || "A confirmar",
      latitude: latitudeDaCidade(cidade),   // vazio sai "A confirmar"
      monthlyConsumption: consumoMensal(conta) || FATORES_MES.map(() => Math.round(geracao.reduce((x, y) => x + y, 0) / 12)),
      monthlyGeneration: geracao,
      investment: num(opc.preco), tariff: num(valor.tarifa),
      paymentTerms: Object.prototype.hasOwnProperty.call(FORMAS_CLIENTE, str(ou(res.forma, "avista"))) ? FORMAS_CLIENTE[str(ou(res.forma, "avista"))] : "A negociar",
      deliveryDeadline: "Após chegada do kit, até 15 dias úteis",
    },
  };
  const pdf = await require("../../services/proposal-pdf").generateLevProposalPdf(corpo);
  const nome = `Proposta ${numero} - ${o.cliente}`.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 120) + ".pdf";
  return { contentType: "application/pdf", nome, buffer: pdf };
}
async function excluir(oid) {
  await query("DELETE FROM precificacoes WHERE id=$1", [oid]);
}

// ------------------------------------------------------------------ despacho
// Trilha.chefe do Java: rotina interna (sem usuário) ou admin/master.
const chefe = (usuario) => !usuario || usuario.tipo === "admin" || usuario.tipo === "master";

// Comissão digitada na proposta (28/12/2026): só o administrador e o gerente comercial mudam. Para os demais vale a
// regra comercial; a proposta já salva com outra comissão continua com ela.
const podeComissao = (usuario) => !usuario || usuario.tipo === "admin" || asMap(usuario._app1).role === "gerente_comercial";
async function conferirComissao(usuario, body, oid) {
  if (podeComissao(usuario)) return;
  const valor = (v) => (v === null || v === undefined || v === "" ? null : num(v));
  const nova = valor(asMap(asMap(body).entrada).comissao_pct);
  let atual = null;
  if (oid) {
    const r = await one("SELECT entrada FROM precificacoes WHERE id=$1", [oid]);
    try { atual = valor(asMap(JSON.parse(s(r && r.entrada) || "{}")).comissao_pct); } catch { /* entrada antiga */ }
  }
  if (nova !== atual) throw new ApiError("Só o administrador ou o gerente comercial altera a comissão da proposta.", 403);
}

async function rotaPrecificacao(method, sub, body, queryParams, quem, ip, usuario) {
  if (sub !== "precificacao" && !String(sub).startsWith("precificacao/")) return { tratado: false };
  const partes = String(sub).split("/");
  const sub2 = partes.length > 1 ? partes[1] : "";

  if (sub2 === "config") { // Configuração de propostas (14/12/2026)
    if (method === "GET") return { tratado: true, valor: await configLer(await carregarParams()) };
    if (method === "PUT") {
      if (!chefe(usuario)) {
        throw new ApiError("Só o administrador ou quem tem acesso total altera a configuração de propostas.", 403);
      }
      return { tratado: true, valor: await configSalvar(body, quem, ip) };
    }
    throw new ApiError("Rota da Precificação não encontrada.", 404);
  }

  if (sub2 === "contrato-config" && partes.length === 2) { // Dados do contrato (28/12/2026)
    const cc = require("./contrato-config");
    if (method === "GET") return { tratado: true, valor: { ...await cc.configContrato(), pode_editar: chefe(usuario) } };
    if (method === "PUT") {
      if (!chefe(usuario)) throw new ApiError("Só o administrador ou quem tem acesso total altera os dados do contrato.", 403);
      return { tratado: true, valor: await cc.salvarConfigContrato(body, quem, ip) };
    }
    throw new ApiError("Rota da Precificação não encontrada.", 404);
  }

  // Precificacao.rotaCalc: o id da rota é lido antes de conferir a sub-rota.
  const oid = partes.length > 2 ? idDaRota(partes[2], "Orçamento não encontrado.") : null;
  if (sub2 === "" && method === "GET") return { tratado: true, valor: { ...await base(await contexto()), pode_comissao: podeComissao(usuario) } };
  if (sub2 === "calcular" && method === "POST") {
    return { tratado: true, valor: await calcularInterno(body, await contexto()) };
  }
  if (sub2 === "orcamentos") {
    const temOid = oid !== null && oid !== 0;
    if (partes.length === 4 && partes[3] === "pdf" && method === "GET" && temOid) {
      const arquivo = await pdfProposta(oid, queryParams && queryParams.modelo);
      // PDF gerado vai para 01- Proposta na pasta do cliente/projeto no
      // Drive (29/12/2026); falha do Drive nunca trava o download.
      arquivo.drive = await require("./drive-pastas").sincronizarProposta(oid,
        { nome: arquivo.nome, buffer: arquivo.buffer });
      return { tratado: true, arquivo };
    }
    // Reenvio ao Drive / estado da pasta da proposta (29/12/2026).
    if (partes.length === 5 && partes[3] === "drive" && partes[4] === "reenviar" && method === "POST" && temOid) {
      const dp = require("./drive-pastas");
      const arquivo = await pdfProposta(oid, body && body.modelo);
      return { tratado: true, valor: await dp.sincronizarProposta(oid,
        { nome: arquivo.nome, buffer: arquivo.buffer }) };
    }
    if (partes.length === 4 && partes[3] === "drive" && method === "GET" && temOid) {
      const dp = require("./drive-pastas");
      const ctx = await dp.contextoPorProposta(oid);
      return { tratado: true, valor: {
        configurado: !dp.configFaltando().length,
        aviso: dp.avisoConfig() || null,
        cliente_codigo: ctx && ctx.cliente.codigo || null,
        pasta_url: ctx && ctx.projeto.drivePastaUrl || null,
      } };
    }
    if (partes.length === 4 && partes[3] === "impressao" && method === "GET" && temOid) {
      return { tratado: true, valor: await impressao(oid) };
    }
    // Contrato de instalação (28/12/2026): prévia editável, salvar/gerar
    // e baixar PDF/DOCX, ligado à proposta. Mesma permissão da proposta.
    if (partes[3] === "contrato" && temOid) {
      const contrato = require("./contrato");
      if (partes.length === 4 && method === "GET") {
        return { tratado: true, valor: await contrato.previaContrato(oid) };
      }
      if (partes.length === 4 && method === "POST") {
        return { tratado: true, valor: await contrato.salvarContrato(oid, body, quem) };
      }
      if (partes.length === 5 && method === "GET" && partes[4] === "fornecedores") {
        return { tratado: true, valor: await contrato.fornecedoresContrato() };
      }
      if (partes.length === 5 && method === "GET" && ["pdf", "docx"].includes(partes[4])) {
        const arquivo = await contrato.arquivoContrato(oid, partes[4], !!(queryParams && queryParams.imprimir));
        // Contrato vai para 02- Contrato na pasta do cliente/projeto.
        arquivo.drive = await require("./drive-pastas").sincronizarArquivoProposta(oid, {
          subpasta: require("./drive-pastas").SUB.contrato,
          nome: arquivo.nome, buffer: arquivo.buffer,
          mimeType: partes[4] === "docx"
            ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            : "application/pdf",
        });
        return { tratado: true, arquivo };
      }
      throw new ApiError("Rota do contrato não encontrada.", 404);
    }
    if (partes.length > 3) throw new ApiError("Rota da Precificação não encontrada.", 404);
    if (method === "POST" && !temOid) {
      await conferirComissao(usuario, body, null);
      if (body && body.rascunho) return { tratado: true, valor: await salvarRascunho(body, null, await contexto()) };
      const novoId = await salvar(body, null, await contexto());
      // Criar proposta já cria a pasta do cliente/projeto no Drive.
      const drive = await require("./drive-pastas").sincronizarProposta(novoId);
      return { tratado: true, valor: { id: novoId, drive } };
    }
    if (method === "PUT" && temOid) {
      await conferirComissao(usuario, body, oid);
      if (body && body.rascunho) return { tratado: true, valor: await salvarRascunho(body, oid, await contexto()) };
      const idSalvo = await salvar(body, oid, await contexto());
      const drive = await require("./drive-pastas").sincronizarProposta(idSalvo);
      return { tratado: true, valor: { id: idSalvo, drive } };
    }
    if (method === "DELETE" && temOid) {
      await excluir(oid);
      return { tratado: true, valor: { ok: true } };
    }
    if (method === "GET") {
      return { tratado: true, valor: temOid ? await ler(oid) : await listar(await contexto()) };
    }
  }
  throw new ApiError("Rota da Precificação não encontrada.", 404);
}

module.exports = { rotaPrecificacao, calcular, cfgValores, pdfProposta };
