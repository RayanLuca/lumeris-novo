"use strict";
// Estoque (Fase 6): despacho das rotas estoque/*, porte de
// estoque/EstoqueRotas.java (incl. travaOperador). Lógica em
// estoque-core.js (itens/movimentações/destinos/relatórios),
// estoque-financeiro.js (nota/teto/controle/pendências) e
// estoque-cadastro.js (fornecedores/pedidos/PDF). Base em estoque-base.js.
const { ApiError } = require("../core/auth-util");
const { truthy, s, num, asList, asMap, idDaRota } = require("./_util");
const base = require("./estoque-base");
const core = require("./estoque-core");
const fin = require("./estoque-financeiro");
const cad = require("./estoque-cadastro");

const ok = (valor) => ({ tratado: true, valor });
const nao = () => ({ tratado: false });
const digitos = (t) => /^\d+$/.test(String(t || ""));

// Acesso da rede (operador): o que muda o custo na DRE é do financeiro.
async function travaOperador(sub, method, rid, body) {
  const fim = "é com o financeiro (computador principal ou acesso master).";
  if (sub === "centros" && ["POST", "PUT", "DELETE"].includes(method)) {
    throw new ApiError(`Criar ou alterar centro de custo ${fim}`, 403);
  }
  if (sub === "itens" && ["POST", "PUT"].includes(method)) {
    const atual = rid ? await base.poolDb.one(
      "SELECT saldo_inicial, custo_inicial FROM estoque_itens WHERE id=$1", [rid]) : null;
    const baseVals = {
      saldo_inicial: atual ? num(atual.saldo_inicial) : 0,
      custo_inicial: atual ? num(atual.custo_inicial) : 0,
    };
    for (const [k, v0] of Object.entries(baseVals)) {
      const v = body[k];
      if (v !== null && v !== undefined && v !== "" && Math.abs(num(v) - v0) > 1e-9) {
        throw new ApiError(
          `Saldo e custo inicial do item ${fim} Para acertar a quantidade, use a contagem do estoque.`, 403);
      }
    }
    return { ...body, ...baseVals };
  }
  if (sub === "entradas" && ["PUT", "DELETE"].includes(method) && rid) {
    const r = await base.poolDb.one("SELECT nf_id FROM estoque_entradas WHERE id=$1", [rid]);
    if (r && truthy(r.nf_id)) {
      throw new ApiError(`Esta compra veio de uma nota de compra lançada: alterar ou excluir ${fim}`, 403);
    }
  }
  if (sub === "saidas" && ["PUT", "DELETE"].includes(method) && rid &&
      (await base.saidasNfe(base.poolDb)).has(rid)) {
    throw new ApiError(`Esta saída é a baixa de uma NF-e de venda: alterar ou excluir ${fim}`, 403);
  }
  if (sub === "devolucoes" && method === "POST" &&
      (await base.saidasNfe(base.poolDb)).has(Math.trunc(num(body.saida_id)))) {
    throw new ApiError(`Esta saída é a baixa de uma NF-e de venda: devolução ${fim}`, 403);
  }
  return body;
}

