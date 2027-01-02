import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  compileAndCheck,
  compileAndCheckEdited,
  compileAndCheckWith,
  recheckWithNewConfig,
} from "./compile-worker";

const DIE_HARD = join(import.meta.dirname, "../fixtures/typescript/examples/die-hard/die-hard.ts");

describe("compile", () => {
  it("compiles a TypeScript file into a spec that check takes", async () => {
    const checked = await compileAndCheck(readFileSync(DIE_HARD, "utf8"), DIE_HARD);
    expect(checked.status).toBe("invariant-violation");
    expect(checked.traceLength).toBe(7);
  });

  it("compiles a spec that check takes again with another config", async () => {
    const checked = await recheckWithNewConfig(readFileSync(DIE_HARD, "utf8"), DIE_HARD);
    expect(checked.error).toBeUndefined();
    expect(checked.status).toBe("invariant-violation");
    expect(checked.traceLength).toBe(7);
  });

  it.skip("names the spec after its file", async () => {
    expect((await compileAndCheck(readFileSync(DIE_HARD, "utf8"), DIE_HARD)).name).toBe("DieHard");
  });
});

describe("a class whose states pass the limit of 1,000", () => {
  const getCounter = (
    most: number,
    faulty: number,
  ) => `const user = undefined as { n: number } | undefined;
export class Counter {
  count = 0;
  add(): void {
    if (this.count < ${most}) this.count += 1;
  }
  check(): number {
    if (this.count === ${faulty}) user!.n;
    return this.count;
  }
}
`;
  const FAULT = "TypeError: Cannot read properties of undefined (reading 'n')";
  const STOP =
    "tla-ts can't check every state of Counter: the check stopped once it had more than 1,000 states, and there may be more. The check may also have missed a fault in the rest of the file. To choose the states that it checks, use TLA.constraint. To check the rest of the file, leave out Counter";

  it("isn't reported as checked where a later state has a fault", async () => {
    const checked = await compileAndCheck(getCounter(1500, 1400), "counter.ts");
    expect(checked.status).not.toBe("success");
    expect(checked.failure).toContain(STOP);
  });

  it("isn't reported as checked where a later state of its static fields has a fault", async () => {
    const source = getCounter(1500, 1400)
      .replace("  count = 0", "  static count = 0")
      .replaceAll("this.count", "Counter.count")
      .replace("  add()", "  static add()")
      .replace("  check()", "  static check()");
    const checked = await compileAndCheck(source, "counter.ts");
    expect(checked.status).not.toBe("success");
    expect(checked.failure).toContain(
      "tla-ts can't check every state of Counter's static members: the check stopped once it had more than 1,000 states",
    );
  });

  it("is reported with a fault that an earlier state has", async () => {
    const checked = await compileAndCheck(getCounter(1500, 900), "counter.ts");
    expect(checked.status).not.toBe("success");
    expect(checked.failure).toContain(FAULT);
    expect(checked.failure).not.toContain(STOP);
  });

  it("is checked in every state that TLA.constraint allows", async () => {
    const source = `import { TLA } from "tla";
${getCounter(1500, 1400)}TLA.constraint((counter: Counter) => counter.count < 1200);
`;
    expect(await compileAndCheck(source, "counter.ts")).toMatchObject({
      status: "success",
      distinctStates: 1200,
    });
  });

  it("is checked in every state where it has fewer", async () => {
    expect(await compileAndCheck(getCounter(900, 1400), "counter.ts")).toMatchObject({
      status: "success",
      distinctStates: 901,
    });
  });
});

