const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "../..");
const app = fs.readFileSync(path.join(ROOT, "public/legacy/app.js"), "utf8");
const page = fs.readFileSync(path.join(ROOT, "src/pages/Instalacoes.jsx"), "utf8");
const styles = fs.readFileSync(path.join(ROOT, "public/legacy/styles.css"), "utf8");

test("tela de agendamento oferece exclusão explícita sem apagar o serviço", () => {
  assert.match(page, /id=\{\"deleteInstallationScheduleBtn\"\}/);
  assert.match(page, /Excluir agendamento/);
  assert.match(app, /#deleteInstallationScheduleBtn[\s\S]*?deleteInstallationSchedule/);
  assert.match(styles, /\.installation-schedule-delete-btn/);
});

test("excluir agendamento limpa datas e observações e persiste a alteração no escopo de projetos", () => {
  const handler = app.match(/async function deleteInstallationSchedule\(\) \{[\s\S]*?\n\}/)?.[0] || "";
  assert.match(handler, /installation\.scheduledDate = ""/);
  assert.match(handler, /installation\.scheduledDates = \[\]/);
  assert.match(handler, /installation\.scheduleObservations = ""/);
  assert.match(handler, /persistAndConfirm\(\["projetos"\]\)/);
  assert.match(handler, /state\.installations/);
  assert.doesNotMatch(handler, /state\.installations = state\.installations\.filter/);
});

test("salvar sem datas no serviço encaminha para a exclusão confirmada", () => {
  const handler = app.match(/async function saveInstallationSchedule\(event\) \{[\s\S]*?\n\}/)?.[0] || "";
  assert.match(handler, /if \(!scheduledDates\.length\)[\s\S]*?await deleteInstallationSchedule\(\)/);
});


test("exclusão remove o registro da agenda, mantém o serviço e atualiza o projeto sem agendamento", async () => {
  const handler = app.match(/async function deleteInstallationSchedule\(\) \{[\s\S]*?\n\}/)?.[0] || "";
  const installation = {
    id: "service-1", projectId: "project-1", customerId: "customer-1",
    status: "programada", scheduledDate: "2026-12-01", scheduledDates: ["2026-12-01"],
    scheduleObservations: "Levar escada", scheduleCertainty: "incerta"
  };
  const project = { id: "project-1", status: "instalacao_agendada" };
  const state = { installations: [installation], projects: [project] };
  const fields = {
    "#installationScheduleTargetId": { value: "service-1" },
    "#installationScheduleTargetKind": { value: "service" }
  };
  const context = {
    state,
    document: { querySelector: (selector) => fields[selector] || null },
    window: { confirm: () => true },
    normalizeState: (value) => value,
    cloneStateValue: (value) => JSON.parse(JSON.stringify(value)),
    normalizeInstallationStatus: (value) => value || "sem_programacao",
    installationScheduleProjectTitle: () => "Obra teste",
    formatDate: (value) => value,
    renderAll: () => {},
    persistAndConfirm: async (scopes) => { assert.equal(Array.from(scopes).join(","), "projetos"); },
    renderInstallationScheduler: () => {},
    toast: () => {},
    console
  };
  const deleteSchedule = vm.runInNewContext(`(${handler})`, context);
  await deleteSchedule();
  assert.equal(state.installations.length, 1);
  assert.equal(installation.scheduledDate, "");
  assert.equal(installation.scheduledDates.length, 0);
  assert.equal(installation.scheduleObservations, "");
  assert.equal(installation.status, "sem_programacao");
  assert.equal(project.status, "liberado_instalacao");
});
