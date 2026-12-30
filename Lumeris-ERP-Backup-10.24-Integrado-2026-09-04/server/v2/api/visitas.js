"use strict";
// Visita técnica (30/12/2026): o vendedor pede no CRM, a Instalação trata em Instalação › Visitas técnicas e, ao
// concluir, o cliente vai para Negociação e o vendedor recebe o aviso e a tarefa.
// A Instalação não vê valor, custo nem margem: a lista e a ficha saem daqui, campo a campo.
const { all, one, transacao } = require("../core/database");
const { parseDate, hojeIso } = require("./_util");
const { chaveNome } = require("./comercial");
const { ApiError } = require("../core/auth-util");
const crm = () => require("./crm").interno;   // crm.js também usa este módulo

const ABERTAS = "('NOVA','MARCADA')";
const texto = (v, max) => { const t = v === null || v === undefined ? "" : String(v).trim(); return t === "" ? null : t.slice(0, max); };
const dataOpcional = (v, nome) => {
  if (texto(v, 40) === null) return null;
  const d = parseDate(v);
  if (!d) throw new ApiError(`${nome} inválida.`);
  return d;
};
const br = (d) => (d ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : "");

const aberta = (tx, oportId) => tx.one(`SELECT * FROM crm_visitas WHERE oportunidade_id=$1 AND situacao IN ${ABERTAS} FOR UPDATE`, [oportId]);

async function pedir(tx, ctx, quem, ip, o, d) {
  const p = d && typeof d === "object" ? d : {};
  const pedido = texto(p.pedido, 2000), endereco = texto(p.endereco, 300);
  if (!pedido) throw new ApiError("Descreva o que precisa ser visto na visita técnica.");
  if (!endereco) throw new ApiError("Informe o endereço da visita técnica.");
  const { agoraIso, historico, registrarTrilha } = crm();
  const desejada = dataOpcional(p.data_desejada, "Data desejada");
  const v = await tx.one(
    "INSERT INTO crm_visitas (oportunidade_id, pedido, endereco, data_desejada, etapa_origem, pedido_por, pedido_por_id, pedido_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
    [o.id, pedido, endereco, desejada, o.etapa, ctx.lancador, ctx.usuario ? ctx.usuario.id : null, agoraIso()]);
  await historico(tx, ctx, o.id, "Visita técnica", `Pedido para a instalação: ${pedido} Endereço: ${endereco}.`);
  await registrarTrilha(tx, quem, ip, "criar", "crm_visitas", v.id, null, v);
}

async function cancelar(tx, ctx, quem, ip, v, motivo) {
  const { agoraIso, historico, registrarTrilha } = crm();
  await tx.query("UPDATE crm_visitas SET situacao='CANCELADA', motivo_cancelamento=$1, cancelada_por=$2, cancelada_em=$3 WHERE id=$4",
    [motivo, ctx.lancador, agoraIso(), v.id]);
  await historico(tx, ctx, v.oportunidade_id, "Visita técnica", `Visita cancelada: ${motivo}`);
  await registrarTrilha(tx, quem, ip, "alterar", "crm_visitas", v.id, v, await tx.one("SELECT * FROM crm_visitas WHERE id=$1", [v.id]));
}

/** Regra da coluna Visita técnica, na mesma transação da troca de etapa. */
async function aoMudarEtapa(tx, ctx, quem, ip, antes, etapa, corpo, motivoPerda) {
  const v = await aberta(tx, antes.id);
  if (etapa === "VISITA") { if (!v) await pedir(tx, ctx, quem, ip, antes, corpo.visita); return; }
  if (!v) return;
  const motivo = etapa === "PERDIDO" ? texto(motivoPerda, 500) : texto(corpo.cancelar_visita, 500);
  if (!motivo) throw new ApiError("A visita técnica está com a instalação. Espere a conclusão ou cancele a visita com o motivo.");
  await cancelar(tx, ctx, quem, ip, v, motivo);
}
async function impedirVenda(tx, oportId) {
  if (await aberta(tx, oportId)) throw new ApiError("Há uma visita técnica em aberto. Espere a conclusão ou cancele a visita antes de registrar a venda.");
}

/** Última visita de cada oportunidade, para o card e a página do CRM. */
async function resumos(db) {
  const m = new Map();
  for (const r of await db.all("SELECT DISTINCT ON (oportunidade_id) id, oportunidade_id, situacao, pedido, endereco, data_desejada, etapa_origem, pedido_por, " +
    "pedido_em, data_visita, hora, equipe, resultado, concluida_por, concluida_em, motivo_cancelamento FROM crm_visitas ORDER BY oportunidade_id, id DESC")) m.set(Number(r.oportunidade_id), r);
  return m;
}

