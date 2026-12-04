import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, getExit, runCli, runNode } from "./typescript-cli-harness";

describe.each([
  {
    name: "module and channel identity",
    file: "diagnostics.mjs",
    source: `import diagnostics, { channel, hasSubscribers } from "node:diagnostics_channel";
import alternate from "diagnostics_channel";
const first = channel("__proto__");
const second = channel("__proto__");
const symbol = Symbol("__proto__");
const symbolic = channel(symbol);
const result = diagnostics === alternate && diagnostics === process.getBuiltinModule("diagnostics_channel") && first === second && symbolic === channel(symbol) && first !== symbolic && first.name === "__proto__" && symbolic.name === symbol && !hasSubscribers(undefined) && !first.hasSubscribers && !Error.isError(first) && !Array.isArray(first);
`,
  },
  {
    name: "erased type imports",
    file: "diagnostics.mts",
    source: `import { channel, type Channel } from "node:diagnostics_channel";
import type { TracingChannel } from "node:diagnostics_channel";
const diagnostic: Channel = channel("typed");
const result = diagnostic.name === "typed" && !diagnostic.hasSubscribers;
`,
  },
  {
    name: "CommonJS aliases",
    file: "diagnostics.cjs",
    source: `const diagnostics = require("node:diagnostics_channel");
const alternate = require("diagnostics_channel");
const result = diagnostics === alternate && diagnostics === process.getBuiltinModule("node:diagnostics_channel") && diagnostics.channel("shared") === alternate.channel("shared");
`,
  },
  {
    name: "subscriber snapshots and mutations",
    file: "diagnostics.mjs",
    source: `import { channel } from "node:diagnostics_channel";
const messages = [];
const diagnostic = channel("snapshots");
const third = (value, name) => messages.push("third" + value + name);
const second = (value) => messages.push("second" + value);
const first = (value) => { messages.push("first" + value); diagnostic.unsubscribe(second); diagnostic.subscribe(third); };
diagnostic.subscribe(first);
diagnostic.subscribe(second);
diagnostic.publish(1);
diagnostic.publish(2);
const result = messages.join(",") === "first1,second1,first2,third2snapshots";
`,
  },
  {
    name: "active and inactive method identities",
    file: "diagnostics.mjs",
    source: `import { channel, subscribe, unsubscribe, hasSubscribers } from "node:diagnostics_channel";
const diagnostic = channel("phases");
const publish = diagnostic.publish;
const remove = diagnostic.unsubscribe;
const listener = () => {};
const before = publish.length === 0 && remove.length === 0 && diagnostic.subscribe.length === 1;
subscribe("phases", listener);
const during = diagnostic.publish !== publish && diagnostic.publish.length === 1 && diagnostic.unsubscribe !== remove && diagnostic.hasSubscribers && hasSubscribers("phases");
const removed = unsubscribe("phases", listener);
const result = before && during && removed && diagnostic.publish === publish && diagnostic.unsubscribe === remove && !hasSubscribers("phases") && !unsubscribe("phases", listener);
`,
  },
  {
    name: "unrelated inherited array indices",
    file: "diagnostics.mjs",
    source: `import { channel } from "node:diagnostics_channel";
const diagnostic = channel("unrelated-index");
const listener = () => {};
let writes = 0;
Object.defineProperty(Array.prototype, "100", { configurable: true, set() { writes++; } });
diagnostic.subscribe(listener);
diagnostic.unsubscribe(listener);
delete Array.prototype[100];
const result = writes === 0 && !diagnostic.hasSubscribers;
`,
  },
  {
    name: "shared tracing channels",
    file: "diagnostics.mjs",
    source: `import { tracingChannel, channel } from "node:diagnostics_channel";
const first = tracingChannel("shared-tracing");
const second = tracingChannel("shared-tracing");
const listener = () => {};
first.subscribe({ start: listener });
const during = second.hasSubscribers;
const removed = second.unsubscribe({ start: listener });
const result = first !== second && first.start === second.start && first.error === second.error && first.start === channel("tracing:shared-tracing:start") && during && removed && !first.hasSubscribers;
`,
  },
  {
    name: "synchronous tracing results and errors",
    file: "diagnostics.mjs",
    source: `import { tracingChannel } from "node:diagnostics_channel";
const tracing = tracingChannel("synchronous");
const events = [];
tracing.subscribe({ start: () => events.push("start"), end: () => events.push("end"), error: () => events.push("error") });
const context = {};
const returned = tracing.traceSync(function (value) { return this.base + value; }, context, { base: 2 }, 3);
let caught;
try { tracing.traceSync(() => { throw "failed"; }, context); } catch (error) { caught = error; }
const result = returned === 5 && context.result === 5 && context.error === "failed" && caught === "failed" && events.join(",") === "start,end,start,error,end";
`,
  },
  {
    name: "a call window that starts without subscribers",
    file: "diagnostics.mjs",
    source: `import { tracingChannel } from "node:diagnostics_channel";
const tracing = tracingChannel("late-subscriber");
let ends = 0;
tracing.asyncStart.subscribe(() => {});
const value = tracing.traceSync(() => { tracing.end.subscribe(() => { ends++; }); return 2; });
const result = value === 2 && ends === 0;
`,
  },
  {
    name: "fulfilled promise tracing",
    file: "diagnostics.mjs",
    source: `import { tracingChannel } from "node:diagnostics_channel";
const tracing = tracingChannel("fulfilled");
const events = [];
tracing.subscribe({ start: () => events.push("start"), end: () => events.push("end"), asyncStart: () => events.push("asyncStart"), asyncEnd: () => events.push("asyncEnd") });
const context = {};
const original = Promise.resolve(3);
const promise = tracing.tracePromise(() => original, context);
const value = await promise;
const result = promise !== original && value === 3 && context.result === 3 && events.join(",") === "start,end,asyncStart,asyncEnd";
`,
  },
  {
    name: "rejected promise tracing",
    file: "diagnostics.mjs",
    source: `import { tracingChannel } from "node:diagnostics_channel";
const tracing = tracingChannel("rejected");
const events = [];
tracing.subscribe({ start: () => events.push("start"), end: () => events.push("end"), error: () => events.push("error"), asyncStart: () => events.push("asyncStart"), asyncEnd: () => events.push("asyncEnd") });
const context = {};
let caught;
try { await tracing.tracePromise(() => Promise.reject("failed"), context); } catch (error) { caught = error; }
const result = context.error === "failed" && caught === "failed" && events.join(",") === "start,end,error,asyncStart,asyncEnd";
`,
  },
  {
    name: "tracing without subscribers",
    file: "diagnostics.mjs",
    source: `import { tracingChannel } from "node:diagnostics_channel";
const tracing = tracingChannel("unsubscribed");
const context = {};
const original = Promise.resolve(4);
const promise = tracing.tracePromise(() => original, context);
const synchronous = tracing.traceSync(() => 2, context);
const value = await promise;
const result = original === promise && value === 4 && synchronous === 2 && !("result" in context);
`,
  },
])("Node diagnostics_channel $name", (fixture) => {
  it("matches Node", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, fixture.file),
      `${fixture.source}if (!result) throw new Error("diagnostics");\n`,
    );
    expect(runNode(directory, fixture.file).status).toBe(0);
    expect(getExit(runCli(directory, [fixture.file]))).toEqual([0, ""]);
  });

  it("rejects another result", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, fixture.file),
      `${fixture.source}if (result) throw new Error("diagnostics");\n`,
    );
    const native = runNode(directory, fixture.file);
    expect(native.status).toBe(1);
    expect(getExit(runCli(directory, [fixture.file]))).toEqual(getExit(native));
  });
});

