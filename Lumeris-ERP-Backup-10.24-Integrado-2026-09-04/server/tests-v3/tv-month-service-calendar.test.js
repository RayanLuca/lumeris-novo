const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const app = fs.readFileSync(path.join(root, 'public/legacy/app.js'), 'utf8');
const page = fs.readFileSync(path.join(root, 'src/pages/Instalacoes.jsx'), 'utf8');
const styles = fs.readFileSync(path.join(root, 'public/legacy/styles.css'), 'utf8');

test('TV mensal alterna entre ranking e calendário a cada 30 segundos e não afeta a TV anual', () => {
  assert.match(app, /function startSalesRankingTvAlternation\(\)/);
  assert.match(app, /rankingTvRotationTimer\s*=\s*window\.setInterval\([\s\S]*?30000\)/);
  assert.match(app, /if\s*\(params\.get\("period"\)\s*===\s*"year"\)\s*return/);
  assert.match(app, /if\s*\(rankingTvShowingCalendar\)\s*renderSalesCalendarTvMode\(\);\s*else\s*renderSalesRankingTvModeInternal\(\)/);
});

test('calendário apresenta serviços do mês e cores conforme confirmação de data', () => {
  assert.match(app, /function salesTvCalendarRowStatus\(item\)/);
  assert.match(app, /if\s*\(!item\?\.scheduledDate\)\s*return\s*"pending"/);
  assert.match(app, /item\.scheduleCertainty\s*===\s*"incerta"\s*\?\s*"uncertain"\s*:\s*"scheduled"/);
  assert.match(app, /const dates = \[\.\.\.new Set\(\[\.\.\.\(Array\.isArray\(item\.scheduledDates\)/);
  assert.match(app, /dates\.filter\(\(date\) => date\.slice\(0,\s*7\) === period\)/);
  assert.match(app, /projects\.forEach/);
  assert.match(styles, /\.tvcal-project-scheduled/);
  assert.match(styles, /\.tvcal-project-uncertain/);
  assert.match(styles, /\.tvcal-project\s*\{/);
  assert.match(styles, /\.tvcal-sidebar-list::-webkit-scrollbar\s*\{\s*display:none/);
  assert.match(app, /rankingTvCalendarScrollOffset/);
  assert.match(app, /function startSalesTvCalendarSidebarScroll\(\)/);
  assert.match(app, /list\.addEventListener\("scroll", \(\) =>/);
  assert.match(app, /rankingTvCalendarScrollOffset = Math\.max\(0, Math\.min\(currentMax, list\.scrollTop\)\)/);
  assert.match(styles, /#installationScheduleItems \.installation-scheduler-item-copy strong[\s\S]*?overflow-wrap:\s*anywhere/);
  assert.match(styles, /#installationScheduleItems \.installation-scheduler-item-meta/);
  assert.match(styles, /\.tvcal-sidebar-list::-webkit-scrollbar \{\s*display:\s*none\s*!important/);
  assert.match(app, /function openSalesTvCalendarDayDetails\(dateIso\)/);
  assert.match(app, /data-tvcal-date=\"\$\{iso\}\"/);
});

test('Instalações tem fluxo de agendamento e o status de certeza da data é persistido', () => {
  assert.match(page, /id=\{"scheduleInstallationBtn"\}/);
  assert.match(page, /id=\{"installationScheduleCertainty"\}/);
  assert.match(app, /document\.querySelector\("#scheduleInstallationBtn"\)/);
  assert.match(app, /scheduleCertainty:\s*scheduledDate\s*\?\s*scheduleCertainty\s*:\s*"confirmada"/);
  assert.match(app, /document\.querySelector\("#installationScheduleCertainty"\)\.value\s*=\s*installation\.scheduleCertainty\s*===\s*"incerta"/);
  assert.match(page, /id=\{"installationSchedulerPage"\}/);
  assert.match(page, /id=\{"installationScheduleItems"\}/);
  assert.match(page, /name=\{"installationScheduleCertaintyChoice"\}/);
  assert.match(page, /id=\{\"installationScheduleDates\"\}/);
  assert.match(page, /id=\{\"addInstallationScheduleDateBtn\"\}/);
  assert.match(app, /installation\.scheduledDates = \[\.\.\.new Set\(scheduledDates\)\]\.sort\(\)/);
  assert.match(app, /function saveInstallationSchedule\(event\)/);
  assert.match(app, /await persistAndConfirm\(\["projetos"\]\)/);
});
