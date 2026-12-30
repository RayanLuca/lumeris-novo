// TV Mês: calendário de serviços + todos os afazeres da Agenda (30/12/2026).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const tv = fs.readFileSync(path.join(root, 'src/v2/pages/TvRanking.jsx'), 'utf8');
const crm = fs.readFileSync(path.join(root, 'server/v2/api/crm.js'), 'utf8');
const agenda = fs.readFileSync(path.join(root, 'server/v2/api/agenda.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/v2/modulos-oficial.css'), 'utf8');

test('TV Mês alterna ranking/calendário a cada 30s; TV Ano não alterna', () => {
  assert.match(tv, /modo !== 'mes'\) return; const t = setInterval\([\s\S]*?30000\)/);
  assert.match(tv, /modo === 'mes' && calendario/);
});

test('calendário vem junto do ranking e lê serviços + Agenda inteira', () => {
  assert.match(crm, /out\.calendario = await calendarioTvMes\(periodo\)/);
  assert.match(crm, /FROM servicos WHERE status<>'cancelada'/);
  assert.match(crm, /ocorrenciasTvMes\(periodo\)/);
  // Agenda sem filtro de dono/tipo: chefe, todos, ocorrências expandidas
  assert.match(agenda, /periodo\(ctx, de, ate, hojeIso\(\), 0, "todos"\)/);
  assert.match(agenda, /return p\.ocorrencias/);
});

test('cores: confirmada verde, incerta amarela, sem data vermelha', () => {
  assert.match(crm, /certeza: !data \? "sem_data" : \(x\.data_certa \? "confirmada" : "incerta"\)/);
  assert.match(tv, /confirmada: 'scheduled', incerta: 'uncertain', sem_data: 'pending'/);
  assert.match(css, /\.tvcal-project-scheduled/);
  assert.match(css, /\.tvcal-project-uncertain/);
  assert.match(css, /\.tvcal-sidebar-list::-webkit-scrollbar/);
});

test('tipos diferentes da Agenda entram no calendário (simulação da mescla)', () => {
  const ocorrencias = [
    { tipo: 'cal', ref: 1, data: '2026-12-10', titulo: 'Reunião', categoria: 'Gestão', hora_ini: '09:00' },
    { tipo: 'rot', ref: 2, data: '2026-12-07', titulo: 'Conciliação', categoria: 'Bancos', hora_ini: '08:00' },
    { tipo: 'crm', ref: 3, data: '2026-12-11', titulo: 'Ligar: cliente', categoria: 'CRM' },
    { tipo: 'cal', ref: 4, data: '2026-12-25', titulo: 'Recesso', bloqueio: true },
  ];
  const tipos = ocorrencias.map((o) => o.bloqueio ? 'Agenda travada' : (o.categoria || o.tipo));
  assert.deepEqual(tipos, ['Gestão', 'Bancos', 'CRM', 'Agenda travada']);
  assert.match(crm, /o\.bloqueio \? "Agenda travada"/);
});

test('CSS do calendário não quebra o visual global (chaves balanceadas)', () => {
  // Regressão 30/12/2026: uma chave aberta sem fechar aninhava todo o CSS
  // seguinte no bundle e a aplicação inteira perdia os estilos.
  const abre = (css.match(/\{/g) || []).length;
  const fecha = (css.match(/\}/g) || []).length;
  assert.equal(abre, fecha);
  assert.doesNotMatch(css, /\.tv-tela\.tv-calendario \{\s*\.v2-app/);
});
