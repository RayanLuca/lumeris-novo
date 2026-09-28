const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const app = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');

test('status dos kanbans atualiza visualizacao geral automaticamente', () => {
  assert.match(app, /PROJECT_OVERVIEW_LIVE_REFRESH_MS = 3000/);
  assert.match(app, /consistencyHeartbeat: true/);
  assert.match(app, /broadcastWorkflowStatusRevision\(result/);
  assert.match(app, /lumeris:workflow-status-changed/);
  assert.match(app, /view === "visualizacaoprojeto"\) renderProjectOverview\(\)/);
  assert.match(app, /view === "detalhevisualizacaoprojeto"\) renderProjectOverviewFullDetail\(\)/);
});

test('filtro da visualizacao nao bloqueia atualizacao remota e secoes abertas sao preservadas', () => {
  assert.match(app, /#projectOverviewSearch, #projectOverviewSelect/);
  assert.match(app, /previouslyOpenSections/);
  assert.match(app, /details\.project-overview-expand-card\[open\]\[id\]/);
});
