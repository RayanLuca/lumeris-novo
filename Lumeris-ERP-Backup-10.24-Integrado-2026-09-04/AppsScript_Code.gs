// Lumeris ERP - gateway mínimo para anexos do CRM no Google Drive.
//
// O estado do ERP NÃO é mais armazenado nem sincronizado pelo Apps Script.
// A fonte de verdade é o backend Node/PostgreSQL. Este script aceita somente
// operações de Drive encaminhadas pelo backend autenticado.
//
// Configuração obrigatória no Apps Script:
// Projeto > Configurações > Propriedades do script
//   LUMERIS_API_SHARED_SECRET = mesmo valor de APPS_SCRIPT_SHARED_SECRET no backend.
//   LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID = ID da pasta "06- Sistema ERP" no
//     Drive da conta lumeris.engenharia@gmail.com. Dentro dela o ERP cria
//     "L#### - Nome do cliente" > "LE/LMN/LSS ... - Tipo" > subpastas
//     01- Proposta ... 06- Notas e outros (29/12/2026).
//   LUMERIS_FISCAL_FOLDER_ID (opcional) = ID da pasta "07- Fiscal". Sem ela, o script usa a
//     pasta "07- Fiscal" que fica ao lado de "06- Sistema ERP".
//   LUMERIS_PROPOSTAS_FOLDER_ID = ID da pasta "02- Propostas", onde o ERP cria a pasta do
//     cliente ("LE 1438-12-26- Nome") quando a oportunidade ganha o ID. Para mudar de
//     Drive, troque só este ID.
//
// A pasta precisa ser configurada por ID, e não por nome: um Web App do Apps
// Script não possui uma "pasta atual" confiável e, sem esse vínculo, poderia
// criar "Dados Oportunidades" na raiz de outro Drive.

var API_SHARED_SECRET_PROPERTY = "LUMERIS_API_SHARED_SECRET";
var CRM_ATTACHMENTS_ROOT_FOLDER_ID_PROPERTY = "LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID";
var MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

function apiSharedSecret_() {
  return String(PropertiesService.getScriptProperties().getProperty(API_SHARED_SECRET_PROPERTY) || "");
}

function requestToken_(e, body) {
  if (body && body.authToken) return String(body.authToken || "");
  if (e && e.parameter && e.parameter.authToken) return String(e.parameter.authToken || "");
  return "";
}

function isAuthorizedRequest_(e, body) {
  var expected = apiSharedSecret_();
  var provided = requestToken_(e, body);
  return Boolean(expected && provided && expected === provided);
}

function unauthorizedResponse_() {
  return jsonResponse({
    ok: false,
    error: "unauthorized",
    message: "Acesso não autorizado ao gateway do ERP."
  });
}

function doGet(e) {
  if (!isAuthorizedRequest_(e, null)) return unauthorizedResponse_();
  return jsonResponse({
    ok: false,
    error: "method_not_allowed",
    message: "Use POST pelo backend do ERP."
  });
}

function doPost(e) {
  var body = {};
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || "{}");
  } catch (_) {
    return jsonResponse({ ok: false, error: "invalid_json" });
  }

  if (!isAuthorizedRequest_(e, body)) return unauthorizedResponse_();

  try {
    if (body.action === "crm.capabilities") {
      var root = getCrmAttachmentsRootFolder();
      return jsonResponse({
        ok: true,
        capabilities: {
          driveUploads: true,
          authenticatedGateway: true,
          version: "crm-drive-gateway-v4-pastas-cliente-projeto",
          rootFolderId: root.getId(),
          rootFolderName: root.getName(),
          rootFolderUrl: root.getUrl()
        }
      });
    }
    if (body.action === "drive.ensureProposalFolder") return jsonResponse(ensureProposalFolder(body));
    if (body.action === "drive.ensureTree") return jsonResponse(ensureClientProjectTree(body));
    if (body.action === "drive.uploadProjectFile") return jsonResponse(uploadProjectFile(body));
    if (body.action === "drive.enviarNotaFiscal") return jsonResponse(enviarNotaFiscal(body));
    if (body.action === "crm.createLeadFolder") return jsonResponse(createLeadFolder(body));
    if (body.action === "crm.uploadLeadFile") return jsonResponse(uploadLeadFile(body));
    if (body.action === "technical.createInspectionFolder") return jsonResponse(createTechnicalInspectionFolder(body));
    if (body.action === "technical.uploadInspectionFile") return jsonResponse(uploadTechnicalInspectionFile(body));
    if (body.action === "crm.readLeadFile") return jsonResponse(readLeadFile(body));
    if (body.action === "crm.listAttachmentFolders") return jsonResponse(listAttachmentFolders());

    return jsonResponse({
      ok: false,
      error: "unsupported_action",
      message: "Ação não permitida neste gateway."
    });
  } catch (error) {
    return jsonResponse({
      ok: false,
      error: String(error && error.code || "drive_operation_failed"),
      message: String(error && error.message || "Não foi possível acessar a pasta configurada do Google Drive.")
    });
  }
}


