const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "../..");

test("presenças cadastra funcionários manualmente, sem usar usuários da aplicação", () => {
  const page = fs.readFileSync(path.join(ROOT, "src/pages/Presencas.jsx"), "utf8");
  const app = fs.readFileSync(path.join(ROOT, "public/legacy/app.js"), "utf8");
  const employeeList = app.match(/function attendanceEmployees\(\) \{[\s\S]*?\n\}/)?.[0] || "";
  const registrationHandler = app.match(/attendanceEmployeeForm[\s\S]*?toast\("Funcionário adicionado à equipe\."\)/)?.[0] || "";

  assert.match(page, /id="attendanceEmployeeForm"/);
  assert.match(page, /name="name"/);
  assert.match(page, /name="role"/);
  assert.match(employeeList, /state\.attendanceEmployees/);
  assert.doesNotMatch(employeeList, /state\.users/);
  assert.match(registrationHandler, /state\.attendanceEmployees\.push/);
  assert.match(registrationHandler, /persist\(\["presencas"\]\)/);
});

test("cadastro e registros de presença sincronizam em escopo próprio", () => {
  const client = fs.readFileSync(path.join(ROOT, "public/legacy/app.js"), "utf8");
  const server = fs.readFileSync(path.join(ROOT, "server/core/state-store.js"), "utf8");
  assert.match(client, /presencas:\s*\["attendanceEmployees",\s*"attendanceRecords",\s*"employeeAllocations"\]/);
  assert.match(server, /presencas:\s*\["attendanceEmployees",\s*"attendanceRecords",\s*"employeeAllocations"\]/);
  assert.match(client, /if \(view === "presencas"\) return \["presencas"\]/);
});

test("jornada padrão é salva por funcionário e reutilizada ao criar registros diários", () => {
  const page = fs.readFileSync(path.join(ROOT, "src/pages/Presencas.jsx"), "utf8");
  const app = fs.readFileSync(path.join(ROOT, "public/legacy/app.js"), "utf8");
  const registrationHandler = app.match(/attendanceEmployeeForm[\s\S]*?toast\("Funcionário adicionado à equipe\."\)/)?.[0] || "";
  const scheduleHandler = app.match(/const standardField = event\.target\.closest\("\[data-attendance-standard-field\]"\);[\s\S]*?renderAttendancePage\(\);/)?.[0] || "";
  const recordCreator = app.match(/function createAttendanceRecord\(employeeId, date\) \{[\s\S]*?\n\}/)?.[0] || "";

  assert.match(page, /name="standardEntryTime"/);
  assert.match(page, /name="standardExitTime"/);
  assert.match(page, /Entrada padrão/);
  assert.match(page, /Saída padrão/);
  assert.match(registrationHandler, /standardEntryTime/);
  assert.match(registrationHandler, /standardExitTime/);
  assert.match(scheduleHandler, /employee\[fieldName\] = standardField\.value/);
  assert.match(scheduleHandler, /persist\(\["presencas"\]\)/);
  assert.match(recordCreator, /entryTime: employee\?\.standardEntryTime/);
  assert.match(recordCreator, /exitTime: employee\?\.standardExitTime/);
  assert.match(app, /record\.entryTime \?\? employee\.standardEntryTime/);
  assert.match(app, /record\.exitTime \?\? employee\.standardExitTime/);
});

