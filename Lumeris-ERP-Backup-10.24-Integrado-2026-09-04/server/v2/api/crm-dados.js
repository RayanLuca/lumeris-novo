"use strict";
// CRM › Dados (30/12/2026): busca única (nome, telefone, CPF/CNPJ, código), aviso de negociação repetida,
// cadastro do cliente completado pelo que o vendedor digita e a mensagem pronta do WhatsApp.
// Só completa campo vazio do cadastro: o que já está preenchido não muda.
const { all } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { filtraBusca } = require("../../core/busca");
const { chaveNome } = require("./comercial");
const { casaCodigo } = require("./cliente-codigo");
const { cpfOk, cnpjOk } = require("./fiscal-regras");
const codigoComercial = (v) => require("./projeto-codigo").extrairCodigoProjeto(v, "").codigo;

const t = (v) => String(v ?? "").trim();
const dig = (v) => t(v).replace(/\D/g, "");
const mapa = (v) => { try { const x = typeof v === "string" ? JSON.parse(v || "{}") : v; return x && typeof x === "object" && !Array.isArray(x) ? x : {}; } catch { return null; } };
/** Só o DDD e o número, sem o 55 do país; vazio quando não dá um telefone brasileiro. */
function fone(v) {
  let d = dig(v).replace(/^0+/, "");
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  return d.length === 10 || d.length === 11 ? d : "";
}
// celular antigo sem o 9 e novo com o 9 são o mesmo número
const chaveFone = (v) => { const f = fone(v); return f && f.slice(0, 2) + f.slice(-8); };
const ABERTA = (o) => !["GANHO", "PERDIDO"].includes(o.etapa);

async function cadastros() {
  return (await all("SELECT id, nome, cpf_cnpj, dados, codigo_lumeris FROM fiscal_tomadores ORDER BY nome")).map((r) => {
    const d = mapa(r.dados) || {};
    return { id: Number(r.id), nome: r.nome, cpf_cnpj: r.cpf_cnpj || "", codigo: r.codigo_lumeris || "", codigo_antigo: d.codigo_cliente || "",
      telefone: t(d.telefone), email: t(d.email), cidade: t(d.municipio) || t(d.cidade) };
  });
}
/** O que esta pessoa pode saber de cada negociação aberta: a dela, inteira; a dos outros, só o nome do vendedor. */
function publica(o, vejo, nomesEtapa) {
  if (!vejo) return { outro: true, vendedor: t(o.vendedor) || "outro vendedor" };
  return { id: Number(o.id), codigo: codigoComercial(o.numero) || t(o.numero), cliente_nome: o.cliente_nome, etapa: nomesEtapa[o.etapa] || o.etapa, vendedor: t(o.vendedor) };
}
const semRepetir = (l) => l.filter((x, i) => !x.outro || l.findIndex((y) => y.outro && y.vendedor === x.vendedor) === i);
const abertas = async () => (await all("SELECT id, numero, cliente_id, cliente_nome, cpf_cnpj, telefone, etapa, vendedor FROM crm_oportunidades ORDER BY id DESC")).filter(ABERTA);

/** Clientes do cadastro que combinam com o que foi digitado, com a negociação aberta de cada um. */
async function procurar(q, vejo, nomesEtapa) {
  const termo = t(q);
  if (termo.length < 2) return { clientes: [], negociacoes: [] };
  const numero = /^[\d\s().\-/+]+$/.test(termo) && dig(termo).length >= 4 ? (dig(termo).length > 11 && dig(termo).startsWith("55") && fone(termo)) || dig(termo) : "";
  const casa = (nome, doc, tel) => numero ? dig(doc).startsWith(numero) || dig(tel).includes(numero) || (!!chaveFone(numero) && chaveFone(tel) === chaveFone(numero)) : null;
  const [cads, ops] = await Promise.all([cadastros(), abertas()]);
  const achados = (numero ? cads.filter((c) => casa(c.nome, c.cpf_cnpj, c.telefone))
    : filtraBusca(cads, termo, (c) => [c.nome, c.codigo, c.codigo_antigo, c.email, c.cidade], (c) => casaCodigo(termo, c.codigo, c.codigo_antigo))).slice(0, 8);
  const clientes = [];
  for (const { codigo_antigo: _, ...c } of achados) {
    const dele = [];
    for (const o of ops) if (o.cliente_id ? Number(o.cliente_id) === c.id : chaveNome(o.cliente_nome) === chaveNome(c.nome)) dele.push(publica(o, await vejo(o), nomesEtapa));
    clientes.push({ ...c, negociacoes: semRepetir(dele) });
  }
  // negociação antiga sem cadastro ligado: só as que a pessoa pode ver
  const jaTem = new Set(clientes.flatMap((c) => c.negociacoes.map((n) => n.id))), soltas = ops.filter((o) => !o.cliente_id && !jaTem.has(Number(o.id)));
  const negociacoes = [];
  for (const o of numero ? soltas.filter((x) => casa(x.cliente_nome, x.cpf_cnpj, x.telefone)) : filtraBusca(soltas, termo, (x) => [x.cliente_nome]))
    if (negociacoes.length < 4 && await vejo(o)) negociacoes.push(publica(o, true, nomesEtapa));
  return { clientes, negociacoes };
}

