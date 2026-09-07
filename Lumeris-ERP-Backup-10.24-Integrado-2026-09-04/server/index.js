"use strict";

const path = require("path");
const http = require("http");
const express = require("express");
const cors = require("cors");
const { Server } = require("socket.io");

loadEnv();
const { getStorageMode, ensureSchema, query, getPool, publishRealtimeNotification, LOCAL_FILE } = require("./api/_lib/db");
const { createCollaborationManager } = require("./enterprise/collaboration");
const auth = require("./enterprise/auth");

const app = express();
const server = http.createServer(app);
const PORT = Number(process.env.PORT || 8787);
const WEB_ORIGIN = process.env.WEB_ORIGIN || "http://localhost:5173";

const allowedOrigins = new Set(String(process.env.WEB_ORIGIN || "http://localhost:5173").split(",").map((value) => value.trim()).filter(Boolean));
const corsOrigin = (origin, callback) => callback(null, !origin || allowedOrigins.has(origin));
app.use(cors({ origin: corsOrigin, credentials: true }));
app.use(express.json({ limit: "25mb" }));
app.use(express.text({ type: ["text/plain", "application/*+json"], limit: "25mb" }));

const io = new Server(server, {
  path: "/realtime",
  cors: { origin: corsOrigin, credentials: true },
  transports: ["websocket", "polling"],
});

// Identificador desta instância para evitar eco duplicado quando o mesmo evento
// é publicado via PostgreSQL LISTEN/NOTIFY. O cliente local recebe imediatamente
// pelo Socket.IO; outras instâncias recebem pelo PostgreSQL.
const REALTIME_INSTANCE_ID = `${process.pid}-${Math.random().toString(36).slice(2)}`;
let postgresRealtimeClient = null;
let postgresRealtimeRetryTimer = null;

function broadcastRealtime(event, detail) {
  // Caminho principal: entrega imediata a TODOS os sockets desta instância.
  io.emit(event, detail);

  // Caminho distribuído: se no futuro houver mais de uma instância Render,
  // o PostgreSQL retransmite o evento para as demais instâncias.
  if (getStorageMode() === "postgres") {
    publishRealtimeNotification(event, detail, REALTIME_INSTANCE_ID).catch((error) => {
      console.warn("Falha ao publicar evento realtime no PostgreSQL:", error.message);
    });
  }
}

function schedulePostgresRealtimeBridgeRetry() {
  if (postgresRealtimeRetryTimer || getStorageMode() !== "postgres") return;
  postgresRealtimeRetryTimer = setTimeout(() => {
    postgresRealtimeRetryTimer = null;
    startPostgresRealtimeBridge();
  }, 3000);
  postgresRealtimeRetryTimer.unref?.();
}

async function startPostgresRealtimeBridge() {
  if (getStorageMode() !== "postgres" || postgresRealtimeClient) return;
  try {
    const client = await getPool().connect();
    postgresRealtimeClient = client;
    client.on("notification", (message) => {
      try {
        const payload = JSON.parse(message.payload || "{}");
        if (!payload.event || !payload.detail) return;
        // O evento já foi emitido localmente por broadcastRealtime.
        if (payload.sourceId && payload.sourceId === REALTIME_INSTANCE_ID) return;
        io.emit(payload.event, payload.detail);
      } catch (error) {
        console.warn("Notificação realtime inválida:", error.message);
      }
    });
    const reconnect = (error) => {
      console.warn("Bridge realtime PostgreSQL desconectado:", error?.message || "conexão encerrada");
      try { client.release(true); } catch (_) {}
      if (postgresRealtimeClient === client) postgresRealtimeClient = null;
      schedulePostgresRealtimeBridgeRetry();
    };
    client.on("error", reconnect);
    client.on("end", reconnect);
    await client.query("listen lumeris_realtime");
    console.log("Bridge realtime PostgreSQL ativo.");
  } catch (error) {
    console.error("Não foi possível iniciar o bridge realtime PostgreSQL:", error.message);
    postgresRealtimeClient = null;
    schedulePostgresRealtimeBridgeRetry();
  }
}

const collaboration = createCollaborationManager(io);
io.use((socket, next) => {
  const identity = auth.verifyToken(socket.handshake.auth?.token || "");
  if (!identity) return next(new Error("authentication_required"));
  socket.data.auth = identity;
  next();
});
io.on("connection", (socket) => {
  collaboration.registerSocket(socket);
  // Envia a revisao atual assim que o cliente autentica. Isso fecha a janela entre
  // abrir/reconectar o Socket.IO e receber a proxima alteracao de outro usuario.
  query(`select revision, version, updated_at, data -> 'maintenance' as maintenance from sync_state where id = 1`)
    .then((result) => {
      const row = result.rows[0] || {};
      socket.emit("realtime:ready", {
        ok: true, enterprise: true, protocolVersion: 10,
        revision: Number(row.revision || 0), version: String(row.version || ""),
        updatedAt: row.updated_at?.toISOString?.() || row.updated_at || "",
      });
    })
    .catch(() => socket.emit("realtime:ready", { ok: true, enterprise: true, protocolVersion: 10 }));
});

