const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const app = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/pages/WorkflowStatus.css'), 'utf8');

test('visualizacao geral usa limite de 15 dias e idade por setor', () => {
  assert.match(app, /const PROJECT_STATUS_STALE_DAYS = 15;/);
  assert.match(app, /function projectSectorStatusAge\(project, sector\)/);
  assert.match(app, /record\?\.updatedAt \|\| lastHistory\?\.changedAt/);
  assert.match(app, /stale: days > PROJECT_STATUS_STALE_DAYS/);
});

test('status normal e neutro e status parado recebe classe stale', () => {
  assert.match(app, /project-overview-status-pill\$\{age\.stale \? " stale" : ""\}/);
  assert.match(css, /\.project-overview-status-pill\{/);
  assert.match(css, /color:#111 !important/);
  assert.match(css, /\.project-overview-status-pill\.stale\{/);
  assert.match(css, /color:var\(--warn,#a06418\) !important/);
});

test('detalhe do projeto tambem sinaliza status parado e reavalia com a tela aberta', () => {
  assert.match(app, /project-overview-status-card\$\{age\?\.stale \? " stale" : ""\}/);
  assert.match(app, /startProjectStatusFreshnessTimer\(\)/);
  assert.match(app, /15 \* 60 \* 1000/);
});
