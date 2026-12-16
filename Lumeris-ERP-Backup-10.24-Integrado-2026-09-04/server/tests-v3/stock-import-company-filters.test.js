const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('importação de estoque usa endpoint transacional no servidor', () => {
  const api = read('server/index.js');
  const store = read('server/core/state-store.js');
  const legacy = read('public/legacy/app.js');
  assert.match(api, /app\.post\("\/api\/stock\/import"/);
  assert.match(api, /store\.replaceStockCatalog\(body/);
  assert.match(store, /async function replaceStockCatalog\(/);
  assert.match(store, /return transaction\(async \(client\) => \{/);
  assert.match(store, /await acquireWriteLock\(client\)/);
  assert.match(store, /\["stockItems", replacementItems\]/);
  assert.match(legacy, /fetchWithTimeout\("\/api\/stock\/import"/);
  assert.match(legacy, /result\.committed !== true/);
  assert.match(store, /const responseFields = fieldsToRead\.filter\(\(field\) => field !== \"stockMovements\"\)/);
  assert.ok(legacy.includes('const confirmedBase = cloneStateValue(remoteSyncBaseState || {});'));
  assert.match(legacy, /const SYNC_WRITE_TIMEOUT_MS = 90000/);
  assert.match(legacy, /const STOCK_IMPORT_TIMEOUT_MS = 120000/);
  assert.match(legacy, /saveStockCatalogOnServer\(\{ \.\.\.payload, migrationVersion \}\)/);
});

test('telas financeiras oferecem filtro Lumeris/Iluminar', () => {
  const accounts = read('src/pages/ContasFinanceiras.jsx');
  const receber = read('src/pages/Receber.jsx');
  const pagar = read('src/pages/Pagar.jsx');
  const general = read('src/pages/FinanceiroGeral.jsx');
  const legacy = read('public/legacy/app.js');
  for (const id of ['receberCompanyFilter', 'pagarCompanyFilter']) {
    assert.match(accounts, new RegExp(`id="${id}"`));
    assert.ok((id === 'receberCompanyFilter' ? receber : pagar).includes(`id={"${id}"}`));
    assert.match(accounts, /value="lumeris"/);
    assert.match(accounts, /value="iluminar"/);
  }
  assert.match(receber, /value=\{\"iluminar\"\}/);
  assert.match(pagar, /value=\{\"iluminar\"\}/);
  assert.match(general, /id="financeControlCompany"/);
  assert.doesNotMatch([accounts, receber, pagar, general, legacy].join("\n"), /illuminar/i);
  assert.match(legacy, /function financialRecordMatchesCompany\(/);
  assert.match(legacy, /financialRecordMatchesCompany\(item, companyFilter\)/);
  assert.match(legacy, /financialControlCashEvents\(range, selectedCompany\)/);
  assert.match(legacy, /selectedCompany === "todos" \|\| projectBusinessUnit\(project\) === selectedCompany/);
});