// ------------------------------------------------------------------ tela da Instalação
const CAMPOS = "v.id, v.oportunidade_id, v.situacao, v.pedido, v.endereco, v.data_desejada, v.pedido_por, v.pedido_em, v.data_visita, v.hora, v.equipe, " +
  "v.resultado, v.tratado_por, v.concluida_por, v.concluida_em, o.cliente_nome, o.telefone, o.cidade, o.tipo, o.modulos, o.potencia_kwp, o.vendedor, o.numero, " +
  "(SELECT COUNT(*) FROM crm_anexos a WHERE a.oportunidade_id=o.id AND a.categoria='foto') AS fotos";
const JUNTO = "FROM crm_visitas v JOIN crm_oportunidades o ON o.id=v.oportunidade_id";

async function listar() {
  const [abertas, feitas] = await Promise.all([
    all(`SELECT ${CAMPOS} ${JUNTO} WHERE v.situacao IN ${ABERTAS} ORDER BY v.situacao DESC, COALESCE(v.data_visita, v.data_desejada, '9999'), v.id`),
    all(`SELECT ${CAMPOS} ${JUNTO} WHERE v.situacao='CONCLUIDA' ORDER BY v.concluida_em DESC LIMIT 100`),
  ]);
  return { abertas, concluidas: feitas };
}
async function obter(id) {
  const v = await one(`SELECT ${CAMPOS} ${JUNTO} WHERE v.id=$1`, [id]);
  if (!v) throw new ApiError("Visita não encontrada.", 404);
  v.arquivos = await all("SELECT id, nome, criado_por, criado_em FROM crm_anexos WHERE oportunidade_id=$1 AND categoria='foto' ORDER BY id DESC", [v.oportunidade_id]);
  return v;
}

// quem fala com o cliente depois da visita: o vendedor da oportunidade; sem login dele, quem pediu a visita
async function responsavel(db, vendedor, pedidoPor, pedidoPorId) {
  const logins = await db.all("SELECT id, nome FROM acesso_usuarios WHERE bloqueado=0 ORDER BY id");
  const achar = (n) => (n ? logins.find((l) => chaveNome(l.nome) === chaveNome(n)) : null);
  const l = achar(vendedor) || logins.find((x) => pedidoPorId !== null && Number(x.id) === Number(pedidoPorId)) || achar(pedidoPor);
  return l ? { id: Number(l.id), nome: l.nome } : { id: null, nome: vendedor || pedidoPor || null };
}

