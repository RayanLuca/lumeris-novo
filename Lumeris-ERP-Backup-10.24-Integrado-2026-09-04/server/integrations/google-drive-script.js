"use strict";

function configuredUrl() {
  return String(process.env.APPS_SCRIPT_URL || "").trim();
}

function sharedSecret() {
  return String(process.env.APPS_SCRIPT_SHARED_SECRET || "").trim();
}

function assertConfigured() {
  if (!configuredUrl()) {
    const error = new Error("apps_script_url_not_configured");
    error.statusCode = 503;
    throw error;
  }
  if (!sharedSecret()) {
    const error = new Error("apps_script_secret_not_configured");
    error.statusCode = 503;
    throw error;
  }
}

async function post(action, payload = {}, timeoutMs = 90000) {
  assertConfigured();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(configuredUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, authToken: sharedSecret(), ...payload }),
      signal: controller.signal,
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result?.ok) {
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
  return post("crm.capabilities", {}, 12000);
}

module.exports = { post, capabilities };
