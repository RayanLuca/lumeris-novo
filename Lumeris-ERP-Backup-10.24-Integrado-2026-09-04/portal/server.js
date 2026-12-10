"use strict";
// Portal da Aplicação 3: login único + menu único. Sem dependências (só Node 18+).
// O login é o do ERP oficial: este servidor repassa /auth/* para ele (e devolve o cookie da sessão ao navegador).
// O mesmo cookie vale para o ERP em Python (modulo-erp/backend/lumeris/acesso_sso.py), por isso só se entra uma vez.
const http = require("http"), net = require("net"), fs = require("fs"), path = require("path");
const cfgPath = path.join(__dirname, "portal.config.json");
const cfg = Object.assign({ porta: 8080, oficial: { porta: 8787 }, erp: { porta: 8775 } },
  fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {});
const PUB = path.join(__dirname, "public");
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };
const json = (res, st, obj, extra) => { res.writeHead(st, Object.assign({ "Content-Type": TIPOS[".json"], "Cache-Control": "no-store" }, extra || {})); res.end(JSON.stringify(obj)); };

function ligado(porta) {
  return new Promise((ok) => {
    const s = net.connect({ port: porta, host: "127.0.0.1", timeout: 800 });
    s.on("connect", () => { s.destroy(); ok(true); });
    s.on("timeout", () => { s.destroy(); ok(false); });
    s.on("error", () => ok(false));
  });
}

// repassa uma chamada de login/sessão/saída para o ERP oficial
function repassar(req, res, destino, corpo) {
  const headers = { "Content-Type": "application/json", "X-Forwarded-For": req.socket.remoteAddress || "" };
  if (req.headers.cookie) headers.Cookie = req.headers.cookie;
  if (corpo != null) headers["Content-Length"] = Buffer.byteLength(corpo);
  const r = http.request({ host: "127.0.0.1", port: cfg.oficial.porta, path: destino, method: req.method, headers, timeout: 15000 }, (pr) => {
    const h = { "Content-Type": pr.headers["content-type"] || TIPOS[".json"], "Cache-Control": "no-store" };
    if (pr.headers["set-cookie"]) h["Set-Cookie"] = pr.headers["set-cookie"];
    res.writeHead(pr.statusCode, h);
    pr.pipe(res);
  });
  r.on("timeout", () => r.destroy());
  r.on("error", () => json(res, 502, { ok: false, error: "oficial_desligado" }));
  if (corpo != null) r.write(corpo);
  r.end();
}
function lerCorpo(req, limite = 20000) {
  return new Promise((ok) => { let b = ""; req.on("data", (c) => { b += c; if (b.length > limite) req.destroy(); }); req.on("end", () => ok(b)); });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (url.pathname === "/api/config") return json(res, 200, { oficial: cfg.oficial, erp: cfg.erp });
  if (url.pathname === "/api/status") {
    const [oficial, erp] = await Promise.all([ligado(cfg.oficial.porta), ligado(cfg.erp.porta)]);
    return json(res, 200, { oficial, erp });
  }
  if (url.pathname === "/auth/login" && req.method === "POST") return repassar(req, res, "/api/auth/login", await lerCorpo(req));
  if (url.pathname === "/auth/session" && req.method === "GET") return repassar(req, res, "/api/auth/session", null);
  if (url.pathname === "/auth/logout" && req.method === "POST") { await lerCorpo(req); return repassar(req, res, "/api/auth/logout", "{}"); }
  let rel = decodeURIComponent(url.pathname); if (rel === "/") rel = "/index.html";
  const arq = path.normalize(path.join(PUB, rel));
  if (!arq.startsWith(PUB) || !fs.existsSync(arq) || !fs.statSync(arq).isFile()) { res.writeHead(404); return res.end("Não encontrado"); }
  res.writeHead(200, { "Content-Type": TIPOS[path.extname(arq)] || "application/octet-stream", "Cache-Control": "no-store" });
  fs.createReadStream(arq).pipe(res);
}).listen(cfg.porta, () => console.log(`Lumeris ERP (portal) em http://localhost:${cfg.porta}`));
