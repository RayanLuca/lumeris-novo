"use strict";
// Relatórios do sistema do notebook, com as mesmas contas (23/12/2026):
//   GET comercial · GET/PUT relatorio (semanal/mensal) · GET dre-contabil (e simulador) · GET planejamento
// Porte de relatorio.py, dre_contabil.py e planejamento.py. A DRE vem de indicadores.js e os títulos de financeiro.js:
// aqui não há segunda conta de receita, custo ou saldo.
const { one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { truthy, ou, s, str, num, toInt, parseDate, diasNoMes, isoDia, somarDias, hojeIso, normEmpresa, asList, asMap } = require("./_util");
const { paramsGet } = require("./cadastros");
const ind = require("./indicadores");
const financeiro = require("./financeiro");
const conc = require("./banco-conciliacao");
const comercial = require("./comercial");
const fiscal = require("./fiscal");
const R = require("./fiscal-regras");
const estoqueBase = require("./estoque-base");
const { converterCodigoComercial } = require("./projeto-codigo");

const EMPRESAS = ["ILUMINAR", "LUMERIS"];
const r2 = (x) => R.pyRound(num(x), 2);
const r4 = (x) => R.pyRound(num(x), 4);
const somaDe = (l, f = (x) => x) => l.reduce((a, x) => a + f(x), 0);
const MIN = "0001-01-01";
const maior = (...d) => { const l = d.filter(Boolean); return l.length ? l.reduce((a, b) => (a > b ? a : b)) : null; };
const menor = (l) => l.reduce((a, b) => (a < b ? a : b));
const anoDe = (d) => Number(d.slice(0, 4)), mesDe = (d) => Number(d.slice(5, 7));
const fimMes = (a, m) => isoDia(a, m, diasNoMes(a, m));
const dataBr = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const simplesNome = (regime) => s(regime).trim().toLowerCase().startsWith("simples");
const semAcento = (t) => s(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const normTxt = (t) => s(t).normalize("NFKD").replace(/[^\x00-\x7F]/g, "").toLowerCase().split(/\s+/).filter(Boolean).join(" ");
const porTexto = (f) => (a, b) => { const x = f(a), y = f(b); return x < y ? -1 : x > y ? 1 : 0; };
function visaoDe(q) {
  const v = s(ou(q.visao, "TOTAL")).toUpperCase();
  if (v !== "TOTAL" && !EMPRESAS.includes(v)) throw new ApiError("Empresa inválida.");
  return v;
}

// ================================================================== relatório semanal / mensal
const CONTAS = [["saldo_inter_iluminar", "Inter Iluminar"], ["saldo_inter_lumeris", "Inter Lumeris"],
  ["saldo_santander_iluminar", "Santander Ilu"], ["saldo_santander_lumeris", "Santander Lum"]];
const GRUPOS = ["Fornecedores", "Folha", "Impostos", "Despesas Fixas", "Outros pagamentos", "Terceirizado"];
// palavras-chave (sem acento, minúsculas) por grupo; vale o primeiro grupo da lista que casar
const REGRAS = [
  ["Terceirizado", /terceiriz|instalador|instalacao|mao de obra/],
  ["Folha", /salari|folha|pro-?labore|ferias|13o|decimo|vale|beneficio|cooperad|estagi|rescis|adiantamento|flash/],
  ["Impostos", /imposto|darf|\bdas\b|\biss\b|\binss\b|fgts|irpj|csll|\bpis\b|cofins|icms|simples|tribut|retencao/],
  ["Fornecedores", /compra|fornecedor|\bkit|material|frete|estoque|ferramenta|mercadoria|equipamento/],
  ["Despesas Fixas", /aluguel|energia|internet|telefon|agua|condominio|software|contab|seguro|tarifa|limpeza|manutencao predial|sindicato/],
];
function grupoPadrao(categoria, fornecedor) {
  const t = `${normTxt(categoria)} | ${normTxt(fornecedor)}`;
  const g = REGRAS.find(([, re]) => re.test(t));
  return g ? g[0] : "Outros pagamentos";
}
const UPSERT = "INSERT INTO relatorio_manual (inicio, fim, chave, valor, texto) VALUES ($1,$2,$3,$4,$5) " +
  "ON CONFLICT (inicio, fim, chave) DO UPDATE SET valor=EXCLUDED.valor, texto=EXCLUDED.texto";
async function salvarManual(inicio, fim, saldos0, anterior) {
  if (!parseDate(inicio) || !parseDate(fim)) throw new ApiError("Período inválido.");
  const saldos = asMap(saldos0);
  const linhas = [...CONTAS.map(([c]) => [c, saldos[c]]), ["saldo_anterior", anterior]].map(([c, v]) => {
    if (v === null || v === undefined || v === "") return [c, null];
    const n = typeof v === "number" ? v : Number(String(v).trim());
    if (!Number.isFinite(n) || String(v).trim() === "") throw new ApiError("Saldo inválido: use só números.");
    return [c, n];
  });
  await transacao(async (cx) => {
    for (const [c, v] of linhas) {
      if (v === null) await cx.query("DELETE FROM relatorio_manual WHERE inicio=$1 AND fim=$2 AND chave=$3", [inicio, fim, c]);
      else await cx.query(UPSERT, [inicio, fim, c, v, null]);
    }
  });
}
async function salvarGrupo(categoria, grupo) {
  const chave = `grupo:${normTxt(categoria)}`;
  await transacao(async (cx) => {
    if (!GRUPOS.includes(grupo)) await cx.query("DELETE FROM relatorio_manual WHERE inicio='*' AND fim='*' AND chave=$1", [chave]);
    else await cx.query(UPSERT, ["*", "*", chave, null, grupo]);
  });
}

// Data em que o projeto foi totalmente recebido: a do recebimento final; sem ela, a última data conhecida.
function dataEncerramento(r) {
  const fin = parseDate(r.data_final);
  if (fin) return fin;
  const con = parseDate(r.data_conclusao);
  return maior(parseDate(r.data_entrada), num(r.final) > 0 ? con : null) || con || MIN;
}
// O ID do contrato repete a cada boleto e às vezes só o sufixo muda (LMN 316-08-26, LMN 316-08-27): vale o que vem antes do hífen.
const chaveContrato = (r) => normTxt(r.id_contrato).split("-")[0].trim() || normTxt(r.cliente);
async function primeiraVez(chave, hoje) {
  const r = await one("SELECT visto FROM contratos_visto WHERE chave=$1", [chave]);
  if (r) return parseDate(r.visto) || hoje;
  await transacao((cx) => cx.query("INSERT INTO contratos_visto (chave, visto) VALUES ($1,$2) ON CONFLICT DO NOTHING", [chave, hoje]));
  return hoje;
}
// Projetos com tipo, início, saldo a receber e a data em que ficaram totalmente recebidos (qualquer saldo mantém em aberto).
async function projetosFin(p, data, hoje) {
  const out = [], baixaDe = (t, id) => ind.baixa(data, t, id);
  for (const [tipo, tab, iniK, sub] of [["LE", "instalacao", "inicio", "instalação"], ["LMN", "manutencao", "data", "manutenção"]]) {
    for (const r of asList(data[tab])) {
      const venda = num(r.venda_valor);
      const x = { tipo, sub, nome: `${converterCodigoComercial(r.id_projeto)} ${s(r.cliente)}`.trim(), inicio: parseDate(r[iniK]) || MIN, enc: null, saldo: 0,
        aviso: "", empresa: ind.empresaDo(r, p) };
      out.push(x);
      if (venda <= 0) {
        if (s(tab === "instalacao" ? r.status_projeto : r.status_fin).trim().toUpperCase() === "FINALIZADO") {
          x.enc = parseDate(r.data_final) || parseDate(r.data_conclusao) || MIN;
        } else x.aviso = "sem valor de venda preenchido";
        continue;
      }
      const bx = baixaDe(tab, r.id);
      const saldo = r2(venda - ind.recebidoBase(tab, r) - (bx ? bx[0] : 0));
      const antigo = num(r.entrada) + num(r.final) > 0 || truthy(r.data_final) || truthy(r.data_entrada);
      const dBx = (bx && parseDate(bx[1])) || MIN;
      if (saldo <= 0.005) x.enc = bx && !antigo ? dBx : maior(dataEncerramento(r), dBx);
      x.saldo = Math.max(saldo, 0);
    }
  }
  const contratos = new Map();
  for (const r of asList(data.continua)) {
    const k = chaveContrato(r);
    if (k) contratos.set(k, [...(contratos.get(k) || []), r]);
  }
  for (const [k, linhas] of contratos) {
    const abertas = linhas.filter((r) => s(r.status).trim().toUpperCase() !== "PAGO");
    const datas = linhas.map((r) => parseDate(r.vencimento)).filter(Boolean), recs = linhas.map((r) => parseDate(r.data_recebimento)).filter(Boolean);
    let inicio = datas.length ? menor(datas) : MIN;
    if (inicio > hoje) inicio = menor([inicio, await primeiraVez(k, hoje)]);   // 1º boleto no futuro: vale desde que apareceu aqui
    out.push({ tipo: "LMN", sub: "contínua", nome: `${converterCodigoComercial(linhas[0].id_contrato)} ${s(linhas[0].cliente)} (contínua)`.trim(), inicio,
      enc: abertas.length ? null : maior(...recs, ...datas) || MIN, saldo: r2(somaDe(abertas, (r) => num(r.venda_valor))), aviso: "",
      empresa: ind.empresaDo(linhas[0], p, "continua") });
  }
  for (const r of asList(data.seguros)) {
    const valor = num(r.valor);
    if (valor <= 0) continue;
    const bx = baixaDe("seguros", r.id), saldo = r2(valor - num(r.recebido) - (bx ? bx[0] : 0));
    out.push({ tipo: "IMS/LSS", sub: "seguro/monitoramento", nome: `${converterCodigoComercial(r.numero)} ${s(r.cliente)}`.trim(), inicio: parseDate(r.data) || MIN,
      enc: saldo > 0.005 ? null : maior(parseDate(r.data_recebimento), bx ? parseDate(bx[1]) : null) || parseDate(r.data) || MIN,
      saldo: Math.max(saldo, 0), aviso: "", empresa: ind.empresaDo(r, p, "seguros") });
  }
  return out;
}
async function projetosBloco(p, data, ini, fim, visao, hoje) {
  const todos = (await projetosFin(p, data, hoje)).filter((x) => visao === "TOTAL" || x.empresa === visao);
  const aberto = (d) => todos.filter((x) => x.inicio <= d && (x.enc === null || x.enc > d));
  const ant = aberto(somarDias(ini, -1)), atu = aberto(fim);
  const novos = todos.filter((x) => ini <= x.inicio && x.inicio <= fim), enc = todos.filter((x) => x.enc !== null && ini <= x.enc && x.enc <= fim);
  const porTipo = (f) => Object.fromEntries(["LMN", "LE", "IMS/LSS"].map((t) => [t, f(t)]));
  const cont = (l) => porTipo((t) => l.filter((x) => x.tipo === t).length);
  const nomes = (l) => porTipo((t) => l.filter((x) => x.tipo === t).map((x) => x.nome).sort(porTexto((x) => x)));
  const dentro = new Set(atu);
  const fora = todos.filter((x) => !dentro.has(x)).map((x) => {
    const d = x.inicio > fim ? null : x.enc, ok = d && d > MIN;
    return { tipo: x.tipo, sub: x.sub, nome: x.nome, data: ok ? d : null,
      motivo: x.inicio > fim ? `início em ${dataBr(x.inicio)}, depois do período` : `totalmente recebido${ok ? ` em ${dataBr(d)}` : ""}` };
  }).sort((a, b) => -porTexto((x) => x.data || "")(a, b)).slice(0, 120);
  return {
    total_anterior: ant.length, encerrados: enc.length, novos: novos.length, total_atualizado: atu.length,
    atualizado_por_tipo: cont(atu), anterior_por_tipo: cont(ant), novos_por_tipo: cont(novos), encerrados_por_tipo: cont(enc),
    encerrados_lista: nomes(enc), novos_lista: nomes(novos),
    mn_detalhe: { manutencao: atu.filter((x) => x.sub === "manutenção").length, continua: atu.filter((x) => x.sub === "contínua").length },
    fora_lista: fora,
    abertos_lista: atu.map(({ tipo, sub, nome, saldo, aviso }) => ({ tipo, sub, nome, saldo, aviso }))
      .sort((a, b) => porTexto((x) => x.tipo)(a, b) || b.saldo - a.saldo),
  };
}
// O CAIXA DO PERÍODO: extrato + baixas sem extrato das contas correntes, sem transferência entre contas e sem aplicação/resgate.
async function caixaRealizado(de, ate, empresa) {
  const t = { recebimentos: 0, pagamentos: 0, transferencias: 0, aplicacoes: 0, resgates: 0, nao_conciliado_recebimentos: 0,
    nao_conciliado_pagamentos: 0, em_aberto_receitas: 0, em_aberto_despesas: 0 };
  for (const l of asList((await conc.extrato({ de, ate, empresa })).linhas)) {
    if (truthy(l.arquivado)) continue;
    const v = num(l.valor), a = Math.abs(v);
    if (l.fonte !== "banco" && l.fonte !== "baixa") {
      if (l.tipo !== "transferencia" && l.tipo !== "investimento") t[v > 0 ? "em_aberto_receitas" : "em_aberto_despesas"] += a;
    } else if (l.tipo === "transferencia") t.transferencias += a;
    else if (l.tipo === "investimento") t[v > 0 ? "resgates" : "aplicacoes"] += a;
    else {
      t[v > 0 ? "recebimentos" : "pagamentos"] += a;
      if (l.fonte === "banco" && l.situacao === "Não conciliado") t[`nao_conciliado_${v > 0 ? "recebimentos" : "pagamentos"}`] += a;
    }
  }
  const out = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, r2(v)]));
  out.resultado = r2(t.recebimentos - t.pagamentos);
  return out;
}
async function relatorioPeriodo(inicio, fim, visao) {
  const ini = parseDate(inicio), end = parseDate(fim), hoje = hojeIso();
  if (!ini || !end || end < ini) throw new ApiError("Período inválido.");
  const { p, data } = await ind.loadAll(await paramsGet());
  const daVisao = (t) => visao === "TOTAL" || t.empresa === visao;
  const { titulos, extrato } = await financeiro.titulosConciliados(financeiro.poolDb);
  const lans = titulos.filter((t) => (t.origem === "lancamento" || t.origem === "custo") && daVisao(t));
  const baixado = (t) => /^(Conciliado|Baixado)/.test(s(t.status_conciliacao));
  const noPeriodo = (v) => { const d = parseDate(v); return !!d && ini <= d && d <= end; };

  // ---- entradas: lançamentos avulsos + saldos de clientes (Contas a receber)
  const corte = hoje < end ? hoje : end, limite = maior(fimMes(anoDe(end), mesDe(end)), end);
  const receber = lans.filter((t) => t.tipo === "receber" && t.valor_sinal !== null && t.valor_sinal !== undefined);
  const item = (t, venc, dt) => ({ cliente: ou(t.cliente, null), vencimento: venc, data: dt, v: Math.abs(num(t.valor_sinal ?? t.valor)) });
  const realizados = receber.filter((t) => baixado(t) && noPeriodo(t.data_baixa)).map((t) => item(t, null, t.data_baixa));
  const abertos = receber.filter((t) => !baixado(t) && parseDate(t.data_efetiva)).map((t) => item(t, parseDate(t.data_efetiva)));
  const cli = (await financeiro.itensContas()).itens.filter((t) => t.tipo === "receber" && t.origem !== "lancamento" && daVisao(t));
  const semPrev = [];
  for (const t of cli) {
    const x = item({ cliente: t.cliente, valor: t.valor }, truthy(t.data_efetiva) ? parseDate(t.data_efetiva) : null, t.baixa_data);
    if (t.status !== "Baixado") (x.vencimento ? abertos : semPrev).push(x);
    else if (!truthy(t.historico) && noPeriodo(t.baixa_data)) realizados.push(x);
  }
  const vencidos = abertos.filter((x) => x.vencimento < corte), pendentes = abertos.filter((x) => corte <= x.vencimento && x.vencimento <= limite);
  const soma = (l) => r2(somaDe(l, (x) => x.v));
  const [qtdNf, valNf] = ind.semNfAte(p, data, visao, end);

  // ---- saídas realizadas, por grupo
  const salvos = {};
  for (const r of await all("SELECT chave, texto FROM relatorio_manual WHERE inicio='*' AND fim='*' AND chave LIKE 'grupo:%'")) salvos[r.chave.slice(6)] = r.texto;
  const grupos = Object.fromEntries(GRUPOS.map((g) => [g, 0])), detalhe = [];
  for (const t of lans) {
    if (t.tipo !== "pagar" || t.valor_sinal === null || t.valor_sinal === undefined || !baixado(t) || !noPeriodo(t.data_baixa)) continue;
    const cat = s(t.categoria), salvo = salvos[normTxt(cat)];
    const g = salvo || grupoPadrao(cat, `${s(t.cliente)} ${s(t.descricao)}`), v = Math.abs(t.valor_sinal);
    grupos[g] = (grupos[g] || 0) + v;
    detalhe.push({ data: t.data_baixa, fornecedor: ou(t.cliente, null), categoria: cat, grupo: g, valor: r2(v), automatico: !(normTxt(cat) in salvos) });
  }
  detalhe.sort((a, b) => porTexto((x) => x.grupo)(a, b) || porTexto((x) => s(x.data))(a, b));

  // ---- saldos digitados
  const man = {};
  for (const r of await all("SELECT chave, valor FROM relatorio_manual WHERE inicio=$1 AND fim=$2", [inicio, fim])) man[r.chave] = r.valor;
  const contas = CONTAS.map(([chave, nome]) => ({ chave, nome, valor: man[chave] ?? null }));
  const inf = contas.filter((c) => c.valor !== null).map((c) => num(c.valor));
  const saldoAtual = inf.length ? r2(somaDe(inf)) : null, antManual = man.saldo_anterior ?? null;
  const ANTERIOR = "chave LIKE 'saldo\\_%' AND chave<>'saldo_anterior'";
  const ref = await one(`SELECT inicio, fim FROM relatorio_manual WHERE fim=$1 AND ${ANTERIOR} LIMIT 1`, [somarDias(ini, -1)]);
  let antAuto = null;
  if (ref) {
    const v = (await all(`SELECT valor FROM relatorio_manual WHERE inicio=$1 AND fim=$2 AND ${ANTERIOR}`, [ref.inicio, ref.fim])).filter((r) => r.valor !== null);
    antAuto = v.length ? r2(somaDe(v, (r) => num(r.valor))) : null;
  }
  const anterior = antManual !== null ? antManual : antAuto;
  return {
    inicio: ini, fim: end, visao, caixa: await caixaRealizado(ini, end, visao === "TOTAL" ? "" : visao),
    contas, saldo_atual: saldoAtual, saldo_anterior: anterior,
    saldo_anterior_origem: antManual !== null ? "manual" : antAuto !== null ? "relatório anterior" : null,
    variacao_caixa: saldoAtual !== null && anterior !== null ? r2(saldoAtual - anterior) : null,
    entradas: {
      em_aberto: soma(pendentes) + soma(vencidos), pendentes: soma(pendentes), vencidos: soma(vencidos),
      recebido_novo: soma(realizados), realizados: soma(realizados), sem_previsao: soma(semPrev), sem_previsao_qtd: semPrev.length,
      a_faturar: r2(valNf), a_faturar_qtd: qtdNf,
      vencidos_lista: vencidos.sort(porTexto((x) => x.vencimento)).map((x) => ({ cliente: x.cliente, vencimento: x.vencimento, valor: x.v })),
      realizados_lista: realizados.sort(porTexto((x) => s(x.data))).map((x) => ({ cliente: x.cliente, data: x.data, valor: x.v })),
    },
    saidas: { grupos: GRUPOS.map((g) => ({ grupo: g, valor: r2(grupos[g]) })), total: r2(somaDe(Object.values(grupos))), detalhe },
    projetos: await projetosBloco(p, data, ini, end, visao, hoje),
    tem_extrato: extrato.length > 0, grupos_disponiveis: GRUPOS,
  };
}
async function rotaPeriodo(method, q0, corpo) {
  let q = { ...q0 };
  if (method === "PUT") {
    if (corpo.grupo_categoria !== null && corpo.grupo_categoria !== undefined) await salvarGrupo(corpo.grupo_categoria, corpo.grupo);
    else await salvarManual(corpo.inicio, corpo.fim, corpo.saldos, corpo.saldo_anterior);
    q = { inicio: ou(corpo.inicio, q.inicio), fim: ou(corpo.fim, q.fim), visao: ou(corpo.visao, q.visao) };
  } else if (method !== "GET") throw new ApiError("Método não permitido.", 405);
  if (!truthy(q.inicio) || !truthy(q.fim)) {
    const h = hojeIso();
    if (q.modo === "mes") { q.inicio = `${h.slice(0, 7)}-01`; q.fim = fimMes(anoDe(h), mesDe(h)); }
    else { q.inicio = somarDias(h, -((new Date(`${h}T12:00:00Z`).getUTCDay() + 6) % 7)); q.fim = somarDias(q.inicio, 6); }   // segunda a domingo
  }
  return relatorioPeriodo(q.inicio, q.fim, visaoDe(q));
}

