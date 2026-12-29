"use strict";
// Login vencido no meio do trabalho: pede a senha e continua, sem "Erro 401" e sem gravar em dobro.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const fonte = fs.readFileSync(path.join(__dirname, "../../src/v2/lib.js"), "utf8");

function carregar(respostas) {
  const janela = new EventTarget();
  const pedidos = [];
  const buscar = async (url, o) => {
    pedidos.push([o.method || "GET", url]);
    const st = respostas.shift();
    return new Response(JSON.stringify(st === 200 ? { ok: 1 } : { error: "authentication_required" }), { status: st });
  };
  const corpo = fonte.replace(/^import .*$/gm, "").replace(/^export /gm, "") + "\nreturn { api };";
  const { api } = new Function("window", "fetch", "createContext", "useContext", corpo)(janela, buscar, () => null, () => null);
  return { api, janela, pedidos };
}
const evento = (nome, detail) => Object.assign(new Event(nome), { detail });
const folga = () => new Promise((r) => setTimeout(r, 5));

test("a mesma pessoa entra de novo e o pedido sai uma vez só", async () => {
  const { api, janela, pedidos } = carregar([200, 401, 200]);
  let avisos = 0;
  janela.addEventListener("lumeris:sessao-vencida", () => { avisos++; });
  await api("sessao");
  const p = api("pessoas/folha/gerar", { method: "POST", body: { ano: 2026, mes: 12 } });
  await folga();
  assert.equal(avisos, 1);
  assert.equal(pedidos.length, 2);
  janela.dispatchEvent(evento("lumeris:authenticated", { mesmaPessoa: true }));
  assert.deepEqual(await p, { ok: 1 });
  assert.equal(pedidos.length, 3);
});

test("outra pessoa entra: o pedido antigo não é refeito", async () => {
  const { api, janela, pedidos } = carregar([200, 401]);
  await api("sessao");
  const p = api("pessoas/folha/gerar", { method: "POST", body: {} });
  const recusa = assert.rejects(p, /não foi gravado/);
  await folga();
  janela.dispatchEvent(evento("lumeris:logged-out"));
  janela.dispatchEvent(evento("lumeris:authenticated", { mesmaPessoa: false }));
  await recusa;
  assert.equal(pedidos.length, 2);
});

test("ao abrir a página sem login não fica esperando", async () => {
  const { api } = carregar([401]);
  await assert.rejects(api("sessao"), /401/);
});