// ------------------------------------------------- pasta da proposta
// "02- Propostas" > subpasta do tipo > (ano) > "LE 1438-12-26- Nome". Só cria ou renomeia a
// pasta do próprio ID: se já existe uma com o mesmo número (feita à mão, sigla antiga ou com
// zero à esquerda), usa ela como está. Se o ID mudou, renomeia só a pasta que o próprio ERP
// criou para aquela oportunidade; pasta feita à mão não é renomeada. Nunca apaga.
var PROPOSALS_ROOT_FOLDER_ID_PROPERTY = "LUMERIS_PROPOSTAS_FOLDER_ID";
function erroDrive_(code, message) { var e = new Error(message); e.code = code; return e; }
function ensureProposalFolder(body) {
  var numero = Number(body.numero), siglas = [String(body.sigla || ""), String(body.siglaAntiga || "")].filter(String);
  var nome = sanitizeDriveName(body.folderName), caminho = body.caminho || [];
  if (!(numero > 0) || !siglas.length || !body.folderName || !caminho.length) throw erroDrive_("invalid_proposal_folder", "Dados da pasta incompletos.");
  var rootId = String(PropertiesService.getScriptProperties().getProperty(PROPOSALS_ROOT_FOLDER_ID_PROPERTY) || "").trim();
  if (!rootId) throw erroDrive_("proposals_root_not_configured", "Configure LUMERIS_PROPOSTAS_FOLDER_ID.");
  var root;
  try { root = DriveApp.getFolderById(rootId); }
  catch (_) { throw erroDrive_("proposals_root_not_accessible", "Pasta 02- Propostas sem acesso."); }
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var pai = root;
    for (var i = 0; i < caminho.length; i++) {
      var parte = sanitizeDriveName(caminho[i]);
      var filhos = pai.getFoldersByName(parte);
      // o ano novo é criado; a subpasta do tipo precisa existir, para não abrir outra por engano
      if (filhos.hasNext()) pai = filhos.next();
      else if (/^20\d{2}$/.test(parte)) pai = pai.createFolder(parte);
      else throw erroDrive_("proposal_path_not_found", "Subpasta não encontrada: " + parte);
    }
    var re = new RegExp("^\\s*(?:" + siglas.map(function (s) { return s.replace(/[^A-Z]/gi, ""); }).join("|") + ")[\\s-]*0*" + numero + "-\\d{1,2}-", "i");
    var pastas = pai.getFolders(), achada = null;
    while (pastas.hasNext()) {
      var f = pastas.next();
      if (re.test(f.getName()) && (!achada || f.getName().length < achada.getName().length)) achada = f;
    }
    var criada = false, marca = "lumeris-oportunidade:" + Number(body.oportunidadeId || 0) + ";";
    if (!achada && body.folderId) {
      var propria = pastaPorId_(body.folderId, rootId);
      if (propria && String(propria.getDescription() || "").indexOf(marca) >= 0) {
        propria.setName(nome);
        propria.moveTo(pai);
        achada = propria;
      }
    }
    if (!achada) { achada = pai.createFolder(nome); achada.setDescription(marca); criada = true; }
    return { ok: true, created: criada, folderId: achada.getId(), folderUrl: achada.getUrl(), folderName: achada.getName() };
  } finally { lock.releaseLock(); }
}