describe("a file whose exports can't be called", () => {
  const FAULTY = `const user = undefined as { n: number } | undefined;
export const read = (item: symbol) => user!.n;
`;
  const UNCALLED =
    "tla-ts can't check any export of uncalled.ts: it calls no function that it exports, for the reasons above";

  it("isn't reported as checked", async () => {
    const checked = await compileAndCheck(FAULTY, "/tla-ts/uncalled.ts");
    expect(checked.status).toBe("error");
    expect(checked.failure).toMatch(/^tla-ts calls no read: /);
    expect(checked.failure?.endsWith(`\n${UNCALLED}`)).toBe(true);
  });

  const NO_FUNCTION =
    "tla-ts can't check any export of members.ts: it calls only the functions that a module exports by name, and members.ts exports none";

  it.each([
    [
      "an abstract class",
      "export abstract class Counter { add() {} }",
      "add of Counter: it's abstract",
    ],
    [
      "a class with a private constructor",
      "class Counter { private constructor() {} add = () => {}; }\nexport default Counter;",
      "add of default: its constructor is private",
    ],
    [
      "a default class without a name",
      "export default class { protected constructor() {} add() {} }",
      "add of default: its constructor is protected",
    ],
    [
      "a class expression",
      "export const Counter = class { add() {} };",
      "add of Counter: it's a class expression",
    ],
    [
      "a class that extends a member of an object",
      "const lib = { Base: class { add() {} } };\nexport class Counter extends lib.Base {}",
      "add of Counter",
    ],
    [
      "a class that inherits from a class of the file",
      "class Base { add() {} }\nexport abstract class Counter extends Base {}",
      "add of Counter: it's abstract",
    ],
    [
      "a class expression with a static method",
      "export const Counter = class { static add() {} };",
      "static add of Counter: it's a class expression",
    ],
    ["an object", "export const counter = { add() {} };", "add of counter"],
    [
      "an object that holds a function by its name",
      "const add = () => {};\nconst counter = { add };\nexport default counter;",
      "add of default",
    ],
    [
      "an instance",
      "class Counter { add() {} }\nexport const counter = new Counter();",
      "add of counter",
    ],
    [
      "an object that a function makes",
      "const create = () => ({ add() {} });\nexport const counter = create();",
      "add of counter",
    ],
  ])("names the members of %s that is its only export", async (_title, source, members) => {
    const checked = await compileAndCheck(source, "members.ts");
    expect(checked.status).toBe("error");
    expect(checked.failure).toBe(`tla-ts calls no ${members}\n${NO_FUNCTION}`);
  });

  it.each([
    ["a number", "export const limit = 3;"],
    ["a class without methods", "export class Point { x = 0; constructor() { this.x = 1; } }"],
    ["a declared class", "export declare class Counter { add(): void }"],
    [
      "a call's plain result",
      "const twice = (value: number) => value * 2;\nexport const limit = twice(2);",
    ],
  ])("names no member of %s", async (_title, source) => {
    const checked = await compileAndCheck(source, "members.ts");
    expect(checked.status).toBe("error");
    expect(checked.failure).toBe(NO_FUNCTION);
  });

  it("is reported as checked where its only export is a function that a call makes", async () => {
    const source =
      "const makeAdd = () => (value: 1 | 2) => value + 1;\nexport const add = makeAdd();\n";
    expect(await compileAndCheck(source, "members.ts")).toMatchObject({ status: "success" });
  });

  it("is reported as checked where one of them can be called", async () => {
    const source = `${FAULTY}export const one = () => 1;\n`;
    expect(await compileAndCheck(source, "uncalled.ts")).toMatchObject({ status: "success" });
  });

  it("isn't reported as checked where the check builds no argument for them", async () => {
    const source = `export class Token {
  constructor() {
    throw new Error("no token");
  }
}
export const read = (token: Token) => token;
`;
    const checked = await compileAndCheck(source, "uncalled.ts");
    expect(checked.status).toBe("error");
    expect(checked.failure).toContain(UNCALLED);
  });

  it("is reported as checked where its module gains an assumption to check", async () => {
    const checked = await compileAndCheckEdited(FAULTY, "uncalled.ts", [
      { part: "source", text: "\n====", replacement: "\nASSUME 1 = 1\n====" },
    ]);
    expect(checked).toMatchObject({ status: "success" });
  });

  it("is reported as checked where its config gains an invariant to check", async () => {
    const checked = await compileAndCheckEdited(FAULTY, "uncalled.ts", [
      {
        part: "config",
        text: "SPECIFICATION Spec",
        replacement: "SPECIFICATION Spec\nINVARIANT Init",
      },
    ]);
    expect(checked).toMatchObject({ status: "success" });
  });

  it("is reported as checked where the caller gives an invariant to check", async () => {
    const runtimeInvariants = [{ name: "TRUE", module: undefined, failure: undefined }];
    expect(await compileAndCheckWith(FAULTY, "uncalled.ts", { runtimeInvariants })).toMatchObject({
      status: "success",
    });
  });

  it("isn't reported as checked where its config changes but checks nothing more", async () => {
    const checked = await compileAndCheckEdited(FAULTY, "uncalled.ts", [
      { part: "config", text: "SPECIFICATION Spec", replacement: "\nSPECIFICATION Spec\n" },
    ]);
    expect(checked).toMatchObject({ status: "error" });
    expect(checked.failure).toContain(UNCALLED);
  });

  it.each([1, 4])(
    "is reported as checked where the check skips one export and learns a text for the other, with workers: %i",
    async (workers) => {
      const source = `export class Token {
  constructor() {
    throw new Error("no token");
  }
}
export const read = (token: Token) => token;
let count = 0;
export const add = () => {
  count = new Function("n", "return (n + " + String(1 + (count % 2)) + ") % 50")(count);
};
`;
      expect(await compileAndCheckWith(source, "learned.ts", { workers })).toMatchObject({
        status: "success",
        distinctStates: 26,
      });
    },
  );

  it("keeps a fault of its top-level code", async () => {
    const checked = await compileAndCheck(`${FAULTY}read(Symbol());\n`, "uncalled.ts");
    expect(checked.status).not.toBe("success");
    expect(checked.failure).toContain("Cannot read properties of undefined (reading 'n')");
    expect(checked.failure).not.toContain(UNCALLED);
  });

  it("is reported as checked where it exports nothing and its top-level code runs", async () => {
    const source = "if ([1, 2].length !== 2) throw new Error();\n";
    expect(await compileAndCheck(source, "main.ts")).toMatchObject({ status: "success" });
  });
});

