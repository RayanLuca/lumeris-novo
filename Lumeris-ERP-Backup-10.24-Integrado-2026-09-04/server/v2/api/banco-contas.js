"use strict";
// Banco › Contas financeiras, centros de custo e importação de extrato
// (Fase 5): porte de banco/Banco.java (contas, depósito/retirada, ajuste de
// saldo, movimentação manual, arquivar, opções), BancoBase.java (conta, norm,
// ESPELHO, TIPOS_CONTA), BancoConfig.java (centros de custo), fin/Centros.java
// (nome do centro do projeto e criação manual), BancoImportacao.java
// (detectarConfig, normalizar, gravarLinhas, importações, desfazer) e a
// leitura de arquivo de Conciliacao.java + XlsxLeitor.java (texto/CSV, OFX e
// XLSX sem dependências), com o mesmo contrato JSON do Java.
const zlib = require("zlib");
const { one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const {
  truthy, ou, s, str, num, toInt, parseDate, hojeIso, diffDias, asList, asMap,
} = require("./_util");
const { titulosConciliados, baixasSemExtrato, baixasNoSaldo, round2, normTxt, poolDb } = require("./financeiro");

const TIPOS_CONTA = ["Caixa", "Conta corrente", "Poupança", "Cartão de crédito", "Aplicação", "Outra"];
const FORMAS = ["PIX", "Boleto", "Cartão de crédito", "Financiamento", "Transferência / TED", "Dinheiro", "Cheque", "Outra"];
const ESPELHO = "[espelho]";
const EMPRESAS = ["ILUMINAR", "LUMERIS"];
const MAX_COLS = 26;
// fin/Centros.FONTES: tabela -> [campo do ID, rótulo da origem]
const FONTES = {
  instalacao: ["id_projeto", "Instalação"], manutencao: ["id_projeto", "Manutenção"],
  continua: ["id_contrato", "Contínua"], seguros: ["numero", "ISS/IMS"],
};
const TABELAS_CC = ["custos", "lancamentos"];

// BancoBase.norm: sem acento, minúsculo, espaços simples (igual ao normTxt).
const norm = (x) => normTxt(x);

function agoraIso() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function agoraTxt() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
// ID sempre como número (nunca texto contra coluna numérica); inválido -> null.
function inteiroOuNull(v) {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}
const vazio = (x) => x === null || x === undefined || x === "";
const limpo = (nome) => s(nome).trim().split(/\s+/).filter(Boolean).join(" ");

// Trilha dentro da mesma transação (base/Trilha.registrar), antes/depois
// reduzidos ao que mudou; sem mudança, não grava. Mesmo padrão de financeiro.js.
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
  await ctx.query(
    "INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [agoraIso(), quem || null, ip || null, acao, tabela, ref === null || ref === undefined ? null : str(ref),
     a ? JSON.stringify(a) : null, d ? JSON.stringify(d) : null]
  );
}

// BancoBase.lerConfig: config gravada como JSON; ilegível/vazia vira null.
function lerConfig(raw) {
  if (!truthy(raw)) return null;
  if (typeof raw === "object") return raw;
  try { return JSON.parse(str(raw)); } catch { return null; }
}

// ====================================================================== contas financeiras
async function conta(id) {
  const cid = inteiroOuNull(id);
  const r = cid === null ? null : await one("SELECT * FROM contas_fin WHERE id=$1", [cid]);
  if (!r) throw new ApiError("Conta financeira não encontrada.");
  return { ...r, config: lerConfig(r.config) };
}

// Sugestões de conciliação (banco-conciliacao.js) de forma preguiçosa, para
// não criar ciclo de require; qualquer falha conta como nenhuma sugerida.
async function sugestoesAuto(titulos) {
  const auto = new Set();
  try {
    const mod = require("./banco-conciliacao");
    const fn = mod && mod.sugestoes;
    if (typeof fn !== "function") return auto;
    let r;
    if (fn.length >= 2) r = await fn(titulos, hojeIso());
    else if (fn.length === 1) r = await fn(titulos);
    else r = await fn();
    const colher = (valor) => {
      if (!valor) return;
      if (valor instanceof Map) {
        for (const [k, v] of valor) if (v === true || truthy(v && v.auto)) auto.add(Number(k));
      } else if (Array.isArray(valor)) {
        for (const it of valor) {
          if (it && truthy(it.auto)) auto.add(Number(it.mov_id ?? it.id ?? it.n));
        }
      } else if (typeof valor === "object") {
        if (valor.sugestoes !== undefined) { colher(valor.sugestoes); return; }
        for (const [k, v] of Object.entries(valor)) if (v === true || truthy(v && v.auto)) auto.add(Number(k));
      }
    };
    colher(r);
  } catch { /* sem sugestões */ }
  return auto;
}

// Banco.listarContas: cada conta com saldo, pendentes, sugeridas, última
// importação, saldo do banco e API.
async function listarContas() {
  const { titulos } = await titulosConciliados(poolDb);
  const baixas = await baixasNoSaldo(poolDb, await baixasSemExtrato(poolDb, titulos));   // saldo pelo extrato
  const auto = await sugestoesAuto(titulos);
  const links = new Set((await all("SELECT DISTINCT mov_id FROM conc_link")).map((r) => r.mov_id));
  const movsPorConta = new Map();
  for (const m of await all("SELECT id, conta_id, data, valor, arquivado FROM extrato_mov ORDER BY id")) {
    if (!movsPorConta.has(m.conta_id)) movsPorConta.set(m.conta_id, []);
    movsPorConta.get(m.conta_id).push(m);
  }
  const impPorConta = new Map();
  for (const r of await all(
    "SELECT DISTINCT ON (conta_id) conta_id, criado_em, arquivo, novas, repetidas " +
    "FROM extrato_import ORDER BY conta_id, id DESC")) {
    impPorConta.set(r.conta_id, { criado_em: r.criado_em, arquivo: r.arquivo, novas: r.novas, repetidas: r.repetidas });
  }
  const saldoBancoPorConta = new Map();
  for (const r of await all(
    "SELECT DISTINCT ON (conta_id) conta_id, data, saldo, consultado_em " +
    "FROM banco_saldo ORDER BY conta_id, data DESC")) {
    saldoBancoPorConta.set(r.conta_id, { data: r.data, saldo: r.saldo, consultado_em: r.consultado_em });
  }
  const apiPorConta = new Map();
  for (const r of await all("SELECT conta_id, ativo, ultimo_sync, ultimo_erro FROM banco_api")) {
    apiPorConta.set(r.conta_id, { ativo: r.ativo, ultimo_sync: r.ultimo_sync, ultimo_erro: r.ultimo_erro });
  }

  const out = [];
  for (const r of await all("SELECT * FROM contas_fin ORDER BY ordem, id")) {
    const c = { ...r, config: lerConfig(r.config) };
    const movs = movsPorConta.get(r.id) || [];
    let sb = 0, sm = 0;
    for (const b of baixas) if (b.conta_id === r.id) sb += num(b.valor);
    for (const m of movs) sm += m.valor === null || m.valor === undefined ? 0 : num(m.valor);
    c.saldo_baixas = round2(sb);
    c.saldo = round2(num(c.saldo_inicial) + sm + c.saldo_baixas);
    c.saldo_extrato = round2(num(c.saldo_inicial) + sm);
    // Só conta corrente tem o saldo à mostra e entra nos totais.
    c.exposto = s(c.tipo).trim().toLowerCase().startsWith("conta corrente");
    let pendentes = 0, sugeridas = 0, ultima = null;
    for (const m of movs) {
      if (!truthy(m.arquivado) && !links.has(m.id)) {
        pendentes++;
        if (auto.has(m.id)) sugeridas++;
      }
      if (truthy(m.data) && (ultima === null || str(m.data) > ultima)) ultima = str(m.data);
    }
    c.pendentes = pendentes;
    c.sugeridas = sugeridas;
    c.movimentacoes = movs.length;
    c.ultima_data = ultima;
    c.ultima_importacao = impPorConta.get(r.id) ?? null;
    c.saldo_banco = saldoBancoPorConta.get(r.id) ?? null;
    c.api = apiPorConta.get(r.id) ?? null;
    out.push(c);
  }
  return out;
}

