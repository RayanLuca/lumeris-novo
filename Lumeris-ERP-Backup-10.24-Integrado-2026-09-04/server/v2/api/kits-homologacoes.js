"use strict";
// Projetos (21/12/2026): Cadastro Kits Proposta e Homologações.
//
// kits/            GET lista (vendedor também lê, para escolher na Proposta) · POST cria
// kits/:id         GET · PUT · DELETE (só quem tem Projetos/Protocolos escreve; ver auth-util)
// homologacoes/    GET lista · POST cria (pode nascer antes da venda: lead de homologação)
// homologacoes/:id GET · PUT · DELETE
// 29/12/2026: a tela de Homologações saiu do ERP; os registros ficaram no banco e só o administrador os lê por aqui.
//
// Potência e geração do kit não se digitam: saem da composição (módulos × Wp) e do mesmo
// fator de geração da Configuração de propostas, para baterem com a conta da Proposta.
const { one, all, transacao } = require("../core/database");
const { baseDosKits } = require("../core/base-kits");
const { ApiError } = require("../core/auth-util");
const { lerConta, enderecoLinha } = require("../core/conta-energia");

const s = (v) => (v === null || v === undefined ? "" : String(v));
const txt = (v, max = 200) => s(v).trim().slice(0, max);
function numero(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}
const r2 = (x) => Math.round(x * 100) / 100;

async function trilha(tx, quem, ip, acao, tabela, ref, antes, depois) {
  await tx.query(
    "INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [new Date().toISOString().slice(0, 19), quem || null, ip || null, acao, tabela, String(ref),
     antes ? JSON.stringify(antes) : null, depois ? JSON.stringify(depois) : null]);
}

