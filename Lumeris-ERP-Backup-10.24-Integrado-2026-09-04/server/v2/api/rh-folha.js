"use strict";
// Fase 3 — folha de pagamento, férias (recibo), contas da folha, extrato
// da contabilidade/holerite e rescisões. Porte de pessoas/PessoasBase.java,
// PessoasFolha.java, PessoasFerias.java, PessoasContas.java,
// FolhaContabil.java e PessoasRescisao.java (Aplicação 2), cálculo por
// cálculo, sem mudar regra: salário ÷ 220 (CLT ÷ 210 desde 16/12/2026), extra +50% (CLT +60% pela
// regra), domingo/feriado +100%, falta = salário ÷ 30, DSR, INSS/IRRF 2026.
const { query, one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const {
  truthy, ou, s, str, num, toInt, toFloat, parseDate, diasNoMes, mm, isoDia,
  wd, somarDias, diffDias, hojeIso, br, normEmpresa, asList, asMap,
} = require("./_util");

// ------------------------------------------------------------------ números/datas
// Py.round: meio-para-par (banker's), como o Python/Java do porte.
function pyRound(x, n = 0) {
  if (!Number.isFinite(x)) return x;
  const f = 10 ** n;
  const y = x * f;
  const fl = Math.floor(y);
  const diff = y - fl;
  let r;
  if (diff > 0.5 + 1e-9) r = fl + 1;
  else if (diff < 0.5 - 1e-9) r = fl;
  else r = fl % 2 === 0 ? fl : fl + 1;
  return r / f;
}
const r2 = (v) => pyRound(v + 0.0, 2);
// _arred: centavos para cima a partir de 0,5 (contabilidade)
const arred = (x) => {
  const v = pyRound(x, 6);
  return (Math.sign(v) * Math.floor(Math.abs(v) * 100 + 0.5)) / 100;
};
const jl = (v, padrao) => {
  if (v === null || v === undefined || v === "") return padrao;
  if (typeof v === "object") return v;
  try { return JSON.parse(v); } catch { return padrao; }
};
const diasDoMes = (ano, mes) => Array.from({ length: diasNoMes(ano, mes) }, (_, i) => isoDia(ano, mes, i + 1));
const prox = (ano, mes) => (mes === 12 ? [ano + 1, 1] : [ano, mes + 1]);
function addMeses(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const t = m - 1 + n;
  const ano = y + Math.floor(t / 12);
  const mes = ((t % 12) + 12) % 12 + 1;
  return isoDia(ano, mes, Math.min(d, diasNoMes(ano, mes)));
}
const vinculado = (f, d) => {
  const a = parseDate(f.admissao), saida = parseDate(f.desligamento);
  return (!a || d >= a) && (!saida || d <= saida);
};
const desligado = (f, ate) => {
  const saida = parseDate(f.desligamento);
  return !truthy(f.ativo) || (saida !== null && saida <= ate);
};
const noMes = (f, ano, mes) => diasDoMes(ano, mes).some((d) => vinculado(f, d));
async function paramsGet() {
  const out = {};
  for (const r of await all("SELECT chave, valor FROM params")) out[r.chave] = r.valor;
  return out;
}
async function feriadosSet() {
  const fer = new Set();
  for (const r of await all("SELECT data FROM feriados")) fer.add(str(r.data));
  return fer;
}
async function funcionariosTodos() {
  return all("SELECT * FROM funcionarios ORDER BY ativo DESC, ordem, lower(nome)");
}

// ------------------------------------------------------------------ regras/INSS/IRRF
// Jornada de 42 h (Emenda 141/2026, Decreto 13.173/2026): a hora do CLT é salário ÷ 210 desde 16/12/2026. Os dias até
// 15/12/2026 e os outros vínculos seguem em ÷ 220.
const INICIO_42H = "2026-12-16";
const divisorHora = (tipo, dia, rg) => (str(ou(tipo, "CLT")).toUpperCase() === "CLT" && dia >= INICIO_42H ? rg.horasMesClt : rg.horasMes);
const INSS_FAIXAS_2026 = [[1621.0, 7.5], [2902.84, 9.0], [4354.27, 12.0], [8475.55, 14.0]];
function regras(p) {
  let faixas;
  try {
    const o = JSON.parse(truthy(p.folha_inss_faixas) ? str(p.folha_inss_faixas) : "[]");
    if (!Array.isArray(o)) throw new Error("faixas");
    faixas = o.map((par) => {
      if (!Array.isArray(par) || par.length !== 2) throw new Error("faixas");
      return [toFloat(par[0]), toFloat(par[1])];
    });
    if (!faixas.length) faixas = INSS_FAIXAS_2026;
  } catch { faixas = INSS_FAIXAS_2026; }
  const vazio = (k) => p[k] === null || p[k] === undefined || p[k] === "";
  const ad = (num(p.folha_adicional_extra_pct) || 50) / 100;
  return {
    jornada: num(p.folha_jornada_horas) || 8,
    meio: num(p.folha_meio_periodo_horas) || 4,
    horasMes: num(p.folha_horas_mes) || 220,
    horasMesClt: num(p.folha_horas_mes_clt) || 210,
    adicional: ad,
    adicionalClt: !vazio("folha_adicional_extra_clt_pct") ? num(p.folha_adicional_extra_clt_pct) / 100 : ad,
    adicional100: (num(p.folha_adicional_domingo_pct) || 100) / 100,
    vtDesconto: (!vazio("folha_vt_desconto_pct") ? num(p.folha_vt_desconto_pct) : 6) / 100,
    contribuicao: (!vazio("folha_contribuicao_pct") ? num(p.folha_contribuicao_pct) : 1) / 100,
    toleranciaAtraso: !vazio("folha_tolerancia_atraso_min") ? num(p.folha_tolerancia_atraso_min) : 10,
    inssFaixas: faixas,
  };
}
const regrasMapa = (rg) => ({
  jornada: rg.jornada, meio: rg.meio, horas_mes: rg.horasMes, horas_mes_clt: rg.horasMesClt, adicional: rg.adicional,
  adicional_clt: rg.adicionalClt, adicional_100: rg.adicional100, vt_desconto: rg.vtDesconto,
  contribuicao: rg.contribuicao, inss_faixas: rg.inssFaixas.map((x) => [x[0], x[1]]),
  tolerancia_atraso: rg.toleranciaAtraso,
});
const atrasoHoras = (minutos, rg) => {
  const m = num(minutos);
  return m <= rg.toleranciaAtraso ? 0 : pyRound(m / 60, 4);
};
function inssEmpregado(base, faixas) {
  let total = 0, ant = 0;
  for (const [teto, aliq] of faixas && faixas.length ? faixas : INSS_FAIXAS_2026) {
    if (base <= ant) break;
    total += Math.floor(pyRound((Math.min(base, teto) - ant) * aliq, 6)) / 100;
    ant = teto;
  }
  return pyRound(total, 2);
}
const IRRF_FAIXAS_2026 = [[2428.8, 0, 0], [2826.65, 7.5, 182.16], [3751.05, 15, 394.16],
  [4664.68, 22.5, 675.49], [null, 27.5, 908.73]];
function irrfMensal(rendimentoObj, inss, dependentes = 0, pensao = 0) {
  const rendimento = Math.max(num(rendimentoObj), 0);
  const deducoes = Math.max(num(inss) + 189.59 * dependentes + num(pensao), 607.2);
  const base = Math.max(rendimento - deducoes, 0);
  let imposto = 0;
  for (const [limite, aliq, ded] of IRRF_FAIXAS_2026) {
    if (limite === null || base <= limite) { imposto = Math.max((base * aliq) / 100 - ded, 0); break; }
  }
  let reducao;
  if (rendimento <= 5000) reducao = imposto;
  else if (rendimento <= 7350) reducao = Math.max(978.62 - 0.133145 * rendimento, 0);
  else reducao = 0;
  return pyRound(Math.max(imposto - Math.min(reducao, imposto), 0), 2);
}
const COD_SALARIO = { "CLT|OBRA": 26, "CLT|ADM": 34, "CLT|COMERCIAL": 30,
  "COOPERADO|OBRA": 25, "COOPERADO|ADM": 42, "COOPERADO|COMERCIAL": 30 };
const COD_ESTAGIO = 46, COD_BENEFICIOS = 43, COD_FGTS = 44, COD_INSS = 45, COD_TAXA_COOP = 42;
const codSalario = (tipo, area, padrao) => COD_SALARIO[`${tipo}|${area}`] ?? padrao;
const fmtG = (x) => (Number.isInteger(x) && Math.abs(x) < 1e6 ? String(x) : String(pyRound(x, 6)));

// ------------------------------------------------------------------ contagem do mês
const TRABALHO = new Set(["P", "M"]);
function horasDia(sit, tipoDia, extra, rg, atraso) {
  if (!TRABALHO.has(sit)) return [0, 0, 0, 0];
  const h = sit === "P" ? rg.jornada : rg.meio;
  if (tipoDia === "sabado") return [0, Math.max(h - atraso, 0) + extra, 0, 0];
  if (tipoDia === "domingo") return [0, 0, Math.max(h - atraso, 0) + extra, 0];
  const at = Math.min(atraso, h);
  return [h - at, extra, 0, at];
}
const tipoDia = (d, fer) => (wd(d) === 6 || fer.has(d) ? "domingo" : wd(d) === 5 ? "sabado" : "util");
async function feriasMarcadas(fid, ano, mes) {
  const out = new Set();
  for (const r of await all(
    "SELECT data FROM presenca WHERE func_id=$1 AND situacao='FE' AND data BETWEEN $2 AND $3",
    [fid, `${ano}-${mm(mes)}-01`, `${ano}-${mm(mes)}-31`])) out.add(str(r.data));
  return out;
}
async function contagem(f, ano, mes, fer, rg) {
  const marc = new Map();
  for (const r of await all(
    "SELECT data, situacao, horas_extra, atraso_min FROM presenca WHERE func_id=$1 AND data BETWEEN $2 AND $3",
    [f.id, `${ano}-${mm(mes)}-01`, `${ano}-${mm(mes)}-31`])) {
    marc.set(str(r.data), [r.situacao, num(r.horas_extra), atrasoHoras(r.atraso_min, rg)]);
  }
  const dias = diasDoMes(ano, mes).filter((d) => vinculado(f, d));
  const uteis = dias.filter((d) => wd(d) < 5 && !fer.has(d));
  const c = {};
  for (const k of ["P", "M", "F", "A", "FE", "FO"]) c[k] = [...marc.values()].filter((v) => v[0] === k).length;
  const porDia = {};
  const porDivisor = new Map(); // divisor da hora -> [extra 50, extra 100, atraso]
  let atrasoTotal = 0, atrasoMin = 0, diasAtraso = 0, sabados = 0, domingos = 0;
  for (const [d, [sit, he, at]] of marc) {
    const td = tipoDia(d, fer);
    const h = horasDia(str(sit), td, he, rg, at);
    atrasoTotal += h[3];
    if (at !== 0) { atrasoMin += at * 60; diasAtraso++; }
    if (TRABALHO.has(str(sit)) && td === "sabado") sabados++;
    else if (TRABALHO.has(str(sit)) && td === "domingo") domingos++;
    if (h[0] || h[1] || h[2]) porDia[d] = [h[0], h[1], h[2]];
    const dv = divisorHora(f.tipo, d, rg);
    const pd = porDivisor.get(dv) || [0, 0, 0];
    porDivisor.set(dv, [pd[0] + h[1], pd[1] + h[2], pd[2] + h[3]]);
  }
  const domPerdidos = new Set();
  for (const [d, v] of marc) {
    if (v[0] === "F" && wd(d) < 6) {
      const dom = somarDias(d, 6 - wd(d));
      if (Number(dom.slice(5, 7)) === mes && vinculado(f, dom)) domPerdidos.add(dom);
    }
  }
  const [pa, pm] = prox(ano, mes);
  const uteisProx = diasDoMes(pa, pm).filter((d) => wd(d) < 5 && !fer.has(d) && vinculado(f, d));
  const feProx = await feriasMarcadas(f.id, pa, pm);
  const feMes = await feriasMarcadas(f.id, ano, mes);
  const dsrDias = diasDoMes(ano, mes).filter((d) => wd(d) === 6 || fer.has(d)).length;
  const soma = (i) => Object.values(porDia).reduce((t, x) => t + x[i], 0);
  return {
    dias_uteis_vt_prox: uteisProx.filter((d) => !feProx.has(d)).length,
    dias_uteis_vt_mes: uteis.filter((d) => !feMes.has(d)).length,
    dsr_dias: dsrDias,
    dsr_uteis: diasNoMes(ano, mes) - dsrDias,
    dias_vinculo: dias.length,
    dias_uteis: uteis.length,
    dias_uteis_prox: uteisProx.length,
    feriados_pagos: dias.filter((d) => wd(d) < 5 && fer.has(d)).length,
    presentes: c.P + c.M, meio_periodo: c.M, faltas: c.F, atestados: c.A,
    ferias: c.FE, folgas: c.FO, extras: sabados + domingos, sabados, domingos,
    dsr_perdidos: domPerdidos.size,
    horas_normais: pyRound(soma(0), 2), horas_extras_50: pyRound(soma(1), 2),
    horas_extras_100: pyRound(soma(2), 2), horas_extras: pyRound(soma(1) + soma(2), 2),
    atraso_min: pyRound(atrasoMin), dias_atraso: diasAtraso,
    horas_atraso: pyRound(atrasoTotal, 4), por_dia: porDia,
    por_divisor: [...porDivisor].sort((a, b) => b[0] - a[0])
      .map(([divisor, x]) => ({ divisor, h50: pyRound(x[0], 2), h100: pyRound(x[1], 2), atraso: pyRound(x[2], 4) })),
    divisor_hora: divisorHora(f.tipo, dias.length ? dias[dias.length - 1] : isoDia(ano, mes, diasNoMes(ano, mes)), rg),
    nao_marcados: uteis.filter((d) => !marc.has(d)).length,
  };
}

// ------------------------------------------------------------------ férias (recibo)
const CAMPOS_AJUSTE_FERIAS = ["ferias", "medias", "terco", "inss", "irrf"];
function dataPagamentoFerias(inicio, fer) {
  let d = somarDias(inicio, -2);
  while (wd(d) >= 5 || fer.has(d)) d = somarDias(d, -1);
  return d;
}
async function feriasDiasNoMes(fid, ano, mes) {
  const ini = isoDia(ano, mes, 1), fim = isoDia(ano, mes, diasNoMes(ano, mes));
  let n = 0;
  for (const g of await all("SELECT inicio, dias FROM rh_ferias WHERE func_id=$1", [fid])) {
    const gi = parseDate(g.inicio);
    if (!gi) continue;
    const gf = somarDias(gi, toInt(g.dias) - 1);
    const a = gi > ini ? gi : ini, b = gf < fim ? gf : fim;
    if (a <= b) n += diffDias(a, b) + 1;
  }
  return n;
}
async function emFerias(fid, dia) {
  for (const g of await all("SELECT inicio, dias FROM rh_ferias WHERE func_id=$1", [fid])) {
    const gi = parseDate(g.inicio);
    if (gi && gi <= dia && dia <= somarDias(gi, toInt(g.dias) - 1)) return true;
  }
  return false;
}
function ajustesFerias(g) {
  const out = {};
  for (const [k, v] of Object.entries(asMap(jl(g.ajustes, {})))) {
    if (CAMPOS_AJUSTE_FERIAS.includes(k) && v !== null && v !== undefined) out[k] = v;
  }
  return out;
}
function reciboFerias(g, f, p, fer) {
  const rg = regras(p);
  const aj = ajustesFerias(g);
  const sal = num(f.salario);
  const ini = parseDate(g.inicio);
  const dias = toInt(g.dias), abonoD = toInt(ou(g.abono_dias, 0));
  const v = { ferias: (sal / 30) * dias, medias: 0 };
  for (const k of ["ferias", "medias"]) if (k in aj) v[k] = num(aj[k]);
  v.terco = "terco" in aj ? num(aj.terco) : (v.ferias + v.medias) / 3;
  v.abono = (sal / 30) * abonoD;
  v.terco_abono = v.abono / 3;
  const trib = v.ferias + v.medias + v.terco;
  v.inss = "inss" in aj ? num(aj.inss) : inssEmpregado(trib, rg.inssFaixas);
  v.irrf = "irrf" in aj ? num(aj.irrf) : irrfMensal(trib, v.inss);
  v.bruto = trib + v.abono + v.terco_abono;
  v.liquido = v.bruto - v.inss - v.irrf;
  const emp = normEmpresa(f.empresa, "ILUMINAR");
  v.fgts = (trib * num(ou(p.folha_fgts_pct, 8))) / 100;
  v.inss_patronal = (trib * num(p[`folha_inss_${emp.toLowerCase()}_pct`])) / 100;
  const fim = somarDias(ini, dias - 1);
  const area = str(ou(f.area, "OBRA")).toUpperCase();
  const valores = {};
  for (const [k, x] of Object.entries(v)) valores[k] = r2(x);
  return {
    id: g.id, func_id: f.id, nome: f.nome, empresa: emp, area, salario: sal,
    inicio: ini, fim, retorno: somarDias(fim, 1), dias, abono_dias: abonoD,
    pagamento: dataPagamentoFerias(ini, fer), codigo: codSalario("CLT", area, 26),
    valores, ajustado: Object.keys(aj).sort(),
  };
}
async function feriasMes(ano, mes) {
  const p = await paramsGet();
  const fer = await feriadosSet();
  const funcs = new Map((await all("SELECT * FROM funcionarios")).map((f) => [f.id, f]));
  const pagar = [], gozo = [];
  const iniM = isoDia(ano, mes, 1), fimM = isoDia(ano, mes, diasNoMes(ano, mes));
  const am = `${ano}-${mm(mes)}`;
  for (const g of await all("SELECT * FROM rh_ferias ORDER BY inicio")) {
    const f = funcs.get(g.func_id);
    if (!f || s(f.tipo).toUpperCase() !== "CLT" || !parseDate(g.inicio)) continue;
    const rc = reciboFerias(g, f, p, fer);
    if (rc.pagamento.slice(0, 7) === am) pagar.push(rc);
    const a = rc.inicio > iniM ? rc.inicio : iniM, b = rc.fim < fimM ? rc.fim : fimM;
    if (a <= b) {
      gozo.push({ id: rc.id, func_id: rc.func_id, nome: rc.nome, inicio: rc.inicio, fim: rc.fim,
        dias_no_mes: diffDias(a, b) + 1, pagamento: rc.pagamento });
    }
  }
  return { pagar, gozo, total_liquido: r2(pagar.reduce((t, x) => t + num(x.valores.liquido), 0)) };
}
async function salvarAjusteFerias(gid, campo, valor) {
  if (!CAMPOS_AJUSTE_FERIAS.includes(campo)) throw new ApiError("Campo inválido.");
  const id = toInt(gid);
  const g = await one("SELECT * FROM rh_ferias WHERE id=$1", [id]);
  if (!g) throw new ApiError("Férias não encontradas.");
  const aj = ajustesFerias(g);
  if (valor === null || valor === undefined || valor === "") delete aj[campo];
  else aj[campo] = num(valor);
  await query("UPDATE rh_ferias SET ajustes=$1 WHERE id=$2",
    [Object.keys(aj).length ? JSON.stringify(aj) : null, id]);
}

// ------------------------------------------------------------------ extrato contabilidade
const NUM_RE = "\\d{1,3}(?:\\.\\d{3})*,\\d{2}";
const RUBRICA_RE = new RegExp(`(\\d{1,5})\\s+(.+?)\\s+(${NUM_RE}|\\d+:\\d{2})\\s+(${NUM_RE})\\s*([PD])(?=\\s|$)`, "gu");
const CALCULOS = [["FOLHA MENSAL", "mensal"], ["ADIANTAMENTO", "adiantamento"], ["FERIAS", "ferias"], ["13", "13"], ["RESCIS", "rescisao"]];
const valorBr = (x) => (x === null || x === undefined || x === "" ? 0 : num(s(ou(x, "0")).replace(/\./g, "").replace(",", ".")));
const semAcento = (x) => s(x).normalize("NFD").replace(/[^\x00-\x7F]/g, "").toUpperCase();
const textoLinha = (linha) => asList(linha).map((t) => str(asList(t)[1])).join(" ").trim();
function campoTxt(txt, rotulo) {
  const m = txt.match(new RegExp(`${rotulo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*([^|]+?)(?=\\s+[A-ZÀ-Ú][\\wÀ-ú.() ]*:|$)`, "u"));
  return m ? m[1].trim() : null;
}
function lerExtrato(paginas) {
  const linhas = [];
  for (const pg of asList(paginas)) for (const l of asList(pg)) linhas.push(textoLinha(l));
  const resumo = {}, pessoas = [];
  const out = { empresa: null, cnpj: null, competencia: null, calculo: null, pessoas, resumo };
  let atual = null;
  for (const t of linhas) {
    if (!t) continue;
    if (t.startsWith("Empresa:") && !truthy(out.empresa)) {
      out.empresa = t.slice(8).replace(/\s*Página:.*$/, "").trim();
      continue;
    }
    if (t.startsWith("CNPJ:") && !truthy(out.cnpj)) {
      out.cnpj = t.split("Emissão")[0].replace(/\D/g, "");
      continue;
    }
    if (t.startsWith("Cálculo:") && !truthy(out.calculo)) {
      const c = semAcento(t.slice(8).replace(/\s*Horas:.*$/, "").trim());
      let calc = c.toLowerCase();
      for (const [k, v] of CALCULOS) if (c.includes(k)) { calc = v; break; }
      out.calculo = calc;
      continue;
    }
    if (t.startsWith("Competência:") && !truthy(out.competencia)) {
      const m = t.match(/(\d{2})\/(\d{4})/);
      out.competencia = m ? `${m[2]}-${m[1]}` : null;
      continue;
    }
    const mp = t.match(/^(Empr|Contr)\.?:\s*(\d+)\s+(.+?)\s+Situação:/u);
    if (mp) {
      atual = { codigo: mp[2], nome: mp[3].trim(), contribuinte: mp[1] === "Contr",
        cpf: s(campoTxt(t, "CPF:")).replace(/\D/g, ""), admissao: null, rubricas: [] };
      const a = t.match(/Adm:\s*(\d{2})\/(\d{2})\/(\d{4})/);
      if (a) atual.admissao = `${a[3]}-${a[2]}-${a[1]}`;
      pessoas.push(atual);
      continue;
    }
    if (t.startsWith("Resumo por Rubrica") || t.startsWith("Total Geral")) { atual = null; continue; }
    if (!atual) {
      for (const [rot, k] of [["Segurados:", "inss_segurados"], ["Empresa:", "inss_empresa"], ["RAT:", "rat"],
        ["Terceiros:", "terceiros"], ["Total INSS:", "inss_total"], ["Valor do FGTS:", "fgts"], ["Valor Total do IRRF:", "irrf"]]) {
        const q = t.match(new RegExp(`(?:^|\\s)${rot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*(${NUM_RE})`, "u"));
        if (q && !(k in resumo)) resumo[k] = valorBr(q[1]);
      }
      continue;
    }
    if (t.startsWith("Vínculo:")) {
      atual.vinculo = s(campoTxt(t, "Vínculo:")).trim();
      const hm = t.match(new RegExp(`Horas Mês:\\s*(${NUM_RE})`, "u"));
      atual.horas_mes = hm ? valorBr(hm[1]) : null;
      continue;
    }
    if (t.startsWith("Cargo:")) {
      const c = t.match(/^Cargo:\s*\d+\s+(.+?)\s+C\.B\.O:\s*(\d+)/u);
      if (c) { atual.cargo = c[1].trim(); atual.cbo = c[2]; }
      const sal = t.match(new RegExp(`Salário:\\s*(${NUM_RE})`, "u"));
      atual.salario = sal ? valorBr(sal[1]) : null;
      continue;
    }
    if (t.startsWith("ND:")) {
      for (const [rot, k] of [["Proventos:", "proventos"], ["Descontos:", "descontos"], ["Líquido:", "liquido"]]) {
        const q = t.match(new RegExp(`${rot}\\s*(${NUM_RE})`, "u"));
        atual[k] = q ? valorBr(q[1]) : 0;
      }
      if (!new RegExp(`Líquido:\\s*${NUM_RE}`, "u").test(t)) {
        const todos = [...t.matchAll(new RegExp(NUM_RE, "gu"))];
        atual.liquido = todos.length ? valorBr(todos[todos.length - 1][0]) : 0;
      }
      continue;
    }
    if (t.startsWith("NF:")) {
      for (const [rot, k] of [["Base INSS:", "base_inss"], ["Excedente INSS:", "excedente_inss"], ["Base FGTS:", "base_fgts"],
        ["Valor FGTS:", "valor_fgts"], ["Base IRRF:", "base_irrf"]]) {
        const q = t.match(new RegExp(`${rot.replace(/\./g, "\\.")}\\s*(${NUM_RE})`, "u"));
        atual[k] = q ? valorBr(q[1]) : 0;
      }
      continue;
    }
    for (const r of t.matchAll(RUBRICA_RE)) {
      atual.rubricas.push({ codigo: r[1], descricao: r[2].trim(), referencia: r[3], valor: valorBr(r[4]), tipo: r[5] });
    }
  }
  if (!truthy(out.competencia) || !pessoas.length) {
    throw new ApiError("Não reconheci este arquivo como o Extrato Mensal da contabilidade (falta a competência ou os funcionários).");
  }
  for (const p of pessoas) {
    let sp = 0, sd = 0;
    for (const x of p.rubricas) { if (x.tipo === "P") sp += num(x.valor); else sd += num(x.valor); }
    const pv = pyRound(sp, 2), ds = pyRound(sd, 2);
    const prov = "proventos" in p ? num(p.proventos) : pv;
    const desc = "descontos" in p ? num(p.descontos) : ds;
    const liq = "liquido" in p ? num(p.liquido) : pv - ds;
    p.confere = Math.abs(pv - prov) < 0.02 && Math.abs(ds - desc) < 0.02 && Math.abs(pyRound(pv - ds, 2) - liq) < 0.02;
  }
  return out;
}
function classificarRubrica(r) {
  const d = semAcento(r.descricao);
  if (r.tipo === "P") {
    if (d.includes("ALIMENTA") || d.includes("REFEICAO")) return "va";
    if (d.includes("ESTORNO") && d.includes("EMPREST")) return "consignado_estorno";
    if (d.includes("FERIAS") || d.includes("ABONO")) return "ferias";
    if (d.includes("ADIANTAMENTO")) return "adiantamento";
    return "salario";
  }
  if (d.includes("I.N.S.S") || d.startsWith("INSS") || d.includes(" INSS")) return "inss";
  if (d.includes("IRRF") || d.includes("IMPOSTO DE RENDA")) return "irrf";
  if (d.includes("TRANSPORTE")) return "vt";
  if (d.includes("CONTRIBUI") || d.includes("SINDIC")) return "sindicato";
  if (d.includes("EMP") && (d.includes("CRED") || d.includes("EMPREST") || d.includes("CONSIG"))) return "consignado";
  if (d.includes("SEGURO")) return "seguro";
  if (d.includes("ADIANT")) return "adiant_desconto";
  return "outro_desconto";
}
function resumoPessoa(reg) {
  const out = {};
  for (const r of asList(ou(reg.rubricas, []))) {
    const k = classificarRubrica(asMap(r));
    out[k] = pyRound((out[k] || 0) + num(asMap(r).valor), 2);
  }
  return out;
}
const digitosDe = (x) => s(x).replace(/\D/g, "");
async function empresaCfgFiscal(emp) {
  const r = await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1", [emp]);
  return r ? asMap(jl(r.dados, {})) : {};
}
async function empresaPorCnpj(cnpj) {
  if (!truthy(cnpj)) return null;
  for (const e of ["ILUMINAR", "LUMERIS"]) {
    if (digitosDe((await empresaCfgFiscal(e)).cnpj) === cnpj) return e;
  }
  return null;
}
const palavras = (nome) => new Set(semAcento(nome).trim().split(/\s+/).filter(Boolean));
function casarFuncionario(funcs, p) {
  if (truthy(p.cpf)) {
    const f = funcs.find((x) => digitosDe(x.cpf) === p.cpf);
    if (f) return f;
  }
  const alvo = palavras(p.nome);
  const contem = (f) => truthy(f.nome) && [...palavras(f.nome)].every((w) => alvo.has(w));
  let cands = funcs.filter((f) => contem(f) && ou(f.tipo, "CLT") === "CLT");
  if (cands.length !== 1) cands = funcs.filter(contem);
  return cands.length === 1 ? cands[0] : null;
}
const tituloTxt = (x) => String(x).toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
const agoraIso = () => {
  const d = new Date(); const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
async function importarContabil(paginas, arquivo, vinculos) {
  const ext = lerExtrato(paginas);
  const emp = await empresaPorCnpj(ext.cnpj);
  if (!emp) {
    throw new ApiError(`O CNPJ do extrato (${truthy(ext.cnpj) ? ext.cnpj : "não encontrado"}) não é de nenhuma das empresas cadastradas na Configuração fiscal.`);
  }
  const funcs = await all("SELECT * FROM funcionarios");
  const vinc = {};
  for (const [k, v] of Object.entries(asMap(vinculos))) if (truthy(v)) vinc[k.replace(/\D/g, "")] = toInt(v);
  const ult = await one("SELECT MAX(competencia) AS m FROM folha_contabil WHERE empresa=$1 AND calculo='mensal'", [emp]);
  const ultima = ult ? ult.m : null;
  const gravados = [], semCad = [], ign = [], sal = [], naoConf = [];
  const agora = agoraIso();
  const arq = s(arquivo).slice(0, 200) || null;
  await transacao(async (ctx) => {
    for (const p of ext.pessoas) {
      if (truthy(p.contribuinte)) { ign.push(p.nome); continue; }
      const cpf = str(p.cpf);
      const f = cpf in vinc ? funcs.find((x) => toInt(x.id) === vinc[cpf]) || null : casarFuncionario(funcs, p);
      if ("confere" in p && !truthy(p.confere)) naoConf.push(p.nome);
      const dd = {};
      for (const k of ["codigo", "nome", "cargo", "cbo", "vinculo", "horas_mes", "admissao", "salario", "rubricas",
        "proventos", "descontos", "liquido", "base_inss", "excedente_inss", "base_fgts", "valor_fgts", "base_irrf"]) {
        dd[k] = p[k] ?? null;
      }
      await ctx.query(
        "INSERT INTO folha_contabil (empresa, competencia, calculo, cpf, func_id, nome, dados, liquido, arquivo, importado_em) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(empresa, competencia, calculo, cpf) DO UPDATE SET func_id=excluded.func_id, " +
        "nome=excluded.nome, dados=excluded.dados, liquido=excluded.liquido, arquivo=excluded.arquivo, importado_em=excluded.importado_em",
        [emp, ext.competencia, ext.calculo, ou(p.cpf, p.nome), f ? f.id : null, p.nome, JSON.stringify(dd),
          p.liquido ?? null, arq, agora]);
      if (!f) { semCad.push({ nome: p.nome, cpf: p.cpf }); continue; }
      gravados.push({ func_id: f.id, nome: f.nome, liquido: p.liquido ?? null });
      const sets = {};
      if (truthy(p.cpf) && !truthy(f.cpf)) {
        sets.cpf = `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
      }
      if (truthy(p.admissao) && !truthy(f.admissao)) sets.admissao = p.admissao;
      if (truthy(p.cargo) && !truthy(f.funcao)) sets.funcao = tituloTxt(str(p.cargo));
      if (ext.calculo === "mensal" && truthy(p.salario) && ext.competencia >= s(ultima) &&
          Math.abs(num(f.salario) - num(p.salario)) > 0.005) {
        sal.push({ nome: f.nome, de: num(f.salario), para: p.salario });
        sets.salario = p.salario;
      }
      const chaves = Object.keys(sets);
      if (chaves.length) {
        await ctx.query(`UPDATE funcionarios SET ${chaves.map((k, i) => `${k}=$${i + 1}`).join(",")} WHERE id=$${chaves.length + 1}`,
          [...chaves.map((k) => sets[k]), f.id]);
      }
    }
    const rs = { ...asMap(ext.resumo), razao_social: s(ext.empresa).replace(/^\d+\s*-\s*/, "") };
    await ctx.query(
      "INSERT INTO folha_contabil_resumo (empresa, competencia, calculo, dados, arquivo, importado_em) VALUES ($1,$2,$3,$4,$5,$6) " +
      "ON CONFLICT(empresa, competencia, calculo) DO UPDATE SET dados=excluded.dados, arquivo=excluded.arquivo, importado_em=excluded.importado_em",
      [emp, ext.competencia, ext.calculo, JSON.stringify(rs), arq, agora]);
  });
  return { empresa: emp, competencia: ext.competencia, calculo: ext.calculo,
    gravados, sem_cadastro: semCad, ignorados: ign, salarios: sal, nao_confere: naoConf };
}
async function registrosContabil(ano, mes) {
  const out = new Map();
  for (const r of await all("SELECT * FROM folha_contabil WHERE competencia=$1 AND func_id IS NOT NULL",
    [`${toInt(ano)}-${mm(toInt(mes))}`])) {
    const reg = { ...asMap(jl(r.dados, {})), empresa: r.empresa };
    if (!out.has(r.func_id)) out.set(r.func_id, {});
    out.get(r.func_id)[str(r.calculo)] = reg;
  }
  return out;
}
const importadosContabil = () => all(
  "SELECT empresa, competencia, calculo, COUNT(*) AS n, SUM(CASE WHEN func_id IS NULL THEN 1 ELSE 0 END) AS sem, " +
  "SUM(liquido) AS liq, MAX(importado_em) AS quando, MAX(arquivo) AS arquivo FROM folha_contabil " +
  "GROUP BY empresa, competencia, calculo ORDER BY competencia DESC, empresa, calculo");
async function excluirContabil(empresa, competencia, calculo) {
  await transacao(async (ctx) => {
    await ctx.query("DELETE FROM folha_contabil WHERE empresa=$1 AND competencia=$2 AND calculo=$3", [empresa, competencia, calculo]);
    await ctx.query("DELETE FROM folha_contabil_resumo WHERE empresa=$1 AND competencia=$2 AND calculo=$3", [empresa, competencia, calculo]);
  });
}
async function empresaRecibo(emp) {
  const cfg = await empresaCfgFiscal(emp);
  const r = await one("SELECT dados FROM folha_contabil_resumo WHERE empresa=$1 ORDER BY competencia DESC LIMIT 1", [emp]);
  let nome = r ? asMap(jl(r.dados, {})).razao_social : null;
  if (!truthy(nome)) nome = ou(ou(cfg.razao_social, cfg.nome), emp);
  const cnpj = digitosDe(cfg.cnpj);
  const fmt = cnpj.length === 14
    ? `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}` : cnpj;
  return { nome, cnpj: fmt };
}

// ------------------------------------------------------------------ calculadora
const ajVal = (ajustes, k) => (ajustes[k] === null || ajustes[k] === undefined ? null : num(ajustes[k]));
const adiantPct = (f) => num(f.adiantamento_pct !== null && f.adiantamento_pct !== undefined ? f.adiantamento_pct : 40);
function calcularClt(f, cont, p, ajustes, rg, real, ano, mes) {
  const sal = num(f.salario);
  const dm = diasNoMes(ano, mes);
  const dv = toInt(cont.dias_vinculo);
  const fator = dv < dm ? Math.min(dv, 30) / 30 : 1;
  const emp = normEmpresa(f.empresa, "ILUMINAR");
  const inssPct = num(p[`folha_inss_${emp.toLowerCase()}_pct`]) / 100;
  const fgtsPct = num(ou(p.folha_fgts_pct, 8)) / 100;
  const prov = str("folha_provisoes" in p ? p.folha_provisoes : "1") === "1";
  const vh = sal / cont.divisor_hora;
  const somaHoras = (k) => cont.por_divisor.reduce((t, x) => t + x[k] * (sal / x.divisor), 0);
  const vtDia = num(f.vt_dia);
  const v = {};
  v.vt_a_pagar = ajVal(ajustes, "vt") !== null ? ajVal(ajustes, "vt") : vtDia * num(cont.dias_uteis_vt_prox);
  const vtUso = vtDia * num(cont.dias_uteis_vt_mes);
  const descVtUso = Math.min(rg.vtDesconto * sal, vtUso);
  let mensal = real && real.mensal ? asMap(real.mensal) : null;
  let adiant = real && real.adiantamento ? asMap(real.adiantamento) : null;
  if (mensal && !Object.keys(mensal).length) mensal = null;
  if (adiant && !Object.keys(adiant).length) adiant = null;
  let bruto, extras, baseProv, fonte;
  if (mensal) {
    const r = resumoPessoa(mensal);
    const ra = adiant ? resumoPessoa(adiant) : {};
    extras = asList(mensal.rubricas)
      .filter((x) => asMap(x).tipo === "P" && str(asMap(x).descricao).toUpperCase().includes("EXTRA"))
      .reduce((t, x) => t + num(asMap(x).valor), 0);
    bruto = r.salario || 0;
    v.salario_base = num(mensal.salario) || sal;
    v.horas_extras = extras;
    v.salario_bruto = bruto;
    v.ferias_pagas = r.ferias || 0;
    v.vale_alimentacao = r.va || 0;
    v.inss_empregado = r.inss || 0;
    v.irrf = pyRound((r.irrf || 0) + (ra.irrf || 0), 2);
    v.contribuicao = r.sindicato || 0;
    v.consignado = pyRound((r.consignado || 0) + (ra.consignado || 0) - (r.consignado_estorno || 0), 2);
    v.seguro = (r.seguro || 0) + (ra.seguro || 0);
    v.vt_desconto = r.vt || 0;
    v.adiantamento = adiant ? (ra.adiantamento ?? null) : (num(ou(mensal.salario, sal)) * adiantPct(f)) / 100;
    v.fgts = num(mensal.valor_fgts);
    v.adiantamento_liquido = adiant ? num(adiant.liquido) : v.adiantamento;
    v.saldo_salario = ajVal(ajustes, "saldo") !== null ? ajVal(ajustes, "saldo") : num(mensal.liquido);
    baseProv = bruto;
    fonte = "contabilidade";
  } else {
    const base0 = sal * fator;
    let base = base0;
    const fe = "ferias_dias" in cont ? toInt(cont.ferias_dias) : 0;
    if (fe) {
      const vinc = dv < dm ? Math.min(dv, 30) : 30;
      const diasSal = fe >= Math.min(dv, dm) ? 0 : Math.max(vinc - fe, 0);
      base = (sal * diasSal) / 30;
      v.ferias_dias = fe;
      v.dias_salario = diasSal;
    }
    const desc = (sal / 30) * num(cont.faltas);
    const descDsr = (sal / 30) * num(cont.dsr_perdidos);
    const descAtraso = somaHoras("atraso");
    const ex50 = somaHoras("h50") * (1 + rg.adicionalClt);
    const ex100 = somaHoras("h100") * (1 + rg.adicional100);
    extras = ex50 + ex100;
    const dsr = num(cont.dsr_uteis) ? (extras * num(cont.dsr_dias)) / num(cont.dsr_uteis) : 0;
    bruto = Math.max(base - desc - descDsr - descAtraso, 0) + extras + dsr;
    if (descAtraso) v.desconto_atraso = -descAtraso;
    if (descDsr) v.desconto_dsr = -descDsr;
    let adiantamento = ((sal * adiantPct(f)) / 100) * fator;
    if (fe && truthy(cont.ferias_no_adiant)) adiantamento = (((sal * adiantPct(f)) / 100) * v.dias_salario) / 30;
    if (ajVal(ajustes, "adiantamento") !== null) adiantamento = ajVal(ajustes, "adiantamento");
    const inssE = inssEmpregado(bruto, rg.inssFaixas);
    v.salario_base = base;
    v.desconto_faltas = -desc;
    v.horas_extras_50 = ex50;
    v.horas_extras_100 = ex100;
    v.reflexo_dsr = dsr;
    v.salario_bruto = bruto;
    v.vale_alimentacao = num(f.va_mensal) * fator;
    v.inss_empregado = inssE;
    v.irrf = ajVal(ajustes, "irrf") !== null ? ajVal(ajustes, "irrf") : irrfMensal(bruto, inssE);
    v.contribuicao = arred(sal * rg.contribuicao * fator);
    v.consignado = 0;
    v.seguro = 0;
    v.vt_desconto = arred(Math.min(rg.vtDesconto * sal * fator, v.vt_a_pagar));
    v.adiantamento = adiantamento;
    v.fgts = bruto * fgtsPct;
    v.adiantamento_liquido = adiantamento;
    let ra = {};
    if (adiant) {
      ra = resumoPessoa(adiant);
      adiantamento = ra.adiantamento ?? adiantamento;
      v.adiantamento = adiantamento;
      v.adiantamento_liquido = num(adiant.liquido);
    }
    let irrfMes = v.irrf;
    if (adiant) {
      const irAd = ra.irrf || 0;
      irrfMes = ajVal(ajustes, "irrf") === null ? Math.max(v.irrf - irAd, 0) : v.irrf;
      v.irrf = pyRound(irrfMes + irAd, 2);
      v.consignado = ra.consignado || 0;
    }
    v.irrf_saldo = irrfMes;
    const liquido = bruto + v.vale_alimentacao - v.inss_empregado - irrfMes - v.contribuicao - v.vt_desconto - adiantamento;
    v.saldo_salario = ajVal(ajustes, "saldo") !== null ? ajVal(ajustes, "saldo") : Math.max(liquido, 0);
    baseProv = bruto;
    fonte = adiant ? "adiantamento" : "estimado";
  }
  if (ajVal(ajustes, "fgts") !== null) v.fgts = ajVal(ajustes, "fgts");
  v.inss_patronal = ajVal(ajustes, "inss") !== null ? ajVal(ajustes, "inss") : bruto * inssPct;
  v.vt = Math.max(vtUso - descVtUso, 0);
  v.provisao_ferias = prov ? (baseProv / 12) * (4 / 3) : 0;
  v.provisao_13 = prov ? baseProv / 12 : 0;
  v.encargos_provisoes = (v.provisao_ferias + v.provisao_13) * (fgtsPct + inssPct);
  v.outros_beneficios = num(f.outros_beneficios);
  const retencoes = v.inss_empregado + v.irrf + v.contribuicao + v.consignado + v.seguro;
  const pagar = num(v.adiantamento_liquido) + v.saldo_salario + v.vt_a_pagar + v.fgts + v.inss_patronal + retencoes + v.outros_beneficios;
  const custo = bruto + v.vale_alimentacao + v.vt + v.fgts + v.inss_patronal + v.provisao_ferias +
    v.provisao_13 + v.encargos_provisoes + v.outros_beneficios;
  return { v, pagar, custo, extras, vh, fonte };
}
const verbasR2 = (v) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === null || x === undefined ? null : r2(x)]));
const ajustadoLista = (ajustes) => Object.keys(ajustes).filter((k) => ajustes[k] !== null && ajustes[k] !== undefined).sort();
function calcularFuncionario(f, cont, p, ajustes, ano, mes, real) {
  const rg = regras(p);
  const tipo = str(ou(f.tipo, "CLT")).toUpperCase();
  const sal = num(f.salario);
  const dm = diasNoMes(ano, mes);
  const dv = toInt(cont.dias_vinculo);
  const fator = dv < dm ? Math.min(dv, 30) / 30 : 1;
  const P = num(cont.presentes), F = num(cont.faltas), hn = num(cont.horas_normais);
  const h50 = "horas_extras_50" in cont ? num(cont.horas_extras_50) : num(cont.horas_extras);
  const h100 = num(cont.horas_extras_100);
  if (tipo === "TERCEIRIZADO") {
    return { tipo, verbas: {}, pagar: 0, custo: 0, valor_extras: 0, valor_hora: null,
      observacao: "Terceirizado: custo vem do cadastro do projeto." };
  }
  const diarista = tipo !== "CLT" && str(ou(f.remuneracao_base, "mensal")) === "dia";
  const vh = diarista ? sal / rg.jornada : sal / rg.horasMes;
  const ex50 = h50 * vh * (1 + rg.adicional), ex100 = h100 * vh * (1 + rg.adicional100);
  const extras = ex50 + ex100;
  const vhx = pyRound(vh * (1 + rg.adicional), 2), vhx100 = pyRound(vh * (1 + rg.adicional100), 2);
  if (tipo === "CLT") {
    const c = calcularClt(f, cont, p, ajustes, rg, real, ano, mes);
    return { tipo, verbas: verbasR2(c.v), pagar: r2(c.pagar), custo: r2(c.custo),
      valor_extras: r2(c.extras), valor_hora: pyRound(c.vh, 2),
      valor_hora_extra: pyRound(c.vh * (1 + rg.adicionalClt), 2),
      valor_hora_extra_100: pyRound(c.vh * (1 + rg.adicional100), 2), divisor_hora: cont.divisor_hora,
      diarista: false, fonte: c.fonte, ajustado: ajustadoLista(ajustes) };
  }
  const v = {};
  const at = num(cont.horas_atraso);
  let valor;
  if (diarista) {
    v.horas_normais_valor = pyRound(hn + at, 2) * vh;
    valor = v.horas_normais_valor - at * vh + extras;
  } else {
    v.salario_base = sal * fator;
    v.desconto_faltas = (-sal / 30) * F;
    valor = Math.max(sal * fator - (sal / 30) * F - at * vh, 0) + extras;
  }
  if (at) v.desconto_atraso = -at * vh;
  v.horas_extras_50 = ex50;
  v.horas_extras_100 = ex100;
  if (ajVal(ajustes, "remuneracao") !== null) valor = ajVal(ajustes, "remuneracao");
  v.remuneracao = valor;
  let benCusto, benPagar;
  if (tipo === "COOPERADO") {
    const fb = num(f.flash_valor);
    const porDia = str(ou(f.flash_base, "mensal")) === "dia";
    v.flash = porDia ? fb * P : fb * fator;
    v.flash_a_pagar = ajVal(ajustes, "vt") !== null ? ajVal(ajustes, "vt") : porDia ? fb * num(cont.dias_uteis_prox) : fb;
    v.taxa_cooperativa = (valor * num(f.taxa_coop_pct)) / 100;
    benCusto = v.flash;
    benPagar = v.flash_a_pagar;
  } else {
    v.vt = num(f.vt_dia) * P;
    v.vt_a_pagar = ajVal(ajustes, "vt") !== null ? ajVal(ajustes, "vt") : num(f.vt_dia) * num(cont.dias_uteis_prox);
    benCusto = v.vt;
    benPagar = v.vt_a_pagar;
  }
  v.outros_beneficios = num(f.outros_beneficios);
  const baseV = valor + (v.taxa_cooperativa || 0) + v.outros_beneficios;
  return { tipo, verbas: verbasR2(v), pagar: r2(baseV + benPagar), custo: r2(baseV + benCusto),
    valor_extras: r2(extras), valor_hora: pyRound(vh, 2), valor_hora_extra: vhx,
    valor_hora_extra_100: vhx100, diarista, ajustado: ajustadoLista(ajustes) };
}

// ------------------------------------------------------------------ folha do mês
async function folha(anoObj, mesObj, quadro) {
  const ano = toInt(anoObj), mes = toInt(mesObj);
  const am = `${ano}-${mm(mes)}`;
  const fimMes = isoDia(ano, mes, diasNoMes(ano, mes));
  const pelaFolha = new Set((await all(
    "SELECT func_id FROM rescisoes WHERE status='confirmada' AND COALESCE(salario_na_folha,0)=1 AND data_saida BETWEEN $1 AND $2",
    [`${am}-01`, `${am}-31`])).map((r) => r.func_id));
  const p = await paramsGet();
  const rg = regras(p);
  const fer = await feriadosSet();
  const ajustes = new Map();
  for (const r of await all("SELECT * FROM folha_ajustes WHERE ano=$1 AND mes=$2", [ano, mes])) {
    if (!ajustes.has(r.func_id)) ajustes.set(r.func_id, {});
    ajustes.get(r.func_id)[str(r.campo)] = r.valor;
  }
  const saidas = new Map();
  for (const r of await all(
    "SELECT id, func_id, data_saida FROM rescisoes WHERE status='confirmada' AND COALESCE(salario_na_folha,0)=0 AND data_saida BETWEEN $1 AND $2",
    [`${am}-01`, `${am}-31`])) saidas.set(r.func_id, { id: r.id, data_saida: r.data_saida });
  const reais = await registrosContabil(ano, mes);
  const diaAd = Math.min(Math.max(Math.trunc(num(ou(p.folha_dia_adiantamento, 15))), 1), diasNoMes(ano, mes));
  const linhas = [];
  for (const f of await funcionariosTodos()) {
    if (!noMes(f, ano, mes)) continue;
    const cont = await contagem(f, ano, mes, fer, rg);
    if (!truthy(f.ativo) && toInt(cont.presentes) === 0) continue;
    if (s(f.tipo).toUpperCase() === "CLT") {
      const fd = await feriasDiasNoMes(f.id, ano, mes);
      cont.ferias_dias = fd;
      cont.ferias_no_adiant = fd !== 0 && (await emFerias(f.id, isoDia(ano, mes, diaAd)));
    }
    const aj = ajustes.get(f.id) || {};
    const calc = calcularFuncionario(f, cont, p, aj, ano, mes, reais.get(f.id));
    const hn = num(cont.horas_normais), hx = num(cont.horas_extras);
    const base = num(calc.custo) - num(calc.valor_extras);
    const chBase = hn ? base / hn : hx ? base / hx : 0;
    const chExtra = (hx ? num(calc.valor_extras) / hx : 0) + (hn ? 0 : chBase);
    const horas = hn + hx;
    const { por_dia, ...contPub } = cont;
    const l = {
      funcionario: f, contagem: contPub, ...calc, ajustes: aj, _por_dia: por_dia,
      custo_hora: horas ? r2(num(calc.custo) / horas) : null, _ch_base: chBase, _ch_extra: chExtra,
      custo_dia: num(cont.presentes) ? r2(num(calc.custo) / (num(cont.presentes) + num(cont.nao_marcados))) : null,
    };
    linhas.push(l);
    let saida = saidas.get(f.id);
    if (!saida && !pelaFolha.has(f.id) && desligado(f, fimMes)) {
      saida = { id: null, data_saida: s(f.desligamento).slice(0, 10) };
    }
    if (saida) {
      const fica = calc.tipo === "CLT" && `${am}-${mm(diaAd)}` <= str(saida.data_saida);
      l.rescisao = saida;
      l.pagar = fica ? (calc.verbas.adiantamento ?? 0) : 0;
      l._desligado = true;
    }
  }
  const visiveis = quadro ? linhas.filter((l) => !truthy(l._desligado)) : linhas;
  const ger = new Map();
  for (const r of await all("SELECT id, folha_ref, valor, status, data_pagamento FROM custos WHERE folha_ref LIKE $1", [`${am}:%`])) {
    ger.set(r.folha_ref, r);
  }
  const pagas = [...ger.values()].filter((g) => truthy(g.data_pagamento) || s(g.status).toUpperCase() === "OK").length;
  return {
    ano, mes, linhas: visiveis,
    total_pagar: r2(visiveis.reduce((t, l) => t + num(l.pagar), 0)),
    total_custo: r2(visiveis.reduce((t, l) => t + num(l.custo), 0)),
    contas_geradas: ger.size, regras: regrasMapa(rg), contas_pagas: pagas,
  };
}
async function folhaPublica(ano, mes) {
  const r = await folha(ano, mes, true);
  for (const l of r.linhas) for (const k of ["_por_dia", "_ch_base", "_ch_extra", "_desligado"]) delete l[k];
  r.ferias = await feriasMes(toInt(ano), toInt(mes));
  return r;
}
const CAMPOS_AJUSTE = ["saldo", "fgts", "inss", "vt", "adiantamento", "remuneracao", "irrf"];
async function salvarAjusteFolha(ano, mes, fid, campo, valor) {
  if (!CAMPOS_AJUSTE.includes(campo)) throw new ApiError("Campo inválido.");
  const a = toInt(ano), ms = toInt(mes), fi = toInt(fid);
  if (valor === null || valor === undefined || valor === "") {
    await query("DELETE FROM folha_ajustes WHERE ano=$1 AND mes=$2 AND func_id=$3 AND campo=$4", [a, ms, fi, campo]);
  } else {
    await query(
      "INSERT INTO folha_ajustes (ano, mes, func_id, campo, valor) VALUES ($1,$2,$3,$4,$5) " +
      "ON CONFLICT(ano, mes, func_id, campo) DO UPDATE SET valor=excluded.valor", [a, ms, fi, campo, num(valor)]);
  }
}

// ------------------------------------------------------------------ rateio
async function rateio(ano, mes) {
  let meses;
  if (truthy(ano) && truthy(mes)) meses = [[toInt(ano), toInt(mes)]];
  else {
    const conj = new Set();
    for (const r of await all("SELECT DISTINCT substr(data,1,7) AS am FROM presenca")) if (truthy(r.am)) conj.add(str(r.am));
    meses = [...conj].sort().map((x) => [Number(x.slice(0, 4)), Number(x.slice(5, 7))]);
  }
  const out = [];
  for (const [a, m] of meses) {
    const fl = new Map();
    for (const l of (await folha(a, m, false)).linhas) fl.set(l.funcionario.id, l);
    const locais = new Map();
    for (const r of await all("SELECT func_id, data, destino FROM presenca_locais WHERE data BETWEEN $1 AND $2",
      [`${a}-${mm(m)}-01`, `${a}-${mm(m)}-31`])) {
      const k = `${r.func_id}|${r.data}`;
      if (!locais.has(k)) locais.set(k, []);
      locais.get(k).push(r.destino);
    }
    const rg = regras(await paramsGet());
    const acc = new Map();
    for (const [fid, l] of fl) {
      const f = l.funcionario;
      let vh, base;
      if (truthy(l.diarista)) { vh = num(f.salario) / rg.jornada; base = "diária"; }
      else { vh = num(f.salario) / l.contagem.divisor_hora; base = `salário ÷ ${fmtG(l.contagem.divisor_hora)} h`; }
      const ad = l.tipo === "CLT" ? rg.adicionalClt : rg.adicional;
      for (const [d, [hn, h50, h100]] of Object.entries(l._por_dia || {})) {
        const hx = h50 + h100;
        const chn = truthy(l.diarista) ? vh : num(f.salario) / divisorHora(l.tipo, d, rg);
        const cx = chn * (1 + ad), cx100 = chn * (1 + rg.adicional100);
        const valor = hn * chn + h50 * cx + h100 * cx100;
        if (valor <= 0) continue;
        const ls = locais.get(`${fid}|${d}`) && locais.get(`${fid}|${d}`).length ? locais.get(`${fid}|${d}`) : ["(sem local)"];
        for (const dest of ls) {
          const k = `${dest}\u0000${fid}`;
          if (!acc.has(k)) {
            acc.set(k, { destino: dest, ano: a, mes: m, func_id: fid, nome: f.nome,
              dias: 0, horas: 0, horas_extras: 0, valor: 0, base, valor_hora: pyRound(vh, 2) });
          }
          const x = acc.get(k);
          const q = ls.length;
          x.dias += 1 / q;
          x.horas += (hn + hx) / q;
          x.horas_extras += hx / q;
          x.valor += valor / q;
        }
      }
    }
    for (const x of acc.values()) {
      x.dias = pyRound(x.dias, 2);
      x.horas = pyRound(x.horas, 1);
      x.horas_extras = pyRound(x.horas_extras, 1);
      x.valor = r2(x.valor);
      out.push(x);
    }
  }
  return out;
}

// Mão de obra própria por projeto, pela presença: { "tabela:id": { total, linhas: { código da DRE: custo } } }.
// CLT na 26, cooperado na 25, diarista terceirizado na 20; outros (estágio) na 26.
const LINHA_EQUIPE = { CLT: 26, COOPERADO: 25, TERCEIRIZADO: 20 };
async function maoObraProjetos() {
  const tipos = new Map((await all("SELECT id, tipo FROM funcionarios")).map((r) => [r.id, str(r.tipo || "CLT").toUpperCase()]));
  const out = {};
  for (const x of await rateio()) {
    if (!/^[a-z]+:\d+$/.test(str(x.destino))) continue;
    const cod = LINHA_EQUIPE[tipos.get(x.func_id)] || 26;
    const d = (out[x.destino] = out[x.destino] || { total: 0, linhas: {} });
    d.total = r2(d.total + x.valor);
    d.linhas[cod] = r2((d.linhas[cod] || 0) + x.valor);
  }
  return out;
}

// ------------------------------------------------------------------ contas da folha
const diaFixo = (ano, mes, dia) => isoDia(ano, mes, Math.min(Math.max(Math.trunc(dia || 1), 1), diasNoMes(ano, mes)));
function ultimoDiaUtil(ano, mes, fer) {
  const ds = diasDoMes(ano, mes);
  for (let k = ds.length - 1; k >= 0; k--) if (wd(ds[k]) < 5 && !fer.has(ds[k])) return ds[k];
  return isoDia(ano, mes, diasNoMes(ano, mes));
}
const parNum = (p, k, padrao) => num(ou(p[k], padrao));
const fmtMilhar = (v) => num(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
async function planejarContasFolha(ano, mes) {
  const p = await paramsGet();
  const fer = await feriadosSet();
  const [pa, pm] = prox(ano, mes);
  const vAdiant = diaFixo(ano, mes, parNum(p, "folha_dia_adiantamento", 15));
  const vBenef = ultimoDiaUtil(ano, mes, fer);
  const vSalario = diaFixo(pa, pm, parNum(p, "folha_dia_saldo", 5));
  const vCoop = diaFixo(pa, pm, parNum(p, "folha_dia_cooperados", 5));
  const vEnc = diaFixo(pa, pm, parNum(p, "folha_dia_encargos", 20));
  const ref0 = `${ano}-${mm(mes)}`, rot = `${mm(mes)}/${ano}`, rotProx = `${mm(pm)}/${pa}`;
  const contas = [];
  const guias = new Map(), retidos = new Map();
  const add = (ref, cod, desc, forn, emp, valor, venc, cat, pendente) => {
    if (r2(valor) > 0) {
      contas.push({ ref, codigo: cod, descricao: desc, fornecedor: forn, empresa: emp,
        valor: r2(valor), vencimento: venc, categoria: cat, pendente });
    }
  };
  const guia = (emp) => guias.get(emp) || guias.set(emp, [0, 0, 0]).get(emp);
  const retido = (emp, cod) => {
    const k = `${emp}|${cod}`;
    if (!retidos.has(k)) retidos.set(k, { emp, cod, vals: [0, 0, 0, 0] });
    return retidos.get(k).vals;
  };
  for (const l of (await folha(ano, mes, false)).linhas) {
    const f = l.funcionario, v = l.verbas, tipo = str(l.tipo);
    if (tipo === "TERCEIRIZADO") continue;
    const pend = toInt(l.contagem.nao_marcados);
    const emp = normEmpresa(f.empresa, "ILUMINAR");
    const nome = f.nome;
    const area = str(ou(f.area, "OBRA")).toUpperCase();
    const ref = `${ref0}:${f.id}`;
    if (truthy(l.rescisao)) {
      if (tipo === "CLT" && vAdiant <= str(l.rescisao.data_saida)) {
        add(`${ref}:adiantamento`, codSalario("CLT", area, 26), `Folha ${rot} · adiantamento · ${nome}`,
          nome, emp, num(v.adiantamento), vAdiant, "Salários", 0);
      }
      continue;
    }
    if (tipo === "CLT") {
      const cod = codSalario("CLT", area, 26);
      add(`${ref}:adiantamento`, cod, `Folha ${rot} · adiantamento · ${nome}`, nome, emp,
        "adiantamento_liquido" in v ? num(v.adiantamento_liquido) : num(v.adiantamento), vAdiant, "Salários", 0);
      add(`${ref}:saldo`, cod, `Folha ${rot} · saldo do salário (líquido) · ${nome}`, nome, emp,
        num(v.saldo_salario), vSalario, "Salários", pend);
      add(`${ref}:vt`, COD_BENEFICIOS, `Vale-transporte ${rotProx} · ${nome}`, nome, emp,
        num(v.vt_a_pagar), vBenef, "Vale Transporte", 0);
      const g = guia(emp);
      g[0] += num(v.fgts);
      g[1] += num(v.inss_patronal);
      const r = retido(emp, cod);
      r[0] += num(v.inss_empregado);
      r[1] += num(v.irrf);
      r[2] += num(v.consignado);
      r[3] += num(v.contribuicao);
    } else if (tipo === "COOPERADO") {
      const cod = codSalario("COOPERADO", area, 25);
      add(`${ref}:pagamento`, cod, `Folha ${rot} · cooperado · ${nome}`, nome, emp, num(v.remuneracao), vCoop, "Cooperados", pend);
      add(`${ref}:flash`, COD_BENEFICIOS, `Cartão Flash ${rotProx} · ${nome}`, nome, emp, num(v.flash_a_pagar), vBenef, "Benefícios", 0);
      guia(emp)[2] += num(v.taxa_cooperativa);
    } else {
      add(`${ref}:bolsa`, COD_ESTAGIO, `Folha ${rot} · bolsa estágio · ${nome}`, nome, emp, num(v.remuneracao), vSalario, "Estágio", pend);
      add(`${ref}:vt`, COD_BENEFICIOS, `Vale-transporte ${rotProx} · ${nome}`, nome, emp, num(v.vt_a_pagar), vBenef, "Vale Transporte", 0);
    }
    if (truthy(v.outros_beneficios)) {
      add(`${ref}:outros`, COD_BENEFICIOS, `Folha ${rot} · outros benefícios · ${nome}`, nome, emp,
        num(v.outros_beneficios), vSalario, "Benefícios", 0);
    }
  }
  const fimMes = isoDia(ano, mes, diasNoMes(ano, mes));
  const funcs = new Map((await all("SELECT * FROM funcionarios")).map((f) => [f.id, f]));
  for (const rc of (await feriasMes(ano, mes)).pagar) {
    const f = funcs.get(rc.func_id);
    if (!f || desligado(f, fimMes)) continue;
    const v = rc.valores, emp = str(rc.empresa), cod = toInt(rc.codigo);
    const desc = `Férias ${mm(Number(rc.inicio.slice(8, 10)))}/${mm(Number(rc.inicio.slice(5, 7)))} a ${br(rc.fim)} · ${rc.nome}`;
    add(`${ref0}:${f.id}:ferias:${rc.id}`, cod, desc, rc.nome, emp, num(v.liquido), rc.pagamento, "Salários", 0);
    const g = guia(emp);
    g[0] += num(v.fgts);
    g[1] += num(v.inss_patronal);
    const r = retido(emp, cod);
    r[0] += num(v.inss);
    r[1] += num(v.irrf);
  }
  for (const [emp, g] of guias) {
    add(`${ref0}:${emp}:fgts`, COD_FGTS, `Folha ${rot} · FGTS · ${emp}`, "FGTS (guia)", emp, g[0], vEnc, "FGTS", 0);
    add(`${ref0}:${emp}:inss`, COD_INSS, `Folha ${rot} · INSS patronal · ${emp}`, "INSS (guia)", emp, g[1], vEnc, "INSS", 0);
    add(`${ref0}:${emp}:taxa`, COD_TAXA_COOP, `Folha ${rot} · taxa da cooperativa · ${emp}`, "Cooperativa", emp, g[2], vCoop, "Cooperados", 0);
  }
  const chaves = ["inss", "irrf", "consignado", "contribuicao"];
  const rotRet = [["INSS descontado dos funcionários", "INSS (guia)", "INSS"],
    ["IRRF retido (DARF)", "Receita Federal (DARF)", "Impostos"],
    ["Consignado – crédito do trabalhador (guia FGTS Digital)", "FGTS Digital (guia)", "Salários"],
    ["Contribuição assistencial (sindicato)", "Sindicato", "Salários"]];
  for (const { emp, cod, vals } of retidos.values()) {
    for (let k = 0; k < 4; k++) {
      if (vals[k] >= 1) {
        add(`${ref0}:${emp}:${cod}:${chaves[k]}`, cod, `Folha ${rot} · ${rotRet[k][0]} · ${emp}`,
          rotRet[k][1], emp, vals[k], vEnc, rotRet[k][2], 0);
      }
    }
  }
  const manuais = new Map();
  for (const r of await all("SELECT ano, mes, codigo, empresa, descricao, valor FROM custos WHERE folha_ref IS NULL AND codigo IS NOT NULL")) {
    const k = `${r.ano}|${r.mes}|${r.codigo}|${normEmpresa(r.empresa, "ILUMINAR")}`;
    if (!manuais.has(k)) manuais.set(k, []);
    manuais.get(k).push(`${str(r.descricao)} (R$ ${fmtMilhar(r.valor)})`);
  }
  for (const c of contas) {
    c.ano = Number(c.vencimento.slice(0, 4));
    c.mes = Number(c.vencimento.slice(5, 7));
    c.manuais = manuais.get(`${c.ano}|${c.mes}|${c.codigo}|${c.empresa}`) || [];
  }
  return contas;
}
async function gerarContasFolha(anoObj, mesObj, refs, simular) {
  const ano = toInt(anoObj), mes = toInt(mesObj);
  const contas = await planejarContasFolha(ano, mes);
  const ref0 = `${ano}-${mm(mes)}`;
  const existentes = new Map();
  for (const r of await all("SELECT * FROM custos WHERE folha_ref LIKE $1", [`${ref0}:%`])) existentes.set(r.folha_ref, r);
  const pagas = new Set([...existentes].filter(([, r]) =>
    truthy(r.data_pagamento) || s(r.status).toUpperCase() === "OK").map(([k]) => k));
  const ligadas = new Set((await all("SELECT ref FROM conc_link WHERE origem='custo'")).map((r) => str(r.ref)));
  const travadas = new Set([...existentes]
    .filter(([k, r]) => pagas.has(k) || ligadas.has(str(r.id))).map(([k]) => k));
  for (const c of contas) {
    c.situacao = pagas.has(c.ref) ? "paga" : travadas.has(c.ref) ? "conciliada" : existentes.has(c.ref) ? "gerada" : "nova";
    c.sugerir = !travadas.has(c.ref) && (existentes.has(c.ref) || (!truthy(c.manuais) && !truthy(c.pendente)));
  }
  if (simular) return { contas, total: r2(contas.reduce((t, c) => t + num(c.valor), 0)) };
  let escolha;
  if (refs !== null && refs !== undefined) escolha = new Set(typeof refs === "string" ? [...refs] : asList(refs));
  else escolha = new Set(contas.filter((c) => truthy(c.sugerir)).map((c) => c.ref));
  const bloq = contas
    .filter((c) => escolha.has(c.ref) && truthy(c.pendente) && !existentes.has(c.ref) && !travadas.has(c.ref))
    .map((c) => `${c.fornecedor} (${c.pendente} dia(s))`);
  if (bloq.length) {
    throw new ApiError(`Presença incompleta: marque no Controle de presença os dias úteis que faltam antes de gerar ${bloq.join("; ")}.`);
  }
  let criadas = 0;
  await transacao(async (ctx) => {
    for (const [ref, r] of existentes) {
      if (!travadas.has(ref)) await ctx.query("DELETE FROM custos WHERE id=$1", [r.id]);
    }
    for (const c of contas) {
      if (travadas.has(c.ref) || !escolha.has(c.ref)) continue;
      await ctx.query(
        "INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento, fornecedor, categoria, " +
        "so_pagamento, centro_custos, observacao, folha_ref) VALUES ($1,$2,$3,$4,$5,$6,'AGENDADO',$7,$8,$9,0,$10,$11,$12)",
        [c.ano, c.mes, c.codigo, c.descricao, c.empresa, c.valor, c.vencimento, c.fornecedor, c.categoria,
          "Folha de pagamento", "Gerado pela folha (RH e Pessoas). Recalcular recria as contas ainda não pagas.", c.ref]);
      criadas++;
    }
  });
  return {
    criadas,
    mantidas_pagas: contas.filter((c) => travadas.has(c.ref)).length,
    puladas: contas.filter((c) => !travadas.has(c.ref) && !escolha.has(c.ref)).length,
    total: r2(contas.filter((c) => escolha.has(c.ref) && !travadas.has(c.ref)).reduce((t, c) => t + num(c.valor), 0)),
  };
}

// ------------------------------------------------------------------ holerite
const brlRef = (v) => num(v).toFixed(2).replace(".", ",");
const hm = (h) => `${Math.trunc(h)}:${String(pyRound((h - Math.trunc(h)) * 60)).padStart(2, "0")}`;
async function holerite(fid, ano, mes, calculo) {
  const f = await one("SELECT * FROM funcionarios WHERE id=$1", [fid]);
  if (!f) throw new ApiError("Funcionário não encontrado.");
  const emp = normEmpresa(f.empresa, "ILUMINAR");
  const regs = (await registrosContabil(ano, mes)).get(f.id);
  const reg = regs && regs[calculo] ? asMap(regs[calculo]) : null;
  const rot = calculo === "mensal" ? "Folha Mensal" : calculo === "adiantamento" ? "Adiantamento" : tituloTxt(calculo);
  const base = { empresa: await empresaRecibo(emp), competencia: `${toInt(ano)}-${mm(toInt(mes))}`,
    calculo, calculo_rotulo: rot };
  if (reg) {
    const rub = [...asList(reg.rubricas).filter((x) => asMap(x).tipo === "P"),
      ...asList(reg.rubricas).filter((x) => asMap(x).tipo !== "P")];
    return { ...base, fonte: "contabilidade",
      funcionario: { codigo: reg.codigo ?? null, nome: reg.nome ?? null, cbo: reg.cbo ?? null,
        cargo: reg.cargo ?? null, admissao: reg.admissao ?? null, vinculo: reg.vinculo ?? null },
      rubricas: rub, proventos: reg.proventos ?? null, descontos: reg.descontos ?? null, liquido: reg.liquido ?? null,
      bases: { salario_base: reg.salario ?? null, sal_contr_inss: reg.base_inss ?? null, base_fgts: reg.base_fgts ?? null,
        fgts_mes: reg.valor_fgts ?? null, base_irrf: reg.base_irrf ?? null } };
  }
  const linha = (await folha(ano, mes, false)).linhas.find((l) => l.funcionario.id === f.id);
  if (!linha) throw new ApiError("Esta pessoa não está na folha deste mês.");
  const v = linha.verbas, c = linha.contagem;
  const rub = [];
  const add = (cod, desc, ref, valor, tipo) => {
    if (pyRound(valor, 2) > 0) rub.push({ codigo: cod, descricao: desc, referencia: ref, valor: pyRound(valor, 2), tipo });
  };
  const tipo = str(linha.tipo);
  if (tipo !== "CLT") {
    add("", tipo === "COOPERADO" ? "VALOR DO MÊS" : "BOLSA ESTÁGIO", `${c.presentes} d`, num(v.remuneracao), "P");
    add("", "BENEFÍCIO (FLASH / VT)", "", "flash" in v ? num(v.flash) : num(v.vt), "P");
  } else if (calculo === "adiantamento") {
    add("980", "ADIANTAMENTO SALARIAL", brlRef(adiantPct(f)), num(v.adiantamento), "P");
  } else {
    add("8781", "DIAS NORMAIS", brlRef(Math.min(toInt(c.dias_vinculo), 30)), num(v.salario_base), "P");
    add("205", "VALE ALIMENTAÇÃO", brlRef(num(v.vale_alimentacao)), num(v.vale_alimentacao), "P");
    add("202", "HORAS EXTRAS 60%", hm(num(c.horas_extras)), num(v.horas_extras), "P");
    add("8125", "REFLEXO HORAS EXTRAS DSR", "0:00", num(v.reflexo_dsr), "P");
    add("", "FALTAS", brlRef(num(c.faltas)), -num(v.desconto_faltas), "D");
    add("", "ATRASOS / SAÍDAS ANTECIPADAS", hm(num(c.horas_atraso)), -num(v.desconto_atraso), "D");
    const bruto = num(v.salario_bruto);
    add("998", "I.N.S.S.", brlRef(bruto ? (num(v.inss_empregado) / bruto) * 100 : 0), num(v.inss_empregado), "D");
    add("206", "CONTRIBUIÇÃO CONFEDERATIVA/ASSISTENCIAL", "1,00", num(v.contribuicao), "D");
    add("981", "DESC.ADIANT.SALARIAL", brlRef(num(v.adiantamento)), num(v.adiantamento), "D");
    add("48", "VALE TRANSPORTE", brlRef(num(v.vt_desconto)), num(v.vt_desconto), "D");
  }
  const pv = pyRound(rub.filter((x) => x.tipo === "P").reduce((t, x) => t + x.valor, 0), 2);
  const ds = pyRound(rub.filter((x) => x.tipo === "D").reduce((t, x) => t + x.valor, 0), 2);
  const bruto = "salario_bruto" in v ? num(v.salario_bruto) : num(v.remuneracao);
  const clt = tipo === "CLT";
  return { ...base, fonte: "previa",
    funcionario: { codigo: str(f.id), nome: str(f.nome).toUpperCase(), cbo: "",
      cargo: s(f.funcao).toUpperCase(), admissao: f.admissao ?? null, vinculo: tipo },
    rubricas: rub, proventos: pv, descontos: ds, liquido: pyRound(pv - ds, 2),
    bases: { salario_base: num(f.salario), sal_contr_inss: clt ? bruto : 0, base_fgts: clt ? bruto : 0,
      fgts_mes: num(v.fgts), base_irrf: clt ? pyRound(bruto - num(v.inss_empregado), 2) : 0 } };
}

// ------------------------------------------------------------------ rescisões
const COD_RESCISAO = 65;
const MOTIVOS = {
  SEM_JUSTA_CAUSA: "Demissão sem justa causa", PEDIDO: "Pedido de demissão",
  JUSTA_CAUSA: "Demissão por justa causa", ACORDO: "Acordo entre as partes (art. 484-A)",
  FIM_EXPERIENCIA: "Fim do contrato de experiência", SAIDA: "Saída (acerto de cooperado / estagiário)",
};
const AVISOS = { SEM_JUSTA_CAUSA: ["indenizado", "trabalhado"], ACORDO: ["indenizado", "trabalhado"],
  PEDIDO: ["trabalhado", "nao_cumprido", "dispensado"] };
const VERBAS_CLT = {
  saldo_salario: ["Saldo de salário", "provento"], aviso_indenizado: ["Aviso prévio indenizado", "provento"],
  ferias_vencidas: ["Férias vencidas", "provento"], ferias_proporcionais: ["Férias proporcionais", "provento"],
  terco_ferias: ["1/3 de férias", "provento"], decimo_terceiro: ["13º salário proporcional", "provento"],
  outros_proventos: ["Outros proventos (ex.: indenização art. 479, horas extras)", "provento"],
  adiantamento: ["Adiantamento do mês já pago", "desconto"], primeira_parcela_13: ["1ª parcela do 13º já paga", "desconto"],
  aviso_nao_cumprido: ["Aviso prévio não cumprido", "desconto"],
  descontos_funcionario: ["INSS, IRRF e outros descontos do funcionário", "desconto"],
  fgts_rescisao: ["FGTS do mês da rescisão", "encargo"],
  saldo_fgts: ["Saldo do FGTS antes da rescisão (base da multa)", "base"],
  multa_fgts: ["Multa do FGTS", "encargo"], inss_patronal: ["INSS patronal sobre a rescisão", "encargo"],
};
const VERBAS_ACERTO = {
  remuneracao_mes: ["Dias trabalhados no mês", "provento"], valor_adicional: ["Valor a mais", "provento"],
  deducao: ["Dedução", "desconto"], taxa_cooperativa: ["Taxa da cooperativa", "encargo"],
};
function anosCompletos(ini, fim) {
  if (!ini || fim < ini) return 0;
  const antes = fim.slice(5) < ini.slice(5);
  return Number(fim.slice(0, 4)) - Number(ini.slice(0, 4)) - (antes ? 1 : 0);
}
function mesesCompletos(ini, fim) {
  if (!ini || fim < ini) return 0;
  const n = (Number(fim.slice(0, 4)) - Number(ini.slice(0, 4))) * 12 + Number(fim.slice(5, 7)) - Number(ini.slice(5, 7));
  return addMeses(ini, n) > somarDias(fim, 1) ? n - 1 : n;
}
function avos13(ini, fim) {
  let n = 0;
  let d = `${ini.slice(0, 7)}-01`;
  while (d <= fim) {
    const ult = isoDia(Number(d.slice(0, 4)), Number(d.slice(5, 7)), diasNoMes(Number(d.slice(0, 4)), Number(d.slice(5, 7))));
    const a = ini > d ? ini : d, b = fim < ult ? fim : ult;
    if (b >= a && diffDias(a, b) + 1 >= 15) n++;
    d = somarDias(ult, 1);
  }
  return n;
}
function avosFerias(adm, fim) {
  if (!adm || fim < adm) return [0, null];
  const inicio = addMeses(adm, 12 * anosCompletos(adm, fim));
  let n = 0;
  for (let k = 0; ; k++) {
    const a = addMeses(inicio, k);
    if (a > fim) break;
    const b = somarDias(addMeses(inicio, k + 1), -1);
    if (b <= fim || diffDias(a, fim) + 1 >= 15) n++;
  }
  return [Math.min(n, 12), inicio];
}
async function funcionarioRescisao(fid0) {
  let fid;
  try {
    if (fid0 === null || fid0 === undefined) throw new Error("None");
    fid = toInt(fid0);
  } catch { throw new ApiError("Funcionário não encontrado.", 404); }
  const f = await one("SELECT * FROM funcionarios WHERE id=$1", [fid]);
  if (!f) throw new ApiError("Funcionário não encontrado.", 404);
  return f;
}
function ajustesRescisao(v) {
  const out = {};
  for (const [k, x] of Object.entries(asMap(jl(v, {})))) {
    if (x === null || x === undefined || x === "") continue;
    out[k] = num(x);
  }
  return out;
}
async function normalizarRescisao(d0, f0) {
  const d = asMap(d0);
  const f = f0 || (await funcionarioRescisao(d.func_id));
  const tipo = str(ou(f.tipo, "CLT")).toUpperCase();
  if (tipo === "TERCEIRIZADO") throw new ApiError("Terceirizado não tem rescisão aqui: o custo vem do cadastro do projeto.");
  const saida = parseDate(d.data_saida);
  if (!saida) throw new ApiError("Informe a data de saída (último dia trabalhado).");
  const adm = parseDate(f.admissao);
  if (adm && saida < adm) throw new ApiError("A data de saída é anterior à admissão.");
  let motivo = str(ou(d.motivo, tipo === "CLT" ? "SEM_JUSTA_CAUSA" : "SAIDA")).toUpperCase();
  if (!(motivo in MOTIVOS)) throw new ApiError("Motivo de saída inválido.");
  if (tipo === "CLT" && motivo === "SAIDA") {
    throw new ApiError("Para CLT escolha o motivo da rescisão (sem justa causa, pedido, justa causa, acordo ou fim de experiência).");
  }
  if (tipo !== "CLT") motivo = "SAIDA";
  let aviso = truthy(d.aviso) ? d.aviso : null;
  if (AVISOS[motivo]) {
    const av = str(truthy(aviso) ? aviso : AVISOS[motivo][0]);
    if (!AVISOS[motivo].includes(av)) throw new ApiError("Aviso prévio inválido para este motivo.");
    aviso = av;
  } else aviso = null;
  const venc = num(d.ferias_vencidas);
  if (venc < 0 || venc > 3) throw new ApiError("Férias vencidas: informe de 0 a 3 períodos.");
  const validas = tipo === "CLT" ? VERBAS_CLT : VERBAS_ACERTO;
  const aj = ajustesRescisao(d.ajustes);
  const fora = Object.keys(aj).filter((k) => !(k in validas));
  if (fora.length) throw new ApiError(`Valor ajustado desconhecido: ${fora.join(", ")}.`);
  if (Object.values(aj).some((x) => num(x) < 0)) throw new ApiError("Os valores ajustados não podem ser negativos.");
  const sf = d.salario_na_folha;
  const naFolha = sf === 1 || sf === "1" || sf === true || sf === "true";
  const obs = s(d.obs).trim();
  return [f, { func_id: f.id, data_saida: saida, motivo, aviso, salario_na_folha: naFolha ? 1 : 0,
    ferias_vencidas: venc, ajustes: aj, obs: obs || null }];
}
const linhaRescisao = (chave, tab, estimado, aj) => ({
  chave, nome: tab[0], tipo: tab[1], estimado: r2(estimado),
  valor: r2(chave in aj ? num(aj[chave]) : estimado), ajustado: chave in aj,
});
async function calcularRescisao(d, f0) {
  const [f, r] = await normalizarRescisao(d, f0);
  const p = await paramsGet();
  const saida = r.data_saida;
  const adm = parseDate(f.admissao);
  const aj = r.ajustes;
  const tipo = str(ou(f.tipo, "CLT")).toUpperCase();
  const emp = normEmpresa(f.empresa, "ILUMINAR");
  const rg = regras(p);
  const fer = await feriadosSet();
  const anoS = Number(saida.slice(0, 4)), mesS = Number(saida.slice(5, 7));
  const f2 = { ...f, desligamento: saida };
  const cont = await contagem(f2, anoS, mesS, fer, rg);
  const calc = calcularFuncionario(f2, cont, p, {}, anoS, mesS, null);
  const v = calc.verbas;
  const avisos = [];
  const linhas = [];
  const val = (k) => linhas.find((x) => x.chave === k).valor;
  const naFolha = truthy(r.salario_na_folha);
  if (!adm) avisos.push("Sem data de admissão no cadastro: aviso, férias, 13º e FGTS ficam sem estimativa.");
  let info;
  if (tipo === "CLT") {
    const sal = num(f.salario);
    if (!sal) avisos.push("Sem salário no cadastro: preencha em Funcionários e benefícios.");
    const motivo = r.motivo, aviso = r.aviso;
    const anos = anosCompletos(adm, saida);
    const diasAviso = ["SEM_JUSTA_CAUSA", "ACORDO", "PEDIDO"].includes(motivo) ? Math.min(30 + 3 * anos, 90) : 0;
    const indenizado = (motivo === "SEM_JUSTA_CAUSA" || motivo === "ACORDO") && aviso === "indenizado";
    const projecao = indenizado ? somarDias(saida, diasAviso) : saida;
    let saldo, adiant;
    if (naFolha) { saldo = 0; adiant = 0; }
    else {
      saldo = num(v.salario_bruto);
      const diaAdiant = diaFixo(anoS, mesS, parNum(p, "folha_dia_adiantamento", 15));
      const g = await one("SELECT valor, status, data_pagamento FROM custos WHERE folha_ref=$1",
        [`${anoS}-${mm(mesS)}:${f.id}:adiantamento`]);
      const pago = g && (truthy(g.data_pagamento) || s(g.status).toUpperCase() === "OK");
      adiant = pago || diaAdiant <= saida ? (g ? num(g.valor) : num(v.adiantamento)) : 0;
    }
    let avisoVal = indenizado ? (sal / 30) * diasAviso : 0;
    if (motivo === "ACORDO") avisoVal /= 2;
    const vencN = num(r.ferias_vencidas);
    const semProp = motivo === "JUSTA_CAUSA";
    const [avosF, iniAq] = semProp ? [0, null] : avosFerias(adm, projecao);
    const jan1 = isoDia(anoS, 1, 1);
    const av13 = semProp ? 0 : avos13(adm && adm > jan1 ? adm : jan1, projecao);
    linhas.push(linhaRescisao("saldo_salario", VERBAS_CLT.saldo_salario, saldo, aj));
    linhas.push(linhaRescisao("aviso_indenizado", VERBAS_CLT.aviso_indenizado, avisoVal, aj));
    linhas.push(linhaRescisao("ferias_vencidas", VERBAS_CLT.ferias_vencidas, sal * vencN, aj));
    linhas.push(linhaRescisao("ferias_proporcionais", VERBAS_CLT.ferias_proporcionais, (sal / 12) * avosF, aj));
    linhas.push(linhaRescisao("terco_ferias", VERBAS_CLT.terco_ferias, (val("ferias_vencidas") + val("ferias_proporcionais")) / 3, aj));
    linhas.push(linhaRescisao("decimo_terceiro", VERBAS_CLT.decimo_terceiro, (sal / 12) * av13, aj));
    linhas.push(linhaRescisao("outros_proventos", VERBAS_CLT.outros_proventos, 0, aj));
    linhas.push(linhaRescisao("adiantamento", VERBAS_CLT.adiantamento, adiant, aj));
    linhas.push(linhaRescisao("primeira_parcela_13", VERBAS_CLT.primeira_parcela_13, 0, aj));
    linhas.push(linhaRescisao("aviso_nao_cumprido", VERBAS_CLT.aviso_nao_cumprido,
      motivo === "PEDIDO" && aviso === "nao_cumprido" ? sal : 0, aj));
    linhas.push(linhaRescisao("descontos_funcionario", VERBAS_CLT.descontos_funcionario, 0, aj));
    const fgtsPct = num(ou(p.folha_fgts_pct, 8)) / 100;
    const inssPct = num(p[`folha_inss_${emp.toLowerCase()}_pct`]) / 100;
    linhas.push(linhaRescisao("fgts_rescisao", VERBAS_CLT.fgts_rescisao,
      (val("saldo_salario") + val("aviso_indenizado") + val("decimo_terceiro")) * fgtsPct, aj));
    const meses = mesesCompletos(adm, saida);
    linhas.push(linhaRescisao("saldo_fgts", VERBAS_CLT.saldo_fgts, ((sal * fgtsPct * meses) * 13) / 12, aj));
    const multaPct = motivo === "SEM_JUSTA_CAUSA" ? 0.4 : motivo === "ACORDO" ? 0.2 : 0;
    linhas.push(linhaRescisao("multa_fgts", VERBAS_CLT.multa_fgts, (val("saldo_fgts") + val("fgts_rescisao")) * multaPct, aj));
    linhas.push(linhaRescisao("inss_patronal", VERBAS_CLT.inss_patronal, (val("saldo_salario") + val("decimo_terceiro")) * inssPct, aj));
    if (multaPct && !("saldo_fgts" in aj)) {
      avisos.push("O saldo do FGTS é uma estimativa (8% do salário × meses de vínculo, com 13º). Confira no extrato do FGTS e ajuste para a multa sair certa.");
    }
    if (!vencN && anos >= 1) avisos.push("Mais de um ano de casa: confira se há férias vencidas não gozadas e informe os períodos.");
    info = { anos_completos: anos, dias_aviso: diasAviso, data_projetada: projecao, avos_ferias: avosF,
      inicio_periodo_aquisitivo: iniAq, avos_13: av13, meses_vinculo: meses,
      multa_pct: pyRound(multaPct * 100), fgts_pct: pyRound(fgtsPct * 100, 2),
      inss_pct: pyRound(inssPct * 100, 2), salario: sal };
  } else {
    const rem = naFolha ? 0 : num(v.remuneracao);
    linhas.push(linhaRescisao("remuneracao_mes", VERBAS_ACERTO.remuneracao_mes, rem, aj));
    linhas.push(linhaRescisao("valor_adicional", VERBAS_ACERTO.valor_adicional, 0, aj));
    linhas.push(linhaRescisao("deducao", VERBAS_ACERTO.deducao, 0, aj));
    const base = Math.max(val("remuneracao_mes") + val("valor_adicional") - val("deducao"), 0);
    const pct = tipo === "COOPERADO" ? num(f.taxa_coop_pct) / 100 : 0;
    linhas.push(linhaRescisao("taxa_cooperativa", VERBAS_ACERTO.taxa_cooperativa, base * pct, aj));
    if (tipo !== "COOPERADO") {
      const i = linhas.findIndex((x) => x.chave === "taxa_cooperativa");
      if (i >= 0) linhas.splice(i, 1);
    }
    info = { taxa_pct: pyRound(pct * 100, 2) };
  }
  if (naFolha) avisos.push("O salário do mês da saída sai na folha normal; a rescisão não repete esse valor.");
  let sp = 0, sd = 0, se = 0, devolve = 0;
  for (const x of linhas) {
    if (x.tipo === "provento") sp += x.valor;
    if (x.tipo === "desconto") sd += x.valor;
    if (x.tipo === "encargo") se += x.valor;
    if (x.chave === "aviso_nao_cumprido" || x.chave === "deducao") devolve += x.valor;
  }
  const prov = r2(sp), desc = r2(sd), enc = r2(se);
  const liquido = r2(Math.max(prov - desc, 0));
  if (prov - desc < 0) avisos.push("Os descontos passam dos proventos: o líquido fica zero (a diferença o funcionário deve à empresa).");
  const contas = planejarContasRescisao(f, r, linhas, liquido, p);
  const func = {};
  for (const k of ["id", "nome", "tipo", "area", "empresa", "admissao", "salario", "funcao"]) func[k] = f[k] ?? null;
  const out = { funcionario: func };
  for (const k of ["func_id", "data_saida", "motivo", "aviso", "salario_na_folha", "ferias_vencidas", "obs"]) out[k] = r[k];
  Object.assign(out, { ajustes: aj, motivo_nome: MOTIVOS[r.motivo], verbas: linhas, info,
    proventos: prov, descontos: desc, liquido, encargos: enc,
    custo_total: r2(prov + enc - devolve),
    a_pagar: r2(contas.reduce((t, c) => t + num(c.valor), 0)), contas, avisos });
  return out;
}
function planejarContasRescisao(f, r, linhas, liquido, p) {
  const saida = r.data_saida;
  const nome = f.nome;
  const emp = normEmpresa(f.empresa, "ILUMINAR");
  const tipo = str(ou(f.tipo, "CLT")).toUpperCase();
  const area = str(ou(f.area, "OBRA")).toUpperCase();
  const val = Object.fromEntries(linhas.map((x) => [x.chave, x.valor]));
  const [pa, pm] = prox(Number(saida.slice(0, 4)), Number(saida.slice(5, 7)));
  const out = [];
  const add = (conta, cod, desc, forn, valor, venc, cat) => {
    if (r2(valor) > 0) {
      out.push({ conta, codigo: cod, descricao: desc, fornecedor: forn, empresa: emp, valor: r2(valor),
        vencimento: venc, ano: Number(venc.slice(0, 4)), mes: Number(venc.slice(5, 7)), categoria: cat });
    }
  };
  if (tipo === "CLT") {
    const prazo = somarDias(saida, 10);
    add("liquido", COD_RESCISAO, `Rescisão · ${nome} · saída ${br(saida)}`, nome, liquido, prazo, "Rescisão");
    add("fgts", COD_RESCISAO, `Rescisão · FGTS e multa · ${nome}`, "FGTS (guia rescisória)",
      (val.fgts_rescisao || 0) + (val.multa_fgts || 0), prazo, "FGTS");
    add("inss", COD_RESCISAO, `Rescisão · INSS patronal · ${nome}`, "INSS (guia)", val.inss_patronal || 0,
      diaFixo(pa, pm, parNum(p, "folha_dia_encargos", 20)), "INSS");
  } else if (tipo === "COOPERADO") {
    const venc = diaFixo(pa, pm, parNum(p, "folha_dia_cooperados", 5));
    add("acerto", codSalario("COOPERADO", area, 25), `Acerto de saída · cooperado · ${nome}`, nome, liquido, venc, "Cooperados");
    add("taxa", COD_TAXA_COOP, `Acerto de saída · taxa da cooperativa · ${nome}`, "Cooperativa",
      val.taxa_cooperativa || 0, venc, "Cooperados");
  } else {
    const venc = diaFixo(pa, pm, parNum(p, "folha_dia_saldo", 5));
    add("acerto", COD_ESTAGIO, `Acerto de saída · estágio · ${nome}`, nome, liquido, venc, "Estágio");
  }
  return out;
}
async function lerRescisao(rid0) {
  let rid;
  try {
    if (rid0 === null || rid0 === undefined) throw new Error("None");
    rid = toInt(rid0);
  } catch { throw new ApiError("Rescisão não encontrada.", 404); }
  const r = await one("SELECT * FROM rescisoes WHERE id=$1", [rid]);
  if (!r) throw new ApiError("Rescisão não encontrada.", 404);
  return r;
}
async function contasExistentesRescisao(rid, ctx) {
  const q = ctx ? ctx.all : all;
  const rows = await q(
    "SELECT id, folha_ref, valor, vencimento, status, data_pagamento FROM custos WHERE folha_ref LIKE $1", [`resc:${rid}:%`]);
  const ligadas = new Set((await q("SELECT ref FROM conc_link WHERE origem='custo'")).map((x) => str(x.ref)));
  for (const x of rows) {
    x.travada = truthy(x.data_pagamento) || s(x.status).toUpperCase() === "OK" || ligadas.has(str(x.id));
  }
  return rows;
}
async function detalheRescisao(rid) {
  const r = await lerRescisao(rid);
  const out = await calcularRescisao(r, null);
  out.id = r.id;
  out.status = r.status;
  out.criado_em = r.criado_em ?? null;
  out.confirmado_em = r.confirmado_em ?? null;
  out.contas_geradas = await contasExistentesRescisao(r.id);
  return out;
}
async function listaRescisoes() {
  const out = [];
  for (const r of await all("SELECT * FROM rescisoes ORDER BY data_saida DESC, id DESC")) {
    let tot, nome, tipo;
    try {
      const c = await calcularRescisao(r, null);
      tot = { liquido: c.liquido, custo_total: c.custo_total, motivo_nome: c.motivo_nome };
      nome = c.funcionario.nome;
      tipo = c.funcionario.tipo;
    } catch (e) {
      tot = { liquido: null, custo_total: null, motivo_nome: MOTIVOS[r.motivo] || r.motivo, erro: e.message };
      nome = null;
      tipo = null;
    }
    out.push({ id: r.id, func_id: r.func_id, nome, tipo, data_saida: r.data_saida,
      motivo: r.motivo, status: r.status, ...tot });
  }
  return out;
}
async function gerarContasRescisao(ctx, rid, plano) {
  const exist = new Map((await contasExistentesRescisao(rid, ctx)).map((x) => [x.folha_ref, x]));
  const travadas = new Set([...exist].filter(([, x]) => truthy(x.travada)).map(([k]) => k));
  for (const [ref, x] of exist) {
    if (!travadas.has(ref)) await ctx.query("DELETE FROM custos WHERE id=$1", [x.id]);
  }
  let criadas = 0;
  for (const c of plano) {
    const ref = `resc:${rid}:${c.conta}`;
    if (travadas.has(ref)) continue;
    await ctx.query(
      "INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento, fornecedor, categoria, " +
      "so_pagamento, centro_custos, observacao, folha_ref) VALUES ($1,$2,$3,$4,$5,$6,'AGENDADO',$7,$8,$9,0,$10,$11,$12)",
      [c.ano, c.mes, c.codigo, c.descricao, c.empresa, c.valor, c.vencimento, c.fornecedor, c.categoria,
        "Folha de pagamento", "Gerado pela rescisão (RH e Pessoas). Salvar de novo recria as contas ainda não pagas.", ref]);
    criadas++;
  }
  return { criadas, mantidas_pagas: travadas.size };
}
async function avisoFolhaRescisao(r) {
  const saida = r.data_saida;
  const anoS = Number(saida.slice(0, 4)), mesS = Number(saida.slice(5, 7));
  const p = await paramsGet();
  const diaAdiant = diaFixo(anoS, mesS, parNum(p, "folha_dia_adiantamento", 15));
  const fica = diaAdiant <= saida ? "%:adiantamento" : "%:nenhuma";
  const row = await one(
    "SELECT COUNT(*) AS n FROM custos WHERE folha_ref LIKE $1 AND folha_ref NOT LIKE $2 " +
    "AND data_pagamento IS NULL AND UPPER(COALESCE(status,''))<>'OK'",
    [`${anoS}-${mm(mesS)}:${r.func_id}:%`, fica]);
  if (row && Number(row.n) && !truthy(r.salario_na_folha)) {
    return `A folha de ${mm(mesS)}/${anoS} já tem contas desta pessoa. Em Folha do mês, gere as contas de novo para tirar o que agora sai na rescisão.`;
  }
  return null;
}
const agoraTxt = () => agoraIso().replace("T", " ");
async function salvarRescisao(d0, rid0) {
  return transacao(async (ctx) => {
    let d = asMap(d0);
    let rid = rid0;
    const atual = rid ? await lerRescisao(rid) : null;
    if (atual) {
      const nd = { ...atual };
      for (const k of ["data_saida", "motivo", "aviso", "salario_na_folha", "ferias_vencidas", "ajustes", "obs"]) {
        if (k in d) nd[k] = d[k];
      }
      nd.func_id = atual.func_id;
      d = nd;
    }
    const [f, r] = await normalizarRescisao(d, null);
    if (!atual && await ctx.one("SELECT 1 AS ok FROM rescisoes WHERE func_id=$1 AND status='rascunho'", [r.func_id])) {
      throw new ApiError("Já existe uma rescisão em rascunho para este funcionário: abra a que está na lista.");
    }
    if (await ctx.one("SELECT id FROM rescisoes WHERE func_id=$1 AND data_saida=$2 AND id<>$3",
      [r.func_id, r.data_saida, rid || 0])) {
      throw new ApiError("Já existe uma rescisão deste funcionário com essa data de saída.");
    }
    const vals = [r.data_saida, r.motivo, r.aviso, r.salario_na_folha, r.ferias_vencidas,
      JSON.stringify(r.ajustes), r.obs];
    if (atual) {
      await ctx.query(
        "UPDATE rescisoes SET data_saida=$1, motivo=$2, aviso=$3, salario_na_folha=$4, ferias_vencidas=$5, ajustes=$6, obs=$7 WHERE id=$8",
        [...vals, atual.id]);
      rid = atual.id;
    } else {
      const ins = await ctx.one(
        "INSERT INTO rescisoes (data_saida, motivo, aviso, salario_na_folha, ferias_vencidas, ajustes, obs, func_id, status, criado_em) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'rascunho',$9) RETURNING id", [...vals, r.func_id, agoraTxt()]);
      rid = ins.id;
    }
    const res = { id: rid };
    if (atual && atual.status === "confirmada") {
      const c = await calcularRescisao(r, f);
      await ctx.query("UPDATE funcionarios SET desligamento=$1, ativo=0 WHERE id=$2", [r.data_saida, r.func_id]);
      Object.assign(res, await gerarContasRescisao(ctx, rid, c.contas));
      res.aviso_folha = await avisoFolhaRescisao(r);
    }
    return res;
  });
}
async function confirmarRescisao(rid) {
  return transacao(async (ctx) => {
    const r = await lerRescisao(rid);
    if (r.status === "confirmada") throw new ApiError("Esta rescisão já está confirmada.");
    const c = await calcularRescisao(r, null);
    await ctx.query("UPDATE rescisoes SET status='confirmada', confirmado_em=$1 WHERE id=$2", [agoraTxt(), r.id]);
    await ctx.query("UPDATE funcionarios SET desligamento=$1, ativo=0 WHERE id=$2", [r.data_saida, r.func_id]);
    const res = await gerarContasRescisao(ctx, r.id, c.contas);
    res.id = r.id;
    res.liquido = c.liquido;
    res.aviso_folha = await avisoFolhaRescisao(r);
    return res;
  });
}
async function desfazerRescisao(rid) {
  return transacao(async (ctx) => {
    const r = await lerRescisao(rid);
    if (r.status !== "confirmada") throw new ApiError("Esta rescisão ainda não foi confirmada.");
    const exist = await contasExistentesRescisao(r.id, ctx);
    if (exist.some((x) => truthy(x.travada))) {
      throw new ApiError("Há contas desta rescisão já pagas ou conciliadas: desfaça o pagamento em Custos antes.");
    }
    for (const x of exist) await ctx.query("DELETE FROM custos WHERE id=$1", [x.id]);
    await ctx.query("UPDATE rescisoes SET status='rascunho', confirmado_em=NULL WHERE id=$1", [r.id]);
    return { id: r.id, apagadas: exist.length };
  });
}
async function excluirRescisao(rid) {
  const r = await lerRescisao(rid);
  if (r.status === "confirmada") throw new ApiError("Rescisão confirmada não pode ser excluída: desfaça a confirmação antes.");
  await query("DELETE FROM rescisoes WHERE id=$1", [r.id]);
}

module.exports = {
  pyRound, r2, arred, jl, addMeses, paramsGet, feriadosSet, funcionariosTodos,
  regras, regrasMapa, inssEmpregado, irrfMensal, INSS_FAIXAS_2026,
  contagem, calcularFuncionario, folha, folhaPublica, salvarAjusteFolha, rateio, maoObraProjetos,
  feriasMes, salvarAjusteFerias, reciboFerias, dataPagamentoFerias,
  gerarContasFolha, planejarContasFolha, diaFixo, parNum,
  lerExtrato, classificarRubrica, resumoPessoa, importarContabil, registrosContabil,
  importadosContabil, excluirContabil, holerite, empresaRecibo, empresaCfgFiscal,
  calcularRescisao, detalheRescisao, listaRescisoes, salvarRescisao,
  confirmarRescisao, desfazerRescisao, excluirRescisao, MOTIVOS,
  anosCompletos, mesesCompletos, avos13, avosFerias, codSalario,
};
