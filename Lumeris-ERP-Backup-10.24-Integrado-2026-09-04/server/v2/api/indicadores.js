"use strict";
// Indicadores: porte Java->Node de relatorios/{Indicadores,Dre,Kpis,Composicao,
// DreProjeto}.java + fin/{MotorDre,Projetos}.java + base/Py.java (round
// HALF_EVEN sobre o valor binário exato, safeDiv -> null, percentuais como
// fração, sem arredondamento onde o Java não arredonda).
// Contrato JSON idêntico: campos, ordem das linhas da DRE, avisos, 36 KPIs,
// séries por competência, consolidação TOTAL zerando 51/52 (eliminado
// intragrupo), fixos/variáveis pela natureza do plano_contas.
//
// Ganchos de módulos ainda não portados (padrão seguro do Java sem o bloco
// ligado, como relatorios/Ganchos.java e base/Params.java):
//  - fiscal: nfe_vendas (NF-e sem projeto), creditos_ibs_cbs (fiscal_recebidas)
//    e _notas (impostos reais por projeto; paramsGet de cadastros.js não o
//    traz) vão vazios; dre/origem NÃO lê fiscal_notas para enriquecer "notas"
//    (sem _notas/nfe_vendas o rastro nem traz ids de nota). Impostos saem do
//    cadastro do projeto (status_nf/valor_nf), com o corte impostos_reais_desde.
//  - estoque (Fase 6, ligado): estoque_internas (saídas internas p/ DRE) e
//    requisicaoPorMes vêm de estoque-core; a requisição automática
//    sobrescreve dados_mensais.estoque_saidas (aplicarRequisicao do Java).
//  - banco/extrato (Fase 5, ligado): extratoUnificado(todos=true) e
//    baixasSemExtrato de financeiro.js alimentam saldoCaixa e o realizado
//    do fluxoCaixa, só contas correntes expostas, filtro por visão.
//  - bônus/pessoas: bonus_comercial (linha 70), bonus_operacional (linha 73),
//    maoObraLinhas e bonusObra (projeto-dre) vazios/zero.
//  - comercial: _regras_com vem {} de paramsGet, então a comissão automática
//    cai no fallback do Java sem regra vigente: instalacao usa
//    comissao_aliquota dos params, as outras abas 0 (comissão manual vale).
// Leem as tabelas diretamente: custos, instalacao, manutencao, continua,
// seguros, operacional, dados_mensais, contas_parcelas (baixas), plano_contas,
// empresas, preventiva, contas_fin, kpi_metas (+ params via cadastros).
//
// Itens de contas (resumo receber, KPIs contas, fluxo projeção): injeção via
// deps.itensContas, função async opcional que devolve a lista de itens
// ({tipo, status, empresa, valor, data_efetiva, origem, conciliado,
// status_conciliacao, possivel_duplicado}); também aceita {itens:[...]}.
// Sem deps.itensContas, a lista é vazia (totais zerados), como o gancho
// Ganchos.contasItens padrão do Java.
const { all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { paramsGet } = require("./cadastros");
const estoqueCore = require("./estoque-core");
const { ehVendaMaterial } = require("./projeto-codigo");
const {
  truthy, ou, s, str, toFloat, toInt, parseDate, diasNoMes, mm, isoDia,
  somarDias, diffDias, hojeIso, normEmpresa, asList, asMap,
} = require("./_util");

// ------------------------------------------------------------------ Py.java
const EMPRESAS = ["ILUMINAR", "LUMERIS"];
const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const MESES_LONGOS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto",
  "Setembro", "Outubro", "Novembro", "Dezembro"];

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
// Py.num: vírgula vale como ponto; vazio/inválido/infinito vira 0.
function num(x) {
  const v = numOrNoneComVirgula(x);
  return v === null ? 0 : v;
}
function numOrNoneComVirgula(x) {
  if (x === null || x === undefined || x === "") return null;
  let v;
  if (typeof x === "boolean") v = x ? 1 : 0;
  else if (typeof x === "number") v = x;
  else v = pyFloat(String(x).replace(",", "."));
  return v === null || Number.isNaN(v) || !Number.isFinite(v) ? null : v;
}
// Py.numOrNone: sem trocar vírgula por ponto.
function numOrNone(x) {
  if (x === null || x === undefined || x === "") return null;
  let v;
  if (typeof x === "boolean") v = x ? 1 : 0;
  else if (typeof x === "number") v = x;
  else v = pyFloat(String(x));
  return v === null || Number.isNaN(v) || !Number.isFinite(v) ? null : v;
}
// round(x, n) do Python / Py.round: HALF_EVEN sobre o valor binário EXATO
// (BigDecimal(double) no Java). Decompõe o double em mantissa*2^exp com
// BigInt para não cair no arredondamento da representação decimal curta
// (ex.: round(2.675, 2) = 2.67, não 2.68).
function inteiroEscalado(x, n) {
  // devolve BigInt = round_half_even(|x| * 10^n), com o sinal de x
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
  const q = inteiroEscalado(x, n);
  const r = Number(q) / 10 ** n;
  return r === 0 && x < 0 ? -0 : r;
}
const round2 = (x) => round(x, 2);
// f"{x:.Nf}" do Python (HALF_EVEN exato), para os detalhes do projeto-dre.
function fmt(x, casas) {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  const q = inteiroEscalado(x, casas);
  const neg = q < 0n || (q === 0n && x < 0) || (x === 0 && 1 / x < 0);
  let dig = (q < 0n ? -q : q).toString().padStart(casas + 1, "0");
  if (casas > 0) dig = `${dig.slice(0, -casas)}.${dig.slice(-casas)}`;
  return (neg ? "-" : "") + dig;
}
function fmtMilhar(x, casas) {
  const t = fmt(x, casas);
  const neg = t.startsWith("-");
  const corpo = neg ? t.slice(1) : t;
  const p = corpo.indexOf(".");
  const inteiro = p >= 0 ? corpo.slice(0, p) : corpo;
  const dec = p >= 0 ? corpo.slice(p) : "";
  let b = "";
  for (let i = 0; i < inteiro.length; i++) {
    if (i > 0 && (inteiro.length - i) % 3 === 0) b += ",";
    b += inteiro[i];
  }
  return (neg ? "-" : "") + b + dec;
}
const brlPy = (x) => fmtMilhar(x, 2).replace(/,/g, "X").replace(".", ",").replace(/X/g, ".");
const safeDiv = (a, b) => (b === null || b === undefined || b === 0 || a === null || a === undefined ? null : a / b);

// Datas ISO (AAAA-MM-DD) vindas de parseDate do _util.
const anoDe = (iso) => +iso.slice(0, 4);
const mesDeIso = (iso) => +iso.slice(5, 7);
const diaDe = (iso) => +iso.slice(8, 10);
function fimMes(a, m) {
  if (m === 0) return isoDia(a - 1, 12, 31);
  return isoDia(a, m, diasNoMes(a, m));
}
const z12 = () => Array(12).fill(0);
const soma = (a) => a.reduce((t, x) => t + x, 0);
const i0 = (x) => (truthy(x) ? toInt(x) : 0);
function intOuNulo(x) {
  if (x === null || x === undefined) return null;
  if (typeof x === "boolean") return x ? 1 : 0;
  try { return toInt(x); } catch { return null; }
}
function cod(x) {
  if (x === null || x === undefined || x === "") return null;
  if (typeof x === "number") return Math.trunc(x);
  return intOuNulo(x);
}
// U.tsoma: soma ignorando null (inteiro/float não se distingue no JSON).
function tsoma(a) {
  let d = 0;
  for (const x of a) if (x !== null && x !== undefined) d += Number(x);
  return d;
}
const ehSimples = (regime) => s(regime).trim().toLowerCase().startsWith("simples");