// ------------------------------------------------------------------ kits
async function fatorGeracao() {
  try { return (await require("./precificacao").cfgValores()).fator_geracao || 105; } catch { return 105; }
}
function kitSaida(r, fator) {
  const invs = Array.isArray(r.inversores) ? r.inversores : [];
  const wp = Number(r.modulo_wp), qtd = Number(r.modulo_qtd);
  const kwp = r2((wp * qtd) / 1000);
  const invKw = r2(invs.reduce((a, i) => a + Number(i.kw || 0) * Number(i.qtd || 0), 0));
  return {
    id: Number(r.id), nome: r.nome, modulo_marca: r.modulo_marca, modulo_wp: wp, modulo_qtd: qtd,
    inversores: invs, estrutura: r.estrutura, cabos: r.cabos, inclusos: r.inclusos,
    custo: Number(r.custo), frete: Number(r.frete || 0), seguro: Number(r.seguro || 0),
    custo_final: r2(Number(r.custo) + Number(r.frete || 0) + Number(r.seguro || 0)), preco_promocional: r.preco_promocional === null ? null : Number(r.preco_promocional),
    garantia_modulo: r.garantia_modulo, garantia_inversor: r.garantia_inversor, garantia_servico: r.garantia_servico,
    padrao_entrada: r.padrao_entrada || "", modulo_bifacial: r.modulo_bifacial !== false,
    baterias: Array.isArray(r.baterias) ? r.baterias : [], fornecedor: r.fornecedor || {},
    ativo: r.ativo, kwp, inversor_kw: invKw, geracao_mes: Math.round(kwp * fator),
    atualizado_em: r.atualizado_em,
  };
}
function kitEntrada(d) {
  const nome = txt(d.nome, 120);
  if (!nome) throw new ApiError("Dê um nome ao kit.");
  const wp = numero(d.modulo_wp), qtd = numero(d.modulo_qtd), custo = numero(d.custo);
  if (!(wp > 0)) throw new ApiError("Informe a potência do módulo (Wp).");
  if (!(Number.isInteger(qtd) && qtd > 0)) throw new ApiError("Informe a quantidade de módulos (número inteiro).");
  if (!(custo > 0)) throw new ApiError("Informe o custo do kit (compra).");
  const frete = numero(d.frete) ?? 0, seguro = numero(d.seguro) ?? 0;
  if (!(frete >= 0)) throw new ApiError("Frete inválido (não pode ser negativo).");
  if (!(seguro >= 0)) throw new ApiError("Seguro inválido (não pode ser negativo).");
  const promo = numero(d.preco_promocional);
  if (Number.isNaN(promo) || (promo !== null && !(promo > 0))) throw new ApiError("Preço promocional inválido.");
  const invs = (Array.isArray(d.inversores) ? d.inversores : []).map((i) => ({
    marca: txt(i && i.marca, 60), modelo: txt(i && i.modelo, 60),
    tipo: ["micro", "hibrido"].includes(i && i.tipo) ? i.tipo : "string",
    kw: numero(i && i.kw), qtd: numero(i && i.qtd),
  })).filter((i) => i.marca || i.kw || i.qtd);
  if (!invs.length) throw new ApiError("Inclua pelo menos um inversor (ou microinversor).");
  for (const i of invs) {
    if (!(i.kw > 0)) throw new ApiError("Informe a potência (kW) de cada inversor.");
    if (!(Number.isInteger(i.qtd) && i.qtd > 0)) throw new ApiError("Informe a quantidade de cada inversor.");
  }
  const baterias = (Array.isArray(d.baterias) ? d.baterias : []).map((b) => ({ marca: txt(b && b.marca, 60), modelo: txt(b && b.modelo, 60),
    kwh: numero(b && b.kwh), qtd: numero(b && b.qtd) })).filter((b) => b.marca || b.modelo || b.kwh || b.qtd);
  for (const b of baterias) {
    if (!(b.kwh > 0)) throw new ApiError("Informe a capacidade (kWh) de cada bateria.");
    if (!(Number.isInteger(b.qtd) && b.qtd > 0)) throw new ApiError("Informe a quantidade de cada bateria.");
  }
  return {
    baterias, fornecedor: require("./contrato-config").fornecedorValido(d.fornecedor, "Kit"),
    nome, modulo_marca: txt(d.modulo_marca, 60), modulo_wp: wp, modulo_qtd: qtd, inversores: invs,
    estrutura: txt(d.estrutura, 60), cabos: txt(d.cabos, 120), inclusos: txt(d.inclusos, 300),
    custo, frete, seguro, preco_promocional: promo,
    garantia_modulo: txt(d.garantia_modulo, 60), garantia_inversor: txt(d.garantia_inversor, 60),
    garantia_servico: txt(d.garantia_servico, 60),
    padrao_entrada: txt(d.padrao_entrada, 60), modulo_bifacial: d.modulo_bifacial !== false, ativo: d.ativo === undefined ? true : !!d.ativo,
  };
}
const COLS_KIT = ["nome", "modulo_marca", "modulo_wp", "modulo_qtd", "inversores", "estrutura", "cabos", "inclusos",
  "custo", "frete", "seguro", "preco_promocional", "garantia_modulo", "garantia_inversor", "garantia_servico", "padrao_entrada", "modulo_bifacial", "ativo", "baterias", "fornecedor"];
const valsKit = (k) => COLS_KIT.map((c) => (["inversores", "baterias", "fornecedor"].includes(c) ? JSON.stringify(k[c]) : k[c]));

