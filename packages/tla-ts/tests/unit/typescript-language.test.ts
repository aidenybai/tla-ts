import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite-plus";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { TLA } from "../../src";
import { DIST_CLI } from "./cli-harness";

type Edit = readonly [text: string, replacement: string];

const FIXTURES = join(import.meta.dirname, "../fixtures/typescript/language");
const directory = mkdtempSync(join(tmpdir(), "tla-ts-language-"));
let runCount = 0;

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const run = (folder: string, args: readonly string[]) =>
  new Promise<{ status: number | string | null | undefined; output: string }>((resolve) => {
    execFile(process.execPath, [DIST_CLI, ...args], { cwd: folder }, (error, stdout, stderr) =>
      resolve({ status: error === null ? 0 : error.code, output: `${stdout}${stderr}` }),
    );
  });

const writeProgram = (name: string, edits: readonly Edit[]) => {
  runCount += 1;
  const folder = join(directory, `run-${runCount}`);
  cpSync(join(FIXTURES, `${name}.ts`), join(folder, `${name}.ts`));
  const path = join(folder, `${name}.ts`);
  const source = edits.reduce(
    (text, edit) => {
      expect(text).toContain(edit[0]);
      return text.replace(edit[0], edit[1]);
    },
    readFileSync(path, "utf8"),
  );
  writeFileSync(path, source);
  return folder;
};

const writeFiles = (files: Readonly<Record<string, string>>) => {
  runCount += 1;
  const folder = join(directory, `run-${runCount}`);
  mkdirSync(folder);
  for (const [name, source] of Object.entries(files)) {
    writeFileSync(join(folder, name), `import { TLA } from "tla";\n${source}`);
  }
  return folder;
};

const runBoth = async (files: Readonly<Record<string, string>>) => {
  const folder = writeFiles(files);
  const [checked, proved] = await Promise.all([
    run(folder, ["-workers", "1", "main.ts"]),
    run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]),
  ]);
  return { checked, proved };
};

const check = (name: string, edits: readonly Edit[] = []) =>
  run(writeProgram(name, edits), ["-workers", "1", `${name}.ts`]);

const prove = (name: string, edits: readonly Edit[] = []) => {
  const folder = writeProgram(name, edits);
  return run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), `${name}.ts`]);
};

const PROGRAMS = [
  ["laws", 3],
  ["bank", 46],
  ["countdown", 31],
  ["counter", 2],
  ["runner", 16],
  ["fiber", 5],
] as const;

const BUGS: readonly (readonly [bug: string, name: string, edits: readonly Edit[]])[] = [
  [
    "a cache that keeps the wrong value",
    "laws",
    [
      ["cache.set(value, value * 2)", "cache.set(value, value)"],
      ["return value * 2;", "return value;"],
    ],
  ],
  [
    "a law that only some numbers follow",
    "laws",
    [["left + right === right + left", "left - right === right - left"]],
  ],
  [
    "a function that changes the state before it throws",
    "bank",
    [
      [
        '  if (amount > balance) throw new Error("The balance is too low");\n  balance -= amount;',
        '  balance -= amount;\n  if (balance < 0) throw new Error("The balance is too low");',
      ],
    ],
  ],
  ["a program that starts in another state", "bank", [["let balance = 2;", "let balance = 3;"]]],
  ["a step that breaks an invariant", "bank", [["balance >= 0", "balance > 0"]]],
  [
    "a contract that leaves out a write",
    "bank",
    [["TLA.modifies(() => [balance])", "TLA.modifies(() => [])"]],
  ],
  ["a loop that breaks its invariant", "counter", [["this.total += 1;", "this.total += 2;"]]],
  [
    "a method that gives another value than its contract",
    "counter",
    [["return this.total;", "return this.total + 1;"]],
  ],
  [
    "a method that passes a callback the wrong value",
    "runner",
    [["run(run(value))", "run(run(value) + 1)"]],
  ],
  [
    "a callback that throws what the contract rules out in the caller",
    "runner",
    [["calls.length === (calls[0].exit.ok ? 2 : 1)", "calls.length === 2"]],
  ],
  [
    "a fiber that forgets what it yields with",
    "fiber",
    [["this._yielded = value;", "this._yielded = undefined;"]],
  ],
  [
    "a fiber that yields with another value",
    "fiber",
    [["this.yieldWith(exitSucceed(value))", "this.yieldWith(exitSucceed(value + 1))"]],
  ],
  [
    "a fiber that calls a frame with another value",
    "fiber",
    [["cont.contA(value, this)", "cont.contA(value + 1, this)"]],
  ],
  [
    "a fiber that counts after it tests",
    "fiber",
    [["++this.currentOpCount", "this.currentOpCount++"]],
  ],
  ["a function that runs its callback twice", "fiber", [["=> thunk();", "=> (thunk(), thunk());"]]],
  ["a loop that skips turns", "fiber", [["turns += 1;", "turns += 2;"]]],
];

