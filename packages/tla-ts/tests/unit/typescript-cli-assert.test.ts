import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, getExit, isViolatedInNode, runCli, runNode } from "./typescript-cli-harness";

describe("the CLI with Node assertions", () => {
  it.each([true, false])("preserves assert.equal coercion with matching=%s", (isMatching) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "compare.mjs"),
      `import assert, { equal } from "node:assert";
import strict from "node:assert/strict";
let conversions = 0;
const actual = { valueOf() { conversions++; return 1; } };
equal(actual, "1");
equal(NaN, NaN);
equal(null, undefined);
equal(-0, 0);
try { equal({ valueOf() { throw 7; } }, 1); throw 8; } catch (error) {
  if (error !== 7) throw error;
}
const matched = conversions === 1 && equal === assert.equal && equal !== strict.equal && equal.name === "equal" && equal.length === 2;
if (matched !== ${isMatching}) throw new Error("equal coercion");
`,
    );
    const native = runNode(directory, "compare.mjs");
    expect(native.status).toBe(isMatching ? 0 : 1);
    expect(getExit(runCli(directory, ["compare.mjs"]))).toEqual(getExit(native));
  });

  it.each([
    { name: "assert", isStrict: false },
    { name: "node:assert", isStrict: false },
    { name: "assert/strict", isStrict: true },
    { name: "node:assert/strict", isStrict: true },
  ])("loads $name with CommonJS identities and metadata", (module) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.cjs"),
      `const assert = require(${JSON.stringify(module.name)});\nconst regular = require("node:assert");\nconst strict = require("assert/strict");\nif (assert.name !== ${JSON.stringify(module.isStrict ? "strict" : "assert")} || assert.length !== 0) throw new Error("metadata");\nif (assert.ok.name !== "ok" || assert.ok.length !== 0 || assert.strictEqual.name !== "strictEqual" || assert.strictEqual.length !== 2) throw new Error("method metadata");\nif (assert === assert.ok || assert.ok !== regular.ok || assert.strict !== strict || strict.strict !== strict || strict.strictEqual !== regular.strictEqual || strict.equal !== regular.strictEqual) throw new Error("identity");\nassert(true); assert.ok("yes"); assert.strictEqual(NaN, NaN); strict.equal(1, 1);\n`,
    );
    const native = runNode(directory, "assert.cjs");
    expect(native.status).toBe(0);
    expect(getExit(runCli(directory, ["assert.cjs"]))).toEqual(getExit(native));
  });

  it.each(["assert", "node:assert", "assert/strict", "node:assert/strict"])(
    "loads default and named exports of %s",
    (name) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "assert.mjs"),
        `import assert, { ok, strictEqual, strict } from ${JSON.stringify(name)};\nif (assert.ok !== ok || assert.strictEqual !== strictEqual || assert.strict !== strict) throw new Error("exports");\nassert(true); ok({}); strictEqual("value", "value");\n`,
      );
      const native = runNode(directory, "assert.mjs");
      expect(native.status).toBe(0);
      expect(getExit(runCli(directory, ["assert.mjs"]))).toEqual(getExit(native));
    },
  );

  it("loads a reexport of strict equal", () => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "reexport.mjs"), 'export { equal } from "node:assert/strict";\n');
    writeFileSync(
      join(directory, "assert.mjs"),
      'import { equal } from "./reexport.mjs";\nequal(1n, 1n);\n',
    );
    const native = runNode(directory, "assert.mjs");
    expect(native.status).toBe(0);
    expect(getExit(runCli(directory, ["assert.mjs"]))).toEqual(getExit(native));
  });

  it.each([
    { prototype: "Function.prototype", name: "ok" },
    { prototype: "Function.prototype", name: "AssertionError" },
    { prototype: "Object.prototype", name: "ok" },
    { prototype: "Object.prototype", name: "Assert" },
  ])("stops at an inherited $prototype.$name setter during initialization", (property) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.cjs"),
      `let count = 0;\nconst prototype = ${property.prototype};\nconst name = ${JSON.stringify(property.name)};\nObject.defineProperty(prototype, name, { set() { count++; }, configurable: true });\nrequire("node:assert");\ndelete prototype[name];\nif (count !== 0) throw new Error("native setter");\n`,
    );
    expect(runNode(directory, "assert.cjs").status).toBe(1);
    const checked = runCli(directory, ["assert.cjs"]);
    expect(checked.status).not.toBe(0);
    expect(checked.status).not.toBe(1);
    expect(`${checked.stdout}\n${checked.stderr}`).toContain(
      "tla-ts can't run the host's assert prototype initialization",
    );
  });

  it("retains initialized assertions after an inherited setter is installed", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.cjs"),
      'const assert = require("node:assert");\nlet count = 0;\nObject.defineProperty(Function.prototype, "ok", { set() { count++; }, configurable: true });\nassert.ok(true);\nassert.strict.ok(true);\nconst cached = require("assert");\ndelete Function.prototype.ok;\nif (count !== 0 || cached !== assert) throw new Error("cached assertion");\n',
    );
    const native = runNode(directory, "assert.cjs");
    expect(native.status).toBe(0);
    expect(getExit(runCli(directory, ["assert.cjs"]))).toEqual(getExit(native));
  });

  it.each([
    "assert(true); assert.ok(1); assert.ok(-1); assert.ok(Infinity); assert.ok(1n); assert.ok(Symbol());",
    "const value = new Boolean(false); assert(value); assert.ok(value);",
    'assert.ok("yes"); assert.ok({}); assert.ok([]); assert.ok(() => {});',
    'let count = 0; const message = () => { count++; throw new Error("message"); }; assert(true, message); assert.ok(true, message); assert.strictEqual(1, 1, message); if (count !== 0) throw new Error("message was called");',
    'const message = { toString() { throw new Error("coercion"); } }; assert(true, message); assert.strictEqual(1, 1, message); assert.ok(true, new Error("ignored"));',
    'const value = {}; if (assert.strictEqual(value, value) !== undefined || assert.ok(value) !== undefined || assert(true) !== undefined) throw new Error("return");',
    'for (const fn of [assert, assert.ok, assert.strict, assert.strictEqual]) { if (Object.getPrototypeOf(fn) !== Function.prototype) throw new Error("prototype"); for (const name of ["name", "length"]) { const descriptor = Object.getOwnPropertyDescriptor(fn, name); if (descriptor.value !== fn[name] || descriptor.writable || descriptor.enumerable || !descriptor.configurable) throw new Error("descriptor"); } }',
    'const receiver = new Proxy({}, { get() { throw new Error("receiver"); } }); assert.call(receiver, true); assert.ok.apply(receiver, [true]); assert.strictEqual.bind(receiver, NaN)(NaN); Reflect.apply(assert.strictEqual, receiver, [-0, -0]); Function.prototype.call.call(assert.ok, receiver, "yes");',
    'if (process.getBuiltinModule("assert") !== assert || process.getBuiltinModule("assert/strict") !== assert.strict) throw new Error("builtin identity");',
  ])("matches successful assertion behavior: %s", (body) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.cjs"),
      `const assert = require("node:assert");\n${body}\n`,
    );
    const native = runNode(directory, "assert.cjs");
    expect(native.status).toBe(0);
    expect(getExit(runCli(directory, ["assert.cjs"]))).toEqual(getExit(native));
  });

  it.each(["call", "apply", "bind"])("preserves the receiver of an inherited %s getter", (name) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.cjs"),
      `const assert = require("node:assert");\nconst name = ${JSON.stringify(name)};\nconst descriptor = Object.getOwnPropertyDescriptor(Function.prototype, name);\nObject.defineProperty(Function.prototype, name, { get() { return this; }, configurable: true });\nconst receiver = {};\nconst own = assert[name];\nconst borrowed = Reflect.get(assert, name, receiver);\nObject.defineProperty(Function.prototype, name, descriptor);\nif (own !== assert || borrowed !== receiver) throw new Error("receiver");\n`,
    );
    const native = runNode(directory, "assert.cjs");
    expect(native.status).toBe(0);
    expect(getExit(runCli(directory, ["assert.cjs"]))).toEqual(getExit(native));
  });

  it.each(["assert", "assert.ok", "assert.strict", "assert.strictEqual"])(
    "stops at the native source text of %s",
    (expression) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "assert.cjs"),
        `const assert = require("node:assert");\nvoid Function.prototype.toString.call(${expression});\n`,
      );
      expect(runNode(directory, "assert.cjs").status).toBe(0);
      const checked = runCli(directory, ["assert.cjs"]);
      expect(checked.status).not.toBe(0);
      expect(checked.status).not.toBe(1);
      expect(`${checked.stdout}\n${checked.stderr}`).toContain(
        "tla-ts can't give the source text of the host's function",
      );
    },
  );

  it.each([
    "assert(false);",
    "assert();",
    'assert.ok(0, "explicit message");',
    'assert.ok("", new Error("explicit error"));',
    'assert.ok(null, () => "generated message");',
    "assert.ok(undefined);",
    "assert.ok(0n);",
    "assert.ok(NaN);",
    'assert.equal(1, "2");',
    'assert.strict.equal(1, "1");',
    "assert.strictEqual(0, -0);",
    "assert.strictEqual({}, {});",
    'assert.strictEqual(1, "1", "explicit message");',
  ])("stops at an assertion failure: %s", (body) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.cjs"),
      `const assert = require("node:assert");\n${body}\n`,
    );
    expect(runNode(directory, "assert.cjs").status).toBe(1);
    const checked = runCli(directory, ["assert.cjs"]);
    expect(checked.status).not.toBe(0);
    expect(checked.status).not.toBe(1);
    expect(`${checked.stdout}\n${checked.stderr}`).toContain(
      "tla-ts can't run the host's assertion failure",
    );
  });

  it.each(["assert.strictEqual();", "assert.strictEqual(undefined);"])(
    "stops at missing strictEqual arguments: %s",
    (body) => {
      const directory = copyFixtures("passing");
      writeFileSync(join(directory, "assert.cjs"), `const assert = require("assert");\n${body}\n`);
      expect(runNode(directory, "assert.cjs").status).toBe(1);
      const checked = runCli(directory, ["assert.cjs"]);
      expect(checked.status).not.toBe(0);
      expect(checked.status).not.toBe(1);
      expect(`${checked.stdout}\n${checked.stderr}`).toContain(
        "tla-ts can't run the host's assert.strictEqual arguments",
      );
    },
  );

  it.each([
    "void assert.deepEqual;",
    "void assert.AssertionError;",
    "void assert.fail;",
    "void assert.unknown;",
    "void assert.prototype;",
    "void assert.ok.prototype;",
    "Object.keys(assert);",
    'Object.getOwnPropertyDescriptor(assert, "ok");',
    '"ok" in assert;',
    "assert.ok = () => {};",
    "delete assert.ok;",
    'Object.defineProperty(assert, "name", { value: "other" });',
    "Object.preventExtensions(assert);",
    "new assert(true);",
    "new assert.ok(true);",
    "new assert.strictEqual(1, 1);",
  ])("stops at an unmodeled assertion operation: %s", (body) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.cjs"),
      `const assert = require("node:assert");\n${body}\n`,
    );
    expect(runNode(directory, "assert.cjs").status).toBe(0);
    const checked = runCli(directory, ["assert.cjs"]);
    expect(checked.status).not.toBe(0);
    expect(checked.status).not.toBe(1);
    expect(`${checked.stdout}\n${checked.stderr}`).toContain("tla-ts can't run the host's assert");
  });

  it.each([
    'import * as assert from "node:assert";\n',
    'import { deepEqual } from "node:assert";\n',
    'import { fail } from "assert/strict";\n',
  ])("rejects unmodeled assertion imports: %s", (source) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "assert.mjs"), source);
    expect(runNode(directory, "assert.mjs").status).toBe(0);
    const checked = runCli(directory, ["assert.mjs"]);
    expect(checked.status).not.toBe(0);
    expect(checked.status).not.toBe(1);
    expect(`${checked.stdout}\n${checked.stderr}`).toContain("tla-ts can't import");
  });

  it.each(["node:assert", "assert/strict"])(
    "stops before exposing the partial dynamic namespace of %s",
    (name) => {
      const directory = copyFixtures("passing");
      writeFileSync(
        join(directory, "namespace.mjs"),
        `import { strictEqual } from ${JSON.stringify(name)};
const namespace = await import(String(${JSON.stringify(name)}));
if (namespace.strictEqual !== strictEqual || typeof namespace.AssertionError !== "function") throw new Error("namespace");
`,
      );
      expect(runNode(directory, "namespace.mjs").status).toBe(0);
      const checked = runCli(directory, ["namespace.mjs"]);
      expect(checked.status).not.toBe(0);
      expect(`${checked.stdout}\n${checked.stderr}`).toContain(
        "tla-ts can't run the host's assert namespace",
      );
    },
  );

  it("keeps assertion functions while exploring model states", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.mjs"),
      'import assert from "node:assert/strict";\nlet count = 0;\nexport function step() { assert.ok(count >= 0); assert.strictEqual(count, count); count++; }\nexport function valid() { return count < 2; }\n',
    );
    const checked = runCli(directory, ["-frame", "assert.mjs"]);
    expect(checked.status).toBe(12);
    expect(isViolatedInNode(directory, "assert.mjs", 2, checked.stdout)).toBe("true");
  });

  it("loads assertions after replacing the global process", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "assert.mjs"),
      'Object.defineProperty(globalThis, "process", { value: { getBuiltinModule() { throw new Error("replacement"); } }, configurable: true });\nawait import("./uses-assert.mjs");\n',
    );
    writeFileSync(
      join(directory, "uses-assert.mjs"),
      'import assert from "node:assert";\nassert(true);\n',
    );
    const native = runNode(directory, "assert.mjs");
    expect(native.status).toBe(0);
    expect(getExit(runCli(directory, ["assert.mjs"]))).toEqual(getExit(native));
  });
});
