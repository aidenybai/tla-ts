// test262's $262, with only the members that tla-ts can model, so that a test that reads another
// fails to type check. gc collects nothing, as a host's may. detachArrayBuffer detaches through
// ArrayBuffer.prototype.transfer, and leaves a detached buffer as it is, as DetachArrayBuffer does. A
// shared buffer, which has no transfer, throws a TypeError, as engines' hosts do. createRealm gives
// the global of a new realm, which the host's own $262 on its global makes, as Node's vm makes a new
// context, and none of the realm's other members. agent is the host's own, which atomicsHelper.js
// extends. $262 is a global property, as a host's is, so a test can declare its own.

interface Test262Agent {
  start(source: string): void;
  broadcast(buffer: SharedArrayBuffer, id?: number | bigint): void;
  getReport(): string | null;
  sleep(milliseconds: number): void;
  monotonicNow(): number;
}

interface Test262Host {
  createRealm(): typeof globalThis;
  agent: Test262Agent;
}

// oxlint-disable-next-line no-var, no-unused-vars
var $262 = ((host: Test262Host) => ({
  gc: () => {},
  detachArrayBuffer(buffer: ArrayBufferLike) {
    const arrayBuffer = buffer as ArrayBuffer;
    if (!arrayBuffer.detached) arrayBuffer.transfer();
  },
  createRealm: () => ({ global: host.createRealm() }),
  agent: host.agent,
}))((globalThis as unknown as { $262: Test262Host }).$262);