// Banco.salvarConta: só as chaves presentes; criação devolve {id}, edição {ok}.
async function salvarConta(body, id) {
  const d = asMap(body);
  const criando = id === null || id === undefined;
  const nome = s(d.nome).trim();
  if (criando && nome === "") throw new ApiError("Informe o nome da conta.");
  const empresaTxt = s(d.empresa).trim().toUpperCase();
  const empresa = empresaTxt === "" ? null : empresaTxt;
  if (empresa !== null && !EMPRESAS.includes(empresa)) {
    throw new ApiError("Empresa inválida (Iluminar ou Lumeris).");
  }
  const tipo = s(d.tipo).trim();
  if (tipo !== "" && !TIPOS_CONTA.includes(tipo)) {
    throw new ApiError(`Tipo de conta inválido. Use: ${TIPOS_CONTA.join(", ")}.`);
  }
  const campos = {};
  for (const k of ["nome", "tipo", "banco"]) {
    if (k in d) {
      const v = s(d[k]).trim();
      campos[k] = v === "" ? null : v;
    }
  }
  if ("empresa" in d) campos.empresa = empresa;
  if ("saldo_inicial" in d) campos.saldo_inicial = num(d.saldo_inicial);
  if ("ativa" in d) campos.ativa = truthy(d.ativa) ? 1 : 0;
  if ("config" in d) campos.config = truthy(d.config) ? JSON.stringify(d.config) : null;

  if (!criando) {
    const cid = inteiroOuNull(id);
    const cols = Object.keys(campos);
    if (cid !== null && cols.length > 0) {
      await transacao(async (ctx) => {
        await ctx.query(
          `UPDATE contas_fin SET ${cols.map((c, i) => `${c}=$${i + 1}`).join(",")} WHERE id=$${cols.length + 1}`,
          [...cols.map((c) => campos[c]), cid]
        );
      });
    }
    return { ok: true };
  }
  if (!("tipo" in campos)) campos.tipo = "Conta corrente";
  if (!("empresa" in campos)) campos.empresa = "ILUMINAR";
  const novoId = await transacao(async (ctx) => {
    const mx = await ctx.one("SELECT COALESCE(MAX(ordem),0) AS mx FROM contas_fin");
    campos.ordem = Math.trunc(num(mx.mx)) + 1;
    const cols = Object.keys(campos);
    const r = await ctx.one(
      `INSERT INTO contas_fin (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
      cols.map((c) => campos[c])
    );
    return r.id;
  });
  return { id: novoId };
}

async function excluirContaFin(id) {
  const c = await conta(id);
  await transacao(async (ctx) => {
    if (await ctx.one("SELECT 1 AS ok FROM extrato_mov WHERE conta_id=$1 LIMIT 1", [c.id])) {
      throw new ApiError("Esta conta tem movimentações do extrato e não pode ser excluída " +
        "(o histórico é preservado). Use a opção de inativar.");
    }
    await ctx.query("DELETE FROM contas_fin WHERE id=$1", [c.id]);
  });
  return { ok: true };
}

// ====================================================================== opções e centros de custo
// Equivalente prático do Centros.sincronizar para as opções: os nomes já
// usados em custos/lançamentos ganham registro manual.
async function sincronizarCentrosUsados() {
  await transacao(async (ctx) => {
    await ctx.query(
      "INSERT INTO centros_custo (nome, origem, criado_em) " +
      "SELECT DISTINCT centro_custos, 'Manual', $1 FROM (" +
      "SELECT centro_custos FROM custos UNION ALL SELECT centro_custos FROM lancamentos) u " +
      "WHERE centro_custos IS NOT NULL AND centro_custos<>'' ON CONFLICT DO NOTHING",
      [agoraTxt()]
    );
  });
}

async function opcoes() {
  // GET nao escreve: sincronizarCentrosUsados continua em listarCentros;
  // aqui os centros usados ja sao unidos na resposta abaixo.
  const [catRows, ccRows, contasRows, ...ccTabs] = await Promise.all([
    all("SELECT nome FROM categorias ORDER BY nome"),
    all("SELECT nome FROM centros_custo"),
    all("SELECT id, nome, tipo, banco, empresa, ativa FROM contas_fin ORDER BY ordem, id"),
    ...TABELAS_CC.map((tab) => all(
      `SELECT DISTINCT centro_custos FROM ${tab} WHERE centro_custos IS NOT NULL AND centro_custos<>''`)),
  ]);
  const categorias = catRows.map((r) => r.nome);
  const cc = new Set();
  for (const r of ccRows) cc.add(r.nome);
  for (const rows of ccTabs) for (const r of rows) cc.add(r.centro_custos);
  return {
    categorias,
    centros_custo: [...cc].sort(),
    formas: [...FORMAS],
    tipos_conta: [...TIPOS_CONTA],
    contas: contasRows,
  };
}

// Centros.nomeDe: "ID - Cliente", só ID ou só cliente.
function centroNomeDe(tab, r) {
  const idv = s(r[FONTES[tab][0]]).trim(), cli = s(r.cliente).trim();
  if (idv && cli) return `${idv} - ${cli}`;
  if (idv) return idv;
  return cli === "" ? null : cli;
}
// Centros automáticos (do cadastro do projeto): nome -> rótulo da origem,
// na ordem das fontes (a primeira origem é a que fica registrada).
async function centrosAutomaticos(db) {
  const out = new Map();
  for (const tab of Object.keys(FONTES)) {
    for (const r of await db.all(`SELECT ${FONTES[tab][0]} AS id_fonte, cliente FROM ${tab}`)) {
      const nome = centroNomeDe(tab, { [FONTES[tab][0]]: r.id_fonte, cliente: r.cliente });
      if (truthy(nome) && !out.has(nome)) out.set(nome, FONTES[tab][1]);
    }
  }
  return out;
}

// BancoConfig.listarCentros (com o Centros.sincronizar do Java).
async function listarCentros() {
  const auto = await centrosAutomaticos(poolDb);
  if (auto.size > 0) {
    await transacao(async (ctx) => {
      for (const [nome, origem] of auto) {
        await ctx.query(
          "INSERT INTO centros_custo (nome, origem, criado_em) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
          [nome, origem, agoraTxt()]
        );
      }
    });
  }
  const uso = new Map();
  for (const tab of TABELAS_CC) {
    for (const r of await all(
      `SELECT centro_custos AS n, COUNT(*) AS q FROM ${tab} ` +
      "WHERE centro_custos IS NOT NULL AND centro_custos<>'' GROUP BY centro_custos")) {
      uso.set(r.n, (uso.get(r.n) || 0) + Math.trunc(num(r.q)));
    }
  }
  const reg = new Map();
  for (const r of await all("SELECT nome, origem FROM centros_custo")) reg.set(r.nome, r.origem);
  const nomes = [...new Set([...reg.keys(), ...uso.keys()])].sort((a, b) => {
    const la = a.toLowerCase(), lb = b.toLowerCase();
    if (la !== lb) return la < lb ? -1 : 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  return nomes.map((n) => ({
    nome: n,
    origem: reg.has(n) ? ou(reg.get(n), "Manual") : "Só nos lançamentos",
    lancamentos: uso.get(n) || 0,
    do_projeto: auto.has(n),
  }));
}

async function existeCentro(ctx, nome) {
  if (await ctx.one("SELECT 1 AS ok FROM centros_custo WHERE nome=$1", [nome])) return true;
  for (const t of TABELAS_CC) {
    if (await ctx.one(`SELECT 1 AS ok FROM ${t} WHERE centro_custos=$1 LIMIT 1`, [nome])) return true;
  }
  return false;
}
async function moverCentro(ctx, de, para) {
  let n = 0;
  for (const t of TABELAS_CC) {
    const r = await ctx.query(`UPDATE ${t} SET centro_custos=$1 WHERE centro_custos=$2`, [para, de]);
    n += r.rowCount || 0;
  }
  return n;
}

// Centros.criar: já existindo (sem diferenciar maiúsculas), devolve o nome
// registrado sem duplicar.
async function criarCentro(nome0) {
  const nome = limpo(nome0);
  if (nome === "") throw new ApiError("Informe o nome do centro de custo.");
  const existente = await one("SELECT nome FROM centros_custo WHERE lower(nome)=lower($1) LIMIT 1", [nome]);
  if (existente) return existente.nome;
  await transacao(async (ctx) => {
    await ctx.query(
      "INSERT INTO centros_custo (nome, origem, criado_em) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
      [nome, "Manual", agoraTxt()]
    );
  });
  return nome;
}

// BancoConfig.renomearCentro.
async function renomearCentro(nome0, novo0, quem, ip) {
  const nome = limpo(nome0), novo = limpo(novo0);
  if (novo === "") throw new ApiError("Informe o nome novo.");
  if (novo === nome) return { nome: novo, lancamentos: 0 };
  return transacao(async (ctx) => {
    if (!(await existeCentro(ctx, nome))) throw new ApiError("Centro de custo não encontrado.");
    if ((await centrosAutomaticos(ctx)).has(nome)) {
      throw new ApiError("Este centro vem do cadastro do projeto: o nome muda junto com o ID ou o cliente do projeto.");
    }
    if (novo.toLowerCase() !== nome.toLowerCase() &&
        (await ctx.one("SELECT 1 AS ok FROM centros_custo WHERE lower(nome)=lower($1)", [novo]) ||
         await existeCentro(ctx, novo))) {
      throw new ApiError("Já existe um centro com esse nome. Para juntar os dois, use Excluir e mova os lançamentos para ele.");
    }
    const r = await ctx.one("SELECT origem, criado_em FROM centros_custo WHERE nome=$1", [nome]);
    await ctx.query("DELETE FROM centros_custo WHERE nome=$1", [nome]);
    await ctx.query(
      "INSERT INTO centros_custo (nome, origem, criado_em) VALUES ($1,$2,$3)",
      [novo, r && truthy(r.origem) ? r.origem : "Manual", r && truthy(r.criado_em) ? r.criado_em : agoraTxt()]
    );
    const n = await moverCentro(ctx, nome, novo);
    await registrarTrilha(ctx, quem, ip, "renomear centro de custo", "centros_custo", nome,
      { nome }, { nome: novo, lancamentos: n });
    return { nome: novo, lancamentos: n };
  });
}

// BancoConfig.excluirCentro.
async function excluirCentro(nome0, destino0, quem, ip) {
  const nome = limpo(nome0);
  const destino = limpo(destino0) === "" ? null : limpo(destino0);
  return transacao(async (ctx) => {
    if (!(await existeCentro(ctx, nome))) throw new ApiError("Centro de custo não encontrado.");
    if ((await centrosAutomaticos(ctx)).has(nome)) {
      throw new ApiError("Este centro vem do cadastro de um projeto que ainda existe: ele voltaria sozinho. " +
        "Ele sai quando o projeto sair.");
    }
    let uso = 0;
    for (const t of TABELAS_CC) {
      const r = await ctx.one(`SELECT COUNT(*) AS q FROM ${t} WHERE centro_custos=$1`, [nome]);
      uso += Math.trunc(num(r.q));
    }
    if (uso > 0 && destino === null) {
      throw new ApiError(`Há ${uso} lançamento(s) neste centro. Escolha para qual centro movê-los.`);
    }
    if (destino !== null && (destino === nome || !(await existeCentro(ctx, destino)))) {
      throw new ApiError("Escolha outro centro de custo que já exista para receber os lançamentos.");
    }
    const n = uso > 0 ? await moverCentro(ctx, nome, destino) : 0;
    await ctx.query("DELETE FROM centros_custo WHERE nome=$1", [nome]);
    await registrarTrilha(ctx, quem, ip, "excluir centro de custo", "centros_custo", nome,
      { nome, lancamentos: uso }, { movidos_para: destino, lancamentos: n });
    return { movidos: n };
  });
}

// Rota banco/centros-custo (Banco.rota): partes = ["banco","centros-custo",...].
async function centrosCusto(method, partes, body, quem, ip) {
  const m = String(method || "").toUpperCase();
  const ps = asList(partes);
  const d = asMap(body);
  if (m === "POST" && ps.length === 3 && ps[2] === "excluir") {
    return excluirCentro(d.nome, d.destino, quem, ip);
  }
  if (m === "POST") {
    const nome = await criarCentro(d.nome);
    return { nome, centros_custo: (await opcoes()).centros_custo };
  }
  if (m === "PUT" && ps.length === 2) return renomearCentro(d.nome, d.novo, quem, ip);
  return { centros: await listarCentros() };
}

// ====================================================================== movimentos à mão
// Banco.depositoRetirada: entra no saldo e no extrato, sem conciliação.
async function depositoRetirada(contaId, tipo, body) {
  const c = await conta(contaId);
  const d = asMap(body);
  const v = Math.abs(num(d.valor));
  if (v < 0.005) throw new ApiError("Informe o valor.");
  const data = parseDate(d.data) || hojeIso();
  const dep = tipo === "deposito";
  const desc0 = s(d.descricao).trim();
  const desc = desc0 === "" ? (dep ? "Depósito" : "Retirada") : desc0;
  const valor = dep ? v : -v;
  const id = await transacao(async (ctx) => {
    const r = await ctx.one(
      "INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) " +
      "VALUES ($1,$2,$3,$4,0,1,$5) RETURNING id",
      [c.id, data, desc, valor, agoraIso()]
    );
    await ctx.query(
      "INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES ($1,$2,$3,0,$4,1,$5)",
      [r.id, "ajuste", dep ? "deposito" : "retirada", valor, agoraIso()]
    );
    return r.id;
  });
  const achada = (await listarContas()).find((x) => x.id === c.id);
  return { id, saldo: achada ? achada.saldo : null };
}

// Banco.ajustarSaldo: a diferença vai para o saldo inicial (sem movimentação).
async function ajustarSaldo(contaId, saldoNovo, quem, ip) {
  const cid = inteiroOuNull(contaId);
  const c = (await listarContas()).find((x) => x.id === cid);
  if (!c) throw new ApiError("Conta financeira não encontrada.");
  const novo = num(saldoNovo);
  await transacao(async (ctx) => {
    await ctx.query("UPDATE contas_fin SET saldo_inicial=$1 WHERE id=$2",
      [round2(num(c.saldo_inicial) + novo - num(c.saldo)), c.id]);
    await registrarTrilha(ctx, quem, ip, "ajustar saldo", "contas_fin", c.id,
      { saldo: c.saldo }, { saldo: round2(novo) });
  });
  return { saldo: round2(novo) };
}

// Banco.movManual.
async function movManual(contaId, body) {
  const c = await conta(contaId);
  const d = asMap(body);
  const data = parseDate(d.data);
  const val = num(d.valor);
  if (data === null || Math.abs(val) < 0.005) {
    throw new ApiError("Informe data e valor (negativo para saída).");
  }
  const id = await transacao(async (ctx) => {
    const r = await ctx.one(
      "INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) " +
      "VALUES ($1,$2,$3,$4,0,1,$5) RETURNING id",
      [c.id, data, s(d.descricao).trim(), val, agoraIso()]
    );
    return r.id;
  });
  return { id };
}

// Banco.excluirMov: ajuste manual apaga junto o vínculo; o resto só manual
// e sem conciliação.
async function excluirMov(id, quem, ip) {
  const mid = inteiroOuNull(id);
  await transacao(async (ctx) => {
    const m = mid === null ? null : await ctx.one("SELECT * FROM extrato_mov WHERE id=$1", [mid]);
    if (!m) throw new ApiError("Movimentação não encontrada.");
    const ajuste = await ctx.one(
      "SELECT 1 AS ok FROM conc_link WHERE mov_id=$1 AND origem='ajuste' LIMIT 1", [mid]);
    if (ajuste && truthy(m.manual)) {
      await ctx.query("DELETE FROM conc_link WHERE mov_id=$1", [mid]);
      await ctx.query("DELETE FROM extrato_mov WHERE id=$1", [mid]);
      await registrarTrilha(ctx, quem, ip, "excluir", "extrato_mov", mid, m, null);
      return;
    }
    if (!truthy(m.manual)) {
      throw new ApiError("Só movimentações lançadas à mão podem ser excluídas. Linhas do extrato podem ser arquivadas.");
    }
    if (await ctx.one("SELECT 1 AS ok FROM conc_link WHERE mov_id=$1 LIMIT 1", [mid])) {
      throw new ApiError("Movimentação conciliada: desvincule antes.");
    }
    await ctx.query("DELETE FROM extrato_mov WHERE id=$1", [mid]);
    await registrarTrilha(ctx, quem, ip, "excluir", "extrato_mov", mid, m, null);
  });
  return { ok: true };
}

// Banco.arquivar.
async function arquivar(movId, flag) {
  const mid = inteiroOuNull(movId);
  const arquivarFlag = flag === "false" || flag === "0" ? false : truthy(flag);
  await transacao(async (ctx) => {
    const m = mid === null ? null : await ctx.one("SELECT id FROM extrato_mov WHERE id=$1", [mid]);
    if (!m) throw new ApiError("Movimentação não encontrada.");
    if (arquivarFlag && await ctx.one("SELECT 1 AS ok FROM conc_link WHERE mov_id=$1 LIMIT 1", [mid])) {
      throw new ApiError("Linha conciliada: desvincule antes de arquivar.");
    }
    await ctx.query("UPDATE extrato_mov SET arquivado=$1 WHERE id=$2", [arquivarFlag ? 1 : 0, mid]);
  });
  return { ok: true };
}

// ====================================================================== leitura do arquivo
// Conciliacao.parseValor: R$, espaços, (negativo), sinal no fim, vírgula
// decimal; vazio = 0, ilegível = null.
const FLOAT_PY = /^[+-]?((\d(_?\d)*)?\.?\d(_?\d)*([eE][+-]?\d(_?\d)*)?|\d(_?\d)*\.|inf|infinity|nan)$/i;
function floatEstrito(t) {
  if (t === null || t === undefined) return null;
  const x = String(t).trim();
  if (!x || !FLOAT_PY.test(x)) return null;
  const v = Number(x.replace(/_/g, ""));
  return Number.isFinite(v) ? v : null;
}
function parseValor(x) {
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "number") return Number.isFinite(x) ? round2(x) : null;
  if (x === null || x === undefined || str(x).trim() === "") return 0;
  let t = str(x).trim().replace(/R\$/g, "").replace(/\s/g, "");
  let neg = false;
  if (t.startsWith("(") && t.endsWith(")") && t.length >= 2) {
    neg = true;
    t = t.slice(1, -1);
  }
  if (t.endsWith("-")) {
    neg = true;
    t = t.slice(0, -1);
  }
  if (t.includes(",")) t = t.replace(/\./g, "").replace(/,/g, ".");
  const v = floatEstrito(t);
  if (v === null) return null;
  return round2(neg ? -Math.abs(v) : v);
}

function cleanCell(v) {
  if (typeof v === "string") {
    const t = v.trim();
    return t === "" ? null : t;
  }
  return v === undefined ? null : v;
}
// Conciliacao.decode: UTF-8 (com BOM) ou windows-1252.
function decodeTexto(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
function splitlines(text) {
  const l = String(text).split(/\r\n|[\n\r\v\f\u001c-\u001e\u0085\u2028\u2029]/);
  if (l.length > 0 && l[l.length - 1] === "") l.pop();
  return l;
}
// csv.reader do Python (aspas duplas, "" dentro de aspas, linha vazia = registro vazio).
function csvParse(texto, delim) {
  const out = [];
  let rec = [], f = "", emAspas = false, inicioCampo = true, temAlgo = false;
  let i = 0;
  const n = texto.length;
  while (i < n) {
    const c = texto[i];
    if (emAspas) {
      if (c === '"') {
        if (i + 1 < n && texto[i + 1] === '"') { f += '"'; i += 2; continue; }
        emAspas = false;
      } else f += c;
      i++;
      continue;
    }
    if (c === '"' && inicioCampo) {
      emAspas = true; inicioCampo = false; temAlgo = true;
    } else if (c === delim) {
      rec.push(f); f = ""; inicioCampo = true; temAlgo = true;
    } else if (c === "\n") {
      if (temAlgo || f.length > 0) rec.push(f);
      out.push(rec); rec = []; f = ""; inicioCampo = true; temAlgo = false;
    } else {
      f += c; inicioCampo = false; temAlgo = true;
    }
    i++;
  }
  if (temAlgo || f.length > 0 || emAspas) {
    rec.push(f);
    out.push(rec);
  }
  return out;
}
// Conciliacao.gridFromText: texto colado ou CSV (; tab , pelo mais frequente).
function gridFromText(text) {
  const lines = splitlines(text);
  const sample = lines.slice(0, 30).join("\n");
  let delim = ";", melhor = -1;
  for (const d of [";", "\t", ","]) {
    const c = sample.split(d).length - 1;
    if (c > melhor) { melhor = c; delim = d; }
  }
  if (melhor === 0) delim = ";";
  return csvParse(lines.join("\n"), delim)
    .map((rec) => rec.slice(0, MAX_COLS).map(cleanCell));
}

function tagOfx(blk, nome) {
  const m = blk.match(new RegExp(`<${nome}>\\s*([^<\\r\\n]+)`, "i"));
  return m ? m[1].trim() : null;
}
// Conciliacao.gridFromOfx: [data, memo|nome, valor] por STMTTRN.
function gridFromOfx(text) {
  const rows = [];
  const re = /<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const blk = m[1];
    const d = s(tagOfx(blk, "DTPOSTED"));
    const date = d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : null;
    const amt = tagOfx(blk, "TRNAMT");
    const val = floatEstrito((amt === null || amt === "" ? "0" : amt).replace(",", "."));
    const memo = tagOfx(blk, "MEMO");
    rows.push([date, memo !== null && memo !== "" ? memo : tagOfx(blk, "NAME"), val]);
  }
  return rows;
}

// ------------------------------------------------------------------ XLSX sem dependências
const LIMITE_XLSX = 60 * 1024 * 1024;
const xlsxInvalido = () => new ApiError("Arquivo .xlsx inválido.");

// Zip pela central directory; só as partes que a leitura usa, com o limite de
// 60 MiB descompactado do XlsxLeitor.
function extrairZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw xlsxInvalido();
  let eocd = -1;
  const inicio = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= inicio; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw xlsxInvalido();
  const totalEntradas = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  if (totalEntradas === 0xffff || pos === 0xffffffff) throw xlsxInvalido(); // zip64 fora do simplificado
  const necessarias = new Set(["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/styles.xml"]);
  const arq = new Map();
  let total = 0;
  for (let k = 0; k < totalEntradas; k++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) throw xlsxInvalido();
    const flags = buf.readUInt16LE(pos + 8);
    const metodo = buf.readUInt16LE(pos + 10);
    const tamComp = buf.readUInt32LE(pos + 20);
    const tamDescomp = buf.readUInt32LE(pos + 24);
    const tamNome = buf.readUInt16LE(pos + 28);
    const tamExtra = buf.readUInt16LE(pos + 30);
    const tamComent = buf.readUInt16LE(pos + 32);
    const offsetLocal = buf.readUInt32LE(pos + 42);
    const nome = buf.toString("utf8", pos + 46, pos + 46 + tamNome)
      .replace(/\\/g, "/").replace(/^\.\//, "");
    pos += 46 + tamNome + tamExtra + tamComent;
    if (!necessarias.has(nome) && !nome.startsWith("xl/worksheets/")) continue;
    if ((flags & 1) !== 0 || tamComp === 0xffffffff || tamDescomp === 0xffffffff) throw xlsxInvalido();
    if (total + tamDescomp > LIMITE_XLSX) throw new ApiError("Planilha grande demais.");
    if (offsetLocal + 30 > buf.length || buf.readUInt32LE(offsetLocal) !== 0x04034b50) throw xlsxInvalido();
    const dadosIni = offsetLocal + 30 + buf.readUInt16LE(offsetLocal + 26) + buf.readUInt16LE(offsetLocal + 28);
    if (dadosIni + tamComp > buf.length) throw xlsxInvalido();
    const comp = buf.subarray(dadosIni, dadosIni + tamComp);
    let dados;
    if (metodo === 0) dados = Buffer.from(comp);
    else if (metodo === 8) {
      try {
        dados = zlib.inflateRawSync(comp, { maxOutputLength: LIMITE_XLSX - total + 1 });
      } catch (e) {
        if (e && e.code === "ERR_BUFFER_TOO_LARGE") throw new ApiError("Planilha grande demais.");
        throw xlsxInvalido();
      }
    } else throw xlsxInvalido();
    if (dados.length !== tamDescomp) throw xlsxInvalido();
    total += dados.length;
    if (total > LIMITE_XLSX) throw new ApiError("Planilha grande demais.");
    arq.set(nome, dados);
  }
  return arq;
}

// XML mínimo: elementos pelo nome local, atributos com aspas e entidades.
function decodeEntidades(t) {
  return t.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|quot|apos|amp);/g, (inteiro, corpo) => {
    if (corpo[0] === "#") {
      const cod = corpo[1] === "x" ? parseInt(corpo.slice(2), 16) : parseInt(corpo.slice(1), 10);
      return Number.isFinite(cod) && cod >= 0 && cod <= 0x10ffff ? String.fromCodePoint(cod) : inteiro;
    }
    return { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[corpo];
  });
}
function textoXml(t) {
  return String(t).split(/(<!\[CDATA\[[\s\S]*?\]\]>)/g).map((parte) => {
    if (parte.startsWith("<![CDATA[")) return parte.slice(9, -3);
    return decodeEntidades(parte.replace(/<[^>]*>/g, ""));
  }).join("");
}
function parseAttrs(interno) {
  const attrs = {};
  const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(interno)) !== null) attrs[m[1]] = decodeEntidades(m[2] !== undefined ? m[2] : m[3]);
  return attrs;
}
// Elementos <local>...</local> ou <local/> (sem aninhamento do mesmo nome,
// como nas partes do XLSX que lemos). Conteúdo cru entre as tags.
function elementosXml(xml, local) {
  const out = [];
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    if (xml.startsWith("<!--", lt)) {
      const fim = xml.indexOf("-->", lt + 4);
      i = fim < 0 ? xml.length : fim + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const fim = xml.indexOf("]]>", lt + 9);
      i = fim < 0 ? xml.length : fim + 3;
      continue;
    }
    const nomeMatch = xml.slice(lt + 1).match(/^([^\s/>?!]+)/);
    if (!nomeMatch) { i = lt + 1; continue; }
    const nome = nomeMatch[1];
    let j = lt + 1 + nome.length, aspas = null;
    while (j < xml.length) {
      const c = xml[j];
      if (aspas) { if (c === aspas) aspas = null; }
      else if (c === '"' || c === "'") aspas = c;
      else if (c === ">") break;
      j++;
    }
    if (j >= xml.length) break;
    const interno = xml.slice(lt + 1 + nome.length, j);
    const autoFechado = /\/\s*$/.test(interno);
    const nomeLocal = nome.includes(":") ? nome.slice(nome.lastIndexOf(":") + 1) : nome;
    if (nomeLocal !== local) { i = j + 1; continue; }
    if (autoFechado) {
      out.push({ attrs: parseAttrs(interno), conteudo: "" });
      i = j + 1;
      continue;
    }
    const fecha = `</${nome}>`;
    const fim = xml.indexOf(fecha, j + 1);
    if (fim < 0) break;
    out.push({ attrs: parseAttrs(interno), conteudo: xml.slice(j + 1, fim) });
    i = fim + fecha.length;
  }
  return out;
}
function textoRico(fragmento) {
  const semFonetica = String(fragmento)
    .replace(/<([\w.-]+:)?rPh(?:\s[^>]*)?>[\s\S]*?<\/\1rPh>/g, "");
  return elementosXml(semFonetica, "t").map((e) => textoXml(e.conteudo)).join("");
}
function ehDataFmt(id, codigo) {
  if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return true;
  if (!codigo) return false;
  const c = codigo.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
  return /[dmyhs]/i.test(c);
}
function colunaDeRef(ref) {
  let c = 0;
  for (const ch of ref) {
    if (!/[A-Za-z]/.test(ch)) break;
    c = c * 26 + (ch.toUpperCase().charCodeAt(0) - 64);
  }
  return c;
}
// Serial do Excel -> data ISO (mesma base do XlsxLeitor, sem a hora).
function dataSerial(serial) {
  const base = serial < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  const d = new Date(base + Math.floor(serial) * 86400000);
  const p = (n, w) => String(n).padStart(w, "0");
  return `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1, 2)}-${p(d.getUTCDate(), 2)}`;
}

// XlsxLeitor.primeiraPlanilha simplificado: 1ª folha, sharedStrings,
// inlineStr/s/str/b/número e data pelo estilo (numFmt).
function primeiraPlanilha(bytes) {
  try {
    const arq = extrairZip(bytes);
    if (!arq.has("xl/workbook.xml")) throw xlsxInvalido();
    const wb = arq.get("xl/workbook.xml").toString("utf8");
    const sheets = elementosXml(wb, "sheet");
    let alvo = "xl/worksheets/sheet1.xml";
    if (sheets.length > 0) {
      const attrs = sheets[0].attrs;
      const rid = attrs["r:id"] ?? Object.entries(attrs).find(([k]) => k === "id" || k.endsWith(":id"))?.[1];
      const rels = arq.get("xl/_rels/workbook.xml.rels");
      if (rels && rid) {
        for (const r of elementosXml(rels.toString("utf8"), "Relationship")) {
          if (r.attrs.Id === rid && r.attrs.Target) {
            const t = r.attrs.Target;
            alvo = t.startsWith("/") ? t.slice(1) : t.startsWith("xl/") ? t : `xl/${t}`;
            break;
          }
        }
      }
    }
    const candidatas = [alvo, "xl/worksheets/sheet1.xml",
      ...[...arq.keys()].filter((n) => n.startsWith("xl/worksheets/") && n.endsWith(".xml")).sort()];
    const folhaNome = candidatas.find((n) => arq.has(n));
    if (!folhaNome) throw xlsxInvalido();
    const folhaXml = arq.get(folhaNome).toString("utf8");
    if (!/<([\w.-]+:)?(worksheet|sheetData)[\s>]/.test(folhaXml)) throw xlsxInvalido();

    let compartilhadas = [];
    if (arq.has("xl/sharedStrings.xml")) {
      const ssXml = arq.get("xl/sharedStrings.xml").toString("utf8");
      compartilhadas = elementosXml(ssXml, "si").map((e) => textoRico(e.conteudo));
      if (compartilhadas.length === 0 && !/<([\w.-]+:)?sst[\s>]/.test(ssXml)) throw xlsxInvalido();
    }
    const estilosData = [];
    if (arq.has("xl/styles.xml")) {
      const stXml = arq.get("xl/styles.xml").toString("utf8");
      const fmts = new Map();
      for (const nf of elementosXml(stXml, "numFmt")) {
        fmts.set(parseInt(nf.attrs.numFmtId, 10), nf.attrs.formatCode);
      }
      const xfsPai = elementosXml(stXml, "cellXfs");
      if (xfsPai.length > 0) {
        for (const xf of elementosXml(xfsPai[0].conteudo, "xf")) {
          const id = xf.attrs.numFmtId ? parseInt(xf.attrs.numFmtId, 10) : 0;
          estilosData.push(ehDataFmt(id, fmts.get(id)));
        }
      } else if (!/<([\w.-]+:)?styleSheet[\s>]/.test(stXml)) throw xlsxInvalido();
    }

    const linhas = new Map();
    let maxCol = 0, linhaAuto = 0;
    for (const row of elementosXml(folhaXml, "row")) {
      const li = row.attrs.r ? parseInt(row.attrs.r, 10) : linhaAuto + 1;
      if (!Number.isFinite(li) || li < 1) throw xlsxInvalido();
      linhaAuto = li;
      if (!linhas.has(li)) linhas.set(li, new Map());
      const cels = linhas.get(li);
      let colAuto = 0;
      for (const c of elementosXml(row.conteudo, "c")) {
        const col = c.attrs.r ? colunaDeRef(c.attrs.r) : colAuto + 1;
        colAuto = col;
        const t = c.attrs.t || "";
        const vs = elementosXml(c.conteudo, "v");
        const v = vs.length > 0 ? textoXml(vs[0].conteudo) : null;
        let val = null;
        if (t === "inlineStr") {
          const is = elementosXml(c.conteudo, "is");
          val = is.length > 0 ? textoRico(is[0].conteudo) : null;
        } else if (v !== null) {
          if (t === "s") {
            const idx = parseInt(v.trim(), 10);
            if (!Number.isInteger(idx) || idx < 0 || idx >= compartilhadas.length) throw xlsxInvalido();
            val = compartilhadas[idx];
          } else if (t === "str" || t === "e") val = v;
          else if (t === "b") val = v.trim() !== "0";
          else if (t === "d") val = v.trim().slice(0, 10);
          else {
            const numero = Number(v.trim());
            if (v.trim() === "" || !Number.isFinite(numero)) throw xlsxInvalido();
            const estilo = c.attrs.s ? parseInt(c.attrs.s, 10) : 0;
            val = estilosData[estilo] ? dataSerial(numero) : numero;
          }
        }
        if (val !== null && col >= 1 && col <= MAX_COLS) {
          cels.set(col, val);
          if (col > maxCol) maxCol = col;
        }
      }
    }
    if (linhas.size === 0) return [];
    const ultima = Math.max(...linhas.keys());
    const out = [];
    for (let i = 1; i <= ultima; i++) {
      const cels = linhas.get(i);
      const l = [];
      for (let col = 1; col <= maxCol; col++) l.push(cels && cels.has(col) ? cels.get(col) : null);
      out.push(l);
    }
    return out;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw xlsxInvalido();
  }
}
function gridFromXlsx(bytes) {
  return primeiraPlanilha(bytes).map((row) => row.slice(0, MAX_COLS).map(cleanCell));
}

// Conciliacao.parseExtratoArquivo: (grade, config sugerida ou null).
function parseExtratoArquivo(nome, bytes) {
  const low = s(nome).toLowerCase();
  if (low.endsWith(".xlsx") || low.endsWith(".xlsm")) return { grid: gridFromXlsx(bytes), sugerida: null };
  if (low.endsWith(".xls")) {
    throw new ApiError("Arquivo .xls (Excel antigo) não é suportado. Abra no Excel e salve como .xlsx ou .csv.");
  }
  const text = decodeTexto(bytes);
  if (low.endsWith(".ofx") || low.endsWith(".qfx") ||
      text.toUpperCase().slice(0, 2000).includes("<OFX>")) {
    return {
      grid: gridFromOfx(text),
      sugerida: { primeira_linha: 1, col_data: 1, col_desc: 2, col_desc2: null, col_valor: 3, col_debito: null },
    };
  }
  return { grid: gridFromText(text), sugerida: null };
}

// ====================================================================== importação
const HEAD_DESC = ["historico", "descricao", "lancamento", "memo", "nome", "detalhe"];

// BancoImportacao.detectarConfig: linha de títulos nas 60 primeiras linhas.
function detectarConfig(grid) {
  for (let i = 0; i < Math.min(60, grid.length); i++) {
    const cells = grid[i].map((c) => norm(c));
    let colData = null, colValor = null, colCred = null, colDeb = null;
    for (let j = 0; j < cells.length; j++) {
      if (colData === null && cells[j].startsWith("data")) colData = j;
    }
    if (colData === null) continue;
    for (let j = 0; j < cells.length; j++) {
      const c = cells[j];
      if (colValor === null && c.startsWith("valor") && !c.includes("saldo")) colValor = j;
      if (colCred === null && (c.startsWith("credito") || c.startsWith("entrada"))) colCred = j;
      if (colDeb === null && (c.startsWith("debito") || c.startsWith("saida"))) colDeb = j;
    }
    let colDebUse = null;
    if (colValor === null && colCred !== null) {
      colValor = colCred;
      colDebUse = colDeb;
    }
    if (colValor === null) continue;
    const descs = [];
    for (let j = 0; j < cells.length; j++) {
      if (j === colData || j === colValor) continue;
      if (HEAD_DESC.some((h) => cells[j].startsWith(h))) descs.push(j);
    }
    if (descs.length === 0) {
      for (let j = 0; j < cells.length; j++) {
        const c = cells[j];
        if (c !== "" && j !== colData && j !== colValor && (colDebUse === null || j !== colDebUse) &&
            !c.includes("saldo") && !c.includes("docto") && !c.includes("situacao")) {
          descs.push(j);
          break;
        }
      }
    }
    return {
      primeira_linha: i + 2,
      col_data: colData + 1,
      col_desc: descs.length > 0 ? descs[0] + 1 : null,
      col_desc2: descs.length > 1 ? descs[1] + 1 : null,
      col_valor: colValor + 1,
      col_debito: colDebUse !== null ? colDebUse + 1 : null,
    };
  }
  return null;
}

// Conciliacao.cell: coluna começando em 1; fora da linha = null.
function cell(row, col) {
  if (!truthy(col)) return null;
  let c;
  try { c = toInt(col); } catch { return null; }
  if (c < 1 || c > row.length) return null;
  return row[c - 1];
}
function juntarDesc(d1, d2) {
  const ps = [];
  for (const x of [d1, d2]) if (!vazio(x)) ps.push(str(x).trim());
  return ps.join(" | ").trim();
}

// BancoImportacao.normalizar: [{data, descricao, valor}] + ignoradas.
function normalizar(grid, cfg) {
  const out = [];
  let ignoradas = 0;
  let ini = 1;
  if (truthy(cfg.primeira_linha)) {
    try { ini = toInt(cfg.primeira_linha); } catch { ini = 1; }
  }
  for (let i = 1; i <= grid.length; i++) {
    const row = grid[i - 1];
    if (i < ini || row.every((c) => vazio(c))) continue;
    const dd = parseDate(cell(row, cfg.col_data));
    let val = parseValor(cell(row, cfg.col_valor));
    const debRaw = cell(row, cfg.col_debito);
    if (val !== null && truthy(cfg.col_debito) && !vazio(debRaw)) {
      const deb = parseValor(debRaw);
      val = deb === null ? null : round2(val - Math.abs(deb));
    }
    if (dd === null || val === null || Math.abs(val) < 0.005) {
      ignoradas++;
      continue;
    }
    out.push({
      data: dd,
      descricao: juntarDesc(cell(row, cfg.col_desc), cell(row, cfg.col_desc2)),
      valor: val,
    });
  }
  return { linhas: out, ignoradas };
}

const chaveDV = (data, valor) => {
  const v = round2(num(valor));
  return `${str(data)}|${v === 0 ? 0 : v}`;
};
// Espelho manual com o mesmo valor e data até `dias` de distância (o mais próximo).
function espelhoPara(espelhos, l, dias) {
  const d = parseDate(l.data);
  let melhor = null, melhorGap = 0;
  for (const e of espelhos) {
    const de = parseDate(e.data);
    if (Math.abs(round2(num(e.valor)) - round2(num(l.valor))) >= 0.005 || d === null || de === null) continue;
    const gap = Math.abs(diffDias(d, de));
    if (gap <= dias && (melhor === null || gap < melhorGap)) {
      melhor = e;
      melhorGap = gap;
    }
  }
  return melhor;
}

// BancoImportacao.gravarLinhas: mesma data e mesmo valor = já existe
// (contando as repetidas); espelho manual é adotado pela linha do banco.
async function gravarLinhas(contaId, nomeArquivo, linhas0, cfg, registrarSemNovas) {
  const cid = inteiroOuNull(contaId);
  if (cid === null) throw new ApiError("Conta financeira não encontrada.");
  const linhas = asList(linhas0);
  return transacao(async (ctx) => {
    const espelhos = await ctx.all(
      "SELECT id, data, valor FROM extrato_mov WHERE conta_id=$1 AND manual=1 AND descricao LIKE $2",
      [cid, `%${ESPELHO}`]
    );
    const idsEsp = new Set(espelhos.map((e) => e.id));
    const existentes = new Map();
    for (const r of await ctx.all("SELECT id, data, valor FROM extrato_mov WHERE conta_id=$1", [cid])) {
      if (idsEsp.has(r.id)) continue;
      const k = chaveDV(r.data, r.valor);
      existentes.set(k, (existentes.get(k) || 0) + 1);
    }
    const novas = [], adotadas = [];
    let repetidas = 0;
    for (const l0 of linhas) {
      const l = asMap(l0);
      const k = chaveDV(l.data, l.valor);
      if ((existentes.get(k) || 0) > 0) {
        existentes.set(k, existentes.get(k) - 1);
        repetidas++;
        continue;
      }
      const esp = espelhoPara(espelhos, l, 5);
      if (esp) {
        espelhos.splice(espelhos.indexOf(esp), 1);
        adotadas.push([esp.id, l]);
      } else novas.push(l);
    }
    let iid = null;
    if (novas.length > 0 || adotadas.length > 0 || registrarSemNovas) {
      const imp = await ctx.one(
        "INSERT INTO extrato_import (conta_id, arquivo, criado_em, lidas, novas, repetidas) " +
        "VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
        [cid, nomeArquivo === undefined ? null : nomeArquivo, agoraIso(),
         linhas.length, novas.length + adotadas.length, repetidas]
      );
      iid = imp.id;
      for (const l of novas) {
        await ctx.query(
          "INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, importacao_id, manual, criado_em) " +
          "VALUES ($1,$2,$3,$4,0,$5,0,$6)",
          [cid, l.data ?? null, l.descricao === undefined ? null : l.descricao, num(l.valor), iid, agoraIso()]
        );
      }
      for (const [espId, l] of adotadas) {
        await ctx.query(
          "UPDATE extrato_mov SET data=$1, descricao=$2, valor=$3, manual=0, importacao_id=$4 WHERE id=$5",
          [l.data ?? null, l.descricao === undefined ? null : l.descricao, num(l.valor), iid, espId]
        );
      }
    }
    if (cfg !== null && cfg !== undefined) {
      await ctx.query("UPDATE contas_fin SET config=$1 WHERE id=$2", [JSON.stringify(cfg), cid]);
    }
    return { importacao_id: iid, novas: novas.length, repetidas, adotadas: adotadas.length };
  });
}

// Banco.rota importar + BancoImportacao.importar.
async function importarArquivo(contaId, body) {
  const d = asMap(body);
  const nomeArquivo = truthy(d.nome) ? str(d.nome) : "colado";
  let grid, sugerida = null;
  if (d.texto !== null && d.texto !== undefined) {
    grid = gridFromText(str(d.texto));
  } else {
    const b64 = s(d.base64).replace(/^data:[^;,]*;base64,/i, "").replace(/\s/g, "");
    if (b64 !== "" && (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 === 1)) {
      throw new ApiError("Arquivo inválido.");
    }
    ({ grid, sugerida } = parseExtratoArquivo(s(d.nome), Buffer.from(b64, "base64")));
  }
  if (!grid || grid.length === 0) throw new ApiError("Nenhuma linha encontrada no arquivo.");

  const c = await conta(contaId);
  let cfgO = truthy(d.config) ? d.config : truthy(sugerida) ? sugerida : null;
  if (!truthy(cfgO)) cfgO = detectarConfig(grid);
  if (!truthy(cfgO)) cfgO = c.config;
  const cfg = asMap(cfgO);
  const previa = grid.slice(0, 25);
  if (!truthy(cfg.col_data) || !truthy(cfg.col_valor)) {
    return { precisa_config: true, previa };
  }
  const nz = normalizar(grid, cfg);
  if (nz.linhas.length === 0) {
    return {
      precisa_config: true, previa,
      aviso: "Nenhuma linha com data e valor foi lida com estas colunas. Confira a configuração.",
    };
  }
  const r = await gravarLinhas(c.id, nomeArquivo, nz.linhas, cfg, true);
  let min = null, max = null;
  for (const l of nz.linhas) {
    if (min === null || l.data < min) min = l.data;
    if (max === null || l.data > max) max = l.data;
  }
  return {
    importacao_id: r.importacao_id,
    lidas: nz.linhas.length,
    novas: r.novas,
    repetidas: r.repetidas,
    ignoradas: nz.ignoradas,
    periodo: [min, max],
    config: cfg,
  };
}

// BancoImportacao.importacoes.
async function importacoes(contaId) {
  const cid = inteiroOuNull(contaId);
  if (cid === null) return [];
  return all("SELECT * FROM extrato_import WHERE conta_id=$1 ORDER BY id DESC LIMIT 30", [cid]);
}

// BancoImportacao.desfazerImportacao.
async function desfazerImportacao(id, quem, ip) {
  const iid = inteiroOuNull(id);
  if (iid === null) return { ok: true };
  await transacao(async (ctx) => {
    if (await ctx.one(
      "SELECT 1 AS ok FROM extrato_mov m JOIN conc_link l ON l.mov_id=m.id WHERE m.importacao_id=$1 LIMIT 1",
      [iid])) {
      throw new ApiError("Há linhas deste envio já conciliadas. Desvincule-as antes de desfazer o envio.");
    }
    const imp = await ctx.one("SELECT * FROM extrato_import WHERE id=$1", [iid]);
    const del = await ctx.query("DELETE FROM extrato_mov WHERE importacao_id=$1", [iid]);
    await ctx.query("DELETE FROM extrato_import WHERE id=$1", [iid]);
    const antes = { ...(imp || {}), linhas: del.rowCount || 0 };
    await registrarTrilha(ctx, quem, ip, "desfazer envio de extrato", "extrato_import", iid, antes, null);
  });
  return { ok: true };
}

module.exports = {
  opcoes, listarContas, conta, salvarConta, excluirContaFin, centrosCusto,
  depositoRetirada, ajustarSaldo, movManual, excluirMov, arquivar,
  importarArquivo, importacoes, desfazerImportacao, gravarLinhas,
  parseValor, norm, TIPOS_CONTA, ESPELHO,
};
