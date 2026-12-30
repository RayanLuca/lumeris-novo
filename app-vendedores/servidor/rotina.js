"use strict";
// Rotina do vendedor: tarefas, clientes parados, ficha e "cliente fechou". Tudo é gravado no CRM pelas rotas do ERP.
// A venda não é registrada aqui: o gestor recebe o aviso, confere e registra no ERP.
const { ErroApp } = require("./erp");
const R = require("./orcamento");

const DIAS_PARADO = 15;
const ETAPAS = { LEAD: "Lead", PROPOSTA: "Proposta enviada", VISITA: "Visita técnica", NEGOCIACAO: "Negociação", NEGOCIACAO_FUTURA: "Negociação futura", GANHO: "Venda registrada", PERDIDO: "Perdido" };
const CONVERSAS = ["WhatsApp", "Ligação", "Visita", "Nota"];
const FECHOU = "Cliente fechou (app de vendedores)", ACOMPANHAR = "Acompanhar com o gestor o registro da venda";

const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
function dataFutura(v) {
  const d = String(v || "");
  if (!dataValida(d)) throw new ErroApp("Escolha a data.");
  if (d < R.hoje()) throw new ErroApp("Escolha uma data de hoje em diante.");
  return d;
}
const itemPublico = (o) => {
  const data = o.proxima_data ? String(o.proxima_data).slice(0, 10) : "", dias = R.num(o.dias_etapa);
  return { ...R.opPublica(o), etapa_nome: ETAPAS[o.etapa] || o.etapa, tarefa: R.txt(o.proxima_acao, 160), data, dias_etapa: dias, sem_acao: !R.num(o.tarefas_abertas),
    // retorno marcado para a frente tira o cliente dos parados
    parado: !R.num(o.tarefas_abertas) || (dias >= DIAS_PARADO && !data) };
};
/** As oportunidades abertas do próprio vendedor (o gestor vê todas no ERP; aqui, só as dele). */
async function rotina(chamar, nome) {
  const eu = R.chave(nome), ops = await chamar("GET", "crm/oportunidades");
  const meus = ops.filter((o) => R.chave(o.vendedor) === eu), comFone = (o) => ({ ...itemPublico(o), telefone: R.fone(o.telefone) }), fechada = (o) => R.FECHADAS.includes(o.etapa);
  // os encerrados só entram na busca, para ninguém cadastrar de novo quem já foi atendido
  return { hoje: R.hoje(), clientes: meus.filter((o) => !fechada(o)).map(comFone), encerrados: meus.filter(fechada).map(comFone) };
}

