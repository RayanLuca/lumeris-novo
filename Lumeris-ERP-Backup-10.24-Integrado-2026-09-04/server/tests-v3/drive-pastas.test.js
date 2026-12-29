"use strict";
// Pastas do Drive por cliente/projeto (29/12/2026, pedido do Rayan):
// L#### - Nome > LE/LMN/LSS ... > 01..06, idempotente, sem nome só o ID e
// depois ganha nome na mesma pasta, falha do Drive não trava o fluxo.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const dp = require("../v2/api/drive-pastas");

// Gateway simulado com a mesma semântica do AppsScript_Code.gs:
// casa cliente pelo ID guardado ou prefixo L#### e renomeia a mesma pasta;
// arquivo com a mesma chave devolve o existente; mesmo nome com conteúdo
// novo versiona sem apagar a anterior.
function gatewaySimulado() {
  const clientes = new Map(); // codigo -> {id,nome,projetos:Map}
  const arquivos = []; // {subpasta,nome,chave,projeto}
  let seq = 0;
  const id = (p) => `${p}${++seq}`;
  function arvore(body) {
    let c = clientes.get(body.clienteCodigo);
    if (!c) {
      c = { id: id("cli"), nome: "", projetos: new Map() };
      clientes.set(body.clienteCodigo, c);
    }
    c.nome = dp.nomePastaCliente(body.clienteCodigo, body.clienteNome);
    const chaveProj = body.projetoCodigo || body.projetoTipo;
    let p = c.projetos.get(chaveProj);
    if (!p) {
      p = { id: id("proj"), nome: "", subs: {} };
      c.projetos.set(chaveProj, p);
      for (const sub of body.subpastas) p.subs[sub] = { folderId: id("sub"), folderUrl: "https://drive/sub" };
    }
    p.nome = dp.nomePastaProjeto(body.projetoCodigo, body.projetoTipo);
    return { c, p };
  }
  return {
    clientes, arquivos,
    async post(action, body) {
      if (action === "drive.ensureTree") {
        const { c, p } = arvore(body);
        return { ok: true, clienteFolderId: c.id, clienteFolderUrl: "https://drive/" + c.id,
          clienteFolderName: c.nome, projetoFolderId: p.id, projetoFolderUrl: "https://drive/" + p.id,
          projetoFolderName: p.nome, subpastas: p.subs };
      }
      if (action === "drive.uploadProjectFile") {
        const { c, p } = arvore(body);
        const existente = arquivos.find((a) => a.chave === body.chaveIdempotencia && a.projeto === p.id);
        if (existente) return { ok: true, jaExistia: true, fileId: existente.id, fileUrl: "https://drive/f",
          fileName: existente.nome, clienteFolderId: c.id, clienteFolderUrl: "https://drive/" + c.id,
          projetoFolderId: p.id, projetoFolderUrl: "https://drive/" + p.id, subpasta: body.subpasta };
        let nome = body.fileName;
        const ponto = nome.lastIndexOf(".");
        const base = ponto > 0 ? nome.slice(0, ponto) : nome;
        const ext = ponto > 0 ? nome.slice(ponto) : "";
        for (let v = 2; arquivos.some((a) => a.nome === nome && a.subpasta === body.subpasta && a.projeto === p.id); v++)
          nome = `${base} (${v})${ext}`;
        const arq = { id: id("arq"), nome, chave: body.chaveIdempotencia, subpasta: body.subpasta, projeto: p.id };
        arquivos.push(arq);
        return { ok: true, jaExistia: false, fileId: arq.id, fileUrl: "https://drive/f", fileName: nome,
          clienteFolderId: c.id, clienteFolderUrl: "https://drive/" + c.id,
          projetoFolderId: p.id, projetoFolderUrl: "https://drive/" + p.id, subpasta: body.subpasta };
      }
      throw new Error("unsupported_action");
    },
  };
}

const ctxLE = (nome) => ({
  cliente: { id: 9, codigo: "L1094", nome },
  projeto: { codigo: "LE 1429-12-26", tipo: "LE" },
});

test("nomes padronizados e subpastas", () => {
  assert.equal(dp.nomePastaCliente("L1094", "Maria Silva"), "L1094 - Maria Silva");
  assert.equal(dp.nomePastaCliente("L1094", ""), "L1094");
  assert.equal(dp.nomePastaProjeto("LE 1429-12-26", "LE"), "LE 1429-12-26 - Instalação");
  assert.equal(dp.nomePastaProjeto("LMN 0379-12-26", "LMN"), "LMN 0379-12-26 - Manutenção");
  assert.equal(dp.nomePastaProjeto("LSS 078-12-26", "LSS"), "LSS 078-12-26 - Seguro");
  assert.deepEqual(dp.SUBPASTAS, ["01- Proposta", "02- Contrato", "03- Documentação",
    "04- Fotos e vídeos", "05- Entrega técnica", "06- Notas e outros"]);
  assert.equal(dp.subpastaPorArquivo("image/jpeg", "foto.jpg"), "04- Fotos e vídeos");
  assert.equal(dp.subpastaPorArquivo("video/mp4", "video.mp4"), "04- Fotos e vídeos");
  assert.equal(dp.subpastaPorArquivo("application/pdf", "conta.pdf"), "03- Documentação");
});

