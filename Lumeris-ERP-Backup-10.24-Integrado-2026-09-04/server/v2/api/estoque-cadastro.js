"use strict";
// Estoque (Fase 6) — cadastro: fornecedores, pedidos de compra e PDF da
// retirada. Porte fiel de estoque/EstoqueFornecedores.java,
// EstoquePedidos.java e EstoqueRequisicao.retiradaPdf (Java).
// Fornecedor nasce do CNPJ das notas recebidas (sincronizar) ou à mão;
// nomes digitados nas compras ligam ao cadastro. Pedido de compra:
// AGUARDANDO -> APROVADO -> ENVIADO -> RECEBIDO, ou CANCELADO; aprovar é
// de quem não é operador; só o aguardando pode ser alterado; o pedido
// NÃO gera conta a pagar. PDFs à mão, sem biblioteca (mesmo padrão do
// boleto em banco-api.js: A4, Helvetica/Helvetica-Bold WinAnsi, objetos +
// xref com offsets em bytes latin1) replicando doc/PdfRico.PaginaRica.
const { one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { truthy, ou, s, str, num, hojeIso, br, asList, asMap } = require("./_util");
const {
  round2, norm, nomeFora, dataOk, agoraTxt, txtOuNulo, inteiroOuNull,
  registrarTrilha, itensCalculados, porId, poolDb,
} = require("./estoque-base");

// EstoqueBase.zeroFalso: d.get(k) in (0, False, "0").
function zeroFalso(v) {
  if (typeof v === "boolean") return !v;
  if (typeof v === "number") return v === 0;
  return v === "0";
}
const maxTxt = (a, b) => (a >= b ? a : b);

// ============================================================ fornecedores
const CAMPOS_FORN = ["nome", "fantasia", "telefone", "email", "contato", "cidade", "obs"];

function cnpjValido(v) {
  const d = s(v).replace(/\D/g, "");
  if (d !== "" && d.length !== 11 && d.length !== 14) {
    throw new ApiError("CNPJ (ou CPF) inválido: use 14 dígitos (ou 11 para CPF).");
  }
  return d === "" ? null : d;
}

// EstoqueFornecedores.nomeFora (mais largo que o da base): entradas que
// não são compra de fornecedor — ajuste de inventário, retorno de obra.
function nomeForaCompra(nome) {
  const n = norm(nome);
  return n === "" || nomeFora(nome) || n.startsWith("AJUSTE") || n.startsWith("RETORNO");
}

/** Cria o cadastro de cada CNPJ das notas recebidas que ainda não tem. */
async function sincronizarFornecedores(ctx) {
  const novos = await ctx.all(
    `SELECT r.emitente_cnpj AS cnpj,
            (SELECT r2.emitente FROM fiscal_recebidas r2
              WHERE r2.emitente_cnpj = r.emitente_cnpj
              ORDER BY r2.emissao DESC, r2.id DESC LIMIT 1) AS nome
       FROM fiscal_recebidas r
      WHERE COALESCE(r.emitente_cnpj, '') <> ''
        AND NOT EXISTS (SELECT 1 FROM estoque_fornecedores f WHERE f.cnpj = r.emitente_cnpj)
      GROUP BY r.emitente_cnpj`
  );
  for (const r of novos) {
    await ctx.query(
      `INSERT INTO estoque_fornecedores (cnpj, nome, origem, criado_em)
       VALUES ($1,$2,$3,$4) ON CONFLICT (cnpj) DO NOTHING`,
      [r.cnpj, str(ou(r.nome, r.cnpj)).trim(), "notas", agoraTxt()]
    );
  }
  return novos.length;
}

async function ligados(db) {
  const out = new Map();
  for (const r of await db.all(
    "SELECT nome, fornecedor_id FROM estoque_forn_nomes WHERE fornecedor_id IS NOT NULL")) {
    if (!out.has(r.fornecedor_id)) out.set(r.fornecedor_id, []);
    out.get(r.fornecedor_id).push(r.nome);
  }
  return out;
}

/** Fornecedores com a soma das compras no período (query {de, ate}; vazio = tudo). */
async function fornecedoresListar(query) {
  const q = query && typeof query.get === "function"
    ? { de: query.get("de"), ate: query.get("ate") } : asMap(query);
  const de = truthy(q.de) ? s(q.de) : null;
  const ate = truthy(q.ate) ? s(q.ate) : null;
  await transacao((ctx) => sincronizarFornecedores(ctx));

  const filtroNotas = [];
  const filtroEntradas = [];
  const args = [];
  if (de !== null) { args.push(de); filtroNotas.push(`emissao >= $${args.length}`); filtroEntradas.push(`data >= $${args.length}`); }
  if (ate !== null) { args.push(ate); filtroNotas.push(`emissao <= $${args.length}`); filtroEntradas.push(`data <= $${args.length}`); }
  const ondeNotas = filtroNotas.length ? ` AND ${filtroNotas.join(" AND ")}` : "";
  const ondeEntradas = filtroEntradas.length ? ` AND ${filtroEntradas.join(" AND ")}` : "";

  const notas = new Map();
  for (const r of await all(
    `SELECT emitente_cnpj AS cnpj, tipo, COUNT(*) AS n, SUM(valor) AS v, MAX(emissao) AS ult
       FROM fiscal_recebidas
      WHERE COALESCE(situacao, '') <> 'cancelada' AND COALESCE(emitente_cnpj, '') <> ''${ondeNotas}
      GROUP BY emitente_cnpj, tipo`, args)) {
    if (!notas.has(r.cnpj)) notas.set(r.cnpj, { mercadoria: 0, servico: 0, notas: 0, ultima: "" });
    const x = notas.get(r.cnpj);
    x[r.tipo === "NFSE" ? "servico" : "mercadoria"] += num(r.v);
    x.notas += num(r.n);
    x.ultima = maxTxt(x.ultima, s(r.ult));
  }
  const ent = new Map();
  for (const r of await all(
    `SELECT fornecedor, COUNT(*) AS n, SUM(qtd * preco_unit) AS v, MAX(data) AS ult
       FROM estoque_entradas WHERE fornecedor IS NOT NULL${ondeEntradas}
      GROUP BY fornecedor`, args)) {
    const k = norm(r.fornecedor);
    if (!ent.has(k)) ent.set(k, { n: 0, v: 0, ult: "" });
    const x = ent.get(k);
    x.n += num(r.n);
    x.v += num(r.v);
    x.ult = maxTxt(x.ult, s(r.ult));
  }
  const lig = await ligados(poolDb);
  const out = [];
  for (const f of await all("SELECT * FROM estoque_fornecedores ORDER BY lower(nome), id")) {
    const n = notas.get(f.cnpj) || { mercadoria: 0, servico: 0, notas: 0, ultima: "" };
    let eN = 0, eV = 0, eU = "";
    for (const nome of lig.get(f.id) || []) {
      const x = ent.get(nome);
      if (x) { eN += x.n; eV += x.v; eU = maxTxt(eU, x.ult); }
    }
    const u = maxTxt(n.ultima, eU);
    out.push({
      ...f,
      mercadoria: round2(n.mercadoria),
      servico: round2(n.servico),
      total: round2(n.mercadoria + n.servico),
      notas: n.notas,
      entradas_estoque: round2(eV),
      entradas_n: eN,
      nomes: lig.get(f.id) || [],
      ultima_compra: u === "" ? null : u,
    });
  }
  out.sort((a, b) =>
    b.total - a.total ||
    b.entradas_estoque - a.entradas_estoque ||
    (str(a.nome).toUpperCase() < str(b.nome).toUpperCase() ? -1
      : str(a.nome).toUpperCase() > str(b.nome).toUpperCase() ? 1 : 0));
  return out;
}

async function fornecedorSalvar(body, id, quem, ip) {
  const d = asMap(body);
  const fidBruto = inteiroOuNull(id);
  const fid = fidBruto !== null && fidBruto !== 0 ? fidBruto : null;
  const nome = s(d.nome).trim();
  if (nome === "") throw new ApiError("Informe o nome do fornecedor.");
  const cnpj = cnpjValido(d.cnpj);
  const vals = [nome, ...CAMPOS_FORN.slice(1).map((k) => txtOuNulo(d[k])),
    zeroFalso(d.ativo) ? 0 : 1, cnpj];
  const salvo = await transacao(async (ctx) => {
    if (cnpj !== null && await ctx.one(
      "SELECT 1 AS x FROM estoque_fornecedores WHERE cnpj=$1 AND id<>$2", [cnpj, fid || 0])) {
      throw new ApiError("Já existe um fornecedor com esse CNPJ.");
    }
    let antes = null, depois;
    if (fid !== null) {
      antes = await ctx.one("SELECT * FROM estoque_fornecedores WHERE id=$1 FOR UPDATE", [fid]);
      if (!antes) throw new ApiError("Fornecedor não encontrado.");
      depois = await ctx.one(
        `UPDATE estoque_fornecedores
            SET nome=$1, fantasia=$2, telefone=$3, email=$4, contato=$5, cidade=$6, obs=$7,
                ativo=$8, cnpj=$9
          WHERE id=$10 RETURNING *`,
        [...vals, fid]);
    } else {
      depois = await ctx.one(
        `INSERT INTO estoque_fornecedores
           (nome, fantasia, telefone, email, contato, cidade, obs, ativo, cnpj, origem, criado_em)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [...vals, "manual", agoraTxt()]);
    }
    await registrarTrilha(ctx, quem, ip,
      fid !== null ? "alterar fornecedor" : "criar fornecedor",
      "estoque_fornecedores", depois.id, antes, depois);
    return depois;
  });
  return { id: salvo.id };
}

async function fornecedorExcluir(id, quem, ip) {
  const fid = inteiroOuNull(id);
  await transacao(async (ctx) => {
    const f = fid === null ? null
      : await ctx.one("SELECT * FROM estoque_fornecedores WHERE id=$1 FOR UPDATE", [fid]);
    if (!f) throw new ApiError("Fornecedor não encontrado.");
    if ((truthy(f.cnpj) && await ctx.one(
          "SELECT 1 AS x FROM fiscal_recebidas WHERE emitente_cnpj=$1", [f.cnpj])) ||
        await ctx.one("SELECT 1 AS x FROM estoque_pedidos WHERE fornecedor_id=$1", [fid])) {
      throw new ApiError("Fornecedor com notas ou pedidos não pode ser excluído: desative-o.");
    }
    await ctx.query("DELETE FROM estoque_forn_nomes WHERE fornecedor_id=$1", [fid]);
    await ctx.query("UPDATE estoque_itens SET fornecedor_id=NULL WHERE fornecedor_id=$1", [fid]);
    await ctx.query("DELETE FROM estoque_fornecedores WHERE id=$1", [fid]);
    await registrarTrilha(ctx, quem, ip, "excluir fornecedor", "estoque_fornecedores", fid, f, null);
  });
  return { ok: true };
}

async function fornecedorDetalhe(id) {
  const fid = inteiroOuNull(id);
  const f = fid === null ? null
    : await one("SELECT * FROM estoque_fornecedores WHERE id=$1", [fid]);
  if (!f) throw new ApiError("Fornecedor não encontrado.");
  const notas = truthy(f.cnpj) ? await all(
    `SELECT id, tipo, numero, emissao, valor, situacao, empresa FROM fiscal_recebidas
      WHERE emitente_cnpj=$1 ORDER BY emissao DESC, id DESC`, [ou(f.cnpj, "-")]) : [];
  const nomes = (await all(
    "SELECT nome FROM estoque_forn_nomes WHERE fornecedor_id=$1", [fid])).map((r) => r.nome);
  const nomesSet = new Set(nomes);
  const itens = new Map();
  for (const e of await all(
    `SELECT e.data, e.fornecedor, e.nf, e.item_id, e.qtd, e.preco_unit, i.nome, i.codigo
       FROM estoque_entradas e JOIN estoque_itens i ON i.id = e.item_id
      ORDER BY e.data, e.id`)) {
    if (!nomesSet.has(norm(e.fornecedor))) continue;
    if (!itens.has(e.item_id)) {
      itens.set(e.item_id, {
        item_id: e.item_id, nome: e.nome, codigo: e.codigo,
        qtd: 0, valor: 0, compras: 0, ultima: null, ultimo_preco: null,
      });
    }
    const x = itens.get(e.item_id);
    x.qtd += num(e.qtd);
    x.valor = round2(x.valor + num(e.qtd) * num(e.preco_unit));
    x.compras += 1;
    x.ultima = e.data;
    x.ultimo_preco = num(e.preco_unit);
  }
  const pedidos = await all(
    `SELECT p.id, p.data, p.status,
            (SELECT SUM(qtd * COALESCE(preco_unit, 0)) FROM estoque_pedido_itens
              WHERE pedido_id = p.id) AS total
       FROM estoque_pedidos p WHERE p.fornecedor_id=$1 ORDER BY p.id DESC`, [fid]);
  const li = [...itens.values()].sort((a, b) => b.valor - a.valor);
  return {
    ...f,
    notas,
    nomes,
    itens: li,
    pedidos,
    produtos_preferidos: await all(
      "SELECT id, nome, codigo FROM estoque_itens WHERE fornecedor_id=$1 ORDER BY lower(nome), id",
      [fid]),
  };
}

/** Nomes digitados nas compras do estoque, com o cadastro ligado (ou a sugestão pelo nome). */
async function fornecedoresNomes() {
  await transacao((ctx) => sincronizarFornecedores(ctx));
  const forns = await all(
    "SELECT id, nome, fantasia, cnpj FROM estoque_fornecedores WHERE ativo <> 0");
  const lig = new Map();
  for (const r of await all("SELECT nome, fornecedor_id FROM estoque_forn_nomes")) {
    lig.set(r.nome, r.fornecedor_id);
  }
  const grupos = new Map();
  for (const r of await all(
    `SELECT fornecedor, COUNT(*) AS n, SUM(qtd * preco_unit) AS v, MAX(data) AS ult
       FROM estoque_entradas WHERE fornecedor IS NOT NULL
      GROUP BY fornecedor ORDER BY fornecedor`)) {
    if (nomeForaCompra(r.fornecedor)) continue;
    const k = norm(r.fornecedor);
    if (!grupos.has(k)) {
      grupos.set(k, { nome: k, exemplo: r.fornecedor, compras: 0, valor: 0, ultima: "" });
    }
    const g = grupos.get(k);
    g.compras += num(r.n);
    g.valor = round2(g.valor + num(r.v));
    g.ultima = maxTxt(g.ultima, s(r.ult));
  }
  const out = [];
  for (const [k, g] of grupos) {
    const fid = lig.has(k) ? lig.get(k) : null;
    let sugestao = null;
    if (!truthy(fid)) {
      const palavras = k.split(/[^A-Z0-9]+/).filter((p) => p.length >= 3);
      const cand = palavras.length
        ? forns.filter((f) => norm(`${str(f.nome)} ${s(f.fantasia)}`).includes(palavras[0]))
        : [];
      if (cand.length === 1) sugestao = { id: cand[0].id, nome: cand[0].nome };
    }
    out.push({ ...g, fornecedor_id: fid, sugestao });
  }
  out.sort((a, b) =>
    (a.fornecedor_id !== null && a.fornecedor_id !== undefined ? 1 : 0) -
      (b.fornecedor_id !== null && b.fornecedor_id !== undefined ? 1 : 0) ||
    b.valor - a.valor);
  return out;
}

/** body {lista: [{nome, fornecedor_id}]} (fornecedor_id vazio desliga); devolve os nomes. */
async function fornecedoresLigar(body, quem, ip) {
  const lista = Array.isArray(body) ? body : asList(asMap(body).lista);
  await transacao(async (ctx) => {
    for (const o of lista) {
      const x = asMap(o);
      const k = norm(x.nome);
      if (k === "") continue;
      const fidN = Math.trunc(num(x.fornecedor_id));
      const fid = fidN !== 0 ? fidN : null;
      if (fid !== null && !await ctx.one(
        "SELECT 1 AS x FROM estoque_fornecedores WHERE id=$1", [fid])) {
        throw new ApiError("Fornecedor não encontrado.");
      }
      const antes = await ctx.one(
        "SELECT nome, fornecedor_id FROM estoque_forn_nomes WHERE nome=$1", [k]);
      if (fid !== null) {
        await ctx.query(
          `INSERT INTO estoque_forn_nomes (nome, fornecedor_id) VALUES ($1,$2)
           ON CONFLICT (nome) DO UPDATE SET fornecedor_id = EXCLUDED.fornecedor_id`,
          [k, fid]);
      } else {
        await ctx.query("DELETE FROM estoque_forn_nomes WHERE nome=$1", [k]);
      }
      await registrarTrilha(ctx, quem, ip, "ligar nome de fornecedor", "estoque_forn_nomes", k,
        antes || { nome: k, fornecedor_id: null }, { nome: k, fornecedor_id: fid });
    }
  });
  return fornecedoresNomes();
}

// ============================================================ pedidos de compra
const ROTULO_PEDIDO = {
  AGUARDANDO: "Aguardando aprovação", APROVADO: "Aprovado",
  ENVIADO: "Enviado ao fornecedor", RECEBIDO: "Recebido", CANCELADO: "Cancelado",
};
const PASSOS = {
  aprovar: ["AGUARDANDO"], enviar: ["APROVADO"], receber: ["APROVADO", "ENVIADO"],
  cancelar: ["AGUARDANDO", "APROVADO", "ENVIADO"], reabrir: ["APROVADO", "CANCELADO"],
};
const NOVO_STATUS = {
  aprovar: "APROVADO", enviar: "ENVIADO", receber: "RECEBIDO",
  cancelar: "CANCELADO", reabrir: "AGUARDANDO",
};
const CAMPO_DATA = {
  APROVADO: "aprovado_em", ENVIADO: "enviado_em",
  RECEBIDO: "recebido_em", CANCELADO: "cancelado_em",
};

async function linhasPedido(lista) {
  const cm = porId(await itensCalculados(poolDb));
  const out = [];
  const vistos = new Set();
  let k = 0;
  for (const o of asList(lista)) {
    k += 1;
    const x = asMap(o);
    const iid = Math.trunc(num(x.item_id));
    const qtd = num(x.qtd);
    const it = cm.get(iid);
    if (!it) throw new ApiError(`Item ${k}: escolha o produto.`);
    if (vistos.has(iid)) throw new ApiError(`"${it.nome}" aparece duas vezes no pedido.`);
    if (qtd <= 0) throw new ApiError(`"${it.nome}": informe a quantidade.`);
    const pu = x.preco_unit;
    const preco = pu !== null && pu !== undefined && pu !== "" ? num(pu) : num(it.custo_medio);
    if (preco < 0) throw new ApiError(`"${it.nome}": preço inválido.`);
    vistos.add(iid);
    out.push({ item_id: iid, qtd, preco_unit: round2(preco) });
  }
  if (!out.length) throw new ApiError("Inclua pelo menos um produto no pedido.");
  return out;
}

async function fornPedido(v) {
  const f = Math.trunc(num(v));
  const fid = f !== 0 ? f : null;
  if (fid !== null && !await one("SELECT 1 AS x FROM estoque_fornecedores WHERE id=$1", [fid])) {
    throw new ApiError("Fornecedor não encontrado.");
  }
  return fid;
}
const empresaPedido = (e) => (e === "ILUMINAR" || e === "LUMERIS" ? e : "ILUMINAR");

async function gravarItensPedido(ctx, pid, linhas) {
  for (const l of linhas) {
    await ctx.query(
      "INSERT INTO estoque_pedido_itens (pedido_id, item_id, qtd, preco_unit) VALUES ($1,$2,$3,$4)",
      [pid, l.item_id, l.qtd, l.preco_unit]);
  }
}
// Linha + itens (JSON) p/ a trilha enxergar mudança só nos itens.
async function snapshotPedido(ctx, pid) {
  const p = await ctx.one("SELECT * FROM estoque_pedidos WHERE id=$1", [pid]);
  if (!p) return null;
  const itens = await ctx.all(
    "SELECT item_id, qtd, preco_unit FROM estoque_pedido_itens WHERE pedido_id=$1 ORDER BY item_id",
    [pid]);
  return { ...p, itens: JSON.stringify(itens) };
}

async function pedidoCriar(body, quem, ip) {
  const d = asMap(body);
  const linhas = await linhasPedido(d.itens);
  const fid = await fornPedido(d.fornecedor_id);
  const data = dataOk(ou(d.data, hojeIso()));
  const empresa = empresaPedido(d.empresa);
  const pid = await transacao(async (ctx) => {
    const p = await ctx.one(
      `INSERT INTO estoque_pedidos (data, fornecedor_id, empresa, status, obs, criado_por, criado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [data, fid, empresa, "AGUARDANDO", txtOuNulo(d.obs), quem || null, agoraTxt()]);
    await gravarItensPedido(ctx, p.id, linhas);
    await registrarTrilha(ctx, quem, ip, "criar pedido de compra", "estoque_pedidos", p.id,
      null, await snapshotPedido(ctx, p.id));
    return p.id;
  });
  return { id: pid };
}

async function pedidoAlterar(id, body, quem, ip) {
  const pid = inteiroOuNull(id);
  const atual = pid === null ? null
    : await one("SELECT status FROM estoque_pedidos WHERE id=$1", [pid]);
  if (!atual) throw new ApiError("Pedido não encontrado.");
  if (atual.status !== "AGUARDANDO") {
    throw new ApiError("Só o pedido aguardando aprovação pode ser alterado. Reabra o pedido para mudar.");
  }
  const d = asMap(body);
  const linhas = await linhasPedido(d.itens);
  const fid = await fornPedido(d.fornecedor_id);
  const empresa = empresaPedido(d.empresa);
  const data = dataOk(ou(d.data, hojeIso()));
  await transacao(async (ctx) => {
    const p = await ctx.one("SELECT * FROM estoque_pedidos WHERE id=$1 FOR UPDATE", [pid]);
    if (!p) throw new ApiError("Pedido não encontrado.");
    if (p.status !== "AGUARDANDO") {
      throw new ApiError("Só o pedido aguardando aprovação pode ser alterado. Reabra o pedido para mudar.");
    }
    const antes = await snapshotPedido(ctx, pid);
    await ctx.query(
      "UPDATE estoque_pedidos SET data=$1, fornecedor_id=$2, empresa=$3, obs=$4 WHERE id=$5",
      [data, fid, empresa, txtOuNulo(d.obs), pid]);
    await ctx.query("DELETE FROM estoque_pedido_itens WHERE pedido_id=$1", [pid]);
    await gravarItensPedido(ctx, pid, linhas);
    await registrarTrilha(ctx, quem, ip, "alterar pedido de compra", "estoque_pedidos", pid,
      antes, await snapshotPedido(ctx, pid));
  });
  return { ok: true };
}

async function pedidoMudar(id, acao, papel, quem, ip) {
  if (!Object.prototype.hasOwnProperty.call(PASSOS, acao)) throw new ApiError("Ação inválida.");
  if (acao === "aprovar" && papel === "operador") {
    throw new ApiError("Aprovar o pedido é com o financeiro (master ou quem tem Contas a pagar).", 403);
  }
  const pid = inteiroOuNull(id);
  const novo = NOVO_STATUS[acao];
  await transacao(async (ctx) => {
    const p = pid === null ? null
      : await ctx.one("SELECT * FROM estoque_pedidos WHERE id=$1 FOR UPDATE", [pid]);
    if (!p) throw new ApiError("Pedido não encontrado.");
    if (!PASSOS[acao].includes(p.status)) {
      throw new ApiError(
        `O pedido está ${s(ou(ROTULO_PEDIDO[p.status], p.status)).toLowerCase()}: não dá para ${acao}.`);
    }
    const sets = ["status=$1"];
    const args = [novo];
    if (CAMPO_DATA[novo]) { args.push(agoraTxt()); sets.push(`${CAMPO_DATA[novo]}=$${args.length}`); }
    if (novo === "APROVADO") { args.push(quem || null); sets.push(`aprovado_por=$${args.length}`); }
    if (novo === "AGUARDANDO") {
      sets.push("aprovado_em=NULL", "aprovado_por=NULL", "enviado_em=NULL", "cancelado_em=NULL");
    }
    args.push(pid);
    const depois = await ctx.one(
      `UPDATE estoque_pedidos SET ${sets.join(", ")} WHERE id=$${args.length} RETURNING *`, args);
    await registrarTrilha(ctx, quem, ip, `${acao} pedido de compra`, "estoque_pedidos", pid, p, depois);
  });
  return { status: novo };
}

async function pedidoExcluir(id, quem, ip) {
  const pid = inteiroOuNull(id);
  await transacao(async (ctx) => {
    const p = pid === null ? null
      : await ctx.one("SELECT * FROM estoque_pedidos WHERE id=$1 FOR UPDATE", [pid]);
    if (!p) throw new ApiError("Pedido não encontrado.");
    if (!["AGUARDANDO", "CANCELADO"].includes(p.status)) {
      throw new ApiError("Só dá para excluir pedido aguardando aprovação ou cancelado.");
    }
    const antes = await snapshotPedido(ctx, pid);
    await ctx.query("DELETE FROM estoque_pedido_itens WHERE pedido_id=$1", [pid]);
    await ctx.query("DELETE FROM estoque_pedidos WHERE id=$1", [pid]);
    await registrarTrilha(ctx, quem, ip, "excluir pedido de compra", "estoque_pedidos", pid,
      antes, null);
  });
  return { ok: true };
}

async function pedidosListarInterno(pid) {
  const nomes = new Map();
  for (const r of await all("SELECT id, nome, codigo, unidade FROM estoque_itens")) {
    nomes.set(r.id, r);
  }
  const linhas = new Map();
  const itens = pid !== null
    ? await all("SELECT * FROM estoque_pedido_itens WHERE pedido_id=$1", [pid])
    : await all("SELECT * FROM estoque_pedido_itens");
  for (const r of itens) {
    const it = nomes.get(r.item_id);
    if (!linhas.has(r.pedido_id)) linhas.set(r.pedido_id, []);
    linhas.get(r.pedido_id).push({
      item_id: r.item_id,
      nome: it ? it.nome : "(produto excluído)",
      codigo: it ? it.codigo : null,
      unidade: it ? it.unidade : null,
      qtd: r.qtd,
      preco_unit: r.preco_unit,
      total: round2(num(r.qtd) * num(r.preco_unit)),
    });
  }
  const pedidos = pid !== null
    ? await all(
      `SELECT p.*, f.nome AS fornecedor, f.cnpj AS fornecedor_cnpj
         FROM estoque_pedidos p LEFT JOIN estoque_fornecedores f ON f.id = p.fornecedor_id
        WHERE p.id=$1 ORDER BY p.id DESC`, [pid])
    : await all(
      `SELECT p.*, f.nome AS fornecedor, f.cnpj AS fornecedor_cnpj
         FROM estoque_pedidos p LEFT JOIN estoque_fornecedores f ON f.id = p.fornecedor_id
        ORDER BY p.id DESC`);
  return pedidos.map((p) => {
    const l = (linhas.get(p.id) || []).sort((a, b) =>
      str(a.nome).toUpperCase() < str(b.nome).toUpperCase() ? -1
        : str(a.nome).toUpperCase() > str(b.nome).toUpperCase() ? 1 : 0);
    const tot = l.reduce((acc, x) => acc + x.total, 0);
    return {
      ...p,
      rotulo: ou(ROTULO_PEDIDO[p.status], p.status),
      itens: l,
      total: round2(tot),
    };
  });
}
const pedidosListar = () => pedidosListarInterno(null);
async function pedidoObter(id) {
  const pid = inteiroOuNull(id);
  const r = pid === null ? [] : await pedidosListarInterno(pid);
  if (!r.length) throw new ApiError("Pedido não encontrado.");
  return r[0];
}

// ============================================================ PDF (doc/Pdf.java + PdfRico)
const A4 = [595.28, 841.89];
const LARGURAS = (() => {
  const chars = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~";
  const base = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278];
  const resto = [278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
    278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
    260, 334, 584];
  const w = [...base, ...Array(10).fill(556), ...resto];
  const mapa = new Map();
  for (let i = 0; i < chars.length; i++) mapa.set(chars[i], w[i]);
  return mapa;
})();
const SEM_ACENTO_DE = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñºª°";
const SEM_ACENTO_PARA = "AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucnoao";

function larguraTexto(txt, tam, negrito) {
  const t = txt === null || txt === undefined ? "None" : String(txt);
  let w = 0;
  for (const c of t) {
    let x = LARGURAS.get(c);
    if (x === undefined) {
      const k = SEM_ACENTO_DE.indexOf(c);
      x = k >= 0 ? (LARGURAS.get(SEM_ACENTO_PARA[k]) || 556) : 556;
    }
    w += x;
  }
  return (w * tam / 1000) * (negrito ? 1.04 : 1);
}
function cortarTexto(txt0, tam, maxw, negrito) {
  let txt = txt0 === null || txt0 === undefined ? "" : String(txt0);
  if (larguraTexto(txt, tam, negrito) <= maxw) return txt;
  while (txt !== "" && larguraTexto(`${txt}…`, tam, negrito) > maxw) txt = txt.slice(0, -1);
  return `${txt}…`;
}
function quebrarTexto(txt0, tam, maxw, negrito) {
  const txt = txt0 === null || txt0 === undefined ? "" : String(txt0);
  const out = [];
  for (const par of txt.replace(/\r/g, "").split("\n")) {
    let linha = "";
    for (const p0 of par.split(" ")) {
      let p = p0;
      const t = linha !== "" ? `${linha} ${p}` : p;
      if (larguraTexto(t, tam, negrito) <= maxw) { linha = t; continue; }
      if (linha !== "") out.push(linha);
      while (larguraTexto(p, tam, negrito) > maxw) {
        let k = p.length;
        while (k > 1 && larguraTexto(p.slice(0, k), tam, negrito) > maxw) k -= 1;
        out.push(p.slice(0, k));
        p = p.slice(k);
      }
      linha = p;
    }
    out.push(linha);
  }
  return out;
}
// WinAnsi (cp1252) como o Pdf.pdfTxt: escapa \ ( ) e mapeia os sinais
// fora do latin1; o resto fora de \x20-\x7e\xa0-\xff vira "?".
const CP1252 = { "…": "\x85", "—": "\x97", "–": "\x96", "‘": "\x91", "’": "\x92", "“": "\x93", "”": "\x94", "•": "\x95" };
const escaparPdf = (txt) => String(txt === null || txt === undefined ? "" : txt)
  .replace(/[…—–‘’“”•]/g, (c) => CP1252[c])
  .replace(/[^\x20-\x7e\xa0-\xff\n\r\t]/g, "?")
  .replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
  .replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, " ");
const f2 = (v) => Number(v).toFixed(2);
const corRgb = (hex) => {
  const h = hex.startsWith("#") ? hex.slice(1) : hex;
  return [0, 2, 4].map((i) => (parseInt(h.slice(i, i + 2), 16) / 255).toFixed(3)).join(" ");
};

// PaginaRica A4 retrato: coordenadas de cima para baixo.
class Pagina {
  constructor() { this.ops = []; }
  y(v) { return A4[1] - v; }
  caixa(x, y, w, h, corHex, borda, larg = 0.8) {
    this.ops.push(`${corRgb(corHex)} rg ${f2(x)} ${f2(this.y(y + h))} ${f2(w)} ${f2(h)} re f 0 g`);
    if (borda) {
      this.ops.push(`${corRgb(borda)} RG ${f2(larg)} w ${f2(x)} ${f2(this.y(y + h))} ${f2(w)} ${f2(h)} re S 0 G`);
    }
  }
  traco(x1, y1, x2, y2, corHex, larg) {
    this.ops.push(`${corRgb(corHex)} RG ${f2(larg)} w ${f2(x1)} ${f2(this.y(y1))} m ${f2(x2)} ${f2(this.y(y2))} l S 0 G`);
  }
  escrever(x, y, txt0, tam, negrito = false, corHex = "#1E1E1E", alinhar = "e", maxw = 0) {
    let txt = txt0 === null || txt0 === undefined ? "" : String(txt0);
    if (maxw > 0) txt = cortarTexto(txt, tam, maxw, negrito);
    const w = larguraTexto(txt, tam, negrito);
    let xx = x;
    if (alinhar === "d") xx -= w;
    else if (alinhar === "c") xx -= w / 2;
    this.ops.push(`${corRgb(corHex)} rg`);
    this.ops.push(`BT /${negrito ? "F2" : "F1"} ${f2(tam)} Tf ${f2(xx)} ${f2(this.y(y))} Td (${escaparPdf(txt)}) Tj ET`);
    this.ops.push("0 g");
  }
  paragrafo(x, y, txt, tam, maxw, corHex = "#333333", entre = 1.45, negrito = false) {
    const linhas = quebrarTexto(txt, tam, maxw, negrito);
    linhas.forEach((linha, k) =>
      this.escrever(x, y + tam + k * tam * entre, linha, tam, negrito, corHex, "e", 0));
    return y + tam + linhas.length * tam * entre;
  }
}

// Objetos + xref (offsets em bytes, latin1/WinAnsi), como banco-api.js.
function montarPdf(paginas, titulo) {
  const n = paginas.length;
  const kids = paginas.map((_, i) => `${6 + 2 * i} 0 R`).join(" ");
  const objetos = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];
  paginas.forEach((pg, i) => {
    objetos.push(null); // stream de conteúdo (5 + 2i)
    objetos.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(A4[0])} ${f2(A4[1])}] ` +
      `/Contents ${5 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> >>`);
  });
  objetos.push(`<< /Title (${escaparPdf(titulo)}) >>`);
  const infoId = objetos.length;
  const partes = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets = [0];
  let pos = partes[0].length;
  objetos.forEach((obj, i) => {
    offsets.push(pos);
    let buf;
    if (obj === null) {
      const conteudo = Buffer.from(paginas[(i - 4) / 2].ops.join("\n"), "latin1");
      buf = Buffer.concat([
        Buffer.from(`${i + 1} 0 obj\n<< /Length ${conteudo.length} >>\nstream\n`, "latin1"),
        conteudo,
        Buffer.from("\nendstream\nendobj\n", "latin1"),
      ]);
    } else {
      buf = Buffer.from(`${i + 1} 0 obj\n${obj}\nendobj\n`, "latin1");
    }
    partes.push(buf);
    pos += buf.length;
  });
  let xref = `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objetos.length; i++) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  partes.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(partes);
}

