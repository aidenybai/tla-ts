// Transport over a native library that answers each request with one direct call on this thread (no process, no handoff).
const ffi = require("node:ffi");
class InprocTransport {
  constructor(cwd) { const p = "buffer", u = "uint32"; const { functions } = ffi.dlopen(process.env.TS7_LIB, { ts_start: { arguments: [p, u], return: u }, ts_request: { arguments: [p, u, u], return: u }, ts_response_length: { arguments: [], return: u }, ts_copy_response: { arguments: [p], return: "void" } });
    this.f = functions; this.cwd = cwd; this.isStarted = false; this.buffer = Buffer.allocUnsafeSlow(1 << 16); this.lastBytesSent = 0; this.lastBytesReceived = 0; }
  setFileSystem(fs) { if (fs) throw new Error("the in-process transport has no filesystem callbacks"); }
  requestBinarySync(method, payload) {
    if (!this.isStarted) { this.isStarted = true; const cwd = Buffer.from(this.cwd); if (this.f.ts_start(cwd, cwd.length) !== 0) throw new Error("ts_start failed"); }
    const isText = typeof payload === "string"; const size = isText ? payload.length * 3 : payload.length;
    if (size + 128 > this.buffer.length) this.buffer = Buffer.allocUnsafeSlow((size + 128) * 2);
    const m = this.buffer.latin1Write(method, 0); let n = size; if (isText) n = this.buffer.utf8Write(payload, m); else this.buffer.set(payload, m);
    const kind = this.f.ts_request(this.buffer, m, n); const length = this.f.ts_response_length(); const out = Buffer.allocUnsafeSlow(length || 1); if (length > 0) this.f.ts_copy_response(out); const body = out.subarray(0, length);
    if (kind === 5) throw new Error(`TypeScript request "${method}" failed: ${body.toString("utf8")}`); return body;
  }
  requestSync(method, payload) { return this.requestBinarySync(method, payload).toString("utf8"); }
  registerCallback() {} unregisterCallback() {} close() {}
}
module.exports = { InprocTransport };
