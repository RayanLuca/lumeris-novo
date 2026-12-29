"use strict";
// Pastas do Google Drive por cliente e projeto (29/12/2026, pedido do Rayan).
//
// Estrutura dentro de "06- Sistema ERP" no Drive da conta
// lumeris.engenharia@gmail.com:
//   L1094 - Nome do cliente        (sem nome: só "L1094"; quando o nome
//   |                               entrar, a MESMA pasta é renomeada)
//   +- LE 1429-12-26 - Instalação  (uma pasta por projeto, código comercial)
//      +- 01- Proposta
//      +- 02- Contrato
//      +- 03- Documentação
//      +- 04- Fotos e vídeos
//      +- 05- Entrega técnica
//      +- 06- Notas e outros
//
// Quem cria/renomeia/envia é o Apps Script (AppsScript_Code.gs, ações
// drive.ensureTree e drive.uploadProjectFile) chamado pelo gateway
// existente (APPS_SCRIPT_URL/APPS_SCRIPT_SHARED_SECRET). Aqui fica a regra
// de nomes, a resolução cliente/projeto no banco e a gravação dos IDs/links.
// Falha do Drive nunca trava proposta/contrato/entrega: quem chama usa
// tentar() e mostra o aviso, com reenvio depois.
const crypto = require("crypto");

const SUBPASTAS = [
  "01- Proposta",
  "02- Contrato",
  "03- Documentação",
  "04- Fotos e vídeos",
  "05- Entrega técnica",
  "06- Notas e outros",
];
const SUB = {
  proposta: SUBPASTAS[0],
  contrato: SUBPASTAS[1],
  documentacao: SUBPASTAS[2],
  fotos: SUBPASTAS[3],
  entrega: SUBPASTAS[4],
  notas: SUBPASTAS[5],
};
const TIPOS = {
  LE: "Instalação", LMN: "Manutenção", LSS: "Seguro",
  instalacao: "Instalação", manutencao: "Manutenção",
  preventiva: "Manutenção preventiva", seguros: "Seguro",
  monitoramento: "Monitoramento",
};