/** Outras negociações abertas da mesma pessoa e, sem cadastro escolhido, os cadastros iguais. */
async function repetidos(q, vejo, nomesEtapa) {
  const cid = Number(q.cliente_id) || 0, exceto = Number(q.exceto) || 0, doc = dig(q.cpf_cnpj), tel = chaveFone(q.telefone), nome = chaveNome(q.nome);
  const nomeInteiro = nome.split(" ").filter(Boolean).length > 1 ? nome : "";   // "Léo" sozinho não prova que é a mesma pessoa
  const igual = (n, d, f) => (!!doc && doc.length >= 11 && dig(d) === doc) || (!!tel && chaveFone(f) === tel) || (!!nomeInteiro && chaveNome(n) === nomeInteiro);
  const [cads, ops] = await Promise.all([cid ? [] : cadastros(), abertas()]);
  const negociacoes = [];
  for (const o of ops) if (Number(o.id) !== exceto && ((cid && Number(o.cliente_id) === cid) || igual(o.cliente_nome, o.cpf_cnpj, o.telefone))) negociacoes.push(publica(o, await vejo(o), nomesEtapa));
  return { negociacoes: semRepetir(negociacoes).slice(0, 5),
    cadastros: cads.filter((c) => igual(c.nome, c.cpf_cnpj, c.telefone)).slice(0, 3).map(({ codigo_antigo: _, ...c }) => c) };
}

const enderecoDe = (o) => (t(o.logradouro) && t(o.endereco_numero) && dig(o.cep).length === 8
  ? { cep: dig(o.cep), logradouro: t(o.logradouro), numero: t(o.endereco_numero), bairro: t(o.bairro), municipio: t(o.cidade), uf: t(o.uf) } : null);

/** Leva para o cadastro o telefone, o e-mail e o endereço que ele ainda não tem. Devolve o que completou. */
async function completarCadastro(tx, { quem, ip, registrarTrilha, agoraIso }, o) {
  if (!o.cliente_id) return [];
  const c = await tx.one("SELECT dados FROM fiscal_tomadores WHERE id=$1 FOR UPDATE", [o.cliente_id]), dados = c && mapa(c.dados);
  if (!dados) return [];
  const novo = { ...dados }, completou = [], e = enderecoDe(o);
  if (!t(dados.telefone) && fone(o.telefone)) { novo.telefone = t(o.telefone); completou.push("telefone"); }
  if (!t(dados.email) && /^\S+@\S+\.\S+$/.test(t(o.email))) { novo.email = t(o.email); completou.push("e-mail"); }
  // o endereço entra inteiro, nunca a rua de um lugar com o CEP de outro
  if (e && !t(dados.logradouro) && (!dig(dados.cep) || dig(dados.cep) === e.cep)) {
    if (chaveNome(dados.municipio) !== chaveNome(e.municipio)) delete novo.cod_municipio;
    Object.assign(novo, e); completou.push("endereço");
  }
  if (!completou.length) return [];
  await tx.query("UPDATE fiscal_tomadores SET dados=$1, atualizado_em=$2 WHERE id=$3", [JSON.stringify(novo), agoraIso(), o.cliente_id]);
  await registrarTrilha(tx, quem, ip, "editar", "fiscal_tomadores", o.cliente_id, dados, novo);
  return completou;
}