describe.each([
  { limit: 2, exit: 11 },
  { limit: 1, exit: 12 },
])("diagnostics_channel model state with limit $limit", (fixture) => {
  it("keeps channel callbacks across model steps", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "counter.mjs"),
      `import { channel, subscribe } from "node:diagnostics_channel";
let count = 0;
subscribe("counter", () => { count++; });
export function step() { if (count < 2) channel("counter").publish(); }
export function valid() { return count <= ${fixture.limit}; }
`,
    );
    writeFileSync(
      join(directory, "native.mjs"),
      `import { step, valid } from "./counter.mjs"; step(); step(); if (valid() !== ${fixture.limit === 2}) throw new Error("counter");\n`,
    );
    expect(runNode(directory, "native.mjs").status).toBe(0);
    const result = runCli(directory, ["-checkDeadlock", "counter.mjs"]);
    expect(result.status).toBe(fixture.exit);
    expect(result.stdout).toContain("3 distinct states found");
  });
});

it("stops where a model step leaves a channel held only weakly", () => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "weak.mjs"),
    `import { channel } from "node:diagnostics_channel";
let count = 0;
export function step() { if (count < 2) { channel("weak"); count++; } }
export function valid() { return count <= 2; }
`,
  );
  const result = runCli(directory, ["weak.mjs"]);
  expect(result.status).not.toBe(0);
  expect(`${result.stdout}\n${result.stderr}`).toContain(
    "a WeakRef whose target nothing else reaches",
  );
});

