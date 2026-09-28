const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const app = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');
const vendas = fs.readFileSync(path.join(root, 'src/pages/StatusVendas.jsx'), 'utf8');
const financeiro = fs.readFileSync(path.join(root, 'src/pages/StatusFinanceiro.jsx'), 'utf8');
const instalacao = fs.readFileSync(path.join(root, 'src/pages/StatusInstalacao.jsx'), 'utf8');
const protocolos = fs.readFileSync(path.join(root, 'src/pages/StatusProtocolos.jsx'), 'utf8');

for (const [name, source, id] of [
  ['vendas', vendas, 'statusVendasProjectSearch'],
  ['financeiro', financeiro, 'statusFinanceiroProjectSearch'],
  ['instalacao', instalacao, 'statusInstalacaoProjectSearch'],
  ['protocolos', protocolos, 'statusProtocolProjectSearch'],
]) {
  test(`tela ${name} possui busca de projeto`, () => {
    assert.match(source, new RegExp(id));
    assert.match(source, /Nome do projeto, cliente, código ou cidade/);
  });
}

test('kanbans setoriais filtram projetos pelo campo de busca', () => {
  assert.match(app, /function sectorStatusProjectMatchesSearch\(/);
  assert.match(app, /allProjects\.filter\(\(project\) => sectorStatusProjectMatchesSearch\(project, sector\)\)/);
  assert.match(app, /projectLabel\(project\)/);
  assert.match(app, /personName\(project\?\.customerId\)/);
});

test('kanban de protocolos usa busca específica por projeto', () => {
  assert.match(app, /function statusProtocolMatchesProjectSearch\(/);
  assert.match(app, /function statusProtocolRows\(/);
  assert.match(app, /canonicalView\(currentRequestedView\(\)\) === "statusprotocolos" \? statusProtocolRows\(\) : rows/);
});

test('busca não remove drag and drop dos cards', () => {
  assert.match(app, /draggable="true" data-sector-project-id/);
  assert.match(app, /data-protocol-id="\$\{protocol\.id\}"/);
});
