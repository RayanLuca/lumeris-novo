"use strict";
// Financeiro — contas a pagar e a receber: porte de fin/FinRotas.java (contas,
// forma-pagamento, tabelas custos/custos_modelo/lancamentos e preparar-mes),
// Contas.java, ContasTitulos.java, ContasBase.java, FormaPagamento.java,
// ModeloMes.java, Tabelas.java (clean/insert/update/delete) e Vigencia.java
// (maisMeses), com o mesmo contrato JSON do Java.
// Bloco Banco (Fase 5): extrato unificado, baixas sem extrato e o cruzamento
// de conciliação vivem aqui (Conciliacao.conciliar com auto=false, como em
// produção); contas/boleto/* é tratado em server/api/banco.js.
const { query, one, all, transacao } = require("../core/database");
const { ApiError, trilhaLinha } = require("../core/auth-util");
const {
  truthy, ou, s, str, num, toInt, idDaRota, parseDate, diasNoMes, mm, isoDia,
  hojeIso, br, normEmpresa, asList, asMap, somarDias, diffDias,
} = require("./_util");

const FORMAS = ["PIX", "Boleto", "Cartão de crédito", "Financiamento", "Transferência / TED", "Dinheiro", "Cheque", "Outra"];
const BANCOS = ["Inter Iluminar", "Inter Lumeris", "Santander Ilu", "Santander Lum"];
const ORIGENS = ["instalacao", "manutencao", "continua", "seguros", "lancamento", "custo"];
const ORIGENS_PROJETO = ["instalacao", "manutencao", "continua", "seguros"];
const FP_ORIGENS = ["instalacao", "manutencao", "seguros"];
const CODIGOS_RECEITA = new Set([1, 2, 3, 4, 5, 6, 49, 52, 53, 54, 55, 68]);
const ORIGENS_COM_DATA_PENDENTE = ["instalacao", "manutencao", "continua", "seguros"];
// ContasBase.CATEGORIA_CODIGO (lista fixa; é a que Contas.criarConta usa).
const CATEGORIA_CODIGO = {
  "KIT Fotovoltaico": 14, "Materiais Aplicados na Prestação de Serviços": 15, "Fretes pagos": 19,
  "Honorários - Instaladores Terceirizados": 20, "CREA / ART / Taxas Técnicas": 21,
  "Comissões de Vendedores": 28, "Marketing e Publicidade": 29, "ISS sobre Faturamento": 9,
  "Aluguel": 36, "Energia Elétrica": 37, "Telefonia e Internet": 37, "Telefonia Móvel": 37,
  "Seguros de Veículos": 40, "Materiais de Escritório": 41, "Água e Saneamento": 48,
  "Tarifas Bancárias": 57,
};
// Centros.FONTES: tabela -> [campo do ID, rótulo da origem]
const FONTES = {
  instalacao: ["id_projeto", "Instalação"], manutencao: ["id_projeto", "Manutenção"],
  continua: ["id_contrato", "Contínua"], seguros: ["numero", "ISS/IMS"],
};
const VIGIADAS = ["custos", "lancamentos", "instalacao", "manutencao", "continua", "preventiva", "seguros", "custos_modelo"];

const poolDb = { query, one, all };
const k = (origem, ref) => `${str(origem)}\u0000${str(ref)}`;