// ------------------------------------------------------- fin/Projetos.java
function empresaDe(r, p, tab) {
  const chave = tab === "continua" || tab === "seguros" ? "empresa_padrao_abas" : "empresa_conta_azul";
  return normEmpresa(r.empresa, normEmpresa(ou(p[chave], p.empresa_conta_azul)));
}
function simplesProj(r, p, tab) {
  return Array.isArray(p._simples) && p._simples.includes(empresaDe(r, p, tab));
}
function nfEmitida(tab, r) {
  const t = s(r.status_nf).trim().toUpperCase();
  if (tab === "continua") return !(t.startsWith("NÃO") || t.startsWith("NAO"));
  return t === "EMITIDA";
}
function valorNfInstalacao(r) {
  const manual = numOrNone(r.valor_nf);
  if (manual !== null) return manual;
  return Math.max(num(r.venda_valor) - num(r.compra_kit), 0);
}
function baseNf(tab, r) {
  if (tab === "instalacao") return valorNfInstalacao(r);
  if (tab === "manutencao") {
    const v = numOrNone(r.valor_nf);
    return v === null ? num(r.venda_valor) : v;
  }
  return num(tab === "seguros" ? r.valor : r.venda_valor);
}
function impostos(tab, r, p, projeto) {
  const smp = simplesProj(r, p, tab);
  const pis = asMap(p._pis);
  const aliqVenda = num(pis[empresaDe(r, p, tab)]);
  let reais = null;
  if (r.id !== null && r.id !== undefined && r.id !== "" && p._notas && typeof p._notas === "object") {
    const x = p._notas[`${tab}:${Math.trunc(num(r.id))}`];
    if (x && typeof x === "object" && !Array.isArray(x) && Object.keys(x).length > 0) reais = x;
  }
  if (reais) {
    const base = num(reais.base);
    return {
      base: reais.base === undefined ? null : reais.base, emitida: true, simulado: false, simples: smp, fonte: "notas",
      iss: smp ? 0 : (reais.iss === undefined ? null : reais.iss),
      icms: smp ? 0 : (reais.icms === undefined ? null : reais.icms),
      ibs: reais.ibs === undefined ? null : reais.ibs, cbs: reais.cbs === undefined ? null : reais.cbs,
      venda: base * aliqVenda,
      nfse: reais.nfse === undefined ? null : reais.nfse, nfe: reais.nfe === undefined ? null : reais.nfe,
      notas: [...asList(ou(reais.notas, []))],
    };
  }
  const emitida = nfEmitida(tab, r);
  const sim = s(r.simular_impostos);
  const simulado = projeto && !emitida && (sim === "1" || sim === "1.0" || sim === "True" || r.simular_impostos === 1);
  let tributa = emitida || simulado;
  if (tab === "continua" && s(r.status).trim().toUpperCase() !== "PAGO") tributa = false;
  const base = tributa ? baseNf(tab, r) : 0;
  return {
    base, emitida, simulado: simulado && tributa, simples: smp, fonte: "cadastro",
    iss: smp || tab === "seguros" ? 0 : base * num(p.iss_aliquota),
    icms: 0, ibs: 0, cbs: 0, venda: base * aliqVenda,
  };
}
function oficial(venda, lucroPlanilha, pis, p, vazio) {
  const res = lucroPlanilha - pis;
  const margem = safeDiv(res, venda);
  let alerta;
  if (margem === null) alerta = "";
  else alerta = round(margem, 6) < round(num(p.margem_minima), 6) ? "NEGATIVO" : (vazio === "" ? "" : "OK");
  return {
    pis_cofins: round2(pis), resultado: round2(res), margem,
    margem_planilha: safeDiv(lucroPlanilha, venda), alerta,
  };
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
const DATA_VENDA = { instalacao: "inicio", manutencao: "data", preventiva: "vig_inicio", continua: "vencimento", seguros: "data" };
// comercial/ComercialRegras.aliquota (regras vazias -> fallback dos params).
function chaveNome(nome) {
  const t = s(nome).normalize("NFKD").replace(/[^\x00-\x7F]/g, "").toUpperCase();
  return t.trim().split(/\s+/).filter(Boolean).join(" ");
}
function aliquotaComissao(regras, p, vendedor, dataVenda, tab) {
  const d = parseDate(dataVenda);
  let regra = null;
  if (d !== null) {
    for (const r of regras) {
      if (s(r.inicio) <= d) regra = r; else break;
    }
  }
  if (!regra) return tab === "instalacao" ? toFloat(ou(p.comissao_aliquota, 0)) : 0;
  const k = chaveNome(vendedor);
  let pessoa = null;
  for (const x0 of asList(ou(regra.pessoas, []))) {
    const x = asMap(x0);
    if (chaveNome(x.nome) === k) { pessoa = x; break; }
  }
  return toFloat(pessoa && pessoa.comissao !== null && pessoa.comissao !== undefined
    ? pessoa.comissao : ou(regra.comissao_padrao, 0));
}
function comissaoEfetiva(r, p, tab = "instalacao", dataVenda = null, base = null) {
  const manual = tab === "instalacao" ? numOrNone(r.comissao) : null;
  if (manual !== null) return manual;
  let dv = dataVenda;
  if (dv === null || dv === undefined) {
    dv = ou(r[DATA_VENDA[tab] || "inicio"], tab === "preventiva" ? r.primeiro_vencimento : null);
    if (!truthy(dv)) dv = null;
  }
  const regras = Array.isArray(p._regras_com) ? p._regras_com : [];
  const taxa = aliquotaComissao(regras, p, r.vendedor, dv, tab);
  return (base === null ? num(r.venda_valor) : base) * taxa;
}
function recebidoBase(tab, r) {
  let base = num(r.entrada) + num(r.final);
  if (tab === "instalacao") base = Math.max(base, num(r.total_recebido_planilha));
  return base + num(r.recebido_contas);
}
function calcInstalacao(r, p) {
  const venda = num(r.venda_valor);
  const imp = impostos("instalacao", r, p, true);
  const iss = num(imp.iss);
  const inst = instalacaoEfetiva(r, p);
  const comissao = comissaoEfetiva(r, p);
  const custoBruto = num(r.compra_kit) + inst + num(r.material) + num(r.material_externo) + num(r.art)
    + iss + comissao + num(r.mao_obra) + num(r.bonificacao);
  const custoTotal = custoBruto - num(r.repasse_valor);
  const lucro = venda - custoTotal;
  const out = {
    valor_nf_calc: round2(valorNfInstalacao(r)), iss: round2(iss),
    instalacao_calc: round2(inst), comissao_calc: round2(comissao), custo_total: round2(custoTotal),
    lucro: round2(lucro), pct_custo: safeDiv(custoTotal, venda),
  };
  Object.assign(out, oficial(venda, lucro, num(imp.venda), p, ""));
  out.impostos_simulados = imp.simulado;
  out.base_impostos = round2(num(imp.base));
  out.total_recebido = round2(recebidoBase("instalacao", r));
  out.a_receber = round2(venda - recebidoBase("instalacao", r));
  return out;
}
function calcManutencao(r, p) {
  const venda = num(r.venda_valor);
  let valorNf = numOrNone(r.valor_nf);
  if (valorNf === null) valorNf = venda;
  const imp = impostos("manutencao", r, p, true);
  const imposto = num(imp.iss);
  const total = recebidoBase("manutencao", r);
  const custo = num(r.instalacao) + imposto + num(r.material) + num(r.material_externo) + num(r.art) + num(r.mao_obra);
  const lucro = total - custo;
  const of = oficial(venda, venda - custo, num(imp.venda), p, "OK");
  of.margem_planilha = safeDiv(lucro, total);
  of.impostos_simulados = imp.simulado;
  of.base_impostos = round2(num(imp.base));
  const out = {
    valor_nf_calc: round2(valorNf), imposto: round2(imposto), total: round2(total),
    custo_total: round2(custo), lucro: round2(lucro), pct_custo: safeDiv(custo, total),
  };
  Object.assign(out, of);
  out.a_receber = round2(venda - total);
  return out;
}
function calcContinua(r, p) {
  const venda = num(r.venda_valor);
  const pago = s(r.status).trim().toUpperCase() === "PAGO";
  const imp = impostos("continua", r, p, true);
  const imposto = num(imp.iss);
  const custo = num(r.instalacao) + imposto + num(r.material) + num(r.material_externo) + num(r.art);
  if (!pago || venda === 0) {
    return {
      imposto: round2(imposto), custo_total: round2(custo), lucro: null, pct_custo: null, margem: null,
      alerta: "", pis_cofins: null, resultado: null, margem_planilha: null,
    };
  }
  const lucro = venda - custo;
  const out = {
    imposto: round2(imposto), custo_total: round2(custo), lucro: round2(lucro),
    pct_custo: safeDiv(custo, venda),
  };
  Object.assign(out, oficial(venda, lucro, num(imp.venda), p, "OK"));
  return out;
}

// ------------------------------------------------------- relatorios/Dre.java
const VISOES = ["TOTAL", "ILUMINAR", "LUMERIS"];
const INST_COD = [20, 21, 22, 23, 24, 25, 26, 27, 62, 73];
const ADM_COD = [34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 63, 65];
const RB_COD = [1, 2, 3, 4, 5, 6, 64];
const DED_COD = [7, 8, 9, 10, 11, 12, 13, 66, 67];
const COM_COD = [28, 29, 30, 31, 32, 33, 70];
const CMV_COD = [14, 15, 16, 17, 18, 19];
const COD_REPASSE = 68;
const OUTRAS_REC = [49, 52];
const OUTRAS_DESP = [50, 51];
const FORA_DRE = [69, 71, 72];
const FORA_COD = [71, 72, 69];
const ANO_CBS = 2027;
const COD_FOLHA = [25, 26, 30, 34, 35, 42, 46];
const COD_GUIA_MES_SEGUINTE = [10, 44, 45];
const DIA_LIMITE_FOLHA = 10;
const TABS = ["instalacao", "manutencao", "continua", "seguros", "custos", "operacional"];

const digitos = (t) => t.length > 0 && /^\d+$/.test(t);
// competencia_custo: (ano, mês) da DRE de um lançamento de Custos.
function competenciaCusto(r, ano, mes) {
  const code = intOuNulo(r.codigo);
  if (code === null) return [ano, mes];
  const ref = s(r.folha_ref);
  if (ref.length >= 4 && digitos(ref.slice(0, 4)) && ref.length >= 5 && ref[4] === "-"
      && digitos(ref.slice(5, Math.min(7, ref.length)))
      && (COD_FOLHA.includes(code) || COD_GUIA_MES_SEGUINTE.includes(code))) {
    return [parseInt(ref.slice(0, 4), 10), parseInt(ref.slice(5, Math.min(7, ref.length)), 10)];
  }
  const anterior = mes === 1 ? [ano - 1, 12] : [ano, mes - 1];
  if (COD_GUIA_MES_SEGUINTE.includes(code)) return anterior;
  if (COD_FOLHA.includes(code)) {
    let d = parseDate(r.vencimento);
    if (d === null) d = parseDate(r.data_pagamento);
    let dia;
    if (d !== null) dia = diaDe(d);
    else { const nd = num(r.dia); dia = nd !== 0 ? Math.trunc(nd) : 0; }
    if (dia >= 1 && dia <= DIA_LIMITE_FOLHA) return anterior;
  }
  return [ano, mes];
}

const chaveBaixa = (origem, ref) => `${str(origem)}\u0000${str(ref)}`;
function baixa(data, tab, id) {
  const b = data.contas_baixas;
  if (!b || typeof b !== "object") return null;
  return b[chaveBaixa(tab, id)] || null;
}

// load_all: parâmetros e todas as tabelas de uma vez (+ ganchos vazios).
// Consultas em paralelo + cache curto por instância: antes eram ~15
// viagens sequenciais ao banco por abertura de Relatórios/DRE/Painel.
let loadAllCache = null;
let loadAllCacheEm = 0;
let loadAllVoando = null;
async function loadAll(p0) {
  // Cache curto + dedupe: antes o cache so valia com p0=null e todas as
  // rotas de Relatorios passam p, entao 20 usuarios = 20 loadAll simultaneos.
  if (loadAllCache && Date.now() - loadAllCacheEm < 10000) {
    return { p: p0 || loadAllCache.p, data: loadAllCache.data };
  }
  if (!loadAllVoando) {
    loadAllVoando = loadAllSemCache(p0)
      .then((resultado) => { loadAllCache = resultado; loadAllCacheEm = Date.now(); return resultado; })
      .finally(() => { loadAllVoando = null; });
  }
  const resultado = await loadAllVoando;
  return { p: p0 || resultado.p, data: resultado.data };
}
async function loadAllSemCache(p0) {
  const [p, tabs, dadosMensais, baixasRows, estoqueInternas, reqMes, plano, empsRows, pvRows] =
    await Promise.all([
      p0 || paramsGet(),
      Promise.all(TABS.map((t) => all(`SELECT * FROM ${t} ORDER BY id`))),
      all("SELECT * FROM dados_mensais"),
      all("SELECT origem, ref, SUM(COALESCE(baixa_valor, valor)) AS s, MAX(baixa_data) AS d " +
        "FROM contas_parcelas WHERE baixa_data IS NOT NULL GROUP BY origem, ref"),
      estoqueCore.saidasInternas(), // gancho estoque (Fase 6)
      estoqueCore.requisicaoPorMes(),
      all("SELECT * FROM plano_contas ORDER BY codigo"),
      all("SELECT * FROM empresas"),
      all("SELECT id, vig_inicio, primeiro_vencimento FROM preventiva"),
    ]);
  const data = {};
  TABS.forEach((t, i) => { data[t] = tabs[i]; });
  data.dados_mensais = dadosMensais;
  const baixas = {};
  for (const b of baixasRows) {
    baixas[chaveBaixa(b.origem, b.ref)] = [truthy(b.s) ? num(b.s) : 0, b.d];
  }
  data.contas_baixas = baixas;
  data.estoque_internas = estoqueInternas;
  const fiscal = require("./fiscal");
  [data.nfe_vendas, data.creditos_ibs_cbs, data.bonus_operacional] = await Promise.all([
    fiscal.vendasParaDre(), fiscal.creditosIbsCbs(), require("./bonus-operacional").custosEquipe(), // linha 73
  ]);
  // aplicarRequisicao (Dre.java): requisição automática sobrescreve
  // dados_mensais.estoque_saidas nos meses que ela cobre.
  if (Object.keys(reqMes).length) {
    data.dados_mensais = data.dados_mensais.filter((r) =>
      !(r.indicador === "estoque_saidas" &&
        reqMes[`${r.ano}-${String(r.mes).padStart(2, "0")}`] !== undefined));
    for (const [ym, valor] of Object.entries(reqMes)) {
      data.dados_mensais.push({ ano: Number(ym.slice(0, 4)), mes: Number(ym.slice(5, 7)),
        indicador: "estoque_saidas", empresa: "GERAL", valor });
    }
  }
  data.plano = plano;
  const emps = {};
  for (const r of empsRows) emps[str(r.nome)] = r;
  data.empresas = emps;
  const pv = {};
  for (const r of pvRows) {
    pv[r.id] = ou(r.vig_inicio, r.primeiro_vencimento);
  }
  data.preventiva_venda = pv;
  data.bonus_comercial = await require("./comercial").itensDreBonus(p); // ComercialMetas.itensDre (linha 70)
  return { p, data };
}

const isTerceirizada = (equipe) => s(equipe).trim().toLowerCase().startsWith("terc");
const isMista = (equipe) => s(equipe).trim().toLowerCase().startsWith("mist");
const temTerceiro = (equipe) => isTerceirizada(equipe) || isMista(equipe);
function empresaDo(r, p, tabela) {
  const chave = tabela === "continua" || tabela === "seguros" ? "empresa_padrao_abas" : "empresa_conta_azul";
  return normEmpresa(r.empresa, normEmpresa(ou(p[chave], p.empresa_conta_azul)));
}
function flag(p, chave) {
  const v = Object.prototype.hasOwnProperty.call(p, chave) ? p[chave] : "0";
  return ["1", "true", "sim", "s", "on"].includes(str(v).trim().toLowerCase());
}
function tipoSeguro(r) {
  const n = s(r.numero).trim().toUpperCase();
  if (n.startsWith("IMS")) return 5;
  if (n.startsWith("ISS") || n.startsWith("LSS")) return 6; // ISS antigo = LSS (28/12/2026)
  return null;
}
function corteReais(p) {
  const d = parseDate(p.impostos_reais_desde);
  return d !== null ? d : "2026-12-01";
}
const pisModo = (p) => (Object.prototype.hasOwnProperty.call(p, "pis_cofins_modo") ? p.pis_cofins_modo : "planilha");

// collect: L[empresa][código] = 12 meses + avisos (+ rastro p/ origem).
function collect(p, data, ano, soReais = true, rastro = null) {
  const corte = corteReais(p);
  const L = {};
  const pisAuto = {};
  const autoAmt = {};
  const pisRastro = {};
  const aviso = {};
  let orig = {};
  const rot = (a, b) => `${s(a)} · ${s(b)}`;
  function de(obj) {
    if (!rastro) return;
    orig = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== null && v !== undefined && v !== "") orig[k] = v;
    }
  }
  function anota(emp, code, m, v, extra) {
    if (rastro && v !== 0) {
      const it = { ...orig, ...(extra || {}), valor: round2(v) };
      const k = `${emp}|${code}|${m}`;
      (rastro[k] = rastro[k] || []).push(it);
    }
  }
  function add(emp, code, d, v, auto = false) {
    if (d === null || anoDe(d) !== ano || v === 0 || !L[emp] || !(code in L[emp])) return;
    const m = mesDeIso(d) - 1;
    L[emp][code][m] += v;
    anota(emp, code, m, v, auto ? { auto: true } : null);
    if (auto) {
      const k = `${emp}|${code}`;
      (autoAmt[k] = autoAmt[k] || z12())[m] += v;
    }
  }
  function ibsCbs(emp, d, ibs, cbs) {
    if (d === null || anoDe(d) !== ano) return;
    if (ano >= ANO_CBS) {
      add(emp, 66, d, cbs);
      add(emp, 67, d, ibs);
    } else {
      aviso.ibs_cbs_teste[emp][mesDeIso(d) - 1] += ibs + cbs;
    }
  }
  let autoKit, autoCom, autoSeg, autoIss;
  function tributos(tab, r, emp, d) {
    const imp = impostos(tab, r, p, false);
    if (soReais && d !== null && d >= corte && imp.fonte !== "notas") {
      if (anoDe(d) === ano && (truthy(imp.emitida) || ["1", "1.0", "True"].includes(s(r.simular_impostos)))) {
        aviso.projeto_sem_nota.push({
          projeto: ou(ou(r.id_projeto, r.id_contrato), r.numero) ?? null,
          cliente: r.cliente === undefined ? null : r.cliente, conclusao: d, tab,
          id: r.id === undefined ? null : r.id,
        });
      }
      return;
    }
    if (rastro) {
      orig.fonte_imposto = imp.fonte === "notas" ? "notas emitidas no sistema" : "cadastro do projeto (status e valor da NF)";
      if (truthy(imp.notas)) orig.notas = imp.notas;
      orig.base = round2(truthy(imp.base) ? num(imp.base) : 0);
    }
    if (autoIss) add(emp, 9, d, num(imp.iss));
    add(emp, 7, d, num(imp.icms));
    ibsCbs(emp, d, num(imp.ibs), num(imp.cbs));
    if (!truthy(imp.simples) && d !== null && anoDe(d) === ano && ano < ANO_CBS) {
      const venda = num(imp.venda);
      const m = mesDeIso(d) - 1;
      pisAuto[emp][m] += venda;
      if (rastro && venda !== 0) {
        const it = { ...orig, valor: round2(venda) };
        const k = `${EMPRESAS.indexOf(emp)}|${m}`;
        (pisRastro[k] = pisRastro[k] || []).push(it);
      }
    }
    delete orig.fonte_imposto;
    delete orig.notas;
    delete orig.base;
  }

  const plano = asList(data.plano);
  for (const e of EMPRESAS) {
    const x = {};
    for (const c of plano) x[cod(c.codigo)] = z12();
    L[e] = x;
    pisAuto[e] = z12();
  }
  const t1 = {}, t2 = {}, t3 = {};
  for (const e of EMPRESAS) { t1[e] = z12(); t2[e] = z12(); t3[e] = z12(); }
  aviso.sem_codigo = [];
  aviso.sem_equipe = [];
  aviso.pis_cofins_estimado = [];
  aviso.status_fora = [];
  aviso.seguro_sem_prefixo = [];
  aviso.pis_cofins_real_ignorado = 0;
  aviso.pagamento_via_projeto = [];
  aviso.ibs_cbs_teste = t1;
  aviso.custos_receita_64 = [];
  aviso.nfe_avulsa_cliente_projeto = [];
  aviso.ibs_cbs_credito_teste = t2;
  aviso.ibs_cbs_credito = t3;
  aviso.credito_sem_direito = 0;
  aviso.projeto_sem_nota = [];
  aviso.impostos_reais_desde = corte;
  aviso.provisao_competencia = [];
  const viaProjeto = new Map();
  autoKit = flag(p, "auto_kit");
  autoCom = flag(p, "auto_comissao");
  autoSeg = flag(p, "auto_seguradora");
  autoIss = flag(p, "auto_iss");

  for (const r of asList(data.instalacao)) {
    const d = parseDate(r.data_conclusao);
    if (d === null) continue;
    const emp = empresaDo(r, p, null);
    de({ tipo: "projeto", tab: "instalacao", id: r.id, rotulo: rot(r.id_projeto, r.cliente),
      data: d, regra: "entrega técnica (data de conclusão)" });
    add(emp, 1, d, num(r.venda_valor));
    if (autoKit) {
      add(emp, 14, d, num(r.compra_kit));
      add(emp, 68, d, num(r.repasse_valor));
    }
    add(emp, 15, d, num(r.material), true);
    add(emp, 16, d, num(r.material_externo), true);
    if (temTerceiro(r.equipe)) add(emp, 20, d, instalacaoEfetiva(r, p));
    else if (s(r.equipe).trim() === "" && anoDe(d) === ano) {
      aviso.sem_equipe.push(r.id_projeto === undefined ? null : r.id_projeto);
    }
    add(emp, 21, d, num(r.art), true);
    if (autoCom) add(emp, 28, d, comissaoEfetiva(r, p));
    tributos("instalacao", r, emp, d);
  }

  for (const r of asList(data.manutencao)) {
    const d = parseDate(r.data_conclusao);
    if (d === null) continue;
    const emp = empresaDo(r, p, null);
    de({ tipo: "projeto", tab: "manutencao", id: r.id, rotulo: rot(r.id_projeto, r.cliente),
      data: d, regra: "entrega técnica (data de conclusão)" });
    add(emp, ehVendaMaterial(r.id_projeto) ? 64 : 2, d, num(r.venda_valor));
    if (temTerceiro(r.equipe)) add(emp, 20, d, num(r.instalacao));
    add(emp, 15, d, num(r.material), true);
    add(emp, 16, d, num(r.material_externo), true);
    add(emp, 21, d, num(r.art), true);
    if (autoCom) add(emp, 28, d, comissaoEfetiva(r, p, "manutencao", null, null));
    tributos("manutencao", r, emp, d);
  }

  const pv = data.preventiva_venda && typeof data.preventiva_venda === "object" ? data.preventiva_venda : {};
  for (const r of asList(data.continua)) {
    if (s(r.status).trim().toUpperCase() !== "PAGO") continue;
    const d = parseDate(r.vencimento);
    if (d === null) continue;
    const emp = empresaDo(r, p, "continua");
    de({ tipo: "projeto", tab: "continua", id: r.id, rotulo: `${rot(r.id_contrato, r.cliente)} (boleto pago)`,
      data: d, regra: "boleto PAGO, no mês do vencimento" });
    add(emp, 3, d, num(r.venda_valor));
    if (temTerceiro(r.equipe)) add(emp, 20, d, num(r.instalacao));
    add(emp, 15, d, num(r.material), true);
    add(emp, 16, d, num(r.material_externo), true);
    add(emp, 21, d, num(r.art), true);
    if (autoCom) {
      const vendaCt = ou(r.contrato_id === null || r.contrato_id === undefined ? null : pv[r.contrato_id], r.vencimento);
      add(emp, 28, d, comissaoEfetiva(r, p, "continua", truthy(vendaCt) ? vendaCt : null, null));
    }
    tributos("continua", r, emp, d);
  }

  for (const r of asList(data.seguros)) {
    let d = parseDate(r.data);
    if (d === null) d = parseDate(r.data_recebimento);
    if (d === null || anoDe(d) !== ano) continue;
    const emp = empresaDo(r, p, "seguros");
    de({ tipo: "projeto", tab: "seguros", id: r.id, rotulo: rot(r.numero, r.cliente), data: d });
    const code = tipoSeguro(r);
    if (code === null) {
      if (num(r.valor) !== 0) aviso.seguro_sem_prefixo.push(r.numero === undefined ? null : r.numero);
      continue;
    }
    add(emp, code, d, num(r.valor));
    tributos("seguros", r, emp, d);
    if (autoSeg) add(emp, 27, d, num(r.seguradora));
    if (autoCom) add(emp, 28, d, comissaoEfetiva(r, p, "seguros", null, num(r.valor)));
  }

  for (const b of asList(data.bonus_comercial)) {
    const d = parseDate(b.data);
    if (d === null || anoDe(d) !== ano) continue;
    de({ tipo: "bonus", rotulo: b.rotulo, data: d, regra: b.regra });
    for (const [emp, v] of Object.entries(asMap(ou(b.por_empresa, {})))) {
      if (emp in L) add(emp, 70, d, num(v));
    }
  }

  for (const b of asList(data.bonus_operacional)) {
    const d = parseDate(b.data);
    if (d === null || anoDe(d) !== ano) continue;
    de({ tipo: "projeto", tab: "instalacao", id: b.ref, rotulo: b.rotulo, data: d, regra: "bonificação operacional" });
    add(empresaDo(b, p, null), 73, d, num(b.valor));
  }

  const pis = asMap(ou(p._pis, {}));
  const empresas = data.empresas || {};
  for (const v of asList(data.nfe_vendas)) {
    const d = parseDate(v.data);
    const emp = normEmpresa(v.empresa, "ILUMINAR");
    const dtxt = s(v.data);
    de({ tipo: "nota", nota_id: v.id, notas: [v.id], rotulo: `NF-e ${s(v.numero)} · ${s(v.cliente)}`,
      data: dtxt.slice(0, 10), regra: "NF-e de produto sem projeto, no mês da emissão" });
    const linhas = asList(v.linhas);
    for (const x of linhas) {
      const cv = asList(x);
      add(emp, toInt(cv[0]), d, num(cv[1]));
    }
    ibsCbs(emp, d, num(v.ibs), num(v.cbs));
    const cfgE = empresas[emp];
    if (d !== null && anoDe(d) === ano && ano < ANO_CBS && !ehSimples(cfgE ? cfgE.regime : null)) {
      const m = mesDeIso(d) - 1;
      pisAuto[emp][m] += num(v.base_pis) * num(pis[emp]);
      if (rastro && num(v.base_pis) !== 0) {
        const it = { ...orig, base: round2(num(v.base_pis)), valor: round2(num(v.base_pis) * num(pis[emp])) };
        const k = `${EMPRESAS.indexOf(emp)}|${m}`;
        (pisRastro[k] = pisRastro[k] || []).push(it);
      }
    }
    if (linhas.length > 0 && toInt(asList(linhas[0])[0]) === 64 && d !== null && anoDe(d) === ano) {
      const proj = projetoDoCliente(data, v.tomador, v.cliente);
      if (proj !== null) {
        aviso.nfe_avulsa_cliente_projeto.push({
          nota: v.numero === undefined ? null : v.numero, empresa: emp,
          data: v.data === undefined ? null : v.data, cliente: v.cliente === undefined ? null : v.cliente,
          projeto: proj,
        });
      }
    }
  }

  for (const c of asList(data.creditos_ibs_cbs)) {
    const d = parseDate(c.data);
    if (d === null || anoDe(d) !== ano) continue;
    const emp = normEmpresa(c.empresa, "ILUMINAR");
    if (!truthy(c.credito)) {
      aviso.credito_sem_direito = num(aviso.credito_sem_direito) + num(c.cbs) + num(c.ibs);
      continue;
    }
    const cred = num(c.cbs) + num(c.ibs);
    const m = mesDeIso(d) - 1;
    t3[emp][m] += cred;
    if (ano >= ANO_CBS) {
      if (L[emp][66]) L[emp][66][m] -= num(c.cbs);
      if (L[emp][67]) L[emp][67][m] -= num(c.ibs);
      const dtxt = s(c.data);
      de({ tipo: "nota_recebida", recebida_id: c.id,
        rotulo: `Crédito da NF de compra ${s(c.numero)} · ${s(c.fornecedor)}`, data: dtxt.slice(0, 10) });
      anota(emp, 66, m, -num(c.cbs), null);
      anota(emp, 67, m, -num(c.ibs), null);
    } else {
      t2[emp][m] += cred;
    }
  }

  const manual = [];
  const manualVisto = new Set();
  for (const r of asList(data.custos)) {
    const v = num(r.valor);
    if (v === 0) continue;
    const aL = i0(r.ano), mesL = i0(r.mes);
    if (!(mesL >= 1 && mesL <= 12) || (aL !== ano && aL !== ano + 1)) continue;
    const [aC, mes] = competenciaCusto(r, aL, mesL);
    if (aC !== ano || !(mes >= 1 && mes <= 12)) continue;
    const st = s(r.status).trim().toUpperCase();
    const mesmo = aC === aL && mes === mesL;
    if (st === "AGENDADO" && !mesmo) {
      aviso.provisao_competencia.push({
        descricao: r.descricao === undefined ? null : r.descricao, mes, valor: v,
      });
    } else if (st !== "OK") {
      aviso.status_fora.push({
        descricao: r.descricao === undefined ? null : r.descricao, mes,
        status: ou(r.status, "(vazio)"),
      });
      continue;
    }
    const emp = empresaDo(r, p, null);
    const dataR = ou(ou(r.data_pagamento, r.vencimento), `${ano}-${mm(mes)}-01`);
    de({ tipo: "custo", tab: "custos", id: r.id, rotulo: ou(r.descricao, "(sem descrição)"),
      fornecedor: r.fornecedor, data: dataR,
      regra: mesmo ? "Custos fixos / variáveis (mês do lançamento)"
        : `competência ${mm(mes)}/${aC} (lançado em ${mm(mesL)}/${aL}: folha e guias entram no mês a que se referem)` });
    const code = r.codigo;
    const sp = r.so_pagamento;
    const temCod = code !== null && code !== undefined && code !== "";
    let gerado = false;
    if (temCod) {
      const c = toInt(code);
      gerado = c === 14 ? autoKit : c === 28 ? autoCom : c === 9 ? autoIss : c === 20;
    }
    const sp1 = (typeof sp === "number" && sp === 1) || sp === true;
    if (sp1 || ((sp === null || sp === undefined || sp === "") && gerado)) {
      if (temCod) {
        const c = toInt(code);
        let x = viaProjeto.get(c);
        if (!x) { x = { codigo: c, qtd: 0, valor: 0 }; viaProjeto.set(c, x); }
        x.qtd += 1;
        x.valor += v;
      }
      continue;
    }
    if (!temCod) {
      aviso.sem_codigo.push({
        descricao: r.descricao === undefined ? null : r.descricao, mes, empresa: emp, valor: v,
      });
      continue;
    }
    const c = toInt(code);
    if (c === 8 && pisModo(p) === "planilha") {
      aviso.pis_cofins_real_ignorado += 1;
      continue;
    }
    if (c === 15 || c === 16 || c === 21) {
      const k = `${emp}|${c}|${mes - 1}`;
      if (!manualVisto.has(k)) { manualVisto.add(k); manual.push([emp, c, mes - 1]); }
    }
    if (c === 64) {
      aviso.custos_receita_64.push({
        descricao: r.descricao === undefined ? null : r.descricao, mes, empresa: emp, valor: v,
      });
    }
    add(emp, c, isoDia(ano, mes, 1), v);
  }

  for (const st of asList(data.estoque_internas)) {
    const dtxt = s(st.data);
    de({ tipo: "estoque", id: st.id, rotulo: `Requisição do estoque · ${ou(st.centro, "centro interno")}`,
      data: dtxt.slice(0, 10) });
    add(normEmpresa(st.empresa, "ILUMINAR"), toInt(st.codigo), parseDate(st.data), num(st.valor));
  }

  aviso.pagamento_via_projeto = [...viaProjeto.keys()].sort((a, b) => a - b).map((c) => viaProjeto.get(c));

  for (const [emp, code, m] of manual) {
    const a = autoAmt[`${emp}|${code}`];
    if (L[emp][code]) L[emp][code][m] -= a ? a[m] : 0;
    if (rastro) {
      const k = `${emp}|${code}|${m}`;
      if (k in rastro) rastro[k] = rastro[k].filter((x) => !truthy(x.auto));
    }
  }

  const modo = pisModo(p);
  for (const emp of EMPRESAS) {
    const cfg = empresas[emp] || {};
    if (ehSimples(cfg.regime)) continue;
    for (let m = 0; m < 12; m++) {
      if (!L[emp][8]) continue;
      if (modo === "planilha") {
        L[emp][8][m] = pisAuto[emp][m];
        if (rastro) rastro[`${emp}|8|${m}`] = pisRastro[`${EMPRESAS.indexOf(emp)}|${m}`] || [];
      } else if (truthy(cfg.estimar_pis_cofins) && pisAuto[emp][m] !== 0 && L[emp][8][m] === 0) {
        L[emp][8][m] = pisAuto[emp][m];
        if (rastro) rastro[`${emp}|8|${m}`] = pisRastro[`${EMPRESAS.indexOf(emp)}|${m}`] || [];
        aviso.pis_cofins_estimado.push({ empresa: emp, mes: m + 1 });
      }
    }
  }
  return { L, aviso };
}

