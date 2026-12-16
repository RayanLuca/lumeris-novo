"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("entrega técnica tem rotas públicas por token e administração autenticada por projeto", () => {
  const routes = read("server/api/technical-inspections.js");
  const index = read("server/index.js");
  assert.match(routes, /publicRouter\.post\("\/access"/);
  assert.match(routes, /publicRouter\.post\("\/save"/);
  assert.match(routes, /publicRouter\.post\("\/upload"/);
  assert.match(routes, /publicRouter\.post\("\/submit"/);
  assert.match(routes, /privateRouter\.use\(async \(req, res, next\)/);
  assert.match(routes, /auth\.canScope\(req\.auth, "projetos"\)/);
  assert.ok(index.indexOf('app.use("/api/public/technical-inspections"') < index.indexOf('app.use("/api",auth.middleware)'), "formulário por token deve ser montado antes do middleware de sessão");
  assert.ok(index.indexOf('app.use("/api/technical-inspections"') > index.indexOf('app.use("/api",auth.middleware)'), "administração das entregas exige sessão");
});

test("links usam token aleatório armazenado por hash e expiração", () => {
  const routes = read("server/api/technical-inspections.js");
  assert.match(routes, /crypto\.randomBytes\(32\)\.toString\("base64url"\)/);
  assert.match(routes, /createHash\("sha256"\)/);
  assert.match(routes, /expires_at > now\(\)/);
  assert.match(routes, /interval '90 days'/);
  assert.doesNotMatch(routes, /token text not null/i);
});

test("os dois templates validam as suas evidências obrigatórias", () => {
  const backend = read("server/api/technical-inspections.js");
  const form = read("public/entrega-tecnica.js");
  for (const key of ["roofBefore", "supports", "panels", "inverters", "generation", "serialNumbers", "panelsBefore", "panelsAfter", "invertersBefore", "invertersAfter", "mnBefore", "mnAfter"]) {
    assert.ok(backend.includes(key), `campo obrigatório ausente no backend: ${key}`);
    const formKey = key.endsWith("Before") || key.endsWith("After") ? key.replace(/Before$|After$/, "") : key;
    assert.ok(form.includes(formKey), `grupo ausente no formulário: ${formKey}`);
    if (key.endsWith("Before")) assert.match(form, /key\}Before/);
    if (key.endsWith("After")) assert.match(form, /key\}After/);
  }
  assert.match(form, /Alterações pendentes de salvamento/);
  assert.match(form, /Enviar entrega técnica/);
  assert.match(form, /data-upload-field/);
});

test("upload de evidências reutiliza o gateway Drive e mantém os arquivos privados", () => {
  const backend = read("server/api/technical-inspections.js");
  const appsScript = read("AppsScript_Code.gs");
  assert.match(backend, /driveScript\.post\("technical\.createInspectionFolder"/);
  assert.match(backend, /driveScript\.post\("technical\.uploadInspectionFile"/);
  assert.match(appsScript, /function getTechnicalInspectionsRootFolder_\(\)/);
  assert.match(appsScript, /isFolderInsideRoot_\(folder, root\.getId\(\)\)/);
  assert.match(appsScript, /technical\.uploadInspectionFile/);
  assert.doesNotMatch(appsScript, /setSharing\(DriveApp\.Access\.ANYONE/);
  assert.match(backend, /safePublicInspection/);
});

test("entrega técnica mantém compatibilidade com o gateway Drive já usado pelo CRM", () => {
  const backend = read("server/api/technical-inspections.js");
  assert.match(backend, /async function createInspectionDriveFolder\(driveScript, payload\)/);
  assert.match(backend, /driveScript\.post\("technical\.createInspectionFolder"/);
  assert.match(backend, /driveScript\.post\("crm\.createLeadFolder"/);
  assert.match(backend, /async function uploadInspectionEvidence\(driveScript, row, file\)/);
  assert.match(backend, /driveScript\.post\("technical\.uploadInspectionFile"/);
  assert.match(backend, /driveScript\.post\("crm\.uploadLeadFile"/);
  assert.match(backend, /legacyInspectionFolderName/);
  assert.match(backend, /unsupported_action/);
});

test("visualização do projeto oferece criação de link, status e acesso às evidências", () => {
  const frontend = read("public/legacy/app.js");
  const styles = read("src/pages/DetalheVisualizacaoProjeto.css");
  assert.match(frontend, /title:"Entrega técnica"/);
  assert.match(frontend, /data-tech-create/);
  assert.match(frontend, /data-tech-regenerate/);
  assert.match(frontend, /Abrir pasta de evidências no Google Drive/);
  assert.match(frontend, /\/api\/technical-inspections\/file\//);
  assert.match(styles, /\.technical-inspection-admin/);
});