describe("a law whose assumptions", () => {
  const getLaw = (assumption: string, claim: string) => `import { TLA } from "tla";
let total = 0;
export const add = () => {
  total = (total + 1) % 5;
};
export const law = TLA.forall((value: 0 | 1 | 2) => {
  TLA.assume(${assumption});
  return ${claim};
});
`;
  const UNMET = "No call that tla-ts makes meets what law assumes, so a check of it says nothing";

  it("no call meets isn't reported as checked", async () => {
    const source = getLaw("total + value > 1 && total + value < 1", "total === 99");
    expect(await compileAndCheck(source, "/tla-ts/law.ts")).toMatchObject({
      status: "error",
      failure: UNMET,
    });
  });

  it.each([1, 2])(
    "only the last state meets is reported as checked with workers: %i",
    async (workers) => {
      const source = getLaw("total === 4 && value === 2", "total === 4");
      expect(await compileAndCheckWith(source, "law.ts", { workers })).toMatchObject({
        status: "success",
        distinctStates: 5,
      });
    },
  );

  it("no call meets isn't reported as checked where the file only exports it from another", async () => {
    const files = new Map([["/tla-ts/law.ts", getLaw("value > 2", "total === 99")]]);
    const source = 'export { add, law } from "./law.ts";\n';
    expect(await compileAndCheckEdited(source, "/tla-ts/main.ts", [], files)).toMatchObject({
      status: "error",
      failure: UNMET,
    });
  });

  it("no call meets isn't reported as checked where the caller adds an invariant", async () => {
    const runtimeInvariants = [{ name: "TRUE", module: undefined, failure: undefined }];
    const source = getLaw("value > 2", "total === 99");
    expect(await compileAndCheckWith(source, "law.ts", { runtimeInvariants })).toMatchObject({
      status: "error",
      failure: UNMET,
    });
  });

  it("no call meets is left alone where the caller takes the law out of the config", async () => {
    const removed = [{ part: "config" as const, text: "INVARIANT law\n", replacement: "" }];
    const source = getLaw("value > 2", "total === 99");
    expect(await compileAndCheckEdited(source, "law.ts", removed)).toMatchObject({
      status: "success",
    });
    const contract = `export const half = (value: 2 | 4) => value / 2;
TLA.contract(half, ({ args, exit }) => {
  TLA.assume(args[0] > 4);
  return exit.ok;
});
`;
    expect(await compileAndCheckEdited(source + contract, "law.ts", removed)).toMatchObject({
      status: "error",
      failure: UNMET.replace("law", "halfContract"),
    });
  });

  it("some call meets is still reported as violated", async () => {
    const source = getLaw("total === 4 && value === 2", "total === 99");
    expect(await compileAndCheck(source, "law.ts")).toMatchObject({
      status: "invariant-violation",
    });
  });

  it("no call meets is named beside a contract that some call meets", async () => {
    const source = `${getLaw("value > 2", "total === 99")}export const half = (value: number) => value / 2;
TLA.contract(half, ({ args, exit }) => {
  TLA.assume(args[0] === 2);
  return exit.ok && exit.value === 1;
});
`;
    expect(await compileAndCheck(source, "law.ts")).toMatchObject({
      status: "error",
      failure: UNMET,
    });
  });
});
