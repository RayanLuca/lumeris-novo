const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

test("campo Código Lumeris fica somente leitura e desabilitado na tela de clientes", () => {
  const page = fs.readFileSync(path.join(root, "src/pages/Clientes.jsx"), "utf8");
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  assert.match(page, /id="clientCode"[^>]*readOnly[^>]*disabled/);
  assert.match(app, /clientCodeField\.readOnly = true/);
  assert.match(app, /clientCodeField\.disabled = true/);
});

test("edição preserva o código original do cliente no formulário", () => {
  const app = fs.readFileSync(path.join(root, "public/legacy/app.js"), "utf8");
  assert.match(app, /document\.querySelector\("#clientCode"\)\.value = person\.clientCode \|\| ""/);
  assert.match(app, /const code = existing\?\.clientCode \|\| generateClientCode\(id\)/);
});

test("backend mantém o código Lumeris já gravado em vez de aceitar código enviado na edição", () => {
  const store = fs.readFileSync(path.join(root, "server/core/state-store.js"), "utf8");
  assert.match(store, /let code=String\(previousPerson\?\.clientCode\|\|incoming\.clientCode\|\|""\)/);
});