// ------------------------------------------------------------------ números (Py)
// Py.round(x, 2): HALF_EVEN sobre o valor binário EXATO do double (igual ao
// CPython e ao BigDecimal(x) do Java), não sobre a representação decimal curta.
function centavos(x) {
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const bits = buf.getBigUint64(0);
  const sinal = (bits >> 63n) !== 0n ? -1n : 1n;
  const exp = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  let mant, e;
  if (exp === 0) { mant = frac; e = -1074; } else { mant = frac | (1n << 52n); e = exp - 1075; }
  const numerador = mant * 100n; // valor = mant * 2^e; centavos = valor * 100
  let cents;
  if (e >= 0) {
    cents = numerador << BigInt(e);
  } else {
    const den = 1n << BigInt(-e);
    const q = numerador / den, r = numerador % den, metade = den / 2n;
    cents = r > metade || (r === metade && (q & 1n) === 1n) ? q + 1n : q;
  }
  return sinal * cents;
}
function round2(x) {
  const v = typeof x === "number" ? x : num(x);
  if (!Number.isFinite(v) || v === 0) return v;
  const c = centavos(v);
  if (c === 0n) return v < 0 ? -0 : 0;
  return Number(c) / 100;
}
// Py.brl: 1.234,56 com o mesmo arredondamento.
function brl(x) {
  const v = num(x);
  if (Number.isNaN(v)) return "nan";
  if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
  const c = centavos(v);
  const abs = c < 0n ? -c : c;
  const inteiro = String(abs / 100n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${v < 0 || Object.is(v, -0) ? "-" : ""}${inteiro},${String(abs % 100n).padStart(2, "0")}`;
}
// float(texto) do Python: aceita espaços, "1_000", "inf", "nan"; recusa "1,5".
const FLOAT_PY = /^[+-]?((\d(_?\d)*)?\.?\d(_?\d)*([eE][+-]?\d(_?\d)*)?|\d(_?\d)*\.|inf|infinity|nan)$/i;
function pyFloat(t) {
  if (t === null || t === undefined) return null;
  const x = String(t).trim();
  if (!x || !FLOAT_PY.test(x)) return null;
  const low = x.toLowerCase();
  if (low.endsWith("inf") || low.endsWith("infinity")) return low.startsWith("-") ? -Infinity : Infinity;
  if (low.endsWith("nan")) return NaN;
  const v = Number(x.replace(/_/g, ""));
  return Number.isNaN(v) ? null : v;
}
// Py.numOrNone: None para vazio/inválido/infinito, SEM trocar vírgula por ponto.
function numOrNone(x) {
  if (x === null || x === undefined || x === "") return null;
  let v;
  if (typeof x === "boolean") v = x ? 1 : 0;
  else if (typeof x === "number") v = x;
  else v = pyFloat(String(x));
  return v === null || !Number.isFinite(v) ? null : v;
}
function toFloatPy(x) {
  if (x === null || x === undefined) throw new ApiError("float() argument must be a string or a real number, not 'NoneType'");
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "number") return x;
  const v = pyFloat(String(x));
  if (v === null) throw new ApiError(`could not convert string to float: '${x}'`);
  return v;
}

// ------------------------------------------------------------------ ajudantes
const limpo = (v) => { const t = s(v).trim(); return t === "" ? null : t; };
const digitos = (v) => { const t = s(v); return t !== "" && /^\d+$/.test(t); };
const textoOuNulo = (v) => (v === null || v === undefined ? null : typeof v === "string" ? v : str(v));
function intOuNada(x) {
  try { return x === null || x === undefined || x === "" ? null : toInt(x); } catch { return null; }
}
function dataOk(v, nome) {
  if (v === null || v === undefined || v === "") return null;
  const d = parseDate(v);
  if (d === null) throw new ApiError(`${nome} inválida.`);
  return d;
}
// Vigencia.maisMeses: soma meses segurando o dia no fim do mês de destino.
function addMeses(iso, n) {
  const ano = Number(iso.slice(0, 4)), mes = Number(iso.slice(5, 7)), dia = Number(iso.slice(8, 10));
  const m = mes - 1 + n;
  const a = ano + Math.floor(m / 12);
  const mm2 = ((m % 12) + 12) % 12 + 1;
  return isoDia(a, mm2, Math.min(dia, diasNoMes(a, mm2)));
}
// ContasBase.custoVencimento: vencimento gravado, senão dia dentro de ano/mês.
function custoVencimento(r) {
  const v = parseDate(r.vencimento);
  if (v !== null) return v;
  let dia;
  try { dia = Math.trunc(toFloatPy(s(r.dia).trim())); } catch { return null; }
  let ano, mes;
  try { ano = toInt(ou(r.ano, 0)); mes = toInt(ou(r.mes, 0)); } catch { return null; }
  if (mes < 1 || mes > 12 || ano < 1 || ano > 9999 || !Number.isFinite(dia)) return null;
  return isoDia(ano, mes, Math.min(Math.max(dia, 1), diasNoMes(ano, mes)));
}
// ContasBase.norm: sem acento, minúsculo, espaços colapsados.
function normTxt(x) {
  const t = s(x).normalize("NFKD").replace(/[^\x00-\x7F]/g, "").toLowerCase().trim();
  return t.split(/\s+/).filter(Boolean).join(" ");
}
// ContasBase.rotulos: entrada(s) primeiro, depois parcelas, pela data.
function rotulos(lista) {
  const ord = [...lista].sort((a, b) => {
    const ta = a.tipo === "entrada" ? 0 : 1, tb = b.tipo === "entrada" ? 0 : 1;
    if (ta !== tb) return ta - tb;
    const da = truthy(a.data_prevista) ? str(a.data_prevista) : "9999";
    const db = truthy(b.data_prevista) ? str(b.data_prevista) : "9999";
    if (da !== db) return da < db ? -1 : 1;
    return toInt(a.n) - toInt(b.n);
  });
  const ents = ord.filter((x) => x.tipo === "entrada");
  const parc = ord.filter((x) => x.tipo !== "entrada");
  const nomes = [];
  for (let i = 1; i <= ents.length; i++) nomes.push(ents.length === 1 ? "entrada" : `entrada ${i}/${ents.length}`);
  for (let i = 1; i <= parc.length; i++) nomes.push(`parcela ${i}/${parc.length}`);
  return { ordem: [...ents, ...parc], nomes };
}
function stripBarra(t) {
  let i = 0, j = t.length;
  while (i < j && (t[i] === " " || t[i] === "|")) i++;
  while (j > i && (t[j - 1] === " " || t[j - 1] === "|")) j--;
  return t.slice(i, j);
}
function agoraTxt() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// Trilha dentro da mesma transação (base/Trilha.registrar), antes/depois
// reduzidos ao que mudou; sem mudança, não grava. Mesmo padrão de cadastros.js.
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
    [quando, quem || null, ip || null, acao, tabela, ref === null || ref === undefined ? null : str(ref),
     a ? JSON.stringify(a) : null, d ? JSON.stringify(d) : null]
  );
}

// ------------------------------------------------------------------ parâmetros/empresa
// Só as chaves que a montagem usa (Params.get completo vive em cadastros.js);
// ler pela mesma conexão mantém editar-parcela consistente na transação.
async function paramsMapa(db) {
  const out = {};
  for (const r of await db.all("SELECT chave, valor FROM params")) out[r.chave] = r.valor;
  return out;
}
// Projetos.empresaDe
function empresaDe(r, p, tab) {
  const chave = tab === "continua" || tab === "seguros" ? "empresa_padrao_abas" : "empresa_conta_azul";
  return normEmpresa(r.empresa, normEmpresa(ou(p[chave], p.empresa_conta_azul)));
}
// Projetos.recebidoBase (recebido_contas só existe na lista calculada, não aqui)
function recebidoBase(tab, r) {
  let base = num(r.entrada) + num(r.final);
  if (tab === "instalacao") base = Math.max(base, num(r.total_recebido_planilha));
  return base + num(r.recebido_contas);
}
// Centros.nomeDe
function centroNome(tab, r) {
  const idv = s(r[FONTES[tab][0]]).trim(), cli = s(r.cliente).trim();
  if (idv && cli) return `${idv} - ${cli}`;
  if (idv) return idv;
  return cli === "" ? null : cli;
}

// ------------------------------------------------------------------ montagem dos títulos
// ContasTitulos.montar: saldos dos projetos, contínua, ISS/IMS, custos a pagar
// e lançamentos avulsos, com plano/parcelas/conc_link cruzados.
async function montar(db, hoje) {
  // Consultas independentes em paralelo: com 20 usuarios a lista de contas
  // era a rota mais lenta (12 viagens sequenciais ao banco por abertura).
  const tabelas = ["instalacao", "manutencao", "continua", "seguros", "custos"];
  const [p, ...resto] = await Promise.all([
    paramsMapa(db),
    ...tabelas.map((t) => db.all(`SELECT * FROM ${t} ORDER BY id`)),
    db.all("SELECT origem, ref FROM contas_parcelas WHERE baixa_data IS NOT NULL GROUP BY origem, ref"),
    db.all("SELECT * FROM contas_plano"),
    db.all("SELECT * FROM contas_parcelas ORDER BY n"),
    db.all("SELECT id, nome FROM contas_fin"),
    db.all("SELECT mov_id, origem, ref, n FROM conc_link WHERE origem<>'transferencia'"),
    db.all("SELECT id, empresa FROM lancamentos"),
  ]);
  const data = {};
  tabelas.forEach((t, i) => { data[t] = resto[i]; });
  const baixas = new Set(resto[5].map((r) => k(r.origem, r.ref)));
  const planos = new Map();
  for (const r of resto[6]) planos.set(k(r.origem, r.ref), r);
  const parcs = new Map();
  for (const r of resto[7]) {
    const kk = k(r.origem, r.ref);
    if (!parcs.has(kk)) parcs.set(kk, []);
    parcs.get(kk).push(r);
  }
  const cmap = new Map();
  for (const r of resto[8]) cmap.set(r.id, r.nome);
  const links = new Map();
  for (const r of resto[9]) {
    links.set(`${k(r.origem, r.ref)}\u0000${Math.trunc(num(r.n))}`, r.mov_id);
  }
  const lancEmpresas = resto[10];
  // ID do cliente (L001) para pesquisar nas contas: pelo cliente ligado
  // ao projeto da origem; lançamento avulso, pelo nome único no cadastro.
  const codCliente = new Map(), codPorNome = new Map();
  try {
    const { mapaCodigos } = require("./cliente-codigo");
    const mapa = await mapaCodigos(db.all.bind(db));
    for (const t of tabelas) for (const r of data[t]) {
      const c = mapa.get(Number(r.cliente_id));
      if (c) codCliente.set(k(t, r.id), c);
    }
    const nomes = await db.all("SELECT id, nome FROM fiscal_tomadores");
    const contNome = new Map();
    for (const r of nomes) contNome.set(s(r.nome).trim().toUpperCase(), (contNome.get(s(r.nome).trim().toUpperCase()) || 0) + 1);
    for (const r of nomes) {
      const chave = s(r.nome).trim().toUpperCase();
      if (contNome.get(chave) === 1 && mapa.get(Number(r.id))) codPorNome.set(chave, mapa.get(Number(r.id)));
    }
  } catch { /* sem cadastro de clientes, contas seguem sem código */ }
  const ccmap = new Map();
  for (const t of Object.keys(FONTES)) for (const r of data[t]) ccmap.set(k(t, r.id), centroNome(t, r));
  const empBruta = new Map();
  for (const t of ["instalacao", "manutencao", "continua", "seguros", "custos"]) {
    for (const r of data[t]) empBruta.set(k(t === "custos" ? "custo" : t, r.id), r.empresa);
  }
  for (const r of lancEmpresas) empBruta.set(k("lancamento", r.id), r.empresa);

  const out = [];
  function add(origem, ref, n, tipo, descr, cliente, valor, venc, empresa, a = {}) {
    const pl = planos.get(k(origem, ref)) || {};
    const parc = a.parc || null;
    const pc = parc || {};
    const centro = truthy(a.centro) ? a.centro : (ccmap.get(k(origem, ref)) ?? null);
    const dataPrev = parc ? parseDate(parc.data_prevista) : parseDate(pl.data_prevista);
    const efetiva = dataPrev !== null ? dataPrev : venc;
    let forma = ou(pc.forma, pl.forma) ?? null;
    if (truthy(forma) && parc && truthy(parc.antecipado) && toInt(ou(parc.vezes, 0)) > 1) {
      forma = `${str(forma)} ${toInt(parc.vezes)}x (antecipado)`;
    }
    let banco = ou(pc.banco, pl.banco) ?? null;
    let cid = a.contaId !== null && a.contaId !== undefined && a.contaId !== ""
      ? a.contaId : ou(pc.conta_id, pl.conta_id);
    if (cid !== null && cid !== undefined && cid !== "" && cmap.has(toInt(cid))) {
      cid = toInt(cid);
      banco = cmap.get(cid);
    } else {
      cid = null;
    }
    const lk = links.get(`${k(origem, ref)}\u0000${toInt(ou(n, 0))}`) ?? null;
    let status;
    if (a.baixado) status = "Baixado";
    else if (a.semValor) status = "A preencher";
    else if (efetiva === null) status = "Sem previsão";
    else if (efetiva < hoje) status = "Vencido";
    else status = "Em aberto";
    const eb = s(empBruta.get(k(origem, ref))).trim().toUpperCase();
    out.push({
      origem, ref, n, tipo,
      descricao: descr,
      cliente: cliente ?? null,
      cliente_codigo: (codCliente.get(k(origem, ref)) || codPorNome.get(s(cliente).trim().toUpperCase()) || {}).codigo || null,
      cliente_codigo_legado: (codCliente.get(k(origem, ref)) || codPorNome.get(s(cliente).trim().toUpperCase()) || {}).legado || null,
      valor: round2(valor),
      valor_contrato: a.contrato ?? null,
      vencimento: venc ?? null,
      data_prevista: dataPrev,
      data_efetiva: efetiva,
      forma,
      forma_contrato: a.formaCtr ?? null,
      parcelas: ou(a.totalParc, pl.parcelas) ?? null,
      valor_parcela: null,
      banco,
      justificativa: pl.justificativa ?? null,
      status,
      empresa,
      categoria: a.categoria ?? null,
      baixa_data: a.baixa ?? null,
      baixavel: ORIGENS_PROJETO.includes(origem) || origem === "custo",
      tem_cronograma: truthy(a.totalParc),
      editavel_data: origem !== "lancamento",
      cod: a.cod ?? null,
      centro_custos: centro,
      observacao_original: a.observacao ?? null,
      conciliar_manual: lk,
      baixado_manual: !!a.baixado,
      empresa_definida: a.empresaDefinida === undefined ? true : !!a.empresaDefinida,
      sem_empresa: !["ILUMINAR", "LUMERIS"].includes(eb),
      conta_id: cid,
      sem_valor: !!a.semValor,
      link_mov: lk,
      valor_principal: parc ? round2(valor - num(pc.juros) - num(pc.multa)) : round2(valor),
      desconto: num(pc.desconto),
      juros: num(pc.juros),
      multa: num(pc.multa),
      tarifa: num(pc.tarifa),
      valor_caixa: round2(valor - num(pc.tarifa)),
      obs_parcela: pc.obs ?? null,
      historico: truthy(pc.historico),
      status_conciliacao: null,
      n_extrato: null,
      conciliado: false,
      ambiguo: false,
      chave: `${origem}:${str(ref)}:${str(n)}`,
    });
  }

  function saldoComParcelas(origem, rid, cliente, saldoBase, venc, emp, contrato, formaCtr, rotulo) {
    const lista = parcs.get(k(origem, rid)) || [];
    const baixadas = lista.filter((x) => truthy(x.baixa_data));
    const pend = lista.filter((x) => !truthy(x.baixa_data));
    let recebidoB = 0;
    for (const x of baixadas) recebidoB += num(x.baixa_valor !== null && x.baixa_valor !== undefined ? x.baixa_valor : x.valor);
    const aberto = round2(saldoBase - recebidoB);
    const tot = lista.length === 0 ? null : lista.length;
    const rot = rotulos(lista);
    const nome = new Map(rot.ordem.map((x, i) => [x.n, rot.nomes[i]]));
    for (const x of baixadas) {
      const extra = num(x.juros) + num(x.multa);
      add(origem, rid, x.n, "receber", `${rotulo} · ${nome.get(x.n)}`, cliente,
        num(x.baixa_valor !== null && x.baixa_valor !== undefined ? x.baixa_valor : x.valor) + extra, null, emp,
        { contrato, formaCtr, baixado: true, parc: x, baixa: x.baixa_data, totalParc: tot });
    }
    if (aberto <= 0.005) return;
    let somaPend = 0;
    for (const x of pend) {
      somaPend += num(x.valor);
      const extra = num(x.juros) + num(x.multa);
      add(origem, rid, x.n, "receber", `${rotulo} · ${nome.get(x.n)}`, cliente, num(x.valor) + extra, null, emp,
        { contrato, formaCtr, parc: x, totalParc: tot });
    }
    const resto = round2(aberto - somaPend);
    if (resto > 0.005) {
      add(origem, rid, 0, "receber",
        `${rotulo} · ${lista.length === 0 ? "saldo do contrato" : "saldo ainda não programado"}`,
        cliente, resto, venc, emp, { contrato, formaCtr, totalParc: tot });
    }
  }

  for (const [t, rot] of [["instalacao", "Instalação"], ["manutencao", "Manutenção"]]) {
    for (const r of data[t]) {
      const venda = num(r.venda_valor);
      const saldo = venda - recebidoBase(t, r);
      if (venda <= 0 || (saldo <= 0.005 && !baixas.has(k(t, r.id)))) continue;
      saldoComParcelas(t, r.id, r.cliente, saldo, null, empresaDe(r, p, null), venda, r.mod_pagto,
        `${s(r.id_projeto)} ${rot}`.trim());
    }
  }
  for (const r of data.continua) {
    const v = num(r.venda_valor);
    if (v <= 0) continue;
    const pago = s(r.status).trim().toUpperCase() === "PAGO";
    const obs = s(r.observacao);
    add("continua", r.id, 0, "receber",
      `${s(r.id_contrato)} · manutenção contínua${obs.startsWith("Parcela") ? ` (${str(r.observacao)})` : ""}`,
      r.cliente, v, parseDate(r.vencimento), empresaDe(r, p, "continua"),
      { formaCtr: r.mod_pagto, baixado: pago, baixa: pago ? r.data_recebimento : null });
  }
  for (const r of data.seguros) {
    const valor = num(r.valor);
    const saldo = valor - num(r.recebido);
    if (valor <= 0 || (saldo <= 0.005 && !baixas.has(k("seguros", r.id)))) continue;
    const numero = s(r.numero);
    saldoComParcelas("seguros", r.id, r.cliente, saldo, null, empresaDe(r, p, "seguros"), valor, r.mod_pagto,
      `${numero} · ${numero.trim().toUpperCase().startsWith("IMS") ? "Monitoramento" : "Seguro"}`.trim());
  }

  // Contas a pagar nascem do bloco Custos (PAUSADO e receita ficam de fora).
  for (const r of data.custos) {
    const v = num(r.valor);
    const receita = r.codigo !== null && r.codigo !== undefined && CODIGOS_RECEITA.has(toInt(r.codigo));
    if (s(r.status).trim().toUpperCase() === "PAUSADO" || receita) continue;
    const ano = toInt(ou(r.ano, 0)), mes = toInt(ou(r.mes, 0));
    const anoHoje = Number(hoje.slice(0, 4)), mesHoje = Number(hoje.slice(5, 7));
    const aPreencher = v <= 0 && (ano > anoHoje || (ano === anoHoje && mes >= mesHoje));
    if (v <= 0 && !aPreencher) continue;
    const fornecedor = s(r.fornecedor).trim();
    const nome = fornecedor !== "" ? fornecedor : ou(r.descricao, "Custo");
    const desc = str(ou(r.descricao, "Custo")) + (truthy(r.parcela) ? ` (${str(r.parcela)})` : "");
    const cv = custoVencimento(r);
    add("custo", r.id, 0, "pagar", desc, nome, v, cv, empresaDe(r, p, null), {
      categoria: r.categoria, formaCtr: r.forma,
      baixado: !aPreencher && (truthy(r.data_pagamento) || s(r.status).trim().toUpperCase() === "OK"),
      baixa: truthy(r.data_pagamento) ? r.data_pagamento : (cv !== null ? cv : null),
      cod: `C${String(toInt(r.id)).padStart(4, "0")}`,
      observacao: r.observacao, contaId: r.conta_id, centro: r.centro_custos, semValor: aPreencher,
    });
    out[out.length - 1].codigo = r.codigo ?? null;
    out[out.length - 1].so_pagamento = r.so_pagamento ?? null;
  }

  // Lançamentos avulsos.
  for (const l of await db.all("SELECT * FROM lancamentos ORDER BY id")) {
    const valor = num(l.valor);
    if (!(l.tipo === "Pagar" || l.tipo === "Receber") || valor <= 0) continue;
    add("lancamento", l.id, 0, l.tipo === "Receber" ? "receber" : "pagar",
      str(ou(l.observacao, ou(l.categoria, "Lançamento"))), l.fornecedor_cliente, valor,
      parseDate(l.vencimento), normEmpresa(l.empresa, normEmpresa(p.empresa_conta_azul)), {
        categoria: l.categoria, cod: `L${String(toInt(l.id)).padStart(4, "0")}`,
        baixado: truthy(l.baixa_data), baixa: l.baixa_data, centro: l.centro_custos,
        observacao: l.observacao, empresaDefinida: truthy(l.empresa), contaId: l.conta_id,
      });
  }
  return out;
}

// ------------------------------------------------------------------ bloco Banco: extrato e cruzamento
// Conciliacao.extratoUnificado: linhas do extrato permanente no formato do
// cruzamento/fluxo. todos=false exclui arquivadas e transferência/ajuste.
async function extratoUnificado(db, todos) {
  const [dp, linkRows, rows] = await Promise.all([
    db.all("SELECT palavra, categoria FROM depara_extrato ORDER BY id"),
    db.all("SELECT mov_id, origem FROM conc_link"),
    db.all("SELECT m.*, c.empresa AS conta_empresa, c.nome AS conta_nome FROM extrato_mov m " +
      "JOIN contas_fin c ON c.id=m.conta_id ORDER BY m.data, m.id"),
  ]);
  const links = new Map();
  for (const r of linkRows) {
    if (!links.has(r.mov_id)) links.set(r.mov_id, []);
    links.get(r.mov_id).push(r.origem);
  }
  const out = [];
  for (const r of rows) {
    const origens = links.get(r.id) || [];
    if (!todos && (truthy(r.arquivado) || origens.includes("transferencia") || origens.includes("ajuste"))) continue;
    const desc = s(r.descricao);
    const up = desc.toUpperCase();
    let cat = "";
    for (const d of dp) {
      const palavra = s(d.palavra);
      if (palavra !== "" && up.includes(palavra.toUpperCase())) { cat = d.categoria; break; }
    }
    out.push({
      n: r.id, banco: r.conta_empresa, conta_id: r.conta_id, conta: r.conta_nome,
      linha_banco: r.id, data: r.data, descricao: r.descricao, valor: r.valor,
      categoria_sugerida: cat,
    });
  }
  return out;
}

// BancoBase.baixasSemExtrato: baixado à mão, sem vínculo, com conta e data.
async function baixasSemExtrato(db, titulos) {
  const contas = new Map();
  for (const r of await db.all("SELECT id, empresa FROM contas_fin")) contas.set(r.id, r.empresa);
  const out = [];
  for (const t of titulos) {
    if (t.status !== "Baixado" || truthy(t.link_mov) || truthy(t.sem_valor)) continue;
    if (t.conta_id === null || t.conta_id === undefined || !contas.has(toInt(t.conta_id))) continue;
    const data = parseDate(t.baixa_data);
    if (data === null) continue;
    const v = t.tipo === "receber"
      ? round2(num(t.valor_caixa !== null && t.valor_caixa !== undefined ? t.valor_caixa : t.valor))
      : -round2(Math.abs(num(t.valor)));
    out.push({ conta_id: toInt(t.conta_id), empresa: contas.get(toInt(t.conta_id)), data, chave: t.chave, valor: v });
  }
  return out;
}

// BancoBase.baixas_no_saldo (regra do Financeiro desde 09/12/2026): o saldo da
// conta anda pelo EXTRATO do banco. Das baixas sem extrato, só entram no saldo
// as anteriores à primeira linha de extrato do banco importada na conta
// (histórico do saldo de abertura) e as de conta sem extrato (Caixa físico).
// Uma baixa dentro do período do extrato só muda o saldo quando a linha do
// banco chegar e for conciliada.
async function baixasNoSaldo(db, baixas) {
  const inicio = new Map();
  for (const r of await db.all("SELECT conta_id, MIN(data) AS ini FROM extrato_mov WHERE COALESCE(manual, 0)=0 GROUP BY conta_id")) {
    if (r.ini !== null && r.ini !== undefined) inicio.set(toInt(r.conta_id), String(r.ini));
  }
  return baixas.filter((b) => !inicio.has(b.conta_id) || String(b.data) < inicio.get(b.conta_id));
}

// Conciliacao.conciliar com auto=false (produção): só vínculos gravados.
// data_baixa do conciliado é a data da linha do extrato; lote com soma
// diferente não concilia; vínculo para linha inexistente é "Nº inválido".
function conciliarTitulos(titulos, ext, hoje, tol) {
  const porN = new Map();
  for (const e of ext) porN.set(e.n, e);
  const datasEmp = new Map();
  const datasGerais = [];
  for (const e of ext) {
    const d = parseDate(e.data);
    if (d === null) continue;
    datasGerais.push(d);
    const emp = s(e.banco).toUpperCase();
    if (!datasEmp.has(emp)) datasEmp.set(emp, []);
    datasEmp.get(emp).push(d);
  }
  const faixa = (lista) => lista && lista.length
    ? [lista.reduce((a, b) => (a < b ? a : b)), lista.reduce((a, b) => (a > b ? a : b))] : null;
  const faixaGeral = faixa(datasGerais);
  // soma por mov para detectar lote divergente
  const somaMov = new Map(), qtdMov = new Map();
  for (const t of titulos) {
    t.valor_sinal = round2(t.tipo === "pagar" ? -Math.abs(num(t.valor)) : Math.abs(num(t.valor)));
    const link = t.conciliar_manual;
    if (link !== null && link !== undefined && link !== "") {
      somaMov.set(link, round2((somaMov.get(link) || 0) + t.valor_sinal));
      qtdMov.set(link, (qtdMov.get(link) || 0) + 1);
    }
  }
  for (const t of titulos) {
    t.ambiguo = false;
    const ref = truthy(t.baixado_manual) && truthy(t.baixa_data) ? parseDate(t.baixa_data) : parseDate(t.data_efetiva);
    const emp = s(t.empresa).toUpperCase();
    const f = truthy(t.empresa_definida) && datasEmp.has(emp) ? faixa(datasEmp.get(emp)) : faixaGeral;
    t.no_periodo = !!(ref !== null && f &&
      ref >= somarDias(f[0], -tol) && ref <= somarDias(f[1], tol));
    const link = t.conciliar_manual;
    t.diferenca_lote = null;
    if (link !== null && link !== undefined && link !== "") {
      const linha = porN.get(link);
      if (!linha) {
        t.conciliado = false; t.n_extrato = "Nº inválido"; t.data_baixa = null;
        t.status_conciliacao = "Nº inválido";
      } else if ((qtdMov.get(link) || 0) > 1 &&
          Math.abs(round2(somaMov.get(link) - num(linha.valor))) > 0.01) {
        t.conciliado = false; t.n_extrato = null; t.data_baixa = null;
        t.diferenca_lote = round2(num(linha.valor) - somaMov.get(link));
        t.status_conciliacao = "Soma do lote diferente do extrato";
      } else {
        t.conciliado = true; t.n_extrato = link;
        t.status_conciliacao = "Conciliado (manual)";
        t.data_baixa = parseDate(linha.data);
      }
    } else if (truthy(t.baixado_manual)) {
      t.conciliado = false; t.n_extrato = null;
      t.status_conciliacao = "Baixado (manual)";
      t.data_baixa = t.baixa_data;
    } else {
      t.conciliado = false; t.n_extrato = null; t.data_baixa = null;
      if (ref === null) {
        t.status_conciliacao = ORIGENS_COM_DATA_PENDENTE.includes(t.origem) ? "Sem previsão" : "Verificar vencimento";
      } else if (!t.no_periodo) {
        t.status_conciliacao = ref < hoje ? "Fora do período do extrato" : "Em aberto";
      } else {
        t.status_conciliacao = ref < hoje ? "Atrasado / não localizado" : "Em aberto";
      }
    }
  }
  return titulos;
}

async function titulosConciliados(db) {
  const hoje = hojeIso();
  const p = await paramsMapa(db);
  let tol = 3;
  try { tol = toInt(ou(p.tolerancia_dias, 3)); } catch { tol = 3; }
  const tits = await montar(db, hoje);
  const ext = await extratoUnificado(db, false);
  return { titulos: conciliarTitulos(tits, ext, hoje, tol), extrato: ext, hoje, tolerancia: tol };
}

// ContasTitulos.itens: a lista completa das telas de contas.
async function itens(db) {
  const { titulos: tits, hoje } = await titulosConciliados(db);
  for (const t of tits) {
    if (t.conciliado && !truthy(t.baixado_manual) && (t.tipo === "pagar" || t.origem === "lancamento")) {
      t.status = "Baixado";
      t.baixa_data = t.data_baixa;
    }
  }
  const chaves = new Set();
  for (const t of tits) {
    if (t.tipo === "receber" && ORIGENS_PROJETO.includes(t.origem) && t.status !== "Baixado") {
      chaves.add(`${normTxt(t.cliente)}\u0000${num(t.valor)}`);
    }
  }
  for (const t of tits) {
    t.possivel_duplicado = t.origem === "lancamento" && t.tipo === "receber" && t.status !== "Baixado" &&
      chaves.has(`${normTxt(t.cliente)}\u0000${num(t.valor)}`);
  }
  tits.sort((a, b) => {
    const da = truthy(a.data_efetiva) ? str(a.data_efetiva) : "9999-12-31";
    const db2 = truthy(b.data_efetiva) ? str(b.data_efetiva) : "9999-12-31";
    if (da !== db2) return da < db2 ? -1 : 1;
    const ca = s(a.cliente), cb = s(b.cliente);
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  });
  const contasFin = await db.all("SELECT id, nome, tipo, banco, empresa FROM contas_fin WHERE ativa=1 ORDER BY ordem, id");
  const bols = new Map();
  for (const r of await db.all(
    "SELECT id, origem, ref, n, situacao, nosso_numero, vencimento, valor, pago_em, linha_digitavel, pix_emv FROM banco_boletos " +
    "WHERE situacao IN ('emitido','pago') ORDER BY id")) {
    bols.set(`${str(r.origem)}:${str(r.ref)}:${str(r.n)}`, r);
  }
  for (const t of tits) t.boleto = bols.get(str(t.chave)) ?? null;
  const prontas = new Set();
  for (const r of await db.all(
    "SELECT c.empresa FROM banco_cobranca b JOIN contas_fin c ON c.id=b.conta_id WHERE c.ativa=1 AND EXISTS " +
    "(SELECT 1 FROM banco_cred k WHERE k.conta_id=b.conta_id AND k.servico IN ('cobranca','pix'))")) {
    prontas.add(s(r.empresa).toUpperCase());
  }
  return {
    hoje, itens: tits, formas: FORMAS, bancos: BANCOS, contas_fin: contasFin,
    boleto_empresas: [...prontas].sort(),
  };
}
let itensVoando = null;
const itensContas = () => {
  // Dedupe em voo (sem cache temporal): 20 aberturas simultaneas de
  // Contas/Conciliacao compartilham um calculo so, sem dado velho.
  if (!itensVoando) itensVoando = itens(poolDb).finally(() => { itensVoando = null; });
  return itensVoando;
};

// conciliacao.lancamentos_com_status, recortada aos avulsos (GET /api/lancamentos).
async function lancamentosLista() {
  const hoje = hojeIso();
  const out = [];
  for (const t of (await titulosConciliados(poolDb)).titulos) {
    if (t.origem !== "lancamento") continue;
    out.push({
      id: t.ref, cod: ou(t.cod, t.chave), tipo: t.tipo === "receber" ? "Receber" : "Pagar",
      vencimento: t.data_efetiva, valor: t.valor, valor_sinal: t.valor_sinal,
      fornecedor_cliente: t.cliente, categoria: t.categoria, centro_custos: t.centro_custos,
      observacao: ou(t.observacao_original, t.descricao), descricao: t.descricao,
      conciliar_manual: t.conciliar_manual, empresa: t.empresa, origem: t.origem, ref: t.ref, n: t.n,
      n_extrato: t.n_extrato, data_baixa: t.data_baixa, status: t.status_conciliacao,
      no_periodo: t.no_periodo, ambiguo: t.ambiguo, baixado_manual: t.baixado_manual,
    });
  }
  return out;
}

// ------------------------------------------------------------------ tabelas editáveis
// Tabelas.TABLES, recortadas às tabelas desta fase (continua entra porque
// contrato-continuo grava por aqui).
const DEFS = {
  custos: {
    text: ["descricao", "empresa", "dia", "status", "observacao", "fornecedor", "categoria", "forma", "parcela", "centro_custos"],
    num: ["valor"], date: ["vencimento", "data_pagamento"],
    ints: ["ano", "mes", "codigo", "so_pagamento", "conciliar_manual", "conta_id"],
  },
  custos_modelo: {
    text: ["descricao", "empresa", "dia", "fornecedor", "parcela", "parcela_ref", "observacao"],
    num: [], date: [], ints: ["ordem", "codigo", "conta_id", "ativo"],
  },
  operacional: {                                       // Relatórios › Comercial › Leads e propostas
    text: [], num: ["leads", "propostas", "estoque_entradas", "estoque_saidas"], date: [], ints: ["ano", "mes"],
  },
  lancamentos: {
    text: ["tipo", "fornecedor_cliente", "categoria", "centro_custos", "observacao", "empresa"],
    num: ["valor"], date: ["vencimento", "baixa_data"], ints: ["conciliar_manual", "conta_id"],
  },
  continua: {
    text: ["id_contrato", "cliente", "mod_pagto", "nf", "status_nf", "status", "equipe", "empresa", "observacao"],
    num: ["venda_valor", "instalacao", "material", "material_externo", "art"],
    date: ["vencimento", "data_recebimento"], ints: ["contrato_id", "cliente_id"],
  },
};

// Tabelas.clean: só colunas conhecidas, cada uma no seu tipo (número como
// Number, nunca texto contra coluna numérica).
function clean(name, payload) {
  const def = DEFS[name];
  const out = {};
  for (const chave of def.text) {
    if (chave in payload) {
      const v = payload[chave];
      const t = v === null || v === undefined ? null : str(v).trim();
      out[chave] = t === null || t === "" ? null : t;
    }
  }
  for (const chave of def.num) if (chave in payload) out[chave] = numOrNone(payload[chave]);
  for (const chave of def.date) if (chave in payload) out[chave] = parseDate(payload[chave]);
  for (const chave of def.ints) {
    if (chave in payload) {
      const v = payload[chave];
      let x = null;
      if (v !== null && v !== undefined && v !== "") {
        try {
          const f = toFloatPy(v);
          if (Number.isFinite(f)) x = Math.trunc(f);
        } catch { /* inválido -> None */ }
      }
      out[chave] = x;
    }
  }
  if (truthy(out.empresa)) out.empresa = normEmpresa(out.empresa, str(out.empresa).toUpperCase());
  if (name === "lancamentos") {
    const t = s(out.tipo).toLowerCase();
    if ("tipo" in out) out.tipo = t.startsWith("rec") ? "Receber" : t.startsWith("pag") ? "Pagar" : out.tipo;
    if (out.valor !== null && out.valor !== undefined) out.valor = Math.abs(out.valor);
  }
  if (name === "custos" && truthy(out.status)) out.status = str(out.status).toUpperCase();
  if (name === "continua" && truthy(out.status)) out.status = str(out.status).toUpperCase();
  if (name === "continua" && truthy(out.nf)) out.status_nf = "EMITIDA";
  return out;
}

async function linha(db, name, rid) {
  if (!VIGIADAS.includes(name)) return null;
  return db.one(`SELECT * FROM ${name} WHERE id=$1`, [rid]);
}
// Centros.sincronizarLinha: cada cliente de projeto ganha o centro de custo.
async function centroSync(name, rid) {
  if (!FONTES[name]) return;
  const r = await one(`SELECT * FROM ${name} WHERE id=$1`, [rid]);
  if (!r) return;
  const nome = centroNome(name, r);
  if (nome === null) return;
  await transacao(async (ctx) => {
    await ctx.query("INSERT INTO centros_custo (nome, origem, criado_em) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
      [nome, FONTES[name][1], agoraTxt()]);
  });
}
async function tabelasInsert(name, payload) {
  const d = clean(name, payload);
  const cols = Object.keys(d);
  const rid = await transacao(async (ctx) => {
    if (cols.length === 0) return (await ctx.one(`INSERT INTO ${name} DEFAULT VALUES RETURNING id`)).id;
    const r = await ctx.one(
      `INSERT INTO ${name} (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
      cols.map((c) => d[c])
    );
    return r.id;
  });
  await centroSync(name, rid);
  return rid;
}
async function tabelasUpdate(name, rid, payload, quem, ip) {
  const d = clean(name, payload);
  const cols = Object.keys(d);
  if (cols.length === 0) return;
  await transacao(async (ctx) => {
    const antes = await linha(ctx, name, rid);
    await ctx.query(
      `UPDATE ${name} SET ${cols.map((c, i) => `${c}=$${i + 1}`).join(",")} WHERE id=$${cols.length + 1}`,
      [...cols.map((c) => d[c]), rid]
    );
    if (antes) await registrarTrilha(ctx, quem, ip, "alterar", name, rid, antes, await linha(ctx, name, rid));
  });
  await centroSync(name, rid);
}
async function tabelasDelete(name, rid, quem, ip) {
  await transacao(async (ctx) => {
    const antes = await linha(ctx, name, rid);
    await ctx.query(`DELETE FROM ${name} WHERE id=$1`, [rid]);
    if (antes) await registrarTrilha(ctx, quem, ip, "excluir", name, rid, antes, null);
  });
}
async function listRows(name) {
  const ordem = name === "custos_modelo" ? "ordem, id" : "id";
  return all(`SELECT * FROM ${name} ORDER BY ${ordem}`);
}

