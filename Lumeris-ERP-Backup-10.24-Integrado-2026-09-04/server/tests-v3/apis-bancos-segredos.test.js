"use strict";
// Fase 1 (APIs Inter/Itaú): segredos/certificados cifrados no Postgres.
// Testes unitários isolados: sem banco real, sem rede, sem node_modules
// e só com dados sintéticos gerados aqui. banco-api.js exige pacotes
// externos ao importar (qrcode) e módulos com banco (core/database,
// ./financeiro): eles são substituídos por dublês vazios só na carga;
// o que é testado é a lógica pura exportada em _internos + auth-util
// (que só usa builtins na importação).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const raiz = path.resolve(__dirname, "../..");
const auth = require("../v2/core/auth-util");

const cargaOriginal = Module._load;
Module._load = function (pedido, pai, principal) {
  if (pedido === "qrcode") return { toString: async () => "", toDataURL: async () => "" };
  if (pedido.endsWith("core/database")) {
    return {
      query: async () => ({ rows: [] }), one: async () => null,
      all: async () => [], transacao: async () => { throw new Error("sem banco no teste"); },
      int: (v) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : null),
      num: (v) => (Number.isFinite(Number(v)) ? Number(v) : null),
    };
  }
  if (pedido === "./financeiro" && pai && pai.filename.includes("banco-api")) {
    return {
      titulosConciliados: async () => ({ titulos: [] }), baixarInterno: async () => {},
      round2: (v) => Math.round(v * 100) / 100, brl: (v) => String(v), poolDb: null,
    };
  }
  return cargaOriginal.apply(this, arguments);
};
let banco;
try {
  banco = require("../v2/api/banco-api");
} finally {
  Module._load = cargaOriginal;
}
const internos = banco._internos;

const CHAVES_AMBIENTE = ["VERCEL", "LUMERIS_CHAVE", "LUMERIS_DADOS", "LUMERIS_BANCO_SIMULADO"];
function comAmbiente(vars, fn) {
  const antes = {};
  for (const k of CHAVES_AMBIENTE) antes[k] = process.env[k];
  try {
    for (const k of CHAVES_AMBIENTE) delete process.env[k];
    for (const [k, v] of Object.entries(vars)) {
      if (v !== undefined && v !== null) process.env[k] = String(v);
    }
    return fn();
  } finally {
    for (const k of CHAVES_AMBIENTE) {
      if (antes[k] === undefined) delete process.env[k];
      else process.env[k] = antes[k];
    }
  }
}
const chaveSintetica = () => crypto.randomBytes(32).toString("base64");
const CRT_SINTETICO = "-----BEGIN CERTIFICATE-----\nU0lNVUxBRE8=\n-----END CERTIFICATE-----\n";
const KEY_SINTETICA = "-----BEGIN PRIVATE KEY-----\nU0lNVUxBRE8=\n-----END PRIVATE KEY-----\n";

test("Vercel sem LUMERIS_CHAVE: erro claro e nenhum segredo guardado", () => {
  comAmbiente({ VERCEL: "1" }, () => {
    for (const fn of [
      () => auth.proteger("segredo-sintetico"),
      () => auth.abrirSegredo("v1:c2ludGV0aWNv"),
      () => auth.exigirChaveSegredos(),
    ]) {
      assert.throws(fn, (e) => {
        assert.match(e.message, /LUMERIS_CHAVE/);
        assert.match(e.message, /Production e Preview/);
        assert.match(e.message, /nenhum segredo foi guardado/);
        assert.equal(e.code, "LUMERIS_CHAVE_AUSENTE");
        return true;
      });
    }
    assert.equal(auth.chaveConfigurada(), false);
    assert.equal(auth.naVercel(), true);
    // Vazio continua no-op (campo opcional), sem exigir chave.
    assert.equal(auth.proteger(""), "");
    assert.equal(auth.abrirSegredo(""), "");
  });
  // Nada de chave efêmera em /tmp no código.
  const fonte = fs.readFileSync(path.join(raiz, "server/v2/core/auth-util.js"), "utf8");
  assert.ok(!fonte.includes("/tmp/lumeris-dados"), "auth-util não deve gerar chave em /tmp");
});

