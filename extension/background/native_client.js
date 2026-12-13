import { NATIVE_HOST_NAME } from "../shared/constants.js";

/**
 * Manages the on-demand Native Messaging connection to com.rcdl.host.
 * Supports request/response RPCs and streaming download events.
 */
export class NativeClient {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.port = null;
    this.pending = new Map();
    this.reqSeq = 0;
  }

  ensureConnected() {
    if (this.port) return this.port;

    const port = browser.runtime.connectNative(NATIVE_HOST_NAME);
    this.port = port;

    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;

      if (msg.reqId && this.pending.has(msg.reqId)) {
        const entry = this.pending.get(msg.reqId);
        clearTimeout(entry.timer);
        this.pending.delete(msg.reqId);
        entry.resolve(msg);
        return;
      }

      if (this.onEvent) {
        this.onEvent(msg);
      }
    });

    port.onDisconnect.addListener(() => {
      const disconnectErr =
        browser.runtime.lastError?.message ||
        port.error?.message ||
        "Native host disconnected. Make sure RClickDL host is installed.";

      this.port = null;

      for (const [reqId, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(disconnectErr));
        this.pending.delete(reqId);
      }

      if (this.onEvent) {
        this.onEvent({ type: "host_disconnected", error: disconnectErr });
      }
    });

    return port;
  }

  post(msg) {
    const port = this.ensureConnected();
    port.postMessage(msg);
  }

  request(msg, timeoutMs = 8000) {
    const reqId = `req-${Date.now()}-${++this.reqSeq}`;
    return new Promise((resolve, reject) => {
      let port;
      try {
        port = this.ensureConnected();
      } catch (err) {
        reject(err);
        return;
      }

      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error("Native host did not respond in time."));
      }, timeoutMs);

      this.pending.set(reqId, { resolve, reject, timer });
      try {
        port.postMessage({ ...msg, reqId });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(reqId);
        reject(err);
      }
    });
  }
}
