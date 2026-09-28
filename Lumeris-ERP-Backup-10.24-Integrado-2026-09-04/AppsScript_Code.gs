// Lumeris ERP - gateway mínimo para anexos do CRM no Google Drive.
//
// O estado do ERP NÃO é mais armazenado nem sincronizado pelo Apps Script.
// A fonte de verdade é o backend Node/PostgreSQL. Este script aceita somente
// operações de Drive encaminhadas pelo backend autenticado.
//
// Configuração obrigatória no Apps Script:
// Projeto > Configurações > Propriedades do script
//   LUMERIS_API_SHARED_SECRET = mesmo valor de APPS_SCRIPT_SHARED_SECRET no backend.

var CRM_ATTACHMENTS_ROOT_NAME = "Dados Oportunidades";
var API_SHARED_SECRET_PROPERTY = "LUMERIS_API_SHARED_SECRET";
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

  if (body.action === "crm.capabilities") {
    return jsonResponse({
      ok: true,
      capabilities: {
        driveUploads: true,
        authenticatedGateway: true,
        version: "crm-drive-gateway-v2"
      }
    });
  }
  if (body.action === "crm.createLeadFolder") return jsonResponse(createLeadFolder(body));
  if (body.action === "crm.uploadLeadFile") return jsonResponse(uploadLeadFile(body));
  if (body.action === "crm.listAttachmentFolders") return jsonResponse(listAttachmentFolders());

  return jsonResponse({
    ok: false,
    error: "unsupported_action",
    message: "Ação não permitida neste gateway."
  });
}

function createLeadFolder(body) {
  var root = getCrmAttachmentsRootFolder();
  var folderName = getOpportunityDriveFolderName(body);
  var folders = root.getFoldersByName(folderName);
  var folder = folders.hasNext() ? folders.next() : root.createFolder(folderName);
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

  var folder = getFolderFromUrl(body.folderUrl);
  if (!folder) {
    var created = createLeadFolder(body);
    folder = DriveApp.getFolderById(created.folderId);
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
  var base = getTargetFolder();
  var folders = base.getFoldersByName(CRM_ATTACHMENTS_ROOT_NAME);
  return folders.hasNext() ? folders.next() : base.createFolder(CRM_ATTACHMENTS_ROOT_NAME);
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

function getTargetFolder() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var ssFile = DriveApp.getFileById(ss.getId());
    var parents = ssFile.getParents();
    if (parents.hasNext()) return parents.next();
  } catch (_) {}
  return DriveApp.getRootFolder();
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