function projetoDoCliente(data, doc, nome) {
  const d = s(doc).replace(/\D/g, "");
  const alvo = s(nome).replace(/\s+/g, " ").trim().toUpperCase();
  for (const tab of ["instalacao", "manutencao"]) {
    for (const r of asList(data[tab])) {
      const cli = s(r.cliente).replace(/\s+/g, " ").trim().toUpperCase();
      const docR = s(ou(r.cpf_cnpj, r.documento)).replace(/\D/g, "");
      if ((d !== "" && docR !== "" && d === docR)
          || (alvo !== "" && alvo.length >= 6 && cli !== "" && (cli.includes(alvo) || alvo.includes(cli)))) {
        return `${s(r.id_projeto)} ${s(r.cliente)}`.trim();
      }
    }
  }
  return null;
}

// consolidar: TOTAL soma as empresas e zera 51/52 (eliminado intragrupo).
function consolidar(L, visao0) {
  const visao = (visao0 === null || visao0 === undefined || visao0 === "" ? "TOTAL" : String(visao0)).toUpperCase();
  const out = {};
  const elim = {};
  if (visao === "TOTAL") {
    for (const c of Object.keys(L[EMPRESAS[0]])) {
      const v = z12();
      for (let m = 0; m < 12; m++) {
        let t = 0;
        for (const e of EMPRESAS) t += L[e][c][m];
        v[m] = t;
      }
      out[c] = v;
    }
    elim[51] = out[51] ? [...out[51]] : z12();
    elim[52] = out[52] ? [...out[52]] : z12();
    out[51] = z12();
    out[52] = z12();
    return { lines: out, eliminado: elim };
  }
  for (const [c, v] of Object.entries(L[visao])) out[c] = [...v];
  elim[51] = z12();
  elim[52] = z12();
  return { lines: out, eliminado: elim };
}

