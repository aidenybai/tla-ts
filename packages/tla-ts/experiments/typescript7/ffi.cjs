class FfiTransport {
  constructor(cwd) {
    const ffi = require("node:ffi"); const p = "buffer", u = "uint32";
    const { functions } = ffi.dlopen(process.env.TS7_LIB ?? `${__dirname}/../libtsc.dylib`, { ts_start: { arguments: [p, u], return: u }, ts_exchange: { arguments: [u, p, u, u], return: u }, ts_response_length: { arguments: [], return: u }, ts_copy_response: { arguments: [p], return: "void" }, ts_response_method: { arguments: [p], return: u } });
    this.f = functions; this.cwd = cwd; this.callbacks = new Map(); this.request = Buffer.allocUnsafe(1 << 16); this.name = Buffer.alloc(256); this.started = false; this.lastBytesSent = 0; this.lastBytesReceived = 0;
  }
  setFileSystem(fs) { this.fs = fs; }
  start() { if (this.started) return; this.started = true; const o = Buffer.from(JSON.stringify({ Cwd: this.cwd, Callbacks: this.config?.arguments ?? [] })); if (this.f.ts_start(o, o.length) !== 0) throw new Error("ts_start failed"); }
  exchange(kind, method, payload) {
    const m = Buffer.byteLength(method); const n = typeof payload === "string" ? Buffer.byteLength(payload) : payload.length;
    if (m + n > this.request.length) this.request = Buffer.allocUnsafe((m + n) * 2);
    this.request.write(method, 0); if (typeof payload === "string") this.request.write(payload, m); else this.request.set(payload, m);
    return this.f.ts_exchange(kind, this.request, m, n);
  }
  take() { const n = this.f.ts_response_length(); const b = Buffer.allocUnsafeSlow(n || 1); if (n) this.f.ts_copy_response(b); return b.subarray(0, n); }
  requestBinarySync(method, payload) {
    this.start(); let kind = this.exchange(1, method, payload);
    for (;;) {
      if (kind === 4) return this.take();
      if (kind === 5) throw new Error(`TypeScript request "${method}" failed: ${this.take()}`);
      const text = this.take().toString(); const name = this.name.toString("utf8", 0, this.f.ts_response_method(this.name));
      let reply, type = 2; try { reply = this.callbacks.get(name)(name, text); } catch (e) { type = 3; reply = String(e.message); }
      kind = this.exchange(type, name, reply);
    }
  }
  requestSync(method, payload) { return this.requestBinarySync(method, payload).toString("utf8"); }
  registerCallback(name, callback) { this.callbacks.set(name, callback); }
  unregisterCallback(name) { this.callbacks.delete(name); }
  close() {}
}
module.exports = { FfiTransport };