test("histórico de presença mostra cronograma mensal com dias e situação por funcionário", () => {
  const page = fs.readFileSync(path.join(ROOT, "src/pages/Presencas.jsx"), "utf8");
  const app = fs.readFileSync(path.join(ROOT, "public/legacy/app.js"), "utf8");
  const historyRenderer = app.match(/function renderAttendanceHistory\(\) \{[\s\S]*?\n\}/)?.[0] || "";
  const workedHoursCalculator = app.match(/function attendanceWorkedMinutes\(record\) \{[\s\S]*?\n\}/)?.[0] || "";
  const durationFormatter = app.match(/function formatAttendanceDuration\(minutes, compact = false\) \{[\s\S]*?\n\}/)?.[0] || "";

  assert.match(page, /id="attendanceHistoryMonth"/);
  assert.match(page, /id="attendanceHistoryEmployeeSearch"/);
  assert.match(page, /Histórico mensal de presença e horas/);
  assert.match(page, /className="attendance-history-legend"/);
  assert.match(historyRenderer, /daysInMonth/);
  assert.match(historyRenderer, /attendance-history-table/);
  assert.match(historyRenderer, /Horas trabalhadas/);
  assert.match(historyRenderer, /Horas no mês/);
  assert.match(historyRenderer, /attendanceWorkedMinutes\(record\)/);
  assert.match(historyRenderer, /normalizeText\(employee\.name\)\.includes\(employeeQuery\)/);
  assert.match(historyRenderer, /status === "presente" \? "P"/);
  assert.match(historyRenderer, /status === "falta" \? "F"/);
  assert.match(historyRenderer, /status === "saida_antecipada" \? "S"/);
  assert.match(historyRenderer, /status === "presente" \? "present"/);
  assert.match(historyRenderer, /status === "falta" \? "absent"/);
  assert.match(historyRenderer, /status === "saida_antecipada" \? "early"/);
  assert.match(historyRenderer, /recordsByEmployeeAndDate/);
  assert.match(workedHoursCalculator, /record\.status === "falta"/);
  assert.match(workedHoursCalculator, /duration < 0 \? duration \+ 24 \* 60 : duration/);
  assert.match(durationFormatter, /padStart\(2, "0"\)/);

  const calculator = vm.runInNewContext(`(${workedHoursCalculator})`);
  assert.equal(calculator({ entryTime: "08:00", exitTime: "17:30", status: "presente" }), 510);
  assert.equal(calculator({ entryTime: "22:00", exitTime: "06:00", status: "presente" }), 420);
  assert.equal(calculator({ entryTime: "08:00", exitTime: "17:00", status: "falta" }), 0);
  assert.equal(calculator({ entryTime: "08:00", exitTime: "", status: "presente" }), 0);
  assert.match(workedHoursCalculator, /record\.status === "falta_justificada"/);
  assert.match(workedHoursCalculator, /record\.justifiedMinutes/);
  assert.equal(calculator({ entryTime: "08:00", exitTime: "17:00", status: "falta_justificada", justifiedMinutes: 480 }), 480);
  assert.equal(calculator({ entryTime: "08:00", exitTime: "17:00", status: "falta_justificada" }), 480);
  assert.match(app, /falta_justificada: "Falta justificada"/);
  assert.match(app, /record\.justifiedMinutes = attendanceWorkedMinutes/);
  assert.match(historyRenderer, /record\.status === "falta" \|\| record\.status === "falta_justificada"/);
  assert.match(historyRenderer, /Horas contabilizadas/);
});

test("alocações são gravadas por data e podem ser filtradas por data, funcionário e atividade", () => {
  const page = fs.readFileSync(path.join(ROOT, "src/pages/Presencas.jsx"), "utf8");
  const app = fs.readFileSync(path.join(ROOT, "public/legacy/app.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "src/pages/Presencas.css"), "utf8");
  const allocationRenderer = app.match(/function renderEmployeeAllocations\(\) \{[\s\S]*?\n\}/)?.[0] || "";
  const allocationHandler = app.match(/root\.querySelector\("#allocationForm"\)[\s\S]*?renderEmployeeAllocations\(\);[\s\S]*?\n \}\);/)?.[0] || "";

  assert.match(page, /id="allocationDate"/);
  assert.match(page, /id="allocationHistoryDate"/);
  assert.match(page, /id="allocationHistoryEmployee"/);
  assert.match(page, /id="allocationHistorySearch"/);
  assert.match(allocationHandler, /date=root\.querySelector\("#allocationDate"\)\.value/);
  assert.match(allocationHandler, /item\.date===date&&String\(item\.employeeId\)===employeeId&&String\(item\.projectId\)===String\(projectId\)/);
  assert.match(allocationRenderer, /item\.date !== date/);
  assert.match(allocationRenderer, /item\.employeeId\) !== employeeId/);
  assert.match(allocationRenderer, /searchableText\.includes\(query\)/);
  assert.match(css, /#presencas \.attendance-history-table tbody td\.attendance-history-cell\.present\{background-color:#dcfce7!important/);
  assert.match(css, /#presencas \.attendance-history-table tbody td\.attendance-history-cell\.absent\{background-color:#fee2e2!important/);
  assert.match(css, /#presencas \.attendance-history-table tbody td\.attendance-history-cell\.early\{background-color:#fef9c3!important/);
});

test("somente o setor presença habilita a tela e a sincronização da equipe", () => {
  const page = fs.readFileSync(path.join(ROOT, "src/pages/Usuarios.jsx"), "utf8");
  const app = fs.readFileSync(path.join(ROOT, "public/legacy/app.js"), "utf8");
  const auth = require("../core/auth");
  const viewAccess = app.match(/const SECTOR_ALLOWED_VIEWS = \{[\s\S]*?\n\};/)?.[0] || "";
  const projectScope = viewAccess.match(/projetos:\s*\[([^\]]*)\]/)?.[1] || "";
  const installerScope = viewAccess.match(/instaladores:\s*\[([^\]]*)\]/)?.[1] || "";
  const presenceScope = viewAccess.match(/presencas:\s*\[([^\]]*)\]/)?.[1] || "";

  // 23/12/2026: o cadastro marca funcionalidades (src/acessos.js), e nada vem marcado de fábrica
  const acessos = require("../../src/acessos");
  assert.ok(acessos.CHAVES.includes("v2-presenca"));
  assert.doesNotMatch(page, /defaultChecked=\{true\}[^>]*data-user-view|data-user-view[^>]*defaultChecked/);
  assert.equal(auth.canScope({ role: "usuario", views: ["v2-presenca"] }, "presencas"), true);
  assert.equal(auth.canScope({ role: "usuario", views: ["v2-instalacoes"] }, "presencas"), false);
  assert.doesNotMatch(projectScope, /presencas/);
  assert.doesNotMatch(installerScope, /presencas/);
  assert.match(presenceScope, /"presencas"/);
  assert.equal(auth.canScope({ role: "usuario", sectors: ["presencas"] }, "presencas"), true);
  assert.equal(auth.canScope({ role: "usuario", sectors: ["presencas"] }, "projetos"), false);
  assert.equal(auth.canScope({ role: "usuario", sectors: ["projetos"] }, "presencas"), false);
});

