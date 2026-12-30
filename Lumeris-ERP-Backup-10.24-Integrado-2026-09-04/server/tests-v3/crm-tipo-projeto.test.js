"use strict";
/* Tipo do projeto no CRM (29/12/2026, pedido do Rayan): card e lista mostram
 * a sigla LE/LMN/LSS junto ao nome do cliente, como na aplicação antiga;
 * preventiva é LMN; monitoramento/material mostram o nome, sem sigla
 * inventada; sem tipo, "Sem tipo". Busca aceita sigla antiga e nova.
 * Cartões de Nova oportunidade sem IE/MN/ISS antigos. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const raiz = path.join(__dirname, "..", "..");
const crm = fs.readFileSync(path.join(raiz, "src/v2/pages/Crm.jsx"), "utf8");
const overlays = fs.readFileSync(path.join(raiz, "src/components/overlays/LegacyOverlays.jsx"), "utf8");

test("mapeamento tipo -> sigla nova, preventiva LMN, sem sigla inventada", () => {
  assert.match(crm, /instalacao: 'LE', manutencao: 'LMN', preventiva: 'LMN', seguro: 'LSS'/);
  assert.match(crm, /monitoramento: 'Monitoramento', material: 'Material'/);
  assert.match(crm, /Sem tipo/);
});

test("card e lista mostram o tipo junto ao nome do cliente", () => {
  assert.match(crm, /klead.*cliente_nome.*klinha.*codigo_projeto.*TipoProjeto tipo=\{r\.tipo\}/s);
  assert.match(crm, /<b>\{r\.cliente_nome\}<\/b><\/td><td>.*TipoProjeto tipo=\{r\.tipo\}/s);
});

test("busca do CRM aceita sigla nova e antiga", () => {
  assert.match(crm, /SIGLA_TIPO\[r\.tipo\], SIGLA_ANTIGA\[r\.tipo\]/);
  assert.match(crm, /instalacao: 'IE', manutencao: 'MN', preventiva: 'MN', seguro: 'ISS'/);
});

test("Nova oportunidade sem rótulos IE/MN/ISS antigos", () => {
  assert.doesNotMatch(overlays, />MN<\/span>/);
  assert.doesNotMatch(overlays, /LMN \/ MN/);
  assert.doesNotMatch(overlays, />IE<\/option>/);
  assert.match(overlays, /opportunity-type-icon"\}>LMN<\/span>/);
  assert.match(overlays, /opportunity-wizard-type-icon"\}>LMN<\/span>/);
});