describe.each([
  {
    name: "first subscriber",
    prototype: "Array.prototype",
    index: 0,
    count: 0,
    operation: "diagnostic.subscribe(listener);",
  },
  {
    name: "later subscriber",
    prototype: "Array.prototype",
    index: 2,
    count: 2,
    operation: "diagnostic.subscribe(listener);",
  },
  {
    name: "object prototype subscriber",
    prototype: "Object.prototype",
    index: 1,
    count: 1,
    operation: "diagnostic.subscribe(listener);",
  },
  {
    name: "first unsubscribe destination",
    prototype: "Array.prototype",
    index: 0,
    count: 2,
    operation: "diagnostic.unsubscribe(listener);",
  },
  {
    name: "later unsubscribe destination",
    prototype: "Array.prototype",
    index: 2,
    count: 4,
    operation: "diagnostic.unsubscribe(listener);",
  },
  {
    name: "object prototype unsubscribe",
    prototype: "Object.prototype",
    index: 1,
    count: 3,
    operation: "diagnostic.unsubscribe(listener);",
  },
])("inherited array setter for $name", (fixture) => {
  it("stops before skipping an inherited setter", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "diagnostics.cjs"),
      `const { channel } = require("node:diagnostics_channel");
const diagnostic = channel("inherited-setter");
const listener = () => {};
for (let index = 0; index < ${fixture.count}; index++) diagnostic.subscribe(listener);
let writes = 0;
Object.defineProperty(${fixture.prototype}, "${fixture.index}", { configurable: true, set() { writes++; } });
${fixture.operation}
delete ${fixture.prototype}[${fixture.index}];
if (writes !== 0) throw new Error("inherited setter ran");
`,
    );
    expect(runNode(directory, "diagnostics.cjs").status).toBe(1);
    const result = runCli(directory, ["diagnostics.cjs"]);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toContain(
      "tla-ts can't run the host's diagnostics_channel array prototype",
    );
  });
});

describe.each([
  {
    name: "nonwritable inherited indices",
    source: `diagnostic.subscribe(listener);
Object.defineProperty(Object.prototype, "1", { configurable: true, value: 0, writable: false });
let caught = false;
try { diagnostic.subscribe(listener); } catch (error) { caught = true; }
delete Object.prototype[1];
if (caught) throw new Error("nonwritable index");`,
  },
  {
    name: "custom array prototype chains",
    source: `const inherited = Object.create(Object.prototype);
let writes = 0;
Object.defineProperty(inherited, "0", { configurable: true, set() { writes++; } });
Object.setPrototypeOf(Array.prototype, inherited);
diagnostic.subscribe(listener);
Object.setPrototypeOf(Array.prototype, Object.prototype);
if (writes !== 0) throw new Error("custom prototype setter");`,
  },
  {
    name: "changes inside a published subscriber",
    source: `let writes = 0;
diagnostic.subscribe(() => {
  Object.defineProperty(Array.prototype, "1", { configurable: true, set() { writes++; } });
  diagnostic.subscribe(listener);
  delete Array.prototype[1];
});
diagnostic.publish();
if (writes !== 0) throw new Error("published prototype setter");`,
  },
])("inherited array properties with $name", (fixture) => {
  it("reports unsupported behavior instead of skipping prototype effects", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "diagnostics.cjs"),
      `const { channel } = require("node:diagnostics_channel");
const diagnostic = channel("inherited-property");
const listener = () => {};
${fixture.source}
`,
    );
    expect(runNode(directory, "diagnostics.cjs").status).toBe(1);
    const result = runCli(directory, ["diagnostics.cjs"]);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toContain(
      "tla-ts can't run the host's diagnostics_channel array prototype",
    );
  });
});

