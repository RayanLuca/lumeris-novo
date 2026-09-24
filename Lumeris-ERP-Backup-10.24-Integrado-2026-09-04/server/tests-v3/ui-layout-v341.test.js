const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('modal de status fica oculto quando fechado e usa .modal no formulario', () => {
  const jsx = read('src/components/overlays/WorkflowStatusDialog.jsx');
  assert.match(jsx, /<dialog className="workflow-status-dialog" id="workflowStatusDialog">/);
  assert.match(jsx, /<form method="dialog" className="modal" id="workflowStatusForm">/);
  assert.doesNotMatch(jsx, /<dialog className="modal workflow-status-dialog"/);
});

test('visualizacao geral fica junto do Dashboard e status ficam junto dos setores', () => {
  const sidebar = read('src/components/layout/Sidebar.jsx');
  const dashboard = sidebar.indexOf('data-view={"dashboard"}');
  const overview = sidebar.indexOf('data-view={"visualizacaoprojeto"}');
  const vendas = sidebar.indexOf('data-view={"vendas"}');
  const statusVendas = sidebar.indexOf('data-view={"statusvendas"}');
  const financeiro = sidebar.indexOf('data-view={"financeirogeral"}');
  const statusFinanceiro = sidebar.indexOf('data-view={"statusfinanceiro"}');
  const protocolos = sidebar.indexOf('data-view={"protocolos"}');
  const statusProtocolos = sidebar.indexOf('data-view={"statusprotocolos"}');
  const instalacoes = sidebar.indexOf('data-view={"instalacoes"}');
  const statusInstalacao = sidebar.indexOf('data-view={"statusinstalacao"}');
  for (const pos of [dashboard, overview, vendas, statusVendas, financeiro, statusFinanceiro, protocolos, statusProtocolos, instalacoes, statusInstalacao]) assert.ok(pos >= 0);
  assert.ok(dashboard < overview);
  assert.ok(vendas < statusVendas);
  assert.ok(financeiro < statusFinanceiro);
  assert.ok(protocolos < statusProtocolos);
  assert.ok(instalacoes < statusInstalacao);
  assert.doesNotMatch(sidebar, /Status por setor/);
});

test('css dos novos cards mantem alinhamento consistente', () => {
  const css = read('src/pages/WorkflowStatus.css');
  assert.match(css, /\.workflow-status-page \.kanban-column\s*\{[\s\S]*grid-template-rows: auto minmax\(0, 1fr\)/);
  assert.match(css, /\.workflow-status-card\s*\{[\s\S]*min-height: 142px/);
  assert.match(css, /\.project-overview-card\s*\{[\s\S]*height: 100%/);
});
