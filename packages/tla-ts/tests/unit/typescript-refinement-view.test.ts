import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { createLanguageSystem } from "../../src/contracts/language-system";
import { TlaTypeScriptError } from "../../src/errors";
import { check } from "../../src/parallel";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem } from "../../src/typescript/system";

let runtime: ReturnType<typeof prepareRuntime>;

beforeAll(() => {
  runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));
}, 60_000);

interface RunOptions {
  isLowerable?: boolean;
}

const runModel = async (
  source: string,
  files: ReadonlyMap<string, string> = new Map(),
  fileName = "model.tla.ts",
  options: RunOptions = {},
) => {
  const system = createLanguageSystem(createMemorySystem(files, { fileName, source }), "check");
  const compiled = compileModelToJsTla(desugar(source, fileName, "check"), fileName, runtime, {
    ...options,
    system,
  });
  if (compiled.isScript) throw new Error("Expected a stateful model, got a script");
  const result = await check({
    ...compiled,
    workers: 1,
    onPrint: () => {},
  });
  return { compiled, result };
};

describe("TLA.view state-space abstraction", () => {
  it("collapses irrelevant fields from imported production code into fewer distinct states", async () => {
    const repoCode = `
export class Repo {
  commits: { id: number; author: string; timestamp: number; nonce: string }[] = [];
  debugTicks = 0;

  commit(author: string, nonce: string) {
    if (this.commits.length >= 2) return;
    this.debugTicks += 1;
    this.commits.push({
      id: this.commits.length + 1,
      author,
      timestamp: this.debugTicks * 1000,
      nonce,
    });
  }

  noop() {
    // Mutates only irrelevant internal telemetry
    this.debugTicks += 1;
  }
}
`;
    const baseModel = `
import { Repo } from "./repo.ts";
type Author = "alice" | "bob";
type Nonce = "n1" | "n2";

const repo = new Repo();

export const commit = (author: Author, nonce: Nonce) => {
  repo.commit(author, nonce);
};

export const ping = () => {
  if (repo.debugTicks < 4) repo.noop();
};

export const bounded = () => repo.commits.length <= 2;
`;
    const withViewModel = `
import { TLA } from "tla";
${baseModel}
export const view = TLA.view(() => ({
  count: repo.commits.length,
  authors: new Set(repo.commits.map((c) => c.author)),
}));
`;
    const files = new Map([["repo.ts", repoCode]]);
    const withoutView = await runModel(baseModel, files);
    const withView = await runModel(withViewModel, files);

    expect(withoutView.result.status).toBe("success");
    expect(withView.result.status).toBe("success");
    expect(withView.result.distinctStates).toBe(6);
    expect(withoutView.result.distinctStates).toBeGreaterThan(withView.result.distinctStates * 5);
  });

  it("still catches invariant violations on the concrete state under TLA.view", async () => {
    const model = `
import { TLA } from "tla";
let count = 0;
let noise = 0;

export const step = () => {
  if (count < 3) count += 1;
  noise += 1;
};

export const view = TLA.view(() => ({ count }));

export const small = () => count < 2;
`;
    const { result } = await runModel(model);
    expect(result.status).toBe("invariant-violation");
  });

  const DECLARATIONS = `
class Cat { age = 1; }
class Box { value: unknown; constructor(value: unknown) { this.value = value; } }
class Bound { read = () => this; }
const speak = () => 1;
const makeSpeak = () => () => 1;
`;

  const runPair = (first: string, second: string) =>
    runModel(
      `import { TLA } from "tla";
${DECLARATIONS}
let value: unknown = 1;
export const setFirst = () => { if (value === 1) value = ${first}; };
export const setSecond = () => { if (value === 1) value = ${second}; };
export const reset = () => { value = 1; };
export const view = TLA.view(() => value);
export const isKnown = (): boolean => value !== 2;
`,
      new Map(),
      "model.tla.ts",
      { isLowerable: false },
    );

  it.each([
    ["1.5 and its text", "1.5", '"1.5"'],
    ["NaN and its text", "NaN", '"NaN"'],
    ["-0 and 0", "-0", "0"],
    ["a BigInt and its number", "2n", "3"],
    ["two BigInts", "2n", "3n"],
    ["an empty array and an empty object", "[]", "{}"],
    ["an empty Map and an empty object", "new Map()", "{}"],
    ["an array and an object with its keys", '["a", "b"]', '{ 1: "a", 2: "b" }'],
    ["a Map and an object with its keys", 'new Map([["a", 1]])', "{ a: 1 }"],
    ["a Set and an array", "new Set([1])", "[1]"],
    ["a hole and undefined", "[, 1]", "[undefined, 1]"],
    [
      "Sets that hold equal objects a different number of times",
      "new Set([{ a: 1 }, { a: 1 }, { a: 2 }])",
      "new Set([{ a: 1 }, { a: 2 }, { a: 2 }])",
    ],
    ["Sets of mixed values", 'new Set([1, "a", null])', 'new Set([1, "a", undefined])'],
    ["nested values", "{ a: [NaN] }", '{ a: ["NaN"] }'],
    ["two Dates", "new Date(1)", "new Date(2)"],
    ["an invalid Date and a valid one", "new Date(NaN)", "new Date(0)"],
    ["instances whose fields hold a number and its text", "new Box(1.5)", 'new Box("1.5")'],
    ["a function and an object that names it", "speak", '{ function: "speak" }'],
  ])("keeps %s apart", async (_pair, first, second) => {
    const run = await runPair(first, second);
    expect(run.result.status).toBe("success");
    expect(run.result.distinctStates).toBe(3);
  });

  it.each([
    ["Sets in another order", 'new Set([1, "a"])', 'new Set(["a", 1])'],
    ["Maps in another order", "new Map([[1, 2], [3, 4]])", "new Map([[3, 4], [1, 2]])"],
    ["objects in another order", "{ a: 1, b: 2 }", "{ b: 2, a: 1 }"],
    ["two Dates of one time", "new Date(1)", "new Date(1)"],
    ["two instances of one class", "new Cat()", "new Cat()"],
  ])("takes %s as one value", async (_pair, first, second) => {
    const run = await runPair(first, second);
    expect(run.result.status).toBe("success");
    expect(run.result.distinctStates).toBe(2);
  });

  it.each([
    ["a function made inside a function", "makeSpeak()"],
    ["a bound function", "speak.bind(null)"],
    ["an instance with an arrow function in a field", "new Bound()"],
    ["an error", 'new Error("a")'],
    ["a regular expression", "/a/"],
    ["a Date of the clock's time", "new Date()"],
  ])("accepts %s", async (_kind, value) => {
    const run = await runPair(value, "2.5");
    expect(run.result.status).toBe("success");
    expect(run.result.distinctStates).toBe(3);
  });

  it.each([
    ["setNumber runs first", "zText"],
    ["setText runs first", "aText"],
  ])("finds a violation behind a number and its text where %s", async (_order, setText) => {
    const run = await runModel(`
import { TLA } from "tla";
let price: number | string = 0;
export const setNumber = () => { if (price === 0) price = 1.5; };
export const ${setText} = () => { if (price === 0) price = "1.5"; };
export const reset = () => { price = 0; };
export const view = TLA.view(() => price);
export const isNumber = (): boolean => typeof price === "number";
`);
    expect(run.result.status).toBe("invariant-violation");
  });

  it("counts an object keyed by a TLA.symmetric type up to permutations", async () => {
    const run = await runModel(
      `
import { TLA } from "tla";
type User = "u1" | "u2" | "u3";
TLA.symmetric<User>();
const scores: Record<string, number | string> = { total: 0 };
export const score = (user: User) => { if (!(user in scores)) scores[user] = 1.5; };
export const done = () => { if (Object.keys(scores).length === 4) process.exit(0); };
export const view = TLA.view(() => ({ ...scores }));
export const isBounded = (): boolean => Object.keys(scores).length <= 4;
`,
      new Map(),
      "model.tla.ts",
      { isLowerable: false },
    );
    expect(run.result.status).toBe("success");
    expect(run.result.distinctStates).toBe(4);
  });

  it("rejects multiple TLA.view functions", () => {
    const source = `
import { TLA } from "tla";
let x = 0;
export const inc = () => { if (x < 2) x += 1; };
export const v1 = TLA.view(() => x);
export const v2 = TLA.view(() => x);
`;
    const system = createMemorySystem(new Map(), { fileName: "bad.tla.ts", source });
    expect(() => compileModelToJsTla(source, "bad.tla.ts", runtime, { system })).toThrow(
      TlaTypeScriptError,
    );
  });
});