// Heartbeat de revisao: Socket.IO continua sendo o caminho instantaneo, mas este
// sinal periodico garante convergencia mesmo se um evento isolado for perdido pelo
// navegador, proxy ou uma oscilacao curta de rede. Uma unica consulta atende todos
// os clientes conectados, evitando polling individual agressivo.
let realtimeHeartbeatBusy = false;
const realtimeHeartbeatTimer = setInterval(async () => {
  if (realtimeHeartbeatBusy || collaboration.presencePayload().online < 1) return;
  realtimeHeartbeatBusy = true;
  try {
    const result = await query(`select revision, version, updated_at, data -> 'maintenance' as maintenance from sync_state where id = 1`);
    const row = result.rows[0] || {};
    io.emit("state:heartbeat", {
      revision: Number(row.revision || 0),
      version: String(row.version || ""),
      updatedAt: row.updated_at?.toISOString?.() || row.updated_at || "",
    });
  } catch (error) {
    console.warn("Heartbeat realtime indisponivel:", error.message);
  } finally {
    realtimeHeartbeatBusy = false;
  }
}, Number(process.env.REALTIME_HEARTBEAT_MS || 5000));
realtimeHeartbeatTimer.unref?.();

function healthPayload() {
  return {
    ok: true,
    service: "lumeris-erp-react-realtime",
    realtime: true,
    storage: getStorageMode(),
    protocolVersion: 10,
    enterprise: true,
    onlineClients: collaboration.presencePayload().online,
    uptimeSeconds: Math.round(process.uptime()),
  };
}
app.get("/health", (_req, res) => res.json(healthPayload()));
app.get("/api/health", (_req, res) => res.json(healthPayload()));
app.post("/api/auth/login", auth.login);
app.use("/api", auth.authenticate);

const syncHandler = require("./api/sync");
app.all("/api/sync", async (req, res, next) => {
  req.query = req.query || {};
  const originalEnd = res.end.bind(res);
  let bodyText = "";
  res.end = function patchedEnd(chunk, encoding, cb) {
    if (chunk) bodyText += Buffer.isBuffer(chunk) ? chunk.toString(encoding || "utf8") : String(chunk);
    const result = originalEnd(chunk, encoding, cb);
    if (req.method === "POST") {
      try {
        const payload = JSON.parse(bodyText || "{}");
        if (payload.ok && payload.committed && payload.revision) {
          const requestBody = typeof req.body === "string" ? (() => { try { return JSON.parse(req.body); } catch (_) { return {}; } })() : (req.body || {});
          const changedScopes = Array.isArray(requestBody.scopes) ? requestBody.scopes : [requestBody.scopes].filter(Boolean);
          const stateChanged = {
            revision: Number(payload.revision),
            version: payload.version || "",
            updatedAt: payload.updatedAt || new Date().toISOString(),
            mutationId: payload.mutationId || "",
            scopes: changedScopes,
          };
          const activity = {
            mutationId: payload.mutationId || "", revision: Number(payload.revision),
            actorId: req.auth?.sub || "", actorName: req.auth?.name || req.auth?.username || "Usuário",
            view: requestBody.view || "", scopes: requestBody.scopes || [], operationCount: Number(payload.operationCount || 0),
            updatedAt: payload.updatedAt || new Date().toISOString(),
          };
          broadcastRealtime("state:changed", stateChanged);
          broadcastRealtime("activity:event", activity);
        }
      } catch (_) {}
    }
    return result;
  };
  if (req.method === "POST" && req.body && typeof req.body === "object") {
    req.body.actorId = req.auth.sub;
    req.body.actorName = req.auth.name;
    req.body.actorUsername = req.auth.username;
    const scopes = Array.isArray(req.body.scopes) ? req.body.scopes : [req.body.scopes].filter(Boolean);
    const allowed = scopes.every((scope) => {
      if (req.auth.role === "administrador") return true;
      if (scope === "crm") return auth.hasSector(req.auth, "comercial", "vendas", "diretoria");
      if (scope === "financeiro") return auth.hasSector(req.auth, "financeiro", "diretoria");
      if (["protocolo", "estoque", "projetos"].includes(scope)) return auth.hasSector(req.auth, "projetos", "engenharia", "instaladores", "diretoria");
      return false;
    });
    if (!allowed) return res.status(403).json({ ok: false, error: "scope_forbidden" });
  }
  try { await syncHandler(req, res); } catch (error) { next(error); }
});