async function listarKits(q) {
  const fator = await fatorGeracao();
  const so = q && q.ativos === "1" ? " WHERE ativo" : "";
  return (await all(`SELECT * FROM kits_proposta${so} ORDER BY ativo DESC, modulo_qtd, nome`)).map((r) => kitSaida(r, fator));
}
// Equipamentos de uma proposta: os do kit escolhido ou ajustados à mão; sem isso, os da base de kits (core/base-kits.js).
async function equipamentosDaProposta(entrada) {
  const e = entrada || {}, snap = e.kit_snap && typeof e.kit_snap === "object" ? e.kit_snap : null;
  // kit escolhido (kit_id ou snapshot com id): o que faltar no snapshot vem do cadastro
  // do kit (29/12/2026: snapshot parcial saía "A DEFINIR" mesmo com o kit cadastrado)
  const kitId = Number(e.kit_id) || Number(snap && snap.id) || 0;
  if (kitId && (!snap || !snap.auto)) {
    const r = await one("SELECT * FROM kits_proposta WHERE id=$1", [kitId]).catch(() => null);
    if (r) {
      const doKit = kitSaida(r, await fatorGeracao());
      if (!snap) return doKit;
      const cheio = (v) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== "");
      return { ...doKit, ...Object.fromEntries(Object.entries(snap).filter(([, v]) => cheio(v))) };
    }
    if (snap) return snap;
  }
  if (snap && !snap.auto) return snap;
  const base = baseDosKits(await all("SELECT * FROM kits_proposta WHERE ativo ORDER BY id", []), e);
  if (!snap || !base) return snap || base;
  // preenchida pelo sistema e salva com campo em branco: completa só o que faltou
  const cheio = (v) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== "");
  return { ...base, ...Object.fromEntries(Object.entries(snap).filter(([, v]) => cheio(v))) };
}
async function lerKit(id) {
  const r = await one("SELECT * FROM kits_proposta WHERE id=$1", [id]);
  if (!r) throw new ApiError("Kit não encontrado.", 404);
  return kitSaida(r, await fatorGeracao());
}
async function salvarKit(id, d, quem, ip) {
  const k = kitEntrada(d || {});
  const novoId = await transacao(async (tx) => {
    if (id === null) {
      const r = await tx.one(
        `INSERT INTO kits_proposta (${COLS_KIT.join(", ")}, criado_por) VALUES (${COLS_KIT.map((_, i) => "$" + (i + 1)).join(",")}, $${COLS_KIT.length + 1}) RETURNING id`,
        [...valsKit(k), quem || null]);
      await trilha(tx, quem, ip, "criar", "kits_proposta", r.id, null, k);
      return r.id;
    }
    const antes = await tx.one("SELECT * FROM kits_proposta WHERE id=$1 FOR UPDATE", [id]);
    if (!antes) throw new ApiError("Kit não encontrado.", 404);
    await tx.query(
      `UPDATE kits_proposta SET ${COLS_KIT.map((c, i) => `${c}=$${i + 1}`).join(", ")}, atualizado_em=now() WHERE id=$${COLS_KIT.length + 1}`,
      [...valsKit(k), id]);
    await trilha(tx, quem, ip, "alterar", "kits_proposta", id, { nome: antes.nome, custo: Number(antes.custo) }, k);
    return id;
  });
  return lerKit(Number(novoId));
}
async function excluirKit(id, quem, ip) {
  await transacao(async (tx) => {
    const r = await tx.one("SELECT nome FROM kits_proposta WHERE id=$1 FOR UPDATE", [id]);
    if (!r) throw new ApiError("Kit não encontrado.", 404);
    await tx.query("DELETE FROM kits_proposta WHERE id=$1", [id]);
    await trilha(tx, quem, ip, "excluir", "kits_proposta", id, { nome: r.nome }, null);
  });
  return { ok: true };
}