describe("TLA.symmetric reduction across imported modules", () => {
  it("reduces interchangeable users by N! on an imported module using TLA.view", async () => {
    const storeCode = `
export class UserStore {
  active = new Set<string>();
  auditCount = 0;

  activate(user: string) {
    this.auditCount += 1;
    this.active.add(user);
  }
}
`;
    const makeModel = (symmetry: string) => `
import { TLA } from "tla";
import { UserStore } from "./store.ts";

${symmetry}
type User = "u1" | "u2" | "u3";

const store = new UserStore();

export const activate = (u: User) => {
  if (store.active.size < 3) store.activate(u);
};

export const view = TLA.view(() => ({
  active: new Set(store.active),
}));

export const maxThree = () => store.active.size <= 3;
`;
    const files = new Map([["store.ts", storeCode]]);
    const plain = await runModel(makeModel(""), files);
    const symmetric = await runModel(makeModel("TLA.symmetric<User>();"), files);

    expect(plain.result.status).toBe("success");
    expect(symmetric.result.status).toBe("success");
    expect(plain.result.distinctStates).toBe(8);
    expect(symmetric.result.distinctStates).toBe(4);
    expect(symmetric.compiled.notes).toContain(
      "tla-ts checks the model up to permutations of User",
    );
  });

  it("applies TLA.symmetric automatically across imported modules even without TLA.view", async () => {
    const files = new Map([["helper.ts", "export const id = (x: string) => x;\n"]]);
    const makeSource = (symmetry: string) => `
import { TLA } from "tla";
import { id } from "./helper.ts";
${symmetry}
type User = "u1" | "u2" | "u3";
let seen = new Set<string>();
export const add = (u: User) => { if (!seen.has(u)) seen.add(id(u)); };
export const done = () => { if (seen.size === 3) process.exit(0); };
export const bounded = () => seen.size <= 3;
`;
    const plain = await runModel(makeSource(""), files);
    const symmetric = await runModel(makeSource("TLA.symmetric<User>();"), files);
    expect(plain.result.status).toBe("success");
    expect(symmetric.result.status).toBe("success");
    expect(plain.result.distinctStates).toBe(16);
    expect(symmetric.result.distinctStates).toBe(4);
    expect(symmetric.compiled.notes).toContain(
      "tla-ts checks the model up to permutations of User",
    );
  });

  it.each([
    [
      'active.size <= 2 || active.has("u3")',
      'tla-ts checks the model up to permutations of User, as TLA.symmetric asks, but t_sym.ts:7 names "u3": a violation that singles "u3" out may be missed',
    ],
    ["active.size <= 2", "tla-ts checks the model up to permutations of User"],
  ])(
    "notes whether a check of %s names a member of a type tagged TLA.symmetric",
    async (invariant, note) => {
      const source = `import { TLA } from "tla";\nTLA.symmetric<User>();\ntype User = "u1" | "u2" | "u3";\nlet active = new Set<User>();\nexport const activate = (u: User) => { if (active.size < 2) active.add(u); };\nexport const done = () => { if (active.size === 2) process.exit(0); };\nexport const holds = () => ${invariant};\n`;
      const symmetric = await runModel(source, new Map(), "t_sym.ts");
      expect(symmetric.result.status).toBe("success");
      expect(symmetric.compiled.notes.filter((text) => text.includes("permutations"))).toEqual([
        note,
      ]);
    },
  );

  it("scales TLA.symmetric + TLA.view natively to 5 interchangeable users (120 permutations) and multiple sets", async () => {
    const storeCode = `
export class AccessControl {
  grants = new Set<string>();
  logTicks = 0;

  grant(user: string, role: string) {
    this.logTicks += 1;
    this.grants.add(user + ":" + role);
  }
}
`;
    const fiveUsersModel = `
import { TLA } from "tla";
import { AccessControl } from "./acl.ts";

type User = "u1" | "u2" | "u3" | "u4" | "u5";
TLA.symmetric<User>();

const acl = new AccessControl();

export const grant = (u: User) => {
  if (acl.grants.size < 2) acl.grant(u, "reader");
};

export const view = TLA.view(() => ({
  users: new Set([...acl.grants].map((entry) => entry.split(":")[0])),
}));

export const bounded = () => acl.grants.size <= 2;
`;
    const files = new Map([["acl.ts", storeCode]]);
    const symmetric = await runModel(fiveUsersModel, files);
    expect(symmetric.result.status).toBe("success");
    // Up to 2 of 5 interchangeable users -> 3 distinct orbits (size 0, 1, 2) instead of 1 + 5 + 10 = 16.
    expect(symmetric.result.distinctStates).toBe(3);
  });

  it("supports multiple TLA.symmetric type sets simultaneously with TLA.view", async () => {
    const files = new Map([
      [
        "assign.ts",
        `
export class Assignments {
  pairs: [string, string][] = [];
  seq = 0;
  assign(user: string, task: string) {
    this.seq += 1;
    if (!this.pairs.some(([u, t]) => u === user && t === task)) {
      this.pairs.push([user, task]);
    }
  }
}
`,
      ],
    ]);
    const makeModel = (tags: boolean) => `
import { TLA } from "tla";
import { Assignments } from "./assign.ts";
${tags ? "TLA.symmetric<User>();" : ""}
type User = "u1" | "u2";
${tags ? "TLA.symmetric<Task>();" : ""}
type Task = "t1" | "t2";
const board = new Assignments();
export const assign = (u: User, t: Task) => {
  if (board.pairs.length < 2) board.assign(u, t);
};
export const view = TLA.view(() => ({
  pairs: new Set(board.pairs.map(([u, t]) => ({ u, t }))),
}));
export const ok = () => board.pairs.length <= 2;
`;
    const plain = await runModel(makeModel(false), files);
    const symmetric = await runModel(makeModel(true), files);
    expect(plain.result.status).toBe("success");
    expect(symmetric.result.status).toBe("success");
    // Without symmetry: 1 + 4 + 6 = 11 states.
    // With User x Task symmetry: size 0 (1) + size 1 (1) + size 2 (same user, same task, disjoint = 3) = 5 orbits!
    expect(plain.result.distinctStates).toBe(11);
    expect(symmetric.result.distinctStates).toBe(5);
  });
});

