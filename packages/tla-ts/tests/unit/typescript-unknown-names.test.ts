import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const createRun = (setup: string, body: string, value: string) => `${setup}
export const run = (): number => { ${body} };
TLA.contract(run, ({ exit }) => exit.ok && exit.value === ${value});
`;

const SWITCH = "interface Switch { isOn: boolean }";

describe("contracts on values that could share a name", () => {
  it.each([
    [
      "the same field of two objects",
      `${SWITCH}
export const flip = (from: Switch, to: Switch): void => { if (from === to) return; from.isOn = true; to.isOn = false; };
TLA.contract(flip, ({ args, post, exit }) => exit.ok && (args[0] === args[1] || (post(() => args[0].isOn) === true && post(() => args[1].isOn) === false)) && TLA.modifies(() => [args[0].isOn, args[1].isOn]));`,
      "const one = { isOn: false }; const two = { isOn: false }; flip(one, two); return one.isOn && !two.isOn ? 1 : 0;",
    ],
    [
      "a variable named result and the result",
      `let result = false;
export const flip = (): boolean => { result = true; return false; };
TLA.contract(flip, ({ post, exit }) => exit.ok && exit.value === false && post(() => result) === true && TLA.modifies(() => [result]));`,
      "const given = flip(); return result && !given ? 1 : 0;",
    ],
    [
      "a field and a key with a dot",
      `interface Switches { inner: Switch; "inner.isOn": boolean }
${SWITCH}
export const flip = (to: Switches): void => { to.inner = { isOn: true }; to["inner.isOn"] = false; };
TLA.contract(flip, ({ args, post, exit }) => exit.ok && post(() => args[0].inner.isOn) === true && post(() => args[0]["inner.isOn"]) === false && TLA.modifies(() => [args[0].inner, args[0]["inner.isOn"]]));`,
      'const own: Switches = { inner: { isOn: false }, "inner.isOn": true }; flip(own); return own.inner.isOn && !own["inner.isOn"] ? 1 : 0;',
    ],
    [
      "a repeated field and a key that ends in a number",
      `${SWITCH}
interface Numbered { "isOn 4": boolean }
export const flip = (from: Switch, other: Numbered, to: Switch): void => { if (from === to) return; from.isOn = true; other["isOn 4"] = false; to.isOn = true; };
TLA.contract(flip, ({ args, post, exit }) => exit.ok && (args[0] === args[2] || (post(() => args[1]["isOn 4"]) === false && post(() => args[2].isOn) === true)) && TLA.modifies(() => [args[0].isOn, args[1]["isOn 4"], args[2].isOn]));`,
      'const one = { isOn: false }; const two = { "isOn 4": true }; const last = { isOn: false }; flip(one, two, last); return last.isOn && !two["isOn 4"] ? 1 : 0;',
    ],
    [
      "two links to each other",
      `interface Link { next: Link | null }
export const join = (from: Link, to: Link): void => { from.next = to; to.next = from; };
TLA.contract(join, ({ args, post, exit }) => exit.ok && post(() => args[0].next) === args[1] && post(() => args[1].next) === args[0] && TLA.modifies(() => [args[0].next, args[1].next]));`,
      "const one: Link = { next: null }; const two: Link = { next: null }; join(one, two); return one.next?.next === one ? 1 : 0;",
    ],
  ])("tells %s apart after a call", (_title, setup, body) => {
    expect(holdsInNode(createRun(setup, body, "1"), "[]")).toBe(true);
    expect(isProved(createRun(setup, body, "1"))).toBe(true);
    expect(isProved(createRun(setup, body, "0"))).toBe(false);
  });

  it("settles a field that two arguments share", () => {
    const setup = `${SWITCH}
export const flip = (from: Switch, to: Switch): void => { from.isOn = true; to.isOn = false; };
TLA.contract(flip, ({ args, post, exit }) => exit.ok && post(() => args[1].isOn) === false && TLA.modifies(() => [args[0].isOn, args[1].isOn]));`;
    const body = "const own = { isOn: true }; flip(own, own); return own.isOn ? 0 : 1;";
    expect(isProved(createRun(setup, body, "1"))).toBe(true);
    expect(isProved(createRun(setup, body, "0"))).toBe(false);
  });

  it.each([
    [
      "a field and a key with a dot",
      'given: { inner: { count: number }; "inner.count": number }',
      'given.inner.count === given["inner.count"]',
      '[{ inner: { count: 1 }, "inner.count": 2 }]',
    ],
    [
      "an empty key and a key that ends in a dot",
      'given: { inner: { "": number }; "inner.": number }',
      'given.inner[""] === given["inner."]',
      '[{ inner: { "": 1 }, "inner.": 2 }]',
    ],
    [
      "two keys with a dot",
      'given: { "a.b": { c: number }; a: { "b.c": number } }',
      'given["a.b"].c === given.a["b.c"]',
      '[{ "a.b": { c: 1 }, a: { "b.c": 2 } }]',
    ],
    [
      "an element and a key with a bracket",
      'given: { pair: [number, number]; "pair[0]": number }',
      'given.pair[0] === given["pair[0]"]',
      '[{ pair: [1, 1], "pair[0]": 2 }]',
    ],
    [
      "a private field and a key like its name",
      "given: Box",
      "given.isSame()",
      "[new Box()]",
      `class Box { #size: number = 1; "#size": number = 2; isSame(): boolean { return this.#size === this["#size"]; } }`,
    ],
    [
      "an argument and what a call changes",
      "flip_1: Switch",
      "!change() && !flip_1.isOn",
      "[{ isOn: true }]",
      `${SWITCH}
export const flip = (to: Switch): void => { to.isOn = false; };
TLA.contract(flip, ({ args, post, exit }) => exit.ok && post(() => args[0].isOn) === false && TLA.modifies(() => [args[0].isOn]));
const change = () => { const own = { isOn: true }; flip(own); return own.isOn; };`,
    ],
  ])("tells %s of an argument apart", (_title, parameter, test, given, setup = "") => {
    const create = (claim: string) => `${setup}
export const run = (${parameter}): number => ${test} ? 1 : 0;
TLA.contract(run, ({ exit }) => !exit.ok || ${claim});`;
    expect(holdsInNode(create("exit.value === 1"), given)).toBe(false);
    expect(isProved(create("exit.value === 1"))).toBe(false);
    expect(isProved(create("exit.value === 1 || exit.value === 0"))).toBe(true);
  });

  it("tells the same field of two objects apart in a loop", () => {
    const create = (claim: string) => `${SWITCH}
export const run = (one: Switch, two: Switch, size: number): number => {
  one.isOn = true;
  two.isOn = false;
  for (let index = 0; index < size; index++) { one.isOn = true; two.isOn = false; }
  return one.isOn === two.isOn ? 1 : 0;
};
TLA.loopInvariant(run, ({ args }) => args[0] === args[1] || (args[0].isOn && !args[1].isOn));
TLA.contract(run, ({ args, exit }) => !exit.ok || args[0] === args[1] || ${claim});`;
    const given = "[{ isOn: false }, { isOn: false }, 2]";
    expect(holdsInNode(create("exit.value === 1"), given)).toBe(false);
    expect(isProved(create("exit.value === 1"))).toBe(false);
    expect(isProved(create("exit.value === 1 || exit.value === 0"))).toBe(true);
  });
});