// ------------------------------------------------- notas no "07- Fiscal"
// PDF e XML das notas: ano > empresa > mês > emitidas/recebidas (PDF ou XML) ou canceladas e
// correções. Só aceita os nomes da estrutura combinada. O mesmo documento (body.doc) nunca é
// gravado duas vezes; com fileId, move o arquivo que o próprio ERP enviou. Nunca apaga.
var FISCAL_ROOT_FOLDER_ID_PROPERTY = "LUMERIS_FISCAL_FOLDER_ID", FISCAL_ROOT_NAME = "07- Fiscal";
var FISCAL_NIVEIS = [/^20\d{2}$/, /^(01- Iluminar|02- Lumeris)$/,
  /^(01- Janeiro|02- Fevereiro|03- Março|04- Abril|05- Maio|06- Junho|07- Julho|08- Agosto|09- Setembro|10- Outubro|11- Novembro|12- Dezembro)$/,
  /^(01- Notas emitidas|02- Notas recebidas|03- Canceladas e correções)$/, /^(PDF|XML)$/];
function pastaFiscal_() {
  var id = String(PropertiesService.getScriptProperties().getProperty(FISCAL_ROOT_FOLDER_ID_PROPERTY) || "").trim();
  if (id) {
    try { return DriveApp.getFolderById(id); }
    catch (_) { throw erroDrive_("fiscal_root_not_found", "LUMERIS_FISCAL_FOLDER_ID sem acesso."); }
  }
  var atual = getCrmAttachmentsRootFolder();
  for (var i = 0; i < 3; i++) {
    var pais = atual.getParents();
    if (!pais.hasNext()) break;
    atual = pais.next();
    var achadas = atual.getFoldersByName(FISCAL_ROOT_NAME);
    if (achadas.hasNext()) return achadas.next();
  }
  throw erroDrive_("fiscal_root_not_found", "Pasta 07- Fiscal não encontrada.");
}
function enviarNotaFiscal(body) {
  var caminho = body.caminho || [], doc = String(body.doc || "").trim();
  var cancelada = caminho[3] === "03- Canceladas e correções";
  if (caminho.length !== (cancelada ? 4 : 5) || !/^[\w.:-]{5,120}$/.test(doc)) throw erroDrive_("invalid_fiscal_file", "Dados da nota incompletos.");
  for (var i = 0; i < caminho.length; i++) if (!FISCAL_NIVEIS[i].test(String(caminho[i]))) throw erroDrive_("invalid_fiscal_file", "Pasta fora do padrão: " + caminho[i]);
  var bytes = null;
  if (!body.fileId) {
    try { bytes = Utilities.base64Decode(body.base64 || ""); } catch (_) { throw erroDrive_("invalid_base64", "Arquivo inválido."); }
    if (!bytes || !bytes.length) throw erroDrive_("empty_file", "Arquivo vazio.");
    if (bytes.length > MAX_UPLOAD_BYTES) throw erroDrive_("file_too_large", "Arquivo grande demais.");
  }
  var marca = "lumeris-nota:" + doc + ";", nome = sanitizeDriveName(body.fileName || "nota");
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var raiz = pastaFiscal_(), pasta = raiz;
    for (var j = 0; j < caminho.length; j++) pasta = findOrCreateChildFolder_(pasta, String(caminho[j]));
    var arquivo = null, jaExistia = true, todos = pasta.getFiles();
    while (todos.hasNext()) {
      var f = todos.next();
      if (String(f.getDescription() || "").indexOf(marca) >= 0) { arquivo = f; break; }
    }
    if (!arquivo && body.fileId) {
      try { arquivo = DriveApp.getFileById(String(body.fileId)); } catch (_) { arquivo = null; }
      if (!arquivo || arquivo.isTrashed() || !isFileInsideRoot_(arquivo, raiz.getId()) || String(arquivo.getDescription() || "").indexOf(marca) < 0)
        throw erroDrive_("fiscal_file_not_found", "O arquivo enviado antes não está mais na pasta 07- Fiscal.");
      arquivo.moveTo(pasta);
    }
    if (!arquivo) {
      var ponto = nome.lastIndexOf("."), base = ponto > 0 ? nome.substring(0, ponto) : nome, ext = ponto > 0 ? nome.substring(ponto) : "", final = nome;
      for (var v = 2; pasta.getFilesByName(final).hasNext(); v++) final = base + " (" + v + ")" + ext;
      arquivo = pasta.createFile(Utilities.newBlob(bytes, sanitizeMimeType(body.mimeType), final));
      arquivo.setDescription(marca);
      jaExistia = false;
    }
    return { ok: true, jaExistia: jaExistia, fileId: arquivo.getId(), fileUrl: arquivo.getUrl(), fileName: arquivo.getName() };
  } finally { lock.releaseLock(); }
}