describe("TLA.constraint transition pruning", () => {
  it("prunes transitions using previous and next state without editing imported code", async () => {
    const counterCode = `
export class Counter {
  value = 0;
  add(delta: number) {
    this.value += delta;
  }
}
`;
    const model = `
import { TLA } from "tla";
import { Counter } from "./counter.ts";

const counter = new Counter();
let value = 0;

export const jump = (delta: 1 | 2 | 5) => {
  if (value + delta <= 5) {
    counter.add(delta);
    value = counter.value;
  }
};

export const done = () => {
  if (value === 5) process.exit(0);
};

export const smallStep = TLA.constraint((prev: { value: number }) => value - prev.value <= 1);

export const maxFive = () => value <= 5;
`;
    const files = new Map([["counter.ts", counterCode]]);
    const { result } = await runModel(model, files);
    expect(result.status).toBe("success");
    // Only +1 steps are permitted, so 0 -> 1 -> 2 -> 3 -> 4 -> 5 (6 distinct states, no +2/+5 jumps).
    expect(result.distinctStates).toBe(6);
  });

  it("exposes imported const class instances on prev without shadowing into let variables", async () => {
    const counterCode = `
export class Counter {
  value = 0;
  add(delta: number) {
    this.value += delta;
  }
}
`;
    const model = `
import { TLA } from "tla";
import { Counter } from "./counter.ts";

const counter = new Counter();

export const jump = (delta: 1 | 2 | 5) => {
  if (counter.value + delta <= 5) {
    counter.add(delta);
  }
};

export const smallStep = TLA.constraint((prev: { counter: { value: number } }) =>
  counter.value - prev.counter.value <= 1);

export const maxFive = () => counter.value <= 5;
`;
    const files = new Map([["counter.ts", counterCode]]);
    const { result } = await runModel(model, files);
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(6);
  });
});