test("LUMERIS_CHAVE presente mas inválida: erro claro, sem fallback silencioso", () => {
  const curta = crypto.randomBytes(16).toString("base64"); // 16 bytes, sintética
  comAmbiente({ VERCEL: "1", LUMERIS_CHAVE: curta }, () => {
    assert.throws(() => auth.proteger("x"), (e) => {
      assert.match(e.message, /LUMERIS_CHAVE inválida/);
      assert.match(e.message, /32 bytes em base64/);
      assert.match(e.message, /nenhum segredo foi guardado/);
      assert.ok(!e.message.includes(curta), "erro não pode ecoar o valor da chave");
      return true;
    });
    assert.equal(auth.chaveConfigurada(), false);
  });
  comAmbiente({ VERCEL: "1", LUMERIS_CHAVE: "!!!nao-e-base64!!!" }, () => {
    assert.throws(() => auth.proteger("x"), /LUMERIS_CHAVE inválida/);
  });
  // Fora da Vercel, chave inválida também não cai para o arquivo local.
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-teste-"));
  try {
    comAmbiente({ LUMERIS_CHAVE: curta, LUMERIS_DADOS: pasta }, () => {
      assert.throws(() => auth.proteger("x"), /LUMERIS_CHAVE inválida/);
    });
    assert.ok(!fs.existsSync(path.join(pasta, "chave-segredos.bin")));
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test("proteger/abrirSegredo ida e volta com chave sintética (inclusive na Vercel)", () => {
  comAmbiente({ VERCEL: "1", LUMERIS_CHAVE: chaveSintetica() }, () => {
    assert.equal(auth.chaveConfigurada(), true);
    assert.equal(auth.exigirChaveSegredos(), true);
    const cifrado = auth.proteger("segredo-sintetico-123");
    assert.ok(cifrado.startsWith("v1:"));
    assert.ok(!cifrado.includes("segredo-sintetico"));
    assert.equal(auth.abrirSegredo(cifrado), "segredo-sintetico-123");
    // Outra chave não abre.
    comAmbiente({ VERCEL: "1", LUMERIS_CHAVE: chaveSintetica() }, () => {
      assert.throws(() => auth.abrirSegredo(cifrado), /outra chave/);
    });
  });
});

test("fora da Vercel sem LUMERIS_CHAVE: fallback local 0600 continua", () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-teste-"));
  try {
    comAmbiente({ LUMERIS_DADOS: pasta }, () => {
      assert.equal(auth.naVercel(), false);
      assert.equal(auth.chaveConfigurada(), false); // estrito: só a variável
      const cifrado = auth.proteger("segredo-local-sintetico");
      assert.equal(auth.abrirSegredo(cifrado), "segredo-local-sintetico");
      const arq = path.join(pasta, "chave-segredos.bin");
      assert.ok(fs.existsSync(arq));
      assert.equal(fs.statSync(arq).mode & 0o777, 0o600);
      assert.equal(fs.readFileSync(arq).length, 32);
    });
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test("migração 008: exatamente as 5 colunas aditivas compartilhadas", () => {
  const sql = fs.readFileSync(
    path.join(raiz, "server/v2/migrations/008_segredos_integracoes.sql"), "utf8");
  for (const coluna of [
    "ALTER TABLE banco_api ADD COLUMN IF NOT EXISTS cert_cifrado text;",
    "ALTER TABLE banco_api ADD COLUMN IF NOT EXISTS chave_cifrada text;",
    "ALTER TABLE banco_cred ADD COLUMN IF NOT EXISTS cert_cifrado text;",
    "ALTER TABLE banco_cred ADD COLUMN IF NOT EXISTS chave_cifrada text;",
    "ALTER TABLE fiscal_certificados ADD COLUMN IF NOT EXISTS pfx_cifrado text;",
  ]) {
    assert.ok(sql.includes(coluna), `falta na 008: ${coluna}`);
  }
  assert.equal((sql.match(/ALTER TABLE/g) || []).length, 5);
  assert.ok(!/\bDROP\b|\bDELETE\b|\bTRUNCATE\b/i.test(sql), "008 deve ser só aditiva");
});

test("respostas da API de banco não devolvem segredo/certificado/chave", () => {
  const linha = {
    conta_id: 7, banco: "inter", ambiente: "producao", client_id: "cliente-sintetico",
    segredo_cifrado: "v1:SEGREDO-SINTETICO", cert_cifrado: "v1:CERT-SINTETICO",
    chave_cifrada: "v1:CHAVE-SINTETICA", pfx_path: "/caminho/privado/conta_7.crt",
    pfx_senha_cifrada: "v1:SENHA-PFX-SINTETICA", titular: "Titular Sintético",
    valido_ate: "2027-01-01", conta_corrente: "123", ativo: 1,
  };
  const resumo = internos.resumoIntegracao(linha, "inter", null, true);
  const texto = JSON.stringify(resumo);
  for (const proibido of ["SEGREDO-SINTETICO", "CERT-SINTETICO", "CHAVE-SINTETICA",
    "SENHA-PFX-SINTETICA", "/caminho/privado", "segredo_cifrado", "cert_cifrado",
    "chave_cifrada", "pfx_path", "pfx_senha_cifrada"]) {
    assert.ok(!texto.includes(proibido), `resumo vazou: ${proibido}`);
  }
  assert.equal(resumo.tem_segredo, true);
  assert.equal(resumo.tem_certificado, true);
  assert.equal(resumo.certificado_cifrado, true);
  assert.equal(resumo.titular, "Titular Sintético");
  assert.equal(resumo.valido_ate, "2027-01-01");

  const creds = internos.resumoCredenciaisItau([
    { servico: "extrato", client_id: "itau-sintetico", titular: "Titular Itaú Sintético",
      valido_ate: "2027-06-01", atualizado_em: "2026-12-18T00:00:00",
      segredo_cifrado: "v1:SEGREDO-ITAU", cert_cifrado: "v1:CERT-ITAU",
      chave_cifrada: "v1:CHAVE-ITAU", pfx_path: "postgres-cifrado" },
  ], true);
  const textoCreds = JSON.stringify(creds);
  for (const proibido of ["SEGREDO-ITAU", "CERT-ITAU", "CHAVE-ITAU",
    "segredo_cifrado", "cert_cifrado", "chave_cifrada", "pfx_path"]) {
    assert.ok(!textoCreds.includes(proibido), `credenciais vazaram: ${proibido}`);
  }
  assert.equal(creds.extrato.ativa, true);
  assert.equal(creds.extrato.tem_certificado, true);
  assert.equal(creds.extrato.certificado_cifrado, true);
  assert.equal(creds.extrato.titular, "Titular Itaú Sintético");
  assert.equal(creds.cobranca.ativa, false);
  assert.equal(creds.cobranca.tem_certificado, false);

  // Certificado antigo só em arquivo: utilizável fora da Vercel, não nela.
  const legado = { pfx_path: "/dados/bancos/conta_7.crt" };
  assert.equal(internos.temCertificado(legado, false), true);
  assert.equal(internos.temCertificado(legado, true), false);
  assert.equal(internos.temCertificado({ pfx_path: internos.MARCADOR_CIFRADO }, false), false);
});

test("tlsDaCredencial monta o par cifrado em memória; Vercel sem colunas pede recadastro", () => {
  comAmbiente({ VERCEL: "1", LUMERIS_CHAVE: chaveSintetica() }, () => {
    const cred = {
      cert_cifrado: internos.cifrarPem(CRT_SINTETICO),
      chave_cifrada: internos.cifrarPem(Buffer.from(KEY_SINTETICA, "utf8")),
      pfx_path: internos.MARCADOR_CIFRADO,
    };
    assert.ok(!cred.cert_cifrado.includes("BEGIN CERTIFICATE"));
    assert.ok(!cred.chave_cifrada.includes("PRIVATE KEY"));
    const tls = internos.tlsDaCredencial(cred);
    assert.equal(tls.cert.toString("utf8"), CRT_SINTETICO);
    assert.equal(tls.key.toString("utf8"), KEY_SINTETICA);
    assert.equal(internos.decifrarPem(cred.cert_cifrado).toString("utf8"), CRT_SINTETICO);

    // Sem colunas cifradas na Vercel (arquivo antigo ou só marcador).
    assert.throws(() => internos.tlsDaCredencial({ pfx_path: "/tmp/conta_7.crt" }),
      /recadastre o certificado/);
    assert.throws(() => internos.tlsDaCredencial({ pfx_path: internos.MARCADOR_CIFRADO }),
      /recadastre o certificado/);
    assert.throws(() => internos.tlsDaCredencial({ cert_cifrado: cred.cert_cifrado }),
      /incompleto/);
  });
});

test("tlsDaCredencial fora da Vercel lê o arquivo local antigo (fallback)", () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "lumeris-teste-"));
  try {
    const crt = path.join(pasta, "conta_7.crt");
    fs.writeFileSync(crt, CRT_SINTETICO, { mode: 0o600 });
    fs.writeFileSync(path.join(pasta, "conta_7.key"), KEY_SINTETICA, { mode: 0o600 });
    comAmbiente({ LUMERIS_DADOS: pasta }, () => {
      const tls = internos.tlsDaCredencial({ pfx_path: crt });
      assert.equal(tls.cert.toString("utf8"), CRT_SINTETICO);
      assert.equal(tls.key.toString("utf8"), KEY_SINTETICA);
      assert.throws(
        () => internos.tlsDaCredencial({ pfx_path: path.join(pasta, "sumiu.crt") }),
        /não encontrado/);
    });
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});

test("modo simulado continua recusando rede", () => {
  comAmbiente({ LUMERIS_BANCO_SIMULADO: "1" }, () => {
    assert.equal(banco._simulado(), true);
    assert.throws(
      () => internos.requisitar({ metodo: "GET", url: "https://exemplo.invalid/" }),
      /Modo simulado: chamada externa ao banco bloqueada/);
  });
  // A trava é a primeira coisa do único ponto de rede.
  const fonte = fs.readFileSync(path.join(raiz, "server/v2/api/banco-api.js"), "utf8");
  const trecho = fonte.slice(fonte.indexOf("function requisitar"));
  assert.ok(trecho.indexOf("_simulado()") < trecho.indexOf("https.request"));
});

test("cadastros gravam cert/chave cifrados e Itaú confere a chave antes do token", () => {
  const fonte = fs.readFileSync(path.join(raiz, "server/v2/api/banco-api.js"), "utf8");
  // Inter (banco_api) e Itaú (banco_cred) incluem as colunas novas no INSERT.
  for (const tabela of ["INSERT INTO banco_api", "INSERT INTO banco_cred"]) {
    const trecho = fonte.slice(fonte.indexOf(tabela), fonte.indexOf(tabela) + 900);
    assert.ok(trecho.includes("cert_cifrado"), `${tabela} sem cert_cifrado`);
    assert.ok(trecho.includes("chave_cifrada"), `${tabela} sem chave_cifrada`);
  }
  assert.ok(fonte.includes('"postgres-cifrado"'), "marcador pfx_path ausente");
  // Token provisório do Itaú é de uso único: exigir a chave vem antes da rede.
  const ativar = fonte.slice(
    fonte.indexOf("async function ativarItau"), fonte.indexOf("async function salvarItau"));
  assert.ok(ativar.indexOf("exigirChaveOuErro()") !== -1);
  assert.ok(ativar.indexOf("exigirChaveOuErro()") < ativar.indexOf("requisitar({"));
  // Consulta de credenciais para a tela não seleciona material cifrado.
  const consulta = fonte.slice(
    fonte.indexOf("async function credenciaisItau"), fonte.indexOf("async function integracao"));
  assert.ok(consulta.includes("tem_par_cifrado"));
  assert.ok(!/SELECT[^"]*segredo_cifrado/.test(consulta));
});

test(".env.example documenta LUMERIS_CHAVE e o simulado, sem segredo de exemplo", () => {
  const env = fs.readFileSync(path.join(raiz, ".env.example"), "utf8");
  assert.match(env, /^LUMERIS_CHAVE=\s*$/m);
  assert.match(env, /OBRIGATÓRIA na Vercel, em Production E Preview/);
  assert.match(env, /valores DIFERENTES em Production e Preview/);
  assert.match(env, /trocar impede abrir os segredos já guardados/);
  assert.match(env, /^LUMERIS_BANCO_SIMULADO=1\s*$/m);
  assert.match(env, /até a homologação/);
});
