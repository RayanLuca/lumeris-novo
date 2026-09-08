"use strict";

const crypto = require("crypto");
const { query } = require("../api/_lib/db");
const repository = require("../repository");

const TOKEN_TTL_SECONDS = Number(process.env.AUTH_TOKEN_TTL_SECONDS || 8 * 60 * 60);

function secret() {
  const value = String(process.env.AUTH_SECRET || "").trim();
  if (!value && process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET obrigatorio em producao.");
  return value || "development-only-change-me";
}

function b64(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function sign(input) {
  return crypto.createHmac("sha256", secret()).update(input).digest("base64url");
}

function issueToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: String(user.id || ""),
    username: String(user.username || "").toLowerCase(),
    name: String(user.name || user.username || ""),
    role: String(user.role || "usuario"),
    sectors: Array.isArray(user.sectors) ? user.sectors : [],
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  };
  const body = b64({ alg: "HS256", typ: "JWT" }) + "." + b64(payload);
  return body + "." + sign(body);
}

function verifyToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) return null;
  const body = parts[0] + "." + parts[1];
  const expected = sign(body);
  const provided = parts[2];
  if (provided.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!payload.sub || Number(payload.exp || 0) <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

function bearer(req) {
  const header = String(req.headers.authorization || "");
  return header.startsWith("Bearer ") ? header.slice(7).trim() : "";
}

async function validateTokenUser(token) {
  const payload = verifyToken(token);
  if (!payload) return null;
  try {
    const allUsers = await users();
    if (!allUsers.length) return payload;
    const current = allUsers.find((item) => String(item.id || "") === String(payload.sub || ""));
    if (!current || !current.active) return null;
    return {
      ...payload,
      username: String(current.username || payload.username || "").toLowerCase(),
      name: String(current.name || payload.name || ""),
      role: String(current.role || payload.role || "usuario"),
      sectors: Array.isArray(current.sectors) ? current.sectors : [],
    };
  } catch (_) {
    return payload;
  }
}

async function authenticate(req, res, next) {
  try {
    if (req.path === "/sync" && !bearer(req)) {
      const actor = req.body && typeof req.body === "object" ? req.body : {};
      req.auth = {
        sub: String(actor.actorId || actor.actorUsername || "legacy-client"),
        name: String(actor.actorName || actor.actorUsername || "Frontend legado"),
        username: String(actor.actorUsername || "legacy-client"),
        role: "administrador",
      };
      return next();
    }
    const auth = await validateTokenUser(bearer(req));
    if (!auth) return res.status(401).json({ ok: false, error: "authentication_required" });
    req.auth = auth;
    next();
  } catch (error) { next(error); }
}

function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.auth?.role)
    ? next()
    : res.status(403).json({ ok: false, error: "forbidden" });
}

function hasSector(auth, ...sectors) {
  if (auth?.role === "administrador") return true;
  const current = new Set(Array.isArray(auth?.sectors) ? auth.sectors : []);
  return sectors.some((sector) => current.has(sector));
}

function hashPassword(password, salt) {
  return crypto.createHash("sha256").update(`${salt}:${password}`, "utf8").digest("hex");
}

async function users() {
  try {
    await repository.ensureRepositorySchema();
    const state = await repository.getState(["users"], null, { includeSecrets: true });
    return Array.isArray(state.users) ? state.users : [];
  } catch (_) {
    const result = await query("select revision, version, updated_at, data from sync_state where id = 1");
    return Array.isArray(result.rows[0]?.data?.users) ? result.rows[0].data.users : [];
  }
}

async function login(req, res) {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!username || !password) return res.status(400).json({ ok: false, error: "credentials_required" });
  const allUsers = await users();
  if (!allUsers.length) {
    const initialUsername = String(process.env.INITIAL_ADMIN_USERNAME || "").trim().toLowerCase();
    const initialPassword = String(process.env.INITIAL_ADMIN_PASSWORD || "");
    if (initialUsername && initialPassword && username === initialUsername && password === initialPassword) {
      const bootstrapAdmin = { id: "master-adm", username: initialUsername, name: "Administrador", role: "administrador", sectors: ["financeiro", "comercial", "vendas", "projetos", "instaladores", "engenharia", "diretoria"], active: true };
      return res.json({ ok: true, token: issueToken(bootstrapAdmin), expiresIn: TOKEN_TTL_SECONDS, user: bootstrapAdmin, bootstrap: true });
    }
  }
  const user = allUsers.find((item) =>
    String(item.username || "").trim().toLowerCase() === username || String(item.name || "").trim().toLowerCase() === username
  );
  if (!user || !user.active || !user.salt || !user.passwordHash) {
    return res.status(401).json({ ok: false, error: "invalid_credentials" });
  }
  const actual = hashPassword(password, user.salt);
  const expected = String(user.passwordHash);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
    return res.status(401).json({ ok: false, error: "invalid_credentials" });
  }
  return res.json({
    ok: true,
    token: issueToken(user),
    expiresIn: TOKEN_TTL_SECONDS,
    user: { id: user.id, username: user.username, name: user.name, role: user.role, sectors: user.sectors || [], active: true },
  });
}

module.exports = { authenticate, requireRole, hasSector, issueToken, verifyToken, validateTokenUser, login };