describe("a before-state with an imported class instance and two Sets", () => {
  const files = new Map([
    ["box.ts", "export class Box { n = 0; bump() { this.n = (this.n + 1) % 3; } }"],
  ]);
  const getModel = (property: string) => `
import { Box } from "./box.ts";

let box = new Box();
let s = new Set<number>();
let t = new Set<number>();

export const step = () => {
  box.bump();
};

${property}
`;

  it("checks an TLA.always function", async () => {
    const checked = await runModel(
      getModel(`import { TLA } from "tla";
export const grows = TLA.always((prev: { box: typeof box; s: typeof s; t: typeof t }) => prev.box.n <= box.n);`),
      files,
    );
    expect(checked.result.status).toBe("liveness-violation");
  });

  it("checks an TLA.always function whose before-state type has 2^64 values", async () => {
    const flags = Array.from({ length: 64 }, (_value, index) => `flag${index}: boolean`).join("; ");
    const checked = await runModel(
      getModel(`import { TLA } from "tla";
export const grows = TLA.always((prev: { box: typeof box; ${flags} }) => prev.box.n <= box.n);`),
      files,
    );
    expect(checked.result.status).toBe("liveness-violation");
  });

  it("applies an TLA.constraint function", async () => {
    const checked = await runModel(
      getModel(`import { TLA } from "tla";
export const stopsAtOne = TLA.constraint((prev: { box: typeof box; s: typeof s; t: typeof t }) =>
  prev.box.n + box.n < 3);`),
      files,
    );
    expect(checked.result.status).toBe("success");
    expect(checked.result.distinctStates).toBe(2);
  });
});