describe.each([
  ["channel reflection", 'Object.getPrototypeOf(channel("reflection"));'],
  ["native instrumentation", 'channel("console.log").subscribe(() => {});'],
  ["channel store binding", 'channel("stores").bindStore({});'],
  ["factory construction", 'try { new channel("constructed"); } catch (error) {}'],
  [
    "non-callable tracing callbacks",
    'try { process.getBuiltinModule("diagnostics_channel").tracingChannel("invalid-callback").traceSync(1); } catch (error) {}',
  ],
  [
    "primitive tracing contexts",
    'const tracing = process.getBuiltinModule("diagnostics_channel").tracingChannel("primitive-context"); tracing.start.subscribe(() => {}); try { tracing.traceSync(() => 0, null); } catch (error) {}',
  ],
  [
    "array species hooks",
    'Object.defineProperty(Array, Symbol.species, { get() { return Array; } }); channel("species").subscribe(() => {});',
  ],
  [
    "tracing handler getters that mutate array prototypes",
    'const tracing = process.getBuiltinModule("diagnostics_channel").tracingChannel("handler-getter"); tracing.subscribe({ get start() { Object.defineProperty(Array.prototype, "0", { configurable: true, set() {} }); return () => {}; } });',
  ],
])("unsupported diagnostics_channel %s", (_name, source) => {
  it("reports unsupported behavior", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "diagnostics.mjs"),
      `import { channel } from "node:diagnostics_channel";\n${source}\n`,
    );
    const result = runCli(directory, ["diagnostics.mjs"]);
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}\n${result.stderr}`).toContain(
      "tla-ts can't run the host's diagnostics_channel",
    );
  });
});

it("stops where Node exposes a diagnostics function's source", () => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "source.mjs"),
    'import { channel } from "node:diagnostics_channel";\nFunction.prototype.toString.call(channel);\n',
  );
  expect(runNode(directory, "source.mjs").status).toBe(0);
  const result = runCli(directory, ["source.mjs"]);
  expect(result.status).not.toBe(0);
  expect(`${result.stdout}\n${result.stderr}`).toContain(
    "tla-ts can't give the source text of the host's function",
  );
});

it("checks every import clause for unmodeled diagnostics names", () => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "imports.mjs"),
    'import { Channel } from "node:diagnostics_channel";\nimport { channel } from "node:diagnostics_channel";\n',
  );
  expect(runNode(directory, "imports.mjs").status).toBe(0);
  const result = runCli(directory, ["imports.mjs"]);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("tla-ts can't import Channel of node:diagnostics_channel");
});

it("loads the builtin after the program replaces global process", () => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "channel.mjs"),
    'import diagnostics, { channel } from "node:diagnostics_channel";\nexport const result = diagnostics.channel === channel && channel("trusted").name === "trusted";\n',
  );
  writeFileSync(
    join(directory, "entry.mjs"),
    `Object.defineProperty(globalThis, "process", { value: { getBuiltinModule() { throw new Error("replacement"); } }, configurable: true });
if (!(await import("./channel.mjs")).result) throw new Error("builtin");
`,
  );
  expect(runNode(directory, "entry.mjs").status).toBe(0);
  expect(getExit(runCli(directory, ["entry.mjs"]))).toEqual([0, ""]);
});

it.each([true, false])(
  "calls trace handlers named only in subscriptions with matching=%s",
  (isMatching) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "trace.mjs"),
      `import { tracingChannel } from "node:diagnostics_channel";
