"use strict";
// Servidor do app de vendedores: entrega as telas e faz a ponte com o ERP. Não tem banco nem guarda dado: tudo fica no ERP.
// Configuração por variável de ambiente: ERP_URL (obrigatória), PORT, HOST e APP_HTTPS=1 quando publicado com https.
// APP_TREINO=1 liga as taxas de cartão de exemplo; nunca no endereço usado com clientes.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { erp, entrar, sessao, ErroApp } = require("./erp");
const R = require("./orcamento");
const V = require("./rotina");
const Referencia = require("./referencia");
const Cartao = require("./cartao");
const Entrega = require("./entrega");
const crypto = require("crypto");
const { contador, ipDe } = require("./protecao");

const COOKIE = "lumeris_app", LIMITE = 16 * 1024 * 1024, DURACAO = 8 * 3600;
const TIPOS = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".webmanifest": "application/manifest+json", ".gz": "application/gzip", ".wasm": "application/wasm" };
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

function lerCorpo(req, limite = LIMITE) {
  return new Promise((ok, falha) => {
    const partes = []; let total = 0;
    req.on("data", (p) => { total += p.length; if (total > limite) { falha(new ErroApp("Arquivo grande demais.", 413)); req.pause(); } else partes.push(p); });
    req.on("error", falha);
    req.on("end", () => { try { const v = partes.length ? JSON.parse(Buffer.concat(partes).toString("utf8")) : {}; ok(v && typeof v === "object" && !Array.isArray(v) ? v : {}); } catch { falha(new ErroApp("Pedido inválido.")); } });
  });
}
const lerCookie = (req) => { const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`).exec(req.headers.cookie || ""); return m ? decodeURIComponent(m[1]) : ""; };

function criarServidor({ erpUrl, pasta = path.join(__dirname, "..", "dist"), https = false, dados = process.env.APP_DADOS || path.join(__dirname, "..", "dados"), treino = process.env.APP_TREINO === "1", semApp = [] }) {
  const base = new URL(erpUrl).origin, ref = Referencia.abrir(dados), cartao = Cartao.abrir(dados, treino), apoio = () => ({ ref: ref.atual(), cartao: cartao() });
  const porCookie = (token, idade) => `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${idade}${https ? "; Secure" : ""}`;
  const pessoa = (u) => ({ nome: R.txt(u.name || u.username, 80), usuario: R.txt(u.username, 60) });
  // Perfil pelo ERP, não pela tela: vendas = CRM + Precificação; entrega técnica =
  // projetos/instalação (funcionalidade Entregas, rota entrega/projetos). Quem tem
  // os dois escolhe na abertura; quem tem um só nem vê o outro. Cache curto por sessão.
  const cacheAcessos = new Map();
  async function acessos(tokenSessao) {
    const chave = crypto.createHash("sha256").update(String(tokenSessao)).digest("hex");
    const guardado = cacheAcessos.get(chave);
    if (guardado && guardado.ate > Date.now()) return guardado.valor;
    const tenta = async (fn) => { try { await fn(); return true; } catch (e) { if (e.status === 403 || e.status === 404) return false; throw e; } };
    const [vendas, entrega] = await Promise.all([
      tenta(async () => { await erp(base, tokenSessao, "GET", "crm/opcoes"); await erp(base, tokenSessao, "GET", "precificacao/config"); }),
      tenta(() => erp(base, tokenSessao, "GET", "entrega/projetos")),
    ]);
    const valor = { vendas, entrega };
    cacheAcessos.set(chave, { valor, ate: Date.now() + 5 * 60 * 1000 });
    return valor;
  }
  async function exigir(tokenSessao, qual) {
    const a = await acessos(tokenSessao);
    if (!a[qual]) throw new ErroApp(qual === "vendas" ? "Seu usuário não tem acesso a vendas no ERP." : "Seu usuário não tem acesso a projetos e instalação no ERP.", 403);
    return a;
  }

  // senha errada: 8 por pessoa e 30 por endereço a cada 15 minutos; pedidos: 900 por endereço (o ERP ainda limita por usuário)
  const errosPessoa = contador(8), errosIp = contador(30), pedidos = contador(900);

  async function api(req, res, rota) {
    const json = (v, status = 200) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(v)); };
    const ip = ipDe(req, https), chamado = `${req.method} ${rota}`, token = lerCookie(req);
    if (pedidos.cheio(ip)) throw new ErroApp("Muitos pedidos seguidos. Espere alguns minutos.", 429);
    pedidos.soma(ip);
    if (req.method !== "GET" && req.headers["x-app"] !== "1") throw new ErroApp("Pedido não autorizado.", 403);
    // sem ter entrado, só passa o login, e com corpo pequeno: arquivo grande só de quem tem sessão
    if (!token && chamado !== "POST entrar" && chamado !== "POST sair") throw new ErroApp("Entre com o seu usuário do ERP.", 401);
    const corpo = req.method === "GET" ? {} : await lerCorpo(req, /^(orcamentos|pedidos|entrega\/(documento|concluir))$/.test(rota) ? LIMITE : 64 * 1024);
    if (chamado === "POST entrar") {
      const nome = R.txt(corpo.usuario, 80), senha = String(corpo.senha || ""), conta = `${ip}|${nome.toLowerCase()}`;
      if (!nome || !senha || senha.length > 200) throw new ErroApp("Informe usuário e senha.");
      if (errosPessoa.cheio(conta) || errosIp.cheio(ip)) throw new ErroApp("Muitas tentativas. Espere 15 minutos e tente de novo.", 429);
      errosPessoa.soma(conta); errosIp.soma(ip);   // conta antes, para tentativas ao mesmo tempo não passarem
      const { token: novo, usuario } = await entrar(base, nome, senha);
      errosPessoa.zera(conta);
      if (semApp.includes(R.txt(usuario.username, 80).toLowerCase())) throw new ErroApp("Este usuário não usa o app de vendedores.", 403);
      const perfil = await acessos(novo);
      if (!perfil.vendas && !perfil.entrega) throw new ErroApp("Seu usuário ainda não tem vendas nem projetos e instalação liberados no ERP. Fale com o gestor.", 403);
      res.setHeader("Set-Cookie", porCookie(novo, DURACAO));
      if (perfil.vendas) ref.atualizar((m, sub) => erp(base, novo, m, sub));   // em segundo plano; só dá certo com quem já vê as instalações
      return json({ pessoa: pessoa(usuario), acessos: perfil });
    }
    if (chamado === "POST sair") { res.setHeader("Set-Cookie", porCookie("", 0)); return json({ ok: true }); }
    const chamar = (metodo, sub, dados, opcoes) => erp(base, token, metodo, sub, dados, opcoes);
    if (chamado === "GET eu") {
      const perfil = await acessos(token);
      if (!perfil.vendas && !perfil.entrega) throw new ErroApp("Seu usuário ainda não tem vendas nem projetos e instalação liberados no ERP. Fale com o gestor.", 403);
      if (perfil.vendas) ref.atualizar(chamar);
      return json({ pessoa: pessoa(await sessao(base, token)), acessos: perfil, telhados: R.TELHADOS, formas: R.FORMAS, partes: R.PARTES, conversas: V.CONVERSAS });
    }
    if (chamado === "GET entrega/projetos") {
      await exigir(token, "entrega");
      const lista = await chamar("GET", "entrega/projetos");
      // só o necessário para escolher o projeto certo no celular
      return json((Array.isArray(lista) ? lista : []).map((p) => ({
        tab: p.tab, id: p.id, tipo: p.tipo, codigo: p.codigo, cliente: p.cliente,
        entrega: p.entrega || "", conclusao: p.conclusao || null, obra: p.obra || "",
      })));
    }
    if (chamado === "POST entrega/concluir") {
      await exigir(token, "entrega");
      const quem = pessoa(await sessao(base, token)).nome;
      return json(await Entrega.concluir(chamar, corpo, quem));
    }
    if (chamado === "POST entrega/documento") {
      await exigir(token, "entrega");
      const formato = corpo.formato === "pptx" ? "pptx" : "pdf";
      const arquivoGerado = Entrega.gerar(corpo, formato);
      res.writeHead(200, { "Content-Type": arquivoGerado.tipo, "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(arquivoGerado.nome)}` });
      return res.end(arquivoGerado.dados);
    }
    await exigir(token, "vendas");   // daqui para baixo é tudo de vendas/lead
    if (chamado === "GET rotina") return json(await V.rotina(chamar, (await sessao(base, token)).name));
    if (chamado === "POST repetidos") return json(await R.repetidos(chamar, corpo));
    if (chamado === "POST kits") return json(R.sugerir(await chamar("GET", "kits?ativos=1"), corpo));
    if (chamado === "POST preco") return json((await R.precificar(chamar, corpo, apoio())).publico);
    if (chamado === "POST orcamentos" || chamado === "POST pedidos") {
      const quem = pessoa(await sessao(base, token)).nome;
      return json(await (rota === "pedidos" ? R.pedirAoGestor : R.gerar)(chamar, corpo, quem, apoio()));
    }
    const o = /^oportunidades\/(\d+)(?:\/(tarefa|agendar|anotar|perder|fechar|visita|desmarcar|combinado))?$/.exec(rota);
    if (o && !o[2] && req.method === "GET") return json(await V.ficha(chamar, o[1]));
    if (o && o[2] && req.method === "POST") return json(await V.agir(chamar, o[1], o[2], corpo, pessoa(await sessao(base, token)).nome));
    const m = /^oportunidades\/(\d+)\/pdf$/.exec(rota);
    if (m && req.method === "GET") {
      // o ERP confere aqui se a oportunidade é deste vendedor
      const sims = (await chamar("GET", `crm/oportunidades/${m[1]}/simulacoes`)).filter((s) => s.status !== "RASCUNHO" && s.modelo === "LE");
      if (!sims.length) throw new ErroApp("Este cliente ainda não tem orçamento.", 404);
      const ultimo = sims.reduce((a, s) => (Number(s.id) > Number(a.id) ? s : a));
      const r = await chamar("GET", `precificacao/orcamentos/${ultimo.id}/pdf`, undefined, { cru: true });
      res.writeHead(200, { "Content-Type": "application/pdf", "Cache-Control": "no-store", ...(r.cab["content-disposition"] ? { "Content-Disposition": r.cab["content-disposition"] } : {}) });
      return res.end(r.dados);
    }
    throw new ErroApp("Não encontrado.", 404);
  }

  function arquivo(req, res, caminho) {
    const raiz = path.resolve(pasta);
    let alvo = path.resolve(raiz, `.${caminho === "/" ? "/index.html" : caminho}`);
    if (alvo !== raiz && !alvo.startsWith(raiz + path.sep)) { res.writeHead(404); return res.end(); }
    if (!fs.existsSync(alvo) || !fs.statSync(alvo).isFile()) {
      if (path.extname(alvo)) { res.writeHead(404); return res.end(); }
      alvo = path.join(raiz, "index.html");
    }
    const fixo = /[\\/]assets[\\/].+-[\w-]{8}\./.test(alvo);
    res.writeHead(200, { "Content-Type": TIPOS[path.extname(alvo)] || "application/octet-stream", "Cache-Control": fixo ? "public, max-age=31536000, immutable" : "no-cache" });
    fs.createReadStream(alvo).pipe(res);
  }

  const servidor = http.createServer(async (req, res) => {
    if (https) res.setHeader("Strict-Transport-Security", "max-age=31536000");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Content-Security-Policy", CSP);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    // senha nunca viaja sem proteção: quem chega por http vai para https
    if (https && req.headers["x-forwarded-proto"] === "http" && /^[a-z0-9.-]+(:\d+)?$/i.test(req.headers.host || "")) { res.writeHead(301, { Location: `https://${req.headers.host}/` }); return res.end(); }
    try {
      const caminho = decodeURIComponent(new URL(req.url, "http://app").pathname);
      if (caminho.startsWith("/api/")) return await api(req, res, caminho.slice(5).replace(/\/+$/, ""));
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
      return arquivo(req, res, caminho);
    } catch (e) {
      const status = e instanceof ErroApp ? e.status : e instanceof URIError ? 400 : 500;
      if (status === 500) console.error("app-vendedores:", e.message);
      if (res.headersSent) return res.end();
      if (status === 401) res.setHeader("Set-Cookie", porCookie("", 0));
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ ...(e.extra || {}), erro: status === 500 ? "O app falhou neste pedido. Tente de novo." : e.message }));
    }
  });
  servidor.headersTimeout = 20e3; servidor.requestTimeout = 120e3;   // conexão lenta de propósito não prende o servidor
  return servidor;
}

if (require.main === module) {
  if (!process.env.ERP_URL) { console.error("Defina ERP_URL com o endereço do ERP."); process.exit(1); }
  const porta = Number(process.env.PORT) || 8810, host = process.env.HOST || "127.0.0.1";
  criarServidor({ erpUrl: process.env.ERP_URL, https: process.env.APP_HTTPS === "1" }).listen(porta, host, () => console.log(`App de vendedores em http://${host}:${porta}`));
}
module.exports = { criarServidor };