function docFmt(v) {
  const d = s(v).replace(/\D/g, "");
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return truthy(v) ? str(v) : "";
}
// Py.fmtMilhar: milhar com vírgula, decimal com ponto.
function fmtMilhar(x, casas) {
  const t = num(x).toFixed(casas);
  const neg = t.startsWith("-");
  const corpo = neg ? t.slice(1) : t;
  const [inteiro, dec] = corpo.split(".");
  const agrupado = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${agrupado}${dec !== undefined ? `.${dec}` : ""}`;
}
const trocarSep = (t) => t.replace(/,/g, "X").replace(/\./g, ",").replace(/X/g, ".");
const brlTxt = (v) => `R$ ${trocarSep(fmtMilhar(num(v), 2))}`;
/** Quantidade no formato brasileiro: inteira sem casas, senão até 3 casas. */
function qtdTxt(v0) {
  const v = num(v0);
  const t = Math.abs(v - Math.round(v)) < 1e-9
    ? fmtMilhar(v, 0)
    : fmtMilhar(v, 3).replace(/0+$/, "");
  return trocarSep(t);
}
function brIso(v) {
  const t = str(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new ApiError(`Invalid isoformat string: '${t}'`);
  return br(t);
}
async function empresaDados(emp) {
  const r = await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1",
    [s(ou(emp, "ILUMINAR"))]);
  if (!r || !truthy(r.dados)) return {};
  return asMap(typeof r.dados === "string" ? JSON.parse(r.dados) : r.dados);
}

async function pedidoPdf(id) {
  const p = await pedidoObter(id);
  const e = await empresaDados(p.empresa);
  const fid = inteiroOuNull(p.fornecedor_id);
  const f = truthy(p.fornecedor_id) && fid !== null
    ? await one("SELECT * FROM estoque_fornecedores WHERE id=$1", [fid]) : null;
  const [W, H] = A4, M = 40;
  const paginas = [];
  let pg = null, y = 0;
  const nova = () => { pg = new Pagina(); paginas.push(pg); y = M; };
  const cabecalho = () => {
    pg.caixa(M, y, W - 2 * M, 18, "#1E1E1E");
    const cols = [
      [M + 6, "Código", "e"], [M + 70, "Produto", "e"], [W - M - 200, "Un.", "e"],
      [W - M - 150, "Qtd", "d"], [W - M - 80, "Preço un.", "d"], [W - M - 6, "Total", "d"],
    ];
    for (const [x, rot, al] of cols) pg.escrever(x, y + 12.5, rot, 8.5, true, "#FFFFFF", al, 0);
    y += 22;
  };
  nova();
  pg.caixa(M, y, W - 2 * M, 4, "#F2B705");
  y += 18;
  pg.escrever(M, y + 12, ou(e.razao, p.empresa), 13, true, "#1E1E1E", "e", 0);
  const numero = String(Math.trunc(num(p.id))).padStart(4, "0");
  pg.escrever(W - M, y + 12, `PEDIDO DE COMPRA Nº ${numero}`, 13, true, "#1E1E1E", "d", 0);
  y += 20;
  const partes = ["logradouro", "numero", "bairro", "municipio", "uf"]
    .filter((k) => truthy(e[k])).map((k) => str(e[k]));
  const ender = partes.join(", ");
  pg.escrever(M, y + 9,
    `CNPJ ${docFmt(e.cnpj)}${truthy(e.ie) ? ` · IE ${str(e.ie)}` : ""}`, 8.5, false, "#444444", "e", 0);
  pg.escrever(W - M, y + 9,
    `Data ${brIso(p.data)} · ${ou(ROTULO_PEDIDO[p.status], "null")}`, 8.5, false, "#444444", "d", 0);
  y += 13;
  if (ender !== "") {
    pg.escrever(M, y + 9, `${ender}${truthy(e.cep) ? ` · CEP ${str(e.cep)}` : ""}`,
      8.5, false, "#444444", "e", W - 2 * M);
    y += 13;
  }
  y += 10;
  pg.caixa(M, y, W - 2 * M, 58, "#F5F5F5", "#DDDDDD", 0.8);
  pg.escrever(M + 10, y + 15, "FORNECEDOR", 7.5, true, "#777777", "e", 0);
  if (f) {
    pg.escrever(M + 10, y + 30, f.nome, 11, true, "#1E1E1E", "e", W - 2 * M - 20);
    const l = [truthy(f.cnpj) ? `CNPJ ${docFmt(f.cnpj)}` : "", s(f.contato), s(f.telefone), s(f.email)]
      .filter((x) => x !== "");
    pg.escrever(M + 10, y + 45, l.join(" · "), 8.5, false, "#444444", "e", W - 2 * M - 20);
  } else {
    pg.escrever(M + 10, y + 32, "A definir (cotação)", 11, true, "#777777", "e", 0);
  }
  y += 72;
  cabecalho();
  const itens = asList(p.itens);
  itens.forEach((it, k) => {
    if (y > H - 120) { nova(); cabecalho(); }
    if (k % 2 === 1) pg.caixa(M, y - 4, W - 2 * M, 16, "#FAFAFA");
    pg.escrever(M + 6, y + 8, s(it.codigo), 8.5, false, "#1E1E1E", "e", 60);
    pg.escrever(M + 70, y + 8, it.nome, 8.5, false, "#1E1E1E", "e", W - 2 * M - 280);
    pg.escrever(W - M - 200, y + 8, ou(it.unidade, "UN"), 8.5, false, "#1E1E1E", "e", 0);
    pg.escrever(W - M - 150, y + 8, qtdTxt(it.qtd), 8.5, false, "#1E1E1E", "d", 0);
    pg.escrever(W - M - 80, y + 8, brlTxt(it.preco_unit), 8.5, false, "#1E1E1E", "d", 0);
    pg.escrever(W - M - 6, y + 8, brlTxt(it.total), 8.5, false, "#1E1E1E", "d", 0);
    y += 16;
  });
  pg.traco(M, y, W - M, y, "#1E1E1E", 0.8);
  y += 6;
  pg.escrever(W - M - 80, y + 11, `${itens.length} produto(s) · Total estimado`,
    9, true, "#1E1E1E", "d", 0);
  pg.escrever(W - M - 6, y + 11, brlTxt(p.total), 10, true, "#1E1E1E", "d", 0);
  y += 26;
  pg.escrever(M, y + 8,
    "Preços estimados pelo custo médio do nosso estoque; o fornecedor confirma o valor e o prazo de entrega.",
    8, false, "#666666", "e", 0);
  y += 14;
  if (truthy(p.obs)) {
    y = pg.paragrafo(M, y, `Observações: ${str(p.obs)}`, 9, W - 2 * M, "#333333", 1.45, false) + 6;
  }
  if (y > H - 110) nova();
  const yb = H - 90;
  for (const [x0, rot] of [[M, "Solicitado por"], [W / 2 + 10, "Aprovado por"]]) {
    pg.traco(x0, yb, x0 + (W / 2 - M - 10), yb, "#999999", 0.6);
    const nome = s(rot === "Solicitado por" ? p.criado_por : p.aprovado_por);
    pg.escrever(x0, yb + 12, rot + (nome === "" ? "" : `: ${nome}`), 8.5, false, "#444444", "e", 0);
  }
  if (truthy(p.aprovado_em)) {
    const a = str(p.aprovado_em);
    pg.escrever(W / 2 + 10, yb + 24, `em ${a.slice(8, 10)}/${a.slice(5, 7)}/${a.slice(0, 4)}`,
      8, false, "#666666", "e", 0);
  }
  return {
    buffer: montarPdf(paginas, `Pedido de compra ${numero}`),
    nome: `pedido_compra_${numero}.pdf`,
    contentType: "application/pdf",
  };
}

// EstoqueDestinos.rotuloDestino: projeto vendido ou centro de custo.
async function rotuloDestino(vincTab, vincRef, centroId) {
  if (vincTab === "instalacao" || vincTab === "manutencao") {
    const ref = inteiroOuNull(vincRef);
    if (ref === null) return null;
    const r = await one(`SELECT id_projeto, cliente FROM ${vincTab} WHERE id=$1`, [ref]);
    return r ? `${s(r.id_projeto)} ${s(r.cliente)}`.trim() : null;
  }
  if (truthy(centroId)) {
    const cid = inteiroOuNull(centroId);
    if (cid === null) return null;
    const r = await one("SELECT nome FROM estoque_centros WHERE id=$1", [cid]);
    return r ? r.nome : null;
  }
  return null;
}

/** Requisição de material para imprimir e assinar: as retiradas escolhidas (idsCsv "1,2,3"). */
async function retiradaPdf(idsCsv) {
  const partes = Array.isArray(idsCsv) ? idsCsv : s(idsCsv).split(",");
  const ids = [...new Set(partes
    .map((x) => String(x).trim())
    .filter((x) => /^[0-9]+$/.test(x))
    .map((x) => Number(x)))];
  const linhas = ids.length ? await all(
    `SELECT s.*, i.nome AS item, i.codigo AS item_codigo, i.unidade AS unidade
       FROM estoque_saidas s JOIN estoque_itens i ON i.id = s.item_id
      WHERE s.id = ANY($1::bigint[])`, [ids]) : [];
  if (!linhas.length) throw new ApiError("Retirada não encontrada.");
  const rotulos = new Map();
  for (const l of linhas) {
    const k = `${l.vinc_tab}|${l.vinc_ref}|${l.centro_id}`;
    if (!rotulos.has(k)) rotulos.set(k, await rotuloDestino(l.vinc_tab, l.vinc_ref, l.centro_id));
    l.destino_rotulo = rotulos.get(k);
    if (truthy(l.codigo_dre) && !truthy(l.destino_rotulo)) l.destino_rotulo = l.centro_custos;
  }
  linhas.sort((a, b) =>
    s(a.item).toUpperCase() < s(b.item).toUpperCase() ? -1
      : s(a.item).toUpperCase() > s(b.item).toUpperCase() ? 1 : 0);
  const e = await empresaDados("ILUMINAR");
  const s0 = linhas[0];
  const dl = [...new Set(linhas.map((l) => str(l.data)))].sort();
  const quem = [...new Set(linhas.filter((l) => truthy(l.quem)).map((l) => str(l.quem)))].sort().join(", ");
  const obss = [...new Set(linhas.filter((l) => truthy(l.obs)).map((l) => str(l.obs)))].sort();
  const destino = ou(ou(s0.destino_rotulo, s0.destino_texto), "sem projeto");
  const [W, H] = A4, M = 40;
  const paginas = [];
  let pg = null, y = 0;
  const nova = () => { pg = new Pagina(); paginas.push(pg); y = M; };
  const cab = () => {
    pg.caixa(M, y, W - 2 * M, 18, "#1E1E1E");
    const cols = [
      [M + 6, "Código", "e"], [M + 80, "Produto", "e"], [W - M - 120, "Un.", "e"],
      [W - M - 60, "Qtd", "d"], [W - M - 6, "Conferido", "d"],
    ];
    for (const [x, rot, al] of cols) pg.escrever(x, y + 12.5, rot, 8.5, true, "#FFFFFF", al, 0);
    y += 22;
  };
  nova();
  pg.caixa(M, y, W - 2 * M, 4, "#F2B705");
  y += 18;
  pg.escrever(M, y + 12, ou(e.razao, "ILUMINAR"), 13, true, "#1E1E1E", "e", 0);
  pg.escrever(W - M, y + 12, "REQUISIÇÃO DE MATERIAL", 13, true, "#1E1E1E", "d", 0);
  y += 20;
  pg.escrever(M, y + 9, "Almoxarifado · saída de material para obra", 8.5, false, "#444444", "e", 0);
  let txtData;
  if (dl.length > 1) {
    const ps = [dl[0], dl[dl.length - 1]].filter((x) => x !== "").map((x) => brIso(x));
    txtData = `Data ${ps.join(" a ")}`;
  } else {
    txtData = `Data ${brIso(dl[0])}`;
  }
  pg.escrever(W - M, y + 9, txtData, 8.5, false, "#444444", "d", 0);
  y += 22;
  pg.caixa(M, y, W - 2 * M, 50, "#F5F5F5", "#DDDDDD", 0.8);
  pg.escrever(M + 10, y + 15, "PROJETO / CENTRO DE CUSTO", 7.5, true, "#777777", "e", 0);
  pg.escrever(M + 10, y + 32, destino, 11, true, "#1E1E1E", "e", W - 2 * M - 180);
  pg.escrever(W - M - 160, y + 15, "RETIRADO POR", 7.5, true, "#777777", "e", 0);
  pg.escrever(W - M - 160, y + 32, quem === "" ? "—" : quem, 11, true, "#1E1E1E", "e", 150);
  y += 64;
  cab();
  linhas.forEach((l, k) => {
    if (y > H - 130) { nova(); cab(); }
    if (k % 2 === 1) pg.caixa(M, y - 4, W - 2 * M, 16, "#FAFAFA");
    pg.escrever(M + 6, y + 8, s(l.item_codigo), 8.5, false, "#1E1E1E", "e", 70);
    pg.escrever(M + 80, y + 8, l.item, 8.5, false, "#1E1E1E", "e", W - 2 * M - 220);
    pg.escrever(W - M - 120, y + 8, ou(l.unidade, "UN"), 8.5, false, "#1E1E1E", "e", 0);
    pg.escrever(W - M - 60, y + 8, qtdTxt(l.qtd), 8.5, false, "#1E1E1E", "d", 0);
    pg.caixa(W - M - 20, y - 1, 10, 10, "#FFFFFF", "#888888", 0.8);
    y += 16;
  });
  pg.traco(M, y, W - M, y, "#1E1E1E", 0.8);
  y += 16;
  pg.escrever(M, y,
    `${linhas.length} produto(s). Confira o material na entrega; o que voltar da obra é lançado como devolução.`,
    8, false, "#666666", "e", 0);
  const obs = obss.join("; ");
  if (obs !== "") y = pg.paragrafo(M, y + 6, `Observação: ${obs}`, 9, W - 2 * M);
  const yb = H - 90;
  for (const [x0, rot] of [
    [M, `Retirado por${quem === "" ? "" : `: ${quem}`}`],
    [W / 2 + 10, "Entregue por (almoxarifado)"],
  ]) {
    pg.traco(x0, yb, x0 + (W / 2 - M - 10), yb, "#999999", 0.6);
    pg.escrever(x0, yb + 12, rot, 8.5, false, "#444444", "e", W / 2 - M - 10);
  }
  const rot = truthy(s0.destino_rotulo) ? str(s0.destino_rotulo) : "material";
  const nome = `requisicao_${dl[0]}_${rot.slice(0, 20).trim().replace(/ /g, "_").replace(/\//g, "-")}.pdf`;
  return {
    buffer: montarPdf(paginas, "Requisição de material"),
    nome,
    contentType: "application/pdf",
  };
}

module.exports = {
  fornecedoresListar, fornecedorSalvar, fornecedorExcluir, fornecedorDetalhe,
  fornecedoresNomes, fornecedoresLigar,
  pedidosListar, pedidoObter, pedidoCriar, pedidoAlterar, pedidoMudar, pedidoExcluir,
  pedidoPdf, retiradaPdf,
};
