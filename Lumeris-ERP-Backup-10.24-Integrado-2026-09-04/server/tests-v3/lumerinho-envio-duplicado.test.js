"use strict";
/* Erro de envio duplicado no guiado do Lumerinho (28/12/2026, Rayan):
 * gerar proposta de manutenção respondendo "não" (mais serviço / mais
 * material) e "pula" (obs / validade) em poucos segundos caía na trava
 * genérica de POST repetido — o corpo é só {texto}, então respostas
 * iguais em perguntas diferentes têm a mesma chave. A conversa do
 * Lumerinho fica isenta; quem barra gravar em dobro é o token de uso
 * único reivindicado atomicamente no confirmar. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const indice = fs.readFileSync(
  path.join(__dirname, "..", "v2", "index.js"), "utf8");
const lumerinho = fs.readFileSync(
  path.join(__dirname, "..", "v2", "api", "lumerinho.js"), "utf8");

test("trava de envio repetido isenta a conversa do Lumerinho", () => {
  const isentos = indice.match(/const ENVIO_ISENTOS = \[([\s\S]*?)\];/);
  assert.ok(isentos, "ENVIO_ISENTOS existe");
  assert.match(isentos[1], /"lumerinho"/);
  // a trava continua valendo para as demais rotas de escrita
  assert.match(indice, /registrarEnvio\(chaveEnvio, sub\)/);
  assert.match(indice, /ignorado para não gravar em dobro/);
});

test("confirmar reivindica o token atomicamente antes de executar", () => {
  assert.match(lumerinho,
    /SET status='confirmando'[\s\S]{0,120}status='aguardando_confirmacao'/);
  assert.match(lumerinho, /reivindicada\.rowCount !== 1/);
  // falha na execução devolve o token para poder tentar de novo
  assert.match(lumerinho,
    /SET status='aguardando_confirmacao'[\s\S]{0,120}status='confirmando'/);
  // cancelar também só vale sobre ação ainda aguardando
  assert.match(lumerinho,
    /SET status='cancelada'[\s\S]{0,160}status='aguardando_confirmacao'/);
});
