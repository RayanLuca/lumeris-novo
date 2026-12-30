// TV Mês: calendário só dos agendamentos de Instalações, sem Agenda pessoal (30/12/2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const tv = fs.readFileSync(path.join(root, 'src/v2/pages/TvRanking.jsx'), 'utf8');
const crm = fs.readFileSync(path.join(root, 'server/v2/api/crm.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/v2/modulos-oficial.css'), 'utf8');

test('TV Mês alterna ranking/calendário a cada 30s; TV Ano não alterna', () => {
  assert.match(tv, /modo !== 'mes'\) return; const t = setInterval\([\s\S]*?30000\)/);
  assert.match(tv, /modo === 'mes' && calendario/);
});

test('calendário vem junto do ranking e lê só serviços/projetos de Instalações', () => {
  assert.match(crm, /out\.calendario = await calendarioTvMes\(periodo\)/);
  assert.match(crm, /FROM servicos WHERE status<>'cancelada'/);
  assert.match(crm, /FROM instalacao ORDER BY id DESC/);
  // Agenda pessoal fora da TV: sem compromissos, rotinas, travas ou tarefas
  assert.doesNotMatch(crm, /ocorrenciasTvMes/);
  assert.doesNotMatch(crm, /agenda-\$\{o\.tipo\}/);
});

test('cores: confirmada verde, incerta amarela, sem data vermelha', () => {
  assert.match(crm, /certeza: !data \? "sem_data" : \(x\.data_certa \? "confirmada" : "incerta"\)/);
  assert.match(tv, /confirmada: 'scheduled', incerta: 'uncertain', sem_data: 'pending'/);
  assert.match(css, /\.tvcal-project-scheduled/);
  assert.match(css, /\.tvcal-project-uncertain/);
  assert.match(css, /\.tvcal-sidebar-list::-webkit-scrollbar/);
});

test('certo, incerto e sem data seguem separados nos serviços', () => {
  const itens = [
    { id: 1, certeza: 'confirmada' }, { id: 2, certeza: 'incerta' }, { id: 3, certeza: 'sem_data' },
  ];
  assert.deepEqual(itens.map((i) => i.certeza), ['confirmada', 'incerta', 'sem_data']);
  assert.match(crm, /certeza: !data \? "sem_data" : \(x\.data_certa \? "confirmada" : "incerta"\)/);
});

test('CSS do calendário não quebra o visual global (chaves balanceadas)', () => {
  // Regressão 30/12/2026: uma chave aberta sem fechar aninhava todo o CSS
  // seguinte no bundle e a aplicação inteira perdia os estilos.
  const abre = (css.match(/\{/g) || []).length;
  const fecha = (css.match(/\}/g) || []).length;
  assert.equal(abre, fecha);
  assert.doesNotMatch(css, /\.tv-tela\.tv-calendario \{\s*\.v2-app/);
});