/** CPF/CNPJ que falta no cadastro. Trocar um que já existe continua sendo em Clientes. */
async function salvarDocumento(tx, { quem, ip, registrarTrilha, agoraIso }, rid, valor) {
  const doc = dig(valor);
  if (!(doc.length === 11 ? cpfOk(doc) : doc.length === 14 && cnpjOk(doc))) throw new ApiError("CPF ou CNPJ inválido. Confira os números.");
  const o = await tx.one("SELECT id, etapa, cliente_id, cpf_cnpj FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [rid]);
  if (!o) throw new ApiError("Registro não encontrado.");
  if (o.etapa === "GANHO") throw new ApiError("A venda já está no Financeiro. Altere o cliente em Clientes.");
  const dono = await tx.one("SELECT id, nome FROM fiscal_tomadores WHERE cpf_cnpj=$1", [doc]);
  if (dono && Number(dono.id) !== Number(o.cliente_id)) throw new ApiError(`Este CPF/CNPJ já é do cadastro de ${dono.nome}.`);
  if (o.cliente_id) {
    const c = await tx.one("SELECT cpf_cnpj FROM fiscal_tomadores WHERE id=$1 FOR UPDATE", [o.cliente_id]);
    if (c && dig(c.cpf_cnpj) && dig(c.cpf_cnpj) !== doc) throw new ApiError("O cadastro já tem outro CPF/CNPJ. Para trocar, abra o cliente em Clientes.");
    await tx.query("UPDATE fiscal_tomadores SET cpf_cnpj=$1, atualizado_em=$2 WHERE id=$3", [doc, agoraIso(), o.cliente_id]);
    await registrarTrilha(tx, quem, ip, "editar", "fiscal_tomadores", o.cliente_id, { cpf_cnpj: c && c.cpf_cnpj }, { cpf_cnpj: doc });
  }
  await tx.query("UPDATE crm_oportunidades SET cpf_cnpj=$1, atualizado_em=$2 WHERE id=$3", [doc, agoraIso(), rid]);
}

// ------------------------------------------------------------------ WhatsApp
const capital = (p) => p.charAt(0).toLocaleUpperCase("pt-BR") + p.slice(1).toLocaleLowerCase("pt-BR");
function primeiroNome(o) {
  if (dig(o.cpf_cnpj).length === 14 || /\b(ltda|me|epp|eireli|s\/?a|condom[ií]nio|igreja|associa[cç][aã]o|com[eé]rcio|ind[uú]stria|escola)\b/i.test(t(o.cliente_nome))) return "";
  const p = t(o.cliente_nome).split(/\s+/)[0] || "";
  return /^\p{L}{2,}$/u.test(p) ? capital(p) : "";
}
const ASSUNTO = { instalacao: "energia solar", manutencao: "a manutenção do seu sistema solar", preventiva: "a manutenção preventiva do seu sistema solar",
  seguro: "o seguro do seu sistema solar", monitoramento: "o monitoramento do seu sistema solar", material: "o material que você pediu" };
/** Texto pronto pela etapa. O vendedor lê, muda se quiser e envia pelo WhatsApp dele. */
function mensagemWhatsapp(o, vendedor) {
  const n = primeiroNome(o), eu = capital(t(vendedor).split(/\s+/)[0] || ""), v = o.visita || {};
  const ola = `Olá${n ? `, ${n}` : ""}! Aqui é ${eu ? `${eu}, ` : ""}da Lumeris Engenharia.`, assunto = ASSUNTO[o.tipo] || ASSUNTO.instalacao;
  const dia = (d) => `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}`;
  if (o.etapa === "PROPOSTA") return `${ola} Você conseguiu ver a proposta que enviei? Se ficou alguma dúvida, posso explicar por aqui.`;
  if (o.etapa === "VISITA") return v.situacao === "MARCADA" && v.data_visita
    ? `${ola} A visita técnica está marcada para ${dia(v.data_visita)}${v.hora ? ` às ${v.hora}` : ""}. Esse dia continua bom para você?`
    : `${ola} Já pedi a sua visita técnica. Assim que a data for marcada, eu aviso você.`;
  if (o.etapa === "NEGOCIACAO") return v.situacao === "CONCLUIDA"
    ? `${ola} A visita técnica foi feita e já tenho o resultado. Qual é o melhor horário para conversarmos?` : `${ola} Podemos conversar sobre a sua proposta? Qual é o melhor horário para você?`;
  if (o.etapa === "NEGOCIACAO_FUTURA") return `${ola} Combinamos de voltar a falar sobre ${assunto}. Quer que eu atualize a sua proposta?`;
  if (o.etapa === "LEAD") return o.tipo === "instalacao" && !(o.checklist && o.checklist.conta_energia)
    ? `${ola} Recebi o seu contato sobre energia solar. Pode me enviar uma foto da conta de luz? Com ela eu preparo o seu orçamento.` : `${ola} Recebi o seu contato sobre ${assunto}. Qual é o melhor horário para conversarmos?`;
  return ola;
}

module.exports = { procurar, repetidos, completarCadastro, salvarDocumento, mensagemWhatsapp, enderecoDe, fone, chaveFone };
