"use strict";

const { getPool, getStorageMode, ensureSchema } = require("../api/_lib/db");

const CHANNEL = "lumeris_realtime_v1";
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 15000;

function normalizeEvent(event = {}) {
  return {
    type: String(event.type || "state:changed"),
    revision: Number(event.revision || 0),
    version: String(event.version || ""),
    updatedAt: String(event.updatedAt || new Date().toISOString()),
    mutationId: String(event.mutationId || ""),
    scopes: Array.isArray(event.scopes) ? event.scopes : [event.scopes].filter(Boolean),
    actorId: String(event.actorId || ""),
    actorName: String(event.actorName || ""),
    actorUsername: String(event.actorUsername || ""),
    view: String(event.view || ""),
    operationCount: Number(event.operationCount || 0),
    restored: Boolean(event.restored),
    instanceId: String(event.instanceId || process.env.RENDER_INSTANCE_ID || process.env.HOSTNAME || "local"),
  };
}

async function publishRealtimeEvent(client, event) {
  if (getStorageMode() !== "postgres") return normalizeEvent(event);
  const payload = normalizeEvent(event);
  const inserted = await client.query(
    `insert into realtime_events
      (revision, event_type, mutation_id, scopes, actor_id, actor_name, actor_username, view, operation_count, payload)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     returning id`,
    [
      payload.revision,
      payload.type,
      payload.mutationId || null,
      JSON.stringify(payload.scopes),
      payload.actorId || null,
      payload.actorName || null,
      payload.actorUsername || null,
      payload.view || null,
      payload.operationCount,
      JSON.stringify(payload),
    ]
  );
  payload.eventId = Number(inserted.rows[0]?.id || 0);
  // PostgreSQL entrega NOTIFY somente depois do COMMIT da transacao atual.
  // Assim nenhum navegador recebe um evento de uma gravacao que ainda pode sofrer rollback.
  await client.query(`select pg_notify($1, $2)`, [CHANNEL, JSON.stringify(payload)]);
  return payload;
}

async function publishRealtimeEventStandalone(event) {
  if (getStorageMode() !== "postgres") return normalizeEvent(event);
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("begin");
    const payload = await publishRealtimeEvent(client, event);
    await client.query("commit");
    return payload;
  } catch (error) {
    try { await client.query("rollback"); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }
}

function startRealtimeBus(io) {
  const state = {
    enabled: getStorageMode() === "postgres",
    listening: false,
    lastEventAt: "",
    lastError: "",
    reconnects: 0,
    stopRequested: false,
  };

  if (!state.enabled) return { state: () => ({ ...state }), stop: async () => {} };

  let client = null;
  let retryTimer = null;
  let retryMs = RETRY_MIN_MS;
  let cleanupTimer = null;

  const emitPayload = (payload) => {
    if (!payload || !payload.type) return;
    state.lastEventAt = new Date().toISOString();
    io.emit(payload.type, payload);
    if (payload.type === "state:changed") {
      io.emit("activity:event", {
        mutationId: payload.mutationId || "",
        revision: Number(payload.revision || 0),
        actorId: payload.actorId || "",
        actorName: payload.actorName || "Usuário",
        view: payload.view || "",
        scopes: payload.scopes || [],
        operationCount: Number(payload.operationCount || 0),
        updatedAt: payload.updatedAt || new Date().toISOString(),
      });
    }
  };

  const scheduleReconnect = () => {
    if (state.stopRequested || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect().catch(() => {});
    }, retryMs);
    retryTimer.unref?.();
    retryMs = Math.min(RETRY_MAX_MS, retryMs * 2);
  };

  const detachClient = () => {
    if (!client) return;
    try { client.removeAllListeners("notification"); client.removeAllListeners("error"); client.removeAllListeners("end"); } catch (_) {}
    try { client.release?.(true); } catch (_) {}
    client = null;
    state.listening = false;
  };

  const connect = async () => {
    if (state.stopRequested || state.listening) return;
    try {
      await ensureSchema();
      client = await getPool().connect();
      client.on("notification", (message) => {
        if (message.channel !== CHANNEL || !message.payload) return;
        try { emitPayload(JSON.parse(message.payload)); }
        catch (error) { console.warn("Evento realtime invalido:", error.message); }
      });
      const fail = (error) => {
        state.lastError = error?.message || "listener_disconnected";
        state.reconnects += 1;
        detachClient();
        scheduleReconnect();
      };
      client.once("error", fail);
      client.once("end", () => fail(new Error("listener_ended")));
      await client.query(`listen ${CHANNEL}`);
      state.listening = true;
      state.lastError = "";
      retryMs = RETRY_MIN_MS;
      console.log("Realtime PostgreSQL LISTEN/NOTIFY ativo.");
    } catch (error) {
      state.lastError = error.message;
      detachClient();
      scheduleReconnect();
      console.warn("Realtime PostgreSQL aguardando reconexao:", error.message);
    }
  };

  connect().catch(() => {});
  cleanupTimer = setInterval(async () => {
    try {
      await getPool().query(`delete from realtime_events where created_at < now() - interval '7 days'`);
    } catch (_) {}
  }, 6 * 60 * 60 * 1000);
  cleanupTimer.unref?.();

  return {
    state: () => ({ ...state }),
    stop: async () => {
      state.stopRequested = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (cleanupTimer) clearInterval(cleanupTimer);
      if (client) {
        try { await client.query(`unlisten ${CHANNEL}`); } catch (_) {}
        detachClient();
      }
    },
  };
}

module.exports = { CHANNEL, normalizeEvent, publishRealtimeEvent, publishRealtimeEventStandalone, startRealtimeBus };