// ------------------------------------------------- pastas cliente/projeto
// Estrutura padronizada (29/12/2026): dentro da raiz configurada
// (06- Sistema ERP) fica "L#### - Nome do cliente" (sem nome: só o ID;
// quando o nome entra, a MESMA pasta é renomeada), dentro uma pasta por
// projeto "LE 1429-12-26 - Instalação" e dentro as subpastas numeradas.
// Idempotente: casa pelo ID guardado no ERP ou pelo prefixo do código,
// nunca duplica pasta nem arquivo com a mesma chave de conteúdo.
var DRIVE_SUBPASTAS_PADRAO = ["01- Proposta", "02- Contrato", "03- Documentação",
  "04- Fotos e vídeos", "05- Entrega técnica", "06- Notas e outros"];

function driveNomeCliente_(body) {
  var codigo = String(body.clienteCodigo || "").trim().toUpperCase();
  var nome = sanitizeDriveName(body.clienteNome || "");
  return nome && nome !== "Sem nome" ? codigo + " - " + nome : codigo;
}
function driveNomeProjeto_(body) {
  var codigo = sanitizeDriveName(body.projetoCodigo || "");
  var tipo = sanitizeDriveName(body.projetoTipo || "Projeto");
  if (codigo && codigo !== "Sem nome") return codigo + " - " + tipo;
  return tipo;
}
function pastaPorId_(id, rootId) {
  if (!id) return null;
  try {
    var folder = DriveApp.getFolderById(String(id));
    return isFolderInsideRoot_(folder, rootId) ? folder : null;
  } catch (_) { return null; }
}
// Acha a pasta do cliente pelo ID guardado ou pelo prefixo "L####" (com ou
// sem nome) e renomeia a mesma pasta para o nome atual. Sem nome ainda,
// fica só o ID; nunca cria uma segunda pasta para o mesmo cliente.
function pastaCliente_(root, body) {
  var codigo = String(body.clienteCodigo || "").trim().toUpperCase();
  if (!/^L\d{3,}$/.test(codigo)) {
    var e = new Error("Cliente sem ID L### para a pasta do Drive.");
    e.code = "drive_cliente_sem_id";
    throw e;
  }
  var desejado = driveNomeCliente_(body);
  var folder = pastaPorId_(body.clienteFolderId, root.getId());
  if (!folder) {
    var folders = root.getFolders();
    while (folders.hasNext()) {
      var f = folders.next();
      var nome = f.getName();
      if (nome === codigo || nome.indexOf(codigo + " - ") === 0) { folder = f; break; }
    }
  }
  if (!folder) folder = root.createFolder(desejado);
  else if (folder.getName() !== desejado) folder.setName(desejado);
  return folder;
}
function pastaProjeto_(clienteFolder, root, body) {
  var desejado = driveNomeProjeto_(body);
  var folder = pastaPorId_(body.projetoFolderId, root.getId());
  if (!folder) {
    var codigo = sanitizeDriveName(body.projetoCodigo || "");
    var folders = clienteFolder.getFolders();
    while (folders.hasNext()) {
      var f = folders.next();
      if (f.getName() === desejado || (codigo && codigo !== "Sem nome" && f.getName().indexOf(codigo + " - ") === 0)) { folder = f; break; }
    }
  }
  if (!folder) folder = clienteFolder.createFolder(desejado);
  else if (folder.getName() !== desejado) folder.setName(desejado);
  return folder;
}
function ensureClientProjectTree(body) {
  var root = getCrmAttachmentsRootFolder();
  var cliente = pastaCliente_(root, body);
  var projeto = pastaProjeto_(cliente, root, body);
  // Padrão aprovado é fixo aqui (29/12/2026): lista divergente vinda de
  // qualquer chamador não cria subpasta fora do padrão. Pastas já criadas
  // com outro nome não são renomeadas nem apagadas.
  var nomes = DRIVE_SUBPASTAS_PADRAO;
  var subpastas = {};
  for (var i = 0; i < nomes.length; i++) {
    var sub = findOrCreateChildFolder_(projeto, sanitizeDriveName(nomes[i]));
    subpastas[nomes[i]] = { folderId: sub.getId(), folderUrl: sub.getUrl() };
  }
  return {
    ok: true,
    clienteFolderId: cliente.getId(), clienteFolderUrl: cliente.getUrl(), clienteFolderName: cliente.getName(),
    projetoFolderId: projeto.getId(), projetoFolderUrl: projeto.getUrl(), projetoFolderName: projeto.getName(),
    folderId: projeto.getId(), folderUrl: projeto.getUrl(), folderName: projeto.getName(),
    subpastas: subpastas
  };
}
function uploadProjectFile(body) {
  if (!body.base64) return { ok: false, error: "empty_file" };
  var bytes;
  try { bytes = Utilities.base64Decode(body.base64); }
  catch (_) { return { ok: false, error: "invalid_base64" }; }
  if (!bytes || !bytes.length) return { ok: false, error: "empty_file" };
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, error: "file_too_large" };

  var arvore = ensureClientProjectTree(body);
  var subNome = sanitizeDriveName(body.subpasta || "03- Documentação");
  if (DRIVE_SUBPASTAS_PADRAO.indexOf(subNome) < 0) subNome = "03- Documentação";
  var subInfo = arvore.subpastas[subNome];
  var projeto = DriveApp.getFolderById(arvore.projetoFolderId);
  var sub = subInfo ? DriveApp.getFolderById(subInfo.folderId) : findOrCreateChildFolder_(projeto, subNome);

  var fileName = sanitizeDriveName(body.fileName || "arquivo");
  var chave = String(body.chaveIdempotencia || "").trim();
  // Mesmo conteúdo já enviado: devolve o existente, sem duplicar.
  if (chave) {
    var existentes = sub.getFiles();
    while (existentes.hasNext()) {
      var ex = existentes.next();
      if (String(ex.getDescription() || "").indexOf("lumeris-chave:" + chave) >= 0) {
        return { ok: true, jaExistia: true, fileId: ex.getId(), fileUrl: ex.getUrl(), fileName: ex.getName(),
          clienteFolderId: arvore.clienteFolderId, clienteFolderUrl: arvore.clienteFolderUrl,
          projetoFolderId: arvore.projetoFolderId, projetoFolderUrl: arvore.projetoFolderUrl, subpasta: subNome };
      }
    }
  }
  // Mesmo nome com conteúdo novo: versiona "nome (2).ext", sem apagar a anterior.
  var nomeFinal = fileName;
  var ponto = fileName.lastIndexOf(".");
  var base = ponto > 0 ? fileName.substring(0, ponto) : fileName;
  var ext = ponto > 0 ? fileName.substring(ponto) : "";
  for (var v = 2; sub.getFilesByName(nomeFinal).hasNext(); v++) {
    nomeFinal = base + " (" + v + ")" + ext;
  }
  var mimeType = sanitizeMimeType(body.mimeType || "application/octet-stream");
  var file = sub.createFile(Utilities.newBlob(bytes, mimeType, nomeFinal));
  if (chave) file.setDescription("lumeris-chave:" + chave);
  return {
    ok: true, jaExistia: false,
    fileId: file.getId(), fileUrl: file.getUrl(), fileName: file.getName(),
    clienteFolderId: arvore.clienteFolderId, clienteFolderUrl: arvore.clienteFolderUrl,
    projetoFolderId: arvore.projetoFolderId, projetoFolderUrl: arvore.projetoFolderUrl,
    folderId: projeto.getId(), folderUrl: projeto.getUrl(), subpasta: subNome
  };
}