async function tratar(ctx, quem, ip, id, corpo) {
  const { agoraIso, historico, registrarTrilha, horaAgenda, linha } = crm();
  // a oportunidade é travada antes da visita, na mesma ordem da troca de etapa
  const base = await one("SELECT oportunidade_id FROM crm_visitas WHERE id=$1", [id]);
  if (!base) throw new ApiError("Visita não encontrada.", 404);
  await transacao(async (tx) => {
    const o = await tx.one("SELECT * FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [base.oportunidade_id]);
    const v = await tx.one("SELECT * FROM crm_visitas WHERE id=$1 FOR UPDATE", [id]);
    if (!o || !["NOVA", "MARCADA"].includes(v.situacao)) throw new ApiError("Esta visita já foi encerrada. Atualize a lista.", 409);
    const data = dataOpcional(corpo.data_visita, "Data da visita"), equipe = texto(corpo.equipe, 200), resultado = texto(corpo.resultado, 4000);
    const hora = texto(corpo.hora, 10) === null ? null : horaAgenda(corpo.hora, "Horário");
    if (corpo.concluir) {
      if (!data) throw new ApiError("Informe a data da visita.");
      if (data > hojeIso()) throw new ApiError("A data da visita ainda não chegou. Para concluir, informe o dia em que ela foi feita.");
      if (!equipe) throw new ApiError("Informe quem fez a visita.");
      if (!resultado) throw new ApiError("Escreva o resultado da visita.");
    }
    const ag = agoraIso(), situacao = corpo.concluir ? "CONCLUIDA" : data && equipe ? "MARCADA" : "NOVA";
    await tx.query("UPDATE crm_visitas SET data_visita=$1, hora=$2, equipe=$3, resultado=$4, situacao=$5, tratado_por=$6, tratado_em=$7, " +
      "concluida_por=$8, concluida_em=$9 WHERE id=$10",
    [data, hora, equipe, resultado, situacao, ctx.lancador, ag, corpo.concluir ? ctx.lancador : null, corpo.concluir ? ag : null, id]);
    if (!corpo.concluir && situacao === "MARCADA" && (data !== v.data_visita || equipe !== v.equipe || hora !== v.hora)) {
      await historico(tx, ctx, o.id, "Visita técnica", `Visita marcada para ${br(data)}${hora ? ` às ${hora}` : ""}, com ${equipe}.`);
    }
    if (corpo.concluir) {
      await historico(tx, ctx, o.id, "Visita técnica", `Visita feita em ${br(data)} por ${equipe}. Resultado: ${resultado}`);
      if (o.etapa === "VISITA") {
        await tx.query("UPDATE crm_oportunidades SET etapa='NEGOCIACAO', etapa_desde=$1, atualizado_em=$1 WHERE id=$2", [ag, o.id]);
        await historico(tx, ctx, o.id, "Etapa", "Visita técnica → Negociação");
        await registrarTrilha(tx, quem, ip, "alterar", "crm_oportunidades", o.id, o, await linha(tx, "crm_oportunidades", o.id));
      }
      const r = await responsavel(tx, o.vendedor, v.pedido_por, v.pedido_por_id);
      await tx.query("INSERT INTO crm_atividades (oportunidade_id, tipo, descricao, data, responsavel, responsavel_id, agendada, criado_por, criado_em) " +
        "VALUES ($1,'Tarefa','Visita técnica concluída: falar com o cliente',$2,$3,$4,1,$5,$6)", [o.id, hojeIso(), r.nome, r.id, ctx.lancador, ag]);
    }
    await registrarTrilha(tx, quem, ip, "alterar", "crm_visitas", id, v, await tx.one("SELECT * FROM crm_visitas WHERE id=$1", [id]));
  });
  return obter(id);
}

// ------------------------------------------------------------------ pop-ups
const trataVisitas = (u) => !u || u.tipo === "admin" || u.tipo === "master" || (u.abas || []).includes("visitas");
/** O que precisa aparecer na tela deste usuário: visitas novas (Instalação) e as concluídas dos clientes dele. */
async function avisos(ctx) {
  const u = ctx.usuario, out = { instalacao: [], vendedor: [] };
  if (trataVisitas(u)) out.instalacao = await all(`SELECT v.id, v.pedido, v.pedido_por, v.pedido_em, o.cliente_nome, o.cidade ${JUNTO} WHERE v.situacao='NOVA' ORDER BY v.id`);
  if (!u) return out;
  for (const v of await all(`SELECT v.id, v.oportunidade_id, v.resultado, v.concluida_por, v.concluida_em, v.pedido_por, v.pedido_por_id, o.cliente_nome, o.vendedor ${JUNTO} ` +
    "WHERE v.situacao='CONCLUIDA' AND v.vendedor_viu_em IS NULL ORDER BY v.id")) {
    const r = await responsavel({ all }, v.vendedor, v.pedido_por, v.pedido_por_id);
    if (r.id === Number(u.id)) out.vendedor.push({ id: v.id, oportunidade_id: v.oportunidade_id, cliente_nome: v.cliente_nome, resultado: v.resultado, concluida_por: v.concluida_por });
  }
  return out;
}
async function visto(ctx, id) {
  const a = await avisos(ctx);
  if (!a.vendedor.some((v) => Number(v.id) === id)) throw new ApiError("Este aviso não é seu ou já foi visto.", 404);
  await transacao((tx) => tx.query("UPDATE crm_visitas SET vendedor_viu_em=$1 WHERE id=$2", [crm().agoraIso(), id]));
  return { ok: true };
}

async function rotaVisitas(method, partes, corpo, ctx, quem, ip) {
  const [, p1 = "", acao = "", p3 = ""] = partes, id = /^\d+$/.test(p1) ? Number(p1) : null, n = partes.length;
  if (method === "GET" && n === 1) return { valor: await listar() };
  if (method === "GET" && p1 === "avisos" && n === 2) return { valor: await avisos(ctx) };
  if (id === null) return null;
  if (n === 2 && method === "GET") return { valor: await obter(id) };
  if (n === 2 && method === "PUT") return { valor: await tratar(ctx, quem, ip, id, corpo) };
  if (acao === "visto" && n === 3 && method === "PUT") return { valor: await visto(ctx, id) };
  if (acao === "fotos" && n === 3 && method === "POST") {
    const v = await obter(id);
    if (!["NOVA", "MARCADA"].includes(v.situacao)) throw new ApiError("Esta visita já foi encerrada.", 409);
    return { valor: await crm().anexar(ctx, quem, ip, v.oportunidade_id, { categoria: "foto", nome: corpo.nome, base64: corpo.base64 }) };
  }
  if (acao === "fotos" && n === 4 && method === "GET") {
    const v = await obter(id);
    if (!v.arquivos.some((a) => String(a.id) === p3)) throw new ApiError("Arquivo não encontrado.", 404);
    return { arquivo: await crm().baixarAnexo(Number(p3)) };
  }
  return null;
}
module.exports = { rotaVisitas, aoMudarEtapa, impedirVenda, resumos };
