"use strict";
/* Ligar cliente ao projeto sem cliente (28/12/2026, pedido do Rayan):
 * pesquisar por nome/ID L001 na própria tela, confirmar projeto ↔ cliente
 * e gravar sem sair da tela. Backend só liga quem está sem cliente válido,
 * nunca rouba vínculo existente. Estrutura + permissão, sem banco real. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");
const { rotaLiberada } = require("../v2/acessos-rotas");
const { usuarioPode } = require("../v2/core/auth-util");

test("tela: botão Ligar cliente abre pesquisa, não select com todos", () => {
  const tela = ler("src/v2/pages/Clientes.jsx");
  assert.match(tela, /Ligar cliente/);
  assert.match(tela, /function LigarClienteModal/);
  assert.match(tela, /Pesquisar cliente por nome, ID L001 ou CPF\/CNPJ/);
  assert.match(tela, /fiscal\/tomadores\?q=/);
  assert.doesNotMatch(tela, /Escolher cliente…/);
  assert.doesNotMatch(tela, /tomadores\?todos=1/);
});

test("tela: selecionar mostra confirmação projeto ↔ cliente antes de gravar", () => {
  const tela = ler("src/v2/pages/Clientes.jsx");
  assert.match(tela, /Confirmar o vínculo\?/);
  assert.match(tela, /Confirmar vínculo/);
  assert.match(tela, /cli-ligar-par/);
  assert.match(tela, /Pesquisar outro/);
  // erro fica na janelinha, sem perder a tela
  assert.match(tela, /catch \(e\) \{ setErro\(e\.message\); setGravando\(false\) \}/);
  // depois de ligar: recarrega pendentes e a grade (contador/card), busca guardada intacta
  assert.match(tela, /onLigado=\{\(m\) => \{ setLigando\(null\); load\(\); mudou\(m\) \}\}/);
  assert.match(tela, /buscaGuardada/);
});

test("backend: só liga sem cliente válido, atômico, com trilha", () => {
  const fiscal = ler("server/v2/api/fiscal.js");
  assert.match(fiscal, /async function vincularProjeto/);
  assert.match(fiscal, /Escolha um cliente do cadastro/);
  assert.match(fiscal, /Cliente não encontrado\. Pesquise de novo/);
  assert.match(fiscal, /já está ligado a/);
  assert.match(fiscal, /UPDATE \$\{tab\} SET cliente_id=\$1 WHERE id=\$2 AND \(cliente_id IS NULL OR cliente_id NOT IN \(SELECT id FROM fiscal_tomadores\)\)/);
  assert.match(fiscal, /await transacao\(async \(tx\) => \{[\s\S]*?vincular|transacao\(async \(tx\) =>/);
  assert.match(fiscal, /trilha\(quem, ip, "vincular cliente", tab, rid/);
  // preventiva leva as mensalidades junto, sem roubar as já ligadas
  assert.match(fiscal, /UPDATE continua SET cliente_id=\$1 WHERE contrato_id=\$2 AND \(cliente_id IS NULL/);
  // seção inclui cliente_id órfão como sem cliente
  assert.match(fiscal, /cliente_id NOT IN \(SELECT id FROM fiscal_tomadores\)/);
});

test("permissão: quem edita clientes liga; sem acesso à tela, não", async () => {
  // acesso por funcionalidade: a tela de clientes cobre a rota de vínculo
  assert.equal(rotaLiberada(["v2-clientes-fiscais"], "POST", "fiscal/tomadores/vincular"), true);
  assert.equal(rotaLiberada(["v2-clientes-fiscais"], "GET", "fiscal/tomadores"), true);
  assert.equal(rotaLiberada(["v2-estoque"], "POST", "fiscal/tomadores/vincular"), false);
  assert.equal(rotaLiberada([], "POST", "fiscal/tomadores/vincular"), false);
  // acesso por setor/aba: aba clientes escreve; sem aba, não
  const comClientes = { tipo: "operacional", abas: ["clientes"] };
  const semAba = { tipo: "operacional", abas: ["estoque"] };
  assert.equal(await usuarioPode(comClientes, "POST", "fiscal/tomadores/vincular", {}, {}), true);
  assert.equal(await usuarioPode(semAba, "POST", "fiscal/tomadores/vincular", {}, {}), false);
});
