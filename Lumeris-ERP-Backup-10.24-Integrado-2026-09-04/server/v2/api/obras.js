"use strict";
// Obras/projetos (Fase 7): porte de vendas/ProjetoStatus.java (obras/projetos*),
// vendas/Protocolos.java (obras/protocolos*), vendas/Instalacoes.java
// (obras/servicos*) e vendas/VendasCrm.java painelObras/mudarStatus + despacho
// de obras (obras/painel, obras/status), com o mesmo contrato JSON do Java.
//
// Regras preservadas:
// - Etapa única do projeto (kit -> instalação -> homologação): mudar pela ficha
//   pode avançar e voltar; pelo protocolo/serviço só avança (soAvancar).
// - Homologação pelo protocolo (tipo contém "homolog" + status final) e avanço
//   pelo serviço "instalação de projeto" (programada/em_andamento/concluida).
// - Efeitos no Financeiro (instalacao): homologado/data_homologacao e
//   status_projeto só sobe (EM ANDAMENTO/EXECUTADO, nunca rebaixa nem finaliza);
//   compra_kit gravado na ficha. Valor do contrato (venda_valor) NÃO é exposto
//   nestas rotas no Java — só compra_kit, para quem já passou pela guarda de
//   abas (auth.usuarioPode); nenhuma permissão fina interna além dos
//   responsáveis em protocolos-opcoes (chefe/gestor vê todos, demais só a si).
// - Não toca material/estoque_auto/estoque_manual do projeto: a sincronização
//   do estoque (estoque-base.sincronizarProjetos, PROJ_TABS) continua dona
//   desses campos.
// - Erros como no Java: IllegalArgumentException e o NoSuchElementException
//   capturado dentro de VendasCrm.rota viram ApiError 400 ({erro}); só a rota
//   de obras desconhecida (fora do try) é 404.
// - Trilha dentro da mesma transação da escrita (registrarTrilha do
//   estoque-base); por/criado_por/atualizado_por = nome do usuário logado
//   (Trilha.lancador/AUTOR do Java), papel da trilha = quem (rótulo).
const { one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const {
  truthy, ou, s, str, num, toInt, parseDate, hojeIso, somarDias, diffDias, wd, asMap,
} = require("./_util");
const { registrarTrilha } = require("./estoque-base");
const { round2 } = require("./financeiro");
const { extrairCodigoProjeto } = require("./projeto-codigo");
// Identificação visível do projeto = código comercial (MN/LE/LSS...), nunca
// APP1 interno; nome sem o código embutido. Só exibição, dado intacto.
function identProjeto(obj, chaveCodigo) {
  const e = extrairCodigoProjeto(obj[chaveCodigo], obj.cliente);
  obj[chaveCodigo] = e.codigo || null;
  if (e.nome) obj.cliente = e.nome;
  return obj;
}

const poolDb = { one, all };
const ok = (valor) => ({ tratado: true, valor });
const nao = () => ({ tratado: false });
const digitos = (t) => /^\d+$/.test(String(t || ""));

// NoSuchElementException dentro do despacho de obras vira 400 (VendasCrm.rota).
const naoAchou = (msg) => { throw new ApiError(msg); };

function agora() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function agoraTxt() { return agora().replace("T", " "); }
const iso = (v) => parseDate(v);
// Data estrita AAAA-MM-DD (LocalDate.parse do Java) para textos vindos do banco.
function dataEstrita(v) {
  const t = str(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? parseDate(t) : null;
}
const colapsar = (v) => str(v).trim().split(/\s+/).filter(Boolean).join(" ");

// Contexto de quem escreve: quem = rótulo p/ trilha, lancador = nome (AUTOR).
function contexto(opts = {}) {
  const usuario = opts.usuario || null;
  const quem = opts.quem || (usuario ? `${usuario.usuario} (${usuario.tipo})` : "sistema");
  const lancador = usuario && truthy(usuario.nome) ? str(usuario.nome) : quem;
  return { quem, ip: opts.ip || null, usuario, lancador, ctx: opts.ctx || null };
}
const chefe = (usuario) => !usuario || usuario.tipo === "admin" || usuario.tipo === "master";
const gestor = (usuario) => !!usuario && truthy(usuario.gestor) && !chefe(usuario);

// Agenda.pessoas(con, false): nomes dos logins não bloqueados.
async function pessoasNomes(db) {
  try {
    const rows = await db.all(
      "SELECT id, nome FROM acesso_usuarios WHERE bloqueado=0 ORDER BY lower(nome)");
    return rows.map((r) => r.nome);
  } catch { return []; }
}

// Tabelas.update(con, "instalacao", ...) reduzido aos campos que obras grava:
// update tipado + trilha "alterar" (diff) + centro de custo do projeto
// (Centros.sincronizarLinha), tudo na mesma transação. Não mexe em material.
async function atualizarInstalacao(ctx, ref, pay, c) {
  const cols = Object.keys(pay);
  if (!cols.length) return;
  const antes = await ctx.one("SELECT * FROM instalacao WHERE id=$1", [ref]);
  await ctx.query(
    `UPDATE instalacao SET ${cols.map((col, i) => `${col}=$${i + 1}`).join(",")} WHERE id=$${cols.length + 1}`,
    [...cols.map((col) => pay[col]), ref]);
  if (antes) {
    await registrarTrilha(ctx, c.quem, c.ip, "alterar", "instalacao", ref,
      antes, await ctx.one("SELECT * FROM instalacao WHERE id=$1", [ref]));
    const idv = s(antes.id_projeto).trim(), cli = s(antes.cliente).trim();
    const nome = idv && cli ? `${idv} - ${cli}` : idv || cli || null;
    if (nome) {
      await ctx.query(
        "INSERT INTO centros_custo (nome, origem, criado_em) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
        [nome, "Instalação", agoraTxt()]);
    }
  }
}

// =====================================================================
// ProjetoStatus.java — obras/projetos*
// =====================================================================
const ETAPAS = ["AGUARDANDO COMPRA DO KIT", "KIT COMPRADO", "KIT ENTREGUE",
  "INSTALAÇÃO AGENDADA", "EM INSTALAÇÃO", "INSTALAÇÃO CONCLUÍDA",
  "EM HOMOLOGAÇÃO", "HOMOLOGADO"];
const GRUPO = {};
ETAPAS.forEach((e, i) => { GRUPO[e] = i < 3 ? "kit" : i < 6 ? "instalacao" : "homologacao"; });
const SETOR_PROJETO = "projeto";
const STATUS_FIN = ["A INICIAR", "EM ANDAMENTO", "EXECUTADO", "FINALIZADO"];
const FIM_PROTOCOLO = new Set(["Concluído", "Medidor substituído", "Ligação concluída"]);
const CAMPOS_DETALHES = ["kit_fornecedor", "kit_fornecedor_id", "kit_nf", "kit_data_compra",
  "kit_previsao", "kit_entrega", "inst_agendada", "inst_equipe", "inst_inicio", "inst_fim",
  "homol_protocolo", "homol_pedido", "obs"];
const DATAS_DETALHES = new Set(["kit_data_compra", "kit_previsao", "kit_entrega",
  "inst_agendada", "inst_inicio", "inst_fim", "homol_pedido"]);

async function etapaAtual(db, ref) {
  const r = await db.one(
    "SELECT etapa FROM obra_status WHERE vinc_tab='instalacao' AND vinc_ref=$1 AND setor=$2",
    [ref, SETOR_PROJETO]);
  return r ? str(r.etapa) : ETAPAS[0];
}
async function projetoInstalacao(db, ref) {
  const r = await db.one("SELECT * FROM instalacao WHERE id=$1", [ref]);
  if (!r) naoAchou("Projeto não encontrado.");
  return r;
}
async function detalhesProjeto(db, ref) {
  return (await db.one("SELECT * FROM projeto_detalhes WHERE vinc_ref=$1", [ref])) || {};
}

// ProjetoStatus.sincronizarFin: homologado/data e status_projeto (só sobe).
async function sincronizarFin(ctx, ref, etapa, dataHomol, c) {
  const p = await projetoInstalacao(ctx, ref);
  const pay = {};
  const n = ETAPAS.indexOf(etapa);
  if (etapa === "HOMOLOGADO") {
    if (p.homologado !== "Sim" || (dataHomol !== null && dataHomol !== undefined && dataHomol !== p.data_homologacao)) {
      pay.homologado = "Sim";
      pay.data_homologacao = dataHomol !== null && dataHomol !== undefined ? dataHomol
        : truthy(p.data_homologacao) ? p.data_homologacao : hojeIso();
    }
  } else if (p.homologado === "Sim") {
    pay.homologado = "Não";
    pay.data_homologacao = null;
  }
  const atual = s(p.status_projeto).trim().toUpperCase();
  const pos = Math.max(STATUS_FIN.indexOf(atual), 0);
  let alvo = null;
  if (n >= ETAPAS.indexOf("INSTALAÇÃO CONCLUÍDA")) alvo = 2;
  else if (n >= ETAPAS.indexOf("EM INSTALAÇÃO")) alvo = 1;
  if (alvo !== null && pos < alvo) pay.status_projeto = STATUS_FIN[alvo];
  if (Object.keys(pay).length) await atualizarInstalacao(ctx, ref, pay, c);
}

async function mudarEtapaInterno(ctx, ref, etapa0, dataHomol, soAvancar, origem, c) {
  const et = s(etapa0).toUpperCase();
  if (!ETAPAS.includes(et)) throw new ApiError("Etapa inválida.");
  await projetoInstalacao(ctx, ref);
  const antes = await etapaAtual(ctx, ref);
  if (soAvancar && ETAPAS.indexOf(et) <= ETAPAS.indexOf(antes)) return antes;
  if (et !== antes) {
    await ctx.query(
      "INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, por, atualizado_em) " +
      "VALUES ('instalacao',$1,$2,$3,$4,$5) ON CONFLICT (vinc_tab, vinc_ref, setor) " +
      "DO UPDATE SET etapa=EXCLUDED.etapa, por=EXCLUDED.por, atualizado_em=EXCLUDED.atualizado_em",
      [ref, SETOR_PROJETO, et, c.lancador, agora()]);
    const depois = { etapa: et };
    if (origem !== null && origem !== undefined) depois.origem = origem;
    await registrarTrilha(ctx, c.quem, c.ip, "status", "obra_status",
      `instalacao#${ref}#${SETOR_PROJETO}`, { etapa: antes }, depois);
  }
  await sincronizarFin(ctx, ref, et, dataHomol, c);
  return et;
}

// Reutilizável (entrega futura/protocolos/serviços):
// mudarEtapa(ref, etapa, { dataHomol, soAvancar, origem, quem, ip, usuario, ctx })
// Sem ctx, abre a própria transação; com ctx, entra na transação do chamador.
async function mudarEtapa(ref0, etapa0, opts = {}) {
  const ref = toInt(ref0);
  const c = contexto(opts);
  const fn = (ctx) => mudarEtapaInterno(ctx, ref, etapa0,
    opts.dataHomol === undefined ? null : opts.dataHomol,
    !!opts.soAvancar, opts.origem === undefined ? null : opts.origem, c);
  return c.ctx ? fn(c.ctx) : transacao(fn);
}

// ProjetoStatus.homologadoPeloProtocolo(protocolo, opts): só avança p/ HOMOLOGADO.
async function homologadoPeloProtocolo(prot, opts = {}) {
  if (!prot || prot.vinc_tab !== "instalacao" || !truthy(prot.vinc_ref)) return;
  if (!s(prot.tipo).toLowerCase().includes("homolog") || !FIM_PROTOCOLO.has(s(prot.status))) return;
  const data = truthy(prot.conclusao) ? str(prot.conclusao) : hojeIso();
  await mudarEtapa(prot.vinc_ref, "HOMOLOGADO",
    { ...opts, dataHomol: data, soAvancar: true, origem: `protocolo ${prot.numero_interno}` });
}

// ProjetoStatus.peloServico(ref, status, opts): serviço avança a etapa, sem voltar.
async function peloServico(ref, status, opts = {}) {
  const alvo = {
    programada: "INSTALAÇÃO AGENDADA",
    em_andamento: "EM INSTALAÇÃO",
    concluida: "INSTALAÇÃO CONCLUÍDA",
  }[status] || null;
  if (alvo !== null && truthy(ref)) {
    await mudarEtapa(ref, alvo, { ...opts, dataHomol: null, soAvancar: true, origem: "Instalações" });
  }
}

async function listarProjetos(db, q) {
  const st = new Map(), det = new Map(), prots = new Map();
  for (const r of await db.all(
    "SELECT * FROM obra_status WHERE vinc_tab='instalacao' AND setor=$1", [SETOR_PROJETO])) {
    st.set(toInt(r.vinc_ref), r);
  }
  for (const r of await db.all("SELECT * FROM projeto_detalhes")) det.set(toInt(r.vinc_ref), r);
  for (const r of await db.all(
    "SELECT vinc_ref, numero_interno, status FROM protocolos " +
    "WHERE vinc_tab='instalacao' AND vinc_ref IS NOT NULL ORDER BY id")) {
    const k = toInt(r.vinc_ref);
    if (!prots.has(k)) prots.set(k, []);
    prots.get(k).push(`${r.numero_interno} · ${r.status}`);
  }
  const hoje = hojeIso();
  const out = [];
  for (const r of await db.all(
    "SELECT id, id_projeto, cliente, cliente_id, empresa, vendedor, inicio, modulos, compra_kit, " +
    "status_projeto, homologado, data_homologacao, data_conclusao, equipe " +
    "FROM instalacao ORDER BY id DESC")) {
    const id = toInt(r.id);
    const sRow = st.get(id) || null;
    const d = det.get(id) || {};
    const et = sRow ? str(sRow.etapa) : ETAPAS[0];
    if (q && truthy(q.ocultar_finalizados) && et === "HOMOLOGADO" &&
        s(r.status_projeto).toUpperCase() === "FINALIZADO") continue;
    const desde = sRow && truthy(sRow.atualizado_em) ? sRow.atualizado_em : r.inicio;
    let dias = null;
    if (truthy(desde)) {
      const ds = dataEstrita(desde);
      dias = ds ? diffDias(ds, hoje) : null;
    }
    out.push(identProjeto({
      vinc_tab: "instalacao", vinc_ref: r.id, id_projeto: r.id_projeto, cliente: r.cliente, cliente_id: r.cliente_id,
      empresa: r.empresa, vendedor: r.vendedor, data: r.inicio, modulos: r.modulos,
      compra_kit: r.compra_kit, status_projeto: r.status_projeto, homologado: r.homologado,
      data_homologacao: r.data_homologacao, entrega_tecnica: r.data_conclusao, equipe: r.equipe,
      coluna: et, grupo: GRUPO[et] === undefined ? null : GRUPO[et], dias_etapa: dias,
      por: sRow ? sRow.por : null,
      kit_fornecedor: d.kit_fornecedor === undefined ? null : d.kit_fornecedor,
      kit_previsao: d.kit_previsao === undefined ? null : d.kit_previsao,
      inst_agendada: d.inst_agendada === undefined ? null : d.inst_agendada,
      protocolos: prots.get(id) || [],
    }, "id_projeto"));
  }
  await require("./cliente-codigo").enriquecerCodigos(db.all.bind(db), out);
  return out;
}

async function fichaProjeto(db, ref) {
  const p = await projetoInstalacao(db, ref);
  const prots = await db.all(
    "SELECT id, numero_interno, numero, tipo, concessionaria, status, prazo FROM protocolos " +
    "WHERE vinc_tab='instalacao' AND vinc_ref=$1 ORDER BY id DESC", [ref]);
  let servs;
  try {
    servs = await db.all(
      "SELECT id, tipo, status, data_prevista, data_conclusao, responsavel FROM servicos " +
      "WHERE vinc_tab='instalacao' AND vinc_ref=$1 ORDER BY id DESC", [ref]);
  } catch { servs = []; }
  const hist = await db.all(
    "SELECT quando, papel, antes, depois FROM trilha WHERE tabela='obra_status' AND ref=$1 " +
    "ORDER BY id DESC LIMIT 30", [`instalacao#${ref}#${SETOR_PROJETO}`]);
  const forn = (await db.all(
    "SELECT id, nome, fantasia FROM estoque_fornecedores WHERE COALESCE(ativo,1)=1 " +
    "ORDER BY lower(COALESCE(fantasia, nome))"))
    .map((r) => ({ id: r.id, nome: truthy(r.fantasia) ? r.fantasia : r.nome }));
  const proj = {};
  for (const k of ["id", "id_projeto", "cliente", "empresa", "vendedor", "inicio", "modulos",
    "compra_kit", "status_projeto", "homologado", "data_homologacao", "data_conclusao", "equipe"]) {
    proj[k] = p[k] === undefined ? null : p[k];
  }
  identProjeto(proj, "id_projeto");
  return {
    projeto: proj, etapa: await etapaAtual(db, ref), detalhes: await detalhesProjeto(db, ref),
    protocolos: prots, servicos: servs, historico: hist, fornecedores: forn, etapas: ETAPAS,
  };
}

async function salvarProjeto(ref, d, c) {
  const p = await projetoInstalacao(poolDb, ref);
  const det = {};
  for (const k of CAMPOS_DETALHES) {
    if (!(k in d)) continue;
    const v = d[k];
    if (DATAS_DETALHES.has(k)) det[k] = iso(v);
    else if (k === "kit_fornecedor_id") {
      const sv = s(v);
      det[k] = digitos(sv) ? Number(sv) : null;
    } else if (v === null || v === undefined) det[k] = null;
    else {
      const t = colapsar(v);
      det[k] = t === "" ? null : t.slice(0, 500);
    }
  }
  if (truthy(det.kit_fornecedor_id)) {
    const f = await one("SELECT nome, fantasia FROM estoque_fornecedores WHERE id=$1",
      [det.kit_fornecedor_id]);
    if (!f) throw new ApiError("Fornecedor não encontrado.");
    det.kit_fornecedor = truthy(f.fantasia) ? f.fantasia : f.nome;
  }
  // Validações antes de gravar (o Java gravava os detalhes antes de validar
  // compra_kit/etapa; aqui a ficha é atômica — erro não deixa gravação parcial).
  let compraKit; // undefined = campo ausente
  if ("compra_kit" in d) {
    compraKit = s(d.compra_kit).trim() !== "" ? round2(num(d.compra_kit)) : null;
    if (compraKit !== null && compraKit < 0) {
      throw new ApiError("O valor do kit não pode ser negativo.");
    }
  }
  if (truthy(d.etapa) && !ETAPAS.includes(s(d.etapa).toUpperCase())) {
    throw new ApiError("Etapa inválida.");
  }
  await transacao(async (ctx) => {
    if (Object.keys(det).length) {
      const antes = await detalhesProjeto(ctx, ref);
      det.atualizado_por = c.lancador;
      det.atualizado_em = agora();
      const cols = Object.keys(det);
      await ctx.query(
        `INSERT INTO projeto_detalhes (vinc_ref, ${cols.join(",")}) ` +
        `VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(",")}) ` +
        `ON CONFLICT (vinc_ref) DO UPDATE SET ${cols.map((col) => `${col}=EXCLUDED.${col}`).join(",")}`,
        [ref, ...cols.map((col) => det[col])]);
      await registrarTrilha(ctx, c.quem, c.ip, "alterar", "projeto_detalhes", ref,
        Object.keys(antes).length ? antes : null, det);
    }
    if (compraKit !== undefined) {
      const atualD = p.compra_kit === null || p.compra_kit === undefined ? null : num(p.compra_kit);
      if (compraKit !== atualD) await atualizarInstalacao(ctx, ref, { compra_kit: compraKit }, c);
    }
    if (truthy(d.etapa)) {
      await mudarEtapaInterno(ctx, ref, d.etapa, iso(d.data_homologacao), false, null, c);
    } else if ("data_homologacao" in d && (await etapaAtual(ctx, ref)) === "HOMOLOGADO" &&
               iso(d.data_homologacao) !== null) {
      await sincronizarFin(ctx, ref, "HOMOLOGADO", iso(d.data_homologacao), c);
    }
  });
  return fichaProjeto(poolDb, ref);
}

// =====================================================================
// VendasCrm.java — obras/painel e obras/status (status por setor, quadro antigo)
// =====================================================================
const SETORES = {
  vendas: ["PENDENTE ENVIO DE DOCUMENTOS", "DOCUMENTOS ENVIADOS",
    "AGUARDANDO STATUS DA HOMOLOGAÇÃO", "CONCLUÍDO"],
  kit: ["AGUARDANDO COMPRA", "COMPRADO", "EM TRÂNSITO", "ENTREGUE"],
  instalacao: ["A AGENDAR", "AGENDADA", "EM EXECUÇÃO", "CONCLUÍDA"],
  homologacao: ["A PROTOCOLAR", "PROTOCOLADA", "EM ANÁLISE", "APROVADA", "REPROVADA"],
};
// VendasCrm.inteiro: float truncado; inválido/vazio vira null.
const FLOAT_PY = /^[+-]?((\d(_?\d)*)?\.?\d(_?\d)*([eE][+-]?\d(_?\d)*)?|\d(_?\d)*\.|inf|infinity|nan)$/i;
function inteiro(v) {
  if (v === null || v === undefined || v === "") return null;
  let f;
  if (typeof v === "boolean") f = v ? 1 : 0;
  else if (typeof v === "number") f = v;
  else {
    const t = String(v).trim();
    if (!FLOAT_PY.test(t)) return null;
    f = Number(t.replace(/_/g, ""));
  }
  return Number.isFinite(f) ? Math.trunc(f) : null;
}
// VendasCrm.txt: str(v).strip() com teto; vazio vira null (sem colapsar espaços).
function txtVendas(v, limite = 500) {
  let t = v === null || v === undefined ? "" : str(v).trim();
  if (t.length > limite) t = t.slice(0, limite);
  return t === "" ? null : t;
}

async function painelObras(setor) {
  if (!SETORES[setor]) throw new ApiError("Setor inválido.");
  const st = new Map();
  for (const r of await all("SELECT * FROM obra_status WHERE setor=$1", [setor])) {
    st.set(`${r.vinc_tab}:${toInt(r.vinc_ref)}`, r);
  }
  const out = [];
  for (const [tab, campoData] of [["instalacao", "inicio"], ["manutencao", "data"]]) {
    if (setor === "kit" && tab !== "instalacao") continue;
    for (const r of await all(
      `SELECT id, id_projeto, cliente, empresa, vendedor, ${campoData} AS data FROM ${tab} ORDER BY id DESC`)) {
      const sRow = st.get(`${tab}:${toInt(r.id)}`) || null;
      out.push(identProjeto({
        vinc_tab: tab, vinc_ref: r.id, id_projeto: r.id_projeto, cliente: r.cliente,
        empresa: r.empresa, vendedor: r.vendedor, data: r.data,
        coluna: sRow ? sRow.etapa : SETORES[setor][0],
        obs: sRow ? sRow.obs : null, por: sRow ? sRow.por : null,
        atualizado_em: sRow ? sRow.atualizado_em : null,
      }, "id_projeto"));
    }
  }
  return out;
}

async function mudarStatusSetor(d, c) {
  const tab = d.vinc_tab;
  const ref = inteiro(d.vinc_ref);
  const setor = s(d.setor);
  if (!["instalacao", "manutencao"].includes(tab) || ref === null || ref === 0 || !SETORES[setor]) {
    throw new ApiError("Projeto ou setor inválido.");
  }
  const etapa = s(d.etapa).toUpperCase();
  if (!SETORES[setor].includes(etapa)) throw new ApiError("Etapa inválida para este setor.");
  if (!(await one(`SELECT 1 AS ok FROM ${tab} WHERE id=$1`, [ref]))) {
    naoAchou("Projeto não encontrado.");
  }
  await transacao(async (ctx) => {
    const antes = await ctx.one(
      "SELECT etapa FROM obra_status WHERE vinc_tab=$1 AND vinc_ref=$2 AND setor=$3",
      [tab, ref, setor]);
    await ctx.query(
      "INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, obs, por, atualizado_em) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (vinc_tab, vinc_ref, setor) " +
      "DO UPDATE SET etapa=EXCLUDED.etapa, obs=EXCLUDED.obs, por=EXCLUDED.por, " +
      "atualizado_em=EXCLUDED.atualizado_em",
      [tab, ref, setor, etapa, txtVendas(d.obs), c.lancador, agora()]);
    await registrarTrilha(ctx, c.quem, c.ip, "status", "obra_status", `${tab}#${ref}#${setor}`,
      { etapa: antes ? antes.etapa : null }, { etapa });
  });
  return { ok: true };
}

// =====================================================================
// Protocolos.java — obras/protocolos*
// =====================================================================
const PROT_STATUS = ["Não se aplica", "Novo", "Em preparação", "Protocolado", "Em análise",
  "Aguardando documentos", "Aguardando cliente", "Aguardando concessionária",
  "Pendência técnica", "Projeto aprovado", "Projeto reprovado", "Instalação liberada",
  "Concluído", "Cancelado", "Medidor substituído", "Indeferido", "Inversão de fluxo",
  "Projeto cancelado", "Ligação concluída", "Cadastro atualizado"];
const PROT_TOM = {};
for (const x of ["Protocolado", "Em análise", "Aguardando documentos", "Aguardando cliente",
  "Aguardando concessionária", "Inversão de fluxo"]) PROT_TOM[x] = "warn";
for (const x of ["Pendência técnica", "Projeto reprovado", "Cancelado", "Indeferido",
  "Projeto cancelado"]) PROT_TOM[x] = "bad";
for (const x of ["Projeto aprovado", "Instalação liberada", "Concluído", "Medidor substituído",
  "Ligação concluída", "Cadastro atualizado"]) PROT_TOM[x] = "ok";
const PROT_CANCELADOS = new Set(["Cancelado", "Projeto cancelado", "Indeferido"]);
const PROT_FECHADOS = new Set(["Não se aplica", "Projeto reprovado", "Instalação liberada",
  "Concluído", "Medidor substituído", "Ligação concluída", "Cadastro atualizado"]);
const PROT_CONDICOES = { aberto: "Aberto", atrasado: "Em atraso", cancelado: "Cancelado", fechado: "Fechado" };
const PROT_PRIORIDADES = { baixa: "Baixa", media: "Média", alta: "Alta" };
const PROT_PARADO_DIAS = 15;
const PROT_ANTIGOS = {
  ABERTO: "Novo", "EM ANÁLISE": "Em análise", "PENDÊNCIA": "Pendência técnica",
  APROVADO: "Projeto aprovado", REPROVADO: "Projeto reprovado", CANCELADO: "Cancelado",
};
const PROT_TABS = ["instalacao", "manutencao", "preventiva", "seguros"];
const CHECKLIST_MODELO = {
  homolog: ["ART", "Projeto elétrico", "Procuração", "Documento do cliente",
    "Conta de energia", "Memorial descritivo", "Formulários da concessionária"],
};
const SITUACOES_DOC = { pendente: "Pendente", enviado: "Enviado", aprovado: "Aprovado", rejeitado: "Rejeitado" };
const CAMPOS_PROT = ["numero_interno", "numero", "tipo", "concessionaria", "cliente_nome",
  "cliente_id", "cidade", "uc", "vinc_tab", "vinc_ref", "condicao", "status", "responsavel",
  "prioridade", "abertura", "prazo", "data_prevista", "conclusao", "obs", "checklist"];

// Protocolos.txt: colapsa espaços, teto, vazio vira null.
function txtProt(v, limite) {
  let t = v === null || v === undefined ? "" : colapsar(v);
  if (t.length > limite) t = t.slice(0, limite);
  return t === "" ? null : t;
}
// Json.lista: texto inválido lança "JSON inválido" (400); não-lista vira [].
function listaJsonEstrita(v) {
  let parsed;
  try { parsed = JSON.parse(truthy(v) ? str(v) : "[]"); }
  catch { throw new ApiError("JSON inválido"); }
  return Array.isArray(parsed) ? parsed : [];
}

async function listasProtocolo(db) {
  const out = { tipo: [], concessionaria: [] };
  for (const r of await db.all(
    "SELECT id, lista, nome FROM protocolo_listas ORDER BY lower(nome)")) {
    const k = str(r.lista);
    if (!out[k]) out[k] = [];
    out[k].push({ id: r.id, nome: r.nome });
  }
  return out;
}
async function salvarListaProtocolo(d, c) {
  const lista = d.lista;
  const nome = txtProt(d.nome, 80);
  if (!["tipo", "concessionaria"].includes(lista) || nome === null) {
    throw new ApiError("Informe o nome.");
  }
  await transacao(async (ctx) => {
    await ctx.query(
      "INSERT INTO protocolo_listas (lista, nome) VALUES ($1,$2) ON CONFLICT DO NOTHING",
      [lista, nome]);
    await registrarTrilha(ctx, c.quem, c.ip, "criar", "protocolo_listas", `${lista}:${nome}`,
      null, { lista, nome });
  });
  return listasProtocolo(poolDb);
}
async function excluirListaProtocolo(lid, c) {
  await transacao(async (ctx) => {
    const antes = await ctx.one("SELECT * FROM protocolo_listas WHERE id=$1", [lid]);
    if (antes) {
      await ctx.query("DELETE FROM protocolo_listas WHERE id=$1", [lid]);
      await registrarTrilha(ctx, c.quem, c.ip, "excluir", "protocolo_listas", lid, antes, null);
    }
  });
  return listasProtocolo(poolDb);
}

function statusProtocolo(v) {
  const t = s(v).trim();
  if (PROT_ANTIGOS[t.toUpperCase()]) return PROT_ANTIGOS[t.toUpperCase()];
  for (const st of PROT_STATUS) if (st.toLowerCase() === t.toLowerCase()) return st;
  throw new ApiError("Status inválido.");
}
function checklistTexto(v) {
  let itens;
  if (Array.isArray(v)) itens = v;
  else if (typeof v === "string") itens = listaJsonEstrita(v === "" ? "[]" : v);
  else itens = [];
  const out = [];
  for (const it0 of itens.slice(0, 40)) {
    const it = asMap(it0);
    let nome = colapsar(s(it.nome));
    if (nome.length > 80) nome = nome.slice(0, 80);
    const sit = truthy(it.situacao) ? str(it.situacao) : "pendente";
    if (nome !== "") out.push({ nome, situacao: SITUACOES_DOC[sit] ? sit : "pendente" });
  }
  if (!out.length) return null;
  // Json.dumps do Java/Python: separadores ", " e ": ".
  return `[${out.map((i) =>
    `{"nome": ${JSON.stringify(i.nome)}, "situacao": ${JSON.stringify(i.situacao)}}`).join(", ")}]`;
}
function modeloChecklist(tipo) {
  const t = s(tipo).toLowerCase();
  for (const [k, nomes] of Object.entries(CHECKLIST_MODELO)) {
    if (t.includes(k)) return nomes.map((nome) => ({ nome, situacao: "pendente" }));
  }
  return [];
}

function limpaProtocolo(d, parcial) {
  const out = {};
  for (const k of CAMPOS_PROT) {
    if (!(k in d)) continue;
    const v = d[k];
    if (k === "vinc_ref" || k === "cliente_id") {
      const t = s(v).trim();
      out[k] = digitos(t) ? Number(t) : null;
    } else if (["abertura", "prazo", "data_prevista", "conclusao"].includes(k)) out[k] = iso(v);
    else if (k === "numero") out[k] = txtProt(v, 15);
    else if (k === "obs") {
      const t = s(v).trim();
      out[k] = t === "" ? null : t.slice(0, 2000);
    } else if (k === "checklist") out[k] = checklistTexto(v);
    else out[k] = txtProt(v, 200);
  }
  if (out.vinc_tab !== null && out.vinc_tab !== undefined && !PROT_TABS.includes(out.vinc_tab)) {
    throw new ApiError("Projeto inválido.");
  }
  if ("vinc_tab" in out && !truthy(out.vinc_ref)) out.vinc_tab = null;
  if ("status" in out) out.status = statusProtocolo(truthy(out.status) ? out.status : "Novo");
  if ("condicao" in out) {
    let cond = (truthy(out.condicao) ? str(out.condicao) : "aberto").toLowerCase();
    if (cond === "atrasado") cond = "aberto";
    if (!PROT_CONDICOES[cond]) throw new ApiError("Condição inválida.");
    out.condicao = cond;
  }
  if ("prioridade" in out) {
    const pri = (truthy(out.prioridade) ? str(out.prioridade) : "media").toLowerCase();
    if (!PROT_PRIORIDADES[pri]) throw new ApiError("Prioridade inválida.");
    out.prioridade = pri;
  }
  if (!parcial && !truthy(out.tipo)) throw new ApiError("Informe o tipo de atividade.");
  return out;
}

function condicaoProtocolo(r, hoje) {
  const cond = (truthy(r.condicao) ? str(r.condicao) : "aberto").toLowerCase();
  if (cond === "cancelado" || cond === "fechado") return cond;
  if (r.status !== null && r.status !== undefined && PROT_CANCELADOS.has(r.status)) return "cancelado";
  if (r.status !== null && r.status !== undefined && PROT_FECHADOS.has(r.status)) return "fechado";
  return truthy(r.prazo) && str(r.prazo) < hoje ? "atrasado" : "aberto";
}

// Protocolos.projeto: código + cliente do projeto vinculado (por aba).
const CAMPO_CODIGO_PROT = {
  instalacao: "id_projeto", manutencao: "id_projeto",
  preventiva: "id_contrato", seguros: "numero",
};
async function projetoProtocolo(db, tab, ref) {
  if (typeof tab !== "string" || !PROT_TABS.includes(tab) || !truthy(ref)) return null;
  return db.one(
    `SELECT ${CAMPO_CODIGO_PROT[tab]} AS cod, cliente FROM ${tab} WHERE id=$1`, [toInt(ref)]);
}
async function projetosVinculadosProt(db, rows) {
  const mapa = new Map();
  for (const tab of PROT_TABS) {
    const refs = [...new Set(rows
      .filter((r) => r.vinc_tab === tab && truthy(r.vinc_ref))
      .map((r) => toInt(r.vinc_ref)))];
    if (!refs.length) continue;
    for (const r of await db.all(
      `SELECT id, ${CAMPO_CODIGO_PROT[tab]} AS cod, cliente, cliente_id FROM ${tab} ` +
      `WHERE id IN (${refs.map((_, i) => `$${i + 1}`).join(",")})`, refs)) {
      mapa.set(`${tab}:${toInt(r.id)}`, r);
    }
  }
  return mapa;
}

async function listarProtocolos(db) {
  const hoje = hojeIso();
  const rows = await db.all("SELECT * FROM protocolos ORDER BY id DESC");
  const vinculados = await projetosVinculadosProt(db, rows);
  for (const r of rows) {
    const lista = listaJsonEstrita(r.checklist);
    r.checklist = lista;
    r.docs_pendentes = lista.filter((item) => {
      const sit = asMap(item).situacao;
      return sit === "pendente" || sit === "rejeitado";
    }).length;
    const ca = condicaoProtocolo(r, hoje);
    r.condicao_atual = ca;
    r.atrasado = ca === "atrasado";
    r.coluna = r.status;
    r.tom = PROT_TOM[s(r.status)] || "";
    const p = typeof r.vinc_tab === "string" && PROT_TABS.includes(r.vinc_tab) && truthy(r.vinc_ref)
      ? vinculados.get(`${r.vinc_tab}:${toInt(r.vinc_ref)}`) || null : null;
    r.projeto = p ? (extrairCodigoProjeto(p.cod, p.cliente).codigo || extrairCodigoProjeto(p.cod, p.cliente).nome || null) : null;
    r.cliente_id = p ? p.cliente_id : null;
    r.cliente = truthy(r.cliente_nome) ? r.cliente_nome : (p ? p.cliente : null);
    const prazo = truthy(r.prazo) ? dataEstrita(r.prazo) : null;
    r.dias_prazo = prazo ? diffDias(hoje, prazo) : null;
    let mov = s(ou(r.ultima_mov, ou(r.atualizado_em, ou(r.criado_em, ""))));
    if (mov.length > 10) mov = mov.slice(0, 10);
    r.ultima_mov = mov === "" ? null : mov;
    const movData = mov === "" ? null : dataEstrita(mov);
    r.parado = !!movData && (ca === "aberto" || ca === "atrasado") &&
      diffDias(movData, hoje) > PROT_PARADO_DIAS;
  }
  await require("./cliente-codigo").enriquecerCodigos(db.all.bind(db), rows);
  return rows;
}

async function proximoInterno(db) {
  let n = 0;
  for (const r of await db.all(
    "SELECT numero_interno FROM protocolos WHERE numero_interno LIKE 'PRT-%'")) {
    const v = str(r.numero_interno);
    const tail = v.length > 4 ? v.slice(4) : "";
    if (digitos(tail)) n = Math.max(n, Number(tail));
  }
  return `PRT-${String(n + 1).padStart(4, "0")}`;
}

async function salvarProtocolo(d, pid0, c) {
  const p = limpaProtocolo(d, pid0 !== null);
  if (truthy(p.vinc_tab) && truthy(p.vinc_ref) &&
      !(await projetoProtocolo(poolDb, p.vinc_tab, p.vinc_ref))) {
    throw new ApiError("Projeto não encontrado.");
  }
  const ag = agora();
  const pid = await transacao(async (ctx) => {
    if (pid0 === null) {
      if (!("status" in p)) p.status = "Novo";
      if (!("condicao" in p)) p.condicao = "aberto";
      if (!("prioridade" in p)) p.prioridade = "media";
      p.abertura = truthy(p.abertura) ? p.abertura : hojeIso();
      if (!truthy(p.checklist) && modeloChecklist(p.tipo).length) {
        p.checklist = checklistTexto(modeloChecklist(p.tipo));
      }
      p.numero_interno = await proximoInterno(ctx);
      p.criado_por = c.lancador;
      p.criado_em = ag;
      p.atualizado_em = ag;
      p.ultima_mov = ag;
      const cols = Object.keys(p);
      const r = await ctx.one(
        `INSERT INTO protocolos (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
        cols.map((col) => p[col]));
      await registrarTrilha(ctx, c.quem, c.ip, "criar", "protocolos", r.id, null, p);
      return r.id;
    }
    const antes = await ctx.one("SELECT * FROM protocolos WHERE id=$1", [pid0]);
    if (!antes) naoAchou("Protocolo não encontrado.");
    delete p.numero_interno;
    if (Object.keys(p).length) {
      p.atualizado_em = ag;
      // Como no Java: status/condicao ausentes (null) != gravados => ultima_mov.
      for (const k of ["status", "condicao"]) {
        if ((p[k] === undefined ? null : p[k]) !== antes[k]) { p.ultima_mov = ag; break; }
      }
      const cols = Object.keys(p);
      await ctx.query(
        `UPDATE protocolos SET ${cols.map((col, i) => `${col}=$${i + 1}`).join(",")} WHERE id=$${cols.length + 1}`,
        [...cols.map((col) => p[col]), pid0]);
      await registrarTrilha(ctx, c.quem, c.ip, "alterar", "protocolos", pid0, antes,
        await ctx.one("SELECT * FROM protocolos WHERE id=$1", [pid0]));
    }
    return pid0;
  });
  const fin = (await listarProtocolos(poolDb)).find((r) => toInt(r.id) === toInt(pid)) || null;
  await homologadoPeloProtocolo(fin, { quem: c.quem, ip: c.ip, usuario: c.usuario });
  return fin;
}

async function excluirProtocolo(pid, c) {
  await transacao(async (ctx) => {
    const antes = await ctx.one("SELECT * FROM protocolos WHERE id=$1", [pid]);
    if (!antes) naoAchou("Protocolo não encontrado.");
    await ctx.query("DELETE FROM protocolos WHERE id=$1", [pid]);
    await registrarTrilha(ctx, c.quem, c.ip, "excluir", "protocolos", pid, antes, null);
  });
  return { ok: true };
}

async function opcoesProtocolos(usuario) {
  const projetos = [];
  for (const tab of ["instalacao", "manutencao"]) {
    // Sem coluna cidade em instalacao/manutencao no esquema: NULL, como o Java.
    for (const r of await all(
      `SELECT id, id_projeto, cliente, cliente_id, NULL::text AS cidade FROM ${tab} ` +
      "ORDER BY id DESC LIMIT 800")) {
      projetos.push(identProjeto({
        vinc_tab: tab, vinc_ref: r.id, codigo: r.id_projeto, cliente: r.cliente,
        cliente_id: r.cliente_id, cidade: r.cidade,
      }, "codigo"));
    }
  }
  // Permissão fina do Java: chefe/gestor escolhe qualquer responsável;
  // colaborador só a si mesmo.
  let responsaveis;
  if (chefe(usuario) || gestor(usuario)) responsaveis = await pessoasNomes(poolDb);
  else if (usuario) responsaveis = [usuario.nome];
  else responsaveis = [];
  const clientes = await all(
    "SELECT id, nome FROM fiscal_tomadores ORDER BY lower(nome) LIMIT 3000");
  return {
    status: PROT_STATUS.map((nome) => ({ nome, tom: PROT_TOM[nome] || "" })),
    condicoes: PROT_CONDICOES, prioridades: PROT_PRIORIDADES, situacoes_doc: SITUACOES_DOC,
    modelos_checklist: CHECKLIST_MODELO, listas: await listasProtocolo(poolDb),
    proximo: await proximoInterno(poolDb), projetos, responsaveis, clientes,
  };
}

// =====================================================================
// Instalacoes.java — obras/servicos*
// =====================================================================
const SERV_TIPOS = {
  instalacao_projeto: "Instalação de projeto", ampliacao: "Ampliação",
  manutencao_preventiva: "Manutenção preventiva", manutencao_corretiva: "Manutenção corretiva",
  retrabalho: "Retrabalho", pos_venda: "Pós venda",
  modificacao_sistema: "Modificação de sistema", projeto: "Projeto",
};
const SERV_STATUS = {
  sem_programacao: "Sem programação", aguardando_projeto: "Aguardando projeto",
  aguardando_material: "Aguardando material", aguardando_cliente: "Aguardando cliente",
  aguardando_concessionaria: "Aguardando concessionária",
  aguardando_fabricante: "Aguardando fabricante",
  aguardando_instalacao: "Aguardando instalação",
  aguardando_entrega_tecnica: "Aguardando entrega técnica",
  programada: "Programada", em_andamento: "Em andamento", concluida: "Concluída",
  pendente: "Pendente", cancelada: "Cancelada",
};
const SERV_FECHADOS = new Set(["concluida", "cancelada"]);
const SERV_EQUIPES = { propria: "Equipe própria", terceirizada: "Terceirizada", mista: "Mista" };
const PRAZO_DIAS_UTEIS = 15, POSVENDA_DIAS_UTEIS = 2;
const SERV_TABS = ["instalacao", "manutencao"];
const CAMPOS_SERV = ["vinc_tab", "vinc_ref", "cliente", "tipo", "equipe_tipo", "responsavel",
  "status", "data_entrada", "prazo_limite", "data_prevista", "data_certa", "data_conclusao",
  "placas", "custo_terceiro", "posvenda_prazo", "posvenda_feito", "obs", "conclusao",
  "datas_agendamento", "obs_agendamento"];
const DATAS_SERV = new Set(["data_entrada", "prazo_limite", "data_prevista",
  "data_conclusao", "posvenda_prazo", "posvenda_feito"]);

// Agendamento (30/12/2026, igual à antiga): o serviço pode ocupar vários
// dias. A lista vive em datas_agendamento (JSON ordenado) e data_prevista
// é sempre o primeiro dia; data_certa 1 = confirmada, 0 = incerta.
function datasAgendamento(v) {
  let lista = v;
  if (typeof v === "string") {
    const txt = v.trim();
    if (!txt) return [];
    try { lista = JSON.parse(txt); } catch { lista = txt.split(","); }
  }
  if (!Array.isArray(lista)) return null;
  const dias = [];
  for (const item of lista) {
    const d = dataEstrita(item);
    if (!d) return null;
    if (!dias.includes(d)) dias.push(d);
  }
  return dias.sort();
}
const datasDoServico = (x) => {
  const dias = datasAgendamento(x && x.datas_agendamento);
  if (dias && dias.length) return dias;
  const d = x && dataEstrita(x.data_prevista);
  return d ? [d] : [];
};

function maisDiasUteis(data, n) {
  let d = dataEstrita(data);
  if (!d) throw new ApiError("Data inválida.");
  let resto = n;
  while (resto > 0) {
    d = somarDias(d, 1);
    if (wd(d) <= 4) resto--; // segunda..sexta (sem feriados, como o Java)
  }
  return d;
}

async function projetoServico(db, tab, ref) {
  if (typeof tab !== "string" || !SERV_TABS.includes(tab) || !truthy(ref)) return null;
  return tab === "instalacao"
    ? db.one("SELECT id_projeto, cliente, modulos FROM instalacao WHERE id=$1", [toInt(ref)])
    : db.one(`SELECT id_projeto, cliente, NULL::double precision AS modulos FROM ${tab} WHERE id=$1`,
      [toInt(ref)]);
}

function limpaServico(d, parcial) {
  const out = {};
  for (const k of CAMPOS_SERV) {
    if (!(k in d)) continue;
    const v = d[k];
    if (DATAS_SERV.has(k)) out[k] = iso(v);
    else if (k === "vinc_ref") {
      const t = s(v);
      out[k] = digitos(t) ? Number(t) : null;
    } else if (k === "placas" || k === "custo_terceiro") {
      out[k] = v !== null && v !== undefined && str(v).trim() !== "" ? round2(num(v)) : null;
    } else if (k === "data_certa") {
      out[k] = v === 1 || v === true || v === "1" || v === "true" ? 1 : 0;
    } else if (k === "datas_agendamento") {
      const dias = datasAgendamento(v);
      if (dias === null || dias.length > 62) {
        throw new ApiError("Datas do agendamento inválidas (use dias AAAA-MM-DD, até 62).");
      }
      out[k] = dias.length ? JSON.stringify(dias) : null;
    } else if (k === "obs" || k === "conclusao" || k === "obs_agendamento") {
      const t = s(v).trim();
      out[k] = t === "" ? null : t.slice(0, 3000);
    } else {
      const t = colapsar(s(v));
      out[k] = t === "" ? null : t.slice(0, 200);
    }
  }
  if (out.vinc_tab !== null && out.vinc_tab !== undefined && !SERV_TABS.includes(out.vinc_tab)) {
    throw new ApiError("Projeto inválido.");
  }
  if ("vinc_tab" in out && !truthy(out.vinc_ref)) out.vinc_tab = null;
  if ("tipo" in out && !SERV_TIPOS[s(out.tipo)]) throw new ApiError("Tipo de serviço inválido.");
  if ("status" in out && !SERV_STATUS[s(out.status)]) throw new ApiError("Status inválido.");
  if ("equipe_tipo" in out && out.equipe_tipo !== null && !SERV_EQUIPES[s(out.equipe_tipo)]) {
    throw new ApiError("Tipo de equipe inválido.");
  }
  if (!parcial && !truthy(out.tipo)) throw new ApiError("Informe o tipo de serviço.");
  if ("datas_agendamento" in out) {
    const dias = datasAgendamento(out.datas_agendamento) || [];
    out.data_prevista = dias[0] || null; // primeiro dia manda no resto do sistema
  }
  return out;
}

async function listarServicos(db) {
  const maoObra = await require("./rh-folha").maoObraProjetos(); // equipe própria, pela presença
  const hoje = hojeIso();
  const rows = await db.all(
    "SELECT * FROM servicos ORDER BY COALESCE(data_prevista, data_entrada) DESC, id DESC");
  const vinculados = new Map();
  for (const tab of SERV_TABS) {
    const refs = [...new Set(rows
      .filter((r) => r.vinc_tab === tab && truthy(r.vinc_ref))
      .map((r) => toInt(r.vinc_ref)))];
    if (!refs.length) continue;
    const marcas = refs.map((_, i) => `$${i + 1}`).join(",");
    const sql = tab === "instalacao"
      ? `SELECT id, id_projeto, cliente, cliente_id, modulos FROM instalacao WHERE id IN (${marcas})`
      : `SELECT id, id_projeto, cliente, cliente_id, NULL::double precision AS modulos FROM ${tab} WHERE id IN (${marcas})`;
    for (const r of await db.all(sql, refs)) vinculados.set(`${tab}:${toInt(r.id)}`, r);
  }
  const antesDeHoje = (data) => truthy(data) && str(data) < hoje;
  for (const x of rows) {
    const p = typeof x.vinc_tab === "string" && SERV_TABS.includes(x.vinc_tab) && truthy(x.vinc_ref)
      ? vinculados.get(`${x.vinc_tab}:${toInt(x.vinc_ref)}`) || null : null;
    x.projeto = p ? p.id_projeto : null;
    x.cliente_id = p ? p.cliente_id : null;
    x.cliente = truthy(x.cliente) ? x.cliente : (p ? p.cliente : null);
    const aberto = !SERV_FECHADOS.has(s(x.status));
    x.atrasado = aberto && antesDeHoje(x.prazo_limite);
    const pv = x.status === "concluida" && !truthy(x.posvenda_feito);
    x.posvenda_pendente = pv;
    x.posvenda_atrasado = pv && antesDeHoje(x.posvenda_prazo);
    x.datas_agendamento = datasDoServico(x);
    x.sem_programacao = aberto && !x.datas_agendamento.length && !truthy(x.responsavel);
    x.custo_proprio = truthy(x.vinc_tab)
      ? round2((maoObra[`${x.vinc_tab}:${toInt(x.vinc_ref)}`] || {}).total || 0) : 0;
  }
  const com = new Set(rows.filter((r) => truthy(r.vinc_tab))
    .map((r) => `${r.vinc_tab}:${toInt(r.vinc_ref)}`));
  const sem = [];
  for (const r of await db.all(
    "SELECT id, id_projeto, cliente, cliente_id, inicio, modulos, status_projeto FROM instalacao ORDER BY id DESC")) {
    const sp = s(r.status_projeto).toUpperCase();
    if (com.has(`instalacao:${toInt(r.id)}`) || sp === "EXECUTADO" || sp === "FINALIZADO") continue;
    sem.push(identProjeto({
      vinc_tab: "instalacao", vinc_ref: r.id, id_projeto: r.id_projeto,
      cliente: r.cliente, cliente_id: r.cliente_id, inicio: r.inicio, modulos: r.modulos,
    }, "id_projeto"));
  }
  await require("./cliente-codigo").enriquecerCodigos(db.all.bind(db), rows);
  await require("./cliente-codigo").enriquecerCodigos(db.all.bind(db), sem);
  return { servicos: rows, projetos_sem_servico: sem };
}

async function opcoesServicos() {
  const projetos = [];
  for (const tab of SERV_TABS) {
    for (const r of await all(
      `SELECT id, id_projeto, cliente FROM ${tab} ORDER BY id DESC LIMIT 800`)) {
      projetos.push(identProjeto({ vinc_tab: tab, vinc_ref: r.id, codigo: r.id_projeto, cliente: r.cliente }, "codigo"));
    }
  }
  return {
    tipos: SERV_TIPOS, status: SERV_STATUS, equipes: SERV_EQUIPES, projetos,
    responsaveis: await pessoasNomes(poolDb),
    prazo_dias_uteis: PRAZO_DIAS_UTEIS, posvenda_dias_uteis: POSVENDA_DIAS_UTEIS,
  };
}

async function salvarServico(d, sid0, c) {
  const sv = limpaServico(d, sid0 !== null);
  let antes = null;
  if (sid0 !== null) {
    antes = await one("SELECT * FROM servicos WHERE id=$1", [sid0]);
    if (!antes) naoAchou("Serviço não encontrado.");
  }
  const a = antes || {};
  // Formulário normal mexe só em data_prevista: mantém a lista de dias em
  // sincronia (se a data nova já é um dos dias, a lista fica; senão vira
  // agendamento de um dia só, ou nenhum).
  if ("data_prevista" in sv && !("datas_agendamento" in sv) && sid0 !== null) {
    const diasAntes = datasDoServico(a);
    if (!sv.data_prevista) sv.datas_agendamento = null;
    else if (!diasAntes.includes(sv.data_prevista)) {
      sv.datas_agendamento = JSON.stringify([sv.data_prevista]);
    }
  }
  // Agendar/excluir agendamento (igual à antiga): com dias, serviço parado
  // vira "programada"; sem dias, "programada" volta a "sem programação".
  // Status mandado explicitamente na mesma gravação manda mais.
  if ("datas_agendamento" in sv && !("status" in sv)) {
    const dias = datasAgendamento(sv.datas_agendamento) || [];
    const stAtual = s(a.status) || "sem_programacao";
    if (dias.length && ["sem_programacao", "pendente", "aguardando_instalacao"].includes(stAtual)) {
      sv.status = "programada";
    } else if (!dias.length && stAtual === "programada") {
      sv.status = "sem_programacao";
    }
  }
  const novo = { ...a, ...sv };
  if (truthy(novo.vinc_tab) && !(await projetoServico(poolDb, novo.vinc_tab, novo.vinc_ref))) {
    throw new ApiError("Projeto não encontrado.");
  }
  const hoje = hojeIso();
  if (sid0 === null) {
    sv.data_entrada = truthy(sv.data_entrada) ? sv.data_entrada : hoje;
    if (!("status" in sv)) sv.status = "sem_programacao";
    if (novo.vinc_tab === "instalacao" && (sv.placas === null || sv.placas === undefined)) {
      const p = await projetoServico(poolDb, "instalacao", novo.vinc_ref);
      sv.placas = p ? p.modulos : null;
    }
  }
  if (!(truthy(sv.prazo_limite) || truthy(a.prazo_limite)) &&
      (truthy(sv.data_entrada) || truthy(a.data_entrada))) {
    sv.prazo_limite = maisDiasUteis(str(ou(sv.data_entrada, a.data_entrada)), PRAZO_DIAS_UTEIS);
  }
  const st = "status" in sv ? sv.status : a.status;
  if (st === "concluida") {
    sv.data_conclusao = ou(sv.data_conclusao, ou(a.data_conclusao, hoje));
    if (!(truthy(sv.posvenda_prazo) || truthy(a.posvenda_prazo))) {
      sv.posvenda_prazo = maisDiasUteis(str(sv.data_conclusao), POSVENDA_DIAS_UTEIS);
    }
  }
  const sid = await transacao(async (ctx) => {
    if (sid0 === null) {
      sv.criado_por = c.lancador;
      sv.criado_em = agora();
      sv.atualizado_em = agora();
      const cols = Object.keys(sv);
      const r = await ctx.one(
        `INSERT INTO servicos (${cols.join(",")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
        cols.map((col) => sv[col]));
      await registrarTrilha(ctx, c.quem, c.ip, "criar", "servicos", r.id, null, sv);
      return r.id;
    }
    if (Object.keys(sv).length) {
      sv.atualizado_em = agora();
      const cols = Object.keys(sv);
      await ctx.query(
        `UPDATE servicos SET ${cols.map((col, i) => `${col}=$${i + 1}`).join(",")} WHERE id=$${cols.length + 1}`,
        [...cols.map((col) => sv[col]), sid0]);
      await registrarTrilha(ctx, c.quem, c.ip, "alterar", "servicos", sid0, antes,
        await ctx.one("SELECT * FROM servicos WHERE id=$1", [sid0]));
    }
    return sid0;
  });
  const fin = await one("SELECT * FROM servicos WHERE id=$1", [sid]);
  if (fin && fin.tipo === "instalacao_projeto" && fin.vinc_tab === "instalacao") {
    await peloServico(fin.vinc_ref, s(fin.status),
      { quem: c.quem, ip: c.ip, usuario: c.usuario });
  }
  const achado = (await listarServicos(poolDb)).servicos
    .find((r) => toInt(r.id) === toInt(sid));
  if (!achado) naoAchou("Serviço não encontrado.");
  return achado;
}

async function excluirServico(sid, c) {
  await transacao(async (ctx) => {
    const antes = await ctx.one("SELECT * FROM servicos WHERE id=$1", [sid]);
    if (!antes) naoAchou("Serviço não encontrado.");
    await ctx.query("DELETE FROM servicos WHERE id=$1", [sid]);
    await registrarTrilha(ctx, c.quem, c.ip, "excluir", "servicos", sid, antes, null);
  });
  return { ok: true };
}

// =====================================================================
// Despacho (VendasCrm.rota, cabeça "obras")
// =====================================================================
async function rotaObras(method0, sub0, body0, query0, quem, ip, usuario) {
  const method = String(method0 || "").toUpperCase();
  const partes = String(sub0 || "").split("/").filter((x) => x !== "");
  if (partes[0] !== "obras") return nao();
  const body = asMap(body0);
  const query = asMap(query0);
  const seg = partes[1] || "";
  const p2 = partes[2] || "";
  const rid = digitos(p2) ? Number(p2) : null;
  const c = contexto({ quem, ip, usuario });

  if (seg === "painel" && method === "GET") {
    return ok(await painelObras(truthy(query.setor) ? query.setor : "instalacao"));
  }
  if (seg === "status" && method === "PUT") return ok(await mudarStatusSetor(body, c));

  if (seg === "projetos") {
    if (rid === null && method === "GET") {
      return ok({ etapas: ETAPAS, grupos: GRUPO, projetos: await listarProjetos(poolDb, query) });
    }
    if (rid !== null && method === "GET") return ok(await fichaProjeto(poolDb, rid));
    if (rid !== null && method === "PUT") return ok(await salvarProjeto(rid, body, c));
    naoAchou("Rota não encontrada.");
  }

  if (seg.startsWith("servicos")) {
    if (seg === "servicos-opcoes" && method === "GET") return ok(await opcoesServicos());
    if (rid === null && method === "GET") return ok(await listarServicos(poolDb));
    if (rid === null && method === "POST") return ok(await salvarServico(body, null, c));
    if (rid !== null && method === "PUT") return ok(await salvarServico(body, rid, c));
    if (rid !== null && method === "DELETE") return ok(await excluirServico(rid, c));
    naoAchou("Rota não encontrada.");
  }

  if (seg.startsWith("protocolos")) {
    if (seg === "protocolos-opcoes" && method === "GET") {
      return ok(await opcoesProtocolos(usuario));
    }
    if (seg === "protocolos-listas") {
      if (method === "POST") return ok(await salvarListaProtocolo(body, c));
      if (method === "DELETE" && rid !== null) return ok(await excluirListaProtocolo(rid, c));
      return ok(await listasProtocolo(poolDb));
    }
    if (rid === null) {
      if (method === "GET") return ok(await listarProtocolos(poolDb));
      if (method === "POST") return ok(await salvarProtocolo(body, null, c));
    } else {
      if (partes.length === 4 && partes[3] === "historico" && method === "GET") {
        return ok(await all(
          "SELECT quando, papel, acao, antes, depois FROM trilha " +
          "WHERE tabela='protocolos' AND ref=$1 ORDER BY id DESC LIMIT 50", [String(rid)]));
      }
      if (method === "PUT") return ok(await salvarProtocolo(body, rid, c));
      if (method === "DELETE") return ok(await excluirProtocolo(rid, c));
    }
    naoAchou("Rota não encontrada.");
  }

  throw new ApiError("Rota não encontrada.", 404);
}

module.exports = { rotaObras, mudarEtapa, homologadoPeloProtocolo, peloServico, datasAgendamento, datasDoServico, limpaServico };