// Contas.travarValorPago: conta paga/recebida ou conciliada não muda de valor.
// Nas tabelas genéricas o FinRotas responde 409; em contas/editar, 400.
async function travarValorPago(origem, ref, novos, status = 400) {
  const tab = origem === "custo" ? "custos" : origem === "lancamento" ? "lancamentos" : null;
  if (tab === null || !("valor" in novos)) return;
  const r = await one(`SELECT * FROM ${tab} WHERE id=$1`, [toInt(ref)]);
  if (!r || Math.abs(num(novos.valor) - num(r.valor)) < 0.005) return;
  const conciliado = await one("SELECT 1 AS ok FROM conc_link WHERE origem=$1 AND ref=$2", [origem, str(ref)]);
  const pago = tab === "custos"
    ? s(r.status).toUpperCase() === "OK" || truthy(r.data_pagamento)
    : truthy(r.baixa_data);
  if (conciliado) {
    throw new ApiError("Este lançamento está conciliado com o extrato: o valor não pode ser alterado. " +
      "Desvincule na Conciliação antes de corrigir.", status);
  }
  if (pago) {
    throw new ApiError("Esta conta já foi paga/recebida: o valor não pode ser alterado. Desfaça a baixa antes de corrigir.", status);
  }
}

// ------------------------------------------------------------------ contas: gravação
// Contas.salvarPlano: justificativa/forma/banco/data prevista e, se vier
// parcelas_lista, a programação das parcelas (as baixadas ficam).
async function salvarPlano(origem, ref, d) {
  if (!ORIGENS.includes(origem) || ref === null || ref === undefined || ref === "") throw new ApiError("Item inválido.");
  let parcelas;
  try {
    parcelas = d.parcelas === null || d.parcelas === undefined || d.parcelas === "" ? null : toInt(d.parcelas);
  } catch { throw new ApiError("Nº de parcelas inválido."); }
  if (parcelas !== null && parcelas < 1) throw new ApiError("Nº de parcelas deve ser 1 ou mais.");
  const dataPrev = dataOk(d.data_prevista, "Data prevista");
  const lista0 = d.parcelas_lista;
  const novas = [];
  if (lista0 !== null && lista0 !== undefined) {
    const lista = asList(lista0);
    for (let i = 1; i <= lista.length; i++) {
      const x = asMap(lista[i - 1]);
      const v = num(x.valor);
      if (v <= 0) throw new ApiError(`Parcela ${i}: informe o valor.`);
      novas.push([
        dataOk(x.data_prevista, `Data da parcela ${i}`), v, limpo(x.forma), limpo(x.banco),
        x.tipo === "entrada" || x.tipo === "parcela" ? x.tipo : null,
        truthy(x.antecipado) ? 1 : null,
        digitos(x.vezes) ? toInt(x.vezes) : null,
      ]);
    }
  }
  const vals = [dataPrev, limpo(d.forma), parcelas, limpo(d.banco), limpo(d.justificativa)];
  const refS = str(ref);
  await transacao(async (ctx) => {
    const algum = vals.some((v) => v !== null);
    if (!algum && !truthy(d.conta_id)) {
      await ctx.query("DELETE FROM contas_plano WHERE origem=$1 AND ref=$2", [origem, refS]);
    } else {
      await ctx.query(
        "INSERT INTO contas_plano (origem, ref, data_prevista, forma, parcelas, banco, justificativa) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (origem, ref) DO UPDATE SET data_prevista=excluded.data_prevista, " +
        "forma=excluded.forma, parcelas=excluded.parcelas, banco=excluded.banco, justificativa=excluded.justificativa",
        [origem, refS, ...vals]
      );
    }
    if ("conta_id" in d) {
      const c = d.conta_id;
      const cid = c === null || c === undefined || c === "" ? null : toInt(c);
      const ex = await ctx.one("SELECT 1 AS ok FROM contas_plano WHERE origem=$1 AND ref=$2", [origem, refS]);
      if (ex) await ctx.query("UPDATE contas_plano SET conta_id=$1 WHERE origem=$2 AND ref=$3", [cid, origem, refS]);
      else if (cid !== null) {
        await ctx.query("INSERT INTO contas_plano (origem, ref, conta_id) VALUES ($1,$2,$3)", [origem, refS, cid]);
      }
    }
    if (lista0 !== null && lista0 !== undefined) {
      await ctx.query("DELETE FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND baixa_data IS NULL", [origem, refS]);
      const mxRow = await ctx.one(
        "SELECT COALESCE(MAX(n),0) AS mx FROM contas_parcelas WHERE origem=$1 AND ref=$2", [origem, refS]);
      const mx = Math.trunc(num(mxRow.mx));
      for (let i = 1; i <= novas.length; i++) {
        const x = novas[i - 1];
        await ctx.query(
          "INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, forma, banco, tipo, antecipado, vezes) " +
          "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
          [origem, refS, mx + i, x[0], x[1], x[2], x[3], x[4], x[5], x[6]]
        );
      }
    }
  });
}