test("cronograma de presença mantém contraste e cores legíveis no tema escuro", () => {
  const darkTheme = fs.readFileSync(path.join(ROOT, "src/dark-theme.css"), "utf8");

  assert.match(darkTheme, /#presencas \.attendance-history-table tbody td\.attendance-history-cell\.present,[\s\S]*?background-color:\s*#14532d\s*!important/);
  assert.match(darkTheme, /#presencas \.attendance-history-table tbody td\.attendance-history-cell\.absent,[\s\S]*?background-color:\s*#7f1d1d\s*!important/);
  assert.match(darkTheme, /#presencas \.attendance-history-table tbody td\.attendance-history-cell\.early,[\s\S]*?background-color:\s*#713f12\s*!important/);
  assert.match(darkTheme, /attendance-history-table tbody td \{[\s\S]*?color:\s*#f3f4f6\s*!important/);
});

test("cronograma fica antes da alocação e filtra funcionários com resumo mensal", () => {
  const page = fs.readFileSync(path.join(ROOT, "src/pages/Presencas.jsx"), "utf8");
  const app = fs.readFileSync(path.join(ROOT, "public/legacy/app.js"), "utf8");
  const css = fs.readFileSync(path.join(ROOT, "src/pages/Presencas.css"), "utf8");
  const historyRenderer = app.match(/function renderAttendanceHistory\(\) \{[\s\S]*?\n\}/)?.[0] || "";
  const historyPanelPosition = page.indexOf('className="panel attendance-panel attendance-history-panel"');
  const allocationPanelPosition = page.indexOf('className="panel attendance-panel attendance-allocation"');

  assert.ok(historyPanelPosition >= 0 && historyPanelPosition < allocationPanelPosition);
  assert.match(page, /id="attendanceHistoryEmployeeSearch"/);
  assert.match(historyRenderer, /normalizeText\(employee\.name\)\.includes\(employeeQuery\)/);
  assert.match(historyRenderer, /countsForEmployee/);
  assert.match(historyRenderer, /attendanceHistorySummary/);
  assert.match(historyRenderer, /Saídas antecipadas/);
  assert.match(app, /event\.target\.id==="attendanceHistoryEmployeeSearch"\) renderAttendanceHistory\(\)/);
  assert.match(historyRenderer, /const scrollLeft = target\.querySelector\("\.attendance-history-wrap"\)\?\.scrollLeft \|\| 0/);
  assert.match(historyRenderer, /renderedWrap\.scrollLeft = scrollLeft/);
  assert.match(css, /attendance-history-summary/);
  assert.match(css, /#presencas \.attendance-history-table \.history-count\{position:static!important;right:auto!important/);
  assert.match(css, /#presencas \.attendance-history-table \.history-count\.early\{width:120px!important;min-width:120px!important/);
  assert.match(css, /#presencas \.attendance-history-table \.history-count\.hours\{width:100px!important;min-width:100px!important/);
});