test("criar proposta cria a árvore; sem nome só ID e depois ganha nome sem duplicar", async () => {
  const gw = gatewaySimulado();
  const r1 = await dp.garantirArvore(ctxLE(""), gw);
  assert.equal(r1.clientePastaNome, "L1094");
  assert.equal(r1.projetoPastaNome, "LE 1429-12-26 - Instalação");
  assert.equal(Object.keys(r1.subpastas).length, 6);
  const r2 = await dp.garantirArvore(ctxLE("Maria Silva"), gw);
  assert.equal(r2.clientePastaNome, "L1094 - Maria Silva");
  assert.equal(r2.clientePastaId, r1.clientePastaId, "mesma pasta, só renomeada");
  assert.equal(gw.clientes.size, 1);
});

test("segundo projeto no mesmo cliente reutiliza a pasta do cliente", async () => {
  const gw = gatewaySimulado();
  const le = await dp.garantirArvore(ctxLE("Maria Silva"), gw);
  const lmn = await dp.garantirArvore({
    cliente: { id: 9, codigo: "L1094", nome: "Maria Silva" },
    projeto: { codigo: "LMN 0379-12-26", tipo: "LMN" },
  }, gw);
  assert.equal(lmn.clientePastaId, le.clientePastaId);
  assert.notEqual(lmn.projetoPastaId, le.projetoPastaId);
  assert.equal(gw.clientes.get("L1094").projetos.size, 2);
});

test("arquivos nas subpastas certas e idempotência com versão", async () => {
  const gw = gatewaySimulado();
  const pdf = { nome: "Proposta LE 1429-12-26.pdf", buffer: Buffer.from("pdf-v1"), subpasta: dp.SUB.proposta };
  const a1 = await dp.enviarArquivo(ctxLE("Maria"), pdf, gw);
  assert.equal(a1.subpasta, "01- Proposta");
  const a2 = await dp.enviarArquivo(ctxLE("Maria"), pdf, gw);
  assert.equal(a2.jaExistia, true, "mesmo conteúdo não duplica");
  assert.equal(gw.arquivos.length, 1);
  const a3 = await dp.enviarArquivo(ctxLE("Maria"),
    { ...pdf, buffer: Buffer.from("pdf-v2") }, gw);
  assert.equal(a3.arquivoNome, "Proposta LE 1429-12-26 (2).pdf", "regerada versiona sem apagar a anterior");
  const foto = await dp.enviarArquivo(ctxLE("Maria"),
    { nome: "telhado.jpg", mimeType: "image/jpeg", buffer: Buffer.from("jpg") }, gw);
  assert.equal(foto.subpasta, "04- Fotos e vídeos");
  const doc = await dp.enviarArquivo(ctxLE("Maria"),
    { nome: "conta-de-luz.pdf", mimeType: "application/pdf", buffer: Buffer.from("conta") }, gw);
  assert.equal(doc.subpasta, "03- Documentação");
});

test("falha do Drive não trava e sem configuração explica o que falta", async () => {
  const antes = { ...process.env };
  process.env.APPS_SCRIPT_URL = "https://script.example/exec";
  process.env.APPS_SCRIPT_SHARED_SECRET = "segredo-de-teste";
  try {
    const r = await dp.tentar(async () => { throw new Error("apps_script_http_500"); });
    assert.equal(r.ok, false);
    assert.match(r.aviso, /Google Drive/);
    delete process.env.APPS_SCRIPT_URL;
    const sem = await dp.tentar(async () => ({ ok: true }));
    assert.equal(sem.ok, false);
    assert.equal(sem.configurado, false);
    assert.match(sem.aviso, /APPS_SCRIPT_URL/);
  } finally {
    process.env = antes;
  }
});

