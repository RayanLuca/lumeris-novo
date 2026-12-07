const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const app = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');
const jsx = fs.readFileSync(path.join(root, 'src/pages/Protocolos.jsx'), 'utf8');

function extractFunction(name) {
  const match = app.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n\\}`));
  assert.ok(match, `função ${name} deve existir`);
  return match[0];
}

function makeFilterContext({ start = '2026-02-01', end = '2026-02-10', period = 'todos', history = [] } = {}) {
  const context = {
    els: {
      protocolFilterStartDate: { value: start },
      protocolFilterEndDate: { value: end },
      protocolFilterPeriod: { value: period },
    },
    state: { protocolHistory: history },
    projectPeriodRange: (selected) => selected === '7dias'
      ? { start: '2026-02-04', end: '2026-02-10' }
      : { start: '2026-02-01', end: '2026-02-10' },
    normalizeText: (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(),
    protocolConditionValue: (protocol) => protocol.condition || 'aberto',
    protocolIsOpen: (protocol) => !['concluido', 'cancelado', 'projeto_cancelado'].includes(protocol.status),
  };
  vm.createContext(context);
  vm.runInContext([
    extractFunction('selectedProtocolDateRange'),
    extractFunction('protocolIsCurrentlyOpenForPeriod'),
    extractFunction('protocolHasConditionOrStatusChangeInRange'),
    extractFunction('matchesProtocolSelectedPeriod'),
  ].join('\n'), context);
  return context;
}

const closedProtocol = { id: 'p-closed', status: 'concluido', condition: 'fechado', openedAt: '2025-07-01' };

test('período selecionado mantém todos os protocolos ainda abertos, mesmo antigos', () => {
  const context = makeFilterContext();
  const oldOpen = { id: 'p-open', status: 'em_analise', condition: 'aberto', openedAt: '2024-01-01' };
  assert.equal(context.matchesProtocolSelectedPeriod(oldOpen), true);
});

test('período selecionado inclui protocolo fechado com condição alterada dentro do intervalo', () => {
  const context = makeFilterContext({ history: [
    { protocolId: 'p-closed', action: 'Condição atualizada', createdAt: '2026-02-05T14:20:00.000Z' },
  ] });
  assert.equal(context.matchesProtocolSelectedPeriod(closedProtocol), true);
});

test('período selecionado inclui protocolo com status alterado dentro do intervalo', () => {
  const context = makeFilterContext({ history: [
    { protocolId: 'p-closed', action: 'Mudança de status', createdAt: '2026-02-10T09:00:00.000Z' },
  ] });
  assert.equal(context.matchesProtocolSelectedPeriod(closedProtocol), true);
});

test('alterações de condição ou status fora do intervalo não incluem protocolo encerrado', () => {
  const context = makeFilterContext({ history: [
    { protocolId: 'p-closed', action: 'Mudança de status', createdAt: '2026-01-31T23:59:00.000Z' },
  ] });
  assert.equal(context.matchesProtocolSelectedPeriod(closedProtocol), false);
});

test('movimentações que não sejam de condição ou status não atendem ao filtro por período', () => {
  const context = makeFilterContext({ history: [
    { protocolId: 'p-closed', action: 'Responsável atualizado', createdAt: '2026-02-05T14:20:00.000Z' },
  ] });
  assert.equal(context.matchesProtocolSelectedPeriod(closedProtocol), false);
});

test('opção Todos mantém todos os protocolos, sem exigir histórico ou abertura no período', () => {
  const context = makeFilterContext({ start: '', end: '', period: 'todos' });
  assert.equal(context.matchesProtocolSelectedPeriod(closedProtocol), true);
});

test('edição dos dados do protocolo registra mudança de condição para filtros futuros', () => {
  assert.match(app, /addProtocolHistory\(id, "Condição atualizada"/);
  assert.match(app, /protocolHasConditionOrStatusChangeInRange/);
  assert.match(jsx, /Período rápido de movimentação/);
});