// ================================================================== DRE contábil
// Receita pelas notas emitidas, na competência. Iluminar (Lucro Real): ISS, ICMS, PIS/COFINS sem créditos, IRPJ/CSLL no fim do
// trimestre. Lumeris (Simples): DAS pela alíquota efetiva. Regras confirmadas com o contador em 26/11 e 1º/12/2026.
const PIS = 0.0165, COFINS = 0.076, PIS_FIN = 0.0065, COFINS_FIN = 0.04, ANO_CBS = 2027;
const IRPJ = 0.15, ADICIONAL = 0.10, LIMITE_ADICIONAL_TRI = 60000, CSLL = 0.09, LIMITE_COMPENSACAO = 0.30;
const COD_MATERIAIS = [14, 15, 16, 17, 18, 19], COD_MAT_PROJETO = [14, 15, 16], COD_REPASSE = 68;
const PROJETOS_NOTA = ["instalacao", "manutencao", "continua", "seguros"];
const z12 = () => Array(12).fill(0), LETRAS = (t) => semAcento(t).split(/\s+/).filter(Boolean).join(" ");
const dataNota = (n) => parseDate(s(ou(n.competencia, n.data_emissao)).slice(0, 10));

async function notasComOperacao() {
  const cfgs = {};
  const lista = await fiscal._internos.notas({});
  for (const n of lista) {
    if (!cfgs[n.empresa]) cfgs[n.empresa] = await fiscal._internos.empresaCfg(n.empresa);
    n._cfg = cfgs[n.empresa];
    n._op = n.tipo === "NFE" ? R.operacaoDaNota(n, n._cfg) : {};
    n._venda = n.tipo !== "NFE" || (truthy(n._op.receita) && n._op.tp === 1 && n._op.chave !== "devolucao_venda");
  }
  return lista;
}
function notasDoAno(lista, ano) {
  const out = Object.fromEntries(EMPRESAS.map((e) => [e, Array.from({ length: 12 }, () => ({ receita: 0, mercadorias: 0, servicos: 0, iss: 0,
    iss_estimado: 0, icms: 0, cbs: 0, ibs: 0, notas: [] }))]));
  const canceladas = [];
  for (const n of lista) {
    const d = dataNota(n);
    if (!d || anoDe(d) !== ano || !out[n.empresa]) continue;
    const v = asMap(n.valores);
    let total = num(v.total);
    const resumo = { id: n.id, tipo: n.tipo, numero: n.numero ?? null, data: d, status: n.status, cliente: asMap(n.tomador).nome ?? null, total: r2(total) };
    if (n.status === "cancelada") { canceladas.push({ ...resumo, empresa: n.empresa }); continue; }
    if (!R.EMITIDAS.includes(n.status)) continue;
    if (n._op.chave === "devolucao_venda") total = -total;       // devolução de venda reduz a receita do mês
    else if (!n._venda) continue;                                // remessa, retorno, compra: não é receita
    const x = out[n.empresa][mesDe(d) - 1], sinal = total < 0 ? -1 : 1;
    x.receita += total;
    x[n.tipo === "NFSE" ? "servicos" : "mercadorias"] += total;
    if (n.tipo === "NFSE") {
      let iss = num(v.iss);
      if (!iss && total && !simplesNome(n._cfg.regime)) {
        iss = total * num(ou(n._cfg.nfse_aliq_iss, 5)) / 100;    // nota importada sem ISS: estima (não paga a menos)
        x.iss_estimado += iss;
      }
      x.iss += iss;
    } else x.icms += sinal * num(v.icms);
    x.cbs += sinal * num(v.cbs);
    x.ibs += sinal * num(v.ibs);
    x.notas.push({ ...resumo, total: r2(total), iss: r2(v.iss) });
  }
  return { out, canceladas };
}
function custosGerenciais(L, emp, mat) {
  const S = ind.seriesFromLines(L[emp], []), lin = (c) => L[emp][c] || z12();
  return { cmv: mat.cmv[emp], mat_serv: mat.servicos[emp], inst: S.inst, com: S.com, adm: S.adm,
    outras: S.outras.map((o, m) => o + lin(COD_REPASSE)[m]), fin: S.fin, rec_fin: z12().map((_, m) => lin(53)[m] + lin(54)[m] + lin(55)[m]) };
}
// Divide o material da DRE Financeiro (14 a 19) em CMV das NF-e e materiais aplicados nos serviços; cada um no mês da nota.
// Kit sem NF-e nossa fica fora: o fornecedor fatura direto ao cliente.
async function materiaisContabeis(p, data, ano, L, rastro, lista) {
  const cmv = Object.fromEntries(EMPRESAS.map((e) => [e, z12()]));
  const serv = Object.fromEntries(EMPRESAS.map((e) => [e, z12().map((_, m) => somaDe(COD_MATERIAIS, (c) => (L[e][c] ? L[e][c][m] : 0)))]));
  const aConferir = [], detalhe = [], notasProj = {}, avulsas = [];
  for (const n of lista) {
    const d = dataNota(n);
    if (!R.EMITIDAS.includes(n.status) || !d || !n._venda) continue;
    if (PROJETOS_NOTA.includes(n.vinc_tab) && truthy(n.vinc_ref)) {
      const x = (notasProj[`${n.vinc_tab}:${toInt(n.vinc_ref)}`] ||= {}), k = n.tipo === "NFE" ? "nfe" : "nfse";
      if (!x[k] || d < x[k][0]) x[k] = [d, n.numero ?? null];
    } else if (n.tipo === "NFE" && anoDe(d) === ano) avulsas.push([n, d]);
  }
  for (const y of [ano - 1, ano, ano + 1]) {
    let ry = rastro;
    if (y !== ano) { ry = {}; ind.collect(p, data, y, true, ry); }
    for (const [chave, itens] of Object.entries(ry)) {
      const [emp, c0, m0] = chave.split("|"), code = Number(c0), m = Number(m0);
      if (!COD_MAT_PROJETO.includes(code)) continue;
      for (const it of itens) {
        if (it.tipo !== "projeto" || !["instalacao", "manutencao"].includes(it.tab) || it.id === null || it.id === undefined || it.id === "") continue;
        const v = num(it.valor), nt = notasProj[`${it.tab}:${toInt(it.id)}`] || {}, rotulo = it.rotulo ?? null;
        if (y === ano) serv[emp][m] -= v;
        let alvo, numero = null, dest = serv, regra;
        if (nt.nfe) { [alvo, numero] = nt.nfe; dest = cmv; regra = "NF-e"; }
        else if (code === 14) {
          if (y === ano) detalhe.push({ empresa: emp, mes: m + 1, linha: "fora", projeto: rotulo, codigo: code, valor: r2(v),
            regra: "kit faturado pelo fornecedor direto ao cliente (sem NF-e nossa)", nota: null });
          continue;
        } else if (nt.nfse) { [alvo, numero] = nt.nfse; regra = "NFS-e"; }
        else { alvo = isoDia(y, m + 1, 1); regra = "entrega técnica (sem nota ligada ao projeto)"; }
        if (anoDe(alvo) !== ano) continue;
        dest[emp][mesDe(alvo) - 1] += v;
        detalhe.push({ empresa: emp, mes: mesDe(alvo), linha: dest === cmv ? "cmv" : "servicos", projeto: rotulo, codigo: code, valor: r2(v), regra, nota: numero });
      }
    }
  }
  let est = null;
  for (const [n, d] of avulsas) {                                  // NF-e sem projeto: baixas da nota ou custo médio do item
    const emp = cmv[n.empresa] ? n.empresa : "ILUMINAR";
    const ids = asList(asMap(n.servico).saidas_estoque).filter((i) => /^\d+$/.test(String(i))).map(Number);
    let custo = 0;
    if (ids.length) {
      for (const x of await all("SELECT s.data, s.valor, COALESCE(s.codigo_dre, c.codigo_dre) codigo_dre FROM estoque_saidas s " +
          "LEFT JOIN estoque_centros c ON c.id=s.centro_id WHERE s.id = ANY($1::bigint[])", [ids])) {
        const v = num(x.valor), ds = parseDate(x.data);
        custo += v;
        if (COD_MATERIAIS.includes(Number(x.codigo_dre)) && ds && anoDe(ds) === ano) serv[emp][mesDe(ds) - 1] -= v;   // já estava na DRE Financeiro
      }
    } else {
      est = est || { itens: await all("SELECT * FROM estoque_itens ORDER BY id"), ent: await estoqueBase.entradasPorItem({ all }) };
      for (const i of asList(n.itens)) {
        const qtd = num(i.qtd);
        if (qtd <= 0) continue;
        const cod = LETRAS(i.codigo), desc = LETRAS(i.descricao);
        const it = /^\d+$/.test(s(i.item_id)) ? est.itens.find((e) => Number(e.id) === Number(i.item_id))
          : est.itens.find((e) => (cod && LETRAS(e.codigo) === cod) || (desc && LETRAS(e.nome) === desc));
        const cu = it ? num(estoqueBase.custoNoDia(it, est.ent.get(it.id), d)) : 0;
        if (cu > 0) custo += qtd * cu;
        else aConferir.push({ empresa: emp, nota: n.numero ?? null, data: d, produto: ou(i.descricao, i.codigo) ?? null, qtd });
      }
    }
    cmv[emp][mesDe(d) - 1] += custo;
    detalhe.push({ empresa: emp, mes: mesDe(d), linha: "cmv", projeto: null, codigo: 15, valor: r2(custo),
      regra: `NF-e sem projeto${ids.length ? "" : " (custo médio do estoque)"}`, nota: n.numero ?? null });
  }
  return { cmv, servicos: serv, a_conferir: aConferir, detalhe };
}
const saldoPrejuizo = (p) => (s(p.lr_prejuizo_saldo).trim() === "" ? null : Math.max(0, num(p.lr_prejuizo_saldo)));
function desdePrejuizo(p) {      // trimestre (contado em sequência) em que passa a valer o saldo informado
  const m = /^(\d{4}).(\d{2})/.exec(s(p.lr_prejuizo_desde).trim());
  return m ? Number(m[1]) * 4 + Math.floor((Number(m[2]) - 1) / 3) : 0;
}
// Multa que não pode ser deduzida: a de infração e de trânsito (contador, 26/11/2026); mora, atraso e contratual podem.
function multaIndedutivel(descricao, categoria) {
  const t = semAcento(`${s(descricao)} ${s(categoria)}`);
  return t.includes("multa") && !["mora", "atraso", "contratu", "rescis", "juros"].some((x) => t.includes(x));
}
function impostoTrimestre(resultado, adicoes, saldo) {
  const antes = resultado + adicoes;
  let comp = antes > 0 ? antes * LIMITE_COMPENSACAO : 0;
  if (saldo !== null) comp = Math.min(comp, antes > 0 ? saldo : 0);
  const base = Math.max(0, antes - comp);
  return { resultado, adicoes, base_antes: antes, compensacao: comp, base, irpj: base * IRPJ,
    adicional: Math.max(0, base - LIMITE_ADICIONAL_TRI) * ADICIONAL, csll: base * CSLL };
}
async function dreDaEmpresa(p, emp, nts, custos, ano) {
  const simples = simplesNome((await one("SELECT regime FROM empresas WHERE nome=$1", [emp]) || {}).regime);
  const aliq = simples ? num(asMap(p._pis)[emp]) : 0, dasPago = z12(), adic = z12();
  for (const r of await all("SELECT mes, codigo, valor, descricao, categoria FROM custos WHERE ano=$1 AND COALESCE(empresa,'')=$2 " +
      "AND UPPER(COALESCE(status,''))='OK' ORDER BY id", [ano, emp])) {
    const m = Number(r.mes) - 1;
    if (!(m >= 0 && m < 12)) continue;
    if (Number(r.codigo) === 10) dasPago[m] += num(r.valor);
    if (multaIndedutivel(r.descricao, r.categoria)) adic[m] += num(r.valor);
  }
  const meses = nts.map((x, m) => {
    const rb = x.receita, c = Object.fromEntries(Object.entries(custos).map(([k, v]) => [k, v[m]]));
    const ded = simples ? { das: rb * aliq } : ano < ANO_CBS ? { iss: x.iss, icms: x.icms, pis: rb * PIS, cofins: rb * COFINS }
      : { iss: x.iss, icms: x.icms, cbs: x.cbs, ibs: x.ibs };
    const tot = somaDe(Object.values(ded)), rl = rb - tot, bruto = rl - c.cmv - c.mat_serv - c.inst;
    const oper = bruto - c.com - c.adm + c.outras, pcFin = !simples && ano < ANO_CBS ? c.rec_fin * (PIS_FIN + COFINS_FIN) : 0;
    return { mes: m + 1, receita: rb, mercadorias: x.mercadorias, servicos: x.servicos, deducoes: ded, total_deducoes: tot, receita_liquida: rl,
      cmv: c.cmv, materiais_servicos: c.mat_serv, instalacao: c.inst, lucro_bruto: bruto, comerciais: c.com, administrativas: c.adm,
      outras: c.outras, resultado_operacional: oper, financeiro: c.fin, pis_cofins_financeiro: pcFin, lair: oper + c.fin - pcFin,
      irpj: 0, csll: 0, adicional: 0, iss_estimado: x.iss_estimado, notas: x.notas, das_pago: dasPago[m] };
  });
  const trimestres = [];
  if (!simples) {
    const dep = num(p.lr_depreciacao_mensal), informado = saldoPrejuizo(p), desde = desdePrejuizo(p);
    let saldo = null;
    for (const mm of meses) { mm.depreciacao = dep; mm.lair -= dep; mm.adicoes = adic[mm.mes - 1]; }
    for (let t = 0; t < 4; t++) {
      if (informado !== null && saldo === null && ano * 4 + t >= desde) saldo = informado;
      let acum = 0, acumAdic = 0;
      const tri = meses.slice(t * 3, t * 3 + 3);
      for (const mm of tri) { acum += mm.lair; acumAdic += mm.adicoes; mm.trimestre_lair = acum; }
      const dev = impostoTrimestre(acum, acumAdic, saldo);
      Object.assign(tri[2], { irpj: dev.irpj, adicional: dev.adicional, csll: dev.csll });   // o imposto só aparece no fim do trimestre
      if (tri.some((mm) => mm.receita || mm.lair)) {
        trimestres.push({ trimestre: t + 1, ...Object.fromEntries(Object.entries(dev).map(([k, v]) => [k, r2(v)])), saldo_prejuizo_antes: saldo === null ? null : r2(saldo) });
      }
      if (saldo !== null) saldo = saldo - dev.compensacao + Math.max(0, -(acum + acumAdic));
    }
  }
  for (const mm of meses) {
    mm.irpj_total = mm.irpj + mm.adicional;
    mm.lucro_liquido = mm.lair - mm.irpj_total - mm.csll;
    for (const [k, v] of Object.entries(mm)) if (typeof v === "number" && k !== "mes") mm[k] = r2(v);
    for (const k of Object.keys(mm.deducoes)) mm.deducoes[k] = r2(mm.deducoes[k]);
  }
  return { empresa: emp, regime: simples ? "Simples Nacional" : "Lucro Real", simples, aliquota_das: simples ? R.pyRound(aliq, 6) : null, meses, trimestres };
}
async function dreContabil(ano, visao) {
  const { p, data } = await ind.loadAll(await paramsGet());
  const rastro = {}, { L } = ind.collect(p, data, ano, true, rastro), lista = await notasComOperacao();
  const mat = await materiaisContabeis(p, data, ano, L, rastro, lista), { out, canceladas } = notasDoAno(lista, ano);
  const emps = visao === "TOTAL" ? EMPRESAS : [visao], empresas = [];
  for (const e of emps) {
    empresas.push({ ...await dreDaEmpresa(p, e, out[e], custosGerenciais(L, e, mat), ano),
      materiais: { a_conferir: mat.a_conferir.filter((x) => x.empresa === e), detalhe: mat.detalhe.filter((x) => x.empresa === e) } });
  }
  return { ano, visao, empresas, canceladas: canceladas.filter((c) => emps.includes(c.empresa)),
    regras: { pis: PIS, cofins: COFINS, irpj: IRPJ, adicional: ADICIONAL, limite_adicional_trimestre: LIMITE_ADICIONAL_TRI, csll: CSLL, ano_cbs: ANO_CBS } };
}
const TIPOS_GASTO = {
  despesa: "Despesa ou serviço do trimestre (reduz o lucro)",
  bem_pequeno: "Bem de até R$ 1.200 por unidade, ou vida útil de até 1 ano (vira despesa na hora)",
  bem: "Bem do imobilizado acima de R$ 1.200 (reduz só pela depreciação)",
  estoque: "Compra de estoque (não reduz o lucro até ser vendido)",
};
// Quanto ainda dá para faturar no trimestre e quanto imposto cada faixa gera (Iluminar, Lucro Real).
async function simularTrimestre({ faturar, gasto, tipo, vida }) {
  const emp = "ILUMINAR", hoje = hojeIso(), ano = anoDe(hoje), atual = mesDe(hoje) - 1, tri = Math.floor(atual / 3), mesesTri = [0, 1, 2].map((k) => tri * 3 + k);
  const carga = await ind.loadAll(await paramsGet()), { p } = carga, calc = (await dreContabil(ano, emp)).empresas[0];
  if (calc.simples) throw new ApiError("O simulador é para empresa do Lucro Real.");
  const hist = historicoDre(carga, hoje, emp), margem = hist.margem || 0, fixos = ind.dreCompute(carga, emp, ano).series.fixos;
  const ateAgora = somaDe(mesesTri, (m) => calc.meses[m].lair), adicoes = somaDe(mesesTri, (m) => calc.meses[m].adicoes);
  const falta = somaDe(mesesTri.filter((m) => m >= atual), (m) => Math.max(0, hist.fixos_medio - fixos[m]));
  const restantes = mesesTri.filter((m) => m > atual).length;
  const efeito = gasto <= 0 ? 0 : tipo === "despesa" || tipo === "bem_pequeno" ? gasto : tipo === "bem" ? gasto / (Math.max(vida, 1) * 12) * Math.max(restantes + 1, 1) : 0;
  const prevista = ateAgora - falta - efeito, saldo = ano * 4 + tri >= desdePrejuizo(p) ? saldoPrejuizo(p) : null;
  const imp = (f) => impostoTrimestre(prevista + margem * f, adicoes, saldo);
  const cenario = (f) => {
    const r = imp(f), t = r.irpj + r.adicional + r.csll;
    return { faturar: r2(f), resultado: r2(r.resultado), base: r2(r.base), irpj: r2(r.irpj + r.adicional), csll: r2(r.csll), imposto: r2(t), lucro_depois: r2(r.resultado - t) };
  };
  const ate = (alvo) => {           // menor faturamento extra que leva a base do trimestre ao alvo
    if (margem <= 0) return null;
    if (imp(0).base >= alvo && alvo > 0) return 0;
    let lo = 0, hi = 1;
    while (imp(hi).base <= alvo && hi < 1e9) hi *= 2;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (imp(mid).base <= alvo) lo = mid; else hi = mid; }
    return r2(lo);
  };
  const agora = cenario(faturar);
  return {
    empresa: emp, ano, trimestre: tri + 1, hoje, meses: mesesTri.map((m) => m + 1), meses_restantes: restantes,
    resultado_ate_agora: r2(ateAgora), adicoes: r2(adicoes), custos_fixos_a_lancar: r2(falta), fixos_medio: hist.fixos_medio,
    depreciacao_mensal: num(p.lr_depreciacao_mensal),
    gasto: { valor: r2(gasto), tipo, tipo_nome: TIPOS_GASTO[tipo] || tipo, efeito: r2(efeito), vida_anos: vida },
    resultado_previsto: r2(prevista), margem: r4(margem), saldo_prejuizo: saldo, faturar_sem_imposto: ate(0), faturar_sem_adicional: ate(LIMITE_ADICIONAL_TRI),
    cenario: agora, a_cada_10_mil: r2(cenario(faturar + 10000).imposto - agora.imposto),
    cenarios: [0, 50000, 100000, 200000, 300000, 500000].map(cenario), tipos_gasto: TIPOS_GASTO,
  };
}

