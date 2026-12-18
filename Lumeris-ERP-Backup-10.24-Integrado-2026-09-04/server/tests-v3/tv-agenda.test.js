const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const app = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'public/legacy/styles.css'), 'utf8');

// Extrai a função pura de normalização da agenda da TV para executar de verdade.
const inicio = app.indexOf('// [tv-agenda-inicio]');
const fim = app.indexOf('// [tv-agenda-fim]');
assert.ok(inicio >= 0 && fim > inicio, 'marcadores da agenda da TV presentes');
const salesTvAgendaNormalize = new Function(
  `${app.slice(inicio, fim)}\nreturn salesTvAgendaNormalize;`,
)();

// Payload no formato da API v2 da agenda (ocorrências já expandidas):
// compromisso único com horário, recorrente mensal expandido, compromisso
// sem horário, trava, rotinas em dias diferentes e tarefa do CRM.
const payload = {
  itens: [
    { id: 1, titulo: 'Reunião de fechamento', hora_ini: '09:00', hora_fim: '10:00', responsavel: 'Ana' },
    { id: 2, titulo: 'Pagar fornecedores', hora_ini: null, hora_fim: null, responsavel: 'Bruno' },
    { id: 3, titulo: 'Feriado municipal', hora_ini: null, hora_fim: null, responsavel: 'Todos' },
  ],
  ocorrencias: [
    { tipo: 'cal', ref: 1, data: '2026-12-10', titulo: 'Reunião de fechamento', responsavel: 'Ana', descricao: 'não exibir' },
    { tipo: 'cal', ref: 2, data: '2026-12-05', titulo: 'Pagar fornecedores', responsavel: 'Bruno' },
    { tipo: 'cal', ref: 2, data: '2027-01-05', titulo: 'Pagar fornecedores', responsavel: 'Bruno' },
    { tipo: 'cal', ref: 3, data: '2026-12-25', titulo: 'Feriado municipal', responsavel: 'Todos', bloqueio: true },
    { tipo: 'rot', ref: 7, data: '2026-12-07', titulo: 'Conciliação bancária', hora_ini: '08:00', hora_fim: '09:00', responsavel: 'Ana' },
    { tipo: 'rot', ref: 7, data: '2026-12-14', titulo: 'Conciliação bancária', hora_ini: '08:00', hora_fim: '09:00', responsavel: 'Ana' },
    { tipo: 'rot', ref: 8, data: '2026-12-11', titulo: 'Conferir estoque', hora_ini: '14:00', hora_fim: '15:00', responsavel: 'Carlos' },
    { tipo: 'crm', ref: 9, data: '2026-12-10', titulo: 'Ligar: cliente exemplo', descricao: 'OP · cliente exemplo', responsavel: 'Ana' },
  ],
};

test('TV Mês monta compromissos e rotinas nos dias certos, sem CRM nem descrição', () => {
  const items = salesTvAgendaNormalize(payload, '2026-12');
  assert.deepEqual(items.map((i) => [i.date, i.kind, i.title, i.horaIni]), [
    ['2026-12-05', 'agenda', 'Pagar fornecedores', ''],
    ['2026-12-07', 'rotina', 'Conciliação bancária', '08:00'],
    ['2026-12-10', 'agenda', 'Reunião de fechamento', '09:00'],
    ['2026-12-11', 'rotina', 'Conferir estoque', '14:00'],
    ['2026-12-14', 'rotina', 'Conciliação bancária', '08:00'],
    ['2026-12-25', 'agenda', 'Feriado municipal', ''],
  ]);
  assert.equal(items.find((i) => i.title === 'Reunião de fechamento').horaFim, '10:00');
  assert.equal(items.find((i) => i.title === 'Feriado municipal').bloqueio, true);
  assert.ok(items.every((i) => !('descricao' in i)));
  assert.ok(items.every((i) => !i.title.includes('cliente exemplo')));
});

test('mês sem agenda continua vazio e payload inválido não quebra', () => {
  assert.deepEqual(salesTvAgendaNormalize(payload, '2026-11'), []);
  assert.deepEqual(salesTvAgendaNormalize(null, '2026-12'), []);
  assert.deepEqual(salesTvAgendaNormalize({}, '2026-12'), []);
  assert.deepEqual(salesTvAgendaNormalize({ ocorrencias: 'x' }, '2026-12'), []);
});

test('TV busca a agenda na mesma sessão, com cache, e falha não quebra a tela', () => {
  assert.match(app, /\/api\/v2\/agenda\?de=\$\{period\}-01&ate=/);
  assert.match(app, /ver=todos/);
  assert.match(app, /credentials: "same-origin"/);
  assert.match(app, /Date\.now\(\) - rankingTvAgendaCache\.fetchedAt < 60000/);
  assert.match(app, /Não foi possível carregar a agenda da TV; mantendo ranking e serviços\./);
  // refresh e abertura da TV carregam a agenda só no modo mês
  assert.equal((app.match(/await loadSalesTvAgenda\(salesTvCalendarPeriod\(\)\)/g) || []).length, 2);
  assert.match(app, /period"\) !== "year"\) \{\s*await loadSalesTvAgenda/);
});

test('calendário da TV mistura serviços, compromissos e rotinas com limite e legenda', () => {
  assert.match(app, /const allMarkup = \[\.\.\.serviceMarkup, \.\.\.agendaMarkup\]/);
  assert.match(app, /allMarkup\.slice\(0, 3\)/);
  assert.match(app, /tvcal-\$\{item\.kind\}/);
  assert.match(app, /<b>\$\{agendaCount\}<\/b> compromissos/);
  assert.match(app, /<b>\$\{rotinaCount\}<\/b> rotinas/);
  assert.match(app, /Compromisso da agenda/);
  assert.match(app, /Rotina do cronograma/);
  // detalhes do dia listam também compromissos e rotinas
  assert.match(app, /const agendaCards = agendaDoDia\.map/);
  assert.match(app, /serviceCards \+ agendaCards/);
  assert.match(styles, /\.tvcal-agenda \{/);
  assert.match(styles, /\.tvcal-rotina \{/);
  assert.match(styles, /\.tvcal-legend i\.purple/);
  assert.match(styles, /\.tvcal-legend i\.blue/);
});