async function aberta(chamar, id) {
  const o = await chamar("GET", `crm/oportunidades/${id}`);   // o ERP recusa a de outro vendedor
  if (R.FECHADAS.includes(o.etapa)) throw new ErroApp("Esta oportunidade já foi encerrada no CRM.");
  return o;
}
const br = (d) => { const t = String(d || "").slice(0, 10); return t ? `${t.slice(8, 10)}/${t.slice(5, 7)}` : ""; };
const visitaAberta = (o) => (o.visita && ["NOVA", "MARCADA"].includes(o.visita.situacao) ? o.visita : null);
function visitaPublica(o) {
  const v = o.visita;
  if (!v || v.situacao === "CANCELADA") return null;
  const aberta = !!visitaAberta(o);
  return { aberta, texto: R.txt(aberta ? v.pedido : v.resultado, 2000),
    situacao: !aberta ? `Visita técnica concluída em ${br(v.concluida_em)}` : v.situacao === "MARCADA" ? `Visita marcada para ${br(v.data_visita)}${v.hora ? ` às ${v.hora}` : ""}` : `Com a instalação desde ${br(v.pedido_em)}` };
}
async function ficha(chamar, id) {
  const [o, ats] = await Promise.all([chamar("GET", `crm/oportunidades/${id}`), chamar("GET", `crm/oportunidades/${id}/atividades`)]);
  const fechou = ats.find((a) => String(a.descricao || "").startsWith(FECHOU));
  return {
    ...itemPublico(o), telefone: R.fone(o.telefone), mensagem: R.txt(o.mensagem_whatsapp, 1000), tipo: o.tipo, encerrada: R.FECHADAS.includes(o.etapa), visita: visitaPublica(o),
    fechou_em: fechou ? String(fechou.criado_em || fechou.data || "").slice(0, 10) : "",
    tarefas: ats.filter((a) => !a.feito_em).sort((a, b) => String(a.data || "9").localeCompare(String(b.data || "9")))
      .map((a) => ({ id: a.id, texto: R.txt(a.descricao, 300), data: String(a.data || "").slice(0, 10), hora: R.txt(a.hora, 5) })),
    historico: ats.filter((a) => a.feito_em).sort((a, b) => String(b.feito_em).localeCompare(String(a.feito_em)) || b.id - a.id).slice(0, 15)
      .map((a) => ({ tipo: R.txt(a.tipo, 30), texto: R.txt(a.descricao, 600), quando: String(a.feito_em).slice(0, 10), por: R.txt(a.responsavel || a.criado_por, 60) })),
  };
}
async function tarefa(chamar, id, d) {
  const o = await aberta(chamar, id), a = (await chamar("GET", `crm/oportunidades/${o.id}/atividades`)).find((x) => Number(x.id) === Number(d.tarefa_id));
  if (!a) throw new ErroApp("Tarefa não encontrada neste cliente.", 404);
  if (a.feito_em) throw new ErroApp("Esta tarefa já foi concluída.", 409);
  await chamar("PUT", `crm/atividades/${a.id}`, d.data ? { data: dataFutura(d.data) } : {});
}
async function agendar(chamar, id, d) {
  const data = dataFutura(d.data), descricao = R.txt(d.texto, 300) || "Retornar ao cliente", o = await aberta(chamar, id);
  await chamar("POST", `crm/oportunidades/${o.id}/atividades`, { tipo: "Tarefa", tarefa: true, data, descricao });
}
async function anotar(chamar, id, d) {
  const descricao = R.txt(d.texto, 1500);
  if (!descricao) throw new ErroApp("Escreva a anotação.");
  const o = await aberta(chamar, id);
  await chamar("POST", `crm/oportunidades/${o.id}/atividades`, { tipo: CONVERSAS.includes(d.tipo) ? d.tipo : "Nota", descricao });
}
/** Depois do WhatsApp: guarda o que ficou combinado e, se houver, a próxima ação. */
async function combinado(chamar, id, d) {
  const descricao = R.txt(d.texto, 1500), acao = R.txt(d.proxima, 300), data = acao ? dataFutura(d.data) : "";
  if (!descricao && !acao) throw new ErroApp("Escreva o que ficou combinado ou a próxima ação.");
  const o = await aberta(chamar, id), avisos = [];
  if (descricao) await chamar("POST", `crm/oportunidades/${o.id}/atividades`, { tipo: "WhatsApp", descricao });
  const marcar = () => chamar("POST", `crm/oportunidades/${o.id}/atividades`, { tipo: "Tarefa", tarefa: true, data, descricao: acao });
  // com a conversa já guardada, uma falha aqui vira aviso: tentar tudo de novo repetiria a conversa
  if (acao && descricao) await R.tentar(avisos, "A conversa foi guardada, mas a próxima ação não foi marcada.", marcar);
  else if (acao) await marcar();
  return avisos;
}
async function perder(chamar, id, d) {
  const motivo = R.txt(d.motivo, 200);
  if (!motivo) throw new ErroApp("Informe o motivo.");
  const o = await aberta(chamar, id);
  await chamar("PUT", `crm/oportunidades/${o.id}`, { etapa: "PERDIDO", motivo_perda: motivo });
}
/** Pedido de visita técnica: o ERP confere os campos, muda a etapa e avisa a instalação. */
async function visita(chamar, id, d) {
  const pedido = R.txt(d.pedido, 2000), endereco = R.txt(d.endereco, 300);
  if (!pedido) throw new ErroApp("Descreva o que precisa ser visto.");
  if (!endereco) throw new ErroApp("Informe o endereço da visita.");
  const data = d.data ? dataFutura(d.data) : "", o = await aberta(chamar, id);
  if (visitaAberta(o)) throw new ErroApp("Este cliente já tem uma visita com a instalação.", 409);
  await chamar("PUT", `crm/oportunidades/${o.id}`, { etapa: "VISITA", visita: { pedido, endereco, data_desejada: data } });
}
async function desmarcar(chamar, id, d) {
  const motivo = R.txt(d.motivo, 500);
  if (!motivo) throw new ErroApp("Informe o motivo.");
  const o = await aberta(chamar, id), v = visitaAberta(o);
  if (!v) throw new ErroApp("Este cliente não tem visita em aberto.", 409);
  await chamar("PUT", `crm/oportunidades/${o.id}`, { etapa: v.etapa_origem || "LEAD", cancelar_visita: motivo });
}
async function fechar(chamar, id, d, quem) {
  const valor = R.r2(R.num(d.valor));
  if (!(valor > 0)) throw new ErroApp("Informe o valor combinado.");
  // uma ou mais formas; `forma` sozinha é a do app antigo, que ainda pode estar aberto em algum celular
  const nomes = { ...R.FORMAS, ...R.PARTES }, formas = [...new Set(Array.isArray(d.formas) ? d.formas : [d.forma])];
  if (!formas.length || !formas.every((x) => Object.prototype.hasOwnProperty.call(nomes, x))) throw new ErroApp("Escolha a forma de pagamento.");
  const o = await aberta(chamar, id), ats = await chamar("GET", `crm/oportunidades/${o.id}/atividades`), avisos = [];
  if (ats.some((a) => String(a.descricao || "").startsWith(FECHOU))) throw new ErroApp("O gestor já foi avisado desta venda.", 409);
  const noCrm = R.num(o.valor_estimado), obs = R.txt(d.obs, 800);
  const texto = [`Valor combinado: ${R.brl(valor)}.`, `Pagamento: ${formas.map((x) => nomes[x]).join(" + ")}.`, Math.abs(noCrm - valor) > 0.009 ? `No CRM está ${noCrm > 0 ? R.brl(noCrm) : "sem valor"}: conferir antes de registrar.` : "", obs ? `Observação: ${obs.replace(/[.!?]+$/, "")}.` : ""].filter(Boolean).join(" ");
  // o aviso vem primeiro: sem ele, nada muda e a pessoa pode tentar de novo
  await R.avisarGestor(chamar, o, `Cliente fechou: ${o.cliente_nome}`, `${o.numero || ""}. ${quem} marcou que o cliente fechou. ${texto} Conferir e registrar a venda no CRM.`);
  await R.tentar(avisos, "A anotação não entrou no CRM.", () => chamar("POST", `crm/oportunidades/${o.id}/atividades`, { tipo: "Nota", descricao: `${FECHOU}. ${texto}` }));
  if (visitaAberta(o)) avisos.push("A visita técnica continua com a instalação: a etapa muda quando ela for concluída ou cancelada.");
  else if (o.etapa !== "NEGOCIACAO") await R.tentar(avisos, "A etapa não mudou no CRM.", () => chamar("PUT", `crm/oportunidades/${o.id}`, { etapa: "NEGOCIACAO" }));
  await R.tentar(avisos, "A tarefa de acompanhamento não foi criada.", () => R.marcarTarefa(chamar, o, avisos, ACOMPANHAR));
  return avisos;
}
const ACOES = { tarefa, agendar, anotar, perder, fechar, visita, desmarcar, combinado };
/** Faz a ação e devolve a ficha atualizada. */
async function agir(chamar, id, acao, d, quem) {
  const avisos = await ACOES[acao](chamar, id, d, quem);
  return { ...await ficha(chamar, id), avisos: avisos || [] };
}
module.exports = { rotina, ficha, agir, ACOES, CONVERSAS };
