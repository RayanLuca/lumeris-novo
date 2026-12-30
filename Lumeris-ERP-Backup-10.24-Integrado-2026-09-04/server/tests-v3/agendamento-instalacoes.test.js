// Novo agendamento em Instalações (30/12/2026, igual à aplicação antiga):
// botão, calendário inline, vários dias, data confirmada/incerta e o mesmo
// serviço aparecendo em cada dia no calendário da TV Mês.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const tela = fs.readFileSync(path.join(root, 'src/v2/pages/Instalacoes.jsx'), 'utf8');
const tv = fs.readFileSync(path.join(root, 'src/v2/pages/TvRanking.jsx'), 'utf8');
const obras = fs.readFileSync(path.join(root, 'server/v2/api/obras.js'), 'utf8');
const crm = fs.readFileSync(path.join(root, 'server/v2/api/crm.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/v2/modulos-oficial.css'), 'utf8');
const migracao = fs.readFileSync(path.join(root, 'server/v2/migrations/023_agendamento_instalacoes.sql'), 'utf8');

test('Instalações tem botão Novo agendamento e a tela do agendador antigo', () => {
  assert.match(tela, />Novo agendamento<\/button>/);
  assert.match(tela, /ir\('instalacoes\/agendar'\)/);
  assert.match(tela, /sub === 'agendar'/);
  assert.match(tela, /Calendário de serviços/);
  assert.match(tela, /Consulte os mesmos agendamentos da TV Mês/);
  assert.match(tela, /1\. Escolha o projeto ou serviço/);
  assert.match(tela, /2\. Defina a data/);
  assert.match(tela, /\+ Adicionar data/);
  assert.match(tela, /Observações do agendamento/);
  assert.match(tela, /3\. Como está a definição dessa data\?/);
  assert.match(tela, /Data confirmada/);
  assert.match(tela, /Data incerta/);
  assert.match(tela, /Excluir agendamento/);
  assert.match(tela, /Salvar agendamento/);
  assert.match(tela, /\+ Agendar neste dia/);
});

test('agendar grava no serviço/projeto, sem duplicar na Agenda', () => {
  assert.match(tela, /api\(`obras\/servicos\/\$\{atual\.id\}`, \{ method: 'PUT', body \}\)/);
  assert.match(tela, /api\('obras\/servicos', \{ method: 'POST'/);
  assert.match(tela, /datas_agendamento: dias, data_prevista: dias\[0\]/);
  assert.match(tela, /data_certa: certeza === 'confirmada' \? 1 : 0/);
  assert.doesNotMatch(tela, /agenda\/itens/);
  // excluir limpa só as datas, mantendo serviço e projeto
  assert.match(tela, /datas_agendamento: \[\], data_prevista: '', data_certa: 1, obs_agendamento: ''/);
  assert.match(tela, /O cadastro do serviço e do projeto será mantido/);
});

test('servidor valida os dias, sincroniza data_prevista e o status', () => {
  assert.match(obras, /"datas_agendamento", "obs_agendamento"/);
  assert.match(obras, /function datasAgendamento\(v\)/);
  assert.match(obras, /out\.data_prevista = dias\[0\] \|\| null/);
  assert.match(obras, /sv\.status = "programada"/);
  assert.match(obras, /sv\.status = "sem_programacao"/);
  assert.match(migracao, /ADD COLUMN IF NOT EXISTS datas_agendamento text/);
  assert.match(migracao, /ADD COLUMN IF NOT EXISTS obs_agendamento text/);
});

test('TV Mês recebe os dias e separa confirmada, incerta e sem data', () => {
  assert.match(crm, /const datas = datasDoServico\(x\)/);
  assert.match(crm, /data, datas, certeza: !data \? "sem_data" : \(x\.data_certa \? "confirmada" : "incerta"\)/);
  assert.match(crm, /obs: x\.obs_agendamento \|\| x\.obs/);
  // mesmo serviço em cada dia agendado, contadores por serviço
  assert.match(tv, /it\.datas\?\.length \? it\.datas : \[it\.data\]/);
  const itens = [
    { id: 1, datas: ['2026-12-09', '2026-12-10'], certeza: 'confirmada' },
    { id: 2, datas: ['2026-12-14'], certeza: 'incerta' },
    { id: 3, datas: [], certeza: 'sem_data' },
  ];
  const porDia = new Map();
  for (const it of itens) for (const dia of it.datas) {
    if (!porDia.has(dia)) porDia.set(dia, []);
    porDia.get(dia).push(it.id);
  }
  assert.deepEqual(porDia.get('2026-12-09'), [1]);
  assert.deepEqual(porDia.get('2026-12-10'), [1]);
  assert.deepEqual(porDia.get('2026-12-14'), [2]);
  assert.equal(itens.filter((i) => i.certeza === 'confirmada').length, 1);
  assert.equal(itens.filter((i) => i.certeza === 'incerta').length, 1);
  assert.equal(itens.filter((i) => i.certeza === 'sem_data').length, 1);
});

test('CSS do agendador é escopado e não quebra o visual global', () => {
  const abre = (css.match(/\{/g) || []).length;
  const fecha = (css.match(/\}/g) || []).length;
  assert.equal(abre, fecha);
  assert.match(css, /\.v2-app \.inst-agendador \.ag-grade/);
  assert.match(css, /\.v2-app \.inst-agendador \.ag-evento\.uncertain/);
  assert.doesNotMatch(css, /^\.ag-/m);
});
