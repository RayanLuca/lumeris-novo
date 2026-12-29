// Fase A (22/12/2026) — menu simples, tela inicial "Hoje" e ações rápidas.
// Teste estrutural: nenhuma tela do menu antigo some, principais <= 17,
// "hoje" acessível a todos e tela inicial, ações rápidas apontam para
// telas que existem no menu.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const raiz = path.join(__dirname, '..', '..');
const sidebar = fs.readFileSync(path.join(raiz, 'src/components/layout/Sidebar.jsx'), 'utf8');
const hoje = fs.readFileSync(path.join(raiz, 'src/pages/Hoje.jsx'), 'utf8');
const legacy = fs.readFileSync(path.join(raiz, 'public/legacy/app.js'), 'utf8');
const layout = fs.readFileSync(path.join(raiz, 'src/components/layout/AppLayout.jsx'), 'utf8');

// as views do menu anterior à Fase A (29/12/2026: Homologações saiu, a pedido do usuário)
const VIEWS_ANTIGAS = [
  'dashboard', 'v2-relatorios', 'v2-agenda', 'v2-avisos', 'v2-clientes-fiscais',
  'v2-crm', 'lss', 'v2-rankvendas', 'v2-statusvendas', 'v2-precificacao',
  'protocolos', 'v2-visaogeral', 'v2-kits', 'v2-bonificacao',
  'v2-projeto360', 'v2-instalacoes', 'v2-entregas', 'v2-estoque', 'v2-produtos',
  'v2-fornecedores', 'v2-presenca', 'v2-instalacao', 'v2-manutencao',
  'v2-preventiva', 'v2-seguro', 'v2-monitoramento', 'v2-conciliacao', 'v2-pagar',
  'v2-receber', 'v2-extrato', 'v2-custos', 'v2-fluxo', 'v2-banco-config',
  'v2-fiscal', 'v2-fiscal-emitidas', 'v2-fiscal-recebidas', 'v2-fiscal-config',
  'v2-rh', 'v2-folha', 'configpropostas', 'usuarios', 'v2-parametros',
];

function viewsDoMenu() {
  const bloco = sidebar.slice(sidebar.indexOf('const MENU_UNIFICADO'), sidebar.indexOf('export default function Sidebar'));
  return [...bloco.matchAll(/\["([a-z0-9-]+)",/g)].map((m) => m[1]);
}

test('nenhuma tela do menu antigo some e nenhuma duplica', () => {
  const views = viewsDoMenu();
  for (const view of VIEWS_ANTIGAS) assert.ok(views.includes(view), `sumiu do menu: ${view}`);
  assert.equal(new Set(views).size, views.length, 'view duplicada no menu');
  assert.ok(views.includes('hoje'), 'menu sem a tela Hoje');
});

test('a tela de Homologações saiu por inteiro e a etapa de homologação do projeto continua', () => {
  for (const f of ['src/components/layout/Sidebar.jsx', 'src/v2/V2App.jsx', 'src/acessos.js', 'server/v2/acessos-rotas.js', 'public/legacy/app.js'])
    assert.ok(!fs.readFileSync(path.join(raiz, f), 'utf8').includes('v2-homologacoes'), f);
  // quem tinha a tela marcada no cadastro continua entrando; a marca antiga é ignorada
  const A = require('../../src/acessos');
  const telas = A.telasDe({ role: 'operacional', views: ['v2-homologacoes', 'v2-visaogeral'] });
  assert.deepEqual(telas, ['v2-visaogeral']);
  assert.equal(A.podeTela(telas, 'v2-homologacoes'), false);
  assert.match(fs.readFileSync(path.join(raiz, 'src/v2/pages/StatusProjetos.jsx'), 'utf8'), /homologacao: 'Homologação'/);
});

test('sidebar voltou como era antes da Fase A, com Hoje como item normal', () => {
  // 22/12/2026: Rayan pediu a sidebar anterior (43 itens/10 grupos);
  // a tela Hoje fica só como item do grupo Principal.
  for (const grupo of ['Principal', 'Rotina', 'Vendas', 'Projetos', 'Instalação',
    'Financeiro', 'Banco', 'Fiscal', 'Pessoas', 'Configurações']) {
    assert.ok(sidebar.includes(`["${grupo}", [`), `grupo antigo sumiu: ${grupo}`);
  }
  assert.ok(!sidebar.includes('Mais opções'), 'menu simples da Fase A ainda presente');
  const principal = sidebar.slice(sidebar.indexOf('["Principal"'), sidebar.indexOf('["Rotina"'));
  assert.ok(principal.includes('["hoje", "Hoje"'), 'Hoje fora do grupo Principal');
  assert.ok(principal.includes('["dashboard", "Dashboard"'), 'Dashboard fora do grupo Principal');
});

test('hoje é acessível a todos e é a tela inicial', () => {
  assert.match(legacy, /baseView === "hoje" \|\| baseView === "notificacoes" \|\| baseView === "conversas"\) return true;/);
  assert.match(legacy, /function defaultViewForRole\(\) \{[^}]*return "hoje";/s);
  assert.match(legacy, /hoje: "Hoje/);
  assert.match(layout, /<HojePage \/>/);
});

test('ações rápidas apontam para telas do menu e não gravam nada', () => {
  const views = new Set(viewsDoMenu());
  const alvos = [...hoje.matchAll(/view: '([a-z0-9-]+)'/g)].map((m) => m[1]);
  assert.ok(alvos.length >= 8, 'poucas ações rápidas');
  for (const alvo of alvos) assert.ok(views.has(alvo), `ação rápida para tela fora do menu: ${alvo}`);
  assert.doesNotMatch(hoje, /method:\s*'(POST|PUT|PATCH|DELETE)'/);
  for (const rotulo of ['Nova proposta', 'Agendar instalação', 'Chegou material', 'Saiu para obra', 'Presença de hoje', 'Lançar conta', 'Preparar nota', 'Fechar o mês']) {
    assert.ok(hoje.includes(rotulo), `sem ação rápida: ${rotulo}`);
  }
});

test('tela inicial cobre as funções e usa os alertas do Lumerinho', () => {
  for (const funcao of ['vendedor', 'instalador', 'financeiro', 'admin', 'geral']) {
    assert.ok(hoje.includes(`${funcao}:`), `sem tela inicial para ${funcao}`);
  }
  assert.ok(hoje.includes('/api/v2/lumerinho/alertas'));
  // atalho só aparece se o item do menu estiver liberado para o perfil
  assert.ok(hoje.includes("classList.contains('hidden')"));
});
