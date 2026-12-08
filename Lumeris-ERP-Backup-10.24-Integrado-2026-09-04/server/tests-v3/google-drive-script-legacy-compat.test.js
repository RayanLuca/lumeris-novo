"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const drive = require("../integrations/google-drive-script");

function response(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

function withEnv(values, callback) {
  const previous = {};
  for (const key of ["APPS_SCRIPT_URL", "APPS_SCRIPT_SHARED_SECRET", "APPS_SCRIPT_LEGACY_DRIVE", "VERCEL"]) {
    previous[key] = process.env[key];
    delete process.env[key];
  }
  Object.assign(process.env, values);
  const originalFetch = global.fetch;
  return Promise.resolve().then(callback).finally(() => {
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("falls back to Financeiro legacy GET capabilities only when explicitly enabled", async () => {
  await withEnv({ APPS_SCRIPT_URL: "https://script.example/exec", APPS_SCRIPT_LEGACY_DRIVE: "true" }, async () => {
    const calls = [];
    global.fetch = async (url, options) => {
      calls.push({ url: String(url), method: options.method });
      if (options.method === "POST") return response({ ok: false, error: "client_update_required" });
      return response({ ok: true, capabilities: { driveUploads: true, version: "legacy-test" } });
    };
    const result = await drive.capabilities();
    assert.equal(result.ok, true);
    assert.equal(result.capabilities.driveUploads, true);
    assert.equal(result.capabilities.driveProtocol, "financeiro-legacy");
    assert.equal(new URL(calls[1].url).searchParams.get("capabilities"), "drive");
    assert.equal(calls[1].method, "GET");
  });
});

test("legacy mode can forward upload actions without a shared secret", async () => {
  await withEnv({ APPS_SCRIPT_URL: "https://script.example/exec", APPS_SCRIPT_LEGACY_DRIVE: "true" }, async () => {
    let receivedBody;
    global.fetch = async (_url, options) => {
      receivedBody = JSON.parse(options.body);
      return response({ ok: true, fileUrl: "https://drive.google.com/file/d/test/view", fileName: "teste.pdf" });
    };
    const result = await drive.post("crm.uploadLeadFile", { fileName: "teste.pdf", base64: "dGVzdGU=" });
    assert.equal(result.ok, true);
    assert.equal(receivedBody.action, "crm.uploadLeadFile");
    assert.equal(receivedBody.authToken, undefined);
  });
});

test("does not silently enable legacy mode without the explicit flag", async () => {
  await withEnv({ APPS_SCRIPT_URL: "https://script.example/exec" }, async () => {
    await assert.rejects(() => drive.capabilities(), /apps_script_secret_not_configured/);
  });
});

test("Node 16 fallback follows the Apps Script redirect without global fetch", async () => {
  const originalFetch = global.fetch;
  const server = http.createServer((req, res) => {
    if (req.url === "/exec") {
      res.writeHead(302, { Location: "/content" });
      return res.end();
    }
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ok: true, capabilities: { driveUploads: true } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  global.fetch = undefined;
  try {
    await withEnv({ APPS_SCRIPT_URL: `http://127.0.0.1:${port}/exec`, APPS_SCRIPT_SHARED_SECRET: "test-secret" }, async () => {
      const result = await drive.capabilities();
      assert.equal(result.ok, true);
      assert.equal(result.capabilities.driveProtocol, "post-compatible");
    });
  } finally {
    global.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
  }
});
