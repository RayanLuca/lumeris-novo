"use strict";
/* Calibração da leitura de kits com PDF real de cotação (28/12/2026): a cotação
 * BelEnergy é PDF só-imagem, então a leitura cai para OCR empacotado no build
 * (antes apontava para web/ocr/, pasta inexistente) e o parser entende o formato:
 * quantidade na linha seguinte ("4 PC"), cabo "4MM" colado, marcas Ronma/AresWatt,
 * custo pelo "Total de Produtos" e nome montado da composição. Valores fictícios. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const raiz = path.join(__dirname, "..", "..");
const ler = (p) => fs.readFileSync(path.join(raiz, p), "utf8");

async function parser() {
  const src = ler("src/v2/lib/kitPdf.js");
  return import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
}

test("cotação imagem via OCR (layout BelEnergy): extrai composição, produtos, frete e seguro", async () => {
  const { kitDoTexto } = await parser();
  const { kit, faltando } = kitDoTexto([
    "Cotação WEB-000000000",
    "Potência do sistema: 3,72 kWp",
    "Colonial 6 Retrato",
    "Produto Quantidade",
    "MODULO BIFACIAL 132 CEL N TYPE 620W BLACK FRAME CABO 0.3M RONMA SOLAR",
    "Cód: XXXX-620W",
    "6 PC",
    "MICROINVERSOR DE CORRENTE MONOFASICO 4MPPT 220V 2.5KW ARESWATT",
    "Cód: YYYY-2.5KW",
    "2PC",
    "GARRA ATERRAMENTO 2 PECAS ALUMINIO BELENERGY",
    "Cód: ATERRA2A",
    "1JG",
    "CABO SOLAR 4MM 0.6/1KV AC 1.8KV DC PRETO",
    "Cód: CBSOL-4MM",
    "12M",
    "+ Total de Produtos: R$ 5.999;90",
    "+ Valor do Frete: R$ 400,00",
    "+ Valor do Seguro: R$ 60,00 Valor total:",
    "R$ 6.459,90",
    "Observações:",
    "3. É de responsabilidade do integrador a revisão dos itens presentes nesse orçamento a fim de garantir que atendam sua necessidade.",
  ]);
  assert.equal(kit.nome, "Kit 3,72 kWp · 6 módulos colonial");
  assert.equal(kit.modulo_marca, "Ronma Solar");
  assert.equal(kit.modulo_wp, 620);
  assert.equal(kit.modulo_qtd, 6);
  assert.deepEqual(kit.inversores, [{ marca: "AresWatt", modelo: "", tipo: "micro", kw: 2.5, qtd: 2 }]);
  assert.equal(kit.estrutura, "Colonial");
  assert.equal(kit.cabos, "4mm² - kit");
  assert.equal(kit.custo, 5999.9); // Total de Produtos; OCR leu ";" no lugar da vírgula
  assert.equal(kit.frete, 400);
  assert.equal(kit.seguro, 60);
  assert.equal(kit.custo_final, 6459.9); // produtos + frete + seguro = valor total da cotação
  assert.deepEqual(faltando, []);
});

test("OCR empacotado no build, sob demanda, e CSP permite o WASM", () => {
  const lerNota = ler("src/v2/lib/lerNota.js");
  assert.doesNotMatch(lerNota, /new URL\('ocr\/'/);
  assert.match(lerNota, /tesseract\.js\/dist\/worker\.min\.js\?url/);
  assert.match(lerNota, /tesseract-core-simd-lstm\.wasm\.js\?url/);
  assert.match(lerNota, /assets\/ocr/);
  assert.match(lerNota, /comOcr/);
  // idioma com nome fixo emitido pelo Vite; dependências declaradas
  assert.match(ler("vite.config.js"), /assets\/ocr\/por\.traineddata\.gz/);
  const pkg = JSON.parse(ler("package.json"));
  assert.ok(pkg.devDependencies["@tesseract.js-data/por"]);
  assert.ok(pkg.devDependencies["tesseract.js-core"]);
  // CSP: WASM do OCR compila e o worker é do próprio site
  assert.match(ler("server/index.js"), /'wasm-unsafe-eval'/);
  assert.match(ler("server/index.js"), /worker-src 'self'/);
  // tela de kits pede OCR e avisa que a leitura foi por OCR
  const tela = ler("src/v2/pages/KitsProposta.jsx");
  assert.match(tela, /extrairTextoPdf\(file, setLendo, \{ comOcr: true \}\)/);
  assert.match(tela, /Lido \$\{ocr \? 'por OCR ' : ''\}/);
});
