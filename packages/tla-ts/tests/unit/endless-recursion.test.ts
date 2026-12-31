import { runInNewContext } from "node:vm";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { CHECK_STACK_MB } from "../../src/worker";
import { createStepEngineHarness } from "./step-engine-harness";

const harness = createStepEngineHarness(undefined, undefined, undefined, undefined, CHECK_STACK_MB);

const THREW = "the script threw an exception";
const CAUGHT =
  "catch (error) { return [error.name, error.message, error instanceof RangeError].join(); }";
const OVERFLOW = "RangeError,Maximum call stack size exceeded,true";

const getSource = (code: string, expected: string) => `
  var getText = () => { ${code} };
  var text = String(getText());
  if (text !== ${JSON.stringify(expected)}) throw new Error("wrong: " + text);
`;

const WARM_UP_TIMEOUT_MS = 120_000;

beforeAll(
  () =>
    Promise.all((["default", "off"] as const).map((mode) => harness.checkSloppyScript("", mode))),
  WARM_UP_TIMEOUT_MS,
);

describe.each(["default", "off"] as const)("with the step engine's mode %s", (mode) => {
  it.each([
    ["an arrow", `const run = () => run(); try { run(); } ${CAUGHT}`],
    ["a function", `function run() { return run(); } try { run(); } ${CAUGHT}`],
    [
      "three functions",
      `const first = () => second(1), second = (value) => third(value), third = () => first(); try { first(); } ${CAUGHT}`,
    ],
    ["a getter", `const holder = { get x() { return this.x; } }; try { holder.x; } ${CAUGHT}`],
    [
      "a call after another that overflowed",
      `const run = () => run(); try { run(); } catch {} try { run(); } ${CAUGHT}`,
    ],
  ])("throws Node's RangeError in %s that calls itself forever", async (_name, code) => {
    expect(() => runInNewContext(getSource(code, OVERFLOW))).not.toThrow();
    expect(
      (await harness.checkSloppyScript(getSource(code, OVERFLOW), mode)).message,
    ).toBeUndefined();
    expect((await harness.checkSloppyScript(getSource(code, "undefined"), mode)).message).toContain(
      THREW,
    );
  });

  // Deviation from V8: its join of an array inside itself is empty, where the standard's never ends.
  it("throws a RangeError in the join of an array that holds itself, unlike V8", async () => {
    const code = `const list = [1]; list.push(list); try { return String(list); } ${CAUGHT}`;
    expect(() => runInNewContext(getSource(code, "1,"))).not.toThrow();
    expect(
      (await harness.checkSloppyScript(getSource(code, OVERFLOW), mode)).message,
    ).toBeUndefined();
    expect((await harness.checkSloppyScript(getSource(code, "1,"), mode)).message).toContain(THREW);
  });

  it.each([
    [
      "a catch",
      "const run = () => { try { return run(); } catch { return 1; } }; return run();",
      "1",
    ],
    [
      "a finally",
      "let mark = 0; const run = () => { try { return run(); } finally { mark = 1; } }; try { run(); } catch { return mark; }",
      "1",
    ],
    [
      "an iterator's return",
      `const step = { done: false };
       const iterator = { [Symbol.iterator]: () => iterator, next: () => step, return: () => run() };
       const run = () => { for (const value of iterator) throw "own"; };
       try { run(); } catch (error) { return error; }`,
      "own",
    ],
  ])("stops where %s runs as the recursion ends", async (_name, code, expected) => {
    expect(() => runInNewContext(getSource(code, expected))).not.toThrow();
    expect((await harness.checkSloppyScript(getSource(code, OVERFLOW), mode)).message).toContain(
      "can't tell how this endless recursion ends",
    );
  });
});

it.each([
  [
    "whose argument counts down",
    "const run = (count) => (count === 0 ? 0 : 1 + run(count - 1)); return run(150);",
  ],
  [
    "that a variable ends",
    "let count = 0; const run = () => (count++ < 150 ? run() : count - 1); return run();",
  ],
  [
    "that a property ends",
    "const holder = { count: 0 }; const run = () => (holder.count++ < 150 ? run() : holder.count - 1); return run();",
  ],
])("runs a recursion %s to its end", async (_name, code) => {
  expect(() => runInNewContext(getSource(code, "150"))).not.toThrow();
  expect(
    (await harness.checkSloppyScript(getSource(code, "150"), "default")).message,
  ).toBeUndefined();
  expect((await harness.checkSloppyScript(getSource(code, OVERFLOW), "default")).message).toContain(
    THREW,
  );
});