describe("a before-state that holds a top-level const", () => {
  const getModel = (declaration: string, property: string) => `
${declaration}
let count = 0;

export const step = () => {
  count = (count + 1) % 3;
};

${property}
`;
  const limits = "const limits = { max: 1 };";

  const files = new Map([["lib.ts", "export const limits = { max: 1 };"]]);
  const parameter = "before: { limits: typeof limits }";

  it.each([
    ["an object", limits, `(${parameter}) => before.limits.max === limits.max`],
    ["an array", "const limits = [1];", `(${parameter}) => before.limits[0] === limits[0]`],
    ["an object of an untyped state", limits, "(before) => before.limits.max === limits.max"],
    ["a number", "const max = 1;", "(before: { max: number }) => before.max === max"],
    [
      "an imported object",
      'import { limits } from "./lib.ts";',
      `(${parameter}) => before.limits.max === limits.max`,
    ],
    [
      "a renamed import",
      'import { limits as caps } from "./lib.ts";',
      "(before: { caps: typeof caps }) => before.caps.max === caps.max",
    ],
    [
      "a destructured object",
      limits,
      `(${parameter}) => { const { limits: old } = before; return old.max === limits.max; }`,
    ],
    [
      "an object that a helper reads",
      `${limits}\nconst getMax = (state: { limits: typeof limits }) => state.limits.max;`,
      `(${parameter}) => getMax(before) === limits.max`,
    ],
  ])("reads %s", async (_kind, declaration, property) => {
    const checked = await runModel(
      getModel(
        declaration,
        `import { TLA } from "tla";\nexport const isSame = TLA.always(${property});`,
      ),
      files,
    );
    expect(checked.result.status).toBe("success");
    expect(checked.result.distinctStates).toBe(3);
  });

  it("reports an TLA.always function that a step makes false", async () => {
    const checked = await runModel(
      getModel(
        limits,
        `import { TLA } from "tla";
export const staysBelow = TLA.always((before: { limits: typeof limits; count: number }) =>
  before.count < before.limits.max);`,
      ),
    );
    expect(checked.result.status).toBe("liveness-violation");
  });

  it("applies an TLA.constraint function", async () => {
    const checked = await runModel(
      getModel(
        limits,
        `import { TLA } from "tla";
export const starts = TLA.constraint((before: { limits: typeof limits; count: number }) =>
  before.count < before.limits.max);`,
      ),
    );
    expect(checked.result.status).toBe("success");
    expect(checked.result.distinctStates).toBe(2);
  });
});