// ================================================================== fluxo de caixa de planejamento
const PADRAO_CONVERSAO = [0.30, 0.60, 0.80], JANELA = 3, EXECUCAO_DIAS = 45, RESERVA_EM_MESES = 12, META_PADRAO = 500000;
const RECORRENTES = { 23: "Veículos, combustível e ferramentas de obra", 24: "Garantia e pós-venda", 50: "Outras despesas operacionais",
  56: "Juros sobre empréstimos e financiamentos", 57: "Tarifas bancárias e IOF", 59: "Custo de antecipação de recebíveis",
  62: "EPI e segurança do trabalho", 65: "Rescisões trabalhistas" };
const COD_IMPOSTOS = [7, 8, 9, 10, 13, 66, 67], COD_VENDA = [14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 31];
const PENDENTE = /^(A INICIAR|EM ANDAMENTO|ATRASADO)/, EXECUTADO = /^(EXECUTADO|FINALIZADO)/;
const PADRAO_CUSTO = { instalacao: 0.65, manutencao: 0.35 }, PADRAO_IMPOSTO = 0.10;
const TABS = { instalacao: ["inicio", "status_projeto"], manutencao: ["data", "status_fin"] };
// mês como número em sequência (ano*12 + mês-1)
const seq = (d) => anoDe(d) * 12 + mesDe(d) - 1, txtSeq = (k) => `${Math.floor(k / 12)}-${String(k % 12 + 1).padStart(2, "0")}`;
// "Pagamento 03 x 16" e "Pagamento 04 x 16" são a mesma parcela
const chaveParcela = (d) => s(d).toLowerCase().replace(/[\d/]+/g, " ").replace(/(?<![\p{L}\p{N}_])x(?![\p{L}\p{N}_])/gu, " ").split(/\s+/).filter(Boolean).join(" ");