function sumCod(lines, codes) {
  const out = z12();
  for (let m = 0; m < 12; m++) {
    let t = 0;
    for (const c of codes) t += (lines[c] || z12())[m];
    out[m] = t;
  }
  return out;
}
const subArr = (a, b) => a.slice(0, Math.min(a.length, b.length)).map((x, i) => x - b[i]);
function addArr(...arrs) {
  if (arrs.length === 0) return [];
  const n = Math.min(...arrs.map((a) => a.length));
  const out = Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let t = 0;
    for (const a of arrs) t += a[i];
    out[i] = t;
  }
  return out;
}
const linha = (lines, c) => lines[c] || z12();

// series_from_lines: totais e subtotais da DRE (+ fixos/variáveis por natureza).
function seriesFromLines(lines, plano) {
  const S = {};
  S.rb = sumCod(lines, RB_COD);
  S.ded = sumCod(lines, DED_COD);
  S.rl = subArr(S.rb, S.ded);
  S.cmv_bruto = sumCod(lines, CMV_COD);
  S.cmv = COD_REPASSE in lines ? subArr(S.cmv_bruto, lines[COD_REPASSE]) : S.cmv_bruto;
  S.inst = sumCod(lines, INST_COD);
  S.lb = subArr(subArr(S.rl, S.cmv), S.inst);
  S.com = sumCod(lines, COM_COD.filter((c) => c in lines));
  S.adm = sumCod(lines, ADM_COD);
  const rec = OUTRAS_REC.filter((c) => c in lines).map((c) => lines[c]);
  const desp = OUTRAS_DESP.map((c) => linha(lines, c));
  S.outras = subArr(addArr(...rec), addArr(...desp));
  S.ebitda = subArr(subArr(addArr(S.lb, S.outras), S.com), S.adm);
  S.ebit = [...S.ebitda];
  S.fin = subArr(
    addArr(linha(lines, 53), linha(lines, 54), linha(lines, 55)),
    addArr(linha(lines, 56), linha(lines, 57), linha(lines, 58), linha(lines, 59)));
  S.lair = addArr(S.ebit, S.fin);
  S.ir = sumCod(lines, [60, 61]);
  S.ll = subArr(S.lair, S.ir);
  const fix = [], varr = [];
  for (const c of plano) {
    if (c.natureza === "Fixo") fix.push(cod(c.codigo));
    if (c.natureza === "Variável") varr.push(cod(c.codigo));
  }
  S.fixos = sumCod(lines, fix);
  S.variaveis = sumCod(lines, varr);
  return S;
}
const pctArr = (a, b) => a.slice(0, Math.min(a.length, b.length)).map((x, i) => safeDiv(x, b[i]));

// compute: linhas da DRE na ordem do Java.
function dreCompute(carga, visao, ano0) {
  const { p, data } = carga;
  const ano = toInt(ou(ano0, p.ano));
  const col = collect(p, data, ano);
  const cons = consolidar(col.L, visao);
  const lines = cons.lines;
  const planoL = asList(data.plano);
  const S = seriesFromLines(lines, planoL);
  const rlTotal = soma(S.rl);
  const rows = [];
  const plano = {};
  for (const x of planoL) plano[cod(x.codigo)] = x;
  const row = (tipo, codigo, nome, vals) => {
    const tot = soma(vals);
    return { tipo, codigo, nome, valores: [...vals], total: tot, av: safeDiv(tot, rlTotal) };
  };
  const pctRow = (nome, a, b) => ({
    tipo: "pct", codigo: null, nome, valores: pctArr(a, b),
    total: safeDiv(soma(a), soma(b)), av: null,
  });
  const section = (titulo, codes) => {
    rows.push({ tipo: "secao", codigo: null, nome: titulo, valores: null });
    for (const cd of codes) {
      const r = row("conta", cd, str(plano[cd].nome), linha(lines, cd));
      r.natureza = plano[cd].natureza === undefined ? null : plano[cd].natureza;
      rows.push(r);
    }
  };
  const ded = DED_COD.filter((x) => x in plano);
  section("RECEITA BRUTA", RB_COD);
  rows.push(row("subtotal", null, "(=) Receita bruta", S.rb));
  section("DEDUÇÕES DA RECEITA", ded);
  rows.push(row("subtotal", null, "(−) Total de deduções", S.ded));
  rows.push(row("total", null, "(=) RECEITA LÍQUIDA", S.rl));
  section("CMV – EQUIPAMENTOS E MATERIAIS", CMV_COD);
  if (COD_REPASSE in plano) {
    const r = row("conta", COD_REPASSE, `(−) ${str(plano[COD_REPASSE].nome)}`, linha(lines, COD_REPASSE));
    r.natureza = plano[COD_REPASSE].natureza === undefined ? null : plano[COD_REPASSE].natureza;
    r.reduz = true;
    rows.push(r);
  }
  rows.push(row("subtotal", null, "(−) Total CMV", S.cmv));
  section("CUSTOS DE INSTALAÇÃO E SERVIÇOS", INST_COD);
  rows.push(row("subtotal", null, "(−) Total custos de instalação e serviços", S.inst));
  rows.push(row("total", null, "(=) LUCRO BRUTO", S.lb));
  rows.push(pctRow("Margem bruta %", S.lb, S.rl));
  section("DESPESAS COMERCIAIS", COM_COD.filter((x) => x in plano));
  rows.push(row("subtotal", null, "(−) Total despesas comerciais", S.com));
  section("DESPESAS ADMINISTRATIVAS", ADM_COD);
  rows.push(row("subtotal", null, "(−) Total despesas administrativas", S.adm));
  section("OUTRAS RECEITAS E DESPESAS OPERACIONAIS", [49, 50, 51, 52].filter((x) => x in plano));
  rows.push(row("subtotal", null, "(+/−) Total outras operacionais", S.outras));
  rows.push(row("total", null, "(=) EBITDA", S.ebitda));
  rows.push(pctRow("Margem EBITDA %", S.ebitda, S.rl));
  rows.push(row("total", null, "(=) EBIT – RESULTADO OPERACIONAL", S.ebit));
  rows.push(pctRow("Margem EBIT %", S.ebit, S.rl));
  section("RESULTADO FINANCEIRO", [53, 54, 55, 56, 57, 58, 59]);
  rows.push(row("subtotal", null, "(+/−) Resultado financeiro líquido", S.fin));
  rows.push(row("total", null, "(=) LUCRO ANTES DO IR/CSLL", S.lair));
  section("IMPOSTOS SOBRE O LUCRO", [60, 61]);
  rows.push(row("subtotal", null, "(−) Total IRPJ e CSLL", S.ir));
  rows.push(row("total", null, "(=) LUCRO LÍQUIDO DO PERÍODO", S.ll));
  rows.push(pctRow("Margem líquida %", S.ll, S.rl));
  const fora = FORA_COD.filter((x) => x in plano);
  if (fora.length > 0) {
    section("MOVIMENTOS DE CAIXA FORA DO RESULTADO", fora);
    rows.push(row("subtotal", null, "(−) Total fora do resultado (não muda o lucro)", sumCod(lines, fora)));
  }
  const elim = {};
  for (const [c, v] of Object.entries(cons.eliminado)) elim[c] = [...v];
  return {
    visao: (visao === null || visao === undefined || visao === "" ? "TOTAL" : String(visao)).toUpperCase(),
    ano, linhas: rows, series: S, avisos: col.aviso, eliminado_intragrupo: elim,
    mes_fechamento: p.mes_fechamento === undefined ? null : p.mes_fechamento,
  };
}
function contasDe(D) {
  const out = {};
  for (const r of asList(D.linhas)) if (r.tipo === "conta") out[r.codigo] = r.valores;
  return out;
}

const REGRA_LINHA = {
  1: "Venda dos projetos de instalação, no mês da entrega técnica (data de conclusão).",
  2: "Venda dos projetos de manutenção, no mês da entrega técnica.",
  3: "Boletos da Manutenção Preventiva com status PAGO, no mês do vencimento.",
  7: "ICMS das NF-e (de projeto, no mês da entrega técnica; sem projeto, no mês da emissão). Devolução estorna.",
  8: "PIS/COFINS calculado: alíquota da empresa (Lucro Real) sobre o valor das notas do mês. Simples não tem.",
  9: "ISS das NFS-e dos projetos, no mês da entrega técnica. A partir do corte de impostos, só de nota emitida no sistema.",
  64: "Venda de material (MAT) concluída e NF-e de venda de mercadoria sem projeto, no mês da emissão.",
  68: "Nota de repasse do kit dos projetos de instalação, no mês da entrega técnica.",
  28: "Comissão dos projetos no mês da entrega técnica (Preventiva: boleto pago; seguro: data do registro). Taxa do vendedor "
    + "na regra comercial em vigor na data da venda (Comercial › Configurações); comissão digitada no projeto vale.",
  70: "Bônus dos vendedores calculado no Orçado × Realizado, no mês em que o período (decêndio, mês, trimestre, semestre ou ano) "
    + "fecha, dividido entre as empresas pela venda do período. Não gera conta a pagar.",
  73: "Bonificação operacional da equipe própria (Pessoas › Bonificação operacional): módulos × valor de cada pessoa no mês "
    + "da entrega técnica e homologação no mês da homologação, na empresa da obra. Não gera conta a pagar.",
  10: "DAS do Simples por competência: o pago num mês vai para o mês anterior.",
  66: "CBS das notas (cobrada a partir de 2027) menos o crédito das notas de compra.",
  67: "IBS das notas (cobrado a partir de 2027) menos o crédito das notas de compra.",
};

