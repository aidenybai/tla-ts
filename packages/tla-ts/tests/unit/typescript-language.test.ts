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

  it.each([
    [
      "{ size: number }",
      "Reflect.apply(Number.prototype.valueOf, held, []) === 0",
      "the primitive that an object may hold",
    ],
    [
      "{ size: number }",
      "Reflect.apply(Number.prototype.valueOf, Object.setPrototypeOf(held, Number.prototype), []) === 0",
      "the primitive that an object may hold",
    ],
    ...["{ size: number }", "number[]", "[number]"].flatMap((type) => [
      [
        type,
        'JSON.stringify({ 5: 1, a: 2 }, [Reflect.get({ held }, "held")]) === "{}"',
        "the primitive that an object from a caller may hold",
      ],
      [
        type,
        'JSON.stringify([1], null, Reflect.get({ held }, "held")) === "[1]"',
        "the primitive that an object from a caller may hold",
      ],
      [
        type,
        'Reflect.get(RegExp.prototype, "source", held) === "a"',
        "whether an object from a caller is a RegExp",
      ],
      [
        type,
        'Reflect.get(RegExp.prototype, "flags", held) === ""',
        "an object that may have more properties than its type lists",
      ],
    ]),
    [
      "{ size: number }",
      'Reflect.get(RegExp.prototype, "flags", Object.setPrototypeOf(/a/g, held)) === ""',
      "an object that may have more properties than its type lists",
    ],
    [
      "{ size: number }",
      "Reflect.apply(Date.prototype.toJSON, Object.setPrototypeOf(new Date(0), held), []) === null",
      "an object that may have more properties than its type lists",
    ],
    ...["held", "Object.create(held)", "new Proxy(held, {})"].flatMap((object) => [
      [
        "{ size: number }",
        `Reflect.apply(RegExp.prototype.toString, ${object}, []) === "/undefined/undefined"`,
        "an object that may have more properties than its type lists",
      ],
      [
        "{ size: number }",
        `Reflect.apply(Date.prototype.toJSON, ${object}, []) === null`,
        "an object that may have more properties than its type lists",
      ],
    ]),
  ])("refuses a %s from a caller in %s", async (type, claim, refused) => {
    const folder = writeFiles({
      "main.ts": `let count = 0;
export const step = () => {
  count = 1 - count;
};
export const read = (held: ${type}) => (${claim} ? 1 : 2);
TLA.contract(read, ({ exit }) => !exit.ok || exit.value === 2);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(`tla-ts can't prove ${refused}`);
    expect(result.status).toBe(255);
  });

  it.each([
    ["{ size: number }", "kept"],
    ["{ size: 1 }", "kept"],
    ["{ size: 1 }", "Object.setPrototypeOf(kept, Number.prototype)"],
  ])(
    "refuses to say what a %s from a caller holds once the state keeps it as %s",
    async (type, held) => {
      const folder = writeFiles({
        "main.ts": `let kept: ${type} = { size: 1 };
export const keep = (value: ${type}) => {
  kept = value;
};
export const holdsNothing = TLA.invariant(() => {
  try {
    Reflect.apply(Number.prototype.valueOf, ${held}, []);
    return false;
  } catch {
    return true;
  }
});
`,
      });
      const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
      expect(result.output).toContain("tla-ts can't prove the primitive that an object may hold");
      expect(result.status).toBe(255);
    },
  );

  it("refuses to read the flags of an object from a caller that the state keeps", async () => {
    const folder = writeFiles({
      "main.ts": `let kept: { size: number } = { size: 1 };
export const keep = (value: { size: number }) => {
  kept = value;
};
export const hasNoFlags = TLA.invariant(
  () => Reflect.get(RegExp.prototype, "flags", kept) === "",
);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(
      "tla-ts can't prove an object that may have more properties than its type lists",
    );
    expect(result.status).toBe(255);
  });

  it("refuses to say what an earlier copy of a tuple from a caller holds", async () => {
    const folder = writeFiles({
      "main.ts": `export const read = (held: [number]) => {
  held[0] += 1;
  return 1;
};
TLA.contract(read, ({ args, pre }) => {
  const before = pre(() => args[0]);
  return (
    before[0] === args[0][0] ||
    JSON.stringify({ 5: 1, a: 2 }, [Reflect.get({ before }, "before")]) === "{}"
  );
});
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(
      "tla-ts can't prove the primitive that an object from a caller may hold",
    );
    expect(result.status).toBe(255);
  });

  it("refuses to leave an item of unknown type out of JSON.stringify's list", async () => {
    const folder = writeFiles({
      "main.ts": `export const read = (box: unknown) =>
  JSON.stringify({ 5: 1, a: 2 }, [Reflect.get({ box }, "box")]) === "{}";
TLA.contract(read, ({ exit }) => exit.ok && exit.value);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.output).toContain(
      "tla-ts can't prove a use of box, whose type says nothing about it",
    );
    expect(result.status).toBe(255);
  });

  it("proves that JSON.stringify ignores a function as a list item and as the indent", async () => {
    const folder = writeFiles({
      "main.ts": `export const read = (run: () => void) =>
  JSON.stringify({ 5: 1, a: 2 }, [Reflect.get({ run }, "run")]) === "{}" &&
  JSON.stringify([1], null, Reflect.get({ run }, "run")) === "[1]";
TLA.contract(read, ({ exit }) => exit.ok && exit.value);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(0);
  });

  const proveRead = async (type: string, body: string) => {
    const folder = writeFiles({
      "main.ts": `let count = 0;
export const step = () => {
  count = 1 - count;
};
class Box {
  size = 1;
}
const isRight = (held: ${type}) => {
  ${body}
};
export const read = (held: ${type}) => (isRight(held) ? 1 : 2);
TLA.contract(read, ({ exit }) => exit.ok && exit.value === 1);
`,
    });
    return run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
  };

  it.each([
    ["number[]", "return (held as any).note === undefined;"],
    ["readonly number[]", "const { note } = held as any; return note === undefined;"],
    ["number[]", "let note; ({ note } = held as any); return note === undefined;"],
    ["number[]", "let kept; ({ note: kept } = held as any); return kept === undefined;"],
    ["number[]", 'return (held as any)[Symbol.for("note")] === undefined;'],
    ["number[]", 'return Reflect.get(held, "note") === undefined;'],
    ["number[]", "return Object.create(held).note === undefined;"],
    ["number[]", "return (new Proxy(held, {}) as any).note === undefined;"],
    ["[number, number]", "return (held as any).note === undefined;"],
    ["() => number", "return (held as any).note === undefined;"],
    ["() => number", "return (held as any)[7] === undefined;"],
    ["{ list: number[] }", "return (held.list as any).note === undefined;"],
    ["{ size: number }", "return Object.create(held).note === undefined;"],
    ["number[]", 'return !("note" in held);'],
    ["[number, number]", 'return !("note" in held);'],
    ["[number, number]", 'return "note" in held;'],
    ["() => number", 'return !Reflect.has(held, "note");'],
    ["number[]", 'return !("note" in held) || (held as any).note !== undefined;'],
    ["number[]", "const { note = 3 } = held as any; return note === 3;"],
    ["{ note?: unknown }", "const { note = 3 } = held; return note === 3;"],
    ["number[]", 'return new Error("kept", held as any).cause === undefined;'],
    ["() => number", 'return new Error("kept", held as any).cause === undefined;'],
    ["number[]", 'return !Object.hasOwn(held, "note");'],
    ["() => number", 'return !held.hasOwnProperty("note");'],
    ["[number, number]", 'return !Object.hasOwn(new Proxy(held, {}), "note");'],
    ["[number, number]", 'return !(Symbol.for("note") in held);'],
    ["number[]", 'return (Symbol.for("note") in held) === ("Symbol(note)" in held);'],
    ["{ list: number[] }", 'return (held.list as any).note === (held as any)["list.note"];'],
  ])("doesn't prove that a %s from a caller has no other property: %s", async (type, body) => {
    expect((await proveRead(type, body)).status).toBe(3);
  });

  it.each([
    [
      "number[]",
      'const note = (held as any).source; return RegExp.prototype.toString.call({ source: note, flags: "" } as never) === "/undefined/";',
      "a use of held.source, whose type says nothing about it",
    ],
    [
      "[number, number]",
      "return `${(held as any).note}` === 'undefined';",
      "a use of held.note, whose type says nothing about it",
    ],
    [
      "number[]",
      '(held as any).message = "kept"; return Error.prototype.toString.call(held) === "Error: kept";',
      "a use of held.name, whose type says nothing about it",
    ],
    [
      "number[]",
      '(held as any).name = "Kept"; return Error.prototype.toString.call(held) === "Kept";',
      "a use of held.message, whose type says nothing about it",
    ],
    ["number[]", "return !(5 in held);", "the keys of held, which its type doesn't list"],
  ])("refuses a %s from a caller in: %s", async (type, body, refused) => {
    const result = await proveRead(type, body);
    expect(result.output).toContain(`tla-ts can't prove ${refused}`);
    expect(result.status).toBe(255);
  });

  it.each(["{ size: number }", "number[]", "[number, number]", "() => number"])(
    "proves what a program knows about other properties of a %s from a caller",
    async (type) => {
      const result = await proveRead(
        type,
        `const any = held as any;
  const isSteady = any.note === any.note && (Boolean(any.note) || true);
  any.kept = 3;
  const isKept = any.kept === 3;
  delete any.note;
  delete any.kept;
  return isSteady && isKept && any.note === undefined && any.kept === undefined;`,
      );
      expect(result.status).toBe(0);
    },
  );

  it.each([
    ["number[]", "return held.length >= 0 && held[held.length] === undefined;"],
    ["number[]", 'return typeof held.push === "function" && Array.isArray(held);'],
    ["number[]", "const copy: any = held.slice(); return copy.note === undefined;"],
    ["[number, number]", "const copy: any = [...held]; return copy.note === undefined;"],
    ["[number, number]", "const [first] = held; return first === held[0] && held.length === 2;"],
    ["[number, number]", "return (held as any)[2] === undefined;"],
    ["Box", "return (held as any).note === undefined;"],
    ["number[]", "const { note = 3 } = held as any; return note !== undefined;"],
    ["[number, number]", "const { note = 3 } = held as any; return note !== undefined;"],
    ["() => number", "const { note = 3 } = held as any; return note !== undefined;"],
    ["number[]", 'return "note" in held || (held as any).note === undefined;'],
    ["[number, number]", 'return "note" in held || (held as any).note === undefined;'],
    ["() => number", 'return "note" in held || (held as any).note === undefined;'],
    ["number[]", 'return "push" in held;'],
    ["[number, number]", 'return !(Symbol("note") in held) && !(Symbol("note") in held);'],
    ["[number, number]", 'return "note" in new Proxy(held, {}) === "note" in held;'],
    ["number[]", 'return Object.hasOwn(held, "note") === "note" in held;'],
    ["number[]", 'return !Object.hasOwn(Object.create(held), "note");'],
    ["number[]", 'return "note" in Object.create(held) === "note" in held;'],
    [
      "() => number",
      `const {
    ${Array.from({ length: 14 }, (_value, index) => `note${index}`).join(", ")},
  } = held as any;
  return Boolean(note13) || true;`,
    ],
  ])("still proves of a %s from a caller: %s", async (type, body) => {
    expect((await proveRead(type, body)).status).toBe(0);
  });

  it("doesn't prove that a property a call deletes was missing before the call", async () => {
    const folder = writeFiles({
      "main.ts": `export const read = (held: () => number) => {
    delete (held as any).note;
    return 1;
  };
  TLA.contract(read, ({ args, pre }) => pre(() => (args[0] as any).note === undefined));
  `,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(3);
  });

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

  const runWithNote = (body: string, note: unknown): unknown =>
    Function("held", `"use strict"; const note = held.note; ${body}`)({ note });

  const proveWithNote = (bodies: readonly string[], claim = "exit.ok && exit.value === 1") => {
    const folder = writeFiles({
      "main.ts": `let count = 0;
export const step = () => {
  count = 1 - count;
};
${bodies
  .map(
    (body, index) => `const isRight${index} = (held: { note: unknown }) => {
  const note = held.note;
  ${body}
};
export const read${index} = (held: { note: unknown }) => (isRight${index}(held) ? 1 : 2);
TLA.contract(read${index}, ({ exit }) => ${claim});
`,
  )
  .join("")}`,
    });
    return run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
  };

  it("proves what holds of every value that a caller passes as unknown", async () => {
    const bodies = [
      'return (typeof note === "undefined") === (note === undefined);',
      'return note === undefined || typeof note !== "undefined";',
      "return !!note === true || !!note === false;",
      "return Boolean(note) === !!note;",
      "return Number.isInteger(note) || !Number.isInteger(note);",
      "return Number.isFinite(note) === Number.isFinite(note);",
      "return Number.isNaN(note) === Number.isNaN(note);",
      "return Number.isSafeInteger(note) === Number.isSafeInteger(note);",
      "return Object.is(note, note);",
      "return Object.is(note, undefined) === (note === undefined);",
      'return Object.is(note, "a") === (note === "a");',
      "return Number.isNaN(note) === (note !== note);",
      "return [note].includes(note) && new Set([note]).has(note);",
      'return typeof note !== "string" || note === note;',
      'return !Number.isInteger(note) || (typeof note === "number" && Number.isFinite(note));',
      'return note !== "a" || (typeof note === "string" && !!note && note !== "b");',
      "return note !== 0 || (!note && Number.isSafeInteger(note));",
    ];
    const notes = [
      undefined,
      null,
      0,
      -0,
      NaN,
      1,
      1.5,
      "",
      "a",
      true,
      false,
      Symbol("a"),
      1n,
      [],
      {},
      () => 1,
    ];
    for (const body of bodies) {
      for (const note of notes) expect(runWithNote(body, note)).toBe(true);
    }
    const result = await proveWithNote(bodies);
    expect(result.status, result.output).toBe(0);
  });

  it("proves that Array.isArray gives one answer or throws", async () => {
    const body = "return Array.isArray(note) === Array.isArray(note);";
    const revocable = Proxy.revocable([], {});
    revocable.revoke();
    expect(() => runWithNote(body, revocable.proxy)).toThrow(TypeError);
    expect((await proveWithNote([body])).status).toBe(3);
    expect((await proveWithNote([body], "!exit.ok || exit.value === 1")).status).toBe(0);
  });

  it.each([
    ["return !Array.isArray(note);", []],
    ["return Array.isArray(note);", 1],
    ["return !Number.isInteger(note);", 1],
    ['return Number.isInteger(note) || typeof note !== "number";', 1.5],
    ["return Number.isFinite(note) === Number.isInteger(note);", 1.5],
    ["return !Number.isNaN(note);", NaN],
    ["return !Number.isSafeInteger(note);", 1],
    ["return Object.is(note, 0) === (note === 0);", -0],
    ["return Object.is(note, NaN) === (note === NaN);", NaN],
    ["return Object.is(note, 0) === Object.is(note, -0);", 0],
    ["return note !== 0 || Object.is(note, 0);", -0],
    ["return !Number.isInteger(note) || Number.isSafeInteger(note);", 2 ** 60],
    ["return !!note || note === undefined || note === null || note === false;", ""],
    ["return note === note;", NaN],
    ["return note == note;", NaN],
    ["return !(note !== note);", NaN],
    ["return [note].indexOf(note) === 0;", NaN],
    ["switch (note) { case note: return true; } return false;", NaN],
    ["return !!note === true;", 0],
    ["return !!note === (note !== undefined);", 0],
    ['return typeof note === "undefined" || typeof note === "string";', 1n],
  ])("doesn't prove what one unknown value breaks: %s", async (body, note) => {
    expect(runWithNote(body, note)).toBe(false);
    expect((await proveWithNote([body])).status).toBe(3);
  });

  const proveWithNotes = (body: string) => {
    const folder = writeFiles({
      "main.ts": `let count = 0;
export const step = () => {
  count = 1 - count;
};
export const read = (note: unknown, other: unknown) => {
  ${body}
};
TLA.contract(read, ({ exit }) => exit.ok && exit.value === true);
`,
    });
    return run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
  };

  it.each([
    "return (note === other) === (other === note);",
    "return note !== other || [note].includes(other);",
    "return (note === other) === ([other].indexOf(note) === 0);",
    "return (note === other || (note !== note && other !== other)) === [note].includes(other);",
  ])("proves what holds of every two unknown values: %s", async (body) => {
    const evaluatePair = Function("note", "other", body);
    for (const note of [undefined, 0, -0, NaN, "a"]) {
      for (const other of [undefined, 0, -0, NaN, "a"])
        expect(evaluatePair(note, other)).toBe(true);
    }
    const result = await proveWithNotes(body);
    expect(result.status, result.output).toBe(0);
  });

  it.each([
    ["return (note === other) === [note].includes(other);", NaN, NaN],
    ["return (note === other) === new Set([note]).has(other);", NaN, NaN],
    ["return note === other || [note].includes(other);", 1, 2],
    ["return note === other || typeof note === typeof other;", 1, "a"],
    ["return note === other || note !== note;", 1, 2],
  ])("doesn't prove what two unknown values break: %s", async (body, note, other) => {
    expect(Function("note", "other", body)(note, other)).toBe(false);
    expect((await proveWithNotes(body)).status).toBe(3);
  });

  it.each([
    ["the numbers left / 2 and right / 3", "left / 2", "right / 3"],
    ["two symbols of one description", 'Symbol("a")', 'Symbol("a")'],
  ])("doesn't take %s for one value", async (_title, first, second) => {
    const body = `const first = ${first}; const second = ${second}; const note = pick === 1 ? first : second;`;
    const compared = "(note === first) === (note === second)";
    expect(Function("left", "right", "pick", `${body} return ${compared};`)(1, 1, 1)).toBe(false);
    const folder = writeFiles({
      "main.ts": `let count = 0;
export const step = () => {
  count = 1 - count;
};
export const read = (note: unknown, left: number, right: number) => {
  const first = ${first};
  const second = ${second};
  return ${compared};
};
TLA.contract(read, ({ exit }) => exit.ok && exit.value);
`,
    });
    const result = await run(folder, ["tlapm", "--cache-dir", join(folder, "cache"), "main.ts"]);
    expect(result.status).toBe(3);
  });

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
    ["errors with other causes", 'new Error("1", { cause: 1 })', 'new Error("1", { cause: size })'],
    [
      "errors with and without a cause",
      'new Error("1")',
      'size === 1 ? new Error("1") : new Error("1", { cause: undefined })',
    ],
    ["dates that hold no time", "new Date(NaN)", "new Date(size === 1 ? NaN : 0)"],
    ["patterns with other text", "/1/", "size === 1 ? /1/ : /2/"],
    ["patterns with other flags", "/1/g", "size === 1 ? /1/g : /1/"],
    ["patterns that start elsewhere", "/1/g", "Object.assign(/1/g, { lastIndex: size - 1 })"],
    [
      "dates with other fields",
      "Object.assign(new Date(0), { size: 1 })",
      "Object.assign(new Date(0), { size })",
    ],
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

  it.each([
    ["errors that hold others", "new AggregateError([1])", "new AggregateError([size])"],
    ["the objects of numbers", "Object(1)", "Object(size)"],
    [
      "the objects of numbers with the same valueOf",
      "Object.assign(Object(1), { valueOf: Math.abs })",
      "Object.assign(Object(size), { valueOf: Math.abs })",
    ],
    ["the objects of booleans", "Object(true)", "Object(size === 1)"],
    [
      "the objects of symbols",
      "Object(Symbol.iterator)",
      "Object(size === 1 ? Symbol.iterator : Symbol.match)",
    ],
    ["the objects of BigInts", "Object(1n)", "Object(BigInt(size))"],
  ])("tells apart %s with TLA.eq in tla", async (_title, left, right) => {
    const folder = writeFiles({
      "main.ts": `export const isSame = TLA.forall(
  (size: 1 | 2) => TLA.eq(${left}, ${right}) === (size === 1),
);
`,
    });
    const result = await run(folder, ["-workers", "1", "main.ts"]);
    expect(result.status).toBe(0);
  });

  it.each([
    ["dates", "new Date(1)", "new Date(2)"],
    ["patterns", "/1/", "/2/"],
    ["typed arrays", "new Uint8Array([1])", "new Uint8Array([2])"],
  ])("tells apart %s in lists of any length with TLA.eq", async (_title, left, right) => {
    const results = await runBoth({
      "main.ts": `const add = (list: readonly unknown[], item: unknown) => {
  const copy = list.slice();
  copy.push(item);
  return copy;
};
export const isSame = TLA.forall((list: number[]) =>
  list.length > 1 ||
  TLA.eq(add(list, ${left}), add(list, ${left})) && !TLA.eq(add(list, ${left}), add(list, ${right})),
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
    [
      "that its constructor takes",
      "box: { count: number }; constructor(box: { count: number }) { this.box = box; } evil() { this.box.count = 2; }",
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