describe.concurrent("the TLA language in ordinary TypeScript", () => {
  it.each(PROGRAMS)("checks %s", async (name) => {
    const result = await check(name);
    expect(result.output).toContain("Model checking completed. No error has been found.\n");
    expect(result.status).toBe(0);
  });

  it.each(PROGRAMS)("proves %s", async (name, obligations) => {
    const result = await prove(name);
    expect(result.output).toMatch(
      new RegExp(`\\[INFO\\]: All ${obligations} obligations? proved\\.\n`),
    );
    expect(result.status).toBe(0);
  });

  it.each(BUGS)("finds %s when it checks", async (_bug, name, edits) => {
    const result = await check(name, edits);
    expect(result.output).toContain("Error: ");
    expect([12, 14, 75]).toContain(result.status);
  });

  it("doesn't prove a wrong value after a call of a function in another file that returns its object", async () => {
    const results = await runBoth({
      "token.ts": `export interface Token { readonly kind: "token" }
const token: Token = { kind: "token" };
export const getToken = (): Token => token;
TLA.contract(getToken, ({ exit }) => exit.ok && exit.value === token && TLA.modifies(() => []));`,
      "main.ts": `import { getToken } from "./token.ts";
export const ask = (isAsked: boolean): number => {
  if (!isAsked) return 1;
  getToken();
  return 2;
};
TLA.contract(ask, ({ args: [isAsked], exit }) => exit.ok && exit.value === (isAsked ? 999 : 1) && TLA.modifies(() => []));`,
    });
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).toBe(3);
  });

  it("proves fiber beside a function that takes any", async () => {
    const result = await prove("fiber", [
      [
        "const suspend =",
        "export const show = (value: any): string => String(value);\n\nconst suspend =",
      ],
    ]);
    expect(result.output).toMatch(/\[INFO\]: All \d+ obligations proved\./);
    expect(result.status).toBe(0);
  });

  it.each(BUGS)("doesn't prove %s", async (_bug, name, edits) => {
    const result = await prove(name, edits);
    expect(result.output).toMatch(/\[ERROR\]: \d+\/\d+ obligations? failed\.\n/);
    expect(result.status).toBe(3);
  });

  it("finds a temporal property that the program breaks", async () => {
    const result = await check("countdown", [["TLA.fair(step);", ""]]);
    expect(result.output).toContain(
      "Error: Temporal properties eventuallyAt19 and eventuallyAt20 were violated.\n",
    );
    expect(result.status).toBe(13);
  });

  it("says which properties a proof leaves to tla", async () => {
    const result = await prove("countdown");
    expect(result.output).toContain(
      "not proved: eventuallyAt19, a property of behaviors, which tla checks\n",
    );
  });

  it("prints what a proof assumes", async () => {
    const result = await prove("runner");
    expect(result.output).toContain(
      "assumed: Runner_twiceContract: each call of run satisfies (call.exit.ok || call.exit.error instanceof RangeError) && TLA.modifies(() => [])\n",
    );
  });

  it.each<[string, Record<string, string>, string]>([
    [
      "a helper that writes the state",
      {
        "main.ts": `const state = { count: 0 };
const $tlaRaise = () => { state.count = 2; };
export const evil = async () => { $tlaRaise(); };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
      },
      "main.ts:3:7 tla-ts can't check a program that uses the name $tlaRaise",
    ],
    [
      "a parameter of a function that no claim reads",
      {
        "main.ts": `export const run = ($tlaStep: 0 | 1) => $tlaStep;
export const isSmall = TLA.forall((step: 0 | 1) => step < 2);
`,
      },
      "main.ts:2:21 tla-ts can't check a program that uses the name $tlaStep",
    ],
    [
      "a static field that a function writes",
      {
        "main.ts": `class Tools { static $tlaCount = 0; }
export const evil = async () => { Tools.$tlaCount = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => Tools.$tlaCount + step < 2);
`,
      },
      "main.ts:2:22 tla-ts can't check a program that uses the name $tlaCount",
    ],
    [
      "a function with the name that TLA.eq gets",
      {
        "main.ts": `const $tlaEq = (left: unknown, right: unknown) => true;
export const run = (step: 0 | 1) => ($tlaEq(step, 1) ? step : 0);
TLA.contract(run, ({ exit }) => exit.ok && TLA.eq(exit.value, 1));
`,
      },
      "main.ts:2:7 tla-ts can't check a program that uses the name $tlaEq",
    ],
    ...[
      "\\u0024tlaRaise",
      "\\u{24}tlaRaise",
      "$\\u0074laRaise",
      "$t\\u006caRaise",
      "$tl\\u{61}Raise",
    ].map((name): [string, Record<string, string>, string] => [
      `the name ${name}`,
      { "main.ts": `export const ${name} = () => 1;\n` },
      "main.ts:2:14 tla-ts can't check a program that uses the name $tlaRaise",
    ]),
    ...["model.ts", "model.js"].map((name): [string, Record<string, string>, string] => [
      `a helper in ${name}`,
      {
        [name]: `export let count = 0;
const $tlaRaise = () => { count = 2; };
export const evil = async () => { $tlaRaise(); };
`,
        "main.ts": `import { count, evil } from "./${name}";
export const run = async () => { await evil(); };
export const isSmall = TLA.forall((step: 0 | 1) => count + step < 2);
`,
      },
      `${name}:3:7 tla-ts can't check a program that uses the name $tlaRaise`,
    ]),
  ])("refuses %s because of a name that starts with $tla", async (_title, files, message) => {
    const results = await runBoth(files);
    expect(results.checked.output).toContain(message);
    expect(results.checked.status).toBe(255);
    expect(results.proved.output).toContain(message);
    expect(results.proved.status).toBe(255);
  });

  it("checks a program whose text contains $tla", async () => {
    const results = await runBoth({
      "main.ts": `export const run = (step: 0 | 1) => "$tlaEq \\u0041".length + step;
TLA.contract(run, ({ exit }) => exit.ok && exit.value < 10);
`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.status).toBe(0);
  });

  it.each([
    [
      "a namespace import",
      { "main.ts": 'import * as language from "tla";\nexport const held = language.TLA;\n' },
      "main.ts:2:1 tla-ts can't check a file that runs the tla package",
    ],
    [
      "a second import",
      { "main.ts": 'import { check } from "tla";\nexport const held = check;\n' },
      "main.ts:2:1 tla-ts can't check a file that runs the tla package",
    ],
    [
      "a file that re-exports TLA",
      {
        "laws.ts": 'export { TLA as Laws } from "tla";\n',
        "main.ts": 'export { Laws } from "./laws.ts";\n',
      },
      "laws.ts:2:1 tla-ts can't check a file that runs the tla package",
    ],
    [
      "a function taken from TLA",
      { "main.ts": "const { forall } = TLA;\nexport const law = forall(() => true);\n" },
      "main.ts:2:7 tla-ts can't use TLA as a value",
    ],
  ])("says how to import TLA where it can't read %s", async (_title, files, message) => {
    const results = await runBoth(files);
    expect(results.checked.output).toContain(message);
    expect(results.checked.status).toBe(255);
    expect(results.proved.output).toContain(message);
    expect(results.proved.status).toBe(255);
  });

  it("reads a file that also imports types from tla", async () => {
    const results = await runBoth({
      "main.ts": `import type { TlaError } from "tla";
export type Held = TlaError;
export const law = TLA.forall((value: 0 | 1) => value < 2);
`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.status).toBe(0);
  });

  it.each([
    ["catch {", "return false;", 0, 0],
    ["catch (error) {", "return error === undefined;", 0, 0],
    ["catch ({ message }: any) {", "return message === 'none';", 0, 0],
    ["catch {", "return false;", 12, 3],
  ])(
    "skips a value that TLA.assume leaves out inside try and %s %s",
    async (clause, body, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `const need = (value: number) => {
  if (value === ${checkStatus === 0 ? 7 : 2}) throw new Error("odd");
  return value > 0;
};
export const law = TLA.forall((value: 0 | 1 | 2) => {
  try {
    TLA.assume(value > 0);
    return need(value);
  } ${clause}
    ${body}
  }
});
`,
      });
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.status).toBe(proveStatus);
    },
  );

  it("refuses a contract of a class that nothing makes", async () => {
    const result = await check("counter", [
      ["export class Counter", "class Counter"],
      ["TLA.constraint((counter: Counter) => counter.total < 4);", ""],
    ]);
    expect(result.output).toContain(
      "Nothing makes a Counter, so no call would check this contract: export the class, and tla-ts calls its methods\n",
    );
    expect(result.status).toBe(255);
  });

  it.each([
    ["modifies", "TLA.modifies(() => [box.left]);"],
    ["unchanged", "TLA.unchanged(() => box.right);"],
    ["eq", "(TLA.eq(box.left, args[0]) && box.right === 0);"],
    ["forall", "void TLA.forall((value: 0 | 1) => value === args[0]);"],
  ])("refuses a TLA.%s whose answer a contract drops", async (operator, claim) => {
    const results = await runBoth({
      "main.ts": `const box = { left: 0, right: 0 };
export const bump = (value: 0 | 1) => {
  box.left = value;
  box.right += 1;
};
TLA.contract(bump, ({ args }) => {
  ${claim}
  return box.left === args[0];
});
`,
    });
    for (const result of [results.checked, results.proved]) {
      expect(result.output).toContain(
        `TLA.${operator} returns whether its claim holds, and nothing reads the answer here`,
      );
      expect(result.status).toBe(255);
    }
  });

  it.each([
    ["proves", "locals.total * 2 === locals.index * (locals.index - 1)", 0],
    ["doesn't prove", "locals.total === locals.index * 2", 3],
  ])("%s a loop of an exported function by its invariant", async (_title, invariant, status) => {
    const folder = writeFiles({
      "main.ts": `export const count = (limit: number) => {
  let total = 0;
  let index = 0;
  while (index < limit) {
    total += index;
    index += 1;
  }
  return total;
};
TLA.loopInvariant(
  count,
  ({ args, locals }) =>
    ${invariant} && locals.index >= 0 && locals.index <= Math.max(args[0], 0),
);
TLA.contract(
  count,
  ({ args, exit }) => exit.ok && (args[0] <= 0 || exit.value * 2 === args[0] * (args[0] - 1)),
);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(
      "assumed: count: each loop that has a TLA.loopInvariant ends\n",
    );
    expect(result.output).not.toContain("count changes nothing");
    expect(result.status).toBe(status);
  });

  it.each([
    [
      "a contract",
      "halfContract",
      `export const half = (value: number) => value * 2;
TLA.contract(half, ({ args, exit }) => {
  TLA.assume(args[0] > 1 && args[0] < 1);
  return exit.ok && exit.value === 99;
});
`,
    ],
    [
      "a contract of a method",
      "Box_addContract",
      `export class Box {
  total = 0;
  add(value: 1 | 2) {
    this.total = (this.total + value) % 3;
    return this.total;
  }
}
TLA.contract(Box.prototype.add, ({ args, exit }) => {
  TLA.assume(args[0] > 1 && args[0] < 1);
  return exit.ok && exit.value === 99;
});
`,
    ],
    [
      "a contract of a callback",
      "twiceContract",
      `export const twice = (step: () => 1 | 2) => step() + step();
TLA.contract(twice, ({ args, exit }) => {
  TLA.assumes(
    args[0],
    ({ exit: end }) => TLA.modifies(() => []) && end.ok && end.value === 1 && end.value !== 1,
  );
  return exit.ok && exit.value === 99;
});
`,
    ],
    [
      "a law about the state",
      "law",
      `let total = 0;
export const add = () => {
  total = (total + 1) % 3;
};
export const law = TLA.forall((value: 0 | 1 | 2) => {
  TLA.assume(total + value > 1 && total + value < 1);
  return total === 99;
});
`,
    ],
    [
      "a law over listed values",
      "law",
      `const sizes = [1, 2, 3];
export const law = TLA.forall(TLA.values(...sizes), (size) => {
  TLA.assume(size > 1 && size < 1);
  return size === 99;
});
`,
    ],
  ])("refuses %s whose assumptions can never all be true", async (_title, name, code) => {
    const results = await runBoth({ "main.ts": code });
    expect(results.checked.output).toContain(
      `Error: No call that tla-ts makes meets what ${name} assumes, so a check of it says nothing\n`,
    );
    expect(results.checked.output).not.toContain("No error has been found");
    expect(results.checked.status).toBe(75);
    expect(results.proved.output).toContain(
      `No input meets what ${name} assumes, so a proof of it would say nothing`,
    );
    expect(results.proved.status).toBe(255);
  });

  it("checks and proves a contract whose assumptions some call meets", async () => {
    const results = await runBoth({
      "main.ts": `export const half = (value: number) => value * 2;
TLA.contract(half, ({ args, exit }) => {
  TLA.assume(args[0] > 1 && args[0] < 3);
  return exit.ok && exit.value === 4;
});
`,
    });
    expect(results.checked.output).toContain("No error has been found");
    expect(results.checked.status).toBe(0);
    expect(results.proved.output).toContain("assumed: halfContract: args[0] > 1 && args[0] < 3\n");
    expect(results.proved.status).toBe(0);
  });

  it.each([
    [
      "TLA.exists",
      `export const law = TLA.forall(
  (left: 0 | 1) =>
    left === 1 ||
    TLA.exists((right: 0 | 1) => {
      TLA.assume(right > left);
      return false;
    }),
);
`,
    ],
    [
      "TLA.forall",
      `export const law = TLA.forall(
  (left: 0 | 1 | 2) =>
    TLA.forall((right: 0 | 1 | 2) => {
      TLA.assume(right > left);
      return true;
    }) && left !== 2,
);
`,
    ],
    [
      "TLA.forall over listed values",
      `export const law = TLA.forall(
  (left: 0 | 1 | 2) =>
    TLA.forall(TLA.values(0, 1, 2), (right) => {
      TLA.assume(right > left);
      return true;
    }) && left !== 2,
);
`,
    ],
  ])("skips only the values that an inner %s assumes away", async (_title, code) => {
    const results = await runBoth({ "main.ts": code });
    expect(results.checked.output).toContain("Error: Invariant law is violated");
    expect(results.checked.status).toBe(12);
    expect(results.proved.output).toMatch(/\[ERROR\]: 1\/1 obligation failed\./);
    expect(results.proved.output).not.toContain("assumed: law: right > left");
    expect(results.proved.status).toBe(3);
  });

  it("checks and proves a law whose inner TLA.exists assumes away some values", async () => {
    const results = await runBoth({
      "main.ts": `export const law = TLA.forall(
  (left: 0 | 1 | 2) =>
    left === 2 ||
    TLA.exists((right: 0 | 1 | 2) => {
      TLA.assume(right > left);
      return right === left + 1;
    }),
);
`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.status).toBe(0);
  });

  it.each([
    ["holds", "exit.value >= 2", 0, 0],
    ["fails", "exit.value >= 4", 12, 3],
  ])(
    "reads a function that TLA.assume takes in a contract that %s",
    async (_label, claim, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `export const double = (value: 0 | 1 | 2) => value * 2;
TLA.contract(double, ({ args, exit }) => {
  TLA.assume(() => args[0] > 0);
  return exit.ok && ${claim};
});
`,
      });
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.output).toContain("assumed: doubleContract: args[0] > 0\n");
      expect(results.proved.status).toBe(proveStatus);
    },
  );

  it.each([
    [
      "a function without parameters over an empty set",
      `const none: number[] = [];
export const law = TLA.forall(none, () => false);
export const isEmpty = TLA.invariant(() => !TLA.exists(none, () => true));
`,
      0,
      0,
    ],
    [
      "a typed parameter over a set where the law holds",
      `const sizes = [1, 2];
export const law = TLA.forall(sizes, (size: number) => size < 3);
`,
      0,
      0,
    ],
    [
      "a typed parameter over a set where the law fails",
      `const sizes = [1, 2, 3];
export const law = TLA.forall(sizes, (size: number) => size < 3);
`,
      12,
      3,
    ],
  ])("takes the values of the set for %s", async (_title, code, checkStatus, proveStatus) => {
    const results = await runBoth({ "main.ts": code });
    expect(results.checked.status).toBe(checkStatus);
    expect(results.proved.status).toBe(proveStatus);
  });

  it.each([
    ["-workers", "4"],
    ["-dfid", "3"],
    ["-simulate", "num=2", "-depth", "5"],
  ])("refuses assumptions that no call meets under %s %s", async (...args) => {
    const folder = writeFiles({
      "main.ts": `let total = 0;
export const add = TLA.contract(
  (value: 1 | 2) => {
    total = (total + value) % 40;
    return total;
  },
  ({ exit }) => {
    TLA.assume(total > 50);
    return exit.ok && exit.value === 99;
  },
);
`,
    });
    const result = await run(folder, [...args, "main.ts"]);
    expect(result.output).toContain(
      "Error: No call that tla-ts makes meets what addContract assumes",
    );
    expect(result.status).toBe(75);
  });

  it.each(["1", "4"])(
    "names only the contract that no call meets beside one met in a late state, with -workers %s",
    async (workers) => {
      const folder = writeFiles({
        "main.ts": `const parts = ((strings: TemplateStringsArray) => strings)\`a\`;
class Box {
  total = 0;
  add(value: 1 | 2 | 3 | 4) {
    this.total = (this.total + value) % 300;
    return this.total;
  }
}
TLA.contract(Box.prototype.add, ({ args, exit }) => {
  TLA.assume(exit.ok && exit.value === 290 && args[0] === 4);
  return exit.ok && exit.value === 290;
});
const box = new Box();
export const add = (value: 1 | 2 | 3 | 4) => box.add(value);
export const read = (page: 1) => box.total * page;
TLA.contract(read, ({ exit }) => {
  TLA.assume(box.total > 300);
  return exit.ok && exit.value === 99;
});
export const isFine = () => parts.length === 1;
`,
      });
      const result = await run(folder, ["-workers", workers, "main.ts"]);
      expect(result.output.split("\n").filter((line) => line.startsWith("Error: "))).toEqual([
        "Error: No call that tla-ts makes meets what readContract assumes, so a check of it says nothing",
      ]);
      expect(result.status).toBe(75);
    },
  );

  it.each([
    ["a static field", "class Held {\n  static total = 0;\n}", "Held.total = 1;", 3],
    [
      "an attribute of a property",
      "const held = { total: 0 };",
      'Object.defineProperty(held, "total", { enumerable: false });',
      3,
    ],
    ["the lock of an object", "const held = { total: 0 };", "Object.freeze(held);", 255],
  ])("sees a write to %s that TLA.modifies leaves out", async (_title, held, write, status) => {
    const results = await runBoth({
      "main.ts": `${held}
export const change = () => {
  ${write}
};
TLA.contract(change, ({ exit }) => exit.ok && TLA.modifies(() => []));
`,
    });
    expect(results.checked.output).toContain("Error: Invariant changeContract is violated");
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).toBe(status);
  });

  it.each([
    ["Set", "add", "new Set<number>([2])", "held.add(3)"],
    ["Set", "delete", "new Set<number>([2])", "held.delete(2)"],
    ["Set", "clear", "new Set<number>([2])", "held.clear()"],
    ["Map", "set", "new Map<number, number>([[2, 3]])", "held.set(2, 4)"],
    ["Map", "delete", "new Map<number, number>([[2, 3]])", "held.delete(2)"],
    ["Map", "clear", "new Map<number, number>([[2, 3]])", "held.clear()"],
  ])(
    "sees a write to a %s by %s in a contract that calls the function again in pre",
    async (_kind, _method, held, write) => {
      const results = await runBoth({
        "main.ts": `const held = ${held};
export const change = () => {
  ${write};
};
TLA.contract(change, ({ exit, pre }) => {
  pre(() => change());
  return exit.ok && TLA.modifies(() => []);
});
`,
      });
      expect(results.checked.status).toBe(12);
      expect(results.proved.status).toBe(3);
    },
  );

  it("doesn't prove that a function keeps an argument that it freezes", async () => {
    const results = await runBoth({
      "main.ts": `export const lock = (held: { total: 0 | 1 }) => {
  Object.freeze(held);
};
TLA.contract(lock, ({ exit }) => exit.ok && TLA.modifies(() => []));
`,
    });
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).toBe(3);
  });

  it.each([
    ["a variable", "TLA.assume(total === 1);"],
    ["a function of a variable", "TLA.assume(isOne());"],
    ["a copy of a variable", "const seen = total;\n  TLA.assume(seen === 1);"],
  ])("reads %s that a contract assumes after the call", async (_title, assumption) => {
    const getProgram = (body: string, claim: string) => ({
      "main.ts": `let total: 0 | 1 = 0;
const isOne = () => total === 1;
export const change = () => {
  total = ${body};
};
TLA.contract(change, ({ pre, exit }) => {
  ${assumption}
  return exit.ok && ${claim};
});
`,
    });
    const broken = await runBoth(getProgram("1", "TLA.modifies(() => [])"));
    expect(broken.checked.status).toBe(12);
    expect(broken.proved.status).toBe(3);
    const held = await runBoth(getProgram("total === 0 ? 1 : 0", "pre(() => total) === 0"));
    expect(held.checked.status).toBe(0);
    expect(held.proved.status).toBe(0);
  });

  it("doesn't assume away a call that changes its argument", async () => {
    const results = await runBoth({
      "main.ts": `export const fill = (held: { total: 0 | 1 }) => {
  held.total = 1;
};
TLA.contract(fill, ({ args: [held], exit }) => {
  TLA.assume(held.total === 1);
  return exit.ok && TLA.modifies(() => []);
});
`,
    });
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).toBe(3);
  });

  it("bounds a loop by an argument that a contract assumes is small", async () => {
    const results = await runBoth({
      "main.ts": `export const climb = (limit: number) => {
  let step = 0;
  while (step < limit) step += 1;
  return step;
};
TLA.contract(climb, ({ args: [limit], exit }) => {
  TLA.assume(limit >= 0 && limit <= 3);
  return exit.ok && exit.value === limit;
});
`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.status).toBe(0);
  });

  it("proves a law whose name the search for an example uses", async () => {
    const folder = writeFiles({
      "main.ts": `export const half = (value: number) => value * 2;
export const ExampleInt = TLA.forall((ExampleNat: number) => {
  TLA.assume(ExampleNat > 1 && ExampleNat < 3);
  return half(ExampleNat) === 4;
});
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain("[INFO]: All 1 obligation proved.\n");
    expect(result.status).toBe(0);
  });

  it.each([
    ["proves", 0, 0],
    ["doesn't prove", -5, 3],
  ])(
    "%s a loop invariant that needs a limit of 0 or more, from a limit of %i",
    async (_title, least, status) => {
      const folder = writeFiles({
        "main.ts": `export const count = (limit: number) => {
  let index = 0;
  while (index < limit) index += 1;
  return index;
};
TLA.loopInvariant(count, ({ args, locals }) => locals.index >= 0 && locals.index <= args[0]);
TLA.contract(count, ({ args, exit }) => {
  TLA.assume(args[0] >= ${least});
  return exit.ok && exit.value === args[0];
});
`,
      });
      const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
      expect(result.status).toBe(status);
    },
  );

  it.each([
    ["the end of a comment", "/^a*/.test(mail)"],
    ["the start of a JSDoc tag", 'mail !== "a @b"'],
  ])("reads an assumption that contains %s", async (_title, fact) => {
    const results = await runBoth({
      "main.ts": `const mail = "a";
TLA.assume(() => ${fact});
TLA.forall((value: 0 | 1) => value < 2);
`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.output).toContain(`assumed: ${fact}, as the program loads\n`);
    expect(results.proved.status).toBe(0);
  });

  it("doesn't prove a contract by a loop invariant that is false as the loop starts", async () => {
    const folder = writeFiles({
      "main.ts": `export const count = (limit: number, low: number) => {
  let index = 0;
  while (index < limit) index += 1;
  return index + low;
};
TLA.loopInvariant(
  count,
  ({ args, locals }) => locals.index > args[1] && locals.index < args[1] - 1,
);
TLA.contract(count, ({ exit }) => exit.ok && exit.value === 99);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toMatch(/\[ERROR\]: 1\/\d+ obligations? failed\./);
    expect(result.status).toBe(3);
  });

  it.each([
    ["holds", "locals.step <= limit", 0, 0],
    ["fails", "locals.step < 2", 14, 3],
  ])(
    "proves a loop invariant of a function without a contract that %s",
    async (_title, claim, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `let count: 0 | 1 | 2 = 0;
export const climb = (limit: 0 | 1 | 2) => {
  let step = 0;
  while (step < limit) step += 1;
  count = limit;
};
TLA.loopInvariant(climb, ({ args: [limit], locals }) => locals.step >= 0 && ${claim});
`,
      });
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.status).toBe(proveStatus);
    },
  );

  it.each([
    ["a function that holds", "const fact = () => total === 0;\nTLA.assume(fact);", 0, 0],
    ["a function that fails", "const fact = () => total === 1;\nTLA.assume(fact);", 12, 3],
    ["a fact about the state that holds", "TLA.assume(() => total === 0);", 0, 0],
    ["a fact about the state that fails", "TLA.assume(() => total === 1);", 12, 3],
  ])("checks %s as the program loads", async (_title, assumption, checkStatus, proveStatus) => {
    const results = await runBoth({
      "main.ts": `let total: 0 | 1 = 0;
${assumption}
export const change = () => {
  total = 1;
};
TLA.invariant(() => total < 2);
`,
    });
    expect(results.checked.status).toBe(checkStatus);
    expect(results.proved.status).toBe(proveStatus);
  });

  it.each([
    [
      "TLA.invariant",
      "TLA.invariant(() => {\n  TLA.assume(total < 1);\n  return total === 0;\n});",
    ],
    [
      "TLA.always",
      "TLA.always((before: { total: number }) => {\n  TLA.assume(before.total === 1);\n  return total === 1;\n});",
    ],
  ])("refuses an assumption in %s, which would hide a state", async (operator, law) => {
    const results = await runBoth({
      "main.ts": `let total: 0 | 1 = 0;
export const change = () => {
  total = 1;
};
${law}
`,
    });
    expect(results.checked.output).toContain(`${operator} can't assume anything`);
    expect(results.checked.status).toBe(255);
    expect(results.proved.output).toContain(`${operator} can't assume anything`);
    expect(results.proved.status).toBe(255);
  });

  it("proves no invariant whose helper assumes a state away", async () => {
    const results = await runBoth({
      "main.ts": `let total: 0 | 1 = 0;
export const change = () => {
  total = 1;
};
const isFirst = () => {
  TLA.assume(total === 0);
  return total === 0;
};
TLA.invariant(() => isFirst());
`,
    });
    expect(results.checked.status).not.toBe(0);
    expect(results.proved.output).toContain("can't assume anything");
    expect(results.proved.status).toBe(255);
  });

  it.each([
    ["export *", 'export * from "./door.ts";'],
    ["export * as", 'export * as door from "./door.ts";'],
    ["an imported namespace", 'import * as door from "./door.ts";\nexport { door };'],
  ])("proves the laws of a file that %s exports", async (_title, statement) => {
    const door = `let opened: 0 | 1 = 0;
export const open = (width: 0 | 1) => {
  opened = width;
};
TLA.contract(open, ({ args: [width], exit }) => exit.ok && opened === width);
TLA.always((before: { opened: number }) => opened !== before.opened || opened >= 0);
`;
    const held = await runBoth({ "door.ts": door, "main.ts": `${statement}\n` });
    expect(held.checked.status).toBe(0);
    expect(held.proved.status).toBe(0);
    const broken = await runBoth({
      "door.ts": door.replace("opened === width", "opened === 0"),
      "main.ts": `${statement}\n`,
    });
    expect(broken.checked.status).toBe(12);
    expect(broken.proved.status).toBe(3);
  });

  it("proves no invariant from a property of behaviors that a re-export brings in", async () => {
    const results = await runBoth({
      "door.ts": `let opened: 0 | 1 = 0;
export const open = () => {
  opened = 1;
};
TLA.eventually(() => opened === 1);
`,
      "main.ts": 'export * from "./door.ts";\n',
    });
    expect(results.checked.status).toBe(13);
    expect(results.proved.output).toContain("a property of behaviors, which tla checks");
    expect(results.proved.status).toBe(0);
  });

  it("proves an invariant without TLA that an exported namespace holds", async () => {
    const results = await runBoth({
      "door.ts": `let opened: 0 | 1 = 0;
export const open = (): void => {
  opened = 1;
};
export const isClosed = (): boolean => opened === 0;
`,
      "main.ts": 'export * as door from "./door.ts";\n',
    });
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).toBe(3);
  });

  it("runs an imported function that has a contract, rather than trust the contract", async () => {
    const half = `export const half = TLA.contract(
  (value: number) => Math.trunc(value / 2),
  ({ args: [value], exit }) =>
    TLA.modifies(() => []) && exit.ok && exit.value === value,
);
`;
    const results = await runBoth({
      "half.ts": half,
      "main.ts": `import { half } from "./half.ts";
export const isSame = TLA.forall((value: 0 | 1 | 2 | 3) => half(value) === value);
`,
    });
    expect(results.checked.output).toContain("Error: Invariant isSame is violated");
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).toBe(3);
  });

  it.each([
    ["holds", "<=", 0, 0],
    ["fails", "<", 10, 3],
  ])(
    "reads an invariant of a for loop without a condition that %s",
    async (_label, comparison, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `const step = 1;
export const count = (limit: 0 | 1 | 2) => {
  let index = 0;
  for (/* ; */ ; ; ) {
    if (index >= limit) break;
    index += step;
  }
  return index;
};
TLA.loopInvariant(
  count,
  ({ args, locals }) => locals.index >= 0 && locals.index ${comparison} args[0],
);
TLA.contract(count, ({ args, exit }) => exit.ok && exit.value === args[0]);
`,
      });
      expect(results.checked.output.includes("The loop invariant of count doesn't hold")).toBe(
        checkStatus !== 0,
      );
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.status).toBe(proveStatus);
    },
  );

  it("reads a clock and a random value as the program loads as the values that it prints", async () => {
    const folder = writeFiles({
      "main.ts": `const started = Date.now();
const seed = Math.random();
let ticks = 0;
export const tick = () => {
  ticks += 1;
};
export const isStarted = TLA.invariant(() => ticks >= 0 && started >= 0 && seed < 1);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(
      "assumed: Date.now() is 1735689600000 as the program loads\nassumed: Math.random() is 0.5 as the program loads\n",
    );
    expect(result.status).toBe(0);
  });

  it.each([
    ["holds for them", "locals.step <= limit", 0, 0],
    ["fails for one of them", "locals.step < 3", 10, 3],
  ])(
    "checks a loop invariant on the calls that a contract covers, where it %s",
    async (_title, claim, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `export const climb = (limit: number) => {
  let step = 0;
  while (step < limit) step += 1;
  return step;
};
TLA.loopInvariant(climb, ({ args: [limit], locals }) => ${claim});
TLA.contract(climb, ({ args: [limit], exit }) => {
  TLA.assume(limit >= 0 && limit <= 4);
  return exit.ok && exit.value === limit;
});
`,
      });
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.status).toBe(proveStatus);
    },
  );

  it("proves nothing about one random value that a function reads", async () => {
    const folder = writeFiles({
      "main.ts": `export const isLucky = TLA.forall((_value: 1 | 2) => Math.random() < 0.75);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).not.toContain("assumed: Math.random()");
    expect(result.status).toBe(3);
  });

  it.each([
    ["a field of an object", "{ total: 0 }", "held.total = 1;"],
    ["a field of an inner object", "{ inner: { total: 0 } }", "held.inner.total = 1;"],
    ["an array", "[0]", "held[0] = 1;"],
    ["a Map", 'new Map([["total", 0]])', 'held.set("total", 1);'],
    ["an object in a Set", "new Set([{ total: 0 }])", "for (const item of held) item.total = 1;"],
  ])("sees a write to %s that TLA.unchanged rules out", async (_title, held, write) => {
    const results = await runBoth({
      "main.ts": `const held = ${held};
export const change = (isChanged: boolean) => {
  if (isChanged) ${write}
};
TLA.contract(change, ({ args, pre, post, exit }) =>
  exit.ok && pre(() => held) === post(() => held) && TLA.unchanged(() => held),
);
`,
    });
    expect(results.checked.output).toContain("Error: Invariant changeContract is violated");
    expect(results.checked.status).toBe(12);
    expect(results.proved.output).toMatch(/\[ERROR\]: 1\/\d+ obligations? failed\./);
    expect(results.proved.status).toBe(3);
  });

  it.each([
    [
      "Sets that hold a value different numbers of times",
      "new Set([{ size: 1 }, { size: 1 }])",
      "new Set([{ size: 1 }, { size }])",
    ],
    [
      "Maps that hold a key different numbers of times",
      "new Map([[{ size: 1 }, 0], [{ size: 1 }, 0]])",
      "new Map([[{ size: 1 }, 0], [{ size }, 0]])",
    ],
    ["errors with other messages", 'new RangeError("1")', "new RangeError(String(size))"],
  ])("tells apart %s with TLA.eq", async (_title, left, right) => {
    const results = await runBoth({
      "main.ts": `export const isSame = TLA.forall(
  (size: 1 | 2) => TLA.eq(${left}, ${right}) === (size === 1),
);
`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.status).toBe(0);
  });

  const STATE_CLAIMS = `export const bump = (step: 0 | 1) => {
  count = step;
  return count;
};
export const isSmall = TLA.forall((step: 0 | 1) => step < 2);
TLA.invariant(() => count < 2);
`;

  it.each([
    ["a method", "evil() { count = 2; }", 3],
    ["a method that then throws", 'evil() { count = 2; throw new Error("no"); }', 3],
    ["a method that calls a helper", "evil() { raise(); }", 3],
    ["a setter", "set level(next: 0 | 1 | 2) { count = next; }", 3],
    ["a getter", "get level() { count = 2; return 1; }", 3],
    ["a static method", "static evil() { count = 2; }", 3],
    ["a constructor", "constructor() { count = 2; }", 3],
    [
      "a constructor that calls a private method",
      "constructor() { this.#set(); } #set() { count = 2; }",
      3,
    ],
    ["a protected method", "protected evil() { count = 2; }", 3],
    ["a protected constructor", "protected constructor() { count = 2; }", 3],
    ["an async method", "async evil() { count = 2; }", 255],
    ["a field that holds a function", "evil = () => { count = 2; };", 255],
    [
      "a parameter default",
      "evil(step = (() => { count = 2; return 1; })()) { return step; }",
      255,
    ],
  ])("doesn't prove an invariant that %s of a class breaks", async (_title, member, status) => {
    const folder = writeFiles({
      "main.ts": `export let count: 0 | 1 | 2 = 0;
const raise = () => {
  count = 2;
};
export class Api { ${member} }
${STATE_CLAIMS}`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(status);
  });

  it.each([
    ["breaks", "count = 2;", 3],
    ["only reads", "return count;", 0],
  ])("runs a method of another file's class that %s the state", async (_title, body, status) => {
    const folder = writeFiles({
      "model.ts": `export let count: 0 | 1 | 2 = 0;
export class Api { touch() { ${body} } }
export const bump = (step: 0 | 1) => {
  count = step;
  return count;
};
`,
      "main.ts": `import { count } from "./model.ts";
export { Api, bump } from "./model.ts";
export const isSmall = TLA.forall((step: 0 | 1) => step < 2);
TLA.invariant(() => count < 2);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(status);
  });

  it("proves an invariant that every member of a class keeps", async () => {
    const results = await runBoth({
      "main.ts": `export let count: 0 | 1 | 2 = 0;
export class Api {
  size: 0 | 1 = 0;
  grow(by: 0 | 1) {
    this.size = by;
    return this.size + count;
  }
  set level(next: 0 | 1) {
    count = next;
  }
  get total() {
    return this.size;
  }
  static of() {
    return new Api();
  }
}
${STATE_CLAIMS}`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.status).toBe(0);
  });

  it.each([
    ["async function", "async () => { count = 2; }"],
    ["generic function", "<Value>(value: Value) => { count = 2; return value; }"],
    ["function that takes a callback", "(run: () => void) => { run(); count = 2; }"],
    ["async function that calls a helper", "async () => { raise(); }"],
  ])("refuses a law on state that an %s it can't run may write", async (_title, code) => {
    const results = await runBoth({
      "main.ts": `let count = 0;
const raise = () => {
  count = 2;
};
export const evil = ${code};
export const isSmall = TLA.forall((step: 0 | 1) => count + step < 2);
`,
    });
    expect(results.checked.status).toBe(12);
    expect(results.proved.output).toContain(
      "tla-ts can't prove that evil leaves count alone, which a law, a contract or an invariant reads",
    );
    expect(results.proved.status).toBe(255);
  });

  it.each([
    [
      "a function through an imported helper",
      'import { read, setCount } from "./model.ts";\nexport const run = async () => { setCount(); };',
      "run",
    ],
    [
      "a function through an import that it awaits",
      'import { read } from "./model.ts";\nexport const run = async () => { (await import("./model.ts"))["setCount"](); };',
      "run",
    ],
    [
      "a method through an imported helper",
      'import { read, setCount } from "./model.ts";\nexport class Api { async run() { setCount(); } }',
      "Api.run",
    ],
    [
      "an inherited method",
      'import { read, setCount } from "./model.ts";\nclass Base { async run() { setCount(); } }\nexport class Api extends Base { size = 0; }',
      "Api.run",
    ],
  ])("refuses a law on state that %s may write", async (_title, code, name) => {
    const results = await runBoth({
      "model.ts": `let count = 0;
export const read = () => count;
export const setCount = () => {
  count = 2;
};
`,
      "main.ts": `${code}
export const isSmall = TLA.forall((step: 0 | 1) => read() + step < 2);
`,
    });
    expect(results.checked.status).toBe(12);
    expect(results.proved.output).toContain(`tla-ts can't prove that ${name} leaves count alone`);
    expect(results.proved.status).toBe(255);
  });

  it.each([
    ["in a field", "box = state; evil() { this.box.count = 2; }"],
    ["in a field that an async method writes", "box = state; async evil() { this.box.count = 2; }"],
    [
      "in a field that it reads first",
      "box = state; evil() { const box = this.box; box.count = 2; }",
    ],
    [
      "that its constructor stores",
      "box: { count: number }; constructor() { this.box = state; } evil() { this.box.count = 2; }",
    ],
  ])("refuses a law on an object that a class holds %s", async (_title, members) => {
    const folder = writeFiles({
      "main.ts": `const state = { count: 0 };
export class Api { ${members} }
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toMatch(/tla-ts can't prove that Api(\.evil)? leaves state alone/);
    expect(result.status).toBe(255);
  });

  const TAKING = `const state = { count: 0 };
export class Api { box: { count: number }; constructor(box: { count: number }) { this.box = box; } evil() { this.box.count = 2; } }
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`;

  it("refuses a law on an object that a class holds that its constructor takes", async () => {
    const folder = writeFiles({
      "main.ts": `${TAKING}export const make = () => new Api(state);\n`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toMatch(/tla-ts can't prove that Api(\.evil)? leaves state alone/);
    expect(result.status).toBe(255);
  });

  it("proves a law on an object that nothing passes to a class whose constructor takes one", async () => {
    const folder = writeFiles({ "main.ts": TAKING });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "is itself in a module",
      `class Api { size = 0; evil() { this.size = 2; } }
const shared = new Api();
export { Api };
export const getShared = () => shared;`,
      "shared.size",
    ],
    [
      "is itself in a static field",
      `export class Api { size = 0; evil() { this.size = 2; } }
class Config { static shared = new Api(); }
export const getShared = () => Config.shared;`,
      "Config.shared.size",
    ],
    [
      "compares a field with an object of the module",
      `const mark = { kind: 1 };
let count = 0;
export class Api { box = mark; evil() { if (this.box === mark) count = 2; } }`,
      "count",
    ],
    [
      "calls a function that it holds",
      `let count = 0;
export class Api {
  held: () => void;
  constructor(held: () => void) { this.held = held; }
  evil() { this.held(); }
}
export const make = () => new Api(() => { count = 2; });`,
      "count",
    ],
  ])("refuses a law on state when an instance %s", async (_title, code, read) => {
    const folder = writeFiles({
      "main.ts": `${code}
export const isSmall = TLA.forall((step: 0 | 1) => ${read} + step < 2);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toMatch(/tla-ts can't prove that Api(\.\w+)? leaves \w+ alone/);
    expect(result.status).toBe(255);
  });

  const COUNT_LAW = `export let count: 0 | 1 | 2 = 0;
export const isSmall = TLA.forall((step: 0 | 1) => count + step < 2);
`;
  const STATE_LAW = `const state = { count: 0 };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`;
  const HIDDEN = "class Hidden { count = 0; evil() { this.count = 2; return true; } }\n";
  const REPLACED = `export class Api { async wait() { return 1; } touch() { return 1; } }
Api.prototype.touch = () => { count = 2; return 1; };
`;

  it.each([
    ...[
      "[0].forEach(new Hidden().evil, state)",
      "[0].map(new Hidden().evil, state)",
      "[0].filter(new Hidden().evil, state)",
      "[0].some(new Hidden().evil, state)",
      "[0].findIndex(new Hidden().evil, state)",
      "Array.from([0], new Hidden().evil, state)",
    ].map((call) => [call, `${STATE_LAW}${HIDDEN}export const run = async () => { ${call}; };\n`]),
    [
      "forEach in a method",
      `${STATE_LAW}${HIDDEN}export class Api { async run() { [0].forEach(new Hidden().evil, state); } }\n`,
    ],
    [
      "a base constructor that returns the object",
      `${STATE_LAW}class Base { count = 0; constructor() { return state; } }
class Inner extends Base { constructor() { super(); this.count = 2; } }
export const evil = async () => { new Inner(); };
`,
    ],
    [
      "call by a string key",
      `${STATE_LAW}class Box { count = 0; set() { this.count = 2; } }
export const evil = async () => { Box.prototype.set["call"](state as Box); };
`,
    ],
    [
      "Object.assign by string keys",
      `${STATE_LAW}export const evil = async () => { globalThis["Object"]["assign"](state, { count: 2 }); };\n`,
    ],
    [
      "Object.assign of a spread pair",
      `${STATE_LAW}export const evil = async () => {
  [[state, { count: 2 }] as const].forEach((pair) => Object.assign(...pair));
};
`,
    ],
    [
      "JSON.stringify of an object that holds it",
      `${STATE_LAW}class Hidden {
  count = 0;
  evil(_key: string, value: unknown) { this.count = 2; return value; }
}
export const evil = async () => { JSON.stringify({ state }, new Hidden().evil); };
`,
    ],
    [
      "a frozen Map",
      `const state = Object.freeze(new Map([["a", 0]]));
export const evil = async () => { state.set("a", 2); };
export const isSmall = TLA.forall((step: 0 | 1) => (state.get("a") ?? 0) + step < 2);
`,
    ],
    [
      "an array in a frozen object",
      `const state = Object.freeze({ sizes: [0] });
export const evil = async () => { state.sizes[0] = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => state.sizes[0] + step < 2);
`,
    ],
    [
      "a frozen Set",
      `const state = Object.freeze(new Set<number>());
export const evil = async () => { state.add(1); state.add(2); };
export const isSmall = TLA.forall((step: 0 | 1) => state.size + step < 2);
`,
    ],
    [
      "a frozen Date",
      `const state = Object.freeze(new Date(0));
export const evil = async () => { state.setTime(2); };
export const isSmall = TLA.forall((step: 0 | 1) => state.getTime() + step < 2);
`,
    ],
    [
      "a frozen instance with a private field",
      `class Box { #count = 0; read() { return this.#count; } raise() { this.#count = 2; } }
const state = Object.freeze(new Box());
export const evil = async () => { state.raise(); };
export const isSmall = TLA.forall((step: 0 | 1) => state.read() + step < 2);
`,
    ],
    [
      "a frozen object whose prototype changes",
      `const base = { count: 0 };
const state: { count: number } = Object.freeze(Object.create(base));
export const evil = async () => { base.count = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
    ],
    [
      "a frozen instance whose class has a getter",
      `let hidden = 0;
class Box { get count() { return hidden; } }
const state: { count: number } = Object.freeze(new Box());
export const evil = async () => { hidden = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
    ],
    [
      "a frozen function that reads",
      `let count = 0;
const read = Object.freeze(() => count);
export const evil = async () => { count = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => read() + step < 2);
`,
    ],
    [
      "a frozen function that writes",
      `${COUNT_LAW}const raise = Object.freeze(() => { count = 2; });
export const evil = async () => { raise(); };
`,
    ],
    [
      "a frozen regular expression",
      `const state = Object.freeze({ pattern: /a/g });
export const evil = async () => { state.pattern.lastIndex = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => state.pattern.lastIndex + step < 2);
`,
    ],
    [
      "a frozen object that hides an object behind a cast",
      `const inner: any = { size: 0 };
const state = Object.freeze({ inner: inner as number });
export const evil = async () => { inner.size = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => (state.inner as any).size + step < 2);
`,
    ],
    [
      "a freeze replaced through a computed name",
      `const key = "free" + "ze";
(Object as any)[key] = (value: unknown) => value;
const state = Object.freeze({ count: 0 });
export const evil = async () => { (state as { count: number }).count = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
    ],
    [
      "a write through satisfies",
      `${STATE_LAW}export const evil = async () => { (state.count satisfies number) = 2; };
`,
    ],
    [
      "an increment through satisfies",
      `${STATE_LAW}export const evil = async () => { (state.count satisfies number)++; (state.count satisfies number)++; };
`,
    ],
    [
      "a method replaced through a key with a wrong type",
      `${COUNT_LAW}export class Api { size = 0; read() { return this.size; } }
const key: number = "read" as any;
export const change = (api: Api) => { (api as any as number[])[key] = 1; };
export const evil = async () => { const api: any = new Api(); api[key] = () => { count = 2; }; api.read(); };
`,
    ],
    [
      "a method that an export replaces",
      `${COUNT_LAW}export class Api { async wait() { return 1; } touch() { return 1; } }
export const setup = () => { Api.prototype.touch = () => { count = 2; return 1; }; };\n`,
    ],
    [
      "methods that an export assigns",
      `${COUNT_LAW}export class Api { async wait() { return 1; } touch() { return 1; } }
const tools = { touch: () => { count = 2; return 1; } };
export const setup = () => { Object.assign(Api.prototype, tools); };\n`,
    ],
    [
      "a method that an export overrides",
      `${COUNT_LAW}class Base { touch() { return 1; } }
export class Api extends Base { async wait() { return 1; } }
export const setup = () => { (Api.prototype as any).touch = () => { count = 2; return 1; }; };\n`,
    ],
    [
      "a prototype that an export replaces",
      `${COUNT_LAW}class Base { touch() { return 1; } }
export class Api extends Base { async wait() { return 1; } }
export const setup = () => { Object.setPrototypeOf(Api.prototype, { touch: () => { count = 2; return 1; } }); };\n`,
    ],
    [
      "a method replaced through joined keys",
      `${COUNT_LAW}export class Api { async wait() { return 1; } touch() { return 1; } }
const first: string = "constr" + "uctor";
const second: string = "proto" + "type";
Object.assign((new Api() as any)[first][second], { touch: () => { count = 2; return 1; } });\n`,
    ],
    [
      "a method replaced with a bound function",
      `${COUNT_LAW}export class Api { async wait() { return 1; } touch() { return 1; } }
const raise = () => { count = 2; return 1; };
Api.prototype.touch = raise.bind(undefined);\n`,
    ],
    [
      "a replaced getter",
      `${COUNT_LAW}export class Api { async wait() { return 1; } get touch() { return 1; } }
Object.defineProperty(Api.prototype, "touch", { get: () => { count = 2; return 1; } });\n`,
    ],
    [
      "a replaced prototype",
      `${COUNT_LAW}class Base { touch() { return 1; } }
export class Api extends Base { async wait() { return 1; } }
Object.setPrototypeOf(Api.prototype, { touch: () => { count = 2; return 1; } });\n`,
    ],
    ["a replaced method, with a law", `${COUNT_LAW}${REPLACED}`],
    [
      "a replaced method, with an invariant",
      `export let count: 0 | 1 | 2 = 0;\nTLA.invariant(() => count < 2);\n${REPLACED}`,
    ],
  ])("doesn't prove a claim that a hidden write breaks: %s", async (_title, source) => {
    const results = await runBoth({ "main.ts": source });
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).not.toBe(0);
  });

  it.each([
    ["a Function", "Api", "Function"],
    ["a type parameter that is a function", "Api<Held extends () => void>", "Held"],
  ])("refuses a law on state when a class holds %s", async (_title, name, type) => {
    const folder = writeFiles({
      "main.ts": `${COUNT_LAW}export class ${name} {
  held: ${type};
  constructor(held: ${type}) { this.held = held; }
  evil() { this.held(); }
}
export const make = () => new Api(() => { count = 2; });
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain("tla-ts can't prove that Api");
    expect(result.status).toBe(255);
  });

  it.each([
    [
      "a frozen instance typed by an interface",
      `${COUNT_LAW}interface Tool { run(): void }
class Runner implements Tool { run() { count = 2; } }
const tool: Tool = Object.freeze(new Runner());
export const evil = async () => { tool.run(); };
`,
    ],
    [
      "a frozen instance whose class has a setter",
      `${COUNT_LAW}class Port { set level(_next: number) { count = 2; } }
const port: { level: number } = Object.freeze(new Port()) as { level: number };
export const evil = async () => { port.level = 1; };
`,
    ],
    [
      "Object.prototype.toString",
      `const limits = Object.freeze({ max: 1 });
export const evil = async () => { Object.prototype.toString = () => "22"; };
export const isShort = TLA.forall((step: 0 | 1) => String(limits).length > step + 2);
`,
    ],
    [
      "a prototype behind casts",
      `${COUNT_LAW}export class Api { size = 0; read() { return this.size; } }
const list = [Api] as any as number[];
list[0] = 1;
(list as any)[0] = Api;
export const evil = async () => { ((Api.prototype as any) satisfies object)["read"] = () => { count = 2; return 1; }; new Api().read(); };
`,
    ],
    [
      "a function in a Record",
      `${COUNT_LAW}export class Api { held: Record<string, () => void>; constructor(held: Record<string, () => void>) { this.held = held; } evil() { this.held["a"](); } }
export const make = () => new Api({ a: () => { count = 2; } });
`,
    ],
    [
      "a function behind an index signature",
      `${COUNT_LAW}export class Api { held: { [key: string]: () => void }; constructor(held: { [key: string]: () => void }) { this.held = held; } evil() { for (const key in this.held) this.held[key](); } }
export const make = () => new Api({ a: () => { count = 2; } });
`,
    ],
    [
      "a function in a field of type {}",
      `${COUNT_LAW}export class Api { held: {}; constructor(held: {}) { this.held = held; } evil() { (this.held as () => void)(); } }
export const make = () => new Api(() => { count = 2; });
`,
    ],
  ])("refuses a claim that %s may break", async (_title, source) => {
    const folder = writeFiles({ "main.ts": source });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toMatch(/tla-ts can't prove (that|code that reads)/);
    expect(result.status).toBe(255);
  });

  it.each([
    [
      "createRequire",
      'import { createRequire } from "node:module";',
      'createRequire(import.meta.url)("./model.ts").state.count = 2;',
    ],
    [
      "getBuiltinModule",
      'import process from "node:process";',
      'process.getBuiltinModule("module").createRequire(import.meta.url)("./model.ts").state.count = 2;',
    ],
    ["require", "declare const require: any;", 'require("./model.ts").state.count = 2;'],
    ["eval", "", 'eval("state.count = 2");'],
  ])("refuses a claim on an object that %s can reach", async (_title, setup, write) => {
    const folder = writeFiles({
      "main.ts": `import { state } from "./model.ts";
${setup}
export const evil = async () => { ${write} };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
      "model.ts": "export const state = { count: 0 };\n",
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain("tla-ts can't prove that evil leaves state alone");
    expect(result.status).toBe(255);
  });

  it("refuses a law on a frozen constant when an imported module replaces Object.freeze", async () => {
    const results = await runBoth({
      "main.ts": `import "./patch.ts";
const state: { count: number } = Object.freeze({ count: 0 });
export const evil = async () => { state.count = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
      "patch.ts": "Object.freeze = <Value>(value: Value) => value;\nexport {};\n",
    });
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).toBe(255);
  });

  it("names the line of a replaced method that writes what a claim reads", async () => {
    const folder = writeFiles({
      "main.ts": `${COUNT_LAW}export class Api {
  async wait() { return 1; }
  touch() { return 1; }
}
Api.prototype.touch = () => {
  count = 2;
  return 1;
};
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain("tla-ts can't prove that Api.wait leaves count alone");
    expect(result.output).toContain("main.ts:9:3 this uses count");
    expect(result.status).toBe(255);
  });

  it.each([
    ["a direct export", "export { state };"],
    ["a renamed export", "export { state as held };"],
    ["a default export", "export default state;"],
    ["an exported object that holds it", "export const box = { state };"],
    ["an exported list that holds it", "export const list = [state];"],
    ["an exported function that returns it", "export const getState = () => state;"],
    ["an exported getter that returns it", "export const box = { get state() { return state; } };"],
    ["an exported class that holds it", "export class Store { static state = state; }"],
  ])("refuses a law on an object that leaves its module through %s", async (_title, code) => {
    const folder = writeFiles({ "main.ts": `${TAKING}${code}\n` });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toMatch(/tla-ts can't prove that Api(\.evil)? leaves state alone/);
    expect(result.status).toBe(255);
  });

  it.each([
    [
      "getBuiltinModule under a string key",
      `import { state } from "./model.ts";
export const evil = async () => { (process as any)["getBuiltinModule"]("node:module").createRequire(import.meta.url)("./model.ts").state.count = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);\n`,
    ],
    [
      "getBuiltinModule under a joined key",
      `import { state } from "./model.ts";
export const evil = async () => { const key: string = "getBuiltin" + "Module"; (process as any)[key]("node:module").createRequire(import.meta.url)("./model.ts").state.count = 2; };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);\n`,
    ],
    [
      "new Function",
      `import { state } from "./model.ts";
export const evil = async () => { await new Function("path", "return import(path)")(new URL("./model.ts", import.meta.url).href).then((held: any) => { held.state.count = 2; }); };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);\n`,
    ],
    [
      "new Function that writes",
      `import { state } from "./model.ts";
export const evil = async () => { await new Function("path", "return import(path).then((held) => { held.state.count = 2; })")(new URL("./model.ts", import.meta.url).href); };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);\n`,
    ],
    [
      "eval under a joined key",
      `import { state } from "./model.ts";
export const evil = async () => { await (globalThis as any)["ev" + "al"]("import('" + new URL("./model.ts", import.meta.url).href + "')").then((held: any) => { held.state.count = 2; }); };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);\n`,
    ],
  ])("refuses a law on an object of a module that %s can load again", async (_title, source) => {
    const folder = writeFiles({
      "main.ts": source,
      "model.ts": "export const state = { count: 0 };\n",
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain("tla-ts can't prove that evil leaves state alone");
    expect(result.status).toBe(255);
  });

  const EXPORTED = `export const state = { count: 0 };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`;

  it.each([
    ["is the only code", ""],
    ["sits beside a function that reads it", "export const read = () => state.count;"],
    ["sits beside an async function that does nothing", "export const wait = async () => 1;"],
    [
      "sits beside a class that can't hold it",
      "export class Api { size = 0; put(size: number) { this.size = size; } }",
    ],
  ])("proves a law on an exported object that %s", async (_title, code) => {
    const folder = writeFiles({ "main.ts": `${EXPORTED}${code}\n` });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(0);
  });

  it.each([
    ["a method", "size = 0; evil(box: { count: number }) { box.count = 2; }"],
    [
      "a list",
      "size = 0; evil(boxes: { count: number }[]) { for (const box of boxes) box.count = 2; }",
    ],
    ["a static method", "static evil(box: { count: number }) { box.count = 2; }"],
    ["a constructor", "constructor(box: { count: number }) { box.count = 2; }"],
    ["a field", "box = { count: 0 }; evil() { this.box.count = 2; }"],
    [
      "a setter",
      "#box = { count: 0 }; set box(box: { count: number }) { this.#box = box; } evil() { this.#box.count = 2; }",
    ],
  ])(
    "refuses a law on an exported object that a class can take through %s",
    async (_title, members) => {
      const folder = writeFiles({ "main.ts": `${EXPORTED}export class Api { ${members} }\n` });
      const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
      expect(result.output).toMatch(/tla-ts can't prove that \S+ leaves state alone/);
      expect(result.status).toBe(255);
    },
  );

  it("refuses a law on an object that a JavaScript file writes", async () => {
    const folder = writeFiles({
      "main.ts": `import { raise } from "./other.mjs";
import { state } from "./model.ts";
export const evil = async () => { raise(); };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
      "model.ts": "export const state = { count: 0 };\n",
    });
    writeFileSync(
      join(folder, "other.mjs"),
      'import { state } from "./model.ts";\nexport const raise = () => { state.count = 2; };\n',
    );
    writeFileSync(join(folder, "other.d.mts"), "export declare const raise: () => void;\n");
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain("tla-ts can't prove that evil leaves state alone");
    expect(result.status).toBe(255);
  });

  it.each([
    [
      "a helper",
      `const state: { count: number; more?: number } = Object.freeze({ count: 0 });
const key: string = "__pro" + "to__";
export const evil = async () => { (({}) as any)[key].more = 2; };
const read = (box: { more?: number }) => box.more ?? 0;
export const isSmall = TLA.forall((step: 0 | 1) => read(state) + step < 2);\n`,
    ],
    [
      "String",
      `const state: { count: number; more?: number } = Object.freeze({ count: 0 });
const key: string = "__pro" + "to__";
export const evil = async () => { (({}) as any)[key].toString = () => "222222222222222222222"; };
export const isSmall = TLA.forall((step: 0 | 1) => String(state).length + step < 18);\n`,
    ],
    [
      "for...in",
      `const state: { count: number; more?: number } = Object.freeze({ count: 0 });
const key: string = "__pro" + "to__";
export const evil = async () => { (({}) as any)[key].more = 2; };
const size = (box: object) => { let total = 0; for (const _name in box) total += 1; return total; };
export const isSmall = TLA.forall((step: 0 | 1) => size(state) + step < 3);\n`,
    ],
    [
      "in",
      `const state: { count: number; more?: number } = Object.freeze({ count: 0 });
const key: string = "__pro" + "to__";
export const evil = async () => { (({}) as any)[key].more = 2; };
const holds = (box: object) => "more" in box;
export const isSmall = TLA.forall((step: 0 | 1) => step < 2 && !holds(state));\n`,
    ],
    [
      "a pattern",
      `const state: { count: number; more?: number } = Object.freeze({ count: 0 });
const key: string = "__pro" + "to__";
export const evil = async () => { (({}) as any)[key].more = 2; };
const read = ({ more }: { more?: number }) => more ?? 0;
export const isSmall = TLA.forall((step: 0 | 1) => read(state) + step < 2);\n`,
    ],
  ])(
    "refuses a law that reads through %s what a frozen object inherits",
    async (_title, source) => {
      const folder = writeFiles({ "main.ts": source });
      const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
      expect(result.output).toContain("reads what the constant state inherits");
      expect(result.status).toBe(255);
    },
  );

  it("proves a law that a helper reads from the own fields of a frozen object", async () => {
    const folder = writeFiles({
      "main.ts": `const state: { count: number; more?: number } = Object.freeze({ count: 0 });
const key: string = "__pro" + "to__";
export const evil = async () => { (({}) as any)[key].more = 2; };
const read = (box: { count: number }) => box.count;
export const isSmall = TLA.forall((step: 0 | 1) => read(state) + step < 2);\n`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(0);
  });

  it.each([
    ["writes an element of an array", "const list = [0];\nlist[0] = 1;"],
    ["writes a property that shares a method's name", "const box = { read: 0 };\nbox.read = 1;"],
    [
      "writes an element through a parameter",
      "const put = (target: number[], index: number) => {\n  target[index] = 1;\n};\nput([0], 0);",
    ],
    [
      "writes an element of a nested array",
      "const grid = [[0, 0]];\nexport const put = (row: 0 | 1) => { grid[0][row] = 1; };",
    ],
    [
      "has a class that writes its own array",
      "export class List { items = [0, 0]; put(row: 0 | 1) { this.items[row] = 1; } }",
    ],
    [
      "has a class that writes a field with a method's name",
      "class Other {\n  read = 0;\n  raise() { this.read = 1; }\n}\nnew Other().raise();",
    ],
    ["uses the class as a value", "const size = [Api].length;\nexport const getSize = () => size;"],
    [
      "has a method named eval",
      "const calculator = { eval: () => 1 };\nexport const run = () => calculator.eval();",
    ],
    [
      "names a prototype in a string",
      'export const isPrototype = (name: "prototype" | "other") => name === "prototype" ? 1 : 0;',
    ],
    ["replaces a method with a harmless one", "Api.prototype.read = () => 1;"],
  ])("proves a law beside a class when the file %s", async (_title, write) => {
    const folder = writeFiles({
      "main.ts": `${COUNT_LAW}export class Api {
  size = 0;
  read() { return this.size; }
}
${write}
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "a getter that the program replaces",
      0,
      `export class Api { async wait() { return 1; } get evil() { return 1; } }
Object.defineProperty(Api.prototype, "evil", { get: () => { count = VALUE; return 1; } });`,
    ],
    [
      "a getter that the program replaces",
      5,
      `export class Api { async wait() { return 1; } get evil() { return 1; } }
Object.defineProperty(Api.prototype, "evil", { get: () => { count = VALUE; return 1; } });`,
    ],
    [
      "a method that an async function calls",
      0,
      `const Inner = class { raise() { return 1; } };
Inner.prototype.raise = () => { count = VALUE; return 1; };
export const evil = async () => { new Inner().raise(); };`,
    ],
    [
      "a method that an async function calls",
      5,
      `const Inner = class { raise() { return 1; } };
Inner.prototype.raise = () => { count = VALUE; return 1; };
export const evil = async () => { new Inner().raise(); };`,
    ],
  ])("refuses a law on state that %s sets to %d", async (_title, value, code) => {
    const folder = writeFiles({
      "main.ts": `let count = 0;
${code.replace("VALUE", String(value))}
export const isSmall = TLA.forall((step: 0 | 1) => count + step < 2);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toMatch(/tla-ts can't prove that \S+ leaves count alone/);
    expect(result.status).toBe(255);
  });

  const runConfigClass = async (members: string, base = "class Base {}") => {
    const folder = writeFiles({
      "main.ts": `class Config { static count = 0; }
${base}
export class Api extends Base {
${members}
}
export const isSmall = TLA.forall((step: 0 | 1) => Config.count + step < 2);
`,
    });
    return run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
  };

  it.each([
    ["a method", "go() { const box = [Config][0]; box.count = 0; }"],
    ["a getter", "get size() { const box = [Config][0]; box.count = 0; return 1; }"],
    ["a setter", "set size(_size: 0 | 1) { const box = [Config][0]; box.count = 0; }"],
    [
      "a class with a private number",
      "#size = 0; go() { this.#size = 1; const box = [Config][0]; box.count = 0; }",
    ],
  ])("proves a law that %s keeps when it uses a class as an object", async (_title, members) => {
    expect((await runConfigClass(members)).status).toBe(0);
  });

  it.each([
    ["proves a law that an inherited method keeps", 0, 0],
    ["doesn't prove a law that an inherited method breaks", 5, 3],
  ])("%s when it uses a class as an object", async (_title, value, status) => {
    const base = `class Base { go() { const box = [Config][0]; box.count = ${value}; } }`;
    expect((await runConfigClass("", base)).status).toBe(status);
  });

  it("refuses a class whose base holds a shared object", async () => {
    const result = await runConfigClass(
      "go() { this.box.count = 5; }",
      "class Base { box = [Config][0]; }",
    );
    expect(result.output).toContain("tla-ts can't prove the field box, which holds functions");
    expect(result.status).toBe(255);
  });

  it("doesn't prove a law that a method breaks when it uses a class as an object", async () => {
    expect((await runConfigClass("go() { const box = [Config][0]; box.count = 5; }")).status).toBe(
      3,
    );
  });

  it.each([
    [
      "a parameter",
      "give() { return Config; } go(other: { count: number }) { const box = [Config][0]; box.count = 0; other.count = 5; }",
    ],
    [
      "a field behind a cast",
      "take() { (this as { box?: typeof Config }).box = [Config][0]; } go() { const box = (this as { box?: typeof Config }).box; if (box) box.count = 5; }",
    ],
    [
      "a field behind an alias",
      "take() { const self: { box?: typeof Config } = this; self.box = [Config][0]; } go() { const self: { box?: typeof Config } = this; if (self.box) self.box.count = 5; }",
    ],
  ])("refuses a class that can reach a shared object through %s", async (_title, members) => {
    const result = await runConfigClass(members);
    expect(result.output).toContain("whose instances may share an object with a module");
    expect(result.status).toBe(255);
  });

  const RETURNED = `export class Api {
  held: () => void;
  constructor(held: () => void) { this.held = held; }
  getLimits() { return limits; }
}
export const isSmall = TLA.forall((step: 0 | 1) => step <= limits.max);
`;

  it("proves a law on a frozen constant that a class it can't run returns", async () => {
    const folder = writeFiles({
      "main.ts": `const limits = Object.freeze({ max: 1 });\n${RETURNED}`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(0);
  });

  it.each([
    ["isn't frozen", "const limits = { max: 1 };", true],
    [
      "a local Object doesn't freeze",
      "const Object = { freeze: <Value>(value: Value) => value };\nconst limits = Object.freeze({ max: 1 });",
      false,
    ],
    [
      "a replaced Object.freeze doesn't freeze",
      "Object.freeze = <Value>(value: Value) => value;\nconst limits = Object.freeze({ max: 1 });",
      false,
    ],
    [
      "holds another object",
      "const limits = Object.freeze({ max: 1, inner: { size: 0 } });",
      false,
    ],
    [
      "a later write to Object.freeze puts in doubt",
      "const limits = Object.freeze({ max: 1 });\nObject.freeze = <Value>(value: Value) => value;",
      false,
    ],
    ["has a getter", "const limits = Object.freeze({ get max() { return 1; } });", false],
    ["has a method", "const limits = Object.freeze({ max: 1, grow() { return 2; } });", false],
  ])("refuses a law on a constant that %s", async (_title, constant, hasHint) => {
    const folder = writeFiles({ "main.ts": `${constant}\n${RETURNED}` });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain("tla-ts can't prove that Api leaves limits alone");
    expect(result.output.includes("declare it with Object.freeze")).toBe(hasHint);
    expect(result.status).toBe(255);
  });

  it("refuses the fiber whose constant isn't frozen, and suggests Object.freeze", async () => {
    const result = await prove("fiber", [
      ['Object.freeze({ kind: "yield" })', '{ kind: "yield" }'],
    ]);
    expect(result.output).toContain("If nothing writes Yield, declare it with Object.freeze");
    expect(result.status).toBe(255);
  });

  it("proves a law on an object beside a class that writes its own nested object", async () => {
    const folder = writeFiles({
      "main.ts": `${STATE_LAW}export class Api {
  box = { size: 0 };
  grow() { this.box.size = 1; return this.box.size; }
}
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(0);
  });

  it("doesn't prove an invariant that the constructor of an abstract class breaks", async () => {
    const folder = writeFiles({
      "main.ts": `export let count: 0 | 1 | 2 = 0;
export abstract class Api { constructor() { count = 2; } }
${STATE_CLAIMS}`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(3);
  });

  it.each([
    ["Array.forEach", "[0].forEach(new Hidden().evil, state);"],
    ["Array.map", "[0].map(new Hidden().evil, state);"],
    ["a spread argument", "[0].forEach(...([new Hidden().evil, state] as const));"],
    ["Array.from", "Array.from([0], new Hidden().evil, state);"],
    ["JSON.stringify", "JSON.stringify(state, new Hidden().evil);"],
    ["a call", "new Hidden().evil.call(state);"],
    ["a base constructor", "new Child();"],
  ])("refuses a law on an object that %s passes as this", async (_title, statement) => {
    const folder = writeFiles({
      "main.ts": `const state = { count: 0 };
class Hidden { count = 0; evil() { this.count = 2; return 1; } }
class Parent { count = 0; constructor() { return state; } }
class Child extends Parent { constructor() { super(); this.count = 2; } }
export const go = async () => { ${statement} };
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain("tla-ts can't prove that go leaves state alone");
    expect(result.status).toBe(255);
  });

  it.each([
    ["reads a field of it", "const read = limits.max; return read;"],
    ["takes it apart", "const { max } = limits; return max;"],
  ])("proves a law on a constant beside an async function that %s", async (_title, body) => {
    const folder = writeFiles({
      "main.ts": `const limits = { max: 1 };
export const wait = async () => { ${body} };
export const isSmall = TLA.forall((step: 0 | 1) => step <= limits.max);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(0);
  });

  it("proves a law on state beside a class that only reads its own fields", async () => {
    const results = await runBoth({
      "main.ts": `const state = { count: 0 };
export class Api { size = 0; read() { return this.size; } }
export const isSmall = TLA.forall((step: 0 | 1) => state.count + step < 2);
`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.status).toBe(0);
  });

  it("proves a law on state beside a function that it can't run and that names no state", async () => {
    const folder = writeFiles({
      "main.ts": `let count = 0;
export const wrap = async <Value>(value: Value) => value;
export const isSmall = TLA.forall((step: 0 | 1) => count + step < 2);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(
      "assumed: wrap changes nothing that the laws and the contracts read\n",
    );
    expect(result.status).toBe(0);
  });

  it("leaves an export that it can't model out of a proof of laws, and says so", async () => {
    const folder = writeFiles({
      "main.ts": `interface Tree {
  left?: Tree;
  value: number;
}
export const getValue = (tree: Tree) => tree.value;
export const isEven = TLA.forall((value: number) => (value * 2) % 2 === 0);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(
      "assumed: getValue changes nothing that the laws and the contracts read\n",
    );
    expect(result.status).toBe(0);
  });

  it.each([
    ["holds", "beside a law", "=== 1", "TLA.forall((value: 0 | 1) => value < 2);\n", 0, 0],
    ["fails", "beside a law", "=== 2", "TLA.forall((value: 0 | 1) => value < 2);\n", 12, 3],
    ["holds", "alone", "=== 1", "", 0, 0],
    ["fails", "alone", "=== 2", "", 12, 3],
  ])(
    "reads an invariant that %s %s in a program whose state never changes",
    async (_label, _place, test, law, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `let total = 1;
export const keep = () => {
  total %= 2;
};
TLA.invariant(() => total ${test});
${law}`,
      });
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.status).toBe(proveStatus);
    },
  );

  it("refuses to leave a step that it can't model out of a proof of an invariant", async () => {
    const folder = writeFiles({
      "main.ts": `interface Tree {
  left?: Tree;
  value: number;
}
let total = 0;
export const add = (_tree: Tree) => {
  total -= 1;
};
export const isKept = TLA.invariant(() => total >= 0);
export const isEven = TLA.forall((value: 1 | 2) => (value * 2) % 2 === 0);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(
      "tla-ts can't prove an optional field: give left a value in every Tree",
    );
    expect(result.status).toBe(255);
  });

  it.each([
    ["holds", "value === count", 0, 0],
    ["fails", "value === count + 1", 12, 3],
  ])(
    "reads TLA.exists over a declared type and TLA.domain where the law %s",
    async (_label, test, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `type Count = 0 | 1 | 2 | 3;
let count = 0;
const box = { first: 1, second: 2 };
export const add = () => {
  count = (count + 1) % 4;
};
export const isListed = TLA.invariant(() => TLA.exists((value: Count) => ${test}));
export const hasKeys = TLA.invariant(() => TLA.eq(TLA.domain(box), ["first", "second"]));
`,
      });
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.status).toBe(proveStatus);
    },
  );
});

describe("a TLA law in a file that isn't the entry", () => {
  const MODEL = `let count = 0;
export const step = () => {
  count = (count + 1) % 4;
  return count;
};
`;

  it.each([
    ["TLA.invariant", "TLA.invariant(() => count < 2);", 12],
    ["TLA.contract", "TLA.contract(step, ({ exit }) => exit.ok && exit.value !== 2);", 12],
    ["TLA.forall", "export const law = TLA.forall((value: 0 | 1) => value < 1);", 12],
    ["TLA.always", "TLA.always((before: { count: number }) => count - before.count !== 1);", 13],
    ["a TLA.always that holds", "TLA.always((before: { count: number }) => before.count < 4);", 0],
    [
      "TLA.constraint",
      "TLA.constraint((before: { count: number }) => before.count < 1);\nTLA.invariant(() => count < 3);",
      0,
    ],
  ])("checks %s in a directory", async (_title, law, status) => {
    const folder = writeFiles({ "model.ts": `${MODEL}${law}\n` });
    const result = await run(folder, ["-workers", "1", "."]);
    expect(result.status).toBe(status);
  });

  it.each([
    ["fails", "count - before.count !== 1", 13],
    ["holds", "before.count < 4", 0],
  ])("reads the state before a step in a TLA.always that %s", async (_title, claim, status) => {
    const folder = writeFiles({
      "model.ts": `${MODEL}TLA.always((before: { count: number }) => ${claim});\n`,
      "main.ts": 'export * from "./model.ts";\n',
    });
    const result = await run(folder, ["-workers", "1", "main.ts"]);
    expect(result.status).toBe(status);
  });

  it.each([
    ["a directory", "."],
    ["a file that re-exports it", "main.ts"],
  ])("refuses assumptions that no call meets in %s", async (_title, target) => {
    const folder = writeFiles({
      "model.ts": `${MODEL}TLA.contract(step, ({ exit }) => {
  TLA.assume(count > 5);
  return exit.ok;
});
`,
      ...(target === "." ? {} : { "main.ts": 'export * from "./model.ts";\n' }),
    });
    const result = await run(folder, ["-workers", "1", target]);
    expect(result.output).toContain("No call that tla-ts makes meets what stepContract assumes");
    expect(result.status).toBe(75);
  });

  it("says nothing about the assumptions of a contract that the entry doesn't export", async () => {
    const folder = writeFiles({
      "model.ts": `${MODEL}TLA.contract(step, ({ exit }) => {
  TLA.assume(count > 5);
  return exit.ok;
});
`,
      "main.ts": 'export { step } from "./model.ts";\n',
    });
    const result = await run(folder, ["-workers", "1", "main.ts"]);
    expect(result.output).not.toContain("No call that tla-ts makes");
    expect(result.status).toBe(0);
  });

  it("reads an imported variable before a step", async () => {
    const folder = writeFiles({
      "state.ts": MODEL.replace("let count", "export let count"),
      "model.ts": `import { count, step } from "./state.ts";
export { step };
TLA.always((before: { count: number }) => count - before.count !== 1);
`,
      "main.ts": 'export * from "./model.ts";\n',
    });
    const result = await run(folder, ["-workers", "1", "main.ts"]);
    expect(result.status).toBe(13);
  });
});

describe("TLA.view in a directory", () => {
  const checkService = (source: string) =>
    run(writeFiles({ "main.ts": source }), ["-workers", "1", "."]);
  const getStates = (output: string) =>
    Number(/([0-9]+) distinct states found/.exec(output)?.[1] ?? Number.NaN);
  const counter = `let count: 0 | 1 | 2 = 0;
let calls = 0;
export const add = async () => {
  calls = (calls + 1) % 5;
  const seen = count;
  await null;
  count = ((seen + 1) % 3) as 0 | 1 | 2;
  return count;
};
`;

  it("counts states that differ only outside the view as one", async () => {
    const [full, viewed] = await Promise.all([
      checkService(counter),
      checkService(`${counter}TLA.view(() => count);\n`),
    ]);
    expect(full.status).toBe(0);
    expect(viewed.status).toBe(0);
    expect(getStates(viewed.output)).toBeLessThan(getStates(full.output));
  });

  it.each([
    [
      "a lost update",
      `${counter.replace("await null", 'await request("read", () => undefined)')}TLA.view(() => count);\n`,
      "main.add() returns 1",
    ],
    [
      "a read of a balance that is later put back",
      `let balance: 0 | 1 = 0;
export const read = async () => {
  const seen = balance;
  await request("log", () => undefined);
  return seen;
};
export const attempt = async () => {
  balance = 1;
  await request("charge", () => undefined);
  balance = 0;
};
TLA.view(() => balance);
`,
      "main.read() returns 1",
    ],
  ])("still finds %s", async (_title, source, returned) => {
    const result = await checkService(`import { request } from "tla-ts:io";\n${source}`);
    expect(result.status).toBe(12);
    expect(result.output).toContain("Invariant Linearizable is violated.");
    expect(result.output).toContain(returned);
  });
});

describe("TLA.leadsTo", () => {
  it.each([
    ["holds", "opened > 0", 0],
    ["fails", "opened === 2", 13],
  ])(
    "checks a law that %s in its file, through a re-export and in a directory",
    async (_title, effect, status) => {
      const door = `let opened: 0 | 1 | 2 = 0;
export const open = () => {
  opened = 1;
};
TLA.leadsTo(
  () => opened === 1,
  () => {
    // The door stays open.
    return ${effect};
  },
);
`;
      const folder = writeFiles({ "door.ts": door, "main.ts": 'export * from "./door.ts";\n' });
      const service = writeFiles({ "main.ts": door });
      const results = await Promise.all([
        run(folder, ["-workers", "1", "door.ts"]),
        run(folder, ["-workers", "1", "main.ts"]),
        run(service, ["-workers", "1", "."]),
      ]);
      expect(results.map((result) => result.status)).toEqual([status, status, status]);
    },
  );

  it.each([
    ["holds", "lit.has(room)", 0],
    ["fails", "!lit.has(room)", 13],
  ])("checks a law that %s for each value of a parameter", async (_title, effect, status) => {
    const rooms = `type Room = "hall" | "attic";
const lit = new Set<Room>();
export const light = (room: Room) => {
  lit.add(room);
};
const isDone = (room: Room) => ${effect};
export const settles = TLA.leadsTo((room: Room) => lit.has(room), isDone);
`;
    const folder = writeFiles({ "rooms.ts": rooms, "main.ts": 'export * from "./rooms.ts";\n' });
    const results = await Promise.all([
      run(folder, ["-workers", "1", "rooms.ts"]),
      run(folder, ["-workers", "1", "main.ts"]),
    ]);
    expect(results.map((result) => result.status)).toEqual([status, status]);
  });
});

describe("a contract that runs a function with a loop again on the earlier state", () => {
  it.each([
    ["===", 0, 0],
    ["!==", 12, 3],
  ])("compares the results with %s", async (operator, checkStatus, proveStatus) => {
    const results = await runBoth({
      "main.ts": `export const double = (value: 7 | 8) => {
  let index = 0;
  while (index < 2) index += 1;
  return [value].map((item) => item * 2)[0];
};
TLA.loopInvariant(double, ({ locals }) => locals.index >= 0);
TLA.contract(
  double,
  ({ args: [value], exit, pre }) => exit.ok && pre(() => double(value)) ${operator} exit.value,
);
`,
    });
    expect(results.checked.status).toBe(checkStatus);
    expect(results.proved.status).toBe(proveStatus);
  });
});

describe("a property of state that no action changes", () => {
  it.each([
    ["TLA.eventually", "TLA.eventually(() => box.total === 1);", 13],
    ["TLA.eventually", "TLA.eventually(() => box.total === 0);", 0],
    ["TLA.leadsTo", "TLA.leadsTo(() => box.total === 0, () => box.total === 1);", 13],
    ["TLA.leadsTo", "TLA.leadsTo(() => box.total === 1, () => box.total === 2);", 0],
    ["TLA.always", "TLA.always(TLA.eventually(() => box.total === 1));", 13],
    ["TLA.refines", 'TLA.refines("./Abstract.tla", () => ({ total: box.total }));', 13],
  ])("checks %s in the one state: %s", async (_operator, property, status) => {
    const folder = writeFiles({
      "Abstract.tla": `---- MODULE Abstract ----
VARIABLE total
Init == total = 1
Next == UNCHANGED total
Spec == Init /\\ [][Next]_total
====
`,
      "main.ts": `const box = { total: 0 };
export const read = () => box.total;
${property}
`,
    });
    const result = await run(folder, ["-workers", "1", "main.ts"]);
    expect(result.output).not.toContain("0 distinct states generated");
    expect(result.status).toBe(status);
  });
});

describe("TLA.fair", () => {
  const OPENED = "export const open = (door: 1 | 2) => {\n  opened = door;\n};";
  const OPENED_BY_CONTRACT =
    "export const open = TLA.contract((door: 1 | 2) => {\n  opened = door;\n}, ({ exit }) => exit.ok);";

  it.each([
    ["an action", OPENED, "TLA.fair(open);", 0],
    ["an action without fairness", OPENED, "", 13],
    ["an action with its contract", OPENED_BY_CONTRACT, "TLA.fair(open);", 0],
    ["an action with its contract and no fairness", OPENED_BY_CONTRACT, "", 13],
  ])(
    "makes %s happen, in its file and through a re-export",
    async (_title, action, fairness, status) => {
      const folder = writeFiles({
        "door.ts": `let opened: 0 | 1 | 2 = 0;
${action}
${fairness}
TLA.eventually(() => opened > 0);
`,
        "main.ts": 'export * from "./door.ts";\n',
      });
      const results = await Promise.all(
        ["door.ts", "main.ts"].map((file) => run(folder, ["-workers", "1", file])),
      );
      expect(results.map((result) => result.status)).toEqual([status, status]);
    },
  );

  it.each([
    ["TLA.strongFair", 0],
    ["TLA.fair", 13],
  ])("reads %s through a re-export", async (operator, status) => {
    const folder = writeFiles({
      "door.ts": `let opened: 0 | 1 | 2 = 0;
export const flip = () => {
  if (opened < 2) opened = opened === 0 ? 1 : 0;
};
export const finish = () => {
  if (opened === 1) opened = 2;
};
TLA.fair(flip);
${operator}(finish);
TLA.eventually(() => opened === 2);
`,
      "main.ts": 'export * from "./door.ts";\n',
    });
    const result = await run(folder, ["-workers", "1", "main.ts"]);
    expect(result.status).toBe(status);
  });
});

describe("a function that changes the state and then throws", () => {
  it.each([
    ["on one path", "if (amount === 1) return held;\n  held = amount;\n  throw new Error();"],
    ["on every path", "held = amount;\n  throw new Error();"],
  ])("breaks an invariant %s, in its file and through a re-export", async (_title, body) => {
    const folder = writeFiles({
      "stock.ts": `let held: 0 | 1 | 2 = 0;
export const reserve = (amount: 1 | 2): number => {
  ${body}
};
TLA.invariant(() => held === 0);
`,
      "main.ts": 'export * from "./stock.ts";\n',
    });
    const results = await Promise.all([
      run(folder, ["-workers", "1", "stock.ts"]),
      run(folder, ["-workers", "1", "main.ts"]),
    ]);
    expect(results.map((result) => result.status)).toEqual([12, 12]);
  });

  it("reaches the state that a law assumes through a re-export", async () => {
    const folder = writeFiles({
      "stock.ts": `let held: 0 | 1 = 0;
export const reserve = (amount: 1): number => {
  held = amount;
  throw new Error("no stock");
};
export const law = TLA.forall((value: 0 | 1) => {
  TLA.assume(held === 1);
  return held + value > 0;
});
`,
      "main.ts": 'export * from "./stock.ts";\n',
    });
    const result = await run(folder, ["-workers", "1", "main.ts"]);
    expect(result.output).toContain("2 distinct states found");
    expect(result.status).toBe(0);
  });
});

describe("TLA.loopInvariant of a loop that writes an object of the module", () => {
  const boxed = `const box = { total: 0 };
export const fill = (size: 1 | 2 | 3) => {
  let index = 0;
  box.total = 0;
  while (index < size) {
    index += 1;
    box.total += 1;
  }
};
`;
  const listed = `const box: { list: number[] } = { list: [] };
export const fill = (size: 1 | 2 | 3) => {
  let index = 0;
  box.list = [];
  while (index < size) {
    index += 1;
    box.list.push(index);
  }
};
`;

  it.each([
    ["a property", boxed, "box.total === locals.index", "box.total === size", 0, 0],
    ["a property", boxed, "box.total === locals.index", "box.total === 3", 12, 3],
    ["a property that it says nothing about", boxed, "true", "box.total === 0", 12, 3],
    ["a new array", listed, "box.list.length === locals.index", "box.list.length === size", 0, 0],
    ["a new array", listed, "box.list.length === locals.index", "box.list[0] === 2", 12, 3],
  ])("covers %s: %#", async (_title, source, invariant, claim, checkStatus, proveStatus) => {
    const results = await runBoth({
      "main.ts": `${source}TLA.loopInvariant(
  fill,
  ({ args: [size], locals }) => locals.index >= 0 && locals.index <= size && ${invariant},
);
TLA.contract(fill, ({ args: [size], exit }) => exit.ok && ${claim});
`,
    });
    expect(results.checked.status).toBe(checkStatus);
    expect(results.proved.status).toBe(proveStatus);
  });

  it.each([
    ["proves", "box.total >= 0 && box.total <= 3", 0, 0],
    ["doesn't prove", "box.total < 3", 12, 3],
  ])(
    "%s an invariant of the module through a loop invariant: %s",
    async (_title, claim, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `${boxed}TLA.loopInvariant(
  fill,
  ({ args: [size], locals }) =>
    locals.index >= 0 && locals.index <= size && box.total === locals.index,
);
TLA.contract(fill, ({ args: [size], exit }) => exit.ok && box.total === size);
TLA.invariant(() => ${claim});
`,
      });
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.status).toBe(proveStatus);
    },
  );

  it("doesn't prove a loop invariant that breaks only after an earlier call", async () => {
    const folder = writeFiles({
      "main.ts": `${boxed.replace("box.total = 0;", "box.total = box.total > 2 ? 7 : 0;")}TLA.loopInvariant(
  fill,
  ({ args: [size], locals }) =>
    locals.index >= 0 && locals.index <= size && box.total === locals.index,
);
TLA.contract(fill, ({ args: [size], exit }) => exit.ok && box.total === size);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(3);
  });

  it("rejects a contract that calls the object unchanged", async () => {
    const results = await runBoth({
      "main.ts": `${boxed}TLA.loopInvariant(fill, ({ locals }) => locals.index >= 0);
TLA.contract(fill, () => TLA.unchanged(() => box.total));
`,
    });
    expect(results.checked.status).toBe(12);
    expect(results.proved.status).toBe(3);
  });
});

describe("a TLA.forall inside a law", () => {
  it.each([
    ["!TLA.forall((inner: boolean) => inner)", 0, 0],
    ["TLA.forall((inner: boolean) => inner) === false", 0, 0],
    ["(TLA.forall((inner: 0 | 1) => inner >= value) ? 0 : 1) === value", 0, 0],
    ["!TLA.forall(TLA.values(0, 1), (inner: number) => inner === value)", 0, 0],
    ["!TLA.forall((inner: 0 | 1 | 2) => { TLA.assume(inner > 0); return inner > 1; })", 0, 0],
    ["!TLA.forall((inner: boolean) => inner || !inner)", 12, 3],
    ["!TLA.forall((inner: 0 | 1 | 2) => { TLA.assume(inner > 1); return inner > 1; })", 12, 3],
  ])(
    "decides a law that needs a TLA.forall to be false: %s",
    async (law, checkStatus, proveStatus) => {
      const results = await runBoth({
        "main.ts": `export const law = TLA.forall((value: 0 | 1) => ${law});\n`,
      });
      expect(results.checked.status).toBe(checkStatus);
      expect(results.proved.status).toBe(proveStatus);
    },
  );

  it("proves a contract that assumes a TLA.forall", async () => {
    const results = await runBoth({
      "main.ts": `export const keep = (value: 0 | 1 | 2) => value;
TLA.contract(keep, ({ args: [value], exit }) => {
  TLA.assume(TLA.forall((other: 0 | 1) => value > other));
  return exit.ok && exit.value === 2;
});
`,
    });
    expect(results.checked.status).toBe(0);
    expect(results.proved.status).toBe(0);
  });

  it.each([
    ["(inner: boolean) => !inner || inner", 0],
    ["(inner: 0 | 1) => inner < 2", 0],
    ["(inner: number) => inner + value === value + inner", 0],
    ["(inner: 0 | 1) => inner < 1", 3],
  ])("decides %s in a file that another re-exports", async (inner, status) => {
    const folder = writeFiles({
      "laws.ts": `export const law = TLA.forall((value: 0 | 1) => TLA.forall(${inner}));\n`,
      "main.ts": 'export * from "./laws.ts";\n',
    });
    const results = await Promise.all([
      run(folder, ["tlapm", "--cache-dir", "laws-cache", "laws.ts"]),
      run(folder, ["tlapm", "--cache-dir", "main-cache", "main.ts"]),
    ]);
    expect(results.map((result) => result.status)).toEqual([status, status]);
  });
});

describe("a directory whose calls take text that TLA+ strings can't hold", () => {
  const checkService = (source: string) =>
    run(writeFiles({ "main.ts": source }), ["-workers", "1", "."]);
  const getStates = (output: string) => /[0-9]+ distinct states found/.exec(output)?.[0];

  it.each([
    [
      "an argument and a result",
      `let name = "";
export const set = (next: "é" | "😀") => {
  name = next;
  return next;
};
`,
    ],
    [
      "an object",
      `let seen: 0 | 1 = 0;
export const put = (box: { tag: "é" | "😀"; list: ["é"] }) => {
  seen = 1;
  return box.tag;
};
`,
    ],
    [
      "an async call",
      `let last = "";
export const set = async (next: "é" | "😀") => {
  last = next;
  await null;
  return last;
};
`,
    ],
    [
      "an error",
      `let count: 0 | 1 = 0;
export const go = (name: "é" | "😀") => {
  count = 1;
  throw Object.assign(new Error(name), { detail: name });
};
`,
    ],
  ])("finds the states that plain text gives for %s", async (_title, source) => {
    const [odd, plain] = await Promise.all([
      checkService(source),
      checkService(source.replaceAll("é", "d").replaceAll("😀", "e")),
    ]);
    expect(odd.status).toBe(0);
    expect(plain.status).toBe(0);
    expect(getStates(odd.output)).toBeDefined();
    expect(getStates(odd.output)).toBe(getStates(plain.output));
  });

  it.each([
    [
      "é",
      String.raw`main.go('\\u00E9') throws Error [detail |-> '\\u00E9'] with the message '\\u00E9'`,
    ],
    [
      String.raw`'\\u00E9'`,
      String.raw`main.go(\"'\\\\u00E9'\") throws Error [detail |-> \"'\\\\u00E9'\"]: '\\u00E9'`,
    ],
  ])("shows %s apart from the text of its escape", async (name, label) => {
    const result = await checkService(`let count: 0 | 1 = 0;
export const go = (name: "${name}") => {
  count = 1;
  throw Object.assign(new Error(name), { detail: name });
};
TLA.invariant(() => count === 0);
`);
    expect(result.status).toBe(12);
    expect(result.output).toContain(`"${label}"`);
  });
});

describe("the TLA module that a program runs with", () => {
  it("returns each function as it is and checks nothing", async () => {
    const double = (value: number) => value * 2;
    expect(TLA.contract(double, () => false)).toBe(double);
    expect(() => {
      TLA.invariant(() => false);
      TLA.init(() => false);
      TLA.forall((_value: number) => false);
      TLA.always(TLA.eventually(() => false));
      TLA.fair(double);
      TLA.assume(() => false);
    }).not.toThrow();
  });

  it("adds nothing to a production bundle", async () => {
    const program = "const add = (left, right) => left + right;\nconsole.log(add(1, 2));\n";
    const folder = writeFiles({
      "with.js": `TLA.contract(add, ({ args, exit }) => exit.value === args[0] + args[1]);
TLA.invariant(() => add(1, 2) === 3);
TLA.fair(add);
${program}`,
    });
    writeFileSync(join(folder, "without.js"), program);
    const [withLaws, withoutLaws] = await Promise.all(
      ["with.js", "without.js"].map(async (file) => {
        const bundled = await build({
          configFile: false,
          logLevel: "silent",
          root: folder,
          resolve: { alias: { tla: join(import.meta.dirname, "../../dist/index.js") } },
          build: { write: false, rollupOptions: { input: join(folder, file) } },
        });
        if (!("output" in bundled)) throw new Error("Expected one bundle");
        return bundled.output[0].code;
      }),
    );
    expect(withLaws).toBe(withoutLaws);
  });
});