// Os ids de nota de cada item da origem viram os dados da nota (tipo, número, data, valores).
async function comNotas(o) {
  const ids = [...new Set(o.itens.flatMap((x) => asList(x.notas)))].filter(truthy);
  if (!ids.length) return o;
  const info = new Map((await all(`SELECT id, tipo, numero, data_emissao, status, valores FROM fiscal_notas WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(",")})`, ids)).map((r) => [r.id, r]));
  for (const x of o.itens) {
    if (!x.notas) continue;
    x.notas = x.notas.filter((n) => info.has(n)).map((n) => {
      const r = info.get(n);
      let v = {};
      try { v = JSON.parse(r.valores || "{}"); } catch { /* nota sem valores */ }
      return { id: n, tipo: r.tipo, numero: r.numero, data: s(r.data_emissao).slice(0, 10), status: r.status,
        total: num(v.total), iss: num(v.iss), icms: num(v.icms) };
    });
  }
  return o;
}

// origem (DRE clicável): rastro agrupado.
function dreOrigem(carga, visao0, ano0, codigo0, mes0) {
  const { p, data } = carga;
  const ano = toInt(ou(ano0, p.ano));
  const codigo = toInt(codigo0);
  const mes = truthy(mes0) ? toInt(mes0) : 0;
  const visao = (visao0 === null || visao0 === undefined || visao0 === "" ? "TOTAL" : String(visao0)).toUpperCase();
  const rastro = {};
  const col = collect(p, data, ano, true, rastro);
  const lines = consolidar(col.L, visao).lines;
  const plano = {};
  for (const x of asList(data.plano)) plano[cod(x.codigo)] = x;
  if (!(codigo in plano)) throw new ApiError("Linha da DRE inexistente.");
  const meses = mes >= 1 && mes <= 12 ? [mes - 1] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const emps = visao === "TOTAL" ? EMPRESAS : [visao];
  let soma0 = 0;
  for (const m of meses) soma0 += linha(lines, codigo)[m];
  const valor = round2(soma0);
  const agrup = new Map();
  if (!(visao === "TOTAL" && (codigo === 51 || codigo === 52))) {
    for (const e of emps) {
      for (const m of meses) {
        for (const it of rastro[`${e}|${codigo}|${m}`] || []) {
          const chave = JSON.stringify([it.tipo ?? null, it.tab ?? null, it.id ?? null,
            it.nota_id ?? null, it.recebida_id ?? null, it.rotulo ?? null, e]);
          let x = agrup.get(chave);
          if (!x) {
            x = {};
            for (const [k, v] of Object.entries(it)) if (k !== "valor" && k !== "auto") x[k] = v;
            x.empresa = e;
            x.valor = 0;
            agrup.set(chave, x);
          }
          x.valor = round2(num(x.valor) + num(it.valor));
        }
      }
    }
  }
  const itens = [...agrup.values()].filter((x) => Math.abs(num(x.valor)) >= 0.005);
  itens.sort((a, b) => {
    const d = -Math.abs(num(a.valor)) - (-Math.abs(num(b.valor)));
    if (d !== 0) return d;
    const ra = str(a.rotulo), rb = str(b.rotulo);
    return ra < rb ? -1 : ra > rb ? 1 : 0;
  });
  let somaItens = 0;
  for (const x of itens) somaItens += num(x.valor);
  somaItens = round2(somaItens);
  return {
    codigo, nome: plano[codigo].nome === undefined ? null : plano[codigo].nome,
    natureza: plano[codigo].natureza === undefined ? null : plano[codigo].natureza,
    visao, ano, mes: mes !== 0 ? mes : null, valor, itens, soma: somaItens,
    diferenca: round2(valor - somaItens),
    regra: codigo in REGRA_LINHA ? REGRA_LINHA[codigo] : null,
  };
}

