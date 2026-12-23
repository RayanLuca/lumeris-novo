"use strict";
// Hub de Relatórios do Lumeris Financeiro + Projeto 360° consolidado
// (estudo de 16/12/2026). Contrato de despacho do porte:
// rotaRelatorios(method, sub, body, query, quem, ip, usuario)
//   -> {tratado, valor}   (sub sem o prefixo /api/v2/)
//
// Reuso, sem segunda verdade:
//  - DRE gerencial/KPIs/painel/fluxo/composição: indicadores.js.
//    Receita de instalação/manutenção já entra só no mês da entrega
//    técnica (data_conclusao) em indicadores.collect() — conferido,
//    nenhuma correção foi necessária aqui.
//  - Vendas comerciais (data de início do projeto): comercial.js
//    (relatorioComercial/vendasComercial, já exportados p/ esta fase).
//  - Contas a pagar/receber: financeiro.itensContas().
//  - Estoque: estoque-core (painel/itensLista, saldo recalculado).
//  - Tabelas novas só na migração 005 (leads, orçado, metas/listas,
//    premissas); dados_mensais/params/plano/empresas são reusados.
// Permissão: relatorios/* só financeiro/diretoria/admin (guarda em
// core/auth-util.js + mapa em permissoes.js; ver PERMISSOES.md).
const { query, one, all, transacao } = require("../core/database");
const { ApiError, trilha } = require("../core/auth-util");
const {
  truthy, ou, s, str, num, parseDate, mm, isoDia, diasNoMes,
  hojeIso, somarDias, diffDias, normEmpresa, asList, asMap,
} = require("./_util");
const cadastros = require("./cadastros");
const comercial = require("./comercial");
const financeiro = require("./financeiro");
const indicadores = require("./indicadores");
const estoqueCore = require("./estoque-core");
const { xlsxGerar } = require("./entrega-arquivos");

const r2 = (x) => Math.round((num(x) + Number.EPSILON) * 100) / 100;
const r4 = (x) => Math.round((num(x) + Number.EPSILON) * 10000) / 10000; // frações/percentuais
const div = (a, b) => (b === null || b === undefined || num(b) === 0 ? null : num(a) / num(b));
const MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const ok = (valor) => ({ tratado: true, valor });
const agoraTxt = () => new Date().toISOString().slice(0, 19).replace("T", " ");

function visaoDe(q) {
  const v = s(ou(q.visao, ou(q.empresa, "total"))).trim().toLowerCase();
  if (v === "total" || v === "") return "TOTAL";
  if (v === "iluminar") return "ILUMINAR";
  if (v === "lumeris") return "LUMERIS";
  throw new ApiError("Visão inválida: use total, iluminar ou lumeris.");
}
function anoMesDe(q, p, body) {
  const b = asMap(body);
  const hoje = hojeIso();
  const ano = Math.trunc(num(ou(ou(q.ano, b.ano), ou(p.ano, hoje.slice(0, 4)))));
  let mes = Math.trunc(num(ou(ou(q.mes, b.mes), ou(p.mes_fechamento, hoje.slice(5, 7)))));
  if (!(ano >= 2000 && ano <= 2100)) throw new ApiError("Ano inválido.");
  if (!(mes >= 1 && mes <= 12)) mes = Math.trunc(num(hoje.slice(5, 7)));
  return { ano, mes };
}
function validarAnoMes(ano, mes) {
  if (!(ano >= 2000 && ano <= 2100)) throw new ApiError("Ano inválido.");
  if (!(mes >= 1 && mes <= 12)) throw new ApiError("Mês inválido (1–12).");
}
const numOuNulo = (v) => (v === null || v === undefined || v === "" ? null
  : Number.isFinite(Number(String(v).replace(",", "."))) ? Number(String(v).replace(",", ".")) : null);
async function itens() {
  const r = await financeiro.itensContas();
  return Array.isArray(r) ? r : asList(asMap(r).itens);
}
const naVisao = (empresa, visao) => visao === "TOTAL" || s(empresa).trim().toUpperCase() === visao;
function ranking(lista, chave) {
  const m = new Map();
  for (const v of lista) {
    const k = s(v[chave]).trim() || "(não informado)";
    if (!m.has(k)) m.set(k, { nome: k, qtd: 0, valor: 0, kwp: 0 });
    const x = m.get(k);
    x.qtd += 1; x.valor = r2(x.valor + num(v.valor)); x.kwp = r2(x.kwp + num(v.kwp));
  }
  const tot = [...m.values()].reduce((t, x) => t + x.valor, 0);
  return [...m.values()]
    .map((x) => ({ ...x, ticket_medio: x.qtd ? r2(x.valor / x.qtd) : null, participacao: div(x.valor, tot) }))
    .sort((a, b) => b.valor - a.valor);
}
const jsonOu = (txt, padrao) => {
  if (txt === null || txt === undefined || txt === "") return padrao;
  try { return JSON.parse(txt); } catch { return txt; }
};

// ---------------------------------------------------------------- comercial
async function leadsDoAno(ano) {
  const mapa = new Map();
  for (const r of await all("SELECT * FROM operacional WHERE ano=$1", [ano])) {
    if (r.mes >= 1 && r.mes <= 12) mapa.set(r.mes, { leads: r.leads, propostas: r.propostas });
  }
  // A tabela do hub prevalece; operacional é o espelho p/ KPIs/comercial.
  for (const r of await all("SELECT * FROM comercial_leads_mensais WHERE ano=$1", [ano])) {
    mapa.set(r.mes, { leads: r.leads, propostas: r.propostas });
  }
  return mapa;
}

