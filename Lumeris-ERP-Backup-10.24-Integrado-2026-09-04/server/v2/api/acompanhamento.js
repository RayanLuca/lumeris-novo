"use strict";
// Acompanhamento do projeto (29/12/2026, pedido do Rayan): em Clientes,
// selecionar o projeto abre tudo que está acontecendo com ele — etapa,
// linha do tempo, agenda, materiais, entrega, documentos e histórico —
// SEM a parte financeira, para a equipe inteira controlar o processo.
// A resposta é montada campo a campo a partir das fontes existentes:
// nenhum valor, preço, custo, comissão, conta, parcela ou saldo entra
// aqui, para nenhum perfil (inclusive administrador). Texto livre
// (observação, descrição) passa por redação de valores em R$ para um
// lançamento digitado à mão não vazar número financeiro na tela.
// banco sob demanda: a montagem pura é testável sem pg instalado
const db = () => require("../core/database");
const one = (...a) => db().one(...a);
const all = (...a) => db().all(...a);
const { ApiError } = require("../core/auth-util");
const { extrairCodigoProjeto } = require("./projeto-codigo");

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const data10 = (v) => { const t = s(v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : ""; };
const hojeIso = () => new Date().toISOString().slice(0, 10);

// Redação de valor monetário em texto livre: "R$ 1.234,56" vira "R$ —".
function semValorTexto(v) {
  return s(v)
    .replace(/R\$\s*[\d.]+(?:,\d{1,2})?/gi, "R$ —")
    .replace(/\b\d{1,3}(?:\.\d{3})+,\d{2}\b/g, "—");
}
function jsonSeguro(v) {
  if (!v) return {};
  if (typeof v === "object") return v;
  try { const o = JSON.parse(v); return o && typeof o === "object" ? o : {}; } catch { return {}; }
}

const ETAPAS_LE = ["AGUARDANDO COMPRA DO KIT", "KIT COMPRADO", "KIT ENTREGUE",
  "INSTALAÇÃO AGENDADA", "EM INSTALAÇÃO", "INSTALAÇÃO CONCLUÍDA",
  "EM HOMOLOGAÇÃO", "HOMOLOGADO"];
const ETAPAS_PROJETO = ["A INICIAR", "EM ANDAMENTO", "EXECUTADO", "FINALIZADO"];
const ETAPAS_VIG = ["PROPOSTA", "VIGENTE", "RENOVACAO", "FINALIZADO"];
const ROT_VIG = {
  preventiva: { PROPOSTA: "Cadastro / negociação", VIGENTE: "Em andamento", RENOVACAO: "Renovação", FINALIZADO: "Finalizado" },
  seguros: { PROPOSTA: "Proposta", VIGENTE: "Vigente", RENOVACAO: "Período de renovação", FINALIZADO: "Finalizado" },
};

const TABS = {
  instalacao: { codigo: "id_projeto", tipo: "Instalação", tela: "instalacao" },
  manutencao: { codigo: "id_projeto", tipo: "Manutenção", tela: "manutencao" },
  preventiva: { codigo: "id_contrato", tipo: "Manutenção preventiva", tela: "continua" },
  seguros: { codigo: "numero", tipo: "Seguro", tela: "seguro" },
};

function etapaVigencia(tab, p, hoje) {
  const st = s(p.status_fin).toUpperCase();
  if (st === "FINALIZADO") return "FINALIZADO";
  if (st === "PROPOSTA" || !st) return "PROPOSTA";
  const fim = data10(p.vig_fim);
  if (fim && fim < hoje) return "FINALIZADO";
  if (fim) {
    const limite = new Date(`${hoje}T12:00:00`);
    limite.setDate(limite.getDate() + 30);
    if (fim <= limite.toISOString().slice(0, 10)) return "RENOVACAO";
  }
  return "VIGENTE";
}

// Montagem pura (testável sem banco): recebe as linhas já lidas e devolve
// só o operacional. Quem chama garante que as consultas não tragam campo
// financeiro; aqui, mesmo que uma linha traga, ele não é copiado.
function montarAcompanhamento(d) {
  const hoje = d.hoje || hojeIso();
  const tab = d.tab;
  const p = d.projeto || {};
  const def = TABS[tab];
  const ident = extrairCodigoProjeto(p[def.codigo], p.cliente);
  const monitoramento = tab === "seguros" && /^IMS/i.test(s(p.numero).trim());
  const tipo = monitoramento ? "Monitoramento" : def.tipo;
  const tela = monitoramento ? "monitoramento" : def.tela;

  let etapas, etapaAtual;
  if (tab === "instalacao") {
    etapas = ETAPAS_LE;
    etapaAtual = ETAPAS_LE.includes(s(d.etapaObra).toUpperCase())
      ? s(d.etapaObra).toUpperCase() : ETAPAS_LE[0];
    if (s(p.homologado).toLowerCase() === "sim") etapaAtual = "HOMOLOGADO";
  } else if (tab === "manutencao") {
    etapas = ETAPAS_PROJETO;
    const st = s(p.status_fin).toUpperCase();
    etapaAtual = ETAPAS_PROJETO.includes(st) ? st : ETAPAS_PROJETO[0];
  } else {
    etapas = ETAPAS_VIG;
    etapaAtual = etapaVigencia(tab, p, hoje);
  }
  const rotuloEtapa = (e) => (ROT_VIG[tab] && ROT_VIG[tab][e]) || e;
  const posAtual = etapas.indexOf(etapaAtual);
  const fluxo = etapas.map((e, i) => ({
    etapa: e, rotulo: rotuloEtapa(e),
    estado: i < posAtual ? "feita" : i === posAtual ? "atual" : "falta",
  }));

  const det = d.detalhes || {};
  const entrega = d.entrega || null;
  const estadoEntrega = !entrega ? "pendente"
    : entrega.gerado_em ? "gerada"
    : entrega.baixa_em ? "ja_entregue"
    : entrega.atualizado_em ? "em_preenchimento" : "pendente";

  // Linha do tempo: só fato com data gravada; previsto é o que ainda vem.
  const eventos = [];
  const ev = (data, titulo, detalhe, estado) => {
    const dt = data10(data);
    if (!dt) return;
    eventos.push({ data: dt, titulo, detalhe: semValorTexto(detalhe),
      estado: estado || (dt <= hoje ? "feito" : "previsto") });
  };
  ev(p.inicio || p.data || p.vig_inicio, tab === "instalacao" || tab === "manutencao" ? "Início do projeto" : "Início da vigência");
  if (tab === "instalacao") {
    ev(det.kit_data_compra, "Kit comprado", det.kit_fornecedor ? `Fornecedor: ${det.kit_fornecedor}` : "");
    ev(det.kit_previsao, "Previsão de entrega do kit");
    ev(det.kit_entrega, "Kit entregue");
    ev(det.inst_agendada, "Instalação agendada", det.inst_equipe ? `Equipe: ${det.inst_equipe}` : "");
    ev(det.inst_inicio, "Instalação iniciada");
    ev(det.inst_fim, "Instalação concluída");
    ev(det.homol_pedido, "Homologação solicitada", det.homol_protocolo ? `Protocolo: ${det.homol_protocolo}` : "");
    ev(p.data_homologacao, "Homologado");
  }
  ev(p.data_conclusao, "Conclusão do projeto");
  if (entrega) {
    ev(entrega.gerado_em, "Entrega técnica gerada");
    ev(entrega.baixa_data, "Entrega técnica já feita (baixa manual)",
      entrega.baixa_responsavel ? `Responsável: ${entrega.baixa_responsavel}` : "");
  }
  ev(p.vig_fim, "Fim da vigência");
  for (const sv of d.servicos || []) {
    ev(sv.data_prevista, `Serviço previsto: ${s(sv.tipo) || "serviço"}`,
      sv.responsavel ? `Responsável: ${sv.responsavel}` : "",
      sv.data_conclusao ? "feito" : undefined);
    ev(sv.data_conclusao, `Serviço concluído: ${s(sv.tipo) || "serviço"}`);
  }
  for (const pr of d.protocolos || []) {
    ev(pr.abertura, `Protocolo aberto: ${s(pr.tipo) || "protocolo"}`,
      [pr.numero_interno, pr.status].filter(Boolean).join(" · "));
    ev(pr.prazo, `Prazo do protocolo ${s(pr.numero_interno) || ""}`.trim(),
      pr.status ? `Situação: ${pr.status}` : "");
    ev(pr.conclusao, `Protocolo concluído: ${s(pr.tipo) || "protocolo"}`);
  }
  for (const m of d.materiais || [])
    ev(m.data, `Material retirado: ${s(m.item)}`, `${num(m.qtd)} un.${m.quem ? ` · ${m.quem}` : ""}`);
  for (const a of d.agenda || [])
    ev(a.data, `Agenda: ${s(a.titulo)}`,
      [a.hora_ini, a.responsavel].filter(Boolean).join(" · "));
  for (const pr of d.propostas || [])
    ev(pr.criado_em, `Proposta ${s(pr.codigo) || ""} ${s(pr.status).toLowerCase()}`.trim());
  for (const c of d.contratos || [])
    ev(c.criado_em, `Contrato ${s(c.numero) || ""} gerado`.trim());
  eventos.sort((a, b) => a.data.localeCompare(b.data) || a.titulo.localeCompare(b.titulo));

  // O que falta: próximas etapas do fluxo + pendências operacionais claras.
  const falta = fluxo.filter((f) => f.estado === "falta").map((f) => f.rotulo);
  const pendencias = [];
  const concluido = ["EXECUTADO", "FINALIZADO", "HOMOLOGADO"].includes(etapaAtual)
    || !!data10(p.data_conclusao);
  if (concluido && estadoEntrega === "pendente")
    pendencias.push("Entrega técnica ainda não gerada nem baixada");
  if (tab === "instalacao" && etapaAtual !== "HOMOLOGADO" && concluido)
    pendencias.push("Homologação ainda não concluída");
  if (!(d.agenda || []).some((a) => data10(a.data) >= hoje) && !concluido)
    pendencias.push("Nenhum compromisso futuro na agenda");
  if (tab === "instalacao" && !(d.propostas || []).length)
    pendencias.push("Nenhuma proposta ligada ao projeto");
  if (tab === "instalacao" && (d.propostas || []).length && !(d.contratos || []).length)
    pendencias.push("Contrato ainda não gerado");

  const cliente = d.cliente || null;
  return {
    tab, id: p.id, tela,
    projeto: {
      codigo: ident.codigo || "Sem código",
      nome: ident.nome || s(p.cliente),
      tipo, empresa: s(p.empresa), vendedor: s(p.vendedor),
      equipe: s(p.equipe), modulos: p.modulos === null || p.modulos === undefined ? null : num(p.modulos),
      etapa_atual: etapaAtual, etapa_rotulo: rotuloEtapa(etapaAtual),
      inicio: data10(p.inicio || p.data || p.vig_inicio) || null,
      conclusao: data10(p.data_conclusao) || null,
      vigencia_inicio: data10(p.vig_inicio) || null,
      vigencia_fim: data10(p.vig_fim) || null,
      observacao: semValorTexto(p.observacao) || semValorTexto(det.obs),
      drive_pasta_url: s(p.drive_pasta_url) || null,
    },
    cliente: cliente ? {
      id: cliente.id, codigo: s(cliente.codigo_lumeris) || null,
      nome: s(cliente.nome), cidade: s(cliente.municipio),
      uf: s(cliente.uf), telefone: s(cliente.telefone), email: s(cliente.email),
    } : null,
    fluxo, falta, pendencias,
    linha_do_tempo: eventos,
    agenda: (d.agenda || []).map((a) => ({
      data: data10(a.data), hora_ini: s(a.hora_ini), hora_fim: s(a.hora_fim),
      titulo: semValorTexto(a.titulo), responsavel: s(a.responsavel),
      categoria: s(a.categoria),
    })).filter((a) => a.data),
    materiais: (d.materiais || []).map((m) => ({
      data: data10(m.data), item: s(m.item), quantidade: num(m.qtd),
      devolvido: num(m.devolvido), quem: s(m.quem), observacao: semValorTexto(m.obs),
    })),
    equipe: (d.equipe || []).map((e) => ({
      nome: s(e.nome), de: data10(e.de), ate: data10(e.ate),
    })).filter((e) => e.nome),
    servicos: (d.servicos || []).map((sv) => ({
      tipo: s(sv.tipo), status: s(sv.status), responsavel: s(sv.responsavel),
      prevista: data10(sv.data_prevista) || null,
      conclusao: data10(sv.data_conclusao) || null,
      observacao: semValorTexto(sv.obs),
    })),
    protocolos: (d.protocolos || []).map((pr) => ({
      numero: s(pr.numero_interno) || s(pr.numero), tipo: s(pr.tipo),
      status: s(pr.status), responsavel: s(pr.responsavel),
      abertura: data10(pr.abertura) || null, prazo: data10(pr.prazo) || null,
      conclusao: data10(pr.conclusao) || null,
    })),
    entrega: {
      estado: estadoEntrega,
      gerada_em: entrega ? data10(entrega.gerado_em) || null : null,
      baixa_data: entrega ? data10(entrega.baixa_data) || null : null,
      baixa_responsavel: entrega ? s(entrega.baixa_responsavel) : "",
    },
    documentos: {
      propostas: (d.propostas || []).map((pr) => ({
        codigo: s(pr.codigo), modelo: s(pr.modelo), status: s(pr.status),
        criado_em: data10(pr.criado_em) || null,
        atualizado_em: data10(pr.atualizado_em) || null,
      })),
      contratos: (d.contratos || []).map((c) => ({
        numero: s(c.numero), modelo: s(c.modelo), status: s(c.status),
        criado_em: data10(c.criado_em) || null,
      })),
    },
    historico: (d.historico || []).map((h) => ({
      quando: s(h.quando), quem: s(h.papel), acao: s(h.acao),
      detalhe: semValorTexto(h.detalhe),
    })),
    pode: d.pode || {},
  };
}

// Botões para as telas de trabalho: só aparece o que o usuário já pode abrir.
function permissoesBotoes(usuario, tab, tela) {
  const u = usuario || {};
  if (u.tipo === "admin" || u.tipo === "master")
    return { cadastro: true, agenda: true, estoque: true, entregas: true, status: true, crm: true };
  const abas = new Set(u.abas || []);
  const telas = new Set(u.telas || []);
  const tem = (...xs) => xs.some((x) => abas.has(x) || telas.has(x));
  return {
    cadastro: tem(tab, tela, `v2-${tela}`),
    agenda: true,
    estoque: tem("estoque", "v2-estoque"),
    entregas: tem("entregas", "campo", "v2-entregas"),
    status: tem("obras", "v2-visaogeral", "v2-statusvendas"),
    crm: tem("crm", "v2-crm"),
  };
}

async function lerAcompanhamento(tab0, id0, usuario) {
  const tab = s(tab0).toLowerCase();
  if (!TABS[tab]) throw new ApiError("Projeto inválido.");
  const id = Math.trunc(num(id0));
  if (!id) throw new ApiError("Projeto inválido.");
  // Colunas operacionais apenas — a consulta nem lê campo financeiro.
  const cols = {
    instalacao: "id, id_projeto, cliente, cliente_id, inicio, status_projeto, data_conclusao, equipe, empresa, vendedor, modulos, homologado, data_homologacao, observacao, drive_pasta_url",
    manutencao: "id, id_projeto, cliente, cliente_id, data, status_fin, data_conclusao, equipe, empresa, vendedor, observacao, drive_pasta_url",
    preventiva: "id, id_contrato, cliente, cliente_id, status_fin, equipe, empresa, vendedor, vig_inicio, vig_fim, observacao, drive_pasta_url",
    seguros: "id, numero, cliente, cliente_id, data, status_fin, empresa, vendedor, vig_inicio, vig_fim, observacao, drive_pasta_url",
  }[tab];
  const projeto = await one(`SELECT ${cols} FROM ${tab} WHERE id=$1`, [id]);
  if (!projeto) throw new ApiError("Projeto não encontrado.", 404);

  let cliente = null;
  if (projeto.cliente_id) {
    const c = await one(
      "SELECT id, nome, codigo_lumeris, dados FROM fiscal_tomadores WHERE id=$1",
      [projeto.cliente_id]).catch(() => null);
    if (c) {
      const dd = jsonSeguro(c.dados);
      cliente = { id: c.id, nome: c.nome, codigo_lumeris: c.codigo_lumeris,
        municipio: dd.municipio, uf: dd.uf, telefone: dd.telefone, email: dd.email };
    }
  }
  const vincTabs = tab === "preventiva" ? ["preventiva", "continua"] : [tab];
  const [etapaRow, detalhes, servicos, protocolos, materiais, devolucoes,
    equipe, entrega, propostas, contratos, historico] = await Promise.all([
    tab === "instalacao"
      ? one("SELECT etapa FROM obra_status WHERE vinc_tab='instalacao' AND vinc_ref=$1 AND setor='projeto'", [id]).catch(() => null)
      : Promise.resolve(null),
    tab === "instalacao"
      ? one("SELECT kit_fornecedor, kit_data_compra, kit_previsao, kit_entrega, inst_agendada, inst_equipe, inst_inicio, inst_fim, homol_protocolo, homol_pedido, obs FROM projeto_detalhes WHERE vinc_ref=$1", [id]).catch(() => null)
      : Promise.resolve(null),
    all("SELECT tipo, status, responsavel, data_prevista, data_conclusao, obs FROM servicos WHERE vinc_tab=$1 AND vinc_ref=$2 ORDER BY COALESCE(data_prevista, data_conclusao), id", [tab, id]).catch(() => []),
    all("SELECT numero_interno, numero, tipo, status, responsavel, abertura, prazo, conclusao FROM protocolos WHERE vinc_tab=$1 AND vinc_ref=$2 ORDER BY id", [tab, id]).catch(() => []),
    all(`SELECT s.id, s.data, s.qtd, s.quem, s.obs, i.nome AS item
         FROM estoque_saidas s JOIN estoque_itens i ON i.id=s.item_id
         WHERE s.vinc_tab = ANY($1::text[]) AND s.vinc_ref=$2 ORDER BY s.data, s.id`,
      [vincTabs, id]).catch(() => []),
    all(`SELECT d.saida_id, SUM(d.qtd) AS q FROM estoque_devolucoes d
         JOIN estoque_saidas s ON s.id=d.saida_id
         WHERE s.vinc_tab = ANY($1::text[]) AND s.vinc_ref=$2 GROUP BY d.saida_id`,
      [vincTabs, id]).catch(() => []),
    all(`SELECT f.nome, e.de, e.ate FROM escala e JOIN funcionarios f ON f.id=e.func_id
         WHERE e.destino=$1 ORDER BY e.de, f.nome`, [`${tab}:${id}`]).catch(() => []),
    one("SELECT gerado_em, atualizado_em, baixa_data, baixa_responsavel, baixa_em FROM entregas_tecnicas WHERE vinc_tab=$1 AND vinc_ref=$2", [tab, id]).catch(() => null),
    // Proposta ligada: pelo projeto (LE) ou pela oportunidade da venda que
    // gerou o projeto. Só código/modelo/status/datas — entrada e resultado
    // da precificação têm valores e não são lidos aqui além do código.
    all(`SELECT p.id, p.status, p.criado_em, p.atualizado_em, p.entrada
         FROM precificacoes p
         WHERE p.projeto_id=$1
            OR p.oportunidade_id IN (SELECT oportunidade_id FROM vendas WHERE destino_tab=$2 AND destino_ref=$1)
         ORDER BY p.id`, [id, tab]).catch(() => []),
    all(`SELECT c.id, c.precificacao_id, c.numero, c.modelo, c.status, c.criado_em FROM contratos c
         JOIN precificacoes p ON p.id=c.precificacao_id
         WHERE p.projeto_id=$1
            OR c.oportunidade_id IN (SELECT oportunidade_id FROM vendas WHERE destino_tab=$2 AND destino_ref=$1)
         ORDER BY c.id`, [id, tab])
      // o contrato aparece com o ID do projeto, mesmo o gerado antes dessa regra
      .then((cs) => Promise.all(cs.map(async (c) => ({ ...c, numero: await require("./contrato").numeroDoContrato({ one }, c.precificacao_id, c.id, c.numero) }))))
      .catch(() => []),
    all(`SELECT quando, papel, acao, tabela, depois FROM trilha
         WHERE (tabela=$1 AND ref=$2) OR (tabela='obra_status' AND ref=$3)
            OR (tabela='projeto_detalhes' AND ref=$2)
         ORDER BY id DESC LIMIT 30`,
      [tab, String(id), `instalacao#${id}#projeto`]).catch(() => []),
  ]);
  const devPor = new Map(devolucoes.map((d) => [Number(d.saida_id), num(d.q)]));
  for (const m of materiais) m.devolvido = devPor.get(Number(m.id)) || 0;

  // Agenda: compromisso que cita o código do projeto no título/descrição.
  const ident = extrairCodigoProjeto(projeto[TABS[tab].codigo], projeto.cliente);
  let agenda = [];
  if (ident.codigo) {
    agenda = await all(
      `SELECT titulo, data, hora_ini, hora_fim, responsavel, categoria
       FROM agenda_itens WHERE ativo=1 AND data IS NOT NULL
         AND (titulo ILIKE $1 OR descricao ILIKE $1)
       ORDER BY data, hora_ini LIMIT 30`,
      [`%${ident.codigo}%`]).catch(() => []);
  }

  // Histórico sanitizado: da trilha só etapa/status, nunca o JSON inteiro
  // (antes/depois podem conter campo financeiro do cadastro).
  const hist = historico.map((h) => {
    const depois = jsonSeguro(h.depois);
    const detalhe = depois.etapa || depois.status_projeto || depois.status_fin
      || depois.status || "";
    return { quando: h.quando, papel: h.papel, acao: h.acao,
      detalhe: detalhe ? `→ ${detalhe}` : "" };
  });

  const propostasLimpa = propostas.map((pr) => {
    const entrada = jsonSeguro(pr.entrada);
    return { status: pr.status, criado_em: pr.criado_em, atualizado_em: pr.atualizado_em,
      codigo: s(entrada.codigo_proposta || entrada.codigo || entrada.numero),
      modelo: s(entrada.modelo) };
  });

  const tela = tab === "seguros" && /^IMS/i.test(s(projeto.numero).trim())
    ? "monitoramento" : TABS[tab].tela;
  return montarAcompanhamento({
    tab, projeto, cliente,
    etapaObra: etapaRow ? etapaRow.etapa : "",
    detalhes: detalhes || {}, servicos, protocolos, materiais, equipe,
    entrega, agenda, propostas: propostasLimpa, contratos, historico: hist,
    pode: permissoesBotoes(usuario, tab, tela),
  });
}

async function rotaAcompanhamento(method, sub, body, query, quem, ip, usuario) {
  if (sub !== "acompanhamento") return { tratado: false };
  if (method !== "GET") throw new ApiError("Método não permitido nesta rota.", 405);
  const q = query || {};
  return { tratado: true, valor: await lerAcompanhamento(q.tab, q.id, usuario) };
}

module.exports = { rotaAcompanhamento, montarAcompanhamento, permissoesBotoes, semValorTexto, ETAPAS_LE };
