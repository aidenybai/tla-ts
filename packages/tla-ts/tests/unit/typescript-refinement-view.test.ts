import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { TlaTypeScriptError } from "../../src/errors";
import { check } from "../../src/parallel";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { createMemorySystem } from "../../src/typescript/system";

let runtime: ReturnType<typeof prepareRuntime>;

beforeAll(() => {
  runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));
}, 60_000);

const runModel = async (
  source: string,
  files: ReadonlyMap<string, string> = new Map(),
  fileName = "model.tla.ts",
) => {
  const system = createMemorySystem(files, { fileName, source });
  const compiled = compileModelToJsTla(source, fileName, runtime, { system });
  if (compiled.isScript) throw new Error("Expected a stateful model, got a script");
  const result = await check({
    ...compiled,
    workers: 1,
    onPrint: () => {},
  });
  return { compiled, result };
};

describe("@view state-space abstraction", () => {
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
${baseModel}
/** @view */
export const view = () => ({
  count: repo.commits.length,
  authors: new Set(repo.commits.map((c) => c.author)),
});
`;
    const files = new Map([["repo.ts", repoCode]]);
    const withoutView = await runModel(baseModel, files);
    const withView = await runModel(withViewModel, files);

    expect(withoutView.result.status).toBe("success");
    expect(withView.result.status).toBe("success");
    // Without @view: debugTicks & nonces explode the state space.
    // With @view: only (count in 0..2, authors subset of {alice, bob}) -> 6 distinct abstract states!
    expect(withView.result.distinctStates).toBe(6);
    expect(withoutView.result.distinctStates).toBeGreaterThan(withView.result.distinctStates * 5);
  });

  it("still catches invariant violations on the concrete state under @view", async () => {
    const model = `
let count = 0;
let noise = 0;

export const step = () => {
  if (count < 3) count += 1;
  noise += 1;
};

/** @view */
export const view = () => ({ count });

export const small = () => count < 2;
`;
    const { result } = await runModel(model);
    expect(result.status).toBe("invariant-violation");
  });

  it("rejects multiple @view functions", () => {
    const source = `
let x = 0;
export const inc = () => { if (x < 2) x += 1; };
/** @view */
export const v1 = () => x;
/** @view */
export const v2 = () => x;
`;
    const system = createMemorySystem(new Map(), { fileName: "bad.tla.ts", source });
    expect(() => compileModelToJsTla(source, "bad.tla.ts", runtime, { system })).toThrow(
      TlaTypeScriptError,
    );
  });
});

describe("@symmetric reduction across imported modules", () => {
  it("reduces interchangeable users by N! on an imported module using @view", async () => {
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
    const makeModel = (symmetricTag: string) => `
import { UserStore } from "./store.ts";

${symmetricTag}
type User = "u1" | "u2" | "u3";

const store = new UserStore();

export const activate = (u: User) => {
  if (store.active.size < 3) store.activate(u);
};

/** @view */
export const view = () => ({
  active: new Set(store.active),
});

export const maxThree = () => store.active.size <= 3;
`;
    const files = new Map([["store.ts", storeCode]]);
    // Without @symmetric: 2^3 = 8 subsets of {u1, u2, u3}
    const plain = await runModel(makeModel(""), files);
    // With @symmetric: only 4 distinct orbits (size 0, 1, 2, 3)!
    const sym = await runModel(makeModel("/** @symmetric */"), files);

    expect(plain.result.status).toBe("success");
    expect(sym.result.status).toBe("success");
    expect(plain.result.distinctStates).toBe(8);
    expect(sym.result.distinctStates).toBe(4);
    expect(sym.compiled.notes).toContain("tla-ts checks the model up to permutations of User");
  });

  it("notes when @symmetric is used on an imported module without @view", async () => {
    const files = new Map([["helper.ts", "export const id = (x: string) => x;\n"]]);
    const source = `
import { id } from "./helper.ts";
/** @symmetric */
type User = "u1" | "u2";
let seen = new Set<string>();
export const add = (u: User) => { seen.add(id(u)); };
export const bounded = () => seen.size <= 2;
`;
    const { compiled, result } = await runModel(source, files);
    expect(result.status).toBe("success");
    expect(compiled.notes).toContain(
      "tla-ts needs a @view function to apply @symmetric User across imported modules",
    );
  });
});

describe("@actionConstraint transition pruning", () => {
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

/** @actionConstraint */
export const smallStep = (prev: { value: number }) => value - prev.value <= 1;

export const maxFive = () => value <= 5;
`;
    const files = new Map([["counter.ts", counterCode]]);
    const { result } = await runModel(model, files);
    expect(result.status).toBe("success");
    // Only +1 steps are permitted, so 0 -> 1 -> 2 -> 3 -> 4 -> 5 (6 distinct states, no +2/+5 jumps).
    expect(result.distinctStates).toBe(6);
  });
});