// Contas.baixarInterno: baixa só por aqui (financeiro); data vazia desfaz.
// aoGravar(ctx, n): opcional, roda dentro da mesma transação da baixa (trilha).
async function baixarInterno(origem, ref, n0, data, valor, aoGravar) {
  if (!ORIGENS.includes(origem)) throw new ApiError("Item inválido.");
  const d = dataOk(data, "Data da baixa");
  const simples = {
    lancamento: ["lancamentos", "Lançamento não encontrado."],
    custo: ["custos", "Conta a pagar não encontrada."],
    continua: ["continua", "Parcela não encontrada."],
  }[origem];
  if (simples) {
    const [tab, msg] = simples;
    const rid = intOuNada(ref);
    if (rid === null || !(await one(`SELECT id FROM ${tab} WHERE id=$1`, [rid]))) throw new ApiError(msg);
    await transacao(async (ctx) => {
      if (origem === "lancamento") {
        await ctx.query("UPDATE lancamentos SET baixa_data=$1 WHERE id=$2", [d, rid]);
      } else if (origem === "custo") {
        await ctx.query("UPDATE custos SET data_pagamento=$1, status=$2 WHERE id=$3",
          [d, d !== null ? "OK" : "AGENDADO", rid]);
      } else {
        await ctx.query("UPDATE continua SET status=$1, data_recebimento=$2 WHERE id=$3",
          [d !== null ? "PAGO" : "", d, rid]);
      }
      if (aoGravar) await aoGravar(ctx, 0);
    });
    return 0;
  }
  let n = toInt(ou(n0, 0));
  const refS = str(ref);
  return transacao(async (ctx) => {
    const row = n !== 0
      ? await ctx.one("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND n=$3", [origem, refS, n])
      : null;
    if (row) {
      if (d !== null) {
        const extra = num(row.juros) + num(row.multa);
        const recebido = num(valor);
        const v = recebido <= 0 ? row.valor : Math.max(round2(recebido - extra), 0.01);
        await ctx.query("UPDATE contas_parcelas SET baixa_data=$1, baixa_valor=$2 WHERE origem=$3 AND ref=$4 AND n=$5",
          [d, v, origem, refS, n]);
      } else {
        await ctx.query("UPDATE contas_parcelas SET baixa_data=NULL, baixa_valor=NULL WHERE origem=$1 AND ref=$2 AND n=$3",
          [origem, refS, n]);
      }
    } else if (d !== null) {
      const v = num(valor);
      if (v <= 0) throw new ApiError("Informe o valor recebido.");
      const mxRow = await ctx.one(
        "SELECT COALESCE(MAX(n),0) AS mx FROM contas_parcelas WHERE origem=$1 AND ref=$2", [origem, refS]);
      n = Math.trunc(num(mxRow.mx)) + 1;
      await ctx.query(
        "INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor, baixa_data, baixa_valor) VALUES ($1,$2,$3,$4,$5,$6,$7)",
        [origem, refS, n, d, v, d, v]
      );
    }
    if (aoGravar) await aoGravar(ctx, n);
    return n;
  });
}
// Contas.baixar: a baixa e a linha da trilha gravam na MESMA transação
// (21/12/2026): se uma falhar, nenhuma fica. Antes a trilha ia depois, à
// parte, e podia faltar o registro de quem deu a baixa.
async function baixar(origem, ref, n, data, valor, quem, ip) {
  return baixarInterno(origem, ref, n, data, valor, (ctx, nReal) => ctx.query(...trilhaLinha(
    quem, ip, truthy(data) ? "baixa" : "desfazer baixa", str(origem), ref, null, {
      n: nReal !== 0 ? nReal : null,
      data: truthy(data) ? data : null,
      valor: valor === null || valor === undefined || valor === "" ? null : valor,
    })));
}
// Contas.baixarLote: sequencial; se um item falha, os anteriores ficam baixados.
async function baixarLote(itensLote, data, quem, ip) {
  let feitos = 0;
  for (const o of itensLote) {
    const it = asMap(o);
    await baixar(it.origem, it.ref, it.n, data, it.valor, quem, ip);
    feitos++;
  }
  return feitos;
}

