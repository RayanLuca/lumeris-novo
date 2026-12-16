"use strict";
// Banco (Fase 5): despacho das rotas banco/* e contas/boleto/*, porte de
// banco/Banco.java:rota/rotaConciliacao/rotaBoleto. A lógica vive em
// banco-contas.js (contas, importação, centros), banco-conciliacao.js
// (conciliação, extrato, fluxo) e banco-api.js (Itaú/Inter, boleto, PDF).
const { ApiError } = require("../core/auth-util");
const { truthy, asMap, idDaRota } = require("./_util");
const contas = require("./banco-contas");
const conc = require("./banco-conciliacao");
const apiBanco = require("./banco-api");
const financeiro = require("./financeiro");

const ok = (valor) => ({ tratado: true, valor });
const nao = () => ({ tratado: false });

// Retorna {tratado, valor} ou {tratado, arquivo:{buffer,nome,contentType}}.
async function rotaBanco(method0, sub, body0, queryParams0, quem, ip) {
  const method = String(method0 || "").toUpperCase();
  const partes = String(sub || "").replace(/^\/+|\/+$/g, "").split("/");
  const body = asMap(body0);
  const query = asMap(queryParams0);

  // contas/boleto/* (Banco.rotaBoleto)
  if (partes[0] === "contas" && partes[1] === "boleto") {
    if (partes.length === 2 && method === "POST") {
      return ok(await apiBanco.emitirBoleto(body, quem, ip));
    }
    if (partes.length === 3 && method === "GET" && partes[2].endsWith(".pdf")) {
      const id = idDaRota(partes[2].slice(0, -4), "Boleto não encontrado.");
      return { tratado: true, arquivo: await apiBanco.boletoPdf(id) };
    }
    if (partes.length === 4 && method === "POST" && partes[3] === "consultar") {
      return ok(await apiBanco.consultarBoleto(idDaRota(partes[2], "Boleto não encontrado."), body, quem, ip));
    }
    if (partes.length === 4 && method === "POST" && partes[3] === "cancelar") {
      return ok(await apiBanco.cancelarBoleto(idDaRota(partes[2], "Boleto não encontrado."), body, quem, ip));
    }
    throw new ApiError("Rota não encontrada.", 404);
  }

  // conciliacao/* legado
  if (partes[0] === "conciliacao") {
    if (partes[1] === "aplicar" && method === "POST") {
      return ok(await conc.conciliarSugestoes(null, quem, ip));
    }
    if (partes[1] === "lancamentos") {
      const { titulos } = await financeiro.titulosConciliados(financeiro.poolDb);
      return ok(titulos.filter((t) => t.origem === "lancamento"));
    }
    if (partes[1] === "extrato" && partes.length === 2) return ok(await conc.extrato(query));
    if (partes[1] === "painel") return ok(await contas.listarContas());
    throw new ApiError("Esta rota foi substituída: use Banco > Conciliação bancária.", 404);
  }

  if (partes[0] !== "banco") return nao();
  const acao = partes[1] || "";

  if (acao === "opcoes") return ok(await contas.opcoes());
  if (acao === "centros-custo") return ok(await contas.centrosCusto(method, partes, body, quem, ip));
  if (acao === "extrato") return ok(await conc.extrato(query));
  if (acao === "fluxo") return ok(await conc.fluxo(query));
  if (acao === "buscar") return ok(await conc.buscarTitulos(query));
  if (acao === "conciliar" && method === "POST") {
    if (!truthy(body.mov_id)) throw new ApiError("Escolha o movimento do extrato.");
    return ok(await conc.conciliar(body.mov_id, body.itens, truthy(body.forcar), quem, ip));
  }
  if (acao === "conciliar-sugestoes" && method === "POST") {
    return ok(await conc.conciliarSugestoes(
      body.conta_id === null || body.conta_id === undefined || body.conta_id === "" ? null : body.conta_id,
      quem, ip));
  }
  if (acao === "desvincular" && method === "POST") {
    return ok(await conc.desvincular(body.mov_id, quem, ip));
  }
  if (acao === "ajustar" && method === "POST") {
    return ok(await financeiro.ajustarTitulo(body.origem, body.ref, body.n, body));
  }
  if (acao === "arquivar" && method === "POST") {
    const flag = "arquivar" in body ? truthy(body.arquivar) : true;
    return ok(await contas.arquivar(body.mov_id, flag));
  }
  if (acao === "novo-lancamento" && method === "POST") {
    return ok(await conc.novoLancamento(body.mov_id, body, quem, ip));
  }
  if (acao === "transferencia" && method === "POST") {
    return ok(await conc.transferencia(body.mov_id, body.conta_destino_id, quem, ip));
  }
  if (acao === "mov" && partes.length === 3 && method === "DELETE") {
    return ok(await contas.excluirMov(idDaRota(partes[2], "Movimentação não encontrada."), quem, ip));
  }
  if (acao === "importacao" && partes.length === 3 && method === "DELETE") {
    return ok(await contas.desfazerImportacao(idDaRota(partes[2]), quem, ip));
  }

  if (acao === "contas") {
    if (partes.length === 2) {
      if (method === "POST") return ok(await contas.salvarConta(body, null));
      return ok(await contas.listarContas());
    }
    const cid = idDaRota(partes[2], "Conta financeira não encontrada.");
    if (partes.length === 3) {
      if (method === "PUT") return ok(await contas.salvarConta(body, cid));
      if (method === "DELETE") return ok(await contas.excluirContaFin(cid));
      return ok(await contas.conta(cid));
    }
    const sub2 = partes[3];
    if (sub2 === "api") {
      if (partes.length === 5 && partes[4] === "buscar" && method === "POST") {
        return ok(await apiBanco.sincronizar(cid, quem, ip));
      }
      if (partes.length === 4 && method === "PUT") {
        return ok(await apiBanco.salvarIntegracao(cid, body, quem, ip));
      }
      if (partes.length === 4) return ok(await apiBanco.integracao(cid));
    }
    if (sub2 === "importar" && method === "POST") return ok(await contas.importarArquivo(cid, body));
    if (sub2 === "importacoes") return ok(await contas.importacoes(cid));
    if (sub2 === "conciliacao") return ok(await conc.telaConciliacao(cid, query));
    if ((sub2 === "deposito" || sub2 === "retirada") && method === "POST") {
      return ok(await contas.depositoRetirada(cid, sub2, body));
    }
    if (sub2 === "ajustar-saldo" && method === "POST") {
      return ok(await contas.ajustarSaldo(cid, body.saldo, quem, ip));
    }
    if (sub2 === "movimentacao" && method === "POST") return ok(await contas.movManual(cid, body));
  }

  throw new ApiError("Rota do Banco não encontrada.", 404);
}

module.exports = { rotaBanco };
