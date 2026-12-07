"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const root = path.resolve(__dirname, "../..");
const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");

test("detalhe e resumo usam o mesmo snapshot dos kanbans", () => {
  assert.match(app, /function buildProjectOverviewSnapshot\(project\)/);
  assert.match(app, /const snapshot = buildProjectOverviewSnapshot\(project\)/);
  assert.match(app, /contentHtml = projectOverviewFullDetailHtml\(snapshot\)/);
  assert.match(app, /projectSectorOverviewBody\(project,"vendas",vendas\)/);
  assert.match(app, /projectSectorOverviewBody\(project,"financeiro",financeiro\)/);
  assert.match(app, /projectSectorOverviewBody\(project,"instalacao",instalacao\)/);
});

test("renderizacao do detalhe e atomica e nao deixa projeto antigo no corpo", () => {
  const buildAt = app.indexOf("contentHtml = projectOverviewFullDetailHtml(snapshot)");
  const titleAt = app.indexOf("els.projectOverviewFullTitle.textContent = projectLabel(project)", buildAt);
  const contentAt = app.indexOf("els.projectOverviewFullContent.innerHTML = contentHtml", buildAt);
  assert.ok(buildAt >= 0 && titleAt > buildAt && contentAt > titleAt);
  assert.match(app, /Falha ao montar detalhes do projeto atual/);
  assert.match(app, /data-overview-project-id=/);
});

test("solicitacoes malformadas nao quebram a visualizacao", () => {
  assert.match(app, /const items = Array\.isArray\(row\.items\) \? row\.items : \[\]/);
  assert.match(app, /items:Array\.isArray\(item\?\.items\) \? item\.items : \[\]/);
});
