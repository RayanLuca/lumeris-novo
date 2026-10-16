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
  assert.match(legacy, /fetch\("\/api\/stock\/import"/);
  assert.match(legacy, /result\.committed !== true/);
  assert.match(legacy, /saveStockCatalogOnServer\(\{ \.\.\.payload, migrationVersion \}\)/);
});

test('telas financeiras oferecem filtro Lumeris/Iluminar', () => {
  const accounts = read('src/pages/ContasFinanceiras.jsx');
  const general = read('src/pages/FinanceiroGeral.jsx');
  const legacy = read('public/legacy/app.js');
  for (const id of ['receberCompanyFilter', 'pagarCompanyFilter']) {
    assert.match(accounts, new RegExp(`id="${id}"`));
    assert.match(accounts, /value="lumeris"/);
    assert.match(accounts, /value="iluminar"/);
  }
  assert.match(general, /id="financeControlCompany"/);
  assert.match(legacy, /function financialRecordMatchesCompany\(/);
  assert.match(legacy, /financialRecordMatchesCompany\(item, companyFilter\)/);
  assert.match(legacy, /financialControlCashEvents\(range, selectedCompany\)/);
  assert.match(legacy, /selectedCompany === "todos" \|\| projectBusinessUnit\(project\) === selectedCompany/);
});
