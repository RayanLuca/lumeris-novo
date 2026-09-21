"use strict";
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { readState, initializeAdmin } = require("./state-store");

const TTL = Number(process.env.AUTH_TOKEN_TTL_SECONDS || 8 * 60 * 60);
function secret() {
  const value = String(process.env.AUTH_SECRET || "").trim();
  if (value.length < 32) throw new Error("AUTH_SECRET deve ter pelo menos 32 caracteres.");
  return value;
}
function b64(value) { return Buffer.from(JSON.stringify(value)).toString("base64url"); }
function sign(value) { return crypto.createHmac("sha256", secret()).update(value).digest("base64url"); }
function issue(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub:String(user.id), username:String(user.username).toLowerCase(), name:String(user.name || user.username), role:String(user.role || "usuario"), sectors:Array.isArray(user.sectors) ? user.sectors : [], iat:now, exp:now + TTL };
  const body = `${b64({alg:"HS256",typ:"JWT"})}.${b64(payload)}`;
  return `${body}.${sign(body)}`;
}
function verify(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const expected = sign(`${parts[0]}.${parts[1]}`);
    if (expected.length !== parts[2].length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts[2]))) return null;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return Number(payload.exp || 0) > Math.floor(Date.now() / 1000) ? payload : null;
  } catch { return null; }
}
async function validate(token) {
  const payload = verify(token);
  if (!payload) return null;
  const state = await readState();
  const user = (state.users || []).find(item => String(item.id) === String(payload.sub));
  if (!user || user.active === false) return null;
  return { ...payload, name:user.name, username:user.username, role:user.role, sectors:user.sectors || [] };
}
async function login(req, res) {
  const username = String(req.body?.username || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  if (!username || !password) return res.status(400).json({ok:false,error:"credentials_required"});
  await initializeAdmin();
  const state = await readState();
  const user = (state.users || []).find(item => [item.username,item.name].some(value => String(value || "").trim().toLowerCase() === username));
  if (!user || user.active === false) return res.status(401).json({ok:false,error:"invalid_credentials"});
  let valid = false;
  if (user.passwordHash?.startsWith("$2")) valid = await bcrypt.compare(password, user.passwordHash);
  else if (user.salt && user.passwordHash) valid = crypto.createHash("sha256").update(`${user.salt}:${password}`,"utf8").digest("hex") === user.passwordHash;
  if (!valid) return res.status(401).json({ok:false,error:"invalid_credentials"});
  const token = issue(user);
  return res.json({ok:true,token,expiresIn:TTL,user:{id:user.id,username:user.username,name:user.name,role:user.role,sectors:user.sectors || [],active:true}});
}
async function middleware(req, res, next) {
  try {
    const header = String(req.headers.authorization || "");
    const actor = await validate(header.startsWith("Bearer ") ? header.slice(7) : "");
    if (!actor) return res.status(401).json({ok:false,error:"authentication_required"});
    req.auth = actor; next();
  } catch (error) { next(error); }
}
function canScope(actor, scope) {
  if (actor?.role === "administrador") return true;
  const sectors = new Set(actor?.sectors || []);
  if (["crm","vendas"].includes(scope)) return ["comercial","vendas","diretoria"].some(x => sectors.has(x));
  if (scope === "financeiro") return ["financeiro","diretoria"].some(x => sectors.has(x));
  if (["protocolo","estoque","projetos"].includes(scope)) return ["projetos","engenharia","instaladores","diretoria"].some(x => sectors.has(x));
  return false;
}
module.exports = { issue, verify, validate, login, middleware, canScope };
