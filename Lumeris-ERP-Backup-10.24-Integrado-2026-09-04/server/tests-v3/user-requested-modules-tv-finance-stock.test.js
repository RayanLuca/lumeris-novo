"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("TV ranking excludes sellers without sales in the selected period", () => {
  const app = read("public/legacy/app.js");
  assert.match(app, /\.filter\(\(row\) => Number\(row\.total \|\| 0\) > 0\.009 \|\| Number\(row\.count \|\| 0\) > 0\)/);
  assert.match(app, /const podiumSellersWithSales = \(orderedSellers \|\| \[\]\)/);
});

test("TV cards show only attainment percentage instead of seller target currency", () => {
  const app = read("public/legacy/app.js");
  assert.match(app, /% atingida/i);
  assert.doesNotMatch(app.match(/function rankingTvReferenceSellerCardHtml[\s\S]*?function rankingTvSellerCarouselHtml/)?.[0] || "", /Meta do vendedor|Meta individual/);
});

test("TV title suppresses the mode and slogan while retaining the primary title", () => {
  const app = read("public/legacy/app.js");
  const css = read("public/legacy/styles.css");
  assert.match(app, /RANKING <b>DE VENDAS<\/b>/);
  assert.match(css, /tvref-heading>small,[^{]*tvref-mode\{display:none!important;?\}/);
});

test("TV decade circles use larger dimensions and remain responsive", () => {
  const css = read("public/legacy/styles.css");
  assert.match(css, /\.tvref-ring\{width:clamp\(43px,5\.25vh,61px\)!important;height:clamp\(43px,5\.25vh,61px\)!important/);
  assert.match(css, /@media\(max-width:900px\).*\.tvref-ring\{width:clamp\(52px,9vw,72px\)!important/);
});

test("finance status screen offers a period filter and the requested summary metrics", () => {
  const jsx = read("src/pages/StatusFinanceiro.jsx");
  const app = read("public/legacy/app.js");
  assert.match(jsx, /statusFinanceiroPeriodStart/);
  assert.match(jsx, /statusFinanceiroPeriodEnd/);
  assert.match(app, /Total aberto/);
  assert.match(app, /Quantidade atual/);
  assert.match(jsx, /statusFinanceiroProjectsBelowBacklog/);
  assert.match(app, /renderFinancialProjectsBelowBacklog\(projects, periodStart, periodEnd\)/);
  assert.match(app, /separada da etapa de pagamento do Kanban/);
  assert.doesNotMatch(app.match(/function sectorStatusProjectCard\(project, sector\)[\s\S]*?function bindSectorStatusBoardEvents/)?.[0] || "", /financial-status-project-meta/);
  assert.match(app, /Total de MN \/ LMN/);
  assert.match(app, /Total de LE \/ IE/);
  assert.match(app, /current = open - closed \+ fresh/);
  const mediator = read("server/services/business-mediator.js");
  assert.match(mediator, /financeiro:new Set\(\["aberto","encerrado","novo"/);
});

test("financial kanban restores payment columns and project-card metadata editor", () => {
  const app = read("public/legacy/app.js");
  const overlay = read("src/components/overlays/LegacyOverlays.jsx");
  const css = read("src/pages/WorkflowStatus.css");
  const mediator = read("server/services/business-mediator.js");
  const stages = app.match(/const PROJECT_SECTOR_STAGES = \{([\s\S]*?)\n\};/)?.[1] || "";
  assert.match(stages, /STATUS DO PAGAMENTO/);
  assert.match(stages, /PAGAMENTO PENDENTE/);
  assert.match(stages, /PAGAMENTO RECEBIDO/);
  assert.match(stages, /CONCLUÍDO/);
  assert.match(app, /function openFinancialProjectMetadataDialog/);
  assert.match(app, /financialProjectMetadataForm[\s\S]*?saveFinancialProjectMetadata/);
  assert.match(app, /openFinancialProjectMetadataDialog\(card\.dataset\.sectorProjectId\)/);
  assert.match(app, /const current = sector === "financeiro"\s*\? financialProjectKanbanStage\(project\)/);
  assert.match(app, /project\.projectClassOverride = true/);
  assert.match(app, /O status operacional \(Aberto\/Novo\/Encerrado\) é editado separadamente/);
  assert.match(app, /const open = statusRows\.filter\(\(row\) => financialProjectRegisteredWithinPeriod\(row\.project, periodStart, periodEnd\)\)\.length/);
  assert.doesNotMatch(app, /const openProjectIds = new Set\(statusRows\.filter/);
  assert.match(overlay, /financialProjectMetadataStatus/);
  assert.match(overlay, /value=\{"LMN"\}/);
  assert.match(overlay, /value=\{"LSS"\}/);
  assert.match(overlay, /value=\{"LE"\}/);
  assert.match(css, /#statusFinanceiroKanban\{grid-auto-flow:initial;grid-auto-columns:auto;grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.match(mediator, /"pagamento_recebido","concluido"/);
});

test("financial project class is editable and persisted with the project", () => {
  const overlays = read("src/components/overlays/LegacyOverlays.jsx");
  const app = read("public/legacy/app.js");
  const sync = read("server/api/_lib/syncEngine.js");
  assert.match(overlays, /transactionProjectClass/);
  assert.match(overlays, /value=\{"LMN"\}/);
  assert.match(overlays, /value=\{"LSS"\}/);
  assert.match(app, /project\.projectClass = selectedProjectClass/);
  assert.match(app, /persistAndConfirm\(projectMetadataChanged \? \["financeiro", "projetos"\]/);
  assert.match(sync, /projetos: \["projects"/);
});

test("stock form clears stale values and regenerates automatic internal codes", () => {
  const app = read("public/legacy/app.js");
  const stock = read("src/pages/Estoque.jsx");
  assert.match(app, /function resetStockItemForm\(\)[\s\S]*?els\.stockName\.value = ""/);
  assert.match(app, /dataset\.autoGenerated === "1" \|\| !internalCode/);
  assert.match(app, /const duplicateName = !isEditingExistingItem/);
  assert.match(stock, /autoComplete=\{"off"\}/);
});

test("stock page prints the current inventory, complete movement history, and items to replenish", () => {
  const app = read("public/legacy/app.js");
  const stock = read("src/pages/Estoque.jsx");
  const css = read("src/pages/Estoque.css");
  const report = app.match(/function printStockFullReport\(event\) \{[\s\S]*?\n\}/)?.[0] || "";
  assert.match(stock, /Gerar relatório completo/);
  assert.match(stock, /PDF para imprimir/);
  assert.match(stock, /Excel para editar/);
  assert.match(stock, /lumeris:print-stock-report/);
  assert.match(app, /document\.addEventListener\("lumeris:print-stock-report", printStockFullReport\)/);
  assert.match(report, /Posição completa dos materiais/);
  assert.match(report, /Entradas \(\$\{entries\.length\}\)/);
  assert.match(report, /Saídas \(\$\{exits\.length\}\)/);
  assert.match(report, /Itens em falta ou abaixo do mínimo/);
  assert.match(report, /Number\(item\.quantity \|\| 0\) <= 0 \|\| Number\(item\.quantity \|\| 0\) < Number\(item\.minQuantity \|\| 0\)/);
  assert.match(report, /\.filter\(\(movement\) => !isOperationalTestStockMovement\(movement\)\)/);
  assert.match(css, /#stockFullPrintRoot/);
});

test("topbar client search finds projects by linked customer and opens their project view", () => {
  const topbar = read("src/components/layout/Topbar.jsx");
  const app = read("public/legacy/app.js");
  const styles = read("src/lumeris-reference.css");
  assert.match(topbar, /topbarClientProjectSearch/);
  assert.match(topbar, /lumeris:search-client-projects/);
  assert.match(topbar, /lumeris:open-client-project-search-result/);
  assert.match(app, /window\.addEventListener\("lumeris:search-client-projects"/);
  assert.match(app, /buscaFiltra\(state\.projects, query, \(project\) => projectSearchHaystack\(project\)\)/);
  assert.match(app, /projectCountByCustomer\.has\(String\(person\.id\)\)/);
  assert.match(app, /openProjectOverviewFullDetail\(project\.id\)/);
  assert.match(styles, /\.topbar-client-search-results/);
});

test("stock destination project selector searches by linked client name", () => {
  const app = read("public/legacy/app.js");
  assert.match(app, /enhanceSearchableSelect\(document\.querySelector\("#stockExitProject"\), \{ placeholder: "Buscar cliente ou projeto" \}\)/);
  assert.match(app, /openProjects\.map\(\(project\)=>`<option value="\$\{project\.id\}">\$\{escapeHtml\(projectLabel\(project\)\)\} · \$\{escapeHtml\(personName\(project\.customerId\)\)\} · \$\{escapeHtml\(projectStatusLabel\(project\.status\)\)\}<\/option>`\)/);
});