test("cliente sem ID L### é recusado com explicação", async () => {
  const gw = gatewaySimulado();
  await assert.rejects(
    () => dp.garantirArvore({ cliente: { nome: "Sem ID" }, projeto: { codigo: "LE 1", tipo: "LE" } }, gw),
    /sem ID L###/);
});

test("Apps Script entregue tem as ações novas e a migração 018 existe", () => {
  const gs = fs.readFileSync(path.join(__dirname, "..", "..", "AppsScript_Code.gs"), "utf8");
  assert.match(gs, /drive\.ensureTree/);
  assert.match(gs, /drive\.uploadProjectFile/);
  assert.match(gs, /06- Sistema ERP/);
  assert.ok(!/APPS_SCRIPT_SHARED_SECRET\s*=/.test(gs.replace(/LUMERIS_API_SHARED_SECRET/g, "")),
    "nenhum segredo no Apps Script");
  const mig = fs.readFileSync(path.join(__dirname, "..", "v2", "migrations", "018_drive_pastas.sql"), "utf8");
  assert.match(mig, /fiscal_tomadores ADD COLUMN IF NOT EXISTS drive_pasta_id/);
  assert.match(mig, /crm_oportunidades ADD COLUMN IF NOT EXISTS drive_pasta_url/);
});

test("upload do PDF tenta de novo em falha rápida e não duplica (29/12/2026)", async () => {
  const gw = gatewaySimulado();
  let chamadas = 0;
  const instavel = { post: async (action, body, timeout) => {
    if (action === "drive.uploadProjectFile") {
      chamadas++;
      assert.ok(timeout <= 45000, "timeout cabe no limite de 60 s da Vercel");
      if (chamadas === 1) { const e = new Error("apps_script_http_502"); e.code = "apps_script_http_502"; throw e; }
    }
    return gw.post(action, body);
  } };
  const r = await dp.enviarArquivo(ctxLE("Maria"),
    { nome: "Proposta LE 1429-12-26.pdf", buffer: Buffer.from("pdf"), subpasta: dp.SUB.proposta }, instavel);
  assert.equal(r.ok, true);
  assert.equal(r.subpasta, "01- Proposta");
  assert.equal(chamadas, 2);
  assert.equal(gw.arquivos.length, 1);
});

test("resposta do download expõe o resultado do Drive e a tela mostra (29/12/2026)", () => {
  const idx = fs.readFileSync(path.join(__dirname, "..", "v2", "index.js"), "utf8");
  assert.match(idx, /X-Lumeris-Drive-Mensagem/);
  const lib = fs.readFileSync(path.join(__dirname, "..", "..", "src", "v2", "lib.js"), "utf8");
  assert.match(lib, /driveDoDownload/);
  assert.match(lib, /mensagemDrive/);
  for (const tela of ["Precificacao.jsx", "PropostaModelo.jsx", "Crm.jsx"]) {
    const t = fs.readFileSync(path.join(__dirname, "..", "..", "src", "v2", "pages", tela), "utf8");
    assert.match(t, /mensagemDrive/, tela);
  }
  const gs = fs.readFileSync(path.join(__dirname, "..", "..", "AppsScript_Code.gs"), "utf8");
  assert.match(gs, /var nomes = DRIVE_SUBPASTAS_PADRAO;/, "subpastas novas sempre no padrão aprovado");
});

test("anexos CRM/entrega/nota nas subpastas certas (29/12/2026)", async () => {
  // categorias das telas vencem o mime: documento em imagem -> 03, nao 04
  assert.equal(dp.subpastaPorArquivo("image/png", "doc.png", "documento"), "03- Documentação");
  assert.equal(dp.subpastaPorArquivo("image/png", "foto.png", "foto"), "04- Fotos e vídeos");
  assert.equal(dp.subpastaPorArquivo("application/pdf", "conta.pdf", "conta_energia"), "03- Documentação");
  assert.equal(dp.subpastaPorArquivo("application/pdf", "nota.pdf", "nota"), "06- Notas e outros");
  assert.equal(dp.subpastaPorArquivo("image/jpeg", "entrega.jpg", "entrega"), "05- Entrega técnica");
  const gw = gatewaySimulado();
  const casos = [
    [{ nome: "foto-local.png", mimeType: "image/png", categoria: "foto", buffer: Buffer.from("f") }, "04- Fotos e vídeos"],
    [{ nome: "documento.png", mimeType: "image/png", categoria: "documento", buffer: Buffer.from("d") }, "03- Documentação"],
    [{ nome: "foto-entrega.jpg", mimeType: "image/jpeg", subpasta: dp.SUB.entrega, buffer: Buffer.from("e") }, "05- Entrega técnica"],
    [{ nome: "Nota fiscal.pdf", mimeType: "application/pdf", subpasta: dp.SUB.notas, buffer: Buffer.from("%PDF-n") }, "06- Notas e outros"],
  ];
  for (const [arq, sub] of casos) {
    const r = await dp.enviarArquivo(ctxLE("TESTE DRIVE - apagar"), arq, gw);
    assert.equal(r.subpasta, sub, arq.nome);
  }
  // caminhos ligados nas telas/servidor, com aviso visivel e sem travar anexo
  const crm = fs.readFileSync(path.join(__dirname, "..", "v2", "api", "crm.js"), "utf8");
  assert.match(crm, /sincronizarAnexoOportunidade/);
  const entrega = fs.readFileSync(path.join(__dirname, "..", "v2", "api", "entrega.js"), "utf8");
  assert.match(entrega, /SUB\.entrega/);
  assert.match(entrega, /guardarNotaPdf/);
  assert.match(entrega, /SUB\.notas/);
  assert.ok(!/Pasta de projetos do Drive não configurada/.test(
    fs.readFileSync(path.join(__dirname, "..", "..", "src", "v2", "components", "EntregaTecnica.jsx"), "utf8")));
});