// ------------------------------------------------------------------ homologações
// Etapas da solicitação de acesso (micro e minigeração). O prazo é de referência para o aviso
// de atraso; o funcionário ajusta a data prevista quando a distribuidora informar outra.
const ETAPAS = [
  ["DOCUMENTOS", "Reunir documentos", 0],
  ["SOLICITACAO", "Solicitação enviada (aguardando parecer)", 15],
  ["PARECER", "Parecer de acesso aprovado", 0],
  ["VISTORIA", "Vistoria solicitada", 7],
  ["MEDIDOR", "Aguardando troca do medidor", 7],
  ["CONCLUIDA", "Homologada", 0],
  ["PENDENCIA", "Pendência / reprovada", 0],
];
const CHAVES_ETAPA = ETAPAS.map((e) => e[0]);
const DOCUMENTOS = [
  ["conta", "Conta de energia da unidade"],
  ["titular", "Documento do titular (RG/CNH ou contrato social)"],
  ["procuracao", "Procuração do titular"],
  ["formulario", "Formulário de solicitação de acesso"],
  ["unifilar", "Diagrama unifilar"],
  ["memorial", "Memorial descritivo"],
  ["datasheets", "Datasheets do módulo e do inversor"],
  ["inmetro", "Certificado Inmetro do inversor"],
  ["art", "ART / TRT (se a distribuidora exigir)"],
];
const DISTRIBUIDORAS = {
  "CPFL Piratininga": "https://www.cpfl.com.br/mini-e-microgeracao",
  "CPFL Paulista": "https://www.cpfl.com.br/mini-e-microgeracao",
  "CPFL Santa Cruz": "https://www.cpfl.com.br/mini-e-microgeracao",
  "CETRIL (Ibiúna)": "http://cetril.com.br",
  "Neoenergia Elektro": "https://www.neoenergia.com",
  "Enel SP": "https://www.enel.com.br",
  "EDP SP": "https://www.edp.com.br",
  "Energisa": "https://www.energisa.com.br",
  "Outra": "",
};
const hojeIso = () => new Date().toISOString().slice(0, 10);
function somarDias(iso, n) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const dataOk = (v) => /^\d{4}-\d{2}-\d{2}$/.test(s(v));
function homSaida(r) {
  const datas = r.datas || {};
  const et = ETAPAS.find((e) => e[0] === r.etapa) || ETAPAS[0];
  const entrou = datas[r.etapa] || null;
  const previsto = datas[`${r.etapa}_previsto`] || (entrou && et[2] ? somarDias(entrou, et[2]) : null);
  const atrasada = !!(previsto && previsto < hojeIso() && !["CONCLUIDA", "DOCUMENTOS", "PARECER"].includes(r.etapa));
  const docs = r.documentos || {};
  return {
    id: Number(r.id), cliente_nome: r.cliente_nome, cliente_id: r.cliente_id ?? null, oportunidade_id: r.oportunidade_id === null ? null : Number(r.oportunidade_id),
    id_projeto: r.id_projeto, endereco: r.endereco, cidade: r.cidade, distribuidora: r.distribuidora, uc: r.uc,
    kit_id: r.kit_id === null ? null : Number(r.kit_id), kit_nome: r.kit_nome || null,
    potencia_kwp: r.potencia_kwp === null ? null : Number(r.potencia_kwp),
    etapa: r.etapa, etapa_nome: et[1], protocolo: r.protocolo, datas, documentos: docs,
    docs_ok: DOCUMENTOS.filter(([k]) => docs[k]).length, docs_total: DOCUMENTOS.length,
    previsto, atrasada, responsavel: r.responsavel, obs: r.obs,
    portal: DISTRIBUIDORAS[r.distribuidora] || "", criado_em: r.criado_em, atualizado_em: r.atualizado_em,
  };
}
const SEL_HOM = "SELECT h.*, k.nome AS kit_nome, o.cliente_id AS cliente_id FROM homologacoes h " +
  "LEFT JOIN kits_proposta k ON k.id=h.kit_id LEFT JOIN crm_oportunidades o ON o.id=h.oportunidade_id";