mountHandler("/api/bank/health", require("./api/bank/health"), ["administrador", "usuario"]);
mountHandler("/api/bank/inter", require("./api/bank/inter"), ["administrador", "usuario"]);
mountHandler("/api/bank/receita", require("./api/bank/receita"), ["administrador", "usuario"]);
mountHandler("/api/bank/santander", require("./api/bank/santander"), ["administrador", "usuario"]);
mountHandler("/api/admin/reconcile-attachments", require("./api/admin/reconcile-attachments"));
mountHandler("/api/admin/audit", require("./api/admin/audit"), ["administrador"]);
mountRealtimeAdminHandler("/api/admin/backups", require("./api/admin/backups"));

// ✨ NOVO: Rotas de dados (frontend busca dados reais do backend)
const dataRouter = require("./api/data");
app.use("/api", dataRouter);
const proposalHandler = require("./api/proposal-generate");
mountHandler("/api/proposals/generate", proposalHandler, ["administrador", "gerente_comercial", "usuario"]);
mountHandler("/api/proposal-generate", proposalHandler, ["administrador", "gerente_comercial", "usuario"]);
mountHandler("/api/proposal/generate", proposalHandler, ["administrador", "gerente_comercial", "usuario"]);
app.get("/api/proposals", (_req, res) => res.json({ ok: true, generate: "/api/proposals/generate", types: ["IE", "IEP", "IEV", "MN"] }));

function mountRealtimeAdminHandler(route, handler) {
  app.all(route, async (req, res, next) => {
    req.query = req.query || {};
    const originalEnd = res.end.bind(res);
    let bodyText = "";
    res.end = function(chunk, encoding, cb) {
      if (chunk) bodyText += Buffer.isBuffer(chunk) ? chunk.toString(encoding || "utf8") : String(chunk);
      const result = originalEnd(chunk, encoding, cb);
      try {
        const payload = JSON.parse(bodyText || "{}");
        if (payload.ok && payload.committed && payload.revision) io.emit("state:changed", { revision: Number(payload.revision), version: payload.version || "", updatedAt: payload.updatedAt || new Date().toISOString(), restored: true });
      } catch (_) {}
      return result;
    };
    try { await handler(req, res); } catch (error) { next(error); }
  });
}

function mountHandler(route, handler, roles = null) {
  app.all(route, async (req, res, next) => {
    req.query = req.query || {};
    if (roles && !roles.includes(req.auth?.role)) return res.status(403).json({ ok: false, error: "forbidden" });
    try { await handler(req, res); } catch (error) { next(error); }
  });
}

const dist = path.resolve(__dirname, "..", "dist");
app.use(express.static(dist, {
  index: false,
  setHeaders: (res, filePath) => {
    if (path.basename(filePath) === "index.html") {
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return;
    }
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
  },
}));
app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/") || req.path === "/health") return next();
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.sendFile(path.join(dist, "index.html"), (error) => { if (error) next(); });
});

app.use((error, _req, res, _next) => {
  console.error(error);
  if (!res.headersSent) res.status(500).json({ ok: false, error: error.message || "internal_error" });
});

if (require.main === module) {
  if (process.env.NODE_ENV === "production" && (!process.env.DATABASE_URL && !process.env.POSTGRES_URL)) {
    throw new Error("DATABASE_URL obrigatoria em producao; armazenamento local foi bloqueado.");
  }
  if (process.env.NODE_ENV === "production" && (!process.env.ADMIN_TOKEN || !process.env.AUTH_SECRET)) {
    throw new Error("ADMIN_TOKEN e AUTH_SECRET sao obrigatorios em producao.");
  }
  ensureSchema()
    .then(() => {
      startPostgresRealtimeBridge();
      server.listen(PORT, "0.0.0.0", () => {
        console.log(`Lumeris ERP API + realtime em http://localhost:${PORT}`);
        console.log(`Armazenamento ativo: ${getStorageMode()}`);
        if (getStorageMode() === "local-json") console.log(`Dados locais compartilhados: ${LOCAL_FILE}`);
        console.log(`Frontend dev esperado em ${WEB_ORIGIN}`);
        if (process.env.NODE_ENV === "production" && getStorageMode() !== "postgres") {
          console.warn("ATENCAO: producao esta usando JSON local. Configure DATABASE_URL para uso comercial.");
        }

        if (process.env.NODE_ENV === "production" && !process.env.ADMIN_TOKEN) {
          console.warn("ATENCAO: configure ADMIN_TOKEN para proteger rotas administrativas.");
        }
      });
    })
    .catch((error) => {
      console.error("Falha ao preparar armazenamento:", error);
      process.exitCode = 1;
    });
}

function loadEnv() {
  const fs = require("fs");
  const envPath = path.resolve(__dirname, "..", ".env");
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[key] == null) process.env[key] = value;
  }
}

function shutdown(signal) {
  console.log(`Encerrando servidor (${signal})...`);
  collaboration.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref?.();
}
if (require.main === module) {
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

module.exports = { app, server, io, collaboration };
