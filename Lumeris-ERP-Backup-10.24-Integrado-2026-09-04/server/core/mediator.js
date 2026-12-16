"use strict";

class Mediator {
  constructor() {
    this.handlers = new Map();
  }

  register(command, handler) {
    const key = String(command || "").trim();
    if (!key) throw new Error("mediator_command_required");
    if (typeof handler !== "function") throw new Error("mediator_handler_required");
    if (this.handlers.has(key)) throw new Error(`mediator_handler_already_registered:${key}`);
    this.handlers.set(key, handler);
    return this;
  }

  has(command) {
    return this.handlers.has(String(command || "").trim());
  }

  async send(command, payload = {}, context = {}) {
    const key = String(command || "").trim();
    const handler = this.handlers.get(key);
    if (!handler) {
      const error = new Error("mediator_command_not_found");
      error.code = "mediator_command_not_found";
      error.statusCode = 404;
      throw error;
    }
    return handler(payload, context);
  }
}

module.exports = { Mediator };