const tracing = tracingChannel("handlers");
let events = "";
tracing.subscribe({
  start() { events += "1"; },
  end() { events += "2"; },
  asyncStart() { events += "3"; },
  asyncEnd: () => { events += "4"; },
  error() { events += "5"; },
});
tracing.traceSync(() => {});
await tracing.tracePromise(async () => {});
try { tracing.traceSync(() => { throw "failed"; }); } catch (error) {
  if (error !== "failed") throw error;
}
if ((events === "121234152") !== ${isMatching}) throw new Error("handlers: " + events);
`,
    );
    const native = runNode(directory, "trace.mjs");
    expect(native.status).toBe(isMatching ? 0 : 1);
    expect(getExit(runCli(directory, ["trace.mjs"]))).toEqual(getExit(native));
  },
);

it.each([
  [
    "subscriber",
    `const publisher = channel("exit-subscriber");
publisher.subscribe(exit);
publisher.subscribe(unreachable);
publisher.publish();`,
  ],
  [
    "traceSync callback",
    `const tracing = tracingChannel("exit-sync");
tracing.subscribe({start() {}, error: unreachable, end: unreachable});
tracing.traceSync(exit, Object.freeze({}));`,
  ],
  [
    "tracePromise callback",
    `const tracing = tracingChannel("exit-promise");
tracing.subscribe({start() {}, error: unreachable, end: unreachable});
await tracing.tracePromise(exit, Object.freeze({}));`,
  ],
])("preserves process.exit inside a diagnostics %s", (_description, source) => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "exit.mjs"),
    `import { channel, tracingChannel } from "node:diagnostics_channel";
const exit = () => process.exit(0);
const unreachable = () => { throw new Error("ran after exit"); };
${source}
unreachable();
`,
  );
  expect(runNode(directory, "exit.mjs").status).toBe(0);
  expect(getExit(runCli(directory, ["exit.mjs"]))).toEqual([0, ""]);
});

it("stops when a cached inactive subscribe resets an active channel", () => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "cached.mjs"),
    `import { channel } from "node:diagnostics_channel";
const publisher = channel("cached");
let published = "";
const subscribe = publisher.subscribe;
publisher.subscribe(() => { published += "first"; });
Reflect.apply(subscribe, publisher, [() => { published += "second"; }]);
publisher.publish();
if (published !== "second") throw new Error(published);
`,
  );
  expect(runNode(directory, "cached.mjs").status).toBe(0);
  const result = runCli(directory, ["cached.mjs"]);
  expect(result.status).not.toBe(0);
  expect(`${result.stdout}\n${result.stderr}`).toContain(
    "tla-ts can't run the host's diagnostics_channel cached inactive subscribe",
  );
});

it("allows a cached active publish on a channel that is now inactive", () => {
  const directory = copyFixtures("passing");
  writeFileSync(
    join(directory, "cached.mjs"),
    `import { channel } from "node:diagnostics_channel";
const publisher = channel("cached");
const subscriber = () => { throw new Error("inactive subscriber"); };
publisher.subscribe(subscriber);
const publish = publisher.publish;
publisher.unsubscribe(subscriber);
Reflect.apply(publish, publisher, []);
`,
  );
  expect(runNode(directory, "cached.mjs").status).toBe(0);
  expect(getExit(runCli(directory, ["cached.mjs"]))).toEqual([0, ""]);
});

it.each(["diagnostics_channel", "node:diagnostics_channel"])(
  "stops before exposing the partial dynamic namespace of %s",
  (name) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "namespace.mjs"),
      `import { channel } from ${JSON.stringify(name)};
const namespace = await import(String(${JSON.stringify(name)}));
if ("module.exports" in namespace || typeof namespace.boundedChannel !== "function" || namespace.channel !== channel) throw new Error("namespace");
`,
    );
    expect(runNode(directory, "namespace.mjs").status).toBe(0);
    const checked = runCli(directory, ["namespace.mjs"]);
    expect(checked.status).not.toBe(0);
    expect(checked.status).not.toBe(1);
    expect(`${checked.stdout}\n${checked.stderr}`).toContain(
      "tla-ts can't run the host's diagnostics_channel namespace",
    );
  },
);
