"use strict";

const http = require("http");
const https = require("https");

// O cPanel de produção ainda executa Node.js 16, que não disponibiliza fetch
// global. Mantemos o fetch nativo onde existe e usamos o cliente HTTP interno
// como fallback, sem acrescentar uma dependência externa ao ERP.
function request(url, options = {}, redirects = 0) {
  if (typeof fetch === "function") return fetch(url, options);
  if (redirects > 5) return Promise.reject(new Error("apps_script_too_many_redirects"));

  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === "https:" ? https : http;
    const req = client.request(target, {
      method: options.method || "GET",
      headers: options.headers,
      signal: options.signal,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        // Apps Script redireciona a resposta do Web App para
        // script.googleusercontent.com. O fetch nativo segue isso sozinho;
        // no fallback do Node 16 repetimos a mesma semântica.
        res.resume();
        const preserveMethod = [307, 308].includes(res.statusCode);
        resolve(request(new URL(res.headers.location, target).toString(), {
          ...options,
          method: preserveMethod ? options.method : "GET",
          body: preserveMethod ? options.body : undefined,
        }, redirects + 1));
        return;
      }
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { raw += chunk; });
      res.on("end", () => resolve({
        ok: Boolean(res.statusCode && res.statusCode >= 200 && res.statusCode < 300),
        status: res.statusCode || 0,
        json: async () => raw ? JSON.parse(raw) : {},
      }));
    });
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

function configuredUrl() {
  return String(process.env.APPS_SCRIPT_URL || "").trim();
}

function sharedSecret() {
  return String(process.env.APPS_SCRIPT_SHARED_SECRET || "").trim();
}

// Compatibilidade explícita com o Apps Script usado pela aplicação Financeiro
// antiga. Esse script responde a capabilities por GET e não valida authToken.
// Habilite somente quando APPS_SCRIPT_URL apontar intencionalmente para esse
// endpoint legado. O endpoint de upload do ERP continua protegido pela sessão
// e pela permissão CRM no backend.
function legacyProtocolEnabled() {
  return String(process.env.APPS_SCRIPT_LEGACY_DRIVE || "").trim().toLowerCase() === "true";
}

function assertConfigured() {
  if (!configuredUrl()) {
    const error = new Error("apps_script_url_not_configured");
    error.code = "apps_script_url_not_configured";
    error.statusCode = 503;
    throw error;
  }
  if (!sharedSecret() && !legacyProtocolEnabled()) {
    const error = new Error("apps_script_secret_not_configured");
    error.code = "apps_script_secret_not_configured";
    error.statusCode = 503;
    throw error;
  }
}

function uploadLimitBytes() {
  // Vercel limita o corpo recebido pela função serverless. Usar 3 MiB mantém
  // o payload JSON/Base64 abaixo do limite prático; Node hospedado fora dela
  // pode aceitar até 9 MiB, igual à aplicação Financeiro anterior.
  return String(process.env.VERCEL || "").toLowerCase() === "1"
    || String(process.env.VERCEL || "").toLowerCase() === "true"
    ? 3 * 1024 * 1024
    : 9 * 1024 * 1024;
}

function addCapabilityMetadata(result, protocol) {
  return {
    ...result,
    capabilities: {
      ...(result && result.capabilities || {}),
      driveUploads: Boolean(result && result.capabilities && result.capabilities.driveUploads),
      maxUploadBytes: uploadLimitBytes(),
      driveProtocol: protocol,
    },
  };
}

async function post(action, payload = {}, timeoutMs = 90000) {
  assertConfigured();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const body = { action, ...payload };
    // O token sempre vem do ambiente do servidor, nunca do corpo enviado pelo
    // navegador; no modo legado ele é omitido porque o Apps Script antigo não
    // valida esse campo.
    if (sharedSecret()) body.authToken = sharedSecret();
    const response = await request(configuredUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result?.ok) {
      const errorCode = String(result?.error || `apps_script_http_${response.status}`);
      const error = new Error(result?.message || errorCode);
      error.code = errorCode;
      error.statusCode = response.status >= 400 && response.status < 500 ? response.status : 502;
      throw error;
    }
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

async function legacyGetCapabilities(timeoutMs = 12000) {
  assertConfigured();
  const url = new URL(configuredUrl());
  url.searchParams.set("capabilities", "drive");
  // O gateway atual exige autenticação também no GET (e responderá
  // method_not_allowed depois disso); o Apps Script antigo simplesmente
  // ignora este parâmetro e devolve as capacidades legadas.
  if (sharedSecret()) url.searchParams.set("authToken", sharedSecret());

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await request(url.toString(), { method: "GET", signal: controller.signal });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result?.ok || !result?.capabilities?.driveUploads) {
      const error = new Error(result?.error || `apps_script_http_${response.status}`);
      error.statusCode = response.status >= 400 && response.status < 500 ? response.status : 502;
      throw error;
    }
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

async function capabilities() {
  try {
    const result = await post("crm.capabilities", {}, 12000);
    return addCapabilityMetadata(result, result?.capabilities?.authenticatedGateway ? "authenticated" : "post-compatible");
  } catch (postError) {
    // Nunca usamos o fallback automaticamente contra qualquer URL: ele só é
    // ativado para uma implantação antiga conhecida e configurada pelo operador.
    if (!legacyProtocolEnabled()) throw postError;
    const result = await legacyGetCapabilities(12000);
    return addCapabilityMetadata(result, "financeiro-legacy");
  }
}

module.exports = { post, capabilities, legacyProtocolEnabled, uploadLimitBytes };