describe("@refines abstract contract refinement checking", () => {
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

  it("proves a multi-step TypeScript implementation refines a hand-written .tla spec (with stuttering + @view)", async () => {
    const implModel = `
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

/** @view */
export const view = () => ({
  balances: { ...ledger.balances },
  pending: ledger.pending === null ? null : { ...ledger.pending },
});

/** @refines ./AbstractBank.tla */
export const refinesBank = () => ({
  balances: { ...ledger.balances },
});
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

/** @refines ./AbstractBank.tla */
export const refinesBank = () => ({
  balances: { ...ledger.balances },
});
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

/** @view */
export const view = () => ({
  balances: { ...ledger.balances },
  pending: ledger.pending === null ? null : { ...ledger.pending },
});

/** @refines ./abstract-bank.tla.ts */
export const refinesAbstractTs = () => ({
  balances: { ...ledger.balances },
});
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
let a = 2;
let b = 2;

export const badStep = () => {
  if (a > 0) a -= 1; // drops money without crediting b!
};

/** @refines ./abstract-bank.tla.ts */
export const refinesAbstractTs = () => ({
  balances: { a, b },
});
`;
    const files = new Map([["abstract-bank.tla.ts", abstractBankTs]]);
    const { result } = await runModel(buggyImpl, files, "buggy.tla.ts");
    expect(result.status).toBe("liveness-violation");
  });

  it("combines @view, @symmetric, and @refines together on an imported module", async () => {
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
import { UserService } from "./user-service.ts";

/** @symmetric */
type User = "u1" | "u2" | "u3";

const svc = new UserService();

export const register = (u: User) => {
  if (!svc.active.has(u)) svc.register(u);
};

/** @view */
export const view = () => ({
  active: new Set(svc.active),
});

/** @refines ./AbstractUsers.tla */
export const refinesUsers = () => ({
  active: new Set(svc.active),
});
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
let a = 99;
let b = 2;
export const noop = () => {
  if (a < 0) a = 0;
};
/** @refines ./AbstractBank.tla */
export const refinesBank = () => ({ balances: { a, b } });
`;
    const files = new Map([["AbstractBank.tla", abstractBankTla]]);
    const { result } = await runModel(wrongInit, files, "wrong-init.tla.ts");
    expect(result.status).toBe("liveness-violation");
  });

  it("loads sibling .cfg CONSTANTS and supports explicit Spec name in @refines", async () => {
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

/** @view */
export const view = () => ({ x });

/** @refines ./AbstractBounded.tla Spec */
export const refinesBounded = () => ({ x });
`;
    const files = new Map([
      ["AbstractBounded.tla", abstractWithConst],
      ["AbstractBounded.cfg", abstractCfg],
    ]);
    const { result } = await runModel(impl, files, "bounded-impl.tla.ts");
    expect(result.status).toBe("success");
    expect(result.distinctStates).toBe(4);
  });
});
