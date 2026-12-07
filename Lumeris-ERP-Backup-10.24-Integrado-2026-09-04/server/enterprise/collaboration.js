"use strict";

const DEFAULT_TTL_MS = Number(process.env.EDIT_LOCK_TTL_MS || 120000);

function createCollaborationManager(io, { ttlMs = DEFAULT_TTL_MS } = {}) {
  const locks = new Map();
  const clients = new Map();

  function now() { return Date.now(); }
  function key(type, id) { return `${String(type || "record")}:${String(id || "")}`; }
  function cleanExpired() {
    const t = now();
    for (const [k, lock] of locks) {
      if (lock.expiresAt <= t) {
        locks.delete(k);
        io.emit("record:unlocked", { ...lock, expired: true });
      }
    }
  }
  function presencePayload() {
    return { online: clients.size, users: [...clients.values()].map((c) => ({ socketId: c.socketId, actorId: c.actorId, actorName: c.actorName, view: c.view, connectedAt: c.connectedAt })) };
  }
  function emitPresence() { io.emit("presence:changed", presencePayload()); }
  function acquire(socket, payload = {}) {
    cleanExpired();
    const resourceType = String(payload.resourceType || "record");
    const resourceId = String(payload.resourceId || "");
    if (!resourceId) return { ok: false, error: "missing_resource_id" };
    const k = key(resourceType, resourceId);
    const current = locks.get(k);
    if (current && current.socketId !== socket.id) return { ok: false, locked: true, lock: current };
    const identity = socket.data?.auth || {};
    const lock = {
      key: k, resourceType, resourceId, socketId: socket.id,
      actorId: String(identity.sub || ""), actorName: String(identity.name || identity.username || "Usuário"),
      view: String(payload.view || ""), acquiredAt: new Date().toISOString(), expiresAt: now() + ttlMs,
    };
    locks.set(k, lock);
    io.emit("record:locked", lock);
    return { ok: true, lock };
  }
  function release(socket, payload = {}) {
    const k = key(payload.resourceType, payload.resourceId);
    const current = locks.get(k);
    if (!current) return { ok: true, released: false };
    if (current.socketId !== socket.id && !(payload.force && socket.data?.auth?.role === "administrador")) return { ok: false, error: "not_lock_owner", lock: current };
    locks.delete(k);
    io.emit("record:unlocked", current);
    return { ok: true, released: true };
  }
  function releaseSocket(socketId) {
    for (const [k, lock] of locks) {
      if (lock.socketId === socketId) {
        locks.delete(k);
        io.emit("record:unlocked", lock);
      }
    }
  }
  function registerSocket(socket) {
    const identity = socket.data?.auth || {};
    clients.set(socket.id, { socketId: socket.id, actorId: String(identity.sub || ""), actorName: String(identity.name || identity.username || ""), view: "", connectedAt: new Date().toISOString() });
    emitPresence();
    socket.on("presence:update", (payload = {}, ack) => {
      const current = clients.get(socket.id) || {};
      clients.set(socket.id, { ...current, socketId: socket.id, actorId: String(identity.sub || ""), actorName: String(identity.name || identity.username || ""), view: String(payload.view || "") });
      emitPresence();
      if (typeof ack === "function") ack({ ok: true, ...presencePayload() });
    });
    socket.on("lock:acquire", (payload, ack) => { const result = acquire(socket, payload); if (typeof ack === "function") ack(result); });
    socket.on("lock:release", (payload, ack) => { const result = release(socket, payload); if (typeof ack === "function") ack(result); });
    socket.on("disconnect", () => { clients.delete(socket.id); releaseSocket(socket.id); emitPresence(); });
  }
  const interval = setInterval(cleanExpired, Math.min(ttlMs, 30000));
  interval.unref?.();
  return { registerSocket, acquire, release, presencePayload, stop: () => clearInterval(interval) };
}
module.exports = { createCollaborationManager };