// conciliacao.cadastrar_lancamento (padrão fiel do Java): devolve o id.
async function cadastrarLancamento(d) {
  return transacao(async (ctx) => {
    const r = await ctx.one(
      "INSERT INTO lancamentos (tipo, vencimento, valor, fornecedor_cliente, categoria, centro_custos, observacao, conciliar_manual, empresa) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
      [textoOuNulo(d.tipo), parseDate(d.vencimento), num(d.valor), textoOuNulo(d.fornecedor_cliente),
       textoOuNulo(d.categoria), textoOuNulo(d.centro_custos), textoOuNulo(d.observacao),
       intOuNada(d.conciliar_manual),
       truthy(d.empresa) ? str(d.empresa).trim().toUpperCase() : null]
    );
    return r.id;
  });
}

// Contas.criarConta: contas a pagar (linhas de Custos) ou a receber avulsas.
// Com valor_e_total, as parcelas fecham os centavos na última.
async function criarConta(d) {
  const tipo = d.tipo;
  if (tipo !== "Pagar" && tipo !== "Receber") throw new ApiError("Tipo inválido.");
  const primeira = parseDate(d.vencimento);
  const valor = num(d.valor);
  const nome = s(d.fornecedor_cliente).trim();
  if (primeira === null || valor <= 0 || nome === "") {
    throw new ApiError("Informe fornecedor/cliente, valor e vencimento.");
  }
  const n = toInt(ou(d.parcelas, 1));
  if (!(n >= 1 && n <= 120)) throw new ApiError("Nº de parcelas deve ficar entre 1 e 120.");
  const p = await paramsMapa(poolDb);
  const empresa = normEmpresa(d.empresa, normEmpresa(p.empresa_conta_azul));
  const total = truthy(d.valor_e_total);
  const cada = total ? round2(valor / n) : valor;
  const ids = [];
  for (let i = 0; i < n; i++) {
    const v = !total || i < n - 1 ? cada : round2(valor - cada * (n - 1));
    const venc = addMeses(primeira, i);
    let obs = s(d.observacao).trim();
    const pago = truthy(d.pago) && i === 0;
    let dataPg = null;
    if (pago) {
      const x = dataOk(d.data_pagamento, "Data do pagamento");
      dataPg = x !== null ? x : venc;
    }
    const c = d.conta_id;
    const cid = c === null || c === undefined || c === "" ? null : toInt(c);
    if (tipo === "Receber") {
      if (n > 1) obs = `${obs === "" ? "" : `${obs} `}(${i + 1}/${n})`;
      const lid = await cadastrarLancamento({
        tipo, vencimento: venc, valor: v, fornecedor_cliente: nome, categoria: d.categoria,
        centro_custos: d.centro_custos, observacao: obs === "" ? null : obs, empresa,
      });
      await transacao(async (ctx) => {
        await ctx.query("UPDATE lancamentos SET conta_id=$1, baixa_data=$2 WHERE id=$3", [cid, dataPg, lid]);
      });
      ids.push(lid);
      continue;
    }
    const cod = d.codigo !== null && d.codigo !== undefined && d.codigo !== ""
      ? toInt(d.codigo)
      : (CATEGORIA_CODIGO[s(d.categoria)] ?? null);
    const sp = d.so_pagamento;
    const desc = s(d.descricao).trim();
    ids.push(await tabelasInsert("custos", {
      ano: Number(venc.slice(0, 4)), mes: Number(venc.slice(5, 7)), codigo: cod,
      descricao: desc === "" ? nome : desc, empresa, valor: v,
      status: pago ? "OK" : str(ou(d.status, "AGENDADO")).toUpperCase(),
      observacao: obs === "" ? null : obs, fornecedor: nome, categoria: d.categoria, forma: d.forma,
      vencimento: venc, centro_custos: limpo(d.centro_custos), conta_id: cid, data_pagamento: dataPg,
      parcela: n > 1 ? `${i + 1}/${n}` : null,
      so_pagamento: sp === null || sp === undefined || sp === "" ? null : toInt(sp),
    }));
  }
  return ids;
}

