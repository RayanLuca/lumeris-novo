const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('visualizacao geral abre projeto em uma tela interna de detalhes', () => {
  const app = read('public/legacy/app.js');
  const layout = read('src/components/layout/AppLayout.jsx');
  const detail = read('src/pages/DetalheVisualizacaoProjeto.jsx');
  assert.match(app, /function openProjectOverviewFullDetail\(projectId\)/);
  assert.match(app, /setView\("detalhevisualizacaoprojeto"\)/);
  assert.match(app, /data-project-overview-open/);
  assert.match(layout, /<DetalheVisualizacaoProjetoPage \/>/);
  assert.match(detail, /id="detalhevisualizacaoprojeto"/);
  assert.match(detail, /Voltar para Visualização Geral/);
});

test('todos os blocos de status do projeto sao expansíveis e possuem historico', () => {
  const app = read('public/legacy/app.js');
  assert.match(app, /<details class="project-overview-expand-card/);
  for (const id of ['vendas','financeiro','protocolos','instalacao','materiais']) {
    assert.match(app, new RegExp(`id:\\"${id}\\"`));
  }
  assert.match(app, /Histórico de etapas/);
  assert.match(app, /Histórico do protocolo/);
  assert.match(app, /data-overview-jump/);
});

test('detalhe da visualizacao geral continua liberado para todos os setores', () => {
  const app = read('public/legacy/app.js');
  for (const sector of ['financeiro','comercial','vendas','projetos','instaladores','engenharia','estoque','protocolos','diretoria']) {
    const line = app.split('\n').find((entry) => entry.trim().startsWith(`${sector}: [`));
    assert.ok(line, `setor ${sector} deve existir`);
    assert.match(line, /detalhevisualizacaoprojeto/);
  }
});