function createLeadFolder(body) {
  var root = getCrmAttachmentsRootFolder();
  var folder = findOrCreateOpportunityFolder_(root, body);
  return {
    ok: true,
    folderId: folder.getId(),
    folderUrl: folder.getUrl(),
    folderName: folder.getName()
  };
}

function getOpportunityDriveFolderName(body) {
  var clientName = String(body.clientName || "").trim();
  var opportunityNumber = String(body.opportunityNumber || "").trim();
  if (clientName && opportunityNumber) return sanitizeDriveName(clientName + " - " + opportunityNumber);
  return sanitizeDriveName(body.folderName || clientName || opportunityNumber || "Oportunidade sem nome");
}

function uploadLeadFile(body) {
  if (!body.base64) return { ok: false, error: "empty_file" };

  var bytes;
  try {
    bytes = Utilities.base64Decode(body.base64);
  } catch (_) {
    return { ok: false, error: "invalid_base64" };
  }
  if (!bytes || !bytes.length) return { ok: false, error: "empty_file" };
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, error: "file_too_large" };

  var root = getCrmAttachmentsRootFolder();
  var folder = getFolderFromUrl(body.folderUrl);
  // Uma oportunidade antiga pode carregar um link de pasta criado antes da
  // configuração atual. Nunca use esse link se ele não estiver dentro da
  // pasta raiz oficial de Oportunidades.
  if (!folder || !isFolderInsideRoot_(folder, root.getId())) {
    folder = findOrCreateOpportunityFolder_(root, body);
  }

  var fileName = sanitizeDriveName(body.fileName || "arquivo");
  var mimeType = sanitizeMimeType(body.mimeType || "application/octet-stream");
  var blob = Utilities.newBlob(bytes, mimeType, fileName);
  var file = folder.createFile(blob);
  return {
    ok: true,
    fileId: file.getId(),
    fileUrl: file.getUrl(),
    fileName: file.getName(),
    folderId: folder.getId(),
    folderUrl: folder.getUrl()
  };
}

