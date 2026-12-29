"use strict";
// Conversa com o ERP pelas rotas que ele já tem, sempre com a sessão do próprio vendedor: quem decide o que
// cada um vê e grava continua sendo o ERP. Só usa módulos do Node (o servidor da empresa roda Node 16).
const http = require("http");
const https = require("https");

const COOKIE_ERP = "lumeris_session";
class ErroApp extends Error {
  constructor(mensagem, status = 400, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

function pedir(base, caminho, { metodo = "GET", corpo, token, prazo = 60000 } = {}) {
  const url = new URL(caminho, base);
  const texto = corpo === undefined ? null : JSON.stringify(corpo);
  const cab = { Accept: "application/json, application/pdf", "x-lumeris": "1" };
  if (token) cab.Authorization = `Bearer ${token}`;
  if (texto !== null) { cab["Content-Type"] = "application/json"; cab["Content-Length"] = Buffer.byteLength(texto); }
  return new Promise((ok, falha) => {
    const req = (url.protocol === "https:" ? https : http).request(url, { method: metodo, headers: cab }, (r) => {
      const partes = [];
      r.on("data", (p) => partes.push(p));
      r.on("error", falha);
      r.on("end", () => ok({ status: r.statusCode, cab: r.headers, dados: Buffer.concat(partes) }));
    });
    req.setTimeout(prazo, () => req.destroy(new Error("prazo")));
    req.on("error", falha);
    req.end(texto === null ? undefined : texto);
  }).catch(() => { throw new ErroApp("O ERP não respondeu. Confira a internet e tente de novo.", 503); });
}
const lerJson = (r) => { try { return JSON.parse(r.dados.toString("utf8")); } catch { return {}; } };

/** Um pedido ao ERP em nome do vendedor. `cru` devolve o arquivo (PDF). */
async function erp(base, token, metodo, sub, corpo, { cru = false } = {}) {
  const r = await pedir(base, `/api/v2/${sub}`, { metodo, corpo, token });
  if (r.status === 401) throw new ErroApp("Seu acesso venceu. Entre de novo.", 401);
  if (r.status >= 400) {
    const e = lerJson(r);
    if (r.status >= 500) throw new ErroApp("O ERP não conseguiu concluir. Tente de novo em instantes.", 502);
    throw new ErroApp(String(e.erro || e.error || "O ERP recusou o pedido."), r.status);
  }
  return cru ? r : lerJson(r);
}

async function entrar(base, usuario, senha) {
  const r = await pedir(base, "/api/auth/login", { metodo: "POST", corpo: { username: usuario, password: senha } });
  if (r.status === 429) throw new ErroApp("Muitas tentativas. Espere alguns minutos e tente de novo.", 429);
  if (r.status !== 200) throw new ErroApp("Usuário ou senha não conferem.", 401);
  const bruto = [].concat(r.cab["set-cookie"] || []).find((c) => c.startsWith(`${COOKIE_ERP}=`));
  const token = bruto ? decodeURIComponent(bruto.split(";")[0].slice(COOKIE_ERP.length + 1)) : "";
  if (!token) throw new ErroApp("O ERP não abriu a sessão. Tente de novo.", 502);
  return { token, usuario: lerJson(r).user || {} };
}
async function sessao(base, token) {
  const r = await pedir(base, "/api/auth/session", { token });
  if (r.status !== 200) throw new ErroApp("Seu acesso venceu. Entre de novo.", 401);
  return lerJson(r).user || {};
}
module.exports = { erp, entrar, sessao, ErroApp };
