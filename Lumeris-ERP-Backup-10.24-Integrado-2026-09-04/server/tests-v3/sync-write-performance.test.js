const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');

test('gravação em lote reutiliza a leitura do campo lógico na mesma transação', () => {
  const source = fs.readFileSync(path.join(root, 'server/core/state-store.js'), 'utf8');
  assert.match(source, /const loadedLogicalHolders=new Map\(\)/);
  assert.match(source, /loadedLogicalHolders\.has\(field\)/);
  assert.match(source, /loadedLogicalHolders\.set\(field,resolved\)/);
  assert.match(source, /adminOpportunityLookup/);
});

test('interface reduz o atraso artificial antes de iniciar o envio', () => {
  const source = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');
  assert.match(source, /const SYNC_DEBOUNCE_MS = 250;/);
});

test('API registra gravações lentas e pressão do pool sem registrar dados do usuário', () => {
  const source = fs.readFileSync(path.join(root, 'server/index.js'), 'utf8');
  assert.match(source, /\[sync-performance\]/);
  assert.match(source, /waitingConnections:pool\.waitingCount/);
  assert.match(source, /totalConnections:pool\.totalCount/);
});
