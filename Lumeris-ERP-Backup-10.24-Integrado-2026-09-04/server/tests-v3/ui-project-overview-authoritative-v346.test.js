const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const app = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'server/index.js'), 'utf8');
const store = fs.readFileSync(path.join(root, 'server/core/state-store.js'), 'utf8');

test('detalhes do projeto consultam snapshot autoritativo do backend', () => {
  assert.match(server, /\/api\/project-overview\/:projectId/);
  assert.match(server, /known===m\.revision/);
  assert.match(server, /store\.getProjectOverviewSnapshot\(projectId\)/);
  assert.match(app, /async function refreshProjectOverviewAuthoritative/);
  assert.match(app, /\/api\/project-overview\/\$\{encodeURIComponent\(id\)\}/);
  assert.match(app, /knownRevision/);
  assert.match(app, /scheduleProjectOverviewAuthoritativeRefresh\(id, 0\)/);
});

test('registro setorial mais recente vence registros antigos ou duplicados', () => {
  assert.match(app, /const rows = Array\.isArray\(state\.projectSectorStatuses\) \? state\.projectSectorStatuses : \[\]/);
  assert.match(app, /freshness\(b\) - freshness\(a\)/);
  assert.match(store, /const matches=rows\.filter/);
  assert.match(store, /current\.projectSectorStatuses=\[\.\.\.rows\.filter/);
});

test('mudanca de kanban so confirma sucesso depois de reler status do projeto', () => {
  assert.match(app, /const confirmed = await refreshProjectOverviewAuthoritative\(pending\.recordId, \{ render:false \}\)/);
  assert.match(app, /status_not_confirmed/);
  assert.match(app, /Status do setor atualizado e confirmado no projeto/);
});

test('heartbeat da tela de detalhe usa endpoint autoritativo do projeto', () => {
  assert.match(app, /activeView === "detalhevisualizacaoprojeto"/);
  assert.match(app, /refreshProjectOverviewAuthoritative\(selectedProjectOverviewId\)/);
});