const s = (v) => (v === null || v === undefined ? "" : String(v)).trim();
function limparNome(v, max = 120) {
  return s(v).replace(/[\\/:*?"<>|#%{}~&]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function codigoClienteValido(codigo) {
  return /^L\d{3,}$/i.test(s(codigo));
}
// "L1094 - Nome" ou só "L1094" enquanto não houver nome.
function nomePastaCliente(codigo, nome) {
  const cod = s(codigo).toUpperCase();
  const n = limparNome(nome);
  return n ? `${cod} - ${n}` : cod;
}
// "LE 1429-12-26 - Instalação"; sem código comercial usa o tipo, sem inventar.
function nomePastaProjeto(codigo, tipo) {
  const cod = limparNome(codigo, 60);
  const t = TIPOS[s(tipo)] || limparNome(tipo, 40) || "Projeto";
  return cod ? `${cod} - ${t}` : t;
}
// Anexo do CRM: foto/vídeo vai para 04, o resto para 03- Documentação.
function subpastaPorArquivo(mimeType, fileName, categoria) {
  const cat = s(categoria).toLowerCase();
  if (SUB[cat]) return SUB[cat];
  // categorias das telas (29/12/2026): foto do CRM/entrega -> 04/05 conforme
  // quem chama passa subpasta; aqui foto genérica -> 04, documento/conta -> 03,
  // nota -> 06. Sem isso, imagem de documento caía em fotos pelo mime.
  if (cat === "foto" || cat === "fotos" || cat === "video") return SUB.fotos;
  if (cat === "documento" || cat === "conta_energia" || cat === "documentacao") return SUB.documentacao;
  if (cat === "nota" || cat === "notas" || cat === "nf" || cat === "nfe" || cat === "nfse") return SUB.notas;
  if (cat === "entrega" || cat === "entrega_tecnica") return SUB.entrega;
  if (cat === "contrato") return SUB.contrato;
  if (cat === "proposta") return SUB.proposta;
  const mime = s(mimeType).toLowerCase();
  if (mime.startsWith("image/") || mime.startsWith("video/")) return SUB.fotos;
  if (/\.(jpe?g|png|webp|heic|heif|gif|mp4|mov|webm|3gpp|m4v)$/i.test(s(fileName))) return SUB.fotos;
  return SUB.documentacao;
}

// O que falta configurar, em linguagem de tela (nunca falha calada).
function configFaltando(env = process.env) {
  const falta = [];
  if (!s(env.APPS_SCRIPT_URL)) {
    falta.push("APPS_SCRIPT_URL não configurada no servidor (URL do Web App do Apps Script publicado na conta lumeris.engenharia@gmail.com).");
  }
  if (!s(env.APPS_SCRIPT_SHARED_SECRET) && s(env.APPS_SCRIPT_LEGACY_DRIVE).toLowerCase() !== "true") {
    falta.push("APPS_SCRIPT_SHARED_SECRET não configurada no servidor (mesmo valor da propriedade LUMERIS_API_SHARED_SECRET do Apps Script).");
  }
  return falta;
}
function avisoConfig(env = process.env) {
  const falta = configFaltando(env);
  return falta.length ? `Google Drive não configurado: ${falta.join(" ")}` : "";
}

function gatewayPadrao() {
  return require("../../integrations/google-drive-script");
}

// Cria/reutiliza a árvore cliente > projeto > subpastas. Idempotente: o
// Apps Script casa a pasta do cliente pelo ID guardado ou pelo prefixo
// "L####" e renomeia a mesma pasta quando o nome aparece/muda.
async function garantirArvore(ctx, gateway = gatewayPadrao()) {
  const cliente = (ctx && ctx.cliente) || {};
  const projeto = (ctx && ctx.projeto) || {};
  if (!codigoClienteValido(cliente.codigo)) {
    const e = new Error("Cliente sem ID L###: vincule o cliente do cadastro (Clientes e serviços) para criar a pasta dele no Drive.");
    e.code = "drive_cliente_sem_id";
    throw e;
  }
  const r = await gateway.post("drive.ensureTree", {
    clienteCodigo: s(cliente.codigo).toUpperCase(),
    clienteNome: limparNome(cliente.nome),
    clienteFolderId: s(cliente.drivePastaId) || undefined,
    projetoCodigo: limparNome(projeto.codigo, 60),
    projetoTipo: TIPOS[s(projeto.tipo)] || limparNome(projeto.tipo, 40),
    projetoFolderId: s(projeto.drivePastaId) || undefined,
    subpastas: SUBPASTAS,
  }, 60000);
  return {
    clientePastaId: r.clienteFolderId || null,
    clientePastaUrl: r.clienteFolderUrl || null,
    clientePastaNome: r.clienteFolderName || nomePastaCliente(cliente.codigo, cliente.nome),
    projetoPastaId: r.projetoFolderId || null,
    projetoPastaUrl: r.projetoFolderUrl || null,
    projetoPastaNome: r.projetoFolderName || nomePastaProjeto(projeto.codigo, projeto.tipo),
    subpastas: r.subpastas || {},
  };
}

// Envia um arquivo para a subpasta certa, criando a árvore antes.
// Idempotência pela chave (hash do conteúdo): reenviar o mesmo arquivo
// devolve o existente; conteúdo novo com o mesmo nome vira versão
// "nome (2).ext" no Apps Script, sem apagar a anterior.
async function enviarArquivo(ctx, arquivo, gateway = gatewayPadrao()) {
  const cliente = (ctx && ctx.cliente) || {};
  const projeto = (ctx && ctx.projeto) || {};
  if (!codigoClienteValido(cliente.codigo)) {
    const e = new Error("Cliente sem ID L###: vincule o cliente do cadastro (Clientes e serviços) para enviar ao Drive.");
    e.code = "drive_cliente_sem_id";
    throw e;
  }
  const buffer = Buffer.isBuffer(arquivo.buffer) ? arquivo.buffer : Buffer.from(arquivo.base64 || "", "base64");
  if (!buffer.length) throw new Error("Arquivo vazio para enviar ao Drive.");
  const chave = crypto.createHash("sha256").update(buffer).digest("hex");
  const corpo = {
    clienteCodigo: s(cliente.codigo).toUpperCase(),
    clienteNome: limparNome(cliente.nome),
    clienteFolderId: s(cliente.drivePastaId) || undefined,
    projetoCodigo: limparNome(projeto.codigo, 60),
    projetoTipo: TIPOS[s(projeto.tipo)] || limparNome(projeto.tipo, 40),
    projetoFolderId: s(projeto.drivePastaId) || undefined,
    subpastas: SUBPASTAS,
    subpasta: arquivo.subpasta || subpastaPorArquivo(arquivo.mimeType, arquivo.nome, arquivo.categoria),
    fileName: limparNome(arquivo.nome, 160) || "arquivo",
    mimeType: s(arquivo.mimeType) || "application/octet-stream",
    base64: buffer.toString("base64"),
    chaveIdempotencia: chave,
  };
  // 29/12/2026 (teste real L1095): a árvore nasceu mas o PDF (2,2 MB) não
  // subiu e nada avisou. O timeout de 90 s passava do limite de 60 s da
  // função na Vercel: a requisição morria antes de responder. Agora o
  // envio tem 45 s e uma nova tentativa quando a falha é rápida
  // (rede/5xx), protegida pela chave de idempotência (não duplica).
  let r;
  const inicio = Date.now();
  try {
    r = await gateway.post("drive.uploadProjectFile", corpo, 45000);
  } catch (e) {
    const codigo = s(e && (e.code || e.message));
    const transitorio = !/unauthorized|unsupported_action|not_configured|not_accessible|sem_id|empty_file|file_too_large|invalid_/.test(codigo);
    if (!transitorio || Date.now() - inicio > 20000) throw e;
    r = await gateway.post("drive.uploadProjectFile", corpo, 30000);
  }
  return {
    ok: true,
    arquivoId: r.fileId || null,
    arquivoUrl: r.fileUrl || null,
    arquivoNome: r.fileName || arquivo.nome,
    jaExistia: Boolean(r.jaExistia),
    clientePastaId: r.clienteFolderId || null,
    clientePastaUrl: r.clienteFolderUrl || null,
    projetoPastaId: r.projetoFolderId || null,
    projetoPastaUrl: r.projetoFolderUrl || null,
    subpasta: r.subpasta || arquivo.subpasta || null,
  };
}

// Nunca deixa o Drive travar o fluxo principal: devolve {ok:false, aviso}.
async function tentar(fn) {
  const falta = avisoConfig();
  if (falta) return { ok: false, aviso: falta, configurado: false };
  try {
    const r = await fn();
    return { ok: true, configurado: true, ...r };
  } catch (e) {
    const codigo = s(e && (e.code || e.message));
    const mensagens = {
      apps_script_url_not_configured: avisoConfig(),
      apps_script_secret_not_configured: avisoConfig(),
      crm_attachments_root_not_configured: "Google Drive: configure no Apps Script a propriedade LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID com o ID da pasta 06- Sistema ERP.",
      crm_attachments_root_not_accessible: "Google Drive: a pasta 06- Sistema ERP configurada não está acessível para a conta que executa o Apps Script.",
      unauthorized: "Google Drive: a chave do servidor não corresponde à propriedade LUMERIS_API_SHARED_SECRET do Apps Script.",
      unsupported_action: "Google Drive: o Apps Script publicado ainda é o antigo. Publique o AppsScript_Code.gs atualizado (ações drive.ensureTree/drive.uploadProjectFile).",
    };
    const aviso = mensagens[codigo] || `Google Drive: ${s(e && e.message) || "falha ao enviar"}. O arquivo pode ser reenviado depois.`;
    console.warn(`drive-pastas: falha (${codigo || "sem código"}): ${aviso}`);
    return { ok: false, configurado: true, codigo, aviso };
  }
}

// ------------------------------------------------------------- banco
const db = () => require("../core/database");
const one = (...a) => db().one(...a);
const query = (...a) => db().query(...a);

async function clientePorId(clienteId) {
  if (!clienteId) return null;
  const c = await one(
    "SELECT id, nome, codigo_lumeris, drive_pasta_id, drive_pasta_url FROM fiscal_tomadores WHERE id=$1",
    [clienteId]).catch(() => null);
  if (!c) return null;
  return { id: c.id, nome: c.nome, codigo: c.codigo_lumeris, drivePastaId: c.drive_pasta_id, drivePastaUrl: c.drive_pasta_url };
}
async function clientePorNome(nome) {
  const n = s(nome);
  if (!n) return null;
  const c = await one(
    "SELECT id, nome, codigo_lumeris, drive_pasta_id, drive_pasta_url FROM fiscal_tomadores WHERE lower(nome)=lower($1) ORDER BY id LIMIT 1",
    [n]).catch(() => null);
  if (!c) return null;
  return { id: c.id, nome: c.nome, codigo: c.codigo_lumeris, drivePastaId: c.drive_pasta_id, drivePasta_url: c.drive_pasta_url, drivePastaUrl: c.drive_pasta_url };
}

const MODELO_TIPO = { LE: "LE", LMN: "LMN", LSS: "LSS" };
// Contexto (cliente+projeto) a partir de uma proposta salva.
async function contextoPorProposta(precificacaoId) {
  const p = await one(
    "SELECT id, cliente, entrada, oportunidade_id, projeto_id, drive_pasta_id, drive_pasta_url FROM precificacoes WHERE id=$1",
    [precificacaoId]).catch(() => null);
  if (!p) return null;
  let entrada = {};
  try { entrada = JSON.parse(p.entrada || "{}"); } catch { entrada = {}; }
  const modelo = MODELO_TIPO[s(entrada.modelo).toUpperCase()] || "LE";
  let cliente = null, codigoProjeto = "", oportunidadeId = p.oportunidade_id || null;
  if (oportunidadeId) {
    const op = await one(
      "SELECT id, cliente_nome, cliente_id, numero, tipo, drive_pasta_id, drive_pasta_url FROM crm_oportunidades WHERE id=$1",
      [oportunidadeId]).catch(() => null);
    if (op) {
      codigoProjeto = s(op.numero);
      cliente = await clientePorId(op.cliente_id);
      if (!cliente) cliente = await clientePorNome(op.cliente_nome || p.cliente);
      if (cliente && !cliente.nome) cliente.nome = op.cliente_nome;
    }
  }
  if (!cliente) cliente = await clientePorNome(p.cliente);
  if (!codigoProjeto && p.projeto_id) {
    const proj = await one("SELECT id_projeto FROM instalacao WHERE id=$1", [p.projeto_id]).catch(() => null);
    if (proj) codigoProjeto = s(proj.id_projeto);
  }
  if (!cliente) cliente = { nome: p.cliente, codigo: null };
  return {
    cliente,
    projeto: { codigo: codigoProjeto, tipo: modelo, drivePastaId: p.drive_pasta_id, drivePastaUrl: p.drive_pasta_url },
    oportunidadeId,
    precificacaoId: p.id,
  };
}

const TABS_PROJETO = {
  instalacao: { codigo: "id_projeto", tipo: "LE" },
  manutencao: { codigo: "id_projeto", tipo: "LMN" },
  preventiva: { codigo: "id_contrato", tipo: "LMN" },
  seguros: { codigo: "numero", tipo: "LSS" },
};
// Contexto a partir de um projeto (entrega técnica, acompanhamento).
async function contextoPorProjeto(tab, ref) {
  const def = TABS_PROJETO[tab];
  if (!def) return null;
  const p = await one(
    `SELECT id, ${def.codigo} AS codigo, cliente, cliente_id, drive_pasta_id, drive_pasta_url FROM ${tab} WHERE id=$1`,
    [ref]).catch(() => null);
  if (!p) return null;
  let cliente = await clientePorId(p.cliente_id);
  if (!cliente) cliente = await clientePorNome(p.cliente);
  if (!cliente) cliente = { nome: p.cliente, codigo: null };
  const { extrairCodigoProjeto } = require("./projeto-codigo");
  const ident = extrairCodigoProjeto(p.codigo, p.cliente);
  return {
    cliente,
    projeto: { codigo: ident.codigo || s(p.codigo), tipo: def.tipo, drivePastaId: p.drive_pasta_id, drivePastaUrl: p.drive_pasta_url },
    tab, ref: p.id,
  };
}

// Grava IDs/links devolvidos pelo Drive onde eles pertencem. Colunas da
// migração 018; se ela ainda não rodou neste banco, ignora sem quebrar.
async function gravarPastas(ctx, r) {
  if (!ctx || !r) return;
  const clienteId = ctx.cliente && ctx.cliente.id;
  if (clienteId && r.clientePastaId) {
    await query("UPDATE fiscal_tomadores SET drive_pasta_id=$1, drive_pasta_url=$2 WHERE id=$3",
      [r.clientePastaId, r.clientePastaUrl, clienteId]).catch(() => {});
  }
  if (ctx.oportunidadeId && r.projetoPastaId) {
    await query("UPDATE crm_oportunidades SET drive_pasta_id=$1, drive_pasta_url=$2 WHERE id=$3",
      [r.projetoPastaId, r.projetoPastaUrl, ctx.oportunidadeId]).catch(() => {});
  }
  if (ctx.precificacaoId && r.projetoPastaId) {
    await query("UPDATE precificacoes SET drive_pasta_id=$1, drive_pasta_url=$2 WHERE id=$3",
      [r.projetoPastaId, r.projetoPastaUrl, ctx.precificacaoId]).catch(() => {});
  }
  if (ctx.tab && TABS_PROJETO[ctx.tab] && r.projetoPastaId) {
    await query(`UPDATE ${ctx.tab} SET drive_pasta_id=$1, drive_pasta_url=$2 WHERE id=$3`,
      [r.projetoPastaId, r.projetoPastaUrl, ctx.ref]).catch(() => {});
  }
}

// Contexto a partir do número da oportunidade (anexos do CRM legado).
async function contextoPorOportunidadeNumero(numero, clienteNome) {
  const n = s(numero);
  let op = null;
  if (n) {
    op = await one(
      "SELECT id, cliente_nome, cliente_id, numero, tipo, drive_pasta_id, drive_pasta_url FROM crm_oportunidades WHERE numero=$1 ORDER BY id DESC LIMIT 1",
      [n]).catch(() => null);
  }
  let cliente = op ? await clientePorId(op.cliente_id) : null;
  if (!cliente) cliente = await clientePorNome((op && op.cliente_nome) || clienteNome);
  if (!cliente) cliente = { nome: clienteNome || (op && op.cliente_nome) || "", codigo: null };
  const tipoPorOp = { instalacao: "LE", manutencao: "LMN", preventiva: "LMN", seguro: "LSS", monitoramento: "monitoramento" };
  return {
    cliente,
    projeto: { codigo: n || (op && s(op.numero)) || "", tipo: tipoPorOp[s(op && op.tipo)] || "LE",
      drivePastaId: op && op.drive_pasta_id, drivePastaUrl: op && op.drive_pasta_url },
    oportunidadeId: op ? op.id : null,
  };
}

async function contextoPorOportunidadeId(oportunidadeId) {
  const op = await one(
    "SELECT id, cliente_nome, cliente_id, numero, tipo, drive_pasta_id, drive_pasta_url FROM crm_oportunidades WHERE id=$1",
    [oportunidadeId]).catch(() => null);
  if (!op) return null;
  let cliente = await clientePorId(op.cliente_id);
  if (!cliente) cliente = await clientePorNome(op.cliente_nome);
  if (!cliente) cliente = { nome: op.cliente_nome || "", codigo: null };
  const tipoPorOp = { instalacao: "LE", manutencao: "LMN", preventiva: "LMN", seguro: "LSS", monitoramento: "monitoramento" };
  return {
    cliente,
    projeto: { codigo: s(op.numero), tipo: tipoPorOp[s(op.tipo)] || "LE",
      drivePastaId: op.drive_pasta_id, drivePastaUrl: op.drive_pasta_url },
    oportunidadeId: op.id,
  };
}
// Anexo do CRM (foto/documento/conta/nota) vai para a subpasta certa da
// árvore cliente/projeto (29/12/2026). Nunca lança: devolve aviso visível.
async function sincronizarAnexoOportunidade(oportunidadeId, arquivo, gateway) {
  return tentar(async () => {
    const ctx = await contextoPorOportunidadeId(oportunidadeId);
    if (!ctx) throw new Error("Oportunidade não encontrada para o Drive.");
    const r = await enviarArquivo(ctx, arquivo, gateway);
    await gravarPastas(ctx, r);
    return { ...r, clienteCodigo: ctx.cliente.codigo || null,
      mensagem: `Arquivo enviado ao Google Drive (${r.subpasta || subpastaPorArquivo(arquivo.mimeType, arquivo.nome, arquivo.categoria)}).` };
  });
}

// Criar proposta já cria a árvore (sem arquivo ainda). Nunca lança.
async function sincronizarProposta(precificacaoId, arquivo, gateway) {
  return tentar(async () => {
    const ctx = await contextoPorProposta(precificacaoId);
    if (!ctx) throw new Error("Proposta não encontrada para o Drive.");
    const r = arquivo
      ? await enviarArquivo(ctx, { subpasta: SUB.proposta, mimeType: "application/pdf", ...arquivo }, gateway)
      : await garantirArvore(ctx, gateway);
    await gravarPastas(ctx, r);
    return { ...r, clienteCodigo: ctx.cliente.codigo || null,
      mensagem: arquivo
        ? `PDF enviado ao Google Drive (${r.subpasta || SUB.proposta}).`
        : "Pasta do cliente/projeto pronta no Google Drive." };
  });
}
async function sincronizarArquivoProposta(precificacaoId, arquivo, gateway) {
  return tentar(async () => {
    const ctx = await contextoPorProposta(precificacaoId);
    if (!ctx) throw new Error("Proposta não encontrada para o Drive.");
    const r = await enviarArquivo(ctx, arquivo, gateway);
    await gravarPastas(ctx, r);
    return { ...r, clienteCodigo: ctx.cliente.codigo || null };
  });
}
async function sincronizarProjeto(tab, ref, arquivos, gateway) {
  return tentar(async () => {
    const ctx = await contextoPorProjeto(tab, ref);
    if (!ctx) throw new Error("Projeto não encontrado para o Drive.");
    let ultimo = null;
    for (const arquivo of arquivos || []) {
      ultimo = await enviarArquivo(ctx, arquivo, gateway);
      // reaproveita a pasta criada no próximo arquivo do mesmo lote
      if (ultimo.clientePastaId) ctx.cliente.drivePastaId = ultimo.clientePastaId;
      if (ultimo.projetoPastaId) ctx.projeto.drivePastaId = ultimo.projetoPastaId;
    }
    if (!ultimo) ultimo = await garantirArvore(ctx, gateway);
    await gravarPastas(ctx, ultimo);
    return { ...ultimo, clienteCodigo: ctx.cliente.codigo || null,
      mensagem: ultimo.subpasta ? `Arquivo enviado ao Google Drive (${ultimo.subpasta}).` : "Pasta do cliente/projeto pronta no Google Drive." };
  });
}

module.exports = {
  SUBPASTAS, SUB, TIPOS,
  nomePastaCliente, nomePastaProjeto, subpastaPorArquivo,
  codigoClienteValido, configFaltando, avisoConfig,
  garantirArvore, enviarArquivo, tentar,
  contextoPorProposta, contextoPorProjeto, contextoPorOportunidadeNumero, contextoPorOportunidadeId, gravarPastas, sincronizarAnexoOportunidade,
  sincronizarProposta, sincronizarArquivoProposta, sincronizarProjeto,
};