// Retorna {tratado, valor} ou {tratado, arquivo:{buffer,nome,contentType}}.
async function rotaEstoque(method0, sub0, body0, queryParams0, quem, ip, usuario) {
  const method = String(method0 || "").toUpperCase();
  const partes = String(sub0 || "").replace(/^\/+|\/+$/g, "").split("/");
  if (partes[0] !== "estoque") return nao();
  let body = asMap(body0);
  const query = asMap(queryParams0);
  const sub = partes[1] || "painel";
  const rid = partes[2] && digitos(partes[2]) ? Number(partes[2]) : null;
  const acao = partes[2] || "";
  // Operacional com aba estoque = operador do Java; master/admin = financeiro.
  const papel = usuario && ["admin", "master"].includes(usuario.tipo) ? "admin" : "operador";

  if (sub === "painel") return ok(await core.painel());
  if (sub === "opcoes") return ok(await core.opcoes());
  if (sub === "projeto" && partes.length === 4) {
    return ok(await core.saidasLista({ projeto: `${partes[2]}:${partes[3]}` }, false));
  }
  if (sub === "destinos") {
    if (method === "PUT") await core.vincularDestinos(body, quem, ip);
    return ok(await core.destinosLista());
  }
  if (sub === "pessoas" && method === "GET") return ok(await core.pessoasAtivas());
  if (sub === "devolucoes-lote" && method === "POST") return ok(await core.devolverLote(body, quem, ip));
  if (sub === "retirada-pdf" && method === "GET") {
    return { tratado: true, arquivo: await cad.retiradaPdf(query.ids || "") };
  }
  if (sub === "devolucoes") {
    if (papel === "operador") await travaOperador(sub, method, rid, body);
    if (method === "POST") return ok({ id: await core.devolver(body, quem, ip) });
    if (method === "DELETE" && rid) { await core.excluirDevolucao(rid, quem, ip); return ok({ ok: true }); }
    throw new ApiError("Use POST para devolver.", 405);
  }
  if (sub === "reposicao") return ok(await core.reposicao());
  // Necessidade de compra / checklist de reposição (mesma fonte da reposição).
  if (sub === "checklist" || sub === "necessidade-compra") {
    const r = await core.reposicao();
    return ok({ itens: r.comprar, total: r.total, regras: r.regras,
      checklist: r.comprar.map((i) => ({ item_id: i.id, nome: i.nome, codigo: i.codigo,
        saldo: i.saldo, minimo: i.minimo, comprar: i.comprar, conferido: false })) });
  }
  if (sub === "minmax" && method === "PUT") return ok(await core.aplicarMinmax(body, quem, ip));
  if (sub === "contagem" && method === "POST") return ok(await core.contagem(body, quem, ip));
  if (sub === "conciliacao") return ok(await core.conciliacao(query));
  if (sub === "importar" && method === "POST") {
    if (papel !== "admin") throw new ApiError("Importar planilha de estoque é com o financeiro (administrador).", 403);
    return ok(await core.importarEstoque(body, quem, ip));
  }
  if (sub === "importar-planilha") {
    if (papel !== "admin") throw new ApiError("Adicionar planilha de estoque atualizada é com o financeiro (administrador).", 403);
    if (method === "POST" && acao === "previa") return ok(await core.previaPlanilhaEstoque(body));
    if (method === "POST" && !acao) return ok(await core.importarPlanilhaEstoque(body, quem, ip));
    throw new ApiError("Use POST para a prévia ou para importar a planilha.", 405);
  }
  if (sub === "busca") {
    const busca = s(query.busca || query.q || body.busca);
    const itens = (await core.itensLista({ busca })).slice(0, 100);
    return ok({ busca, itens });
  }
  if (sub === "lote-saidas" && method === "POST") return ok(await core.loteSaidas(body, quem, ip));
  if (sub === "lote-entradas" && method === "POST") {
    // Compra digitada = registrarNf origem manual (Estoque.loteEntradas).
    const itens = asList(body.itens);
    const linhas = itens.map((i) => ({ acao: "item", item_id: i.item_id, qtd: i.qtd,
      preco_unit: i.preco_unit, tipo: i.tipo }));
    const conta = truthy(body.conta_pagar)
      ? { modo: "criar", parcelas: [{ vencimento: body.vencimento, valor: null }] }
      : { modo: s(body.conta_modo) || "nenhuma" };
    const r = await fin.registrarNf({
      data: body.data, fornecedor: body.fornecedor, numero: body.nf, nf: body.nf,
      empresa: body.empresa, origem: "manual", linhas, conta,
      liberacao: body.liberacao || (body.motivo ? { motivo: body.motivo } : null),
      pedido_id: body.pedido_id,
    }, quem, ip);
    return ok(r);
  }

  // ---- controle financeiro do estoque
  if (sub === "nf" && method === "POST" && acao === "ler") return ok(await fin.lerNota(body));
  if (sub === "nf" && acao === "fila") {
    if (partes.length > 3 && method === "POST") {
      return ok(await fin.lerRecebida(idDaRota(partes[3], "Nota não encontrada.")));
    }
    return ok(await fin.filaNotas());
  }
  if (sub === "nf" && method === "POST" && acao === "lancar") {
    const modo = s(asMap(body.conta).modo) || "nenhuma";
    if (papel === "operador" && !truthy(body.recebida_id) && modo !== "nenhuma") {
      throw new ApiError("Conta a pagar é com o financeiro: lance a nota com “Deixar para depois”.", 403);
    }
    return ok(await fin.registrarNf(body, quem, ip));
  }
  if (sub === "teto") return ok(await fin.teto(query));
  if (sub === "perdas" && method === "POST") return ok(await fin.registrarPerda(body, quem, ip));
  if (sub === "liberacoes") {
    if (method === "POST") return ok(await fin.pedirLiberacao(body, quem, ip));
    if (method === "PUT" && rid) return ok(await fin.decidirLiberacao(rid, body, quem, ip));
    return ok(await fin.liberacoes(query));
  }
  if (sub === "controle") {
    if (method === "PUT" && acao === "config") return ok(await fin.salvarConfig(body, quem, ip));
    return ok(await fin.controlePainel(query));
  }
  if (sub === "pendencias") {
    if (method === "POST" && acao === "resolver") return ok(await fin.resolverPendencia(body, quem, ip));
    return ok(await fin.pendencias());
  }

  // ---- produtos, patrimônio, ABC
  if (sub === "produtos" && rid && method === "GET") {
    const detalhe = await core.produtoDetalhe(rid);
    detalhe.historico = await base.historicoItem(base.poolDb, rid);
    return ok(detalhe);
  }
  if (sub === "itens" && rid && acao === String(rid) && partes[3] === "historico") {
    return ok(await base.historicoItem(base.poolDb, rid));
  }
  if (sub === "patrimonio") {
    if (acao === "sugestoes" && method === "GET") return ok(await core.patrimonioSugestoes());
    if (acao === "mover" && method === "POST") return ok(await core.patrimonioMover(body, quem, ip));
    if (method === "GET") return ok(await core.patrimonioLista());
  }
  if (sub === "abc" && method === "GET") return ok(await core.curvaAbc(query));

  // ---- fornecedores
  if (sub === "fornecedores") {
    if (acao === "nomes") {
      return ok(method === "PUT" ? await cad.fornecedoresLigar(body, quem, ip)
        : await cad.fornecedoresNomes());
    }
    if (method === "POST") return ok(await cad.fornecedorSalvar(body, null, quem, ip));
    if (method === "PUT" && rid) { await cad.fornecedorSalvar(body, rid, quem, ip); return ok({ ok: true }); }
    if (method === "DELETE" && rid) { await cad.fornecedorExcluir(rid, quem, ip); return ok({ ok: true }); }
    if (rid) return ok(await cad.fornecedorDetalhe(rid));
    return ok(await cad.fornecedoresListar(query));
  }

  // ---- pedidos de compra (= solicitações de materiais)
  if (sub === "pedidos" || sub === "solicitacoes") {
    const passo = partes[3] || "";
    if (rid && passo === "pdf") return { tratado: true, arquivo: await cad.pedidoPdf(rid) };
    if (rid && method === "POST" && passo) {
      return ok(await cad.pedidoMudar(rid, passo, papel, quem, ip));
    }
    if (method === "POST") return ok(await cad.pedidoCriar(body, quem, ip));
    if (method === "PUT" && rid) { await cad.pedidoAlterar(rid, body, quem, ip); return ok({ ok: true }); }
    if (method === "DELETE" && rid) { await cad.pedidoExcluir(rid, quem, ip); return ok({ ok: true }); }
    return ok(rid ? await cad.pedidoObter(rid) : await cad.pedidosListar());
  }

  if (papel === "operador") body = await travaOperador(sub, method, rid, body);
  switch (sub) {
    case "itens":
      if (method === "POST") return ok({ id: await core.salvarItem(body, null, quem, ip) });
      if (method === "PUT" && rid) { await core.salvarItem(body, rid, quem, ip); return ok({ ok: true }); }
      if (method === "DELETE" && rid) { await core.excluirItem(rid, quem, ip); return ok({ ok: true }); }
      if (rid && method === "GET") {
        const detalhe = await core.produtoDetalhe(rid);
        detalhe.historico = await base.historicoItem(base.poolDb, rid);
        return ok(detalhe);
      }
      return ok(await core.itensLista(query));
    case "entradas":
      if (method === "POST") return ok({ id: await core.salvarEntrada(body, null, quem, ip) });
      if (method === "PUT" && rid) { await core.salvarEntrada(body, rid, quem, ip); return ok({ ok: true }); }
      if (method === "DELETE" && rid) { await core.excluirEntrada(rid, quem, ip); return ok({ ok: true }); }
      return ok(await core.entradasLista(query));
    case "saidas":
      if (method === "POST") return ok({ id: await core.salvarSaida(body, null, quem, ip) });
      if (method === "PUT" && rid) { await core.salvarSaida(body, rid, quem, ip); return ok({ ok: true }); }
      if (method === "DELETE" && rid) { await core.excluirSaida(rid, quem, ip); return ok({ ok: true }); }
      return ok(await core.saidasLista(query, true));
    case "centros":
      if (method === "POST") return ok({ id: await core.salvarCentro(body, null, quem, ip) });
      if (method === "PUT" && rid) { await core.salvarCentro(body, rid, quem, ip); return ok({ ok: true }); }
      return ok((await core.opcoes()).centros);
    default:
      throw new ApiError("Rota do Estoque não encontrada.", 404);
  }
}

module.exports = { rotaEstoque, travaOperador };