// De cada R$ 1 vendido, quanto entrou no mês da venda, até o seguinte e até 2 meses depois (só prazos já terminados).
async function conversao(p, data, hoje, visao) {
  const receb = {}, padrao = normEmpresa(p.empresa_conta_azul, "ILUMINAR"), atual = seq(hoje);
  for (const b of await all("SELECT origem, ref, baixa_data, COALESCE(baixa_valor, valor) v FROM contas_parcelas WHERE baixa_data IS NOT NULL")) {
    const d = parseDate(b.baixa_data);
    if (d) (receb[`${b.origem}:${b.ref}`] ||= []).push([seq(d), num(b.v)]);
  }
  const venda = [0, 0, 0], recebido = [0, 0, 0], n = [0, 0, 0];
  for (const [tab, [campo]] of Object.entries(TABS)) {
    for (const r of asList(data[tab])) {
      const d = parseDate(r[campo]), v = num(r.venda_valor);
      if (!d || v <= 0 || (visao !== "TOTAL" && normEmpresa(r.empresa, padrao) !== visao)) continue;
      for (let k = 0; k < 3; k++) {
        if (atual - seq(d) <= k) continue;
        venda[k] += v; n[k]++;
        for (const [m, x] of receb[`${tab}:${r.id}`] || []) if (m - seq(d) >= 0 && m - seq(d) <= k) recebido[k] += x;
      }
    }
  }
  const estimado = venda.map((v, k) => !(v > 0 && n[k] >= 3));
  const fr = venda.map((v, k) => (estimado[k] ? PADRAO_CONVERSAO[k] : Math.min(1, recebido[k] / v)));
  for (const k of [1, 2]) fr[k] = Math.max(fr[k], fr[k - 1]);
  return { mes0: r4(fr[0]), ate_mes1: r4(fr[1]), ate_mes2: r4(fr[2]), projetos: n, estimado, vendido: venda.map(r2), recebido: recebido.map(r2) };
}
// Média dos custos fixos (últimos 3 meses fechados com fixo lançado) e margem de contribuição da DRE.
function historicoDre(carga, hoje, visao) {
  const det = [];
  for (const ano of [anoDe(hoje) - 1, anoDe(hoje)]) {
    const S = ind.dreCompute(carga, visao, ano).series;
    for (let m = 0; m < 12 && ano * 12 + m < seq(hoje); m++) {
      if (S.fixos[m] || S.rb[m]) det.push({ mes: txtSeq(ano * 12 + m), fixos: r2(S.fixos[m]), receita: r2(S.rb[m]), variaveis: r2(S.variaveis[m] + S.ded[m]), _f: S.fixos[m], _vd: S.ded[m] + S.variaveis[m] });
    }
  }
  // começa no 1º mês com fixo de verdade (pelo menos 20% do maior): mês antigo quase vazio puxaria a média para baixo
  const teto = det.length ? Math.max(...det.map((d) => d._f)) : 0;
  let ini = det.findIndex((d) => d._f > 0 && d._f >= 0.2 * teto);
  if (ini < 0) ini = det.length;
  const de = Math.max(ini, det.length - JANELA), usados = det.slice(de);
  const rb = somaDe(usados, (d) => d.receita), vd = somaDe(usados, (d) => d._vd);
  return { fixos_medio: usados.length ? r2(somaDe(usados, (d) => d._f) / usados.length) : 0, margem: rb > 0 ? r4(1 - vd / rb) : null,
    meses: det.length, meses_fixos: usados.length, detalhe: det.map(({ _f, _vd, ...d }, i) => ({ ...d, usado_fixos: i >= de })) };
}
async function modeloParcelas(natureza) {
  const out = [];
  for (const r of await all("SELECT * FROM custos_modelo WHERE COALESCE(ativo, 1)=1 ORDER BY id")) {
    const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(s(r.parcela)), ref = truthy(r.parcela_ref) ? parseDate(`${r.parcela_ref}-01`) : null;
    if (m && ref && natureza[r.codigo] !== "Fixo") out.push({ ...r, n: Number(m[1]), total: Number(m[2]), ref: seq(ref), chave: chaveParcela(r.descricao) });
  }
  return out;
}
function recorrentes(custos, hoje, visao, padrao, chaves) {
  const k = (r) => (truthy(r.ano) && truthy(r.mes) ? Number(r.ano) * 12 + Number(r.mes) - 1 : -1);
  const com = new Set(custos.filter((r) => num(r.valor) > 0).map(k));
  const meses = Array.from({ length: 12 }, (_, i) => seq(hoje) - 1 - i).filter((x) => com.has(x)).slice(0, JANELA).sort((a, b) => a - b);
  if (!meses.length) return { meses: [], linhas: [], total: [], media: 0 };
  const por = Object.fromEntries(Object.keys(RECORRENTES).map((c) => [c, meses.map(() => 0)]));
  for (const r of custos) {
    const i = meses.indexOf(k(r));
    if (i < 0 || !por[r.codigo] || num(r.valor) <= 0 || s(r.status).trim().toUpperCase() === "PAUSADO" || chaves.has(chaveParcela(r.descricao))) continue;
    if (visao === "TOTAL" || normEmpresa(r.empresa, padrao) === visao) por[r.codigo][i] += num(r.valor);
  }
  const linhas = Object.entries(por).filter(([, v]) => v.some(Boolean))
    .map(([c, v]) => ({ codigo: Number(c), nome: RECORRENTES[c], valores: v.map(r2), media: r2(somaDe(v) / meses.length) }));
  const total = meses.map((_, i) => r2(somaDe(linhas, (l) => l.valores[i])));
  return { meses: meses.map(txtSeq), linhas, total, media: r2(somaDe(total) / meses.length) };
}
// Custo do projeto que sai do caixa (a equipe própria já está na folha, nos fixos).
function custoCadastrado(tab, r, p, estimar = false) {
  let c = (/^(terc|mist)/.test(s(r.equipe).trim().toLowerCase()) ? num(r.instalacao) : 0) + num(r.material) + num(r.material_externo) + num(r.art);
  if (tab === "instalacao") c += num(r.compra_kit) - num(r.repasse_valor) + (estimar ? num(ind.comissaoEfetiva(r, p)) : num(r.comissao));
  else if (estimar) c += num(ind.comissaoEfetiva(r, p, tab));
  return c;
}
function impostoNota(tab, r, p) {
  const i = ind.impostos(tab, { ...r, status_nf: "EMITIDA", status: "PAGO" }, p, false);
  return [num(i.base), num(i.iss) + num(i.venda) + num(i.icms)];
}
const nfEmitida = (r) => s(r.status_nf).trim().toUpperCase() === "EMITIDA";
function projetosVendidos(p, data, hoje, visao, iniPeriodo) {
  const daVisao = (r) => visao === "TOTAL" || ind.empresaDo(r, p) === visao, umAno = somarDias(hoje, -365), medidas = {}, pendentes = [];
  for (const [tab, [cd, cs]] of Object.entries(TABS)) {
    let venda = 0, custo = 0, kit = 0, imposto = 0, n = 0;
    for (const r of asList(data[tab])) {
      const d = parseDate(r[cd]), v = num(r.venda_valor);
      if (!d || d < umAno || v <= 0 || !EXECUTADO.test(s(r[cs]).trim().toUpperCase())) continue;
      if ((tab === "instalacao" && num(r.compra_kit) <= 0) || !daVisao(r)) continue;       // sem o kit o custo está incompleto
      venda += v; custo += custoCadastrado(tab, r, p, true); kit += num(r.compra_kit); imposto += impostoNota(tab, r, p)[1]; n++;
    }
    const ok = n >= 3 && venda > 0;
    medidas[tab] = { projetos: n, venda: r2(venda), custo: r2(custo), pct_custo: ok ? r4(custo / venda) : PADRAO_CUSTO[tab],
      pct_kit: ok ? r4(kit / venda) : tab === "instalacao" ? 0.5 : 0, pct_imposto: ok ? r4(imposto / venda) : PADRAO_IMPOSTO, estimado: !ok };
  }
  for (const [tab, [cd, cs]] of Object.entries(TABS)) {
    const med = medidas[tab];
    for (const r of asList(data[tab])) {
      const st = s(r[cs]).trim().toUpperCase(), v = num(r.venda_valor);
      if (v <= 0 || !PENDENTE.test(st) || nfEmitida(r) || !daVisao(r)) continue;
      const d = parseDate(r[cd]) || hoje, execucao = maior(somarDias(d, EXECUCAO_DIAS), hoje), cad = custoCadastrado(tab, r, p), est = v * med.pct_custo;
      const semKit = tab === "instalacao" && num(r.compra_kit) <= 0 && (r.valor_nf === null || r.valor_nf === undefined || r.valor_nf === "");
      const [base, imposto] = impostoNota(tab, semKit ? { ...r, compra_kit: v * med.pct_kit } : r, p);
      pendentes.push({ tab, id: r.id, projeto: r.id_projeto ?? null, cliente: r.cliente ?? null, empresa: ind.empresaDo(r, p), status: st, inicio: d, venda: r2(v), execucao,
        custo_estimado: r2(est), custo_cadastrado: r2(cad), custo_falta: r2(Math.max(0, est - cad)), mes_custo: txtSeq(Math.max(seq(execucao), seq(iniPeriodo))),
        base_nota: r2(base), imposto: r2(imposto), mes_imposto: txtSeq(seq(execucao) + 1) });
    }
  }
  pendentes.sort((a, b) => porTexto((x) => x.execucao)(a, b) || porTexto((x) => s(x.projeto))(a, b));
  return { medidas, pendentes };
}
// Imposto de cada mês = o das notas do mês anterior (previstas, boletos da preventiva e notas já emitidas neste mês).
function impostosPrevistos(p, data, hoje, visao, pendentes, periodo) {
  const por = Object.fromEntries(periodo.map((k) => [txtSeq(k), []]));
  const daVisao = (e) => visao === "TOTAL" || e === visao;
  for (const x of pendentes) {
    if (por[x.mes_imposto] && x.imposto) por[x.mes_imposto].push({ data: x.execucao, descricao: `${s(x.projeto)} · ${s(x.cliente)}`,
      regra: "nota prevista (início + 45 dias)", empresa: x.empresa, base: x.base_nota, valor: x.imposto });
  }
  for (const r of asList(data.continua)) {
    const d = parseDate(r.vencimento), emp = ind.empresaDo(r, p, "continua");
    if (!d || seq(d) < seq(hoje) || num(r.venda_valor) <= 0 || !por[txtSeq(seq(d) + 1)] || !daVisao(emp)) continue;
    const [base, imp] = impostoNota("continua", r, p);
    if (imp) por[txtSeq(seq(d) + 1)].push({ data: d, descricao: `${s(r.id_contrato)} · ${s(r.cliente)}`, regra: "boleto da manutenção preventiva", empresa: emp, base: r2(base), valor: r2(imp) });
  }
  const seguinte = por[txtSeq(seq(hoje) + 1)];
  if (seguinte) for (const tab of Object.keys(TABS)) for (const r of asList(data[tab])) {
    const d = parseDate(r.data_conclusao), emp = ind.empresaDo(r, p);
    if (!d || seq(d) !== seq(hoje) || !nfEmitida(r) || !daVisao(emp)) continue;
    const i = ind.impostos(tab, r, p, false), v = num(i.iss) + num(i.venda) + num(i.icms);
    if (v) seguinte.push({ data: d, descricao: `${s(r.id_projeto)} · ${s(r.cliente)}`, regra: "nota emitida neste mês", empresa: emp, base: r2(i.base), valor: r2(v) });
  }
  return por;
}
const GRUPOS_SAIDA = [["fixos", "Custos fixos", "fixos_usados"], ["recorrentes", "Custos variáveis recorrentes", "recorrentes_usados"],
  ["parcelas", "Parcelamentos", "parcelas"], ["impostos", "Impostos das notas", "impostos_usados"],
  ["vendas_fechadas", "Custos das vendas já fechadas", "vendas_usadas"], ["outras", "Outras contas lançadas", "outras_saidas"]];

