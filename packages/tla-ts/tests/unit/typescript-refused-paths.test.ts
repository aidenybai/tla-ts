import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const REFUSED = "[note, 1].toString();";
const REFUSAL = "a use of note, whose type says nothing about it";
const PROVED = /\nreadContract ==\n {2}TRUE\n/;

const compileContract = (parameter: string, body: string, claim: string, law = "") =>
  compileSymbolicProofSpec({
    source: desugar(
      `import { TLA } from "tla";
interface Item {
  name: number;
  next: { size: number };
}
class Box {
  mark = 1;
  #size = 1;
  static getReader() {
    return (box: Box) => box.#size;
  }
  grow() {
    this.#size = 5;
  }
}
class Given {
  constructor(value: object) {
    return value;
  }
}
class Adder extends Given {
  #added = 1;
  static getTest() {
    return (value: object) => #added in value;
  }
}
class Counter {
  static #total = 0;
  static getTotal() {
    return Counter.#total;
  }
  static add() {
    Counter.#total += 1;
  }
}
function getOne() {
  return 1;
}
function getTwo() {
  return 2;
}
let count = 0;
export const step = () => {
  count = 1 - count;
};
export const read = (note: unknown, ${parameter}) => {
  ${body}
  return 1;
};
${law}
TLA.contract(read, ({ args, exit, pre, post }) => ${claim});
`,
      "spec.ts",
      "prove",
    ),
    fileName: "spec.ts",
  }).source;

const refuseSize = (rest: string) => `if (size === 1) { ${REFUSED} ${rest} }`;
const refuseItem = (rest: string) => `if (item.name === 1) { ${REFUSED} ${rest} }`;
const refuseBox = (rest: string) => `if (box.mark === 1) { ${REFUSED} ${rest} }`;

describe("a contract with a path that tla-ts can't model", () => {
  it.each([
    "args[1] === 1 || exit.ok",
    "args[1] === 1 || exit.value === 1",
    'typeof args[1] === "number"',
    "getOne() === 1",
  ])("proves %s", (claim) => {
    expect(compileContract("size: number", refuseSize(""), claim)).toMatch(PROVED);
  });

  it("reads an argument as it was before the call", () => {
    const claim = "pre(() => args[1].name) === 1 || exit.ok";
    expect(compileContract("item: Item", refuseItem("item.name = 5;"), claim)).toMatch(PROVED);
  });

  it("still finds a wrong claim about the other paths", () => {
    const claim = "args[1] === 1 || !exit.ok";
    expect(compileContract("size: number", refuseSize(""), claim)).not.toMatch(PROVED);
  });

  it.each([
    ["exit.ok", ""],
    ["!exit.ok", ""],
    ["exit.value === 1", "return 2;"],
    ["post(() => args[1]) === 2", ""],
    ["getTwo() === 2", "(getTwo as unknown) = getOne;"],
    ["getTwo() === 2", "[getTwo as unknown] = [getOne];"],
    ["(getTwo as { mark?: number }).mark === undefined", "Object.assign(getTwo, { mark: 1 });"],
    ["Counter.getTotal() === 0", "Counter.add();"],
    [
      "(args[0] instanceof Object) === pre(() => args[0] instanceof Object)",
      "Object.setPrototypeOf(note, null);",
    ],
  ])("refuses to say that %s", (claim, rest) => {
    expect(() =>
      compileContract("size: number", refuseSize(rest), `args[1] !== 1 || ${claim}`),
    ).toThrow(REFUSAL);
  });

  it.each([
    ["args[1].name === 1", "item.name = 5;"],
    ["[args[1]].map((one) => one.name)[0] === 1", "item.name = 5;"],
    ["TLA.eq(args[1], pre(() => args[1]))", "item.next.size = 5;"],
    ["TLA.eq({ item: args[1] }, { item: pre(() => args[1]) })", "item.next.size = 5;"],
    ["TLA.eq(args, pre(() => args))", "item.next.size = 5;"],
    ["TLA.unchanged(() => args[1].next)", "item.next = { size: 5 };"],
    ["args[1] instanceof Object", "Object.setPrototypeOf(item, null);"],
    ["!Object.isFrozen(args[1])", "Object.freeze(item);"],
    ["!pre(() => Adder.getTest())(args[1])", "new Adder(item);"],
    [
      "pre(() => { const next = args[1].next; return () => next; })().size === pre(() => args[1].next.size)",
      "item.next.size = 5;",
    ],
  ])("refuses to say what the call did to an argument: %s", (claim, rest) => {
    expect(() =>
      compileContract("item: Item", refuseItem(rest), `pre(() => args[1].name) !== 1 || ${claim}`),
    ).toThrow(REFUSAL);
  });

  it("refuses to say what the call did to a private field", () => {
    const claim =
      "pre(() => args[1].mark) !== 1 || pre(() => Box.getReader())(args[1]) === pre(() => Box.getReader()(args[1]))";
    expect(() => compileContract("box: Box", refuseBox("box.grow();"), claim)).toThrow(REFUSAL);
  });

  it("refuses a loop whose invariant it can't check", () => {
    const body = `let index = 0; while (index < size) { ${REFUSED} index += 1; }`;
    const law = "TLA.loopInvariant(read, ({ locals }) => locals.index === 0);";
    expect(() => compileContract("size: number", body, 'typeof args[1] === "number"', law)).toThrow(
      REFUSAL,
    );
  });
});