// Contas.gerarContratoContinuo: um cadastro gera as parcelas mensais.
async function gerarContratoContinuo(d) {
  const cliente = s(d.cliente).trim();
  const primeira = parseDate(d.primeiro_vencimento);
  const valor = num(d.valor);
  const n = toInt(ou(d.parcelas, 12));
  if (cliente === "" || primeira === null || valor <= 0) {
    throw new ApiError("Informe cliente, valor da parcela e primeiro vencimento.");
  }
  if (!(n >= 1 && n <= 120)) throw new ApiError("Nº de parcelas deve ficar entre 1 e 120.");
  const ids = [];
  for (let i = 0; i < n; i++) {
    const mod = limpo(d.mod_pagto);
    ids.push(await tabelasInsert("continua", {
      id_contrato: limpo(d.id_contrato), cliente,
      mod_pagto: mod !== null ? mod : `${n} parcelas`,
      venda_valor: valor, vencimento: addMeses(primeira, i),
      empresa: ou(d.empresa, null), equipe: ou(d.equipe, null),
      observacao: `Parcela ${i + 1}/${n}`,
    }));
  }
  return ids;
}

// Contas.editarConta: só lançamento a pagar (Custos) ou avulso.
async function editarConta(origem, ref, d, quem, ip) {
  const tab = origem === "custo" ? "custos" : origem === "lancamento" ? "lancamentos" : null;
  if (tab === null) {
    throw new ApiError("Este item vem de um cadastro de projeto: edite lá ou use a programação de parcelas.");
  }
  const mapa = tab === "custos"
    ? ["descricao", "fornecedor", "categoria", "forma", "centro_custos", "empresa", "observacao", "codigo", "conta_id", "valor", "vencimento", "so_pagamento"]
    : ["fornecedor_cliente", "categoria", "centro_custos", "empresa", "observacao", "conta_id", "valor", "vencimento"];
  const campos = {};
  for (const chave of mapa) if (chave in d) campos[chave] = d[chave];
  if ("valor" in campos && campos.valor !== null && campos.valor !== "" && !(Number(campos.valor) > 0)) {
    throw new ApiError("Informe um valor maior que zero.");
  }
  if (tab === "custos" && "fornecedor_cliente" in d && !("fornecedor" in campos)) {
    campos.fornecedor = d.fornecedor_cliente;
  }
  if ("vencimento" in campos && tab === "custos") {
    const v = parseDate(campos.vencimento);
    if (v !== null) {
      campos.ano = Number(v.slice(0, 4));
      campos.mes = Number(v.slice(5, 7));
    }
  }
  await travarValorPago(origem, ref, campos);
  await tabelasUpdate(tab, toInt(ref), campos, quem, ip);
}

// Contas.excluirConta: conciliado não exclui (aqui 400, como no Java; nas
// tabelas genéricas, 409).
async function excluirConta(origem, ref, quem, ip) {
  const tab = origem === "custo" ? "custos" : origem === "lancamento" ? "lancamentos" : null;
  if (tab === null) throw new ApiError("Só lançamentos a pagar (Custos) e avulsos podem ser excluídos aqui.");
  if (await one("SELECT 1 AS ok FROM conc_link WHERE origem=$1 AND ref=$2", [origem, str(ref)])) {
    throw new ApiError("Este lançamento está conciliado com o extrato. Desvincule na Conciliação antes de excluir.");
  }
  await tabelasDelete(tab, toInt(ref), quem, ip);
}

function conferirAtual(tit, d) {
  const va = d.valor_atual;
  if (va !== null && va !== undefined && va !== "" && Math.abs(num(tit.valor) - num(va)) > 0.005) {
    throw new ApiError("Este lançamento mudou desde que a tela foi aberta (agora está em " +
      `${brl(num(tit.valor))}). Atualize a tela e confira antes de ajustar de novo.`);
  }
}

// Contas.ajustarTitulo (banco/ajustar): desconto/juros/multa ou valor_final,
// com trava otimista valor_atual e registro em contas_ajustes.
async function ajustarTitulo(origem, ref, n0, d) {
  if (!ORIGENS.includes(origem)) throw new ApiError("Lançamento inválido.");
  const n = toInt(ou(n0, 0));
  return transacao(async (ctx) => {
    const tit = (await titulosConciliados(ctx)).titulos.find(
      (x) => x.origem === origem && str(x.ref) === str(ref) && toInt(ou(x.n, 0)) === n);
    if (!tit) throw new ApiError("Lançamento inválido.");
    if (truthy(tit.link_mov)) {
      throw new ApiError("Este lançamento já está conciliado: desvincule na conciliação antes de ajustar.");
    }
    conferirAtual(tit, d);
    let desconto = num(d.desconto), juros = num(d.juros), multa = num(d.multa);
    const atual = round2(num(tit.valor));
    if (d.valor_final !== null && d.valor_final !== undefined && d.valor_final !== "") {
      const dif = round2(num(d.valor_final) - atual);
      desconto = dif < 0 ? -dif : 0;
      juros = dif > 0 ? dif : 0;
      multa = 0;
    }
    if (Math.min(desconto, juros, multa) < 0) {
      throw new ApiError("Desconto, juros e multa não podem ser negativos.");
    }
    const novo = round2(atual - desconto + juros + multa);
    if (novo <= 0) throw new ApiError("O valor final precisa ser maior que zero.");
    if (Math.abs(novo - atual) < 0.005) throw new ApiError("Nada para ajustar: o valor continua o mesmo.");
    const partesNota = [];
    if (desconto > 0) partesNota.push(`desconto R$ ${brl(desconto)}`);
    if (juros > 0) partesNota.push(`juros R$ ${brl(juros)}`);
    if (multa > 0) partesNota.push(`multa R$ ${brl(multa)}`);
    const obsU = s(d.observacao).trim();
    const nota = `Ajuste na conciliação em ${br(hojeIso())}: ${partesNota.join(", ")} ` +
      `(R$ ${brl(atual)} → R$ ${brl(novo)})${obsU ? ` - ${obsU}` : ""}`;
    let nReal = n, vendaAntes = null, vendaDepois = null;
    if (["instalacao", "manutencao", "seguros"].includes(origem)) {
      let row = n !== 0
        ? await ctx.one("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND n=$3", [origem, str(ref), n])
        : null;
      if (!row) {
        const mx = await ctx.one(
          "SELECT COALESCE(MAX(n),0) AS mx FROM contas_parcelas WHERE origem=$1 AND ref=$2", [origem, str(ref)]);
        nReal = Math.trunc(num(mx.mx)) + 1;
        await ctx.query(
          "INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor) VALUES ($1,$2,$3,$4,$5)",
          [origem, str(ref), nReal, tit.data_efetiva, atual]);
        row = await ctx.one("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND n=$3",
          [origem, str(ref), nReal]);
      }
      const principal = num(row.valor);
      if (desconto >= principal - 0.004) {
        throw new ApiError("O desconto não pode ser igual ou maior que o valor da parcela.");
      }
      await ctx.query(
        "UPDATE contas_parcelas SET valor=$1, desconto=COALESCE(desconto,0)+$2, " +
        "juros=COALESCE(juros,0)+$3, multa=COALESCE(multa,0)+$4, " +
        "baixa_valor=CASE WHEN baixa_data IS NOT NULL THEN $1 ELSE baixa_valor END, " +
        "obs=$5 WHERE origem=$6 AND ref=$7 AND n=$8",
        [round2(principal - desconto), desconto, juros, multa,
         stripBarra(`${s(row.obs).trim()} | ${nota}`), origem, str(ref), nReal]);
      if (desconto > 0) {
        const campo = origem === "seguros" ? "valor" : "venda_valor";
        const pr = await ctx.one(`SELECT ${campo} AS v, observacao FROM ${origem} WHERE id=$1`, [toInt(ref)]);
        vendaAntes = num(pr.v);
        vendaDepois = round2(vendaAntes - desconto);
        await ctx.query(`UPDATE ${origem} SET ${campo}=$1, observacao=$2 WHERE id=$3`,
          [vendaDepois, stripBarra(`${s(pr.observacao).trim()} | ${nota}`), toInt(ref)]);
      }
    } else if (origem === "custo") {
      const r = await ctx.one("SELECT observacao FROM custos WHERE id=$1", [toInt(ref)]);
      await ctx.query("UPDATE custos SET valor=$1, observacao=$2 WHERE id=$3",
        [novo, stripBarra(`${s(r && r.observacao).trim()} | ${nota}`), toInt(ref)]);
    } else if (origem === "lancamento") {
      await ctx.query("UPDATE lancamentos SET valor=$1 WHERE id=$2", [novo, toInt(ref)]);
    } else { // continua
      await ctx.query("UPDATE continua SET venda_valor=$1 WHERE id=$2", [novo, toInt(ref)]);
    }
    await ctx.query(
      "INSERT INTO contas_ajustes (origem, ref, n, data, desconto, juros, multa, tarifa, venda_antes, venda_depois, observacao, criado_em) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,0,$8,$9,$10,$11)",
      [origem, str(ref), nReal, hojeIso(), desconto, juros, multa, vendaAntes, vendaDepois, nota, agoraTxt()]);
    return { n: nReal, valor_antes: atual, valor: novo, desconto, juros, multa };
  });
}

