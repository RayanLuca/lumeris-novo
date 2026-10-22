const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('Estoque: cards do mês abrem diálogo com listagem detalhada de entradas e saídas', () => {
  const jsx = read('src/pages/Estoque.jsx');
  const app = read('public/legacy/app.js');
  assert.match(jsx, /data-stock-month-details=\{"entrada"\}/);
  assert.match(jsx, /data-stock-month-details=\{"saida"\}/);
  assert.match(jsx, /id=\{"stockMonthlyMovementsDialog"\}/);
  assert.match(jsx, /id=\{"stockMonthlyMovementsList"\}/);
  assert.match(app, /function openStockMonthlyMovementsDialog\(type\)/);
  assert.match(app, /movement\.type === movementType/);
  assert.match(app, /isInPeriod\(movement\.date, currentMonthStart, currentMonthEnd\)/);
  assert.match(app, /Custo unitário/);
  assert.match(app, /Valor total/);
});

test('Estoque: atendimento de solicitação gera custo direto alocado ao projeto e invalida o índice local', () => {
  const store = read('server/core/state-store.js');
  const app = read('public/legacy/app.js');
  assert.match(store, /throw businessValidationError\("stock_item_cost_missing"\)/);
  assert.match(store, /type:"pagar"/);
  assert.match(store, /source:"stock_exit",directProjectCost:true/);
  assert.match(store, /projectId,allocations:\[\{projectId,amount:totalCost\}\]/);
  assert.match(store, /result\.createdTransactions=createdTransactions/);
  assert.match(app, /const createdTransactions = Array\.isArray\(result\.createdTransactions\)/);
  assert.match(app, /invalidateProjectAllocationIndex\(\);\s*renderAll\(\);/);
});

test('Financeiro: o formulário de edição permite sobrescrever a empresa do lançamento', () => {
  const overlays = read('src/components/overlays/LegacyOverlays.jsx');
  const app = read('public/legacy/app.js');
  assert.match(overlays, /id=\{"transactionBusinessUnit"\}/);
  assert.match(overlays, /<option value=\{"lumeris"\}>Lumeris<\/option>/);
  assert.match(overlays, /<option value=\{"iluminar"\}>Iluminar<\/option>/);
  assert.match(app, /businessUnitOverride: true/);
  assert.match(app, /record\.businessUnitOverride === true/);
});

test('Instalações: data prevista permanece editável independentemente da solicitação de materiais', () => {
  const app = read('public/legacy/app.js');
  const start = app.indexOf('function updateInstallationMaterialRequestUi()');
  const end = app.indexOf('\nasync function sendInstallationMaterialRequest()', start);
  assert.ok(start >= 0 && end > start, 'função de atualização de data prevista encontrada');
  const fn = app.slice(start, end);
  assert.match(fn, /els\.installationScheduledDate\.disabled = false/);
  assert.doesNotMatch(fn, /els\.installationScheduledDate\.disabled = Boolean/);
  const saveStart = app.indexOf('async function saveInstallation(event)');
  const saveEnd = app.indexOf('\nfunction ', saveStart + 1);
  const saveFn = app.slice(saveStart, saveEnd > saveStart ? saveEnd : undefined);
  assert.match(saveFn, /const scheduledDate = els\.installationScheduledDate\.value/);
  assert.doesNotMatch(saveFn, /schedulingChanged && !noMaterialRequired && !requestMatchesProject/);
});
