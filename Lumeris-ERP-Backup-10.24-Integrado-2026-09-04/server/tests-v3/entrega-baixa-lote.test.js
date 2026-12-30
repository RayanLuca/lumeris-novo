"use strict";
// Baixa manual em lote da entrega técnica (29/12/2026): entrega já feita sai
// das pendências com data e responsável, sem gerar PDF/PPT; já gerada é
// pulada com motivo; desfazer volta para pendente; quem não faz entrega
// técnica não baixa. Abrir a pendência sem salvar não muda o status.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("abrir a entrega sem salvar não dispara o salva-sozinho", () => {
  const src = fs.readFileSync(path.join(__dirname, "../../src/v2/components/EntregaTecnica.jsx"), "utf8");
  assert.match(src, /recemCarregado/, "primeiro disparo do autosave precisa ser ignorado");
  const tela = fs.readFileSync(path.join(__dirname, "../../src/v2/pages/Entregas.jsx"), "utf8");
  assert.match(tela, /Marcar como já entregue/);
  assert.match(tela, /Já entregues \(baixa manual\)/);
  assert.match(tela, /entrega\/baixa-lote/);
});

const semBanco = process.env.LUMERIS_TESTE_PG ? false : "sem LUMERIS_TESTE_PG";
if (process.env.LUMERIS_TESTE_PG) process.env.DATABASE_URL = process.env.LUMERIS_TESTE_PG;

test("baixa em lote, pulados, desfazer e permissão", { skip: semBanco }, async (t) => {
  const v2 = require("../v2/core/database");
  const { rotaEntrega } = require("../v2/api/entrega");
  t.after(() => v2.db().end());
  await v2.migrate();
  const admin = { tipo: "admin" };
  const semAcesso = { tipo: "operacional", abas: ["crm"] };
  const ids = [];
  for (let i = 1; i <= 3; i++) {
    const r = await v2.one(
      "INSERT INTO instalacao (id_projeto, cliente, empresa, status_projeto, data_conclusao) VALUES ($1,$2,'LUMERIS','FINALIZADO','2026-09-04') RETURNING id",
      [`LE 900${i}-09-26`, `CLIENTE BAIXA ${i}`]);
    ids.push(Number(r.id));
  }
  // o terceiro já tem entrega gerada: tem de ser pulado, nunca baixado
  await v2.query("INSERT INTO entregas_tecnicas (vinc_tab, vinc_ref, dados, gerado_em) VALUES ('instalacao',$1,'{}','2026-09-10T10:00:00')", [ids[2]]);

  await assert.rejects(
    () => rotaEntrega("POST", "entrega/baixa-lote",
      { data: "2026-09-05", responsavel: "Equipe", itens: [{ tab: "instalacao", id: ids[0] }] },
      {}, "teste", null, semAcesso),
    /só para quem faz entrega técnica/);

  const r = (await rotaEntrega("POST", "entrega/baixa-lote",
    { data: "2026-09-05", responsavel: "Equipe Lumeris",
      itens: ids.map((id) => ({ tab: "instalacao", id })) },
    {}, "rayan", null, admin)).valor;
  assert.equal(r.total_baixados, 2);
  assert.equal(r.total_pulados, 1);
  assert.match(r.pulados[0].motivo, /já gerada/);

  const lista = (await rotaEntrega("GET", "entrega/projetos", null, {}, "rayan", null, admin)).valor;
  const por = new Map(lista.map((p) => [p.id, p]));
  assert.equal(por.get(ids[0]).entrega, "baixa");
  assert.equal(por.get(ids[0]).baixa_data, "2026-09-05");
  assert.equal(por.get(ids[0]).baixa_responsavel, "Equipe Lumeris");
  assert.equal(por.get(ids[0]).baixa_por, "rayan");
  assert.equal(por.get(ids[0]).gerado_em, null, "baixa não gera documento");
  assert.equal(por.get(ids[2]).entrega, "gerada");

  // baixar de novo: pulado com motivo, sem duplicar
  const r2 = (await rotaEntrega("POST", "entrega/baixa-lote",
    { data: "2026-09-06", responsavel: "Equipe", itens: [{ tab: "instalacao", id: ids[0] }] },
    {}, "rayan", null, admin)).valor;
  assert.equal(r2.total_baixados, 0);
  assert.match(r2.pulados[0].motivo, /já baixada/);

  // desfazer: volta para pendente limpo (sem linha residual)
  await rotaEntrega("POST", `entrega/instalacao/${ids[0]}/desfazer-baixa`, {}, {}, "rayan", null, admin);
  const lista2 = (await rotaEntrega("GET", "entrega/projetos", null, {}, "rayan", null, admin)).valor;
  assert.equal(lista2.find((p) => p.id === ids[0]).entrega, "");
  assert.equal(lista2.find((p) => p.id === ids[1]).entrega, "baixa");
});

test("aceite assinado na tela do app entra no registro, arquivo inválido não", (t) => {
  let limpar;
  try { limpar = require("../v2/api/entrega")._internos.limpar; }
  catch (e) { if (e.code === "MODULE_NOT_FOUND") return t.skip("sem node_modules nesta cópia"); throw e; }
  const d = limpar({ aceite: { assinatura_cliente: "0123456789ab.jpg", cliente_nome: "Cliente Fictício",
    tecnico_nome: "Equipe", declaracao: "Declaro que recebi.", em: "2027-01-10T10:00:00" } });
  assert.equal(d.aceite.assinatura_cliente, "0123456789ab.jpg");
  assert.equal(d.aceite.cliente_nome, "Cliente Fictício");
  assert.equal(limpar({ aceite: { assinatura_cliente: "../segredo.jpg", cliente_nome: "X" } }).aceite, null);
  assert.equal(limpar({}).aceite, null);
});
