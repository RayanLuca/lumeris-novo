const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const tela = fs.readFileSync(path.join(root, 'src/v2/pages/Estoque.jsx'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/v2/pages/EstoqueVisual.css'), 'utf8');

// Extrai as funções puras do visual para executar de verdade.
const inicio = tela.indexOf('// [estoque-visual-inicio]');
const fim = tela.indexOf('// [estoque-visual-fim]');
assert.ok(inicio >= 0 && fim > inicio, 'marcadores do visual do estoque presentes');
const { agruparCategoriasEstoque, fotoCategoriaEstoque } = new Function(
  `${tela.slice(inicio, fim)}\nreturn { agruparCategoriasEstoque, fotoCategoriaEstoque };`,
)();

const itens = [
  { id: 1, nome: 'Cabo 6mm', categoria: 'Elétrica', saldo: 100, minimo: 20, custo_medio: 5, ativo: 1 },
  { id: 2, nome: 'Disjuntor', categoria: 'Elétrica', saldo: 10, minimo: 20, custo_medio: 30, ativo: 1 },
  { id: 3, nome: 'Módulo 550W', categoria: 'Módulos', saldo: 0, minimo: 4, custo_medio: 400, ativo: 1 },
  { id: 4, nome: 'Luva', categoria: 'EPI', saldo: 50, minimo: 10, custo_medio: 12, ativo: 1 },
  { id: 5, nome: 'Item desativado', categoria: 'EPI', saldo: 0, minimo: 1, custo_medio: 99, ativo: 0 },
  { id: 6, nome: 'Sem cadastro', categoria: '', saldo: 3, minimo: 0, custo_medio: 2, ativo: 1 },
];

test('cards por categoria somam valor e saúde a partir dos itens atuais', () => {
  const grupos = agruparCategoriasEstoque(itens);
  assert.deepEqual(grupos.map((g) => [g.categoria, g.foto, g.itens, g.valor, g.ok, g.atencao, g.urgente, g.nivel]), [
    ['Elétrica', 'eletrica', 2, 800, 1, 1, 0, 'warning'],
    ['EPI', 'epi', 1, 600, 1, 0, 0, 'good'],
    ['Módulos', 'modulos', 1, 0, 0, 0, 1, 'urgent'],
    ['Sem categoria', 'diversos', 1, 6, 1, 0, 0, 'good'],
  ]);
});

test('foto da categoria segue o mapeamento da tela antiga, com diversos de reserva', () => {
  assert.equal(fotoCategoriaEstoque('Estrutura metálica'), 'estrutura');
  assert.equal(fotoCategoriaEstoque('Segurança do trabalho'), 'epi');
  assert.equal(fotoCategoriaEstoque('Veículos'), 'carro');
  assert.equal(fotoCategoriaEstoque('Qualquer outra'), 'diversos');
  assert.equal(fotoCategoriaEstoque(null), 'diversos');
  assert.deepEqual(agruparCategoriasEstoque(null), []);
  assert.deepEqual(agruparCategoriasEstoque([]), []);
});

test('visual usa banner e fotos que já existem no repositório, sem dado do zip', () => {
  assert.ok(css.includes("url('/assets/estoque-banner.jpg')"), 'banner do estoque');
  for (const foto of ['eletrica', 'estrutura', 'modulos', 'epi', 'limpeza', 'uniforme', 'escritorio', 'carro', 'copa', 'diversos']) {
    assert.ok(css.includes(`url('/assets/stock-categories/${foto}.jpg')`), `foto ${foto} no CSS`);
    assert.ok(fs.existsSync(path.join(root, 'public/assets/stock-categories', `${foto}.jpg`)), `asset ${foto}.jpg existe`);
  }
  assert.ok(fs.existsSync(path.join(root, 'public/assets/estoque-banner.jpg')), 'banner existe');
  assert.ok(tela.includes('Adicionar planilha de estoque atualizada') && !css.includes('.xlsx'), 'botão da planilha atualizada sem dado do zip no visual');
  assert.ok(!tela.includes('lumeris-stock-baseline'), 'baseline do zip fora');
});

test('clique no card abre as retiradas filtradas pela categoria, sem rota nova', () => {
  assert.ok(tela.includes("localStorage.setItem('filtro_req', JSON.stringify({ cat:"), 'filtro de categoria existente');
  assert.ok(tela.includes("irPara('saidas')"), 'vai para a aba de retiradas atual');
  assert.ok(tela.includes("import './EstoqueVisual.css'"), 'CSS escopado importado na tela');
});
