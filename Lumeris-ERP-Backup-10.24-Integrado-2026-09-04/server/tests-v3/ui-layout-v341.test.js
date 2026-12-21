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
  // Menu unificado (fase 1, especificação): itens [view, rótulo, curto] em
  // MENU_UNIFICADO; telas antigas substituídas (financeiro geral, status
  // financeiro/protocolos/instalação) saíram do menu.
  const sidebar = read('src/components/layout/Sidebar.jsx');
  const dashboard = sidebar.indexOf('["dashboard"');
  const overview = sidebar.indexOf('["visualizacaoprojeto"');
  const rankVendas = sidebar.indexOf('["v2-rankvendas"');
  const statusVendas = sidebar.indexOf('["v2-statusvendas"');
  for (const pos of [dashboard, overview, rankVendas, statusVendas]) assert.ok(pos >= 0);
  assert.ok(dashboard < overview);
  assert.ok(rankVendas < statusVendas);
  for (const fora of ['["financeirogeral"', '["statusfinanceiro"', '["statusprotocolos"', '["statusinstalacao"']) {
    assert.equal(sidebar.indexOf(fora), -1, `${fora} fora do menu unificado`);
  }
  assert.doesNotMatch(sidebar, /Status por setor/);
});

test('css dos novos cards mantem alinhamento consistente', () => {
  const css = read('src/pages/WorkflowStatus.css');
  assert.match(css, /\.workflow-status-page \.kanban-column\s*\{[\s\S]*grid-template-rows: auto minmax\(0, 1fr\)/);
  assert.match(css, /\.workflow-status-card\s*\{[\s\S]*min-height: 142px/);
  assert.match(css, /\.project-overview-card\s*\{[\s\S]*height: 100%/);
});