// Contas.editarParcela: uma parcela a receber de projeto. O desconto acumula
// na parcela e abate o valor da venda, com registro em contas_ajustes.
async function editarParcela(origem, ref, n0, d) {
  if (!["instalacao", "manutencao", "seguros"].includes(origem)) {
    throw new ApiError("Só parcelas de projetos (instalação, manutenção, ISS/IMS) podem ser editadas aqui.");
  }
  const n1 = toInt(ou(n0, 0));
  const desc = num(d.desconto), juros = num(d.juros), multa = num(d.multa), tarifa = num(d.tarifa);
  if (Math.min(desc, juros, multa, tarifa) < 0) {
    throw new ApiError("Desconto, juros, multa e tarifa não podem ser negativos.");
  }
  const prev = dataOk(d.data_prevista, "Vencimento previsto");
  const forma = limpo(d.forma);
  const c = d.conta_id;
  const cid = c === null || c === undefined || c === "" ? null : toInt(c);
  const tabela = origem;
  const campo = origem === "seguros" ? "valor" : "venda_valor";
  const refS = str(ref);
  return transacao(async (ctx) => {
    let n = n1;
    const tit = (await itens(ctx)).itens.find(
      (t) => t.origem === origem && str(t.ref) === str(ref) && toInt(ou(t.n, 0)) === n
    );
    if (!tit) throw new ApiError("Parcela não encontrada (talvez já tenha sido alterada). Atualize a tela.");
    if (tit.status === "Baixado") throw new ApiError("Parcela já recebida: desfaça o recebimento para editar.");
    conferirAtual(tit, d);
    let row = n !== 0
      ? await ctx.one("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND n=$3", [origem, refS, n])
      : null;
    if (!row) {
      const mxRow = await ctx.one(
        "SELECT COALESCE(MAX(n),0) AS mx FROM contas_parcelas WHERE origem=$1 AND ref=$2", [origem, refS]);
      n = Math.trunc(num(mxRow.mx)) + 1;
      await ctx.query(
        "INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor) VALUES ($1,$2,$3,$4,$5)",
        [origem, refS, n, tit.data_efetiva, tit.valor]
      );
      row = await ctx.one("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND n=$3", [origem, refS, n]);
    }
    const principal = num(row.valor);
    if (desc >= principal - 0.004) throw new ApiError("O desconto não pode ser igual ou maior que o valor da parcela.");
    const novo = round2(principal - desc);
    const obsU = s(d.observacao).trim();
    await ctx.query(
      "UPDATE contas_parcelas SET valor=$1, data_prevista=COALESCE($2, data_prevista), forma=$3, conta_id=$4, " +
      "desconto=COALESCE(desconto,0)+$5, juros=$6, multa=$7, tarifa=$8, obs=$9 WHERE origem=$10 AND ref=$11 AND n=$12",
      [novo, prev, forma, cid, desc, juros, multa, tarifa, obsU === "" ? row.obs : obsU, origem, refS, n]
    );
    let antes = null, depois = null;
    if (desc > 0) {
      const pr = await ctx.one(`SELECT ${campo} AS v, observacao FROM ${tabela} WHERE id=$1`, [toInt(ref)]);
      antes = num(pr.v);
      depois = round2(antes - desc);
      const nota = `Desconto de R$ ${brl(desc)} na parcela ${n} em ${br(hojeIso())}`;
      const obs = stripBarra(`${s(pr.observacao).trim()} | ${nota}`);
      await ctx.query(`UPDATE ${tabela} SET ${campo}=$1, observacao=$2 WHERE id=$3`, [depois, obs, toInt(ref)]);
    }
    await ctx.query(
      "INSERT INTO contas_ajustes (origem, ref, n, data, desconto, juros, multa, tarifa, venda_antes, venda_depois, observacao, criado_em) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
      [origem, refS, n, hojeIso(), desc, juros, multa, tarifa, antes, depois, obsU === "" ? null : obsU, agoraTxt()]
    );
    return { n, valor: novo, venda_antes: antes, venda_depois: depois };
  });
}

// ------------------------------------------------------------------ forma de pagamento
async function fpProjeto(origem, ref) {
  if (!FP_ORIGENS.includes(origem)) throw new ApiError("Cadastro sem forma de pagamento por parcelas.");
  const r = await one(`SELECT * FROM ${origem} WHERE id=$1`, [toInt(ref)]);
  if (!r) throw new ApiError("Cadastro não encontrado.");
  const venda = num(origem === "seguros" ? r.valor : r.venda_valor);
  const antigo = origem === "seguros" ? num(r.recebido) : recebidoBase(origem, r);
  return { r, venda, antigo };
}
async function linksSet(origem, ref) {
  const out = new Set();
  for (const x of await all("SELECT n FROM conc_link WHERE origem=$1 AND ref=$2", [origem, str(ref)])) {
    out.add(Math.trunc(num(x.n)));
  }
  return out;
}

// FormaPagamento.formaPagamento
async function formaPagamento(origem, ref) {
  const cmap = new Map();
  const contasLista = [];
  for (const r of await all("SELECT id, nome FROM contas_fin ORDER BY ordem, id")) {
    cmap.set(r.id, r.nome);
    contasLista.push({ id: r.id, nome: r.nome });
  }
  if (origem === "continua") {
    const pl = await one("SELECT forma, conta_id FROM contas_plano WHERE origem='continua' AND ref=$1", [str(ref)]);
    return {
      origem, forma: pl ? pl.forma : null, conta_id: pl ? pl.conta_id : null,
      contas: contasLista, formas: FORMAS,
    };
  }
  const fp = await fpProjeto(origem, ref);
  const rows = await all("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2", [origem, str(ref)]);
  const lk = await linksSet(origem, ref);
  const rot = rotulos(rows);
  const lista = rot.ordem.map((x, i) => {
    const banco = cmap.get(x.conta_id);
    return {
      n: x.n, rotulo: rot.nomes[i], tipo: ou(x.tipo, "parcela"),
      data_prevista: x.data_prevista, valor: round2(num(x.valor)), forma: x.forma,
      conta_id: x.conta_id, banco: truthy(banco) ? banco : x.banco,
      antecipado: truthy(x.antecipado), vezes: x.vezes,
      baixa_data: x.baixa_data, baixa_valor: x.baixa_valor,
      desconto: num(x.desconto), juros: num(x.juros), multa: num(x.multa),
      conciliada: lk.has(toInt(x.n)), obs: x.obs,
    };
  });
  let recebido = 0, aberto = 0;
  for (const x of lista) {
    if (truthy(x.baixa_data)) recebido += num(x.baixa_valor !== null && x.baixa_valor !== undefined ? x.baixa_valor : x.valor);
    else aberto += x.valor;
  }
  return {
    origem, ref, venda: round2(fp.venda), parcelas: lista, contas: contasLista, formas: FORMAS,
    recebido_antigo: round2(fp.antigo), recebido: round2(recebido + fp.antigo),
    programado_aberto: round2(aberto),
    nao_programado: round2(fp.venda - fp.antigo - recebido - aberto),
  };
}

// FormaPagamento.salvar: a soma não passa da venda + 0,01 e parcela conciliada
// não muda de valor/recebimento nem some.
async function salvarFormaPagamento(origem, ref, d) {
  if (origem === "continua") {
    await salvarPlano("continua", ref, { forma: d.forma, conta_id: d.conta_id });
    return formaPagamento(origem, ref);
  }
  const fp = await fpProjeto(origem, ref);
  const itensNovos = asList(ou(d.parcelas, []));
  const refS = str(ref);
  const atuais = new Map();
  for (const x of await all("SELECT * FROM contas_parcelas WHERE origem=$1 AND ref=$2", [origem, refS])) {
    atuais.set(x.n, x);
  }
  const lk = await linksSet(origem, ref);
  const validas = [];
  let total = 0;
  for (let i = 1; i <= itensNovos.length; i++) {
    const x = asMap(itensNovos[i - 1]);
    const nome = x.tipo === "entrada" ? "Entrada" : `Parcela ${i}`;
    const v = round2(num(x.valor));
    if (v <= 0) throw new ApiError(`${nome}: informe o valor.`);
    const dp = dataOk(x.data_prevista, `${nome}: vencimento`);
    if (dp === null) throw new ApiError(`${nome}: informe o vencimento.`);
    const bd = dataOk(x.baixa_data, `${nome}: data do recebimento`);
    const bv = bd !== null ? (num(x.baixa_valor) > 0 ? round2(num(x.baixa_valor)) : v) : null;
    const cid = x.conta_id === null || x.conta_id === undefined || x.conta_id === "" ? null : toInt(x.conta_id);
    const n = digitos(x.n) && atuais.has(Number(s(x.n))) ? Number(s(x.n)) : null;
    if (n !== null && lk.has(n)) {
      const a = atuais.get(n);
      const abd = truthy(a.baixa_data) ? a.baixa_data : null;
      if (Math.abs(num(a.valor) - v) > 0.004 || abd !== bd) {
        throw new ApiError(`${nome} está conciliada no banco: desfaça a conciliação para mudar valor ou recebimento.`);
      }
    }
    const vezes = digitos(x.vezes) && Number(s(x.vezes)) > 1 ? Number(s(x.vezes)) : null;
    const forma = s(x.forma).trim();
    const obs = s(x.obs).trim();
    validas.push({
      n, tipo: x.tipo === "entrada" ? "entrada" : "parcela", data_prevista: dp, valor: v,
      forma: forma === "" ? null : forma, conta_id: cid,
      antecipado: truthy(x.antecipado) ? 1 : null, vezes, baixa_data: bd, baixa_valor: bv,
      obs: obs === "" ? null : obs,
    });
    total += bd !== null ? bv : v;
  }
  if (total + fp.antigo > fp.venda + 0.01) {
    throw new ApiError(`A soma da entrada e das parcelas (${brl(total + fp.antigo)}) passa do valor da venda (${brl(fp.venda)}).`);
  }
  const manter = new Set(validas.filter((x) => x.n !== null).map((x) => x.n));
  const removidas = [...atuais.keys()].filter((n) => !manter.has(n));
  for (const n of removidas) {
    if (lk.has(n)) {
      throw new ApiError("Uma parcela conciliada no banco foi removida: desfaça a conciliação antes de excluí-la.");
    }
  }
  await transacao(async (ctx) => {
    for (const n of removidas) {
      await ctx.query("DELETE FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND n=$3", [origem, refS, n]);
    }
    const mxRow = await ctx.one(
      "SELECT MAX(n) AS mx FROM (SELECT n FROM contas_parcelas WHERE origem=$1 AND ref=$2 UNION ALL " +
      "SELECT n FROM conc_link WHERE origem=$3 AND ref=$4 UNION ALL SELECT n FROM contas_ajustes WHERE origem=$5 AND ref=$6) t",
      [origem, refS, origem, refS, origem, refS]
    );
    let mx = mxRow.mx === null || mxRow.mx === undefined ? 0 : Math.trunc(num(mxRow.mx));
    for (const a of atuais.keys()) mx = Math.max(mx, a);
    for (const x of validas) {
      const vals = [x.data_prevista, x.valor, x.forma, x.conta_id, x.tipo, x.antecipado, x.vezes, x.baixa_data, x.baixa_valor, x.obs];
      if (x.n !== null) {
        await ctx.query(
          "UPDATE contas_parcelas SET data_prevista=$1, valor=$2, forma=$3, conta_id=$4, tipo=$5, antecipado=$6, vezes=$7, " +
          "baixa_data=$8, baixa_valor=$9, obs=$10 WHERE origem=$11 AND ref=$12 AND n=$13",
          [...vals, origem, refS, x.n]
        );
      } else {
        mx++;
        await ctx.query(
          "INSERT INTO contas_parcelas (data_prevista, valor, forma, conta_id, tipo, antecipado, vezes, baixa_data, " +
          "baixa_valor, obs, origem, ref, n) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
          [...vals, origem, refS, mx]
        );
      }
    }
  });
  return formaPagamento(origem, ref);
}

// ------------------------------------------------------------------ modelo do mês
// ModeloMes: cada linha ativa do modelo vira uma linha de Custos (AGENDADO)
// com o valor do mês anterior como previsão. Idempotente por modelo_id.
const INICIO_PADRAO = "2026-12";