describe("TLA.refines abstract contract refinement checking", () => {
  const abstractBankTla = `---- MODULE AbstractBank ----
EXTENDS Integers
VARIABLES balances
vars == <<balances>>
Init == balances = [a |-> 2, b |-> 2]
Transfer(from, to, amt) ==
  /\\ from # to
  /\\ balances[from] >= amt
  /\\ balances' = [balances EXCEPT ![from] = @ - amt, ![to] = @ + amt]
Next == \\E f \\in {"a", "b"}, t \\in {"a", "b"}, amt \\in 1..2 : Transfer(f, t, amt)
Spec == Init /\\ [][Next]_vars
====
`;

  const ledgerImplTs = `
export type Account = "a" | "b";
export class TwoPhaseLedger {
  balances: Record<Account, number>;
  pending: { from: Account; to: Account; amt: number } | null = null;
  logCount = 0;

  constructor(initial: Record<Account, number>) {
    this.balances = { ...initial };
  }

  begin(from: Account, to: Account, amt: number) {
    if (this.pending !== null || from === to || this.balances[from] < amt) return;
    this.pending = { from, to, amt };
    this.logCount += 1;
  }

  commit() {
    if (this.pending === null) return;
    const { from, to, amt } = this.pending;
    this.balances[from] -= amt;
    this.balances[to] += amt;
    this.pending = null;
    this.logCount += 1;
  }

  rollback() {
    if (this.pending === null) return;
    this.pending = null;
    this.logCount += 1;
  }
}
`;

  it("proves a multi-step TypeScript implementation refines a hand-written .tla spec (with stuttering + TLA.view)", async () => {
    const implModel = `
import { TLA } from "tla";
import { TwoPhaseLedger, type Account } from "./ledger.ts";

const ledger = new TwoPhaseLedger({ a: 2, b: 2 });

export const begin = (from: Account, to: Account, amt: 1 | 2) => {
  ledger.begin(from, to, amt);
};

export const commit = () => {
  ledger.commit();
};

export const rollback = () => {
  ledger.rollback();
};

export const view = TLA.view(() => ({
  balances: { ...ledger.balances },
  pending: ledger.pending === null ? null : { ...ledger.pending },
}));

export const refinesBank = TLA.refines("./AbstractBank.tla", () => ({
  balances: { ...ledger.balances },
}));
`;
    const files = new Map([
      ["AbstractBank.tla", abstractBankTla],
      ["ledger.ts", ledgerImplTs],
    ]);
    const { result } = await runModel(implModel, files, "bank-impl.tla.ts");
    expect(result.status).toBe("success");
  });

  it("detects when a concrete implementation violates a .tla abstract contract", async () => {
    const buggyModel = `
import { TLA } from "tla";
import { TwoPhaseLedger, type Account } from "./ledger.ts";

const ledger = new TwoPhaseLedger({ a: 2, b: 2 });

export const begin = (from: Account, to: Account, amt: 1 | 2) => {
  ledger.begin(from, to, amt);
};

export const buggyCommit = () => {
  if (ledger.pending === null) return;
  // Bug: mints money out of thin air instead of debiting 'from'!
  ledger.balances[ledger.pending.to] += ledger.pending.amt;
  ledger.pending = null;
};

export const refinesBank = TLA.refines("./AbstractBank.tla", () => ({
  balances: { ...ledger.balances },
}));
`;
    const files = new Map([
      ["AbstractBank.tla", abstractBankTla],
      ["ledger.ts", ledgerImplTs],
    ]);
    const { result } = await runModel(buggyModel, files, "buggy-bank.tla.ts");
    expect(result.status).toBe("liveness-violation");
  });

  it("proves a concrete .tla.ts implementation refines an abstract .tla.ts contract", async () => {
    const abstractBankTs = `
type Account = "a" | "b";
let balances: Record<Account, number> = { a: 2, b: 2 };

export const transfer = (from: Account, to: Account, amt: 1 | 2) => {
  if (from === to || balances[from] < amt) return;
  balances[from] -= amt;
  balances[to] += amt;
};

export const conservation = () => balances.a + balances.b === 4;
`;
    const implModel = `
import { TLA } from "tla";
import { TwoPhaseLedger, type Account } from "./ledger.ts";

const ledger = new TwoPhaseLedger({ a: 2, b: 2 });

export const begin = (from: Account, to: Account, amt: 1 | 2) => {
  ledger.begin(from, to, amt);
};

export const commit = () => {
  ledger.commit();
};

export const rollback = () => {
  ledger.rollback();
};

export const view = TLA.view(() => ({
  balances: { ...ledger.balances },
  pending: ledger.pending === null ? null : { ...ledger.pending },
}));

export const refinesAbstractTs = TLA.refines("./abstract-bank.tla.ts", () => ({
  balances: { ...ledger.balances },
}));
`;
    const files = new Map([
      ["abstract-bank.tla.ts", abstractBankTs],
      ["ledger.ts", ledgerImplTs],
    ]);
    const { result } = await runModel(implModel, files, "impl.tla.ts");
    expect(result.status).toBe("success");
  });

  it("detects refinement violation against an abstract .tla.ts contract", async () => {
    const abstractBankTs = `
type Account = "a" | "b";
let balances: Record<Account, number> = { a: 2, b: 2 };

export const transfer = (from: Account, to: Account, amt: 1 | 2) => {
  if (from === to || balances[from] < amt) return;
  balances[from] -= amt;
  balances[to] += amt;
};

export const conservation = () => balances.a + balances.b === 4;
`;
    const buggyImpl = `
import { TLA } from "tla";
let a = 2;
let b = 2;

export const badStep = () => {
  if (a > 0) a -= 1; // drops money without crediting b!
};

export const refinesAbstractTs = TLA.refines("./abstract-bank.tla.ts", () => ({
  balances: { a, b },
}));
`;
    const files = new Map([["abstract-bank.tla.ts", abstractBankTs]]);
    const { result } = await runModel(buggyImpl, files, "buggy.tla.ts");
    expect(result.status).toBe("liveness-violation");
  });

  it("combines TLA.view, TLA.symmetric, and TLA.refines together on an imported module", async () => {
    const abstractUsersTla = `---- MODULE AbstractUsers ----
EXTENDS FiniteSets
VARIABLES active
vars == <<active>>
Init == active = {}
Activate(u) == u \\notin active /\\ active' = active \\cup {u}
Next == \\E u \\in {"u1", "u2", "u3"} : Activate(u)
====
`;
    const userServiceTs = `
export class UserService {
  active = new Set<string>();
  requestLog: string[] = [];
  requestCount = 0;

  register(u: string) {
    this.requestCount += 1;
    this.requestLog.push(u + "#" + this.requestCount);
    this.active.add(u);
  }
}
`;
    const implModel = `
import { TLA } from "tla";
import { UserService } from "./user-service.ts";

type User = "u1" | "u2" | "u3";
TLA.symmetric<User>();

const svc = new UserService();

export const register = (u: User) => {
  if (!svc.active.has(u)) svc.register(u);
};

export const view = TLA.view(() => ({
  active: new Set(svc.active),
}));

export const refinesUsers = TLA.refines("./AbstractUsers.tla", () => ({
  active: new Set(svc.active),
}));
`;
    const files = new Map([
      ["AbstractUsers.tla", abstractUsersTla],
      ["user-service.ts", userServiceTs],
    ]);
    const { result } = await runModel(implModel, files, "user-impl.tla.ts");
    expect(result.status).toBe("success");
    // 3 symmetric users -> only 4 distinct abstract states (sizes 0, 1, 2, 3) despite requestLog/requestCount!
    expect(result.distinctStates).toBe(4);
  });

  it("detects an initial-state refinement violation against a .tla contract", async () => {
    const wrongInit = `
import { TLA } from "tla";
let a = 99;
let b = 2;
export const noop = () => {
  if (a < 0) a = 0;
};
export const refinesBank = TLA.refines("./AbstractBank.tla", () => ({ balances: { a, b } }));
`;
    const files = new Map([["AbstractBank.tla", abstractBankTla]]);
    const { result } = await runModel(wrongInit, files, "wrong-init.tla.ts");
    expect(result.status).toBe("liveness-violation");
  });

  it("loads sibling .cfg CONSTANTS and supports explicit Spec name in TLA.refines", async () => {
    const abstractWithConst = `---- MODULE AbstractBounded ----
EXTENDS Integers
CONSTANT MaxVal
VARIABLE x
vars == <<x>>
Init == x = 0
Next == x < MaxVal /\\ x' = x + 1
Spec == Init /\\ [][Next]_vars
====
`;
    const abstractCfg = `CONSTANT MaxVal = 3\n`;
    const impl = `
import { TLA } from "tla";
let x = 0;
let internalRetries = 0;

export const retry = () => {
  if (internalRetries < 2) internalRetries += 1;
};

export const advance = () => {
  if (x < 3) {
    x += 1;
    internalRetries = 0;
  }
};

export const view = TLA.view(() => ({ x }));

export const refinesBounded = TLA.refines("./AbstractBounded.tla", "Spec", () => ({ x }));
`;
    const files = new Map([
      ["AbstractBounded.tla", abstractWithConst],
      ["AbstractBounded.cfg", abstractCfg],
    ]);
    const { result } = await runModel(impl, files, "bounded-impl.tla.ts");
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(4);
  });

  it("reads SPECIFICATION from sibling .cfg and keeps TLA.symmetric for pure-safety Spec", async () => {
    const abstractSpecTla = `---- MODULE AbstractSet ----
EXTENDS FiniteSets
VARIABLES items
vars == <<items>>
Start == items = {}
Add(x) == x \\notin items /\\ items' = items \\cup {x}
Step == \\E x \\in {"a", "b", "c"} : Add(x)
MainSpec == Start /\\ [][Step]_vars
====
`;
    const abstractSpecCfg = `SPECIFICATION MainSpec\n`;
    const impl = `
import { TLA } from "tla";
import { SetBox } from "./set-box.ts";

type Item = "a" | "b" | "c";
TLA.symmetric<Item>();

const box = new SetBox();

export const put = (x: Item) => {
  if (!box.items.has(x)) box.put(x);
};

export const view = TLA.view(() => ({ items: new Set(box.items) }));

export const refinesSet = TLA.refines("./AbstractSet.tla", () => ({ items: new Set(box.items) }));
`;
    const files = new Map([
      ["AbstractSet.tla", abstractSpecTla],
      ["AbstractSet.cfg", abstractSpecCfg],
      [
        "set-box.ts",
        `export class SetBox { items = new Set<string>(); ops = 0; put(x: string) { this.ops += 1; this.items.add(x); } }\n`,
      ],
    ]);
    const { compiled, result } = await runModel(impl, files, "set-impl.tla.ts");
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(4);
    expect(compiled.notes).toContain("tla-ts checks the model up to permutations of Item");
  });

  it("refines an abstract .tla.ts contract whose observable state is defined by TLA.view", async () => {
    const abstractStoreCode = `
export class AbstractCounter {
  count = 0;
  internalSeq = 0;
  inc() {
    if (this.count < 3) {
      this.count += 1;
      this.internalSeq += 1;
    }
  }
}
`;
    const abstractTsModel = `
import { TLA } from "tla";
import { AbstractCounter } from "./abstract-counter.ts";

const counter = new AbstractCounter();

export const inc = () => {
  counter.inc();
};

export const view = TLA.view(() => ({ count: counter.count }));

export const bounded = () => counter.count <= 3;
`;
    const concreteImpl = `
import { TLA } from "tla";
let count = 0;
let pending = false;

export const prepare = () => {
  if (!pending && count < 3) pending = true;
};

export const commit = () => {
  if (pending) {
    count += 1;
    pending = false;
  }
};

export const done = () => {
  if (count === 3) process.exit(0);
};

export const refinesCounter = TLA.refines("./abstract-counter.tla.ts", "Spec", () => ({ count }));
`;
    const files = new Map([
      ["abstract-counter.ts", abstractStoreCode],
      ["abstract-counter.tla.ts", abstractTsModel],
    ]);
    const { result } = await runModel(concreteImpl, files, "concrete-counter.tla.ts");
    expect(result.status).toBe("success");
  });
});