// ------------------------------------------------------ relatorios/Kpis.java
const KPI_DEF = [
  ["receita_bruta", "Receita bruta", "R$", "RESULTADO E RENTABILIDADE"],
  ["receita_liquida", "Receita líquida", "R$", "RESULTADO E RENTABILIDADE"],
  ["crescimento_rl", "Crescimento da receita líquida (mês a mês)", "%", "RESULTADO E RENTABILIDADE"],
  ["margem_bruta", "Margem bruta", "%", "RESULTADO E RENTABILIDADE"],
  ["ebitda", "EBITDA", "R$", "RESULTADO E RENTABILIDADE"],
  ["margem_ebitda", "Margem EBITDA", "%", "RESULTADO E RENTABILIDADE"],
  ["lucro_liquido", "Lucro líquido", "R$", "RESULTADO E RENTABILIDADE"],
  ["margem_liquida", "Margem líquida", "%", "RESULTADO E RENTABILIDADE"],
  ["cmv_rl", "CMV (equipamentos) / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"],
  ["comercial_rl", "Despesas comerciais / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"],
  ["adm_rl", "Despesas administrativas / receita líquida", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"],
  ["margem_contribuicao", "Margem de contribuição (% da receita bruta)", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"],
  ["custos_fixos", "Custos e despesas fixos", "R$", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"],
  ["ponto_equilibrio", "Ponto de equilíbrio (receita bruta mensal)", "R$", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"],
  ["margem_seguranca", "Margem de segurança sobre o ponto de equilíbrio", "%", "ESTRUTURA DE CUSTOS E PONTO DE EQUILÍBRIO"],
  ["ticket_medio", "Ticket médio por projeto entregue", "R$", "EFICIÊNCIA DO NEGÓCIO SOLAR"],
  ["receita_colaborador", "Receita bruta por colaborador", "R$", "EFICIÊNCIA DO NEGÓCIO SOLAR"],
  ["bookings", "Receita contratada (bookings)", "R$", "COMERCIAL"],
  ["ticket_venda", "Ticket médio de venda (receita contratada ÷ contratos)", "R$", "COMERCIAL"],
  ["backlog", "Carteira a instalar (backlog)", "R$", "COMERCIAL"],
  ["leads", "Leads", "Qntd", "COMERCIAL"],
  ["propostas", "Propostas", "Qntd", "COMERCIAL"],
  ["conv_proposta", "Conversão de leads em propostas", "%", "COMERCIAL"],
  ["conv_contrato", "Conversão de propostas em contratos", "%", "COMERCIAL"],
  ["cac", "CAC (comissões + marketing + equipe comercial) por contrato", "R$", "COMERCIAL"],
  ["financiadas_pct", "Vendas financiadas / receita contratada", "%", "COMERCIAL"],
  ["saldo_estoque", "Saldo de estoque", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["giro_estoque", "Giro do estoque (saídas do mês ÷ saldo final)", "x", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["cobertura_estoque", "Cobertura do estoque (saldo ÷ requisição do mês)", "dias", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["compras_estoque", "Entradas de estoque no mês (compras)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["contas_receber", "Contas a receber (total em aberto)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["contas_pagar", "Contas a pagar (total em aberto)", "R$", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["dso", "Prazo médio de recebimento (DSO)", "dias", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["inadimplencia", "Inadimplência (vencido há mais de 30 dias) / contas a receber", "%", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["pdd_pct", "PDD (vencido há mais de 90 dias) / receita bruta", "%", "CAIXA, CRÉDITO E LIQUIDEZ"],
  ["resultado_fin_rl", "Resultado financeiro líquido / receita líquida", "%", "CAIXA, CRÉDITO E LIQUIDEZ"],
];
const NOTAS_KPI = [
  "Margem de contribuição = margem mínima do contrato (Parâmetros).",
  "Ponto de equilíbrio = custos operacionais (custos e despesas de natureza \"Fixo\") ÷ margem mínima do contrato. A natureza de cada conta está em Parâmetros e pode ser ajustada.",
  "Receita e custos de projetos entram na DRE no mês da CONCLUSÃO (entrega técnica).",
  "DSO = contas a receber ÷ receita bruta do mês × 30. CAC = comissões + marketing + salários comerciais ÷ contratos fechados no mês.",
  "Contas a receber, inadimplência e PDD vêm do módulo Contas a receber / pagar (foto de hoje, no mês de fechamento): vale a data prevista do recebimento; "
    + "o que não foi baixado e está vencido há mais de 30 dias é inadimplência, e há mais de 90 dias, PDD (prazos em Parâmetros).",
  "Estoque: saldo, entradas e requisição são do grupo (não separam por empresa).",
  "As metas estão em branco de propósito: defina-as com a diretoria. A coluna Acum. ano soma ou consolida os 12 meses do ano de referência.",
];
const INDICADORES_GERAIS = ["estoque_saldo", "estoque_saidas", "estoque_entradas"];
const ORIGENS_PROJETO = ["instalacao", "manutencao", "continua", "seguros"];

const inVisao = (r, visao, p, tabela) => visao === "TOTAL" || empresaDo(r, p, tabela) === visao;
function dmSeries(data, ano, indicador, visao) {
  const geral = INDICADORES_GERAIS.includes(indicador);
  const vals = Array(12).fill(null);
  for (const r of asList(data.dados_mensais)) {
    if (indicador !== r.indicador || toInt(r.ano) !== ano || r.valor === null || r.valor === undefined) continue;
    if (geral !== (r.empresa === "GERAL")) continue;
    if (!geral && visao !== "TOTAL" && visao !== r.empresa) continue;
    const m = toInt(r.mes) - 1;
    if (m >= 0 && m < 12) vals[m] = (vals[m] === null || vals[m] === 0 ? 0 : vals[m]) + toFloat(r.valor);
  }
  return vals.map((v) => (v !== null && v !== 0 ? v : null));
}
const sd = (a, b) => safeDiv(a === null || a === undefined ? null : num(a), b === null || b === undefined ? null : num(b));
const ratio = (a, b) => Array.from({ length: 12 }, (_, i) => safeDiv(a[i], b[i]));
const mesDe = (d, ano) => (d !== null && anoDe(d) === ano ? mesDeIso(d) - 1 : null);
const nulos12 = () => Array(12).fill(null);

// contas_titulos.resumo_receber (cópia pura do Kpis.java).
function resumoReceber(itens, visao, hoje, diasInad, diasPdd) {
  const ref = hoje || hojeIso();
  let total = 0, vencido = 0, inad = 0, pdd = 0, semData = 0;
  for (const i of itens) {
    if (i.tipo !== "receber" || i.status === "Baixado") continue;
    if (visao !== "TOTAL" && visao !== i.empresa) continue;
    const v = num(i.valor);
    total += v;
    const d = parseDate(i.data_efetiva);
    if (d === null) { semData += v; continue; }
    const atraso = diffDias(d, ref);
    if (atraso > 0) vencido += v;
    if (atraso > diasInad) inad += v;
    if (atraso > diasPdd) pdd += v;
  }
  return {
    total: round2(total), vencido: round2(vencido), inadimplencia: round2(inad),
    pdd: round2(pdd), sem_data: round2(semData), dias_inad: diasInad, dias_pdd: diasPdd,
  };
}

async function itensContasDeps(deps) {
  if (!deps || typeof deps.itensContas !== "function") return [];
  const r = await deps.itensContas();
  if (Array.isArray(r)) return r;
  return asList(asMap(r).itens);
}

async function computeKpis(carga, visao0, ano0, dreResult, itens) {
  const { p, data } = carga;
  const visao = (visao0 === null || visao0 === undefined || visao0 === "" ? "TOTAL" : String(visao0)).toUpperCase();
  const ano = toInt(ou(ano0, p.ano));
  const D = dreResult || dreCompute(carga, visao, ano);
  const S = D.series;
  const lines = contasDe(D);

  const entregues = Array(12).fill(0), contratos = Array(12).fill(0), entreguesMan = Array(12).fill(0);
  const bookings = z12(), financ = z12(), backlog = z12();
  for (const r of asList(data.instalacao)) {
    if (!inVisao(r, visao, p, null)) continue;
    const d = parseDate(r.data_conclusao);
    let m = mesDe(d, ano);
    if (m !== null) entregues[m]++;
    const i = parseDate(r.inicio);
    m = mesDe(i, ano);
    if (m !== null) {
      const v = num(r.venda_valor);
      bookings[m] += v;
      contratos[m]++;
      if (s(r.mod_pagto).trim().toUpperCase().startsWith("FIN")) financ[m] += v;
    }
    for (let mmx = 0; mmx < 12; mmx++) {
      const ref = fimMes(ano, mmx + 1);
      if (i !== null && i <= ref && (d === null || d > ref)) backlog[mmx] += num(r.venda_valor);
    }
  }
  for (const r of asList(data.manutencao)) {
    if (!inVisao(r, visao, p, null)) continue;
    let m = mesDe(parseDate(r.data_conclusao), ano);
    if (m !== null && !ehVendaMaterial(r.id_projeto)) entreguesMan[m]++;
    m = mesDe(parseDate(r.data), ano);
    if (m !== null) {
      bookings[m] += num(r.venda_valor);
      contratos[m]++;
    }
  }
  const leads = nulos12(), props = nulos12(), ent = nulos12(), saiOp = nulos12();
  for (const r of asList(data.operacional)) {
    if (i0(r.ano) !== ano) continue;
    const m = i0(r.mes) - 1;
    if (m >= 0 && m < 12) {
      leads[m] = r.leads === undefined ? null : r.leads;
      props[m] = r.propostas === undefined ? null : r.propostas;
      ent[m] = r.estoque_entradas === undefined ? null : r.estoque_entradas;
      saiOp[m] = r.estoque_saidas === undefined ? null : r.estoque_saidas;
    }
  }
  let saldo = dmSeries(data, ano, "estoque_saldo", visao);
  let sai = dmSeries(data, ano, "estoque_saidas", visao);
  let temOp = false;
  for (let m = 0; m < 12; m++) if (ent[m] !== null || saiOp[m] !== null) temOp = true;
  if (saldo.every((v) => v === null) && temOp) {
    let run = num(p.estoque_inicial);
    for (let m = 0; m < 12; m++) {
      if (ent[m] === null && saiOp[m] === null) continue;
      run += num(ent[m]) - num(saiOp[m]);
      saldo[m] = run;
    }
    sai = saiOp.map((v) => (truthy(v) ? v : null));
  }
  let compras = dmSeries(data, ano, "estoque_entradas", visao);
  if (compras.every((v) => v === null) && ent.some((v) => v !== null)) {
    compras = ent.map((v) => (truthy(v) ? v : null));
  }
  let headcount = dmSeries(data, ano, "headcount", visao);
  const colabPadrao = num(p.colaboradores);
  if (headcount.every((v) => v === null) && colabPadrao !== 0 && visao === "TOTAL") {
    headcount = Array(12).fill(colabPadrao);
  }
  const mesF0 = toInt(p.mes_fechamento);
  const cr = nulos12(), venc30 = nulos12(), pddV = nulos12(), cp = nulos12();
  let rec = null;
  if (mesF0 >= 1 && mesF0 <= 12) {
    const its = itens || [];
    rec = resumoReceber(its, visao, null,
      truthy(p.inadimplencia_dias) ? toInt(p.inadimplencia_dias) : 30,
      truthy(p.pdd_dias) ? toInt(p.pdd_dias) : 90);
    cr[mesF0 - 1] = rec.total;
    venc30[mesF0 - 1] = rec.inadimplencia;
    pddV[mesF0 - 1] = rec.pdd;
    let t = 0;
    for (const i of its) {
      if (i.tipo === "pagar" && i.status !== "Baixado" && (visao === "TOTAL" || visao === i.empresa)) t += num(i.valor);
    }
    cp[mesF0 - 1] = round2(t);
  }
  const rb = S.rb, rl = S.rl;
  const mmMin = num(p.margem_minima);
  const mc = [], pe = [];
  for (let m = 0; m < 12; m++) {
    mc.push(mmMin > 0 ? mmMin : null);
    const f = S.fixos[m];
    pe.push(mmMin > 0 && f !== 0 ? safeDiv(f, mmMin) : null);
  }
  const cacNum = z12();
  for (let m = 0; m < 12; m++) cacNum[m] = linha(lines, 28)[m] + linha(lines, 29)[m] + linha(lines, 30)[m];
  const growth = [null];
  for (let m = 1; m < 12; m++) growth.push(rl[m - 1] !== 0 ? safeDiv(rl[m] - rl[m - 1], rl[m - 1]) : null);

  const K = {};
  K.receita_bruta = [...rb];
  K.receita_liquida = [...rl];
  K.crescimento_rl = growth;
  K.margem_bruta = ratio(S.lb, rl);
  K.ebitda = [...S.ebitda];
  K.margem_ebitda = ratio(S.ebitda, rl);
  K.lucro_liquido = [...S.ll];
  K.margem_liquida = ratio(S.ll, rl);
  K.cmv_rl = ratio(S.cmv, rl);
  K.comercial_rl = ratio(S.com, rl);
  K.adm_rl = ratio(S.adm, rl);
  K.margem_contribuicao = mc;
  K.custos_fixos = [...S.fixos];
  K.ponto_equilibrio = pe;
  const ms = [], tm = [], rc = [], tv = [], cvp = [], cvc = [], cac = [], fp = [],
    giro = [], cob = [], dso = [], inad = [];
  for (let m = 0; m < 12; m++) {
    ms.push(pe[m] !== null ? safeDiv(rb[m] - pe[m], rb[m]) : null);
    tm.push(safeDiv(linha(lines, 1)[m], entregues[m]));
    rc.push(sd(rb[m], headcount[m]));
    tv.push(safeDiv(bookings[m], contratos[m]));
    cvp.push(truthy(leads[m]) && props[m] !== null ? sd(props[m], leads[m]) : null);
    cvc.push(truthy(props[m]) && contratos[m] !== 0 ? sd(contratos[m], props[m]) : null);
    cac.push(safeDiv(cacNum[m], contratos[m]));
    fp.push(safeDiv(financ[m], bookings[m]));
    const ss = truthy(saldo[m]) && truthy(sai[m]);
    giro.push(ss ? sd(sai[m], saldo[m]) : null);
    cob.push(ss ? sd(saldo[m], sai[m]) * 30 : null);
    dso.push(cr[m] !== null && rb[m] !== 0 ? sd(cr[m], rb[m]) * 30 : null);
    inad.push(truthy(cr[m]) ? sd(venc30[m], cr[m]) : null);
  }
  K.margem_seguranca = ms;
  K.ticket_medio = tm;
  K.receita_colaborador = rc;
  K.bookings = [...bookings];
  K.backlog = [...backlog];
  K.leads = leads;
  K.propostas = props;
  K.ticket_venda = tv;
  K.conv_proposta = cvp;
  K.conv_contrato = cvc;
  K.compras_estoque = compras;
  K.contas_pagar = cp;
  K.cac = cac;
  K.financiadas_pct = fp;
  K.saldo_estoque = saldo;
  K.giro_estoque = giro;
  K.cobertura_estoque = cob;
  K.contas_receber = cr;
  K.dso = dso;
  K.inadimplencia = inad;
  K.pdd_pct = ratio(linha(lines, 33), rb);
  K.resultado_fin_rl = ratio(S.fin, rl);
  if (rec !== null && mesF0 >= 1 && mesF0 <= 12) K.pdd_pct[mesF0 - 1] = sd(pddV[mesF0 - 1], rb[mesF0 - 1]);

  const mesF = toInt(p.mes_fechamento);
  const last = (a) => {
    for (let m = Math.min(mesF, 12) - 1; m >= 0; m--) if (a[m] !== null) return a[m];
    return null;
  };
  const tRl = soma(rl);
  const acum = {};
  acum.receita_bruta = soma(rb);
  acum.receita_liquida = tRl;
  acum.crescimento_rl = null;
  acum.margem_bruta = safeDiv(soma(S.lb), tRl);
  acum.ebitda = soma(S.ebitda);
  acum.margem_ebitda = safeDiv(soma(S.ebitda), tRl);
  acum.lucro_liquido = soma(S.ll);
  acum.margem_liquida = safeDiv(soma(S.ll), tRl);
  acum.cmv_rl = safeDiv(soma(S.cmv), tRl);
  acum.comercial_rl = safeDiv(soma(S.com), tRl);
  acum.adm_rl = safeDiv(soma(S.adm), tRl);
  acum.margem_contribuicao = mmMin > 0 ? mmMin : null;
  acum.custos_fixos = soma(S.fixos);
  acum.ponto_equilibrio = null;
  acum.margem_seguranca = null;
  const tEnt = soma(entregues), tCont = soma(contratos);
  acum.ticket_medio = safeDiv(soma(linha(lines, 1)), tEnt);
  acum.receita_colaborador = null;
  acum.bookings = soma(bookings);
  acum.backlog = last(K.backlog);
  const tLeads = tsoma(leads), tProps = tsoma(props);
  acum.leads = tLeads;
  acum.propostas = tProps;
  acum.cac = safeDiv(soma(cacNum), tCont);
  acum.financiadas_pct = safeDiv(soma(financ), soma(bookings));
  acum.ticket_venda = safeDiv(soma(bookings), tCont);
  acum.conv_proposta = tLeads !== 0 ? safeDiv(tProps, tLeads) : null;
  acum.conv_contrato = tProps !== 0 ? safeDiv(tCont, tProps) : null;
  const tCompras = tsoma(compras);
  acum.compras_estoque = tCompras !== 0 ? tCompras : null;
  acum.contas_pagar = last(cp);
  acum.saldo_estoque = last(saldo);
  acum.giro_estoque = null;
  acum.cobertura_estoque = null;
  acum.contas_receber = last(cr);
  acum.dso = null;
  acum.inadimplencia = null;
  acum.pdd_pct = safeDiv(soma(linha(lines, 33)), soma(rb));
  acum.resultado_fin_rl = safeDiv(soma(S.fin), tRl);
  if (mmMin > 0 && soma(S.fixos) !== 0) acum.ponto_equilibrio = soma(S.fixos) / mmMin;

  const metas = {};
  for (const r of await all("SELECT * FROM kpi_metas")) metas[str(r.chave)] = r;
  const itensKpi = [];
  for (const [chave, nome, unidade, grupo] of KPI_DEF) {
    const mr = metas[chave] || {};
    const meta = mr.meta === undefined ? null : mr.meta;
    const direcao = ou(mr.direcao, "maior");
    const val = mesF >= 1 && mesF <= 12 ? K[chave][mesF - 1] : null;
    let status = "";
    if (meta !== null && val !== null) {
      const v = num(val), mt = num(meta);
      const ok = direcao === "maior" ? v >= mt : v <= mt;
      if (ok) status = "OK";
      else {
        const gap = mt !== 0 ? Math.abs(v - mt) / Math.abs(mt) : 1;
        status = gap <= 0.10 ? "Atenção" : "Fora da meta";
      }
    }
    itensKpi.push({
      chave, nome, unidade, grupo, valores: K[chave],
      acum: acum[chave] === undefined ? null : acum[chave],
      fechamento: val, meta, direcao, status,
    });
  }
  return {
    visao, ano, itens: itensKpi, notas: [...NOTAS_KPI], mes_fechamento: mesF,
    extras: { entregues, entregues_manutencao: entreguesMan, contratos, receber: rec },
  };
}

function semNfAte(p, data, visao, ref) {
  let qtd = 0, valor = 0;
  for (const t of ["instalacao", "manutencao"]) {
    for (const r of asList(data[t])) {
      if (!inVisao(r, visao, p, null)) continue;
      const d = parseDate(r.data_conclusao);
      if (d === null || d > ref) continue;
      if (s(r.status_nf).trim().toUpperCase() !== "NÃO EMITIDA") continue;
      qtd++;
      valor += num(r.venda_valor);
    }
  }
  return [qtd, valor];
}
function aFaturar(p, data, visao) {
  let qtd = 0, valor = 0;
  for (const t of ["instalacao", "manutencao"]) {
    for (const r of asList(data[t])) {
      if (!inVisao(r, visao, p, null) || parseDate(r.data_conclusao) !== null) continue;
      const v = num(r.venda_valor);
      if (v > 0) { qtd++; valor += v; }
    }
  }
  return [qtd, round2(valor)];
}

// ------------------------------------------------------------------ caixa
const saldoExposto = (tipo) => s(tipo).trim().toLowerCase().startsWith("conta corrente");
async function idsExpostas() {
  const out = new Set();
  for (const r of await all("SELECT id, tipo FROM contas_fin")) {
    if (saldoExposto(r.tipo)) out.add(r.id);
  }
  if (out.size === 0) out.add(-1);
  return out;
}
async function saldoInicial(p, visao) {
  const tot = { ILUMINAR: 0, LUMERIS: 0 };
  for (const r of await all("SELECT empresa, tipo, saldo_inicial FROM contas_fin WHERE ativa=$1", [1])) {
    const e = s(r.empresa);
    if (e in tot && saldoExposto(r.tipo)) tot[e] += num(r.saldo_inicial);
  }
  if (tot.ILUMINAR !== 0 || tot.LUMERIS !== 0) {
    return visao === "TOTAL" ? tot.ILUMINAR + tot.LUMERIS : (tot[visao] || 0);
  }
  const ilu = num(p.saldo_inicial_iluminar), lum = num(p.saldo_inicial_lumeris);
  if (ilu === 0 && lum === 0) return visao === "TOTAL" ? num(p.saldo_inicial_caixa) : 0;
  return visao === "TOTAL" ? ilu + lum : (visao === "ILUMINAR" ? ilu : lum);
}
// Kpis.saldoCaixa: saldo inicial + extrato unificado (todos) + baixas sem
// extrato, só contas correntes expostas e na visão pedida.
async function extratoECaixa(visao) {
  const fin = require("./financeiro");
  const expostas = await idsExpostas();
  const ext = (await fin.extratoUnificado(fin.poolDb, true))
    .filter((e) => expostas.has(e.conta_id) &&
      (visao === "TOTAL" || s(e.banco).toUpperCase() === visao));
  const { titulos } = await fin.titulosConciliados(fin.poolDb);
  const baixas = (await fin.baixasNoSaldo(fin.poolDb, await fin.baixasSemExtrato(fin.poolDb, titulos)))   // saldo pelo extrato
    .filter((b) => expostas.has(b.conta_id) &&
      (visao === "TOTAL" || s(b.empresa).toUpperCase() === visao));
  return { ext, baixas };
}
async function saldoCaixa(p, visao) {
  const { ext, baixas } = await extratoECaixa(visao);
  let saldo = await saldoInicial(p, visao);
  for (const e of ext) saldo += num(e.valor);
  for (const b of baixas) saldo += num(b.valor);
  return round2(saldo);
}

async function resumo(carga, visao0, ano0, itens) {
  const { p, data } = carga;
  const visao = (visao0 === null || visao0 === undefined || visao0 === "" ? "TOTAL" : String(visao0)).toUpperCase();
  const ano = toInt(ou(ano0, p.ano));
  const D = dreCompute(carga, visao, ano);
  const K = await computeKpis(carga, visao, ano, D, itens);
  const S = D.series;
  const m0 = toInt(p.mes_fechamento) - 1;
  const m = m0 < 0 ? m0 + 12 : m0;
  const kp = {};
  for (const i of K.itens) kp[i.chave] = i;
  const caixaInf = m0 >= 0 && m0 < 12 ? dmSeries(data, ano, "caixa_saldo", visao)[m0] : null;
  const caixaExtrato = await saldoCaixa(p, visao);
  const snf = semNfAte(p, data, visao, fimMes(ano, m0 + 1));
  const fat = aFaturar(p, data, visao);
  const itsR = itens.filter((i) => i.tipo === "receber" && (visao === "TOTAL" || visao === i.empresa));
  const somaSt = (st) => {
    let t = 0;
    for (const i of itsR) if (i.status === st) t += num(i.valor);
    return round2(t);
  };
  const recAv = { a_vencer: somaSt("Em aberto"), vencido: somaSt("Vencido"), sem_previsao: somaSt("Sem previsão") };
  const cards = {
    receita_bruta: S.rb[m], receita_liquida: S.rl[m], lucro_bruto: S.lb[m],
    ebitda: S.ebitda[m], lucro_liquido: S.ll[m], margem_bruta: kp.margem_bruta.valores[m],
    ponto_equilibrio: kp.ponto_equilibrio.valores[m], custos_operacionais: S.fixos[m],
    contas_receber: recAv.a_vencer, saldo_caixa: caixaInf !== null ? caixaInf : caixaExtrato,
  };
  const ex = K.extras;
  const obrasInst = ex.entregues[m], obrasMan = ex.entregues_manutencao[m];
  const obras = obrasInst + obrasMan;
  const cmvMes = S.cmv[m];
  const lin = contasDe(D);
  const recProj = linha(lin, 1)[m] + linha(lin, 2)[m];
  cards.cmv_medio = safeDiv(cmvMes, obras);
  cards.cmv_medio_pct = safeDiv(cmvMes, recProj);
  const acum = {
    receita_bruta: soma(S.rb), receita_liquida: soma(S.rl), lucro_bruto: soma(S.lb),
    ebitda: soma(S.ebitda), lucro_liquido: soma(S.ll), margem_bruta: kp.margem_bruta.acum,
    custos_operacionais: soma(S.fixos),
  };
  const mensal = [];
  for (let i = 0; i < 12; i++) {
    mensal.push({
      mes: MESES[i], receita_liquida: S.rl[i], ebitda: S.ebitda[i], lucro_liquido: S.ll[i],
      margem_bruta: safeDiv(S.lb[i], S.rl[i]), margem_ebitda: safeDiv(S.ebitda[i], S.rl[i]),
      vendas_contratadas: kp.bookings.valores[i],
      obras_concluidas: ex.entregues[i] + ex.entregues_manutencao[i],
    });
  }
  return {
    visao, ano, mes_fechamento: m0 + 1, mes_nome: MESES_LONGOS[m], cards, acum, mensal,
    caixa_origem: caixaInf !== null ? "informado" : "extratos",
    vendas_mes: kp.bookings.valores[m], obras_mes: obras,
    obras_mes_instalacao: obrasInst, obras_mes_manutencao: obrasMan,
    sem_nf_qtd: snf[0], sem_nf_valor: snf[1], a_faturar_qtd: fat[0], a_faturar_valor: fat[1],
    receber_detalhe: recAv, avisos: D.avisos,
  };
}

async function fluxoCaixa(p, horizonte, visao0, itens) {
  const visao = (visao0 === null || visao0 === undefined || visao0 === "" ? "TOTAL" : String(visao0)).toUpperCase();
  const hoje = hojeIso();
  const { ext, baixas } = await extratoECaixa(visao);
  const mesesMap = new Map();
  for (const e of ext) {
    const d = parseDate(e.data);
    if (d === null) continue;
    const chave = d.slice(0, 7);
    if (!mesesMap.has(chave)) mesesMap.set(chave, { mes: chave, entradas: 0, saidas: 0, saldo_final: 0 });
    const m = mesesMap.get(chave);
    if (num(e.valor) >= 0) m.entradas += num(e.valor); else m.saidas -= num(e.valor);
  }
  let saldo = await saldoInicial(p, visao);
  for (const b of baixas) saldo += num(b.valor);
  const meses = [...mesesMap.values()].sort((a, b) => (a.mes < b.mes ? -1 : 1));
  for (const m of meses) {
    saldo = round2(saldo + m.entradas - m.saidas);
    m.entradas = round2(m.entradas); m.saidas = round2(m.saidas); m.saldo_final = saldo;
  }
  const saldoAtual = round2(saldo);
  const fim = somarDias(hoje, horizonte);
  const its = itens.filter((i) => visao === "TOTAL" || visao === i.empresa);
  const comData = [], semData = [];
  for (const i of its) {
    if (i.status === "Baixado" || truthy(i.conciliado)) continue;
    const d = parseDate(i.data_efetiva);
    const x = { ...i, _d: d, valor_sinal: i.tipo === "receber" ? num(i.valor) : -num(i.valor) };
    (d !== null ? comData : semData).push(x);
  }
  const atrasados = [], foraPeriodo = [], futuros = [];
  for (const i of comData) {
    if (!(i._d < hoje)) {
      if (!(i._d > fim)) futuros.push(i);
    } else if (ORIGENS_PROJETO.includes(i.origem)) atrasados.push(i);
    else if (i.status_conciliacao === "Atrasado / não localizado") atrasados.push(i);
    else foraPeriodo.push(i);
  }
  let atrasTotal = 0;
  for (const l of atrasados) atrasTotal += num(l.valor_sinal);
  const semanas = [];
  let acc = saldoAtual;
  for (let w = 0; w < Math.trunc((horizonte + 6) / 7); w++) {
    const ini = somarDias(hoje, 7 * w), fimw = somarDias(ini, 6);
    let en = 0, sa = 0;
    for (const l of futuros) {
      if (l._d < ini || l._d > fimw) continue;
      const t = num(l.valor_sinal);
      if (t > 0) en += t;
      if (t < 0) sa -= t;
    }
    if (w === 0) {
      for (const l of atrasados) {
        const t = num(l.valor_sinal);
        if (t > 0) en += t;
        if (t < 0) sa -= t;
      }
    }
    acc += en - sa;
    semanas.push({ inicio: ini, fim: fimw, entradas: en, saidas: sa, saldo: acc });
  }
  let menor = null;
  for (const t of semanas) if (menor === null || num(t.saldo) < num(menor.saldo)) menor = t;
  const ult3 = meses.slice(Math.max(0, meses.length - 3));
  let saidaMedia = null, entMedia = null, burn = null, runway = null;
  if (ult3.length > 0) {
    let t = 0, e = 0;
    for (const x of ult3) { t += x.saidas; e += x.entradas; }
    saidaMedia = t / ult3.length;
    entMedia = e / ult3.length;
    burn = saidaMedia - entMedia;
  }
  if (burn !== null && burn > 0 && saldoAtual > 0) runway = saldoAtual / burn;
  let recDat = 0, cliSem = 0, pagSem = 0, foraTot = 0, prevE = 0, prevS = 0;
  for (const i of comData) {
    if (i.tipo === "receber" && ORIGENS_PROJETO.includes(i.origem) && !(i._d > fim)) recDat += num(i.valor);
  }
  for (const i of semData) {
    if (i.tipo === "receber" && ORIGENS_PROJETO.includes(i.origem)) cliSem += num(i.valor);
    if (i.tipo === "pagar") pagSem += num(i.valor);
  }
  for (const l of foraPeriodo) foraTot += num(l.valor_sinal);
  for (const l of futuros) {
    const t = num(l.valor_sinal);
    if (t > 0) prevE += t;
    if (t < 0) prevS += t;
  }
  let dup = 0;
  for (const i of its) if (truthy(i.possivel_duplicado)) dup++;
  return {
    hoje, visao, saldo_atual: saldoAtual, meses, semanas, menor_saldo: menor,
    atrasados_total: atrasTotal, atrasados_qtd: atrasados.length,
    saida_media_3m: saidaMedia, entrada_media_3m: entMedia, burn_liquido: burn,
    runway_meses: runway, horizonte_dias: horizonte, tem_extrato: ext.length > 0,
    clientes_incluidos: round2(recDat), clientes_sem_previsao: round2(cliSem),
    pagar_sem_previsao: round2(pagSem), fora_periodo_qtd: foraPeriodo.length,
    fora_periodo_total: round2(foraTot), possiveis_duplicados: dup,
    previsto_entradas: round2(prevE), previsto_saidas: round2(-prevS),
  };
}

// ------------------------------------------------- relatorios/Composicao.java
const TIPOS_COMP = {
  instalacao: "Instalação", manutencao: "Manutenção",
  continua: "Manutenção preventiva", seguros: "Seguro / monitoramento",
};
function grupoComp(c) {
  if (RB_COD.includes(c)) return ["rb", 1];
  if (c <= 13) return ["ded", -1];
  if (c <= 19) return ["cmv", -1];
  if (c === COD_REPASSE) return ["cmv", 1];
  if (FORA_DRE.includes(c)) return ["fora", 0];
  if (INST_COD.includes(c)) return ["inst", -1];
  if (COM_COD.includes(c)) return ["com", -1];
  if (ADM_COD.includes(c)) return ["adm", -1];
  if (OUTRAS_REC.includes(c)) return ["outras", 1];
  if (OUTRAS_DESP.includes(c)) return ["outras", -1];
  if (c >= 53 && c <= 59) return ["fin", c <= 55 ? 1 : -1];
  return ["ir", -1];
}
function dataComp(tab, r) {
  if (tab === "continua") {
    return s(r.status).trim().toUpperCase() === "PAGO" ? parseDate(r.vencimento) : null;
  }
  if (tab === "seguros") {
    const d = parseDate(r.data);
    return d !== null ? d : parseDate(r.data_recebimento);
  }
  return parseDate(r.data_conclusao);
}
function composicao(carga, visao0, ano, mes) {
  const visao = (visao0 === null || visao0 === undefined || visao0 === "" ? "TOTAL" : String(visao0)).toUpperCase();
  if (!(mes >= 1 && mes <= 12)) throw new ApiError("Mês inválido.");
  const m = mes - 1;
  const { p, data } = carga;
  const col = collect(p, data, ano);
  const lines = consolidar(col.L, visao).lines;
  const plano = asList(data.plano);
  const S = seriesFromLines(lines, plano);
  const nome = {};
  for (const x of plano) nome[cod(x.codigo)] = x.nome === undefined ? null : x.nome;
  const vazio = { ...data };
  for (const t of TABS) vazio[t] = [];
  vazio.estoque_internas = [];
  vazio.nfe_vendas = [];
  vazio.bonus_comercial = [];
  vazio.bonus_operacional = [];
  vazio.creditos_ibs_cbs = [];
  const projetos = [];
  const somaCod = {};
  for (const k of Object.keys(lines)) somaCod[k] = 0;
  for (const tab of ["instalacao", "manutencao", "continua", "seguros"]) {
    for (const r of asList(data[tab])) {
      const d = dataComp(tab, r);
      if (d === null || anoDe(d) !== ano || mesDeIso(d) !== mes) continue;
      const emp = empresaDo(r, p, tab === "continua" || tab === "seguros" ? tab : null);
      if (visao !== "TOTAL" && emp !== visao) continue;
      const di = { ...vazio, [tab]: [r] };
      const li = collect(p, di, ano).L[emp];
      const Si = seriesFromLines(li, plano);
      let algum = false;
      for (const v of Object.values(li)) if (Math.abs(v[m]) > 0.004) algum = true;
      if (!algum) continue;
      for (const [k, v] of Object.entries(li)) somaCod[k] += v[m];
      const propria = (tab === "instalacao" || tab === "manutencao") && !temTerceiro(r.equipe);
      const x = {
        tab, id: r.id === undefined ? null : r.id, tipo: TIPOS_COMP[tab],
        id_projeto: ou(ou(r.id_projeto, r.id_contrato), r.numero) ?? null,
        cliente: r.cliente === undefined ? null : r.cliente,
        empresa: emp, equipe_propria: propria,
      };
      for (const k of ["rb", "ded", "rl", "cmv", "inst", "lb", "com", "outras"]) x[k] = round2(Si[k][m]);
      x.resultado = round2(Si.ebitda[m]);
      projetos.push(x);
    }
  }
  projetos.sort((a, b) => -num(a.rb) - (-num(b.rb)));
  const gerais = [];
  for (const cd of Object.keys(lines).map(Number).sort((a, b) => a - b)) {
    const resto = lines[cd][m] - somaCod[cd];
    if (Math.abs(resto) > 0.004) {
      const g = grupoComp(cd);
      gerais.push({
        codigo: cd, nome: cd in nome ? nome[cd] : "", grupo: g[0], sinal: g[1],
        valor: round2(resto),
        substitui: (cd === 15 || cd === 16 || cd === 21) && Math.abs(somaCod[cd]) > 0.004,
        na_dre: round2(lines[cd][m]), nos_projetos: round2(somaCod[cd]),
      });
    }
  }
  const tot = {};
  for (const k of ["rb", "ded", "rl", "cmv", "inst", "lb", "com", "adm", "outras", "ebitda", "fin", "ir", "ll"]) {
    tot[k] = round2(S[k][m]);
  }
  return { visao, ano, mes, totais: tot, projetos, gerais };
}

// ------------------------------------------------- relatorios/DreProjeto.java
const TABELAS_PROJ = {
  instalacao: "Projeto de instalação",
  manutencao: "Projeto de manutenção",
  continua: "Manutenção contínua (parcela)",
};
function pc(x) {
  let t = fmt(x * 100, 2);
  if (t.includes(".")) t = t.replace(/0+$/, "").replace(/\.$/, "");
  else t = t.replace(/0+$/, "");
  return `${t.replace(".", ",")}%`;
}
const brl = (x) => `R$ ${brlPy(x)}`;

// Equipe própria de um projeto: mão de obra pela presença (por linha da DRE) e bonificação operacional.
async function equipeProjeto(tab, id) {
  if (tab !== "instalacao" && tab !== "manutencao") return {};
  const [mo, bonus] = await Promise.all([require("./rh-folha").maoObraProjetos(),
    tab === "instalacao" ? require("./bonus-operacional").porObra() : {}]);
  return { linhas: (mo[`${tab}:${toInt(id)}`] || {}).linhas || {}, bonus: bonus[toInt(id)] || 0 };
}

function dreProjeto(carga, tab, rid0, equipe = {}) {
  if (!(tab in TABELAS_PROJ)) throw new ApiError("Tipo de projeto inválido.");
  const { p, data } = carga;
  const rid = toInt(rid0);
  let row = null;
  for (const r of asList(data[tab])) {
    if (toInt(r.id) === rid) { row = r; break; }
  }
  if (row === null) throw new ApiError("Projeto não encontrado.");
  const r2 = { ...row };
  let simulado = false;
  const bx = baixa(data, tab, row.id);
  if (bx !== null && tab !== "continua") r2.recebido_contas = bx[0];
  let d;
  if (tab === "continua") {
    d = parseDate(r2.vencimento);
    if (d === null) d = hojeIso();
    if (s(r2.status).trim().toUpperCase() !== "PAGO") {
      r2.status = "PAGO";
      simulado = true;
    }
    r2.vencimento = d;
  } else {
    d = parseDate(r2.data_conclusao);
    if (d === null) {
      d = hojeIso();
      simulado = true;
      r2.data_conclusao = d;
    }
  }
  // a equipe sempre soma, cada parte na sua linha: terceirizados na 20; equipe própria pela presença na 26 (CLT) ou 25
  // (cooperado); custo interno digitado ou estimado na 26; bonificação operacional na 73.
  const proprio = { ...(equipe.linhas || {}) };
  if (tab === "instalacao" || tab === "manutencao") r2.mao_obra = round2(Object.values(proprio).reduce((t, v) => t + v, 0));
  if (tab === "instalacao") {
    r2.bonificacao = num(equipe.bonus);
    if (r2.bonificacao) proprio[73] = r2.bonificacao;
  }
  const inst = tab === "instalacao" ? instalacaoEfetiva(r2, p) : num(r2.instalacao);
  if (temTerceiro(row.equipe)) r2.instalacao = inst;
  else {
    r2.instalacao = 0;
    if (inst !== 0) proprio[26] = round2((proprio[26] || 0) + inst);
  }
  r2.equipe = "Terceirizada";
  const imp = impostos(tab, r2, p, true);
  if (truthy(imp.simulado)) r2.status_nf = "EMITIDA";
  const data2 = { ...data };
  for (const t of ["instalacao", "manutencao", "continua", "seguros", "custos", "operacional",
    "estoque_internas", "nfe_vendas", "creditos_ibs_cbs", "bonus_comercial", "bonus_operacional"]) {
    data2[t] = [];
  }
  data2[tab] = [r2];
  const col = collect(p, data2, anoDe(d), false, null);
  const emp = empresaDo(r2, p, tab === "continua" ? "continua" : null);
  const lines = col.L[emp];
  const m = mesDeIso(d) - 1;
  const ehSimplesEmp = Array.isArray(p._simples) && p._simples.includes(emp);
  const aliqVenda = num(asMap(ou(p._pis, {}))[emp]);
  if (ehSimplesEmp && lines[10]) lines[10][m] = num(imp.venda);
  for (const [cd, v] of Object.entries(proprio)) {
    if (v !== 0 && lines[cd]) lines[cd][m] += v;
  }
  const S = seriesFromLines(lines, asList(data.plano));
  const nome = {};
  for (const x of asList(data.plano)) nome[cod(x.codigo)] = x.nome === undefined ? null : x.nome;
  const rb = S.rb[m];
  const out = [];
  const issAliq = num(p.iss_aliquota);
  const detalhe = {};
  if (imp.fonte === "notas") {
    const sobre = `sobre as notas (${brl(num(imp.base))})`;
    detalhe[8] = `${pc(aliqVenda)} ${sobre}`;
    detalhe[10] = `${pc(aliqVenda)} ${sobre}`;
    detalhe[9] = `ISS das NFS-e (${brl(num(imp.nfse))})`;
    detalhe[7] = `ICMS das NF-e (${brl(num(imp.nfe))})`;
    detalhe[66] = "CBS destacada nas notas";
    detalhe[67] = "IBS destacado nas notas";
  } else {
    const sobre = `sobre a NF de ${brl(num(imp.base))}${truthy(imp.simulado) ? " (simulado)" : ""}`;
    detalhe[8] = `${pc(aliqVenda)} ${sobre}`;
    detalhe[10] = `${pc(aliqVenda)} ${sobre}`;
    detalhe[9] = `${pc(issAliq)} ${sobre}`;
  }
  const conta = (cd) => {
    const v = linha(lines, cd)[m];
    if (Math.abs(v) > 0.004) {
      out.push({
        tipo: "conta", nome: cd in nome ? nome[cd] : null, codigo: cd, valor: round2(v),
        av: safeDiv(v, rb), detalhe: cd in detalhe ? detalhe[cd] : null,
      });
    }
  };
  const tot = (tipo, n, v) => out.push({
    tipo, nome: n, valor: round2(v), av: tipo !== "pct" ? safeDiv(v, rb) : null,
  });
  for (const cd of [1, 2, 3]) conta(cd);
  tot("subtotal", "(=) Receita bruta", rb);
  for (const cd of [7, 8, 9, 10, 66, 67]) conta(cd);
  tot("subtotal", "(−) Total de deduções", S.ded[m]);
  tot("total", "(=) RECEITA LÍQUIDA", S.rl[m]);
  for (const cd of [14, 15, 16]) conta(cd);
  const v68 = linha(lines, 68)[m];
  if (Math.abs(v68) > 0.004) {
    out.push({
      tipo: "conta", nome: `(−) ${str(nome[68])}`, codigo: 68, valor: round2(v68),
      av: safeDiv(v68, rb), detalhe: null, reduz: true,
    });
  }
  tot("subtotal", "(−) Total CMV (kit e materiais, menos o repasse)", S.cmv[m]);
  for (const cd of [20, 25, 26, 73, 21]) conta(cd);
  tot("subtotal", "(−) Total custos de instalação e serviços", S.inst[m]);
  tot("total", "(=) LUCRO BRUTO", S.lb[m]);
  conta(28);
  tot("subtotal", "(−) Despesas comerciais (comissão)", S.com[m]);
  tot("total", "(=) RESULTADO DO PROJETO NA DRE", S.ebitda[m]);
  const margem = safeDiv(S.ebitda[m], rb);
  const rCalc = { ...r2, instalacao: row.instalacao, equipe: row.equipe };
  const calc = tab === "instalacao" ? calcInstalacao(rCalc, p)
    : tab === "manutencao" ? calcManutencao(rCalc, p) : calcContinua(rCalc, p);
  const propria = 0;
  const info = {
    tipo: TABELAS_PROJ[tab],
    id_projeto: ou(r2.id_projeto, r2.id_contrato) ?? null,
    cliente: r2.cliente === undefined ? null : r2.cliente,
    empresa: emp, equipe: row.equipe === undefined ? null : row.equipe,
    status: ou(ou(r2.status_projeto, r2.status_fin), r2.status) ?? null,
    mod_pagto: r2.mod_pagto === undefined ? null : r2.mod_pagto,
    status_nf: r2.status_nf === undefined ? null : r2.status_nf,
    competencia: `${mm(mesDeIso(d))}/${anoDe(d)}`, data_conclusao: d, simulado,
    venda: round2(num(r2.venda_valor)),
    total_recebido: "total_recebido" in calc ? calc.total_recebido
      : (calc.total === undefined ? null : calc.total),
    a_receber: calc.a_receber === undefined ? null : calc.a_receber,
  };
  return {
    info, linhas: out, margem, resultado_dre: round2(S.ebitda[m]),
    equipe_propria_custo: round2(propria), margem_rl: safeDiv(S.ebitda[m], S.rl[m]),
    margem_cadastro: calc.margem === undefined ? null : calc.margem,
    planilha: {
      custo_total: calc.custo_total === undefined ? null : calc.custo_total,
      lucro: calc.lucro === undefined ? null : calc.lucro,
      margem: calc.margem_planilha === undefined ? null : calc.margem_planilha,
    },
    imposto_venda: {
      simples: ehSimplesEmp, aliquota: aliqVenda, base: round2(num(imp.base)),
      emitida: imp.emitida, simulado: imp.simulado,
    },
  };
}

// --------------------------------------------- relatorios/Indicadores.java
function anoVisao(q, p) {
  const visao = (truthy(q.visao) ? String(q.visao) : "TOTAL").toUpperCase();
  if (!VISOES.includes(visao)) throw new ApiError("Visão inválida.");
  const ano = toInt(truthy(q.ano) ? q.ano : p.ano);
  return [visao, ano];
}
function intQ(v) {
  if (!truthy(v)) return 0;
  const t = String(v).trim();
  if (!/^[+-]?\d+$/.test(t)) {
    throw new ApiError(`invalid literal for int() with base 10: '${v}'`);
  }
  return Number(t);
}

// Retorna {tratado, valor}: tratado=false deixa o index seguir para o 501.
async function rotaIndicadores(method, sub, body, query, deps) {
  const q = query || {};
  const corpo = asMap(body);

  if (sub === "resumo") {
    const p = await paramsGet();
    const [visao, ano] = anoVisao(q, p);
    const carga = await loadAll(p);
    const itens = await itensContasDeps(deps);
    return { tratado: true, valor: await resumo(carga, visao, ano, itens) };
  }
  if (sub === "dre" || sub === "dre/origem") {
    const p = await paramsGet();
    const [visao, ano] = anoVisao(q, p);
    const carga = await loadAll(p);
    if (sub === "dre/origem") {
      return { tratado: true, valor: await comNotas(dreOrigem(carga, visao, ano, intQ(q.codigo), intQ(q.mes))) };
    }
    const d = dreCompute(carga, visao, ano);
    d.series = null;
    return { tratado: true, valor: d };
  }
  if (sub === "kpis/metas" && method === "PUT") {
    const novas = [];
    for (const [chave, v0] of Object.entries(corpo)) {
      const metaMap = asMap(v0);
      const meta = metaMap.meta;
      let mt;
      if (meta === null || meta === undefined || meta === "") mt = null;
      else {
        mt = numOrNone(meta);
        if (mt === null) {
          throw new ApiError(`Meta inválida em “${chave}”: use só números (ex.: 1500.50).`);
        }
      }
      const dir = metaMap.direcao;
      novas.push([mt, dir === "maior" || dir === "menor" ? dir : "maior", chave]);
    }
    await transacao(async (ctx) => {
      for (const n of novas) {
        await ctx.query("UPDATE kpi_metas SET meta=$1, direcao=$2 WHERE chave=$3", n);
      }
    });
    return { tratado: true, valor: { ok: true } };
  }
  if (sub === "kpis") {
    const p = await paramsGet();
    const [visao, ano] = anoVisao(q, p);
    const carga = await loadAll(p);
    const mesF = toInt(p.mes_fechamento);
    const itens = mesF >= 1 && mesF <= 12 ? await itensContasDeps(deps) : [];
    return { tratado: true, valor: await computeKpis(carga, visao, ano, null, itens) };
  }
  if (sub === "painel/composicao") {
    const p = await paramsGet();
    const [visao, ano] = anoVisao(q, p);
    const mes = intQ(q.mes);
    const carga = await loadAll(p);
    return { tratado: true, valor: composicao(carga, visao, ano, mes) };
  }
  if (sub === "projeto-dre") {
    const tab = s(q.tab);
    const id = intQ(q.id);
    const carga = await loadAll(null);
    return { tratado: true, valor: dreProjeto(carga, tab, id, await equipeProjeto(tab, id)) };
  }
  if (sub === "fluxo") {
    const visao = (truthy(q.visao) ? String(q.visao) : "TOTAL").toUpperCase();
    if (!VISOES.includes(visao)) throw new ApiError("Visão inválida.");
    const dias = truthy(q.dias) ? intQ(q.dias) : 90;
    const p = await paramsGet();
    const itens = await itensContasDeps(deps);
    return { tratado: true, valor: await fluxoCaixa(p, dias, visao, itens) };
  }
  return { tratado: false };
}

// calc* exportados para a lista calculada das tabelas de projeto
// (server/v2/pontes.js, fase 4): mesma regra da DRE/Projeto360.
module.exports = {
  rotaIndicadores, loadAll, collect, consolidar, seriesFromLines,
  calcInstalacao, calcManutencao, calcContinua,
  // Hub de Relatórios (relatorios.js): mesma DRE/KPIs/painel/fluxo,
  // sem duplicar cálculo. Receita de instalação/manutenção já entra
  // só no mês da entrega técnica (data_conclusao) em collect().
  dreCompute, dreOrigem, computeKpis, resumo, fluxoCaixa, composicao,
  dreProjeto, equipeProjeto, impostos, instalacaoEfetiva, comissaoEfetiva,
  empresaDo, baixa, recebidoBase, semNfAte,
};