function normModelo(x) {
  let t = s(x).normalize("NFKD").replace(/[^\x00-\x7F]/g, "").toLowerCase();
  t = t.replace(/\b\d{1,2}\s*\/\s*\d{1,2}\b/g, " ");
  return t.replace(/[^a-z0-9]+/g, " ").trim();
}
function ym(x) {
  const partes = str(x).split("-");
  if (partes.length < 2) return null;
  try { return [toInt(partes[0]), toInt(partes[1])]; } catch { return null; }
}
const cmpYm = (a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]);
function zfill2(v) {
  const t = s(v);
  return t.length >= 2 ? t : "0".repeat(2 - t.length) + t;
}
// (texto da parcela no mês, acabou?)
function parcelaNoMes(t, ano, mes) {
  const par = s(t.parcela).trim();
  const ref = ym(t.parcela_ref);
  if (par === "" || !par.includes("/")) return [null, false];
  let x, tot;
  try {
    const ps = par.split("/");
    x = toInt(ps[0]);
    tot = toInt(ps[1]);
  } catch { return [null, false]; }
  if (ref !== null) x += (ano * 12 + mes) - (ref[0] * 12 + ref[1]);
  if (x < 1 || x > tot) return [null, true];
  return [`${x}/${tot}`, false];
}
async function inicioModelo(db) {
  const r = await db.one("SELECT valor FROM params WHERE chave='modelo_inicio'");
  return ym(r ? r.valor : INICIO_PADRAO) || ym(INICIO_PADRAO);
}
function anteriorModelo(t, anteriores, usados) {
  for (const r of anteriores) {
    if (r.modelo_id === t.id && !usados.has(r.id)) return r;
  }
  let cands = anteriores.filter((r) =>
    !usados.has(r.id) && !truthy(r.modelo_id) && normModelo(r.descricao) === normModelo(t.descricao) &&
    r.empresa === t.empresa);
  if (cands.length === 0) {
    const c3 = anteriores.filter((r) =>
      !usados.has(r.id) && !truthy(r.modelo_id) && r.codigo === t.codigo &&
      r.empresa === t.empresa && zfill2(r.dia) === zfill2(t.dia));
    cands = c3.length === 1 ? c3 : [];
  }
  const dt = zfill2(t.dia);
  cands = [...cands].sort((a, b) => (zfill2(a.dia) !== dt) - (zfill2(b.dia) !== dt));
  return cands.length === 0 ? null : cands[0];
}
async function gerar(db, ano, mes, simular) {
  const pa = mes > 1 ? ano : ano - 1, pm = mes > 1 ? mes - 1 : 12;
  const modelo = await db.all("SELECT * FROM custos_modelo WHERE COALESCE(ativo,1)=1 ORDER BY ordem, id");
  const ja = new Set(
    (await db.all("SELECT modelo_id FROM custos WHERE ano=$1 AND mes=$2 AND modelo_id IS NOT NULL", [ano, mes]))
      .map((r) => r.modelo_id)
  );
  const anteriores = await db.all("SELECT * FROM custos WHERE ano=$1 AND mes=$2 ORDER BY id", [pa, pm]);
  const usados = new Set();
  const criar = [];
  for (const t of modelo) {
    if (ja.has(t.id)) continue;
    const [parcela, acabou] = parcelaNoMes(t, ano, mes);
    if (acabou) continue;
    const a = anteriorModelo(t, anteriores, usados);
    if (a !== null) usados.add(a.id);
    criar.push({ t, parcela, valor: a !== null ? num(a.valor) : 0 });
  }
  if (simular) return { a_criar: criar.length, destino: [ano, mes], modelo: modelo.length };
  for (const c of criar) {
    const t = c.t;
    let venc = null;
    const f = pyFloat(s(t.dia).trim());
    if (f !== null && !Number.isNaN(f) && mes >= 1 && mes <= 12 && ano >= 1 && ano <= 9999) {
      const dia = Math.trunc(f);
      venc = isoDia(ano, mes, Math.min(Math.max(dia, 1), diasNoMes(ano, mes)));
    }
    await db.query(
      "INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, dia, status, vencimento, fornecedor, conta_id, parcela, " +
      "observacao, modelo_id) VALUES ($1,$2,$3,$4,$5,$6,$7,'AGENDADO',$8,$9,$10,$11,$12,$13)",
      [ano, mes, t.codigo ?? null, t.descricao ?? null, t.empresa ?? null, round2(c.valor),
       t.dia === null || t.dia === undefined ? null : str(t.dia), venc, t.fornecedor ?? null,
       t.conta_id ?? null, c.parcela, t.observacao ?? null, t.id]
    );
  }
  return { criados: criar.length, destino: [ano, mes] };
}
async function gerarMes(ano, mes, simular) {
  if (simular) return gerar(poolDb, ano, mes, true);
  return transacao((ctx) => gerar(ctx, ano, mes, false));
}
// FinRotas.prepararMes: GET simula, POST gera (backup prévio é do bloco de
// arquivos, ainda não portado — no Java o padrão também não faz nada).
async function prepararMes(method, body, queryParams) {
  let ano, mes;
  try {
    ano = toInt(method === "GET" ? queryParams.ano : body.ano);
    mes = toInt(method === "GET" ? queryParams.mes : body.mes);
  } catch { throw new ApiError("Informe ano e mês."); }
  return gerarMes(ano, mes, method === "GET");
}

let feitoMes = null;
function precisaMes(r, alvo) {
  if (!r) return true;
  const u = ym(r.valor);
  return cmpYm(u !== null ? u : [0, 0], alvo) < 0;
}
// ModeloMes.garantirMesAtual: na primeira chamada de cada mês (a partir do
// início do modelo) abre o mês. Idempotente e sem erro para quem chama —
// inclusive se a tabela params ainda não existir; a próxima chamada tenta
// de novo (feitoMes só marca depois de dar certo, como no Java).
async function garantirMesAtual() {
  const hoje = new Date();
  const alvo = [hoje.getFullYear(), hoje.getMonth() + 1];
  if (feitoMes !== null && cmpYm(feitoMes, alvo) === 0) return;
  try {
    if (cmpYm(alvo, await inicioModelo(poolDb)) >= 0) {
      const r = await one("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'");
      if (precisaMes(r, alvo)) {
        await transacao(async (ctx) => {
          const r2 = await ctx.one("SELECT valor FROM params WHERE chave='modelo_ultimo_mes'");
          if (precisaMes(r2, alvo)) {
            await gerar(ctx, alvo[0], alvo[1], false);
            await ctx.query(
              "INSERT INTO params (chave, valor) VALUES ('modelo_ultimo_mes', $1) " +
              "ON CONFLICT (chave) DO UPDATE SET valor=excluded.valor",
              [`${alvo[0]}-${mm(alvo[1])}`]
            );
          }
        });
      }
    }
    feitoMes = alvo;
  } catch (e) {
    console.error("modelo_mes.garantir_mes_atual:", e && e.message ? e.message : e);
  }
}

// ------------------------------------------------------------------ despacho
// FinRotas.tabelas recortada a custos/custos_modelo/lancamentos.
async function rotaTabelas(method, partes, body, quem, ip) {
  const head = partes[0], n = partes.length;
  if (method === "GET" && n === 1) {
    return head === "lancamentos" ? lancamentosLista() : listRows(head);
  }
  if (method === "POST" && n === 1) {
    return { id: await tabelasInsert(head, body) };
  }
  const origem = head === "custos" ? "custo" : head === "lancamentos" ? "lancamento" : null;
  if (method === "PUT" && n === 2) {
    const rid = idDaRota(partes[1]);
    if (origem !== null) await travarValorPago(origem, rid, clean(head, body), 409);
    await tabelasUpdate(head, rid, body, quem, ip);
    return { ok: true };
  }
  if (method === "DELETE" && n === 2) {
    const rid = idDaRota(partes[1]);
    if (origem !== null &&
        await one("SELECT 1 AS ok FROM conc_link WHERE origem=$1 AND ref=$2", [origem, str(rid)])) {
      throw new ApiError("Este lançamento está conciliado com o extrato. Desvincule na Conciliação antes de excluir.", 409);
    }
    await tabelasDelete(head, rid, quem, ip);
    return { ok: true };
  }
  if (method === "POST" && n === 3 && partes[2] === "renovar") {
    // Vigencia.renovar só existe em seguros/preventiva (outra fase).
    throw new ApiError("Renovação só existe em Seguro, Monitoramento e Manutenção Preventiva.");
  }
  throw new ApiError("Rota não encontrada.", 404);
}

// Retorna {tratado, valor}: tratado=false deixa o index seguir para o 501.
async function rotaFinanceiro(method0, sub, body0, queryParams0, quem, ip) {
  const method = String(method0 || "").toUpperCase();
  const partes = String(sub || "").replace(/^\/+|\/+$/g, "").split("/");
  const head = partes[0];
  const body = asMap(body0);
  const queryParams = asMap(queryParams0);

  // FinRotas.contas, parte forma-pagamento/<origem>/<id>
  if (head === "forma-pagamento") {
    const ref = idDaRota(partes[2], "Cadastro não encontrado.");
    const valor = method === "PUT"
      ? await salvarFormaPagamento(partes[1], ref, body)
      : await formaPagamento(partes[1], ref);
    return { tratado: true, valor };
  }

  if (head === "contas") {
    if (partes.length > 1 && partes[1] === "boleto") return { tratado: false };
    if (method === "GET" && partes.length > 1) throw new ApiError("Rota não encontrada.", 404);
    if (method === "PUT" || method === "POST") {
      switch (partes[1]) {
        case "baixar":
          await baixar(body.origem, body.ref, body.n, body.data, body.valor, quem, ip);
          break;
        case "editar-parcela":
          await editarParcela(body.origem, body.ref, body.n, body);
          break;
        case "nova":
          await criarConta(body);
          break;
        case "editar":
          await editarConta(body.origem, body.ref, body, quem, ip);
          break;
        case "excluir": {
          const itensExcluir = truthy(body.itens) ? asList(body.itens) : [body];
          for (const o of itensExcluir) {
            const it = asMap(o);
            await excluirConta(it.origem, it.ref, quem, ip);
          }
          break;
        }
        case "baixar-lote":
          await baixarLote(asList(ou(body.itens, [])), body.data, quem, ip);
          break;
        case "contrato-continuo":
          await gerarContratoContinuo(body);
          break;
        default:
          await salvarPlano(typeof body.origem === "string" ? body.origem : str(body.origem), body.ref, body);
      }
    }
    // Mutações (e o GET) respondem a lista completa, como no Java.
    return { tratado: true, valor: await itensContas() };
  }

  if (head === "custos" && partes.length === 2 && partes[1] === "preparar-mes") {
    return { tratado: true, valor: await prepararMes(method, body, queryParams) };
  }
  if (head === "operacional" && method === "POST" && partes.length === 1) {     // um registro por mês: repetir o mês altera
    const d = clean(head, body), ja = await one("SELECT id FROM operacional WHERE ano=$1 AND mes=$2", [d.ano ?? null, d.mes ?? null]);
    if (ja) {
      await tabelasUpdate(head, ja.id, body, quem, ip);
      return { tratado: true, valor: { id: ja.id } };
    }
  }
  if (["custos", "custos_modelo", "lancamentos", "operacional"].includes(head)) {
    return { tratado: true, valor: await rotaTabelas(method, partes, body, quem, ip) };
  }
  return { tratado: false };
}

module.exports = {
  rotaFinanceiro, itensContas, garantirMesAtual, montar, titulosConciliados,
  extratoUnificado, baixasSemExtrato, baixasNoSaldo, baixarInterno, criarConta, ajustarTitulo,
  tabelasDelete, round2, brl, normTxt, poolDb,
};