// O arquivo é devolvido somente ao backend autenticado. Assim, o ERP pode
// exibi-lo aos seus usuários sem tornar a pasta ou os links do Drive públicos.
function readLeadFile(body) {
  var fileId = String(body.fileId || "").trim();
  if (!/^[a-zA-Z0-9_-]{10,}$/.test(fileId)) return { ok: false, error: "invalid_file_id" };

  var root = getCrmAttachmentsRootFolder();
  var file;
  try {
    file = DriveApp.getFileById(fileId);
  } catch (_) {
    return { ok: false, error: "file_not_found" };
  }
  if (!isFileInsideRoot_(file, root.getId())) return { ok: false, error: "file_outside_crm_root" };

  var blob = file.getBlob();
  var bytes = blob.getBytes();
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, error: "file_too_large" };
  return {
    ok: true,
    fileId: file.getId(),
    fileName: file.getName(),
    mimeType: blob.getContentType() || file.getMimeType() || "application/octet-stream",
    base64: Utilities.base64Encode(bytes)
  };
}


// Entregas técnicas usam a mesma raiz oficial do CRM, mas ficam em uma pasta
// separada. Nenhum arquivo ou pasta é tornado público pelo Apps Script.
function getTechnicalInspectionsRootFolder_() {
  var crmRoot = getCrmAttachmentsRootFolder();
  var folders = crmRoot.getFoldersByName("Entregas Técnicas");
  return folders.hasNext() ? folders.next() : crmRoot.createFolder("Entregas Técnicas");
}

function createTechnicalInspectionFolder(body) {
  var projectId = String(body.projectId || "").trim();
  var inspectionId = String(body.inspectionId || "").trim();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(projectId) || !/^[A-Za-z0-9_-]{8,100}$/.test(inspectionId)) {
    throw new Error("Identificadores inválidos para a pasta de entrega técnica.");
  }
  var root = getTechnicalInspectionsRootFolder_();
  var projectName = sanitizeDriveName((body.projectCode ? String(body.projectCode) + " - " : "") + (body.projectName || "Projeto") + " - " + projectId);
  var projectFolder = findOrCreateChildFolder_(root, projectName);
  var inspectionLabel = body.template === "before-after" ? "Antes e Depois" : "Inspeção Completa";
  var inspectionFolder = projectFolder.createFolder(sanitizeDriveName(inspectionLabel + " - " + inspectionId));
  return {
    ok: true,
    folderId: inspectionFolder.getId(),
    folderUrl: inspectionFolder.getUrl(),
    folderName: inspectionFolder.getName(),
    projectFolderUrl: projectFolder.getUrl()
  };
}

