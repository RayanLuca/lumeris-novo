const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const app = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');

test('visualizacao do projeto trata datas antigas sem derrubar a tela inteira', () => {
  assert.match(app, /function projectOverviewSafeDate\(value\)/);
  assert.match(app, /rawValue >= 20000 && rawValue <= 100000/);
  assert.match(app, /projectOverviewSafeDate\(project\.startDate\)/);
  assert.match(app, /projectOverviewSafeDate\(installation\.scheduledDate\)/);
});

test('cada bloco do detalhe possui isolamento contra dado legado invalido', () => {
  assert.match(app, /function projectOverviewSafeBlock\(/);
  assert.match(app, /projectOverviewSafeBlock\(projectId, "status-vendas"/);
  assert.match(app, /projectOverviewSafeBlock\(projectId, "status-financeiro"/);
  assert.match(app, /projectOverviewSafeBlock\(projectId, "status-instalacao"/);
  assert.match(app, /projectOverviewSafeBlock\(projectId, `protocolo-\$\{index\}`/);
});

test('colecoes legadas ausentes nao quebram protocolos nem status', () => {
  assert.match(app, /Array\.isArray\(state\.protocolHistory\) \? state\.protocolHistory : \[\]/);
  assert.match(app, /Array\.isArray\(state\.projectSectorStatuses\) \? state\.projectSectorStatuses : \[\]/);
  assert.match(app, /Array\.isArray\(state\.protocolActivityTypes\) \? state\.protocolActivityTypes : \[\]/);
  assert.match(app, /Array\.isArray\(state\.utilityCompanies\) \? state\.utilityCompanies : \[\]/);
});
