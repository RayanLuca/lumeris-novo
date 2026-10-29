const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const app = fs.readFileSync(path.resolve(__dirname, '../../public/legacy/app.js'), 'utf8');

test('TV Mês/Ano consulta revisões recentes sem substituir a tela pelo cache antigo', () => {
  assert.match(app, /fetchRemoteState\(remoteVersion, remoteRevision, 12000\)/);
  assert.match(app, /result\?\.notModified/);
  assert.match(app, /result\?\.partial === "fields-v1"/);
  assert.match(app, /Object\.entries\(result\.data\)\.forEach\(\(\[field, value\]\) => \{ state\[field\] = value; \}\)/);
  assert.match(app, /rankingTvAutoRefreshTimer = window\.setInterval\([\s\S]{0,180}\}, 10000\)/);
});