async function calcularPlanejamento(visao, horizonte0, reserva0, hoje, mesBase) {
  const horizonte = horizonte0 >= 3 ? 3 : 1, carga = await ind.loadAll(await paramsGet()), { p, data } = carga;
  let reservaMeses = reserva0 === null || reserva0 === undefined ? Math.trunc(num(ou(p.fluxo_reserva_meses, 1))) : Math.trunc(num(reserva0));
  if (![1, 3, 6].includes(reservaMeses)) reservaMeses = 1;
  const base = truthy(mesBase) ? parseDate(`${mesBase}-01`) : null, k0 = base ? seq(base) : seq(hoje) + 1;
  const periodo = Array.from({ length: horizonte }, (_, i) => k0 + i), iniPeriodo = `${txtSeq(k0)}-01`, amanha = somarDias(hoje, 1);
  const padrao = normEmpresa(p.empresa_conta_azul, "ILUMINAR");
  const [plano, custos, contasFin, bancoSaldo, movs, tits, contas] = await Promise.all([
    all("SELECT codigo, natureza FROM plano_contas"), all("SELECT * FROM custos ORDER BY id"), all("SELECT * FROM contas_fin ORDER BY ordem, id"),
    all("SELECT conta_id, data, saldo FROM banco_saldo WHERE data<=$1 ORDER BY data", [hoje]),
    all("SELECT conta_id, data, SUM(valor) v FROM extrato_mov WHERE data<$1 GROUP BY conta_id, data", [amanha]),
    financeiro.titulosConciliados(financeiro.poolDb), financeiro.itensContas()]);
  const natureza = Object.fromEntries(plano.map((c) => [c.codigo, c.natureza])), modelo = await modeloParcelas(natureza);
  const chaves = new Set(modelo.map((m) => m.chave)), infoCusto = Object.fromEntries(custos.map((r) => [String(r.id), [r.modelo_id, chaveParcela(r.descricao)]]));
  const baixas = await financeiro.baixasNoSaldo(financeiro.poolDb, await financeiro.baixasSemExtrato(financeiro.poolDb, tits.titulos));

  // saldo de cada conta: o último informado pelo banco + o que passou depois; sem API, saldo inicial + extrato + baixas sem extrato
  const saldos = new Map();
  for (const c of contasFin) {
    if (visao !== "TOTAL" && c.empresa !== visao) continue;
    const id = Number(c.id), sb = bancoSaldo.filter((x) => Number(x.conta_id) === id).pop();
    const desde = (d) => (!sb || d > sb.data) && d < amanha;
    const passou = somaDe(movs.filter((m) => Number(m.conta_id) === id && desde(m.data)), (m) => num(m.v)) + somaDe(baixas.filter((b) => Number(b.conta_id) === id && desde(b.data)), (b) => num(b.valor));
    saldos.set(c.id, [r2(num(sb ? sb.saldo : c.saldo_inicial) + passou), sb ? "banco" : "conciliação", sb ? sb.data : null]);
  }
  const corrente = (c) => s(c.tipo).trim().toLowerCase().startsWith("conta corrente");
  const saldoHoje = r2(somaDe(contasFin.filter((c) => saldos.has(c.id) && corrente(c)), (c) => saldos.get(c.id)[0]));

  const ate = { receber: 0, pagar: 0, pagar_vencido: 0 }, origem = { receber_mes: [], pagar_mes: [], receber_vencido: [] };
  let receberVencido = 0;
  const porMes = Object.fromEntries(periodo.map((k) => [k, { receber: 0, lanc: { fixo: 0, recorrente: 0, parcela: 0, imposto: 0, venda: 0, outras: 0 }, lancadas: new Set(), itensReceber: [], itensPagar: [] }]));
  for (const t of contas.itens) {
    if (truthy(t.sem_valor) || truthy(t.historico)) continue;
    if (t.status === "Baixado") {                      // data de referência no passado: baixado depois dela ainda estava em aberto
      const bx = parseDate(t.baixa_data);
      if (!bx || bx <= hoje) continue;
    }
    const d = parseDate(t.data_efetiva), v = num(t.valor);
    if ((visao !== "TOTAL" && t.empresa !== visao) || !d || !v) continue;
    const rec = t.tipo === "receber", comum = { data: d, descricao: t.descricao ?? null, cliente: t.cliente ?? null, valor: r2(v), origem: t.origem ?? null, empresa: t.empresa ?? null };
    if (d < iniPeriodo) {
      const it = { ...comum, status: t.status ?? null };
      if (t.status === "Vencido" || d < hoje) {
        if (rec) { receberVencido += v; origem.receber_vencido.push(it); }      // atrasado: fora da conta, por prudência
        else { ate.pagar_vencido += v; origem.pagar_mes.push({ ...it, vencido: true }); }
      } else { ate[rec ? "receber" : "pagar"] += v; origem[rec ? "receber_mes" : "pagar_mes"].push(it); }
      continue;
    }
    const x = porMes[seq(d)];
    if (!x) continue;
    const it = { ...comum, ref: t.ref ?? null };
    if (rec) { x.receber += v; x.itensReceber.push(it); continue; }
    const cod = Number(t.codigo), [mid, chave] = (t.origem === "custo" && infoCusto[String(t.ref)]) || [null, null];
    const pm = modelo.find((m) => (truthy(mid) && String(mid) === String(m.id)) || (chave && chave === m.chave));
    const g = pm ? "parcela" : natureza[cod] === "Fixo" ? "fixo" : RECORRENTES[cod] ? "recorrente" : COD_IMPOSTOS.includes(cod) ? "imposto" : COD_VENDA.includes(cod) ? "venda" : "outras";
    if (pm) x.lancadas.add(pm.id);
    x.lanc[g] += v;
    x.itensPagar.push({ ...it, grupo: g, fixo: g === "fixo" });
  }
  const saldoInicio = saldoHoje + ate.receber - ate.pagar - ate.pagar_vencido;
  const todas = contasFin.filter((c) => saldos.has(c.id)).map((c) => {
    const [valor, fonte, dataBanco] = saldos.get(c.id);
    return { descricao: c.nome, empresa: c.empresa, tipo: c.tipo, valor, fonte, data_banco: dataBanco, saldo_inicial: r2(c.saldo_inicial), corrente: corrente(c) };
  }).filter((x) => x.valor || x.saldo_inicial);
  origem.saldo = todas.filter((x) => x.corrente);
  origem.saldo_fora = todas.filter((x) => !x.corrente);
  const porData = porTexto((i) => i.data);
  for (const k of ["receber_mes", "pagar_mes", "receber_vencido"]) origem[k].sort(porData);

  const hist = historicoDre(carga, hoje, visao), conv = await conversao(p, data, hoje, visao), rec = recorrentes(custos, hoje, visao, padrao, chaves);
  const vendidos = projetosVendidos(p, data, hoje, visao, iniPeriodo), impPrev = impostosPrevistos(p, data, hoje, visao, vendidos.pendentes, periodo);
  const fixosMedio = hist.fixos_medio, recMedio = rec.media, ultimo = {};
  for (const r of custos.filter((c) => num(c.valor) > 0).sort((a, b) => num(a.ano) - num(b.ano) || num(a.mes) - num(b.mes) || num(a.id) - num(b.id))) {
    const ch = chaveParcela(r.descricao);
    for (const m of modelo) if ((truthy(r.modelo_id) && String(r.modelo_id) === String(m.id)) || ch === m.chave) ultimo[m.id] = num(r.valor);
  }
  const meses = periodo.map((k) => {
    const x = porMes[k], L = x.lanc, mes = txtSeq(k), parcelas = [];
    for (const m of modelo) {
      const n = m.n + k - m.ref, emp = normEmpresa(m.empresa, padrao);
      if ((visao !== "TOTAL" && emp !== visao) || n < 1 || n > m.total || x.lancadas.has(m.id) || !ultimo[m.id]) continue;
      parcelas.push({ data: `${mes}-${String(Math.trunc(num(m.dia)) || 1).padStart(2, "0")}`, descricao: `${m.descricao} · parcela ${n} de ${m.total}`, empresa: emp, valor: r2(ultimo[m.id]) });
    }
    const vendas = vendidos.pendentes.filter((v) => v.mes_custo === mes && v.custo_falta)
      .map((v) => ({ data: v.execucao, descricao: `${s(v.projeto)} · ${s(v.cliente)}`, empresa: v.empresa, valor: v.custo_falta }));
    const proj = somaDe(parcelas, (i) => i.valor), vendaEst = somaDe(vendas, (i) => i.valor), impEst = somaDe(impPrev[mes], (i) => i.valor);
    const g = { fixos: Math.max(L.fixo, fixosMedio), recorrentes: Math.max(L.recorrente, recMedio), parcelas: L.parcela + proj, impostos: Math.max(L.imposto, impEst), vendas: Math.max(L.venda, vendaEst), outras: L.outras };
    return { mes, fixos_lancados: r2(L.fixo), fixos_usados: r2(g.fixos), recorrentes_lancados: r2(L.recorrente), recorrentes_usados: r2(g.recorrentes),
      parcelas_lancadas: r2(L.parcela), parcelas_projetadas: r2(proj), parcelas: r2(g.parcelas), impostos_lancados: r2(L.imposto), impostos_estimados: r2(impEst), impostos_usados: r2(g.impostos),
      vendas_lancadas: r2(L.venda), vendas_estimadas: r2(vendaEst), vendas_usadas: r2(g.vendas), outras_saidas: r2(g.outras), saidas: r2(somaDe(Object.values(g))), entradas_contratadas: r2(x.receber),
      itens_receber: x.itensReceber.sort(porData), itens_pagar: x.itensPagar.sort(porData), itens_parcelas: parcelas, itens_impostos: impPrev[mes].sort(porData), itens_vendas: vendas.sort(porData) };
  });
  const saidas = somaDe(meses, (m) => m.saidas), entradas = somaDe(meses, (m) => m.entradas_contratadas), baseReserva = fixosMedio + recMedio;
  const reserva = reservaMeses * baseReserva, necessario = saidas - entradas + reserva, falta = necessario - saldoInicio;
  const med = vendidos.medidas.instalacao, margem = med.estimado ? hist.margem : r4(1 - med.pct_custo - med.pct_imposto);
  const parte = horizonte === 1 ? conv.mes0 : (conv.ate_mes2 + conv.ate_mes1 + conv.mes0) / 3, taxa = margem === null ? null : parte * margem;
  const vendaTotal = falta <= 0 ? 0 : taxa && taxa > 0 ? falta / taxa : null, porTaxa = (v, h = 1) => (taxa ? r2(v / taxa / h) : null);

  // quanto vender para pagar cada grupo: saldo + recebimentos contratados cobrem uma parte, na proporção do tamanho de cada um
  const cobertura = saldoInicio + entradas, fator = saidas <= 0 ? 1 : Math.min(1, Math.max(0, cobertura / saidas)), grupos = [];
  for (const [grupo, rotulo, campo] of GRUPOS_SAIDA) {
    const valor = somaDe(meses, (m) => m[campo]), f = valor * (1 - fator);
    if (valor) grupos.push({ grupo, rotulo, valor: r2(valor), coberto: r2(valor * fator), venda_bruta: porTaxa(valor), venda_bruta_mes: porTaxa(valor, horizonte), falta: r2(f), venda: porTaxa(f), venda_mes: porTaxa(f, horizonte) });
  }
  const negativo = Math.max(0, -cobertura);
  if (negativo) grupos.push({ grupo: "saldo_negativo", rotulo: "Saldo previsto negativo", valor: r2(negativo), coberto: 0, falta: r2(negativo), venda: porTaxa(negativo), venda_mes: porTaxa(negativo, horizonte) });
  const semReserva = Math.max(0, saidas - cobertura), faltaReserva = Math.max(0, reserva - Math.max(0, cobertura - saidas));
  const parcelasMes = somaDe(meses, (m) => m.parcelas) / horizonte, estrutura = fixosMedio + recMedio + parcelasMes, temMargem = margem !== null && margem > 0;
  const minima = temMargem ? estrutura / margem : null, reservaMes = temMargem ? reserva / RESERVA_EM_MESES / margem : null;
  const alvoSem = temMargem ? Math.max(minima, (porTaxa(semReserva) || 0) / horizonte) : null, alvoCom = temMargem ? Math.max(alvoSem + reservaMes, vendaTotal ? vendaTotal / horizonte : 0) : null;
  const nulo = (v, f = r2) => (v === null ? null : f(v)), meta = num(p.meta_vendas_mes) || META_PADRAO, vendaMes = nulo(vendaTotal === null ? null : vendaTotal / horizonte);
  return {
    visao, hoje, horizonte, reserva_meses: reservaMeses, periodo: meses.map((m) => m.mes), saldo_hoje: saldoHoje,
    ate_inicio: { receber: r2(ate.receber), pagar: r2(ate.pagar), pagar_vencido: r2(ate.pagar_vencido) }, receber_vencido_fora: r2(receberVencido), saldo_inicio: r2(saldoInicio), meses,
    saidas: r2(saidas), entradas_contratadas: r2(entradas), reserva: r2(reserva), base_reserva: r2(baseReserva), caixa_necessario: r2(necessario), falta: r2(falta),
    fixos_medio: fixosMedio, recorrentes: rec, recorrentes_medio: recMedio, projetos: vendidos, execucao_dias: EXECUCAO_DIAS,
    margem, fonte_margem: med.estimado ? "dre" : "projetos", conversao: conv, parte_recebida: r4(parte), taxa_caixa: nulo(taxa, r4),
    venda_necessaria_total: nulo(vendaTotal), venda_necessaria_mes: vendaMes, meta_vendas: r2(meta), meta_cobre: vendaMes === null ? null : vendaMes <= meta,
    ponto_equilibrio: temMargem ? r2(baseReserva / margem) : null,
    vendas_por_grupo: {
      cobertura: r2(cobertura), fator_coberto: r4(fator), grupos, venda_bruta: porTaxa(saidas), abatimento_caixa: porTaxa(Math.min(Math.max(cobertura, 0), saidas)),
      falta_sem_reserva: r2(semReserva), venda_sem_reserva: porTaxa(semReserva), falta_reserva: r2(faltaReserva), venda_reserva: porTaxa(faltaReserva),
      estrutura_mes: r2(estrutura), parcelas_mes: r2(parcelasMes), venda_minima_mes: nulo(minima), reserva_em_meses: RESERVA_EM_MESES,
      venda_reserva_mes: nulo(reservaMes), alvo_sem_reserva_mes: nulo(alvoSem), alvo_com_reserva_mes: nulo(alvoCom),
    },
    origem, historico: hist,
  };
}
// Data de referência: o relatório como estava naquele dia. Horizonte 0 = mês atual, ao lado do que o plano previa na véspera do mês.
async function planejamento(q) {
  const real = hojeIso(), visao = visaoDe(q), h = q.horizonte === undefined || q.horizonte === null || q.horizonte === "" ? 1 : toInt(q.horizonte);
  let ref = truthy(q.data) ? parseDate(q.data) : null;
  if (!ref || ref > real) ref = real;
  const reserva = truthy(q.reserva) ? toInt(q.reserva) : null;
  let r;
  if (h === 0) {
    const mes = ref.slice(0, 7), antes = somarDias(`${mes}-01`, -1);
    r = await calcularPlanejamento(visao, 1, reserva, ref, mes);
    r.horizonte = 0;
    const x = await calcularPlanejamento(visao, 1, r.reserva_meses, antes, mes);
    r.previsto = { data: antes, alvo_com_reserva_mes: x.vendas_por_grupo.alvo_com_reserva_mes };
    for (const k of ["saldo_inicio", "saidas", "entradas_contratadas", "reserva", "caixa_necessario", "falta", "venda_necessaria_mes"]) r.previsto[k] = x[k];
    for (const k of ["fixos_usados", "recorrentes_usados", "parcelas", "impostos_usados", "vendas_usadas", "outras_saidas"]) r.previsto[k] = x.meses[0][k];
  } else r = await calcularPlanejamento(visao, h, reserva, ref, q.mes);
  return { ...r, data_referencia: ref, hoje_real: real };
}