async function listarHom() {
  const rows = (await all(`${SEL_HOM} ORDER BY (h.etapa='CONCLUIDA'), h.atualizado_em DESC`)).map(homSaida);
  await require("./cliente-codigo").enriquecerCodigos(all, rows);
  return rows;
}
async function lerHom(id) {
  const r = await one(`${SEL_HOM} WHERE h.id=$1`, [id]);
  if (!r) throw new ApiError("Homologação não encontrada.", 404);
  return homSaida(r);
}
async function salvarHom(id, d0, quem, ip) {
  const d = d0 || {};
  const cliente = txt(d.cliente_nome, 200);
  if (!cliente) throw new ApiError("Informe o cliente.");
  const dist = txt(d.distribuidora, 80);
  if (!dist) throw new ApiError("Escolha a distribuidora.");
  const etapa = CHAVES_ETAPA.includes(d.etapa) ? d.etapa : "DOCUMENTOS";
  const opId = numero(d.oportunidade_id), kitId = numero(d.kit_id), kwp = numero(d.potencia_kwp);
  if (Number.isNaN(kwp) || (kwp !== null && kwp <= 0)) throw new ApiError("Potência inválida.");
  const docs = {};
  for (const [k] of DOCUMENTOS) if (d.documentos && d.documentos[k]) docs[k] = true;
  return transacao(async (tx) => {
    if (opId !== null && !(await tx.one("SELECT 1 AS ok FROM crm_oportunidades WHERE id=$1", [opId]))) {
      throw new ApiError("Oportunidade do CRM não encontrada.");
    }
    let kit = null;
    if (kitId !== null) {
      kit = await tx.one("SELECT modulo_wp, modulo_qtd FROM kits_proposta WHERE id=$1", [kitId]);
      if (!kit) throw new ApiError("Kit não encontrado.");
    }
    const potencia = kwp !== null ? kwp : kit ? r2((Number(kit.modulo_wp) * Number(kit.modulo_qtd)) / 1000) : null;
    const antes = id === null ? null : await tx.one("SELECT * FROM homologacoes WHERE id=$1 FOR UPDATE", [id]);
    if (id !== null && !antes) throw new ApiError("Homologação não encontrada.", 404);
    // datas: o dia em que entrou em cada etapa fica gravado; a data prevista pode ser ajustada
    const datas = { ...((antes && antes.datas) || {}) };
    const dIn = d.datas || {};
    for (const k of Object.keys(dIn)) {
      const base = k.replace(/_previsto$/, "");
      if (!CHAVES_ETAPA.includes(base)) continue;
      if (dIn[k] === "" || dIn[k] === null) delete datas[k];
      else if (dataOk(dIn[k])) datas[k] = dIn[k];
    }
    if (!datas[etapa]) datas[etapa] = hojeIso();
    const vals = [cliente, opId, txt(d.id_projeto, 40) || null, txt(d.endereco, 200), txt(d.cidade, 80), dist, txt(d.uc, 40),
      kitId, potencia, etapa, txt(d.protocolo, 60), JSON.stringify(datas), JSON.stringify(docs), txt(d.responsavel, 80), txt(d.obs, 2000)];
    let rid = id;
    if (id === null) {
      const r = await tx.one(
        "INSERT INTO homologacoes (cliente_nome, oportunidade_id, id_projeto, endereco, cidade, distribuidora, uc, kit_id, potencia_kwp, " +
        "etapa, protocolo, datas, documentos, responsavel, obs, criado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id",
        [...vals, quem || null]);
      rid = r.id;
      await trilha(tx, quem, ip, "criar", "homologacoes", rid, null, { cliente, distribuidora: dist, etapa });
    } else {
      await tx.query(
        "UPDATE homologacoes SET cliente_nome=$1, oportunidade_id=$2, id_projeto=$3, endereco=$4, cidade=$5, distribuidora=$6, uc=$7, " +
        "kit_id=$8, potencia_kwp=$9, etapa=$10, protocolo=$11, datas=$12, documentos=$13, responsavel=$14, obs=$15, atualizado_em=now() WHERE id=$16",
        [...vals, id]);
      await trilha(tx, quem, ip, "alterar", "homologacoes", id,
        { etapa: antes.etapa, protocolo: antes.protocolo }, { etapa, protocolo: txt(d.protocolo, 60) });
    }
    return Number(rid);
  }).then(lerHom);
}
async function excluirHom(id, quem, ip) {
  await transacao(async (tx) => {
    const r = await tx.one("SELECT cliente_nome FROM homologacoes WHERE id=$1 FOR UPDATE", [id]);
    if (!r) throw new ApiError("Homologação não encontrada.", 404);
    await tx.query("DELETE FROM homologacoes WHERE id=$1", [id]);
    await trilha(tx, quem, ip, "excluir", "homologacoes", id, { cliente: r.cliente_nome }, null);
  });
  return { ok: true };
}
// UC, endereço e distribuidora da conta de energia lida no CRM
function daConta(texto) {
  const c = lerConta(texto);
  return c ? { uc: c.uc || "", endereco: [enderecoLinha(c), c.cep && `CEP ${c.cep}`].filter(Boolean).join(", "), distribuidora: c.distribuidora || "",
    municipio: c.municipio || "" } : {};
}
async function opcoesHom() {
  const ops = await all(
    "SELECT o.id, o.numero, o.cliente_nome, o.cidade, o.conta_energia, v.id_projeto FROM crm_oportunidades o LEFT JOIN vendas v ON v.oportunidade_id=o.id " +
    "WHERE o.tipo='instalacao' AND o.etapa<>'PERDIDO' ORDER BY o.id DESC LIMIT 300");
  return {
    etapas: ETAPAS.map(([k, n, p]) => ({ chave: k, nome: n, prazo_dias: p })),
    documentos: DOCUMENTOS.map(([k, n]) => ({ chave: k, nome: n })),
    distribuidoras: Object.entries(DISTRIBUIDORAS).map(([nome, portal]) => ({ nome, portal })),
    oportunidades: ops.map((o) => ({ id: Number(o.id), cliente: o.cliente_nome, cidade: o.cidade || "", id_projeto: o.id_projeto || (require("./crm").idDaOportunidade(o.numero) ? o.numero : null), ...daConta(o.conta_energia) })),
    kits: (await listarKits({ ativos: "1" })).map((k) => ({ id: k.id, nome: k.nome, kwp: k.kwp })),
  };
}