async function relComercial(ano, mes, visao) {
  const rel = await comercial.relatorioComercial(ano, mes, visao);
  const leads = await leadsDoAno(ano);
  const matriz = rel.por_mes.map((x) => {
    const l = leads.get(x.mes) || {};
    const ld = l.leads === undefined ? null : l.leads;
    const pr = l.propostas === undefined ? null : l.propostas;
    return {
      mes: x.mes, mes_nome: MESES[x.mes - 1], qtd: x.qtd, valor: r2(x.valor),
      leads: ld, propostas: pr,
      // conversão principal: vendas ÷ propostas; também vendas ÷ leads.
      conversao: pr ? r4(x.qtd / pr) : null,
      conversao_leads: ld ? r4(x.qtd / ld) : null,
      conversao_propostas: ld && pr ? r4(pr / ld) : null,
    };
  });
  const doMes = rel.vendas.filter((v) => v.mes === mes);
  const total = r2(doMes.reduce((t, v) => t + num(v.valor), 0));
  const kwp = r2(doMes.reduce((t, v) => t + num(v.kwp), 0));
  const lm = matriz[mes - 1];
  const resumo = {
    qtd: doMes.length, total, ticket_medio: doMes.length ? r2(total / doMes.length) : null,
    kwp, modulos: doMes.reduce((t, v) => t + num(v.modulos), 0) || null,
    leads: lm.leads, propostas: lm.propostas, conversao: lm.conversao,
    comissao: r2(doMes.reduce((t, v) => t + num(v.comissao), 0)),
  };
  return {
    ano, mes, visao: visao.toLowerCase(),
    regra: "Venda conta na data de início do projeto (instalação: inicio; manutenção/seguro/monitoramento: data; preventiva: início da vigência).",
    resumo, vendas: doMes, vendas_ano: rel.vendas,
    ranking_vendedor: ranking(doMes, "vendedor"),
    ranking_tipo: ranking(doMes, "tipo_nome"),
    ranking_empresa: ranking(doMes, "empresa"),
    ranking_vendedor_ano: ranking(rel.vendas, "vendedor"),
    matriz, por_mes: matriz,
    vendedores: rel.vendedores, vendedores_info: rel.vendedores_info,
    tipos: rel.tipos, empresas: rel.empresas,
    narrativa: doMes.length
      ? `${MESES[mes - 1]}/${ano}: ${doMes.length} venda(s) somando R$ ${total.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
        + (kwp ? ` (${kwp} kWp)` : "")
        + (lm.leads ? `, de ${lm.leads} lead(s) e ${lm.propostas || 0} proposta(s).` : ".")
      : `${MESES[mes - 1]}/${ano}: nenhuma venda registrada pela data de início.`,
  };
}

async function salvarLeads(body, quem, ip) {
  const ano = Math.trunc(num(body.ano));
  const mes = Math.trunc(num(body.mes));
  validarAnoMes(ano, mes);
  const leads = numOuNulo(body.leads);
  const propostas = numOuNulo(body.propostas);
  if ((body.leads !== undefined && leads === null && body.leads !== null && body.leads !== "")
      || (body.propostas !== undefined && propostas === null && body.propostas !== null && body.propostas !== "")) {
    throw new ApiError("Leads/propostas devem ser números.");
  }
  await transacao(async (ctx) => {
    await ctx.query(
      `INSERT INTO comercial_leads_mensais (ano, mes, leads, propostas, atualizado_em, atualizado_por)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (ano, mes) DO UPDATE SET leads=EXCLUDED.leads, propostas=EXCLUDED.propostas,
         atualizado_em=EXCLUDED.atualizado_em, atualizado_por=EXCLUDED.atualizado_por`,
      [ano, mes, leads, propostas, agoraTxt(), quem || null]);
    // Espelho em operacional: KPIs e relatorioComercial leem de lá.
    await ctx.query(
      `INSERT INTO operacional (ano, mes, leads, propostas) VALUES ($1,$2,$3,$4)
       ON CONFLICT (ano, mes) DO UPDATE SET leads=EXCLUDED.leads, propostas=EXCLUDED.propostas`,
      [ano, mes, leads, propostas]);
  });
  await trilha(quem, ip, "salvar leads/propostas", "comercial_leads_mensais", `${ano}-${mm(mes)}`,
    null, { ano, mes, leads, propostas });
  return { ok: true, ano, mes, leads, propostas };
}

// ------------------------------------------------------------------ orçado
const AGREGADOS = {
  receita_bruta: "rb", receita_liquida: "rl", cmv: "cmv", lucro_bruto: "lb",
  ebitda: "ebitda", lucro_liquido: "ll", despesas_comerciais: "com",
  despesas_administrativas: "adm", custos_instalacao: "inst",
  deducoes: "ded", resultado_financeiro: "fin", fixos: "fixos", variaveis: "variaveis",
};
async function relOrcado(ano, mes, visao, p) {
  const carga = await indicadores.loadAll(p);
  const D = indicadores.dreCompute(carga, visao, ano);
  const contas = {};
  for (const l of D.linhas) if (l.tipo === "conta") contas[l.codigo] = l.valores;
  const orc = new Map();
  for (const r of await all("SELECT * FROM orcamento_mensal WHERE ano=$1", [ano])) {
    orc.set(`${s(r.linha).trim()}|${r.mes}`, num(r.valor));
  }
  const plano = await all("SELECT * FROM plano_contas ORDER BY codigo");
  const montar = (linha, nome, grupo, natureza, realizado12) => {
    const meses = [];
    let tOrc = 0, tReal = 0, temOrc = false;
    for (let m = 1; m <= 12; m++) {
      const o = orc.has(`${linha}|${m}`) ? orc.get(`${linha}|${m}`) : null;
      const real = realizado12 ? r2(realizado12[m - 1]) : null;
      if (o !== null) { temOrc = true; tOrc += o; }
      if (real !== null) tReal += real;
      meses.push({
        mes: m, mes_nome: MESES[m - 1], orcado: o, realizado: real,
        diferenca: o !== null && real !== null ? r2(real - o) : null,
        pct_realizado: o ? r4(real / o) : null,
      });
    }
    return {
      linha, codigo: /^\d+$/.test(linha) ? Number(linha) : null, nome, grupo, natureza,
      meses, total_orcado: temOrc ? r2(tOrc) : null, total_realizado: r2(tReal),
      diferenca: temOrc ? r2(tReal - tOrc) : null,
      mes_atual: meses[mes - 1],
    };
  };
  const linhas = plano.map((pl) => montar(String(pl.codigo), pl.nome, pl.grupo, pl.natureza,
    contas[pl.codigo] || Array(12).fill(0)));
  for (const [nome, chave] of Object.entries(AGREGADOS)) {
    linhas.push(montar(nome, nome.replace(/_/g, " "), "Agregado", null, D.series[chave]));
  }
  // Ponto de equilíbrio na mesma fórmula dos KPIs existentes:
  // fixos do mês ÷ margem_minima (parâmetro). Orçado usa os fixos orçados.
  const margemMinima = num(p.margem_minima);
  const fixosOrc = Array(12).fill(null);
  for (const pl of plano) {
    if (pl.natureza !== "Fixo") continue;
    for (let m = 1; m <= 12; m++) {
      const o = orc.get(`${pl.codigo}|${m}`);
      if (o !== undefined) fixosOrc[m - 1] = (fixosOrc[m - 1] || 0) + o;
    }
  }
  const pontoEquilibrio = {
    regra: "fixos do mês ÷ margem_minima (parâmetro), mesma fórmula do KPI ponto_equilibrio",
    margem_minima: margemMinima || null,
    meses: Array.from({ length: 12 }, (_, i) => ({
      mes: i + 1, mes_nome: MESES[i],
      fixos_realizado: r2(D.series.fixos[i]),
      fixos_orcado: fixosOrc[i] === null ? null : r2(fixosOrc[i]),
      receita_bruta: r2(D.series.rb[i]),
      ponto_equilibrio: margemMinima > 0 && D.series.fixos[i] ? r2(D.series.fixos[i] / margemMinima) : null,
      ponto_equilibrio_orcado: margemMinima > 0 && fixosOrc[i] ? r2(fixosOrc[i] / margemMinima) : null,
      margem_seguranca: margemMinima > 0 && D.series.fixos[i] && D.series.rb[i]
        ? r2((D.series.rb[i] - D.series.fixos[i] / margemMinima) / D.series.rb[i]) : null,
    })),
  };
  pontoEquilibrio.mes_atual = pontoEquilibrio.meses[mes - 1];
  return { ano, mes, visao: visao.toLowerCase(), linhas, ponto_equilibrio: pontoEquilibrio };
}

async function salvarOrcado(body, quem, ip) {
  const lista = Array.isArray(body.itens) ? body.itens : [body];
  const gravados = [];
  await transacao(async (ctx) => {
    for (const item0 of lista) {
      const item = asMap(item0);
      const ano = Math.trunc(num(item.ano));
      const mes = Math.trunc(num(item.mes));
      validarAnoMes(ano, mes);
      const linha = s(ou(item.linha, item.codigo)).trim();
      if (!linha) throw new ApiError("Informe a linha do orçamento (código 1–73 ou agregado).");
      if (/^\d+$/.test(linha)) {
        const cod = Number(linha);
        if (!(cod >= 1 && cod <= 73)) throw new ApiError("Linha do plano de contas deve ser de 1 a 73.");
        if (!(await ctx.one("SELECT 1 AS ok FROM plano_contas WHERE codigo=$1", [cod]))) {
          throw new ApiError(`Linha ${cod} não existe no plano de contas.`);
        }
      } else if (!(linha in AGREGADOS)) {
        throw new ApiError(`Linha de orçamento desconhecida: ${linha}.`);
      }
      const valor = numOuNulo(item.valor);
      if (valor === null) throw new ApiError("Valor do orçamento deve ser número.");
      await ctx.query(
        `INSERT INTO orcamento_mensal (ano, mes, linha, valor, atualizado_em, atualizado_por)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (ano, mes, linha) DO UPDATE SET valor=EXCLUDED.valor,
           atualizado_em=EXCLUDED.atualizado_em, atualizado_por=EXCLUDED.atualizado_por`,
        [ano, mes, linha, valor, agoraTxt(), quem || null]);
      gravados.push({ ano, mes, linha, valor });
    }
  });
  await trilha(quem, ip, "salvar orçamento mensal", "orcamento_mensal", null, null, { itens: gravados });
  return { ok: true, itens: gravados };
}

// ------------------------------------------------------------- metas/listas
const LISTAS = ["canais", "campanhas", "vendedores", "cidades", "faixas_kwp",
  "tipos_cliente", "formas_pagamento", "faixas_ticket", "motivos_perda", "origens_lead"];
async function relMetas(p) {
  const metas = {};
  for (const r of await all("SELECT chave, valor FROM relatorios_metas")) {
    metas[r.chave] = jsonOu(r.valor, null);
  }
  if (metas.meta_vendas_mes === null || metas.meta_vendas_mes === undefined) {
    metas.meta_vendas_mes = num(p.meta_vendas_mes) || null;
  }
  if (metas.margem_minima === null || metas.margem_minima === undefined) {
    metas.margem_minima = num(p.margem_minima) || null;
  }
  const listas = {};
  for (const nome of LISTAS) listas[nome] = [];
  for (const r of await all("SELECT * FROM relatorios_listas ORDER BY lista, ordem, item")) {
    if (!listas[r.lista]) listas[r.lista] = [];
    listas[r.lista].push(r.item);
  }
  // Vendedores: lista gravada + RH/parâmetros (sem duplicar).
  const vend = await comercial.listaVendedores(p, null);
  const vistos = new Set(listas.vendedores.map((x) => s(x).toLowerCase()));
  for (const v of vend) {
    if (!vistos.has(s(v.nome).toLowerCase())) listas.vendedores.push(v.nome);
  }
  let regras = null;
  try { regras = await comercial.configComercial(); } catch { regras = null; }
  return { metas, listas, listas_disponiveis: LISTAS, regras_comerciais: regras };
}
async function salvarMetas(body, quem, ip, p) {
  const metas = asMap(ou(body.metas, {}));
  const listas = asMap(ou(body.listas, {}));
  // Aceita também metas soltas no corpo (sem o envelope).
  for (const [k, v] of Object.entries(body)) {
    if (k !== "metas" && k !== "listas" && !(k in metas)) metas[k] = v;
  }
  await transacao(async (ctx) => {
    for (const [chave, valor] of Object.entries(metas)) {
      if (!/^[a-z0-9_]+$/i.test(chave)) throw new ApiError(`Meta inválida: ${chave}.`);
      await ctx.query(
        `INSERT INTO relatorios_metas (chave, valor, atualizado_em, atualizado_por)
         VALUES ($1,$2,$3,$4) ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor,
           atualizado_em=EXCLUDED.atualizado_em, atualizado_por=EXCLUDED.atualizado_por`,
        [chave, valor === null || valor === undefined ? null : JSON.stringify(valor), agoraTxt(), quem || null]);
      // Espelhos que as outras telas já leem.
      if (chave === "meta_vendas_mes" && numOuNulo(valor) !== null) {
        await ctx.query(
          "INSERT INTO params (chave, valor) VALUES ('meta_vendas_mes',$1) ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor",
          [String(numOuNulo(valor))]);
      }
      if (chave === "margem_minima" && numOuNulo(valor) !== null) {
        await ctx.query(
          "INSERT INTO params (chave, valor) VALUES ('margem_minima',$1) ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor",
          [String(numOuNulo(valor))]);
      }
    }
    for (const [nome, itens0] of Object.entries(listas)) {
      if (!LISTAS.includes(nome)) throw new ApiError(`Lista de referência desconhecida: ${nome}.`);
      const itensLista = [...new Set(asList(itens0).map((x) => s(x).trim()).filter(Boolean))];
      await ctx.query("DELETE FROM relatorios_listas WHERE lista=$1", [nome]);
      for (let i = 0; i < itensLista.length; i++) {
        await ctx.query("INSERT INTO relatorios_listas (lista, item, ordem) VALUES ($1,$2,$3)",
          [nome, itensLista[i], i + 1]);
      }
    }
  });
  await trilha(quem, ip, "salvar metas/listas de relatórios", "relatorios_metas", null,
    null, { metas, listas: Object.keys(listas) });
  return relMetas(p);
}

// ------------------------------------------------------------------- painel
function ultimos6(ano, mes) {
  const out = [];
  for (let i = 5; i >= 0; i--) {
    let a = ano, m = mes - i;
    while (m <= 0) { m += 12; a -= 1; }
    out.push({ ano: a, mes: m, rotulo: `${MESES[m - 1]}/${a}` });
  }
  return out;
}
async function series6(carga, visao, ano, mes) {
  const periodos = ultimos6(ano, mes);
  const porAno = new Map();
  for (const per of periodos) {
    if (!porAno.has(per.ano)) porAno.set(per.ano, indicadores.dreCompute(carga, visao, per.ano).series);
  }
  return periodos.map((per) => {
    const S = porAno.get(per.ano), i = per.mes - 1;
    return {
      ...per, receita_bruta: r2(S.rb[i]), receita_liquida: r2(S.rl[i]),
      lucro_bruto: r2(S.lb[i]), ebitda: r2(S.ebitda[i]), lucro_liquido: r2(S.ll[i]),
      margem_liquida: div(S.ll[i], S.rl[i]),
    };
  });
}
function resumoContas(lista, visao, hoje) {
  const out = {};
  for (const tipo of ["receber", "pagar"]) {
    const its = lista.filter((i) => i.tipo === tipo && i.status !== "Baixado" && naVisao(i.empresa, visao));
    const venc = its.filter((i) => { const d = parseDate(i.data_efetiva); return d && d < hoje; });
    const sem = its.filter((i) => !parseDate(i.data_efetiva));
    out[tipo] = {
      aberto: r2(its.reduce((t, i) => t + num(i.valor), 0)), qtd_aberto: its.length,
      vencido: r2(venc.reduce((t, i) => t + num(i.valor), 0)), qtd_vencido: venc.length,
      a_vencer: r2(its.filter((i) => { const d = parseDate(i.data_efetiva); return d && d >= hoje; })
        .reduce((t, i) => t + num(i.valor), 0)),
      sem_previsao: r2(sem.reduce((t, i) => t + num(i.valor), 0)), qtd_sem_previsao: sem.length,
    };
  }
  return out;
}

async function relPainel(ano, mes, visao, p) {
  const carga = await indicadores.loadAll(p);
  const D = indicadores.dreCompute(carga, visao, ano);
  const S = D.series, i = mes - 1, hoje = hojeIso();
  const lista = await itens();
  const contas = resumoContas(lista, visao, hoje);
  const vendas = await relComercial(ano, mes, visao);
  const fluxo = await indicadores.fluxoCaixa(p, 90, visao, lista);
  const comp = indicadores.composicao(carga, visao, ano, mes);
  // Composição das despesas do mês (linhas da DRE, fora receita).
  const despesas = D.linhas
    .filter((l) => l.tipo === "conta" && ![1, 2, 3, 4, 5, 6, 64, 49, 52, 53, 54, 55, 68].includes(l.codigo))
    .map((l) => ({ codigo: l.codigo, nome: l.nome, grupo: null, valor: r2(l.valores[i]) }))
    .filter((l) => Math.abs(l.valor) > 0.004)
    .sort((a, b) => b.valor - a.valor);
  const totalDesp = despesas.reduce((t, l) => t + l.valor, 0);
  for (const l of despesas) l.participacao = div(l.valor, totalDesp);
  const rankingProjetos = comp.projetos
    .map((x) => ({ ...x, margem: div(x.resultado, x.rb) }))
    .sort((a, b) => num(b.margem) - num(a.margem));
  // Top clientes: vendas do ano e saldo a receber aberto.
  const topVendas = ranking(vendas.vendas_ano, "cliente").slice(0, 10);
  const recPorCliente = new Map();
  for (const it of lista) {
    if (it.tipo !== "receber" || it.status === "Baixado" || !naVisao(it.empresa, visao)) continue;
    const k = s(it.cliente).trim() || "(sem cliente)";
    recPorCliente.set(k, r2((recPorCliente.get(k) || 0) + num(it.valor)));
  }
  const topReceber = [...recPorCliente.entries()]
    .map(([nome, valor]) => ({ nome, valor })).sort((a, b) => b.valor - a.valor).slice(0, 10);
  const estoque = await relEstoque(ano, mes);
  const alertas = [];
  if (contas.receber.vencido > 0) alertas.push({ tipo: "receber_vencido", nivel: "alto", valor: contas.receber.vencido, qtd: contas.receber.qtd_vencido, texto: "Contas a receber vencidas" });
  if (contas.pagar.vencido > 0) alertas.push({ tipo: "pagar_vencido", nivel: "alto", valor: contas.pagar.vencido, qtd: contas.pagar.qtd_vencido, texto: "Contas a pagar vencidas" });
  if (estoque.resumo.negativos > 0) alertas.push({ tipo: "estoque_negativo", nivel: "medio", qtd: estoque.resumo.negativos, texto: "Itens com saldo de estoque negativo" });
  if (estoque.resumo.criticos > 0) alertas.push({ tipo: "estoque_critico", nivel: "medio", qtd: estoque.resumo.criticos, texto: "Itens abaixo do estoque mínimo" });
  const semNf = asList(D.avisos && D.avisos.projeto_sem_nota).length;
  if (semNf > 0) alertas.push({ tipo: "projeto_sem_nota", nivel: "medio", qtd: semNf, texto: "Projetos entregues sem nota fiscal (corte de impostos reais)" });
  if (fluxo.possiveis_duplicados > 0) alertas.push({ tipo: "possivel_duplicado", nivel: "medio", qtd: fluxo.possiveis_duplicados, texto: "Recebimentos possivelmente duplicados" });
  if (fluxo.menor_saldo && num(fluxo.menor_saldo.saldo) < 0) {
    alertas.push({ tipo: "caixa_negativo_previsto", nivel: "alto", valor: r2(fluxo.menor_saldo.saldo), texto: "Saldo de caixa previsto negativo nas próximas semanas" });
  }
  return {
    ano, mes, visao: visao.toLowerCase(), hoje,
    kpis: {
      receita_bruta: r2(S.rb[i]), receita_liquida: r2(S.rl[i]), lucro_bruto: r2(S.lb[i]),
      ebitda: r2(S.ebitda[i]), lucro_liquido: r2(S.ll[i]),
      margem_bruta: div(S.lb[i], S.rl[i]), margem_ebitda: div(S.ebitda[i], S.rl[i]),
      margem_liquida: div(S.ll[i], S.rl[i]),
      vendas_mes: vendas.resumo.total, vendas_qtd: vendas.resumo.qtd,
      ticket_medio: vendas.resumo.ticket_medio, kwp_mes: vendas.resumo.kwp,
      saldo_caixa: fluxo.saldo_atual, receber: contas.receber, pagar: contas.pagar,
      estoque_valor: estoque.resumo.valor_total,
    },
    receita_lucro_6m: await series6(carga, visao, ano, mes),
    fluxo_6m: asList(fluxo.meses).slice(-6),
    fluxo_semanas: fluxo.semanas, menor_saldo: fluxo.menor_saldo,
    composicao_despesas: despesas, composicao_total: r2(totalDesp),
    composicao_projetos: comp,
    top_clientes: topVendas, top_clientes_receber: topReceber,
    ranking_projetos_margem: rankingProjetos,
    piores_projetos_margem: [...rankingProjetos].reverse().slice(0, 10),
    alertas, avisos_dre: D.avisos,
  };
}

// ------------------------------------------------------------------- mensal
async function relMensal(ano, mes, visao, p) {
  const carga = await indicadores.loadAll(p);
  const D = indicadores.dreCompute(carga, visao, ano);
  const S = D.series, i = mes - 1, hoje = hojeIso();
  const lista = await itens();
  const contas = resumoContas(lista, visao, hoje);
  const vendas = await relComercial(ano, mes, visao);
  const iniMes = isoDia(ano, mes, 1), fimMes = isoDia(ano, mes, diasNoMes(ano, mes));
  // Semana corrente (segunda a domingo) p/ o relatório semanal.
  const dow = (new Date(`${hoje}T00:00:00Z`).getUTCDay() + 6) % 7;
  const seg = somarDias(hoje, -dow), dom = somarDias(seg, 6);
  const janela = (de, ate) => {
    const its = lista.filter((x) => x.status !== "Baixado" && naVisao(x.empresa, visao)
      && parseDate(x.data_efetiva) && x.data_efetiva >= de && x.data_efetiva <= ate);
    const soma = (tipo) => r2(its.filter((x) => x.tipo === tipo).reduce((t, x) => t + num(x.valor), 0));
    return {
      de, ate, receber: soma("receber"), pagar: soma("pagar"),
      qtd_receber: its.filter((x) => x.tipo === "receber").length,
      qtd_pagar: its.filter((x) => x.tipo === "pagar").length,
      itens: its.slice(0, 100),
    };
  };
  const vencidas = lista.filter((x) => x.status !== "Baixado" && naVisao(x.empresa, visao)
    && parseDate(x.data_efetiva) && x.data_efetiva < hoje)
    .sort((a, b) => s(a.data_efetiva).localeCompare(s(b.data_efetiva)));
  // Projetos do mês / em aberto.
  const tabs = ["instalacao", "manutencao"];
  let iniciados = 0, concluidos = 0, emAndamento = 0, semCliente = 0;
  const concluidosSemEntrega = [];
  const entregas = new Set((await all("SELECT vinc_tab, vinc_ref FROM entregas_tecnicas"))
    .map((e) => `${e.vinc_tab}:${e.vinc_ref}`));
  for (const tab of tabs) {
    for (const r of asList(carga.data[tab])) {
      const emp = normEmpresa(r.empresa, "ILUMINAR");
      if (!naVisao(emp, visao)) continue;
      const dIni = parseDate(tab === "instalacao" ? r.inicio : r.data);
      const dFim = parseDate(r.data_conclusao);
      if (dIni && dIni >= iniMes && dIni <= fimMes) iniciados++;
      if (dFim && dFim >= iniMes && dFim <= fimMes) concluidos++;
      if (!dFim) emAndamento++;
      if (!truthy(r.cliente_id)) semCliente++;
      if (dFim && !entregas.has(`${tab}:${r.id}`)) {
        concluidosSemEntrega.push({ tab, id: r.id, codigo: r.id_projeto, cliente: r.cliente, data_conclusao: dFim });
      }
    }
  }
  // Folha: cadastro + contábil da competência + linhas de folha da DRE.
  const competencia = `${ano}-${mm(mes)}`;
  const funcs = await all("SELECT tipo, empresa, COUNT(*) AS q FROM funcionarios WHERE ativo=1 GROUP BY tipo, empresa");
  const folhaContabil = await one(
    "SELECT COUNT(*) AS q, COALESCE(SUM(liquido),0) AS liquido FROM folha_contabil WHERE competencia=$1",
    [competencia]);
  const codFolha = [25, 26, 30, 34, 35, 42, 43, 44, 45, 46];
  const folhaDre = r2(D.linhas.filter((l) => l.tipo === "conta" && codFolha.includes(l.codigo))
    .reduce((t, l) => t + num(l.valores[i]), 0));
  // Alertas de divergência (painéis que não batem entre si).
  const fluxo = await indicadores.fluxoCaixa(p, 90, visao, lista);
  const caixaInformado = visao === "TOTAL"
    ? await one(
      `SELECT SUM(valor) AS valor FROM dados_mensais
       WHERE ano=$1 AND mes=$2 AND indicador='caixa_saldo' AND empresa IN ('ILUMINAR','LUMERIS')`,
      [ano, mes])
    : await one(
      "SELECT valor FROM dados_mensais WHERE ano=$1 AND mes=$2 AND indicador='caixa_saldo' AND empresa=$3",
      [ano, mes, visao]);
  const fiscalMes = await fiscalEmitidoMes(ano, mes, visao);
  const divergencias = [];
  if (caixaInformado && caixaInformado.valor !== null) {
    const dif = r2(num(caixaInformado.valor) - num(fluxo.saldo_atual));
    if (Math.abs(dif) > 0.01) {
      divergencias.push({
        tipo: "caixa_informado_x_extrato", valor: dif,
        texto: `Saldo de caixa informado (${r2(caixaInformado.valor)}) difere do saldo pelo extrato (${fluxo.saldo_atual})`,
      });
    }
  }
  const difFiscal = r2(fiscalMes.total - S.rb[i]);
  if (Math.abs(difFiscal) > 0.01) {
    divergencias.push({
      tipo: "receita_dre_x_fiscal", valor: difFiscal,
      texto: "Receita bruta da DRE gerencial (entrega técnica) difere do emitido fiscal no mês — esperado quando entrega e emissão caem em meses diferentes",
      receita_dre: r2(S.rb[i]), emitido_fiscal: fiscalMes.total,
    });
  }
  if (fluxo.possiveis_duplicados > 0) {
    divergencias.push({ tipo: "possivel_duplicado", qtd: fluxo.possiveis_duplicados, texto: "Recebimentos possivelmente duplicados nas contas" });
  }
  const pendManifestacao = await one(
    "SELECT COUNT(*) AS q FROM fiscal_recebidas WHERE manifestacao='pendente'");
  return {
    ano, mes, visao: visao.toLowerCase(), hoje, competencia,
    resumo: {
      receita_bruta: r2(S.rb[i]), receita_liquida: r2(S.rl[i]), ebitda: r2(S.ebitda[i]),
      lucro_liquido: r2(S.ll[i]), margem_liquida: div(S.ll[i], S.rl[i]),
      vendas: vendas.resumo, saldo_caixa: fluxo.saldo_atual,
      receber: contas.receber, pagar: contas.pagar,
    },
    semanal: janela(seg, dom),
    mes_janela: janela(iniMes, fimMes),
    proximos_30_dias: janela(hoje, somarDias(hoje, 30)),
    vencidas: vencidas.slice(0, 100),
    vencidas_resumo: {
      receber: contas.receber.vencido, pagar: contas.pagar.vencido,
      qtd: vencidas.length,
    },
    projetos: {
      iniciados_mes: iniciados, concluidos_mes: concluidos, em_andamento: emAndamento,
      sem_cliente_vinculado: semCliente,
      concluidos_sem_entrega: concluidosSemEntrega.slice(0, 100),
      qtd_sem_entrega: concluidosSemEntrega.length,
      sem_nota: asList(D.avisos && D.avisos.projeto_sem_nota),
    },
    folha: {
      funcionarios_ativos: funcs, competencia,
      contabil_qtd: folhaContabil ? folhaContabil.q : 0,
      contabil_liquido: folhaContabil ? r2(folhaContabil.liquido) : 0,
      custo_folha_dre_mes: folhaDre,
    },
    fiscal: { emitido_mes: fiscalMes, recebidas_pendentes_manifestacao: pendManifestacao ? pendManifestacao.q : 0 },
    alertas_divergencia: divergencias,
    avisos_dre: D.avisos,
  };
}

async function fiscalEmitidoMes(ano, mes, visao) {
  const notas = await all(
    `SELECT empresa, tipo, valores, data_emissao, tomador FROM fiscal_notas
     WHERE status IN ('autorizada','emitida_fora')`);
  let total = 0, qtd = 0;
  for (const n of notas) {
    const d = parseDate(n.data_emissao);
    if (!d || Number(d.slice(0, 4)) !== ano || Number(d.slice(5, 7)) !== mes) continue;
    if (!naVisao(n.empresa, visao)) continue;
    total += num(asMap(jsonOu(n.valores, {})).total); qtd++;
  }
  return { total: r2(total), qtd };
}

// -------------------------------------------------------------- DRE contábil
// Por empresa/regime, mês a mês, receita pela EMISSÃO fiscal
// (fiscal_notas autorizada/emitida_fora, data_emissao) — diferente da
// DRE gerencial, cuja receita é na entrega técnica.
//  - Iluminar (Lucro Presumido): PIS 0,65% + COFINS 3% (cumulativo),
//    ISS sobre NFS-e, ICMS só o destacado nas notas (não estimado),
//    IRPJ/CSLL presumidos (serviço 32%/32%, mercadoria 8%/12%;
//    IRPJ 15% + adicional 10% sobre base > R$ 20 mil/mês — apuração
//    trimestral de R$ 60 mil provisionada mês a mês; CSLL 9%).
//  - Lumeris (Simples Nacional): DAS = receita × alíquota efetiva
//    (empresas.aliq_simples / _pis); sem IRPJ/CSLL/PIS/COFINS/ISS por
//    fora. Limite: não recalcula faixa do Anexo pela RBT12.
//  - Custos/despesas operacionais vêm das linhas da DRE gerencial da
//    empresa (CMV líquido do repasse, instalação, comercial, adm,
//    outras e financeiro), sem as deduções gerenciais (substituídas
//    pelos tributos contábeis acima).
//  - Total: soma das empresas eliminando a receita fiscal intragrupo
//    (nota cujo tomador é a outra empresa) e as linhas 51/52 da DRE
//    gerencial (custos do total vêm da visão TOTAL, onde 51/52 já são
//    zero). Tributos NÃO são eliminados: cada CNPJ apura o seu.
function premissasContabeis(p) {
  const g = (chave, padrao) => {
    const v = numOuNulo(p[chave]);
    return v === null ? padrao : v;
  };
  return {
    presuncao_irpj_servico: g("dre_contabil_presuncao_irpj_servico", 0.32),
    presuncao_csll_servico: g("dre_contabil_presuncao_csll_servico", 0.32),
    presuncao_irpj_mercadoria: g("dre_contabil_presuncao_irpj_mercadoria", 0.08),
    presuncao_csll_mercadoria: g("dre_contabil_presuncao_csll_mercadoria", 0.12),
    irpj: g("dre_contabil_irpj", 0.15),
    irpj_adicional: g("dre_contabil_irpj_adicional", 0.10),
    irpj_adicional_limite_mes: g("dre_contabil_irpj_adicional_limite_mes", 20000),
    csll: g("dre_contabil_csll", 0.09),
    pis: g("dre_contabil_pis", 0.0065),
    cofins: g("dre_contabil_cofins", 0.03),
    iss: num(p.iss_aliquota) || 0.05,
  };
}

async function dreContabilEmpresa(emp, ano, p, carga, prem) {
  const regimeRow = await one("SELECT * FROM empresas WHERE nome=$1", [emp]);
  const regime = regimeRow ? s(regimeRow.regime) : (emp === "LUMERIS" ? "Simples Nacional" : "Lucro Presumido");
  const simples = regime.trim().toLowerCase().startsWith("simples");
  const aliqSimples = simples
    ? (num(asMap(p._pis)[emp]) || num(regimeRow && regimeRow.aliq_simples) || 0.08) : null;
  const notas = await all(
    `SELECT * FROM fiscal_notas WHERE empresa=$1 AND status IN ('autorizada','emitida_fora')`, [emp]);
  const outra = emp === "ILUMINAR" ? "LUMERIS" : "ILUMINAR";
  const rec = Array.from({ length: 12 }, () => ({
    servico: 0, mercadoria: 0, icms_destacado: 0, intragrupo: 0, qtd: 0,
  }));
  for (const n of notas) {
    const d = parseDate(n.data_emissao);
    if (!d || Number(d.slice(0, 4)) !== ano) continue;
    const m = Number(d.slice(5, 7)) - 1;
    const val = asMap(jsonOu(n.valores, {}));
    const total = num(val.total);
    if (s(n.tipo).trim().toUpperCase() === "NFE") rec[m].mercadoria += total;
    else rec[m].servico += total;
    rec[m].icms_destacado += num(val.icms);
    rec[m].qtd += 1;
    if (s(n.tomador).trim().toUpperCase().includes(outra)) rec[m].intragrupo += total;
  }
  const D = indicadores.dreCompute(carga, emp, ano);
  const S = D.series;
  const meses = rec.map((x, m) => {
    const receita = r2(x.servico + x.mercadoria);
    let pis = 0, cofins = 0, iss = 0, das = 0, irpj = 0, csll = 0, baseIrpj = 0, baseCsll = 0;
    if (simples) {
      das = receita * aliqSimples;
    } else {
      pis = receita * prem.pis;
      cofins = receita * prem.cofins;
      iss = x.servico * prem.iss;
      baseIrpj = x.servico * prem.presuncao_irpj_servico + x.mercadoria * prem.presuncao_irpj_mercadoria;
      baseCsll = x.servico * prem.presuncao_csll_servico + x.mercadoria * prem.presuncao_csll_mercadoria;
      irpj = baseIrpj * prem.irpj
        + Math.max(baseIrpj - prem.irpj_adicional_limite_mes, 0) * prem.irpj_adicional;
      csll = baseCsll * prem.csll;
    }
    const deducoes = r2(pis + cofins + iss + x.icms_destacado + das);
    const receitaLiquida = r2(receita - deducoes);
    const custos = r2(S.cmv[m] + S.inst[m]);
    const despesas = r2(S.com[m] + S.adm[m] - S.outras[m]);
    const financeiro = r2(S.fin[m]);
    const antesIr = r2(receitaLiquida - custos - despesas + financeiro);
    const lucro = r2(antesIr - irpj - csll);
    return {
      mes: m + 1, mes_nome: MESES[m], notas_qtd: x.qtd,
      receita_servico: r2(x.servico), receita_mercadoria: r2(x.mercadoria),
      receita_bruta: receita, receita_intragrupo: r2(x.intragrupo),
      pis: r2(pis), cofins: r2(cofins), iss: r2(iss),
      icms_destacado: r2(x.icms_destacado), das: r2(das),
      deducoes, receita_liquida: receitaLiquida,
      custos, despesas_operacionais: despesas, resultado_financeiro: financeiro,
      resultado_antes_ir_csll: antesIr,
      base_presumida_irpj: r2(baseIrpj), base_presumida_csll: r2(baseCsll),
      irpj: r2(irpj), csll: r2(csll), lucro_liquido: lucro,
      margem_liquida: div(lucro, receita),
    };
  });
  const total = {};
  for (const k of Object.keys(meses[0])) {
    if (k === "mes" || k === "mes_nome" || k === "margem_liquida") continue;
    total[k] = r2(meses.reduce((t, x) => t + num(x[k]), 0));
  }
  total.margem_liquida = div(total.lucro_liquido, total.receita_bruta);
  return { empresa: emp, regime, simples, aliq_simples: aliqSimples, meses, total };
}

async function relDreContabil(ano, visao, p) {
  const carga = await indicadores.loadAll(p);
  const prem = premissasContabeis(p);
  const porEmpresa = {};
  for (const emp of ["ILUMINAR", "LUMERIS"]) {
    porEmpresa[emp] = await dreContabilEmpresa(emp, ano, p, carga, prem);
  }
  // Projetos marcados EMITIDA sem nota fiscal vinculada: informativo,
  // fora do total (a receita contábil é a da emissão registrada).
  let semNotaQtd = 0, semNotaValor = 0;
  const vinculadas = new Set((await all(
    "SELECT vinc_tab, vinc_ref FROM fiscal_notas WHERE status IN ('autorizada','emitida_fora') " +
    "AND vinc_tab IN ('instalacao','manutencao')")).map((r) => `${r.vinc_tab}:${r.vinc_ref}`));
  for (const tab of ["instalacao", "manutencao"]) {
    for (const r of asList(carga.data[tab])) {
      if (s(r.status_nf).trim().toUpperCase() !== "EMITIDA") continue;
      if (!vinculadas.has(`${tab}:${r.id}`)) { semNotaQtd++; semNotaValor += num(ou(r.valor_nf, r.venda_valor)); }
    }
  }
  const Dtotal = indicadores.dreCompute(carga, "TOTAL", ano);
  const elim51 = Dtotal.eliminado_intragrupo ? Dtotal.eliminado_intragrupo[51] : null;
  const elim52 = Dtotal.eliminado_intragrupo ? Dtotal.eliminado_intragrupo[52] : null;
  const mesesTotal = Array.from({ length: 12 }, (_, m) => {
    const a = porEmpresa.ILUMINAR.meses[m], b = porEmpresa.LUMERIS.meses[m];
    const intra = r2(a.receita_intragrupo + b.receita_intragrupo);
    const receita = r2(a.receita_bruta + b.receita_bruta - intra);
    const deducoes = r2(a.deducoes + b.deducoes);
    const custos = r2(Dtotal.series.cmv[m] + Dtotal.series.inst[m]);
    const despesas = r2(Dtotal.series.com[m] + Dtotal.series.adm[m] - Dtotal.series.outras[m]);
    const financeiro = r2(Dtotal.series.fin[m]);
    const antesIr = r2(receita - deducoes - custos - despesas + financeiro);
    const irpj = r2(a.irpj + b.irpj), csll = r2(a.csll + b.csll);
    const lucro = r2(antesIr - irpj - csll);
    return {
      mes: m + 1, mes_nome: MESES[m], receita_bruta: receita,
      receita_intragrupo_eliminada: intra, deducoes,
      receita_liquida: r2(receita - deducoes), custos,
      despesas_operacionais: despesas, resultado_financeiro: financeiro,
      resultado_antes_ir_csll: antesIr, irpj, csll, lucro_liquido: lucro,
      margem_liquida: div(lucro, receita),
    };
  });
  const totalGeral = {};
  for (const k of Object.keys(mesesTotal[0])) {
    if (k === "mes" || k === "mes_nome" || k === "margem_liquida") continue;
    totalGeral[k] = r2(mesesTotal.reduce((t, x) => t + num(x[k]), 0));
  }
  totalGeral.margem_liquida = div(totalGeral.lucro_liquido, totalGeral.receita_bruta);
  const selecionada = visao === "TOTAL"
    ? { empresa: "TOTAL", regime: "Consolidado (Presumido + Simples)", meses: mesesTotal, total: totalGeral }
    : porEmpresa[visao];
  return {
    ano, visao: visao.toLowerCase(), empresa: selecionada.empresa, regime: selecionada.regime,
    meses: selecionada.meses, total: selecionada.total,
    por_empresa: porEmpresa,
    consolidado: { meses: mesesTotal, total: totalGeral },
    eliminacao_intragrupo: {
      receita_fiscal_intragrupo: totalGeral.receita_intragrupo_eliminada,
      linha_51_despesa: elim51 ? r2(elim51.reduce((t, x) => t + num(x), 0)) : 0,
      linha_52_receita: elim52 ? r2(elim52.reduce((t, x) => t + num(x), 0)) : 0,
      observacao: "No total, a receita fiscal cujo tomador é a outra empresa do grupo é eliminada e os custos vêm da visão TOTAL da DRE gerencial (linhas 51/52 zeradas). Tributos de cada CNPJ não são eliminados.",
    },
    projetos_emitidos_sem_nota_vinculada: { qtd: semNotaQtd, valor: r2(semNotaValor) },
    premissas: prem,
    observacoes: [
      "Receita contábil pela emissão fiscal (autorizada/emitida_fora); projeto sem nota registrada não entra — ver projetos_emitidos_sem_nota_vinculada.",
      "Iluminar no Lucro Presumido: PIS/COFINS cumulativo, ISS sobre NFS-e, ICMS só o destacado, IRPJ/CSLL presumidos provisionados mês a mês.",
      "Lumeris no Simples: DAS pela alíquota efetiva cadastrada (sem recálculo de faixa/RBT12).",
      "Custos/despesas operacionais reusam as linhas da DRE gerencial da empresa; deduções gerenciais são substituídas pelos tributos contábeis.",
    ],
  };
}

// -------------------------------------------------------------- planejamento
const PREMISSAS = ["meses_projecao", "crescimento_receita_pct", "receita_nova_mensal",
  "despesa_extra_mensal", "inadimplencia_pct", "reserva_meses"];
async function lerPremissas() {
  const out = {
    meses_projecao: 12, crescimento_receita_pct: 0, receita_nova_mensal: 0,
    despesa_extra_mensal: 0, inadimplencia_pct: 0, reserva_meses: 1,
  };
  for (const r of await all("SELECT chave, valor FROM planejamento_premissas")) {
    const v = numOuNulo(r.valor);
    if (v !== null) out[r.chave] = v;
  }
  out.meses_projecao = Math.min(36, Math.max(1, Math.trunc(num(out.meses_projecao)) || 12));
  return out;
}
async function relPlanejamento(ano, mes, visao, p) {
  const prem = await lerPremissas();
  const lista = await itens();
  const hoje = hojeIso();
  const fluxo = await indicadores.fluxoCaixa(p, 90, visao, lista);
  let saldo = num(fluxo.saldo_atual);
  const abertos = lista.filter((x) => x.status !== "Baixado" && naVisao(x.empresa, visao));
  const semPrevisao = { receber: 0, pagar: 0 };
  for (const x of abertos) {
    if (!parseDate(x.data_efetiva)) semPrevisao[x.tipo] = r2(semPrevisao[x.tipo] + num(x.valor));
  }
  const projecao = [];
  let a = ano, m = mes;
  for (let idx = 0; idx < prem.meses_projecao; idx++) {
    m += 1; if (m > 12) { m = 1; a += 1; }
    const chave = `${a}-${mm(m)}`;
    let entradasPrevistas = 0, saidasPrevistas = 0;
    for (const x of abertos) {
      const d = parseDate(x.data_efetiva);
      if (!d) continue;
      // Vencido entra no primeiro mês projetado.
      const noMes = d.slice(0, 7) === chave || (idx === 0 && d < isoDia(a, m, 1));
      if (!noMes) continue;
      if (x.tipo === "receber") entradasPrevistas += num(x.valor);
      else saidasPrevistas += num(x.valor);
    }
    const receitaNova = num(prem.receita_nova_mensal)
      * Math.pow(1 + num(prem.crescimento_receita_pct), idx)
      * (1 - num(prem.inadimplencia_pct));
    const entradas = r2(entradasPrevistas * (1 - num(prem.inadimplencia_pct)) + receitaNova);
    const saidas = r2(saidasPrevistas + num(prem.despesa_extra_mensal));
    const saldoInicial = r2(saldo);
    saldo = r2(saldo + entradas - saidas);
    projecao.push({
      ano: a, mes: m, mes_nome: MESES[m - 1], competencia: chave,
      entradas_previstas: r2(entradasPrevistas), receita_nova: r2(receitaNova),
      entradas, saidas_previstas: r2(saidasPrevistas),
      despesa_extra: r2(prem.despesa_extra_mensal), saidas,
      fluxo_mes: r2(entradas - saidas), saldo_inicial: saldoInicial, saldo_final: saldo,
      alerta: saldo < 0 ? "saldo negativo projetado" : null,
    });
  }
  const contas = resumoContas(lista, visao, hoje);
  return {
    ano, mes, visao: visao.toLowerCase(), hoje, premissas: prem,
    base: {
      saldo_inicial: fluxo.saldo_atual, receber_aberto: contas.receber.aberto,
      pagar_aberto: contas.pagar.aberto, sem_previsao: semPrevisao,
      observacao: "Entradas/saídas previstas são as contas abertas com vencimento (vencidas no 1º mês); sem previsão fica fora da projeção e aparece em sem_previsao. Receita nova/despesa extra vêm das premissas.",
    },
    projecao,
    saldo_final: projecao.length ? projecao[projecao.length - 1].saldo_final : saldo,
    menor_saldo: projecao.reduce((min, x) => (min === null || x.saldo_final < min.saldo_final ? x : min), null),
  };
}
async function salvarPlanejamento(body, quem, ip, ano, mes, visao, p) {
  const prem = asMap(ou(body.premissas, body));
  await transacao(async (ctx) => {
    for (const [chave, valor] of Object.entries(prem)) {
      if (!PREMISSAS.includes(chave)) continue;
      const v = numOuNulo(valor);
      if (v === null) throw new ApiError(`Premissa ${chave} deve ser número.`);
      await ctx.query(
        `INSERT INTO planejamento_premissas (chave, valor, atualizado_em, atualizado_por)
         VALUES ($1,$2,$3,$4) ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor,
           atualizado_em=EXCLUDED.atualizado_em, atualizado_por=EXCLUDED.atualizado_por`,
        [chave, String(v), agoraTxt(), quem || null]);
    }
  });
  await trilha(quem, ip, "salvar premissas de planejamento", "planejamento_premissas",
    null, null, prem);
  return relPlanejamento(ano, mes, visao, p);
}

// ------------------------------------------------------------------- estoque
async function relEstoque(ano, mes) {
  const painel = await estoqueCore.painel();
  const its = await estoqueCore.itensLista({});
  const hoje = hojeIso();
  const corte90 = somarDias(hoje, -90), corte180 = somarDias(hoje, -180);
  const ultimaSaida = new Map();
  for (const r of await all("SELECT item_id, MAX(data) AS d FROM estoque_saidas GROUP BY item_id")) {
    ultimaSaida.set(r.item_id, r.d);
  }
  const negativos = its.filter((i) => num(i.saldo) < 0);
  const criticos = its.filter((i) => i.abaixo_min);
  const zerados = its.filter((i) => num(i.saldo) <= 0);
  const parado = (corte) => its.filter((i) => num(i.saldo) > 0 && num(i.valor) > 0
    && (!ultimaSaida.get(i.id) || s(ultimaSaida.get(i.id)).slice(0, 10) < corte));
  const parado90 = parado(corte90), parado180 = parado(corte180);
  const somaValor = (lista) => r2(lista.reduce((t, i) => t + num(i.valor), 0));
  const valorTotal = somaValor(its);
  const ini12 = somarDias(hoje, -365);
  const saidas12 = await one(
    "SELECT COALESCE(SUM(valor),0) AS v, COUNT(*) AS q FROM estoque_saidas WHERE data >= $1", [ini12]);
  const entradas12 = await one(
    "SELECT COALESCE(SUM(qtd*preco_unit),0) AS v FROM estoque_entradas WHERE data >= $1", [ini12]);
  const comp = `${ano}-${mm(mes)}`;
  const saidasMes = await one(
    "SELECT COALESCE(SUM(valor),0) AS v FROM estoque_saidas WHERE substr(data,1,7)=$1", [comp]);
  const entradasMes = await one(
    "SELECT COALESCE(SUM(qtd*preco_unit),0) AS v FROM estoque_entradas WHERE substr(data,1,7)=$1", [comp]);
  const giro = valorTotal > 0 ? r2(num(saidas12.v) / valorTotal) : null;
  const porCategoria = new Map(), porTipo = new Map();
  for (const i of its) {
    for (const [mapa, chave] of [[porCategoria, s(i.categoria).trim() || "SEM CATEGORIA"],
      [porTipo, s(i.tipo).trim() || "MATERIAL"]]) {
      if (!mapa.has(chave)) mapa.set(chave, { nome: chave, itens: 0, valor: 0 });
      const x = mapa.get(chave); x.itens++; x.valor = r2(x.valor + num(i.valor));
    }
  }
  const resumir = (i) => ({
    id: i.id, codigo: i.codigo, nome: i.nome, categoria: i.categoria, tipo: i.tipo,
    unidade: i.unidade, saldo: i.saldo, minimo: i.minimo, maximo: i.maximo,
    custo_medio: i.custo_medio, valor: i.valor, status: i.status,
    ultima_saida: ultimaSaida.get(i.id) || null,
  });
  return {
    ano, mes, hoje,
    resumo: {
      itens: its.length, valor_total: valorTotal,
      valor_material: painel.valor_total, valor_uso_interno: painel.valor_uso_interno,
      valor_patrimonio: painel.valor_patrimonio,
      criticos: criticos.length, negativos: negativos.length, zerados: zerados.length,
      excesso: painel.excesso,
      capital_parado_90d: somaValor(parado90), itens_parados_90d: parado90.length,
      capital_parado_180d: somaValor(parado180), itens_parados_180d: parado180.length,
      saidas_12m: r2(saidas12.v), entradas_12m: r2(entradas12.v),
      saidas_mes: r2(saidasMes.v), entradas_mes: r2(entradasMes.v),
      giro_12m: giro,
      cobertura_meses: num(saidas12.v) > 0 ? r2(valorTotal / (num(saidas12.v) / 12)) : null,
    },
    posicao_por_categoria: [...porCategoria.values()].sort((a, b) => b.valor - a.valor),
    posicao_por_tipo: [...porTipo.values()].sort((a, b) => b.valor - a.valor),
    criticos: criticos.map(resumir), negativos: negativos.map(resumir),
    capital_parado: parado90.map(resumir).sort((a, b) => num(b.valor) - num(a.valor)).slice(0, 100),
    top_valor: [...its].sort((a, b) => num(b.valor) - num(a.valor)).slice(0, 25).map(resumir),
    painel,
    observacoes: [
      "Saldo e custo médio recalculados do histórico (estoque-core), como na tela de Estoque.",
      "Capital parado: saldo positivo sem saída há mais de 90 dias (180 dias também informado).",
      "Giro 12m = valor das saídas de 12 meses ÷ valor atual em estoque.",
    ],
  };
}

// --------------------------------------------------------------- Projeto 360°
// Consolidado sem dupla contagem:
//  - Kit entra UMA vez (compra_kit − repasse). Se requisições de
//    estoque do projeto incluírem itens de kit (módulo/inversor/kit/
//    painel), esse valor é deduzido do custo de estoque até o limite
//    do kit bruto, e a dedução é explicada em observacoes/custos.
//  - Estoque: requisições (líquidas de devoluções) OU o material do
//    cadastro — nunca a soma dos dois, porque o cadastro é
//    sincronizado a partir das requisições (sincronizarProjetos).
//  - Recebido: parcelas baixadas quando há parcelas; senão o
//    cadastro (entrada/final/planilha/campo recebido) — nunca os dois.
const TABS_360 = {
  instalacao: { tabela: "instalacao", rotulo: "Instalação" },
  manutencao: { tabela: "manutencao", rotulo: "Manutenção" },
  continua: { tabela: "continua", rotulo: "Manutenção preventiva (parcela)" },
  preventiva: { tabela: "preventiva", rotulo: "Manutenção preventiva (contrato)" },
  seguro: { tabela: "seguros", rotulo: "Seguro" },
  monitoramento: { tabela: "seguros", rotulo: "Monitoramento" },
};
const RE_KIT = /m[oó]dulo|inversor|\bkit\b|painel solar|placa solar/i;

async function relProjeto360(q, p) {
  const tab = s(q.tab).trim().toLowerCase();
  const def = TABS_360[tab];
  if (!def) {
    throw new ApiError("Informe tab=instalacao|manutencao|continua|seguro|monitoramento.");
  }
  const id = Math.trunc(num(q.id));
  if (!id) throw new ApiError("Informe o id do projeto.");
  const r = await one(`SELECT * FROM ${def.tabela} WHERE id=$1`, [id]);
  if (!r) throw new ApiError("Projeto não encontrado.", 404);
  const observacoes = [];
  const contratoValor = r2(num(ou(r.venda_valor, r.valor)));
  const empresa = normEmpresa(r.empresa, tab === "continua" || def.tabela === "seguros"
    ? normEmpresa(p.empresa_padrao_abas, "ILUMINAR") : normEmpresa(p.empresa_conta_azul, "ILUMINAR"));

  // Parcelas / recebido.
  const origemParcelas = def.tabela === "preventiva" ? "continua" : def.tabela;
  let parcelas = [];
  if (def.tabela === "preventiva") {
    parcelas = await all("SELECT * FROM continua WHERE contrato_id=$1 ORDER BY vencimento, id", [id]);
  } else {
    parcelas = await all(
      "SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2 ORDER BY n", [origemParcelas, String(id)]);
  }
  let recebidoParcelas = 0, abertoParcelas = 0;
  for (const par of parcelas) {
    if (def.tabela === "preventiva") {
      if (s(par.status).trim().toUpperCase() === "PAGO") recebidoParcelas += num(par.venda_valor);
      else abertoParcelas += num(par.venda_valor);
    } else if (par.baixa_data) recebidoParcelas += num(ou(par.baixa_valor, par.valor));
    else abertoParcelas += num(par.valor);
  }
  const recebidoCadastro = r2(Math.max(num(r.entrada) + num(r.final), num(r.total_recebido_planilha))
    + num(r.recebido));
  let recebido, fonteRecebido;
  if (parcelas.length) {
    recebido = r2(recebidoParcelas);
    fonteRecebido = def.tabela === "preventiva" ? "boletos pagos" : "parcelas baixadas";
    if (recebidoCadastro > 0 && Math.abs(recebidoCadastro - recebido) > 0.01) {
      observacoes.push(`Recebido pelo cadastro (R$ ${recebidoCadastro}) difere das parcelas baixadas (R$ ${recebido}); vale o das parcelas, sem somar os dois.`);
    }
  } else {
    recebido = recebidoCadastro;
    fonteRecebido = "cadastro do projeto (sem parcelas geradas)";
  }
  const aReceber = r2(contratoValor - recebido);

  // Requisições de estoque do projeto (líquidas de devoluções).
  const vincTabs = def.tabela === "preventiva" ? ["continua", "preventiva"] : [def.tabela];
  const requisicoes = [];
  for (const vt of vincTabs) {
    for (const x of await all(
      `SELECT s.*, i.nome AS item, i.categoria AS item_categoria
       FROM estoque_saidas s JOIN estoque_itens i ON i.id=s.item_id
       WHERE s.vinc_tab=$1 AND s.vinc_ref=$2 ORDER BY s.data, s.id`, [vt, id])) {
      requisicoes.push(x);
    }
  }
  const devPorSaida = new Map();
  for (const d of await all(
    `SELECT d.saida_id, SUM(d.qtd) AS q FROM estoque_devolucoes d
     JOIN estoque_saidas s ON s.id=d.saida_id
     WHERE s.vinc_tab = ANY($1::text[]) AND s.vinc_ref=$2 GROUP BY d.saida_id`,
    [vincTabs, id])) {
    devPorSaida.set(d.saida_id, num(d.q));
  }
  let reqTotal = 0, reqKit = 0;
  const reqDetalhe = requisicoes.map((x) => {
    const devolvido = devPorSaida.get(x.id) || 0;
    const liquido = r2(num(x.valor) - devolvido * num(x.custo_unit));
    reqTotal += liquido;
    const ehKit = RE_KIT.test(`${s(x.item)} ${s(x.item_categoria)}`);
    if (ehKit) reqKit += liquido;
    return {
      id: x.id, data: x.data, item: x.item, categoria: x.item_categoria,
      qtd: x.qtd, devolvido, custo_unit: x.custo_unit, valor: r2(num(x.valor)),
      valor_liquido: liquido, possivel_kit: ehKit, destino_texto: x.destino_texto,
    };
  });
  reqTotal = r2(reqTotal); reqKit = r2(reqKit);

  // Custos por origem, sem dupla contagem.
  const kitBruto = r2(num(r.compra_kit));
  const repasse = r2(num(r.repasse_valor));
  const kitLiquido = r2(kitBruto - repasse);
  const deduplicadoKit = kitBruto > 0 && reqKit > 0 ? r2(Math.min(reqKit, kitBruto)) : 0;
  if (deduplicadoKit > 0) {
    observacoes.push(`Requisições incluem R$ ${reqKit} em itens de kit (módulo/inversor/kit/painel); deduplicados R$ ${deduplicadoKit} do custo de estoque porque o kit já entra uma vez em compra_kit (R$ ${kitBruto}). Se forem módulos extras de verdade, ajuste compra_kit ou a requisição.`);
  }
  const materialCadastro = r2(num(r.material));
  let estoqueCusto, fonteEstoque;
  if (requisicoes.length) {
    estoqueCusto = r2(reqTotal - deduplicadoKit);
    fonteEstoque = "requisições de estoque (líquidas de devoluções e do kit deduplicado)";
    if (materialCadastro > 0 && Math.abs(materialCadastro - reqTotal) > 0.01) {
      observacoes.push(`Material do cadastro (R$ ${materialCadastro}) difere das requisições (R$ ${reqTotal}); vale o das requisições, sem somar os dois (o cadastro é sincronizado delas).`);
    }
  } else {
    estoqueCusto = materialCadastro;
    fonteEstoque = "material do cadastro (sem requisições vinculadas)";
  }
  const externos = r2(num(r.material_externo));
  // terceiros (ou custo interno digitado) + equipe própria pela presença + bonificação operacional
  const equipe = await indicadores.equipeProjeto(def.tabela, id);
  const presenca = r2(Object.values(equipe.linhas || {}).reduce((t, v) => t + v, 0));
  const bonificacao = r2(num(equipe.bonus));
  const maoObra = r2((def.tabela === "instalacao"
    ? indicadores.instalacaoEfetiva({ ...r, mao_obra: presenca }, p) : num(r.instalacao)) + presenca + bonificacao);
  const art = r2(num(r.art));
  const seguradora = r2(num(r.seguradora));

  // Impostos/comissão/margem simulada pela mesma regra da DRE do projeto.
  const carga = await indicadores.loadAll(p);
  let calc = null, dreProj = null;
  const tabCalc = def.tabela === "preventiva" ? null : def.tabela;
  if (tabCalc === "instalacao") calc = indicadores.calcInstalacao({ ...r, mao_obra: presenca, bonificacao }, p);
  else if (tabCalc === "manutencao") calc = indicadores.calcManutencao({ ...r, mao_obra: presenca }, p);
  else if (tabCalc === "continua") calc = indicadores.calcContinua(r, p);
  if (["instalacao", "manutencao", "continua"].includes(tabCalc)) {
    try { dreProj = indicadores.dreProjeto(carga, tabCalc, id, equipe); } catch { dreProj = null; }
  }
  let impostos = 0, comissao = 0;
  if (calc) {
    impostos = r2(num(ou(calc.iss, calc.imposto)) + num(calc.pis_cofins));
    comissao = r2(num(calc.comissao_calc));
  }
  if (!comissao && tabCalc) {
    comissao = r2(comercial.comissaoEfetiva(r, p, tabCalc, null,
      def.tabela === "seguros" ? contratoValor : null));
  }
  const custos = {
    kit_bruto: kitBruto, repasse_kit: repasse, kit: kitLiquido,
    estoque: estoqueCusto, estoque_requisicoes_bruto: reqTotal,
    kit_em_requisicoes: reqKit, kit_deduplicado: deduplicadoKit,
    material_cadastro: materialCadastro, fonte_estoque: fonteEstoque,
    externos, mao_obra: maoObra, art, seguradora, impostos, comissao,
  };
  custos.total = r2(kitLiquido + estoqueCusto + externos + maoObra + art
    + seguradora + impostos + comissao);
  const resultado = r2(contratoValor - custos.total);
  const margemReal = div(resultado, contratoValor);
  // Simulada: precificação vinculada ao projeto, se houver; senão a
  // margem do cadastro (calc*), que pode incluir o kit em dobro se o
  // material do cadastro já trouxer a requisição do kit.
  const precif = await one(
    "SELECT id, preco, margem, status FROM precificacoes WHERE projeto_id=$1 ORDER BY id DESC LIMIT 1",
    [id]).catch(() => null);
  let margemSimulada = calc
    ? (calc.margem_planilha !== undefined && calc.margem_planilha !== null
      ? calc.margem_planilha : (calc.margem === undefined ? null : calc.margem))
    : null;
  let margemSimuladaFonte = margemSimulada === null ? null : "cadastro do projeto (calc da DRE)";
  if (precif && precif.margem !== null && precif.margem !== undefined) {
    margemSimulada = num(precif.margem);
    margemSimuladaFonte = `precificação vinculada (id ${precif.id})`;
  } else if (deduplicadoKit > 0 && margemSimulada !== null) {
    observacoes.push("Margem simulada vem do cadastro, cujo material já inclui a requisição do kit; a margem real deduplica o kit, por isso as duas diferem.");
  }
  if (margemReal !== null && num(p.margem_minima) > 0 && margemReal < num(p.margem_minima)) {
    observacoes.push(`Margem real (${r2(margemReal * 100)}%) abaixo da margem mínima (${r2(num(p.margem_minima) * 100)}%).`);
  }

  // NF, entrega, timeline.
  const notas = await all(
    `SELECT id, empresa, tipo, status, numero, serie, chave, data_emissao, tomador, valores
     FROM fiscal_notas WHERE vinc_tab=$1 AND vinc_ref=$2 ORDER BY id`,
    [def.tabela, id]);
  const entrega = await one(
    "SELECT * FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [def.tabela, id]);
  const timeline = [];
  const evento = (data, tipo, texto) => {
    const d = parseDate(data);
    if (d) timeline.push({ data: d, tipo, texto });
  };
  evento(ou(r.inicio, ou(r.data, r.vig_inicio)), "inicio", "Início/venda do projeto");
  evento(r.data_entrada, "entrada", "Entrada recebida (cadastro)");
  evento(r.data_final, "final", "Parcela final (cadastro)");
  evento(r.repasse_data, "repasse", "Repasse do kit");
  evento(r.data_conclusao, "conclusao", "Entrega técnica / conclusão");
  evento(r.data_homologacao, "homologacao", "Homologação");
  evento(r.vig_inicio, "vigencia_inicio", "Início da vigência");
  evento(r.vig_fim, "vigencia_fim", "Fim da vigência");
  evento(r.vencimento, "vencimento", "Vencimento da parcela");
  evento(r.data_recebimento, "recebimento", "Recebimento (cadastro)");
  if (entrega) evento(entrega.gerado_em, "entrega_gerada", "Entrega técnica gerada");
  for (const n of notas) evento(n.data_emissao, "nf", `NF ${s(n.numero)} (${s(n.tipo)}/${s(n.status)})`);
  for (const par of parcelas) {
    if (def.tabela === "preventiva") {
      evento(par.vencimento, "boleto", `Boleto ${s(par.id_contrato)} ${s(par.status)}`);
    } else {
      evento(par.data_prevista, "parcela", `Parcela ${par.n} vence`);
      evento(par.baixa_data, "baixa", `Parcela ${par.n} baixada`);
    }
  }
  for (const x of reqDetalhe) evento(x.data, "requisicao", `Requisição: ${s(x.item)}`);
  timeline.sort((a, b) => a.data.localeCompare(b.data));

  return {
    tab, tabela: def.tabela, tipo: def.rotulo, id,
    projeto: r,
    contrato: {
      codigo: ou(ou(r.id_projeto, r.id_contrato), r.numero) || null,
      cliente: r.cliente || null, cliente_id: r.cliente_id || null,
      empresa, vendedor: r.vendedor || null, mod_pagto: r.mod_pagto || null,
      status: ou(ou(r.status_projeto, r.status_fin), r.status) || null,
      valor: contratoValor, modulos: r.modulos || null,
      kwp: num(r.modulos) && num(p.wp_modulo) ? r2(num(r.modulos) * num(p.wp_modulo) / 1000) : null,
      inicio: ou(r.inicio, ou(r.data, r.vig_inicio)) || null,
      data_conclusao: r.data_conclusao || null, equipe: r.equipe || null,
    },
    financeiro: {
      contrato: contratoValor, recebido, a_receber: aReceber,
      aberto_parcelas: r2(abertoParcelas), fonte_recebido: fonteRecebido,
      recebido_cadastro: recebidoCadastro, parcelas,
    },
    custos,
    resultado: {
      contrato: contratoValor, custo_total: custos.total, resultado,
      margem_real: margemReal, margem_simulada: margemSimulada,
      margem_simulada_fonte: margemSimuladaFonte,
      margem_minima: num(p.margem_minima) || null,
      pct_custo: div(custos.total, contratoValor),
    },
    requisicoes: reqDetalhe,
    nf: {
      status_nf: r.status_nf || null, valor_nf: r.valor_nf || null,
      notas: notas.map((n) => ({ ...n, valores: jsonOu(n.valores, {}) })),
    },
    entrega: entrega
      ? { id: entrega.id, gerado_em: entrega.gerado_em, atualizado_em: entrega.atualizado_em, pdf_path: entrega.pdf_path }
      : null,
    dre_projeto: dreProj,
    timeline,
    observacoes,
  };
}

// ------------------------------------------------------- parâmetros / mensais
const PARAMS_RELATORIOS = [
  "dre_contabil_presuncao_irpj_servico", "dre_contabil_presuncao_csll_servico",
  "dre_contabil_presuncao_irpj_mercadoria", "dre_contabil_presuncao_csll_mercadoria",
  "dre_contabil_irpj", "dre_contabil_irpj_adicional",
  "dre_contabil_irpj_adicional_limite_mes", "dre_contabil_csll",
  "dre_contabil_pis", "dre_contabil_cofins",
];
async function relParametros() {
  const out = {};
  for (const r of await all("SELECT chave, valor FROM params ORDER BY chave")) out[r.chave] = r.valor;
  const empresas = await all("SELECT * FROM empresas ORDER BY nome");
  return { parametros: out, empresas, chaves_editaveis: [...cadastros.CHAVES, ...PARAMS_RELATORIOS] };
}
async function salvarParametros(body, quem, ip) {
  const valores = asMap(ou(body.parametros, body));
  const permitidas = new Set([...cadastros.CHAVES, ...PARAMS_RELATORIOS]);
  const gravados = {};
  await transacao(async (ctx) => {
    for (const [chave, valor] of Object.entries(valores)) {
      if (!permitidas.has(chave)) continue;
      await ctx.query(
        "INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor",
        [chave, valor === null || valor === undefined ? null : str(valor)]);
      gravados[chave] = valor;
    }
  });
  await trilha(quem, ip, "salvar parâmetros de relatórios", "params", null, null, gravados);
  return relParametros();
}
async function relDadosMensais(method, body, q) {
  // Item único {ano,mes,indicador,empresa,valor} ou o formato em lote
  // de cadastros ({ano, dados:{indicador:{empresa:[12 valores]}}}).
  if (method === "PUT" && body.indicador) {
    const ano = Math.trunc(num(body.ano)), mes = Math.trunc(num(body.mes));
    validarAnoMes(ano, mes);
    const indicador = s(body.indicador).trim();
    const empresa = s(ou(body.empresa, "GERAL")).trim().toUpperCase();
    // Mesmo recorte de cadastros.dadosMensais: estoque é GERAL;
    // caixa/headcount são por empresa (senão grava e a leitura ignora).
    const gerais = ["estoque_saldo", "estoque_saidas", "estoque_entradas"];
    const porEmpresa = ["caixa_saldo", "headcount"];
    if (gerais.includes(indicador) && empresa !== "GERAL") {
      throw new ApiError(`Indicador ${indicador} é geral: use empresa=GERAL.`);
    }
    if (porEmpresa.includes(indicador) && !["ILUMINAR", "LUMERIS"].includes(empresa)) {
      throw new ApiError(`Indicador ${indicador} é por empresa: use empresa=iluminar ou lumeris.`);
    }
    if (!gerais.includes(indicador) && !porEmpresa.includes(indicador)) {
      throw new ApiError(`Indicador mensal desconhecido: ${indicador}.`);
    }
    const valor = numOuNulo(body.valor);
    if (valor === null) {
      await query("DELETE FROM dados_mensais WHERE ano=$1 AND mes=$2 AND indicador=$3 AND empresa=$4",
        [ano, mes, indicador, empresa]);
    } else {
      await query(
        `INSERT INTO dados_mensais (ano, mes, indicador, empresa, valor) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (ano,mes,indicador,empresa) DO UPDATE SET valor=EXCLUDED.valor`,
        [ano, mes, indicador, empresa, valor]);
    }
    const r = await cadastros.rotaCadastros("GET", "dados-mensais", {}, { ano: String(ano) }, null, null);
    return r.valor;
  }
  const r = await cadastros.rotaCadastros(method, "dados-mensais", body, q, null, null);
  return r.valor;
}

// ------------------------------------------------------------------ despacho

// Exportações Excel previstas nas permissões (export/*.xlsx): DRE do ano,
// DRE de um projeto e funcionários ativos. XLSX simples, sem estilos.
async function exportarXlsx(method, resto, q) {
  if (method !== "GET") throw new ApiError("Método não permitido nesta rota.", 405);
  const p = await cadastros.paramsGet();
  const { ano } = anoMesDe(q, p, {});
  const visao = visaoDe(q);
  const arquivo = (nome, abas) => ({ tratado: true, arquivo: {
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    nome, buffer: xlsxGerar(abas) } });
  if (resto === "relatorio.xlsx") {
    const r = await indicadores.rotaIndicadores("GET", "dre", {}, { ano: String(ano), visao }, {});
    const linhas = [["Código", "Conta", ...MESES, "Total", "AV%"]];
    for (const l of asList(r.valor && (r.valor.linhas || r.valor.rows))) {
      linhas.push([l.codigo ?? "", l.nome || "", ...MESES.map((_, i) => num(asList(l.valores)[i])),
        num(l.total), l.av === null || l.av === undefined ? "" : num(l.av)]);
    }
    return arquivo(`relatorio-dre-${ano}.xlsx`, [{ nome: `DRE ${ano}`, linhas }]);
  }
  if (resto === "projeto-dre.xlsx") {
    const r = await indicadores.rotaIndicadores("GET", "projeto-dre", {},
      { tab: q.tab, id: q.id }, {});
    const v = r.valor || {};
    const linhas = [["Projeto", str(v.info && (v.info.cliente || v.info.numero || v.info.id))],
      ["Margem", num(v.margem)], ["Resultado DRE", num(v.resultado_dre)], [],
      ["Código", "Linha", "Valor", "Regra"]];
    for (const l of asList(v.linhas)) linhas.push([l.codigo ?? "", l.nome || l.rotulo || "", num(l.valor), l.regra || ""]);
    return arquivo(`projeto-dre-${q.tab || "projeto"}-${q.id || ""}.xlsx`, [{ nome: "Projeto DRE", linhas }]);
  }
  if (resto === "funcionarios.xlsx") {
    const rows = await all("SELECT * FROM funcionarios ORDER BY nome");
    const cols = rows.length ? Object.keys(rows[0]).filter((c) => !/senha|hash|salt|token/i.test(c)) : ["nome"];
    const linhas = [cols, ...rows.map((r) => cols.map((c) => {
      const v = r[c]; return v === null || v === undefined ? "" : (typeof v === "object" ? JSON.stringify(v) : v);
    }))];
    return arquivo("funcionarios.xlsx", [{ nome: "Funcionários", linhas }]);
  }
  return { tratado: false };
}

async function rotaRelatorios(method, sub, body, queryParams, quem, ip, usuario) {
  const partes = String(sub || "").split("/").filter(Boolean);
  if (partes[0] === "export") return exportarXlsx(method, partes.slice(1).join("/"), queryParams || {});
  if (partes[0] !== "relatorios") return { tratado: false };
  const q = queryParams || {};
  const corpo = asMap(body);
  const resto = partes.slice(1).join("/");
  const p = await cadastros.paramsGet();
  const { ano, mes } = anoMesDe(q, p, corpo);
  const visao = visaoDe(q);
  const soGet = () => { if (method !== "GET") throw new ApiError("Método não permitido nesta rota.", 405); };
  const soPut = () => { if (method !== "PUT") throw new ApiError("Método não permitido nesta rota.", 405); };

  if (resto === "") {
    soGet();
    return ok({
      rotas: ["comercial", "leads", "orcado", "metas", "dre", "dre/origem", "painel",
        "mensal", "kpis", "dre-contabil", "planejamento", "estoque", "projeto360",
        "parametros", "dados-mensais"],
      ano, mes, visao: visao.toLowerCase(),
    });
  }
  if (resto === "comercial") { soGet(); return ok(await relComercial(ano, mes, visao)); }
  if (resto === "leads") { soPut(); return ok(await salvarLeads(corpo, quem, ip)); }
  if (resto === "orcado") {
    if (method === "GET") return ok(await relOrcado(ano, mes, visao, p));
    soPut(); return ok(await salvarOrcado(corpo, quem, ip));
  }
  if (resto === "metas") {
    if (method === "GET") return ok(await relMetas(p));
    soPut(); return ok(await salvarMetas(corpo, quem, ip, p));
  }
  if (resto === "dre" || resto === "dre/origem") {
    soGet();
    const r = await indicadores.rotaIndicadores("GET", resto, {},
      { ano: String(ano), visao, codigo: q.codigo, mes: q.mes }, {});
    const valor = { ...r.valor };
    if (resto === "dre") {
      valor.observacao = "DRE gerencial (plano 1–73): receita de instalação/manutenção só no mês da entrega técnica; visão total elimina as linhas intragrupo 51/52.";
    }
    return ok(valor);
  }
  if (resto === "kpis") {
    soGet();
    const lista = await itens();
    const r = await indicadores.rotaIndicadores("GET", "kpis", {},
      { ano: String(ano), visao }, { itensContas: async () => lista });
    return ok(r.valor);
  }
  if (resto === "painel") { soGet(); return ok(await relPainel(ano, mes, visao, p)); }
  if (resto === "mensal") { soGet(); return ok(await relMensal(ano, mes, visao, p)); }
  if (resto === "dre-contabil") { soGet(); return ok(await relDreContabil(ano, visao, p)); }
  if (resto === "planejamento") {
    if (method === "GET") return ok(await relPlanejamento(ano, mes, visao, p));
    soPut(); return ok(await salvarPlanejamento(corpo, quem, ip, ano, mes, visao, p));
  }
  if (resto === "estoque") { soGet(); return ok(await relEstoque(ano, mes)); }
  if (resto === "projeto360") { soGet(); return ok(await relProjeto360(q, p)); }
  if (resto === "parametros") {
    if (method === "GET") return ok(await relParametros());
    soPut(); return ok(await salvarParametros(corpo, quem, ip));
  }
  if (resto === "dados-mensais") {
    if (method !== "GET" && method !== "PUT") throw new ApiError("Método não permitido nesta rota.", 405);
    return ok(await relDadosMensais(method, corpo, { ano: String(ano) }));
  }
  throw new ApiError(`Rota de relatórios não encontrada (${sub}).`, 404);
}

module.exports = {
  rotaRelatorios, relComercial, relOrcado, relMetas, relPainel, relMensal,
  relDreContabil, relPlanejamento, relEstoque, relProjeto360,
};