function uploadTechnicalInspectionFile(body) {
  if (!body.base64) return { ok: false, error: "empty_file" };
  var bytes;
  try { bytes = Utilities.base64Decode(body.base64); }
  catch (_) { return { ok: false, error: "invalid_base64" }; }
  if (!bytes || !bytes.length) return { ok: false, error: "empty_file" };
  if (bytes.length > MAX_UPLOAD_BYTES) return { ok: false, error: "file_too_large" };

  var root = getTechnicalInspectionsRootFolder_();
  var folderId = String(body.folderId || "").trim();
  var folder;
  try { folder = DriveApp.getFolderById(folderId); }
  catch (_) { return { ok: false, error: "inspection_folder_not_found" }; }
  if (!isFolderInsideRoot_(folder, root.getId())) return { ok: false, error: "inspection_folder_outside_root" };

  var mimeType = sanitizeMimeType(body.mimeType || "application/octet-stream");
  if (!/^(image\/(jpeg|png|webp|heic|heif|gif)|video\/(mp4|quicktime|webm|3gpp|x-m4v)|application\/pdf)$/i.test(mimeType)) {
    return { ok: false, error: "unsupported_file_type" };
  }
  var file = folder.createFile(Utilities.newBlob(bytes, mimeType, sanitizeDriveName(body.fileName || "evidencia")));
  return {
    ok: true,
    fileId: file.getId(),
    fileUrl: file.getUrl(),
    fileName: file.getName(),
    mimeType: file.getMimeType(),
    folderId: folder.getId(),
    folderUrl: folder.getUrl()
  };
}

function findOrCreateChildFolder_(parent, name) {
  var folders = parent.getFoldersByName(name);
  return folders.hasNext() ? folders.next() : parent.createFolder(name);
}

function listAttachmentFolders() {
  var root = getCrmAttachmentsRootFolder();
  var result = [];
  var folders = root.getFolders();
  while (folders.hasNext()) {
    var folder = folders.next();
    var files = [];
    var fileIterator = folder.getFiles();
    while (fileIterator.hasNext()) {
      var file = fileIterator.next();
      files.push({
        id: file.getId(),
        url: file.getUrl(),
        name: file.getName(),
        mimeType: file.getMimeType(),
        createdTime: file.getDateCreated().toISOString()
      });
    }
    result.push({
      folderId: folder.getId(),
      folderUrl: folder.getUrl(),
      folderName: folder.getName(),
      files: files
    });
  }
  return { ok: true, folders: result };
}

function getCrmAttachmentsRootFolder() {
  var folderId = String(PropertiesService.getScriptProperties().getProperty(CRM_ATTACHMENTS_ROOT_FOLDER_ID_PROPERTY) || "").trim();
  if (!folderId) {
    var missing = new Error("Configure a propriedade LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID com o ID da pasta Oportunidades em 06- Sistema ERP.");
    missing.code = "crm_attachments_root_not_configured";
    throw missing;
  }
  try {
    return DriveApp.getFolderById(folderId);
  } catch (_) {
    var inaccessible = new Error("A pasta configurada em LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID não foi encontrada ou não está compartilhada com a conta que executa o Apps Script.");
    inaccessible.code = "crm_attachments_root_not_accessible";
    throw inaccessible;
  }
}

function findOrCreateOpportunityFolder_(root, body) {
  var folderName = getOpportunityDriveFolderName(body);
  var folders = root.getFoldersByName(folderName);
  return folders.hasNext() ? folders.next() : root.createFolder(folderName);
}

function isFolderInsideRoot_(folder, rootId) {
  var current = folder;
  for (var depth = 0; current && depth < 20; depth += 1) {
    if (String(current.getId()) === String(rootId)) return depth > 0;
    var parents = current.getParents();
    if (!parents.hasNext()) return false;
    current = parents.next();
  }
  return false;
}

function isFileInsideRoot_(file, rootId) {
  var parents = file.getParents();
  while (parents.hasNext()) {
    if (isFolderInsideRoot_(parents.next(), rootId)) return true;
  }
  return false;
}

function getFolderFromUrl(url) {
  var id = extractDriveId(url);
  if (!id) return null;
  try { return DriveApp.getFolderById(id); }
  catch (_) { return null; }
}

function extractDriveId(url) {
  var text = String(url || "");
  var match = text.match(/\/folders\/([a-zA-Z0-9_-]+)/) || text.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return match ? match[1] : "";
}

function sanitizeDriveName(name) {
  return String(name || "Sem nome").replace(/[\\/:*?"<>|#%{}~&]/g, " ").replace(/\s+/g, " ").trim().substring(0, 140);
}

function sanitizeMimeType(value) {
  var mime = String(value || "application/octet-stream").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(mime)) return "application/octet-stream";
  return mime;
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