// ------------------------------------------------------------------ despacho
async function rotaKitsHomologacoes(method, sub, body, q, quem, ip) {
  const partes = String(sub || "").split("/").filter(Boolean);
  const head = partes[0];
  if (head !== "kits" && head !== "homologacoes") return { tratado: false };
  const ok = (valor) => ({ tratado: true, valor });
  if (partes.length > 2) throw new ApiError("Rota não encontrada.", 404);
  const p1 = partes[1] || "";
  if (head === "homologacoes" && p1 === "opcoes" && method === "GET") return ok(await opcoesHom());
  const id = p1 === "" ? null : /^\d+$/.test(p1) ? Number(p1) : NaN;
  if (Number.isNaN(id)) throw new ApiError("Rota não encontrada.", 404);
  if (head === "kits") {
    if (id === null && method === "GET") return ok(await listarKits(q));
    if (id === null && method === "POST") return ok(await salvarKit(null, body, quem, ip));
    if (id !== null && method === "GET") return ok(await lerKit(id));
    if (id !== null && method === "PUT") return ok(await salvarKit(id, body, quem, ip));
    if (id !== null && method === "DELETE") return ok(await excluirKit(id, quem, ip));
  } else {
    if (id === null && method === "GET") return ok(await listarHom());
    if (id === null && method === "POST") return ok(await salvarHom(null, body, quem, ip));
    if (id !== null && method === "GET") return ok(await lerHom(id));
    if (id !== null && method === "PUT") return ok(await salvarHom(id, body, quem, ip));
    if (id !== null && method === "DELETE") return ok(await excluirHom(id, quem, ip));
  }
  throw new ApiError("Rota não encontrada.", 404);
}

module.exports = { equipamentosDaProposta, rotaKitsHomologacoes, lerKit, ETAPAS, DOCUMENTOS };