async function rotaRelatoriosNotebook(method, sub, body, query) {
  const q = asMap(query);
  if (sub === "relatorio") return { tratado: true, valor: await rotaPeriodo(method, q, asMap(body)) };
  if (method !== "GET" || !["comercial", "dre-contabil", "planejamento"].includes(sub)) return { tratado: false };
  if (sub === "planejamento") return { tratado: true, valor: await planejamento(q) };
  const p = await paramsGet(), ano = toInt(ou(q.ano, p.ano));
  if (sub === "comercial") {
    if (truthy(q.vendedores)) return { tratado: true, valor: await comercial.listaVendedores(p) };
    return { tratado: true, valor: await comercial.relatorioComercial(ano, toInt(ou(q.mes, 0)), visaoDe(q)) };
  }
  if (truthy(q.simular)) {
    return { tratado: true, valor: await simularTrimestre({ faturar: num(q.faturar), gasto: num(q.gasto), tipo: s(ou(q.tipo, "despesa")), vida: num(q.vida) || 5 }) };
  }
  return { tratado: true, valor: await dreContabil(ano, visaoDe(q)) };
}

module.exports = { rotaRelatoriosNotebook, _internos: { impostoTrimestre, multaIndedutivel, grupoPadrao, chaveParcela, relatorioPeriodo, dreContabil, planejamento, simularTrimestre } };
