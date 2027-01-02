import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const create = (setup: string, parameters: string, body: string, claim: string) =>
  `${setup}
export const run = (${parameters}): any => { ${body} };
TLA.contract(run, ({ args, exit }) => ${claim});`;

const FRESH = "const odd: any = function () {};";
const IS_APART = "!exit.ok || exit.value === false";
const ODD =
  'class Odd { static [Symbol.hasInstance](value: unknown) { return typeof value === "object"; } }';

describe("contracts on an instanceof of a caller's value", () => {
  it.each([
    ["a field of the argument", "held: { note: unknown }", "return held.note instanceof odd;"],
    [
      "a field of a generic type",
      "held: { note: unknown }",
      "return (held.note as any) instanceof odd;",
    ],
    ["the argument", "note: unknown", "return note instanceof odd;"],
  ])(
    "knows that %s isn't an instance of a function that the call made",
    (_title, parameters, body) => {
      expect(isProved(create("", parameters, `${FRESH} ${body}`, IS_APART))).toBe(true);
    },
  );

  it.each([
    [
      "the caller gets an instance",
      "held: { note: unknown }, go: (one: unknown) => void",
      "go(new odd());",
      "(() => { const held: any = {}; return [held, (one: any) => { held.note = one; }]; })()",
    ],
    [
      "the caller gets the prototype",
      "held: { note: unknown }, go: (one: unknown) => void",
      "go(odd.prototype);",
      "(() => { const held: any = {}; return [held, (one: any) => { held.note = Object.create(one); }]; })()",
    ],
    [
      "an argument gets an instance",
      "held: { note: unknown }, other: { note: unknown }",
      "other.note = new odd();",
      "(() => { const both = { note: 1 }; return [both, both]; })()",
    ],
    [
      "the caller's object is the prototype",
      "held: { note: unknown; proto: object }",
      "odd.prototype = held.proto;",
      "(() => { const proto = {}; return [{ note: Object.create(proto), proto }]; })()",
    ],
    [
      "a built-in is the prototype",
      "held: { note: unknown }",
      "odd.prototype = Array.prototype;",
      "[{ note: [] }]",
    ],
  ])("asks whether a field is an instance after %s", (_title, parameters, body, given) => {
    const program = create(
      "",
      parameters,
      `${FRESH} ${body} return held.note instanceof odd;`,
      IS_APART,
    );
    expect(holdsInNode(program, given)).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("asks whether a pushed instance is in the caller's list", () => {
    const body = `${FRESH} list.push(new odd()); return list[list.length - 1] instanceof odd;`;
    const program = create("", "list: unknown[]", body, IS_APART);
    expect(holdsInNode(program, "[[]]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("asks whether a value is an instance of a bound class", () => {
    const setup = "class Box { at = 1; } export const make = (): Box => new Box();";
    const body = "const Held: any = Box.bind(null); return note instanceof Held;";
    const program = create(setup, "note: unknown", body, IS_APART);
    expect(holdsInNode(program, "[new Box()]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("asks whether a value is an instance when the test is called by its name", () => {
    const setup = "class Box { at = 1; } export const make = (): Box => new Box();";
    const body = "return (Function.prototype[Symbol.hasInstance] as any).call(Box, note);";
    const program = create(setup, "note: unknown", body, IS_APART);
    expect(holdsInNode(program, "[new Box()]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("runs the test that a class declares", () => {
    const body = "return note instanceof Odd;";
    const isObject = 'exit.ok && exit.value === (typeof args[0] === "object")';
    expect(isProved(create(ODD, "note: unknown", body, isObject))).toBe(true);
    const program = create(ODD, "note: unknown", body, IS_APART);
    expect(holdsInNode(program, "[{}]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });
});

describe("contracts on a concat of a caller's object", () => {
  const OFF = "{ a: number; [Symbol.isConcatSpreadable]: false }";
  const LENGTH = "return ([] as unknown[]).concat(held.item).length;";
  const IS_ONE = "!exit.ok || exit.value === 1";

  it.each([
    ["an object", `held: { item: ${OFF} }`],
    [
      "an object with a length",
      "held: { item: { length: number; 0: number; [Symbol.isConcatSpreadable]: false } }",
    ],
    ["an object next to another", `held: { item: ${OFF}; other: { a: number } }`],
  ])("keeps the declared flag of %s in a field", (_title, parameters) => {
    expect(isProved(create("", parameters, LENGTH, IS_ONE))).toBe(true);
  });

  it.each([
    [
      "an optional flag",
      "held: { item: { a: number; [Symbol.isConcatSpreadable]?: false } }",
      "[{ item: Object.assign([1, 2], { a: 1 }) }]",
    ],
    ["no flag", "held: { item: { a: number } }", "[{ item: Object.assign([1, 2], { a: 1 }) }]"],
    [
      "a flag that is true",
      "held: { item: { length: number; [Symbol.isConcatSpreadable]: true } }",
      "[{ item: { length: 2, [Symbol.isConcatSpreadable]: true } }]",
    ],
  ])("doesn't take an object with %s for one element", (_title, parameters, given) => {
    const program = create("", parameters, LENGTH, IS_ONE);
    expect(holdsInNode(program, given)).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("uses the flag that the other argument's type declares once both are the same", () => {
    const body = "return one === two ? ([] as unknown[]).concat(one).length : 1;";
    expect(isProved(create("", `one: { a: number }, two: ${OFF}`, body, IS_ONE))).toBe(true);
  });
});

describe("TLA.modifies next to an export that the prover can't follow", () => {
  const LOAD =
    'import { readFileSync } from "node:fs";\nexport const load = (): string => readFileSync("a", "utf8");';
  const createFrame = (setup: string, parameters: string, body: string) =>
    create(setup, parameters, body, "TLA.modifies(() => [])");

  it.each([
    ["a file read", LOAD],
    [
      "a timer",
      "export const wait = () => new Promise<void>((done) => { setTimeout(done, 10); });",
    ],
    ["a fetch", 'export const load = () => fetch("http://localhost");'],
  ])("proves that a read changes nothing next to %s", (_title, setup) => {
    expect(isProved(createFrame(setup, "held: { a: number }", "return held.a;"))).toBe(true);
  });

  it.each([
    ["writes its argument", "held: { a: number }", "held.a = 1;"],
    ["runs the caller's function", "go: () => void", "go();"],
    ["reads a key that the type doesn't declare", "held: { a: number }", "void (held as any).zz;"],
    [
      "tests the caller's class",
      "note: unknown, Held: any",
      "try { void (note instanceof Held); } catch {}",
    ],
  ])("doesn't prove that a call changes nothing when it %s", (_title, parameters, body) => {
    const setup = `${LOAD}\nconst state = { count: 0 }; export const bump = (): void => { state.count += 1; };`;
    expect(isProved(createFrame(setup, parameters, body))).toBe(false);
  });
});

describe("contracts on a write to a caller's indexed object", () => {
  it("proves what a numbered key holds after it", () => {
    const body = 'names[1] = "y"; return names[1];';
    const program = create(
      "",
      "names: { [index: number]: string }",
      body,
      '!exit.ok || exit.value === "y"',
    );
    expect(isProved(program)).toBe(true);
  });
});
