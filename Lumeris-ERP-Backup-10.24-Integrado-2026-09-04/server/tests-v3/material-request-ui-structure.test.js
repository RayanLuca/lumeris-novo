const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "../..");

test("painel de solicitações do estoque não fica aninhado dentro do painel de compras", () => {
  const source = fs.readFileSync(path.join(ROOT, "src/pages/Estoque.jsx"), "utf8");
  const comprasStart = source.indexOf('data-stock-panel={"compras"}');
  const solicitacoesStart = source.indexOf('data-stock-panel={"solicitacoes"}');
  assert.ok(comprasStart >= 0, "painel de compras não encontrado");
  assert.ok(solicitacoesStart > comprasStart, "painel de solicitações não encontrado após compras");
  const comprasClose = source.indexOf('</div>', source.indexOf('</section>', comprasStart));
  assert.ok(comprasClose > comprasStart && comprasClose < solicitacoesStart, "painel de compras precisa ser fechado antes das solicitações");
});

test("estoque e projetos possuem materialRequests no escopo de sincronização", () => {
  const source = fs.readFileSync(path.join(ROOT, "server/core/state-store.js"), "utf8");
  assert.match(source, /estoque:\s*\[[^\]]*materialRequests/);
  assert.match(source, /projetos:\s*\[[^\]]*materialRequests/);
});
