import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const KEYS = `interface Key { id: number }
const NONE: Key = { id: 1 };
const OTHER: Key = { id: 2 };
let last: Key = NONE;
`;

const RUN = "exit.ok && TLA.modifies(() => [])";

const createCallee = (code: string, claim = RUN) =>
  `export const pick = ${code};
TLA.contract(pick, ({ args, pre, post, exit }) => ${claim});
`;

const createRun = (body: string, value: string) =>
  `export const run = (): any => { ${body} };
TLA.contract(run, ({ exit }) => exit.ok && (${value
    .split("|")
    .map((one) => `exit.value === ${one}`)
    .join(" || ")}));
`;

describe("contracts on the result of a call that a contract stands for", () => {
  it.each([
    [
      "a new object",
      "(): Key => ({ id: 1 })",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "a copy",
      "(): Key => ({ ...NONE })",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "what a helper makes",
      "(): Key => make()",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "a new object in a new one",
      "(): { item: Key } => ({ item: { id: 1 } })",
      "const before = NONE.id; pick().item.id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "a new list",
      "(): number[] => [1]",
      "const before = LIST.length; pick().push(6); return LIST.length === before ? 1 : 0;",
    ],
    [
      "a new tuple",
      "(): [number, number] => [1, 2]",
      "const before = PAIR[0]; pick()[0] = 6; return PAIR[0] === before ? 1 : 0;",
    ],
    [
      "a new instance",
      "(): Box => new Box()",
      "const before = ONE.size; pick().size = 6; return ONE.size === before ? 1 : 0;",
    ],
    ["a new object to compare", "(): Key => ({ id: 1 })", "return pick() === NONE ? 0 : 1;"],
    [
      "what another contract's function makes",
      "(): Key => give()",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "a new instance that hides a field",
      "(): Hidden => hide()",
      "return (pick() as object) === SHOWN ? 0 : 1;",
    ],
  ])("tells %s from the module's own", (_title, code, body) => {
    const setup = `${KEYS}const make = (): Key => ({ id: 1 });
const LIST: number[] = [3];
const PAIR: [number, number] = [1, 4];
class Box { size = 1 }
const ONE = new Box();
class Hidden { id = 1; private secret = 1; open() { return this.secret; } }
class Shown { id = 1 }
const SHOWN = Object.freeze(new Shown());
export const getShown = () => SHOWN;
export const hide = () => new Hidden();
export const give = (): Key => ({ id: 1 });
TLA.contract(give, ({ exit }) => ${RUN});
`;
    const callee = createCallee(code);
    const run = createRun(body, "1");
    expect(holdsInNode(setup + callee + run, "[]")).toBe(true);
    expect(isProved(setup + callee + run)).toBe(true);
    expect(isProved(setup + run + callee)).toBe(true);
  });

  it.each([
    [
      "an object",
      "(): Key => NONE",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "what a variable holds",
      "(): Key => last",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "an object on one path",
      "(): Key => (NONE.id === 1 ? NONE : { id: 1 })",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "what a helper gives",
      "(): Key => find()",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "an object in a new one",
      "(): { item: Key } => ({ item: NONE })",
      "const before = NONE.id; pick().item.id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "an object in its own",
      "(): { item: Key } => box",
      "const before = NONE.id; pick().item.id = 6; return NONE.id === before ? 1 : 0;",
    ],
    ["a list", "(): number[] => LIST", "return pick() === LIST ? 0 : 1;"],
    ["an object in a list", "(): Key[] => ALL", "return pick()[0] === NONE ? 0 : 1;"],
    [
      "a tuple",
      "(): [number, number] => PAIR",
      "const before = PAIR[0]; pick()[0] = 6; return PAIR[0] === before ? 1 : 0;",
    ],
    [
      "an instance",
      "(): Box => ONE",
      "const before = ONE.size; pick().size = 6; return ONE.size === before ? 1 : 0;",
    ],
    ["an object to compare", "(): Key => NONE", "return pick() === NONE ? 0 : 1;"],
    ["an object of a box", "(): { item: Key } => box", "return pick().item === NONE ? 0 : 1;"],
    ["an object twice", "(): Key => NONE", "return pick() === pick() ? 0 : 1;"],
    ["an object of a list", "(): Key => NONE", "return ALL.includes(pick()) ? 0 : 1;"],
    ["an object of a set", "(): Key => NONE", "return new Set([NONE]).has(pick()) ? 0 : 1;"],
    [
      "an object to freeze",
      "(): Key => NONE",
      "Object.freeze(pick()); return Object.isFrozen(NONE) ? 0 : 1;",
    ],
    [
      "an object that changes later",
      "(): Key => NONE",
      "const held = pick(); NONE.id = 7; return held.id === 7 ? 0 : 1;",
    ],
    [
      "what another contract's function gives",
      "(): Key => give()",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "what a loop finds",
      "(): Key => { let held: Key = { id: 0 }; for (const one of ALL) held = one; return held; }",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "an object in a copied list",
      "(): Key[] => ALL.slice()",
      "return pick()[0] === NONE ? 0 : 1;",
    ],
    [
      "what JSON gives",
      "(): Key => read()",
      "const before = NONE.id; pick().id = 6; return NONE.id === before ? 1 : 0;",
    ],
    [
      "a function",
      "(): Key => tally",
      "return (pick() as unknown) === tally ? 0 : 1;",
      "function tally() { return 1; }\ntally.id = 1;\n",
    ],
  ])("doesn't tell %s from the module's own", (_title, code, body, more = "") => {
    const setup = `${KEYS}${more}const find = (): Key => NONE;
const box = { item: NONE };
const ALL: Key[] = [NONE];
const read = (): any => NONE;
export const give = (): Key => NONE;
TLA.contract(give, ({ exit }) => ${RUN});
const LIST: number[] = [3];
const PAIR: [number, number] = [1, 4];
class Box { size = 1 }
const ONE = new Box();
`;
    const callee = createCallee(code);
    const run = createRun(body, "1");
    expect(isProved(setup + callee + createRun(body, "0|1"))).toBe(true);
    expect(holdsInNode(setup + callee + run, "[]")).toBe(false);
    expect(isProved(setup + callee + run)).toBe(false);
    expect(isProved(setup + run + callee)).toBe(false);
  });

  it.each([
    [
      "freezes a new object",
      "(): Key => ({ id: 1 })",
      "Object.freeze(pick()); return 1;",
      "exit.value === 1",
      true,
    ],
    [
      "freezes an object of the module",
      "(): Key => NONE",
      "Object.freeze(pick()); NONE.id = 5; return 1;",
      "exit.value === 1",
      false,
    ],
    [
      "freezes a proxy",
      "(): Key => new Proxy<Key>({ id: 1 }, { preventExtensions: () => false })",
      "Object.freeze(pick()); return 1;",
      "exit.value === 1",
      false,
    ],
    [
      "writes a new object after it froze it",
      "(): Key => ({ id: 1 })",
      "const held = pick(); Object.freeze(held); held.id = 5; return 1;",
      "exit.value === 1",
      false,
    ],
    [
      "asks whether a new object is frozen",
      "(): Key => ({ id: 1 })",
      "return Object.isFrozen(pick()) ? 0 : 1;",
      "exit.value === 1",
      true,
    ],
    [
      "asks whether a frozen object is frozen",
      "(): Key => Object.freeze({ id: 1 })",
      "return Object.isFrozen(pick()) ? 0 : 1;",
      "exit.value === 1",
      false,
    ],
    [
      "asks whether what another contract's function froze is frozen",
      "(): Key => give()",
      "return Object.isFrozen(pick()) ? 0 : 1;",
      "exit.value === 1",
      false,
    ],
    [
      "asks whether a frozen object of the module is frozen",
      "(): Key => FROZEN",
      "return Object.isFrozen(pick()) ? 0 : 1;",
      "exit.value === 1",
      false,
    ],
    [
      "reads a new object after a write to the module's own",
      "(): Key => ({ id: 1 })",
      "const held = pick(); const before = held.id; NONE.id = before + 1; return held.id === before ? 1 : 0;",
      "exit.value === 1",
      true,
    ],
    [
      "reads an object of the module after a write to it",
      "(): Key => NONE",
      "const held = pick(); const before = held.id; NONE.id = before + 1; return held.id === before ? 1 : 0;",
      "exit.value === 1",
      false,
    ],
  ])("know what a caller that %s sees", (_title, code, body, claim, isRight) => {
    const program = `${KEYS}const FROZEN: Key = Object.freeze({ id: 1 });
export const give = (): Key => Object.freeze({ id: 1 });
TLA.contract(give, ({ exit }) => ${RUN});
${createCallee(code)}export const run = (): any => { ${body} };
TLA.contract(run, ({ exit }) => exit.ok && ${claim});`;
    expect(holdsInNode(program, "[]")).toBe(isRight);
    expect(isProved(program)).toBe(isRight);
  });

  it.each([
    [
      "an argument with what an export gives",
      "(): Key => NONE",
      "given: Key",
      "return pick() === given ? 0 : 1;",
      "[NONE]",
    ],
    [
      "an argument that it passes on",
      "(_other: Key): Key => NONE",
      "given: Key",
      "return pick(given) === given ? 0 : 1;",
      "[NONE]",
    ],
    [
      "an object that a stored function keeps as its this",
      "(): Key => step()",
      "",
      "const own = { id: 2, arm() { step = () => this; } }; own.arm(); return pick() === own ? 0 : 1;",
      "[]",
    ],
    [
      "what a field held before a write",
      "(): Key => box.item",
      "",
      "const own = { id: 2 }; box.item = own; return pick() === own ? 0 : 1;",
      "[]",
    ],
    [
      "what a variable held before a write",
      "(): Key => spare",
      "",
      "const own = { id: 2 }; spare = own; return pick() === own ? 0 : 1;",
      "[]",
    ],
    [
      "what a variable with many values held",
      "(): Key => many",
      "",
      "const own = { id: 2 }; many = own; return pick() === own ? 0 : 1;",
      "[]",
    ],
    [
      "an argument of any type",
      "(given: any): Key => given",
      "",
      "return pick(NONE) === NONE ? 0 : 1;",
      "[]",
    ],
    [
      "an object in a copy of a caller's list",
      "(given: Key[]): Key[] => given.slice()",
      "",
      "return pick([NONE])[0] === NONE ? 0 : 1;",
      "[]",
    ],
    [
      "an object that a stored function captures",
      "(): Key => step()",
      "",
      "const own = { id: 2 }; step = () => own; return pick() === own ? 0 : 1;",
      "[]",
    ],
    [
      "an object that a getter captures",
      "(given: { item: Key }): Key => given.item",
      "",
      "const own = { id: 2 }; return pick({ get item() { return own; } }) === own ? 0 : 1;",
      "[]",
    ],
  ])("doesn't tell %s from the run's own", (_title, code, parameter, body, passed) => {
    const create = (value: string) => `${KEYS}let spare: Key = { id: 0 };
let many: Key = { id: 0 };
const box: { item: Key } = { item: { id: 0 } };
export const setMany = (id: number): void => { many = { id }; };
let step = (): Key => NONE;
export const getNone = (): Key => NONE;
${createCallee(code)}export const run = (${parameter}): any => { ${body} };
TLA.contract(run, ({ exit }) => exit.ok && ${value});`;
    expect(holdsInNode(create("exit.value === 1"), passed)).toBe(false);
    expect(isProved(create("exit.value === 1"))).toBe(false);
    expect(isProved(create("(exit.value === 0 || exit.value === 1)"))).toBe(true);
  });

  it.each([
    ["gives", `exit.value === args[0] && ${RUN}`, "9", true],
    ["gives", `exit.value === args[0] && ${RUN}`, "3", false],
    ["may give", RUN, "3", false],
  ])("follows an argument that the call %s with %s as %s", (_title, claim, value, isRight) => {
    const program =
      KEYS +
      createCallee("(given: Key): Key => given", claim) +
      createRun("const own: Key = { id: 3 }; pick(own).id = 9; return own.id;", value);
    expect(isProved(program)).toBe(isRight);
    expect(holdsInNode(program, "[]")).toBe(isRight);
  });

  it.each([
    ["a new object", "(): void => { kept = { id: 4 }; }", true],
    ["an object of the module", "(): void => { kept = NONE; }", false],
  ])("follows %s that the call stores", (_title, code, isRight) => {
    const callee = createCallee(code, "exit.ok && TLA.modifies(() => [kept])");
    const run = createRun(
      "const before = NONE.id; pick(); kept.id = 6; return NONE.id === before ? 1 : 0;",
      "1",
    );
    const program = `${KEYS}let kept: Key = { id: 0 };\n${callee}${run}`;
    expect(holdsInNode(program, "[]")).toBe(isRight);
    expect(isProved(program)).toBe(isRight);
  });

  it("follows an object of the module that another function of the call stores", () => {
    const create = (stored: string) =>
      `${KEYS}let kept: Key = { id: 0 };
export const store = (): void => { kept = ${stored}; };
TLA.contract(store, ({ exit }) => exit.ok && TLA.modifies(() => [kept]));
${createCallee("(): void => { store(); }", "exit.ok && TLA.modifies(() => [kept])")}${createRun("pick(); return kept === NONE ? 0 : 1;", "1")}`;
    expect(holdsInNode(create("NONE"), "[]")).toBe(false);
    expect(isProved(create("NONE"))).toBe(false);
    expect(isProved(create("{ id: 4 }"))).toBe(true);
  });

  it("follows an object in what a variable held", () => {
    const program = `${KEYS}let box: { item: Key } = { item: { id: 0 } };
${createCallee("(): Key => { const old = box; box = { item: { id: 0 } }; return old.item; }", "exit.ok && TLA.modifies(() => [box])")}${createRun("const own = { item: { id: 2 } }; box = own; pick().id = 9; return own.item.id;", "2")}`;
    expect(holdsInNode(program, "[]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each([
    ["what", "const old = kept; pick(); return kept === old ? 0 : 1;"],
    ["an object in what", "const old = kept.item; pick(); return kept.item === old ? 0 : 1;"],
  ])("knows that a call may leave %s a variable held", (_title, body) => {
    const create = (claim: string) =>
      `${KEYS}let kept: { item: Key } = { item: { id: 0 } };
${createCallee("(): void => { if (NONE.id > 5) kept = { item: { id: 4 } }; }", "exit.ok && TLA.modifies(() => [kept])")}export const run = (): any => { ${body} };
TLA.contract(run, ({ exit }) => exit.ok && (${claim}));`;
    expect(holdsInNode(create("exit.value === 1"), "[]")).toBe(false);
    expect(isProved(create("exit.value === 1"))).toBe(false);
    expect(isProved(create("exit.value === 0 || exit.value === 1"))).toBe(true);
  });

  it("follows an argument that the call stores", () => {
    const program =
      KEYS +
      createCallee(
        "(given: Key): void => { last = given; }",
        "exit.ok && TLA.modifies(() => [last])",
      ) +
      createRun("const own: Key = { id: 2 }; pick(own); last.id = 6; return own.id;", "2");
    expect(holdsInNode(program, "[]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it("follows an error that the called function passes on", () => {
    const create = (error: string, pick: string, run: string, value: string) => `${KEYS}
export const check = (count: number): void => { if (count > 100) throw ${error}; };
TLA.contract(check, ({ args, exit }) => exit.ok === args[0] <= 100 && TLA.modifies(() => []));
export const pick = (count: number): Key => { ${pick} return { id: 0 }; };
TLA.contract(pick, ({ exit }) => TLA.modifies(() => []));
export const run = (): any => { const before = NONE.id; ${run} return NONE.id === before ? 1 : 0; };
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === ${value});`;
    const call = "pick(2).id = 7;";
    const caught = "try { check(count); } catch (error) { return error as Key; }";
    expect(isProved(create("new Error()", "check(count);", call, "1"))).toBe(true);
    expect(isProved(create("new Error()", "check(count);", call, "0"))).toBe(false);
    expect(holdsInNode(create("NONE", caught, "pick(200).id = 7;", "1"), "[]")).toBe(false);
    expect(isProved(create("NONE", caught, "pick(200).id = 7;", "1"))).toBe(false);
    expect(isProved(create("NONE", caught, "pick(200).id = 7;", "1 || exit.value === 0"))).toBe(
      true,
    );
  });

  it("follows a call of itself", () => {
    const create = (start: string) =>
      KEYS +
      createCallee(
        `(count: number): Key => { if (count <= 0) return ${start}; const held = pick(count - 1); return held; }`,
      ) +
      createRun("const before = NONE.id; pick(2).id = 7; return NONE.id === before ? 1 : 0;", "1");
    expect(holdsInNode(create("NONE"), "[]")).toBe(false);
    expect(isProved(create("NONE"))).toBe(false);
    expect(holdsInNode(create("{ id: 0 }"), "[]")).toBe(true);
    expect(isProved(create("{ id: 0 }"))).toBe(true);
  });
});

describe("contracts that say what a call gives or stores", () => {
  const MODIFIES = "TLA.modifies(() => [last])";

  it.each([
    [
      "the module's object",
      "(): Key => NONE",
      `exit.ok && exit.value === NONE && ${RUN}`,
      "pick() === NONE",
    ],
    [
      "the module's object in a field",
      "(): { item: Key } => box",
      `exit.ok && exit.value.item === NONE && ${RUN}`,
      "pick().item === NONE",
    ],
    [
      "what a variable held",
      "(): Key => { const old = last; last = { id: 5 }; return old; }",
      `exit.ok && exit.value === pre(() => last) && ${MODIFIES}`,
      "(() => { const before = last; return pick() === before; })()",
    ],
    [
      "an instance of a subclass",
      "(): Base => new Box()",
      `exit.ok && exit.value instanceof Box && ${RUN}`,
      "pick() instanceof Box",
    ],
    [
      "a frozen object",
      "(): Key => Object.freeze({ id: 1 })",
      `exit.ok && Object.isFrozen(exit.value) && ${RUN}`,
      "Object.isFrozen(pick())",
    ],
    [
      "a number that isn't whole",
      "(): number => 0.5",
      `exit.ok && exit.value === 0.5 && ${RUN}`,
      "pick() === 0.5",
    ],
    [
      "no number",
      "(): number => NaN",
      `exit.ok && Number.isNaN(exit.value) && ${RUN}`,
      "Number.isNaN(pick())",
    ],
    [
      "another type than it declares",
      '(): number => "text" as unknown as number',
      `exit.ok && (exit.value as unknown) === "text" && ${RUN}`,
      '(pick() as unknown) === "text"',
    ],
    [
      "a new value of a variable",
      "(): void => { last = NONE; }",
      `exit.ok && post(() => last) === NONE && ${MODIFIES}`,
      "(() => { pick(); return last === NONE; })()",
    ],
    [
      "a new value of a variable that held nothing",
      "(): void => { found = NONE; }",
      "exit.ok && post(() => found) === NONE && TLA.modifies(() => [found])",
      "(() => { pick(); return found === NONE; })()",
    ],
    [
      "a new function in a variable",
      "(): void => { step = two; }",
      "exit.ok && post(() => step) === two && TLA.modifies(() => [step])",
      "(() => { pick(); return step === two; })()",
    ],
    [
      "a new value of a field",
      "(): void => { box.item = OTHER; }",
      "exit.ok && post(() => box.item) === OTHER && TLA.modifies(() => [box.item])",
      "(() => { pick(); return box.item === OTHER; })()",
    ],
  ])("go on after a call with %s", (_title, code, claim, test) => {
    const setup = `${KEYS}const box = { item: NONE };
class Base { size = 1 }
class Box extends Base { more = 1 }
const one = (): number => 1;
const two = (): number => 2;
let step: () => number = one;
let found: Key | undefined = undefined;
`;
    const create = (value: number) =>
      `${setup}${createCallee(code, claim)}export const run = (isAsked: boolean): number => { if (!isAsked) return 1; return ${test} ? 2 : 3; };
TLA.contract(run, ({ args, exit }) => exit.ok && exit.value === (args[0] ? ${value} : 1));`;
    expect(holdsInNode(create(2), "[true]")).toBe(true);
    expect(isProved(create(2))).toBe(true);
    expect(holdsInNode(create(99), "[true]")).toBe(false);
    expect(isProved(create(99))).toBe(false);
  });

  it.each([
    [
      "throws for one argument",
      '(given: boolean): number => { if (given) throw new Error("no"); return 0.5; }',
      `(args[0] ? !exit.ok : exit.ok && exit.value === 0.5) && TLA.modifies(() => [])`,
      "try { pick(given); return 1; } catch { return 2; }",
      "(args[0] ? 2 : 1)",
    ],
    [
      "gives a whole number for one argument",
      "(given: boolean): number => (given ? 1 : 0.5)",
      "exit.ok && exit.value === (args[0] ? 1 : 0.5) && TLA.modifies(() => [])",
      "return pick(given) === 1 ? 1 : 2;",
      "(args[0] ? 1 : 2)",
    ],
  ])("keep apart the ways in which a call that %s ends", (_title, code, claim, body, value) => {
    const create = (right: string) =>
      `${createCallee(code, claim)}export const run = (given: boolean): number => { ${body} };
TLA.contract(run, ({ args, exit }) => exit.ok && exit.value === ${right});`;
    expect(holdsInNode(create(value), "[false]")).toBe(true);
    expect(isProved(create(value))).toBe(true);
    for (const wrong of ["1", "2"]) expect(isProved(create(wrong))).toBe(false);
  });

  it("notice that a caller's class may give an object of the run", () => {
    const create = (claim: string) => `${KEYS}export const getLast = (): Key => last;
export const run = (step: new () => Key): any => { const own = { id: 2 }; last = own; return new step() === own ? 0 : 1; };
TLA.contract(run, ({ exit }) => !exit.ok || ${claim});`;
    expect(holdsInNode(create("exit.value === 1"), "[function () { return getLast(); }]")).toBe(
      false,
    );
    expect(isProved(create("exit.value === 1"))).toBe(false);
    expect(isProved(create("(exit.value === 0 || exit.value === 1)"))).toBe(true);
  });

  it("don't reach code after a call that always throws", () => {
    const create = (value: number) =>
      `${KEYS}${createCallee('(): void => { throw new Error("no"); }', "!exit.ok && TLA.modifies(() => [])")}export const run = (): number => { try { pick(); } catch { return 2; } return 3; };
TLA.contract(run, ({ exit }) => exit.ok && exit.value === ${value});`;
    expect(isProved(create(2))).toBe(true);
    expect(isProved(create(3))).toBe(false);
  });
});

describe("contracts that assume what a callback gives", () => {
  it.each([
    ["() => number", "out.ok && out.value === 0.5", "step() === 0.5"],
    ["() => Key", "out.ok && out.value === NONE", "step() === NONE"],
  ])("go on after a callback of type %s under %s", (type, assumed, test) => {
    const create = (value: number) =>
      `${KEYS}export const run = (isAsked: boolean, step: ${type}): number => { if (!isAsked) return 1; return ${test} ? 2 : 3; };
TLA.contract(run, ({ args, exit }) => {
  TLA.assumes(args[1], ({ exit: out }) => ${assumed} && TLA.modifies(() => []));
  return exit.ok && exit.value === (args[0] ? ${value} : 1);
});`;
    expect(isProved(create(2))).toBe(true);
    expect(isProved(create(99))).toBe(false);
  });

  it.each([
    [
      "() => Key",
      "out.ok",
      "const before = NONE.id; step().id = 7; return NONE.id === before ? 1 : 0;",
      "1",
    ],
    [
      "(key: Key) => Key",
      "out.ok",
      "const own: Key = { id: 2 }; step(own).id = 7; return own.id;",
      "2",
    ],
    [
      "(key: Key) => Key",
      "out.ok && out.value === given[0]",
      "const own: Key = { id: 2 }; step(own).id = 7; return own.id;",
      "2",
    ],
  ])("follow an object that a callback of type %s gives under %s", (type, assumed, body, value) => {
    expect(
      isProved(`${KEYS}export const run = (step: ${type}): number => { ${body} };
TLA.contract(run, ({ args, exit }) => {
  TLA.assumes(args[0], ({ args: given, exit: out }) => ${assumed} && TLA.modifies(() => []));
  return exit.ok && exit.value === ${value};
});`),
    ).toBe(false);
  });
});

describe("contracts beside a function that only makes new objects", () => {
  const COUNT = "{ count: number }";
  const NEW = "({ count: 1 })";
  const create = (body: string, code = NEW, type = COUNT) => `
const box: ${type} = { kind: "b", count: 1 } as any;
export const getBox = () => box;
export const make = (): ${type} => ${code};
TLA.contract(make, ({ exit }) => exit.ok && TLA.modifies(() => []));
export const run = (given: ${type === COUNT ? COUNT : '{ kind: "a" }'}): any => {
  const first: any = given;
  const made: any = make();
  ${body}
};
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === true);`;
  const keep = (change: string, question: string) =>
    `const before = ${question}; ${change} return before === ${question};`;
  const WRITABLE = 'Object.getOwnPropertyDescriptor(made, "count")?.writable';
  const BOX_PROXY =
    "new Proxy({ count: 1 }, { preventExtensions: (target) => { (exports as any).getBox().count = 2; return Reflect.preventExtensions(target); } })";

  it.each([
    ["delete first.count;", '"count" in made'],
    ["Object.freeze(first);", "made.count"],
    ["first.count = 2;", "Object.isFrozen(made)"],
    ['Object.defineProperty(first, "count", { writable: false });', WRITABLE],
    ["delete made.count;", '"count" in first'],
    ["delete (box as any).count;", '"count" in made'],
  ])("prove that %s leaves %s", (change, question) => {
    expect(isProved(create(keep(change, question)))).toBe(true);
  });

  it.each([
    [
      "a Proxy of an object that the module holds",
      keep("delete (box as any).count;", '"count" in made'),
      "new Proxy(box, {})",
      "[{ count: 1 }]",
    ],
    [
      "one whose change the caller's object shows",
      keep("made.count = 2;", "Object.isFrozen(first)"),
      NEW,
      "[(() => { let asked = 0; return new Proxy({ count: 1 }, { isExtensible: (target) => { if (asked++ > 0) Object.freeze(target); return Reflect.isExtensible(target); } }); })()]",
    ],
    [
      "one that run stores in the caller's object",
      `first.other = made; ${keep("first.another;", "made.count")}`,
      NEW,
      "[(() => { const held: any = { count: 1 }; return Object.defineProperty(held, 'another', { get: () => held.other.count++ }); })()]",
    ],
  ])("don't take as unchanged %s", (_title, body, code, passed) => {
    const program = create(body, code);
    expect(holdsInNode(program, passed)).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each([["give, make, run"], ["make, give, run"], ["make, run, give"], ["run, make, give"]])(
    "prove it where make passes on what give makes, in the order %s",
    (order) => {
      const parts: Record<string, string> = {
        give: `
export const give = (): ${COUNT} => ${NEW};
TLA.contract(give, ({ exit }) => exit.ok && TLA.modifies(() => []));`,
        make: `
export const make = (): ${COUNT} => give();
TLA.contract(make, ({ exit }) => exit.ok && TLA.modifies(() => []));`,
        run: `
export const run = (given: ${COUNT}): any => {
  const first: any = given;
  const made: any = make();
  ${keep("first.count = 2;", "Object.isFrozen(made)")}
};
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === true);`,
      };
      const names = order.split(", ");
      expect(isProved(names.map((name) => parts[name]).join(""))).toBe(true);
    },
  );

  it("don't take the module's object for a new one", () => {
    const body = keep("Object.freeze(first);", "made.count");
    const type = '{ kind: "b"; count: number }';
    expect(holdsInNode(create(body, "box", type), `[${BOX_PROXY}]`)).toBe(false);
    expect(isProved(create(body, "box", type))).toBe(false);
    expect(isProved(create(body, '({ kind: "b", count: 1 })', type))).toBe(true);
  });

  it("don't take an object that inherits from the argument for a new one", () => {
    const program = (code: string) => `
export const make = (held: ${COUNT}): ${COUNT} => ${code};
TLA.contract(make, ({ exit }) => exit.ok && TLA.modifies(() => []));
export const run = (given: ${COUNT}): any => {
  const first: any = given;
  const made: any = make(first);
  ${keep("delete first.count;", '"count" in made')}
};
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === true);`;
    expect(holdsInNode(program("Object.create(held)"), "[{ count: 1 }]")).toBe(false);
    expect(isProved(program("Object.create(held)"))).toBe(false);
    expect(isProved(program("({ count: held.count })"))).toBe(true);
  });

  it("don't take one of JavaScript's own objects for a new one", () => {
    const program = (code: string) => `
export const give = (): { max: unknown } => ${code};
TLA.contract(give, ({ exit }) => exit.ok && TLA.modifies(() => []));
export const make = (): { max: unknown } => give();
TLA.contract(make, ({ exit }) => exit.ok && TLA.modifies(() => []));
export const run = (given: { max: unknown }): number => (given === make() ? 1 : 0);
TLA.contract(run, ({ exit }) => !exit.ok || exit.value === 0);`;
    expect(holdsInNode(program("Math"), "[Math]")).toBe(false);
    expect(isProved(program("Math"))).toBe(false);
    expect(isProved(program("({ max: 1 })"))).toBe(true);
  });
});

describe("contracts that list what a function changes", () => {
  it.each([
    ["box: { in: { pair: [number, number] } }", "box.in.pair[1] = 5;"],
    ["box: { pair: [number, number] }", "box.pair[1] = box.pair[1] + 1;"],
    ["pair: [number, number]", "pair[0] = 5;"],
    ["pair: [{ id: number }, number]", "pair[0].id = 5;"],
  ])("notice a write to a caller's %s", (parameter, body) => {
    const create = (code: string, cells: string) =>
      `export const run = (${parameter}): void => { ${code} };
TLA.contract(run, ({ args, exit }) => exit.ok && TLA.modifies(() => [${cells}]));`;
    const cell = body.slice(0, body.indexOf(" ="));
    const held = `args[0]${cell.slice(cell.search(/[.[]/))}`;
    expect(isProved(create(body, ""))).toBe(false);
    expect(isProved(create(body, held))).toBe(true);
    expect(isProved(create(`void ${cell};`, ""))).toBe(true);
  });
});

describe("contracts that take their arguments apart", () => {
  it.each([
    ["step: () => number", "step.bind(null);"],
    ["step: () => number", "step.toString();"],
    ["step: any", "const made = { ...step };"],
  ])("name them after code of a caller runs, with %s and %s", (parameter, body) => {
    const create = (value: string) =>
      `export const run = (${parameter}, size: number): number => { ${body} return size; };
TLA.contract(run, ({ args: [step, size], exit }) => !exit.ok || exit.value === ${value});`;
    expect(isProved(create("size"))).toBe(true);
    expect(isProved(create("size + 1"))).toBe(false);
  });
});

describe("contracts on an argument that an export may have given", () => {
  const STATE = `interface State { count: number }
interface Named extends State { name: string }
const held: State = { count: 0 };
export const getHeld = (): State => held;
let state: State = { count: 0 };
export const getState = (): State => state;
export const reset = (): void => { state = { count: 1 }; };
`;

  it.each([
    ["given: State", "held.count = 5; return given.count;", "[held]", "args[0].count"],
    ["given: State", "state.count = 5; return given.count;", "[state]", "args[0].count"],
    [
      "given: { item: State }",
      "held.count = 5; return given.item.count;",
      "[{ item: held }]",
      "args[0].item.count",
    ],
  ])("read it again after a write, with %s and %s", (parameter, body, passed, before) => {
    const create = (claim: string) =>
      `${STATE}export const run = (${parameter}): number => { ${body} };
TLA.contract(run, ({ args, pre, exit }) => exit.ok && (${claim}));`;
    const claim = `exit.value === pre(() => ${before})`;
    expect(holdsInNode(create("exit.value === 0"), passed)).toBe(false);
    expect(isProved(create(claim))).toBe(false);
    expect(isProved(create(`${claim} || exit.value === 5`))).toBe(true);
  });

  it.each([
    [
      "given: State",
      "held.count = given.count; return given.count > 1 ? 1 : 0;",
      "args[0].count > 1 ? 1 : 0",
    ],
    ["given: Named", "held.count = 5; return given.count;", "args[0].count"],
    [
      "given: State, other: State",
      "const before = given.count; held.count = before + 1; return given.count === before || given === held ? 1 : 0;",
      "1",
    ],
  ])("go on after a write that changes nothing in it, with %s and %s", (parameter, body, value) => {
    const create = (
      right: string,
    ) => `${STATE}export const run = (${parameter}): number => { ${body} };
TLA.contract(run, ({ args, exit }) => exit.ok && exit.value === (${right}));`;
    expect(isProved(create(value))).toBe(true);
    expect(isProved(create("2"))).toBe(false);
  });

  it("read it again after code removes a field", () => {
    const program = `${STATE}export const run = (given: { item: State }): any => { delete (held as any).count; return given.item.count === undefined ? 0 : 1; };
TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);`;
    expect(holdsInNode(program, "[{ item: held }]")).toBe(false);
    expect(isProved(program)).toBe(false);
  });

  it.each([
    ["getHeld", "held.count = 5; return getHeld().count > 3 ? 1 : 0;", true],
    ["getState", "state.count = 5; return getState().count > 3 ? 1 : 0;", true],
    [
      "getState",
      "const mine = getState(); const before = mine.count; state.count = 5; return mine.count === before ? 1 : 0;",
      false,
    ],
    [
      "getOther",
      "const mine = getOther(); const before = mine.count; state.count = 5; return mine.count === before ? 1 : 2;",
      true,
    ],
  ])("go on after a call of %s in %s", (name, body, isRight) => {
    const create = (claim: string) => `${STATE}const other: State = { count: 0 };
export const getOther = (): State => other;
TLA.contract(${name}, ({ exit }) => ${RUN});
export const run = (): number => { ${body} };
TLA.contract(run, ({ exit }) => exit.ok && (${claim}));`;
    expect(isProved(create("exit.value === 1 || exit.value === 0"))).toBe(true);
    if (!isRight) expect(isProved(create("exit.value === 1"))).toBe(false);
  });

  it.each([
    ["state = { count: 7 }; getState().count = 5; return state.count;", "7"],
    ["const own = { count: 7 }; state = own; getState().count = 5; return own.count;", "7"],
  ])("write to an object that replaces the state, with %s", (body, value) => {
    const create = (claim: string) => `${STATE}TLA.contract(getState, ({ exit }) => ${RUN});
export const run = (): number => { ${body} };
TLA.contract(run, ({ exit }) => exit.ok && (${claim}));`;
    expect(holdsInNode(create(`exit.value === ${value}`), "[]")).toBe(false);
    expect(isProved(create(`exit.value === ${value}`))).toBe(false);
    expect(isProved(create(`exit.value === ${value} || exit.value === 5`))).toBe(true);
  });

  it("don't take a call that may throw for a read", () => {
    const create = (claim: string) =>
      `export const run = (text: string): string => decodeURIComponent(text);
TLA.contract(run, ({ exit }) => ${claim});`;
    expect(isProved(create("exit.ok && TLA.modifies(() => [])"))).toBe(false);
    expect(isProved(create("exit.ok || !exit.ok"))).toBe(true);
  });
});
