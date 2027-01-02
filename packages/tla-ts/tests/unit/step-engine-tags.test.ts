import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";

const checkModel = createStepEngineHarness().checkModel;

const SETUP = `const getTag = (value) => {
  try {
    return Object.prototype.toString.call(value);
  } catch (error) {
    return error.name;
  }
};
class Base {}
class Child extends Base { count = 1; }
class Named extends Base { get [Symbol.toStringTag]() { return "Getter"; } }
class Keyed extends Map {}
function Made() {}
function getArguments() { return arguments; }
let reads = 0;
const counted = { get [Symbol.toStringTag]() { reads += 1; return "Read" + reads; } };
const failing = { get [Symbol.toStringTag]() { throw new RangeError("no"); } };
const dropped = { [Symbol.toStringTag]: "Dropped" };
delete dropped[Symbol.toStringTag];
const frozen = Object.freeze({ count: 1 });
const revoked = Proxy.revocable({}, {});
revoked.revoke();
`;

const UNTAGGED = [
  "{}",
  "new Base()",
  "new Child()",
  "new Made()",
  "Child.prototype",
  "Object.create(null)",
  "Object.create(Object.create(null))",
  "Object.prototype",
  "frozen",
  `{ "Symbol.toStringTag": "text", [Symbol("Symbol.toStringTag")]: "other" }`,
  "dropped",
];

const OTHERS = [
  "{ [Symbol.toStringTag]: 'Own' }",
  "{ [Symbol.toStringTag]: 5 }",
  "{ [Symbol.toStringTag]: undefined }",
  "Object.create({ [Symbol.toStringTag]: 'Inherited' })",
  "Object.create({ [Symbol.toStringTag]: null })",
  "new Named()",
  "Object.create(new Named())",
  "counted",
  "failing",
  "[1]",
  "Object.create([])",
  "() => 1",
  "Base",
  "new TypeError('no')",
  "new Date(0)",
  "/a/",
  "getArguments(1)",
  "Object.create(getArguments(1))",
  "new Number(1)",
  "new String('a')",
  "new Boolean(false)",
  "Object(Symbol('a'))",
  "Object(1n)",
  "Object.create(new Number(1))",
  "new Keyed()",
  "Math",
  "JSON",
  "new Proxy({}, {})",
  "new Proxy([], {})",
  "new Proxy(() => 1, {})",
  "new Proxy({}, { get: () => 'Trapped' })",
  "Object.create(new Proxy({}, { get: () => 'Trapped' }))",
  "revoked.proxy",
  "Object.create(revoked.proxy)",
  "null",
  "undefined",
  "1",
  "'a'",
  "true",
  "1n",
  "Symbol('a')",
];

const getList = (values: readonly string[]) =>
  `[${values.map((value) => `(${value})`).join(", ")}].map(getTag)`;

const PATCHED = `const patched = [];
Object.prototype[Symbol.toStringTag] = "Patched";
patched.push(getTag({}), getTag(new Child()), getTag(Object.create(null)), getTag([]));
Object.prototype[Symbol.toStringTag] = 5;
patched.push(getTag({}));
delete Object.prototype[Symbol.toStringTag];
patched.push(getTag({}));
const original = Object.prototype.toString;
Object.prototype.toString = () => "mine";
patched.push(getTag({}), String({}), String(new Child()));
Object.prototype.toString = original;
patched.push(getTag({}), String({}));
return patched;`;

const readInNode = (body: string): string =>
  runInNewContext(`${SETUP}(() => { ${body} })().join()`);

describe("Object.prototype.toString", () => {
  const checkTags = (body: string, mode: "differential" | "off") =>
    checkModel(
      `// @ts-nocheck
${SETUP}
const readTags = () => { ${body} };
let isRead = false;
export const read = () => {
  if (isRead) return;
  isRead = true;
  const tags = readTags().join();
  if (tags !== ${JSON.stringify(readInNode(body))}) throw new Error("wrong: " + tags);
};
`,
      mode,
    );
  const getCrossed = (crossings: readonly [string, number][]) =>
    crossings
      .filter((entry) => entry[0].startsWith("ObjectBuiltin@"))
      .reduce((total, entry) => total + entry[1], 0);

  const checkValues = async (values: readonly string[]) => {
    const body = `return ${getList(values)};`;
    const native = await checkTags(body, "differential");
    expect(native.message).toBeUndefined();
    const interpreted = await checkTags(body, "off");
    expect(interpreted.message).toBeUndefined();
    expect(getCounts(native)).toEqual(getCounts(interpreted));
    return getCrossed(native.crossings);
  };

  it("runs natively for an object without a tag, as in Node", async () => {
    expect(await checkValues(UNTAGGED)).toBe(await checkValues([]));
  });

  it("leaves every other value to JS.tla, as in Node", async () => {
    expect(await checkValues(OTHERS)).toBeGreaterThanOrEqual(
      (await checkValues([])) + OTHERS.length,
    );
  });

  it("reads a patched Object.prototype as Node does", async () => {
    const native = await checkTags(PATCHED, "differential");
    expect(native.message).toBeUndefined();
    const interpreted = await checkTags(PATCHED, "off");
    expect(interpreted.message).toBeUndefined();
    expect(getCounts(native)).toEqual(getCounts(interpreted));
  });

  it("reads a tag that an earlier step put on a prototype", async () => {
    const source = `// @ts-nocheck
const parent = {};
const child = Object.create(parent);
let phase = 0;
export const patch = () => {
  if (phase !== 0) return;
  parent[Symbol.toStringTag] = "Patched";
  phase = 1;
};
export const isTagged = (): boolean =>
  Object.prototype.toString.call(child) === (phase === 0 ? "[object Object]" : "[object Patched]");
`;
    const native = await checkModel(source, "differential");
    expect(native.message).toBeUndefined();
    expect(native.distinct).toBe(2);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});
