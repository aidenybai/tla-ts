import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";
import { findClosedChecks, findStateReaders } from "../../src/typescript/spec/state-reads";
import { copyFixtures, runCli } from "./typescript-cli-harness";

const FAULT = "(undefined as unknown as { size: number }).size";

const BOX = `class Box {
  size: number;
  constructor(size: number) {
    this.size = size;
  }
  read() {
    return this.size;
  }
}
`;

const CHECK = "export const check = (size: 0 | 1) => new Box(size).read().toFixed();\n";

interface Parts {
  readonly step?: string;
  readonly before?: string;
  readonly check?: string;
}

const getHeapProgram = (parts: Parts) => `${BOX}${parts.before ?? ""}
const slots = new WeakMap<object, number>();
const key = {};
let count = 0;
export const grow = () => {
  if (count < 2) {
    count += 1;
    slots.set(key, count);
    ${parts.step ?? ""}
  }
};
${parts.check ?? CHECK}`;

const getSmallProgram = (check: string, before = "") => `let count = 0;
export const grow = () => {
  if (count < 2) count += 1;
};
${before}export const check = ${check};
`;

const frameProgram = (program: string) => {
  const framed = frameModel(program, "/model.ts");
  if (framed.kind !== "framed") throw new Error("the program has no model");
  return framed;
};

const findClosed = (program: string) => {
  const framed = frameProgram(program);
  const roots = framed.repeatedReads.get("check");
  const topLevel = framed.takeTopLevel();
  if (roots === undefined || topLevel === undefined) throw new Error("nothing repeats");
  return findClosedChecks(topLevel, framed.repeatedReads).get("check");
};

const isSettled = (program: string) => {
  const framed = frameProgram(program);
  const roots = framed.repeatedReads.get("check");
  const topLevel = framed.takeTopLevel();
  if (roots === undefined || topLevel === undefined) {
    expect(framed.config).toContain("INVARIANTS");
    return false;
  }
  const readers = findStateReaders(topLevel, new Set(["count"]));
  return readers !== undefined && !roots.some((name) => readers.has(name));
};

const runProgram = (program: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), program);
  return runCli(directory, ["model.ts"]);
};

describe("finds the checks that read what a step changes", () => {
  it.each([
    ["built-in methods", "(size: 0 | 1) => [size, 1].toSorted().join()", ""],
    ["a constant", "(size: 0 | 1) => [size, LIMIT].join()", "const LIMIT = 2;\n"],
    [
      "a function of the file",
      "(size: 0 | 1) => [twice(size)].join()",
      "function twice(size: number) {\n  return size * 2;\n}\n",
    ],
    ["a local of the same name", "(size: 0 | 1) => [size].map((count) => count).join()", ""],
  ])("finds no read in a check of %s", (_name, check, before) => {
    expect(isSettled(getSmallProgram(check, before))).toBe(true);
  });

  it.each([
    ["the variable", "(size: 0 | 1) => [size, count].join()", ""],
    [
      "a function that reads it",
      "(size: 0 | 1) => [size, read()].join()",
      "const read = () => count;\n",
    ],
    [
      "an object that holds a reader",
      "(size: 0 | 1) => [size, held.read()].join()",
      "const read = () => count;\nconst held = { read };\n",
    ],
    [
      "a prototype that reads it",
      "(size: 0 | 1) => [size].at(0)",
      "Array.prototype.at = () => count;\n",
    ],
    ["code made from a string", '(size: 0 | 1) => size + eval("count")', ""],
  ])("finds a read in a check of %s", (_name, check, before) => {
    expect(isSettled(getSmallProgram(check, before))).toBe(false);
  });
});

describe("finds the parts of a check that the start state settles", () => {
  it("names the functions and classes that a check reaches", () => {
    expect(findClosed(getHeapProgram({}))).toEqual({
      held: ["check", "Box"],
      imported: [],
      names: ["check", "Box"],
      functions: [],
      script: [],
      isAlone: true,
    });
  });

  it.each([
    ["an object", "(size: 0 | 1) => [size, held.size].join()", "const held = { size: 0 };\n"],
    ["a random number", "(size: 0 | 1) => [size, Math.random()].join()", ""],
    ["a pattern", "(size: 0 | 1) => [size, /a/g.test('a')].join()", ""],
    ["globalThis", "(size: 0 | 1) => [size, globalThis.name].join()", ""],
  ])("gives up on a check of %s", (_name, check, before) => {
    expect(findClosed(getSmallProgram(check, before))).toBeUndefined();
  });
});

describe("repeats a check after a step that changes what it calls", () => {
  it("passes where no step changes it", () => {
    expect(runProgram(getHeapProgram({})).status).toBe(0);
  });

  it.each<[string, Parts]>([
    ["a method", { step: `if (count === 2) Box.prototype.read = () => ${FAULT};` }],
    ["a built-in", { step: `if (count === 2) Number.prototype.toFixed = () => String(${FAULT});` }],
    ["a prototype", { step: "if (count === 2) delete (Box.prototype as Partial<Box>).read;" }],
    [
      "a method and other objects",
      {
        before: "const items: { size: number }[] = [];",
        step: `items.push({ size: count }); if (count === 2) Box.prototype.read = () => ${FAULT};`,
      },
    ],
    [
      "a variable that a method reads",
      {
        before: `Box.prototype.read = function () { return count === 2 ? ${FAULT} : this.size; };`,
      },
    ],
    [
      "a variable that a built-in reads",
      {
        before: `Number.prototype.toFixed = () => (count === 2 ? String(${FAULT}) : "1");`,
      },
    ],
    [
      "a variable that a prototype reads",
      {
        before: `Object.setPrototypeOf(Box.prototype, { get extra() { return count === 2 ? ${FAULT} : 1; } });`,
        check:
          "export const check = (size: 0 | 1) => (new Box(size) as Box & { extra: number }).extra;\n",
      },
    ],
  ])("reports a throw after a step changes %s", (_name, parts) => {
    const result = runProgram(getHeapProgram(parts));
    expect(result.stdout).toContain('"TypeError');
    expect(result.status).toBe(14);
  });

  const runImported = (library: string, step: string, before = "") => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "library.ts"), library);
    writeFileSync(
      join(directory, "model.ts"),
      `import { put, read } from "./library.ts";
${getHeapProgram({ before, step, check: "export const check = (size: 0 | 1) => [read(size)].join();\n" })}`,
    );
    return runCli(directory, ["model.ts"]);
  };

  it("passes where an imported function reads nothing that a step changes", () => {
    const library = `let held = 0;
export const put = (size: number) => { held += size * 0; };
export const read = (size: number) => size / 2;
`;
    expect(runImported(library, "put(count);").status).toBe(0);
  });

  it.each([
    [
      "a variable",
      `let held = 0;
export const put = (size: number) => { held = size; };
export const read = (size: number) => (held === 2 ? ${FAULT} : size);
`,
      "put(count);",
      "",
    ],
    [
      "a WeakMap's value",
      `const held = new WeakMap<object, { size: number }>();
const key = {};
const start = { size: 0 };
held.set(key, start);
export const put = (size: number) => { (held.get(key) ?? start).size = size; };
export const read = (size: number) => (held.get(key)?.size === 2 ? ${FAULT} : size);
`,
      "put(count);",
      "",
    ],
    [
      "the checked file's variable",
      `let get = () => 0;
export const put = (next: () => number) => { get = next; };
export const read = (size: number) => (get() === 2 ? ${FAULT} : size);
`,
      "",
      "put(() => count);",
    ],
  ])("reports a throw where an imported function reads %s", (_name, library, step, before) => {
    const result = runImported(library, step, before);
    expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
    expect(result.status).toBe(14);
  });

  it.each([
    ["an object", "const held = { box };", "held.box.size"],
    ["a closure", "const get = () => box.size;", "get()"],
    ["a bound function", "const get = ((from: Box) => from.size).bind(undefined, box);", "get()"],
    ["a Map", 'const held = new Map([["at", box]]);', 'held.get("at")?.size'],
    ["a Set", "const held = new Set([box]);", "[...held][0].size"],
    ["a WeakMap", "const at = {}; const held = new WeakMap([[at, box]]);", "held.get(at)?.size"],
    ["a prototype", "const held: Box = Object.create(box);", "held.size"],
    ["a proxy", "const held = new Proxy(box, {});", "held.size"],
    [
      "a private field",
      "class Keep { #box = box; get() { return this.#box.size; } } const held = new Keep();",
      "held.get()",
    ],
  ])("reports a throw where an imported function reads what %s holds", (_name, holder, value) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "box.ts"),
      "export const box = { size: 0 };\nexport const bump = () => {\n  box.size += 1;\n};\n",
    );
    writeFileSync(
      join(directory, "library.ts"),
      `interface Box { size: number }
const make = (box: Box) => {
  ${holder}
  return () => ${value};
};
let reader: () => number | undefined = () => 0;
export const put = (box: Box) => { reader = make(box); };
export const read = (size: number) => (reader() === 2 ? ${FAULT} : size);
`,
    );
    writeFileSync(
      join(directory, "model.ts"),
      `import { box, bump } from "./box.ts";
import { put, read } from "./library.ts";
${getHeapProgram({ before: "put(box);", step: "bump();", check: "export const check = (size: 0 | 1) => [read(size)].join();\n" })}`,
    );
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
    expect(result.status).toBe(14);
  });

  it.each([
    ["the search", []],
    ["a search with workers", ["-workers", "2"]],
    ["a simulation", ["-simulate", "num=20"]],
  ])("names the check and its argument in a trace of %s", (_name, args) => {
    const directory = copyFixtures("passing");
    const parts = {
      before: "const seen: number[] = [];",
      step: "if (count === 2) Box.prototype.read = function () { if (seen.length === 0) seen.push(1); return this.size; };",
      check: `${CHECK}export const isUnseen = () => seen.length === 0;\n`,
    };
    writeFileSync(join(directory, "model.ts"), getHeapProgram(parts));
    const result = runCli(directory, [...args, "model.ts"]);
    expect(result.stdout).toMatch(/^State 4: <check\([01]\) line/m);
    expect(result.status).toBe(12);
  });

  it.each([
    ["once", "if (count === 3) held[0].unit = 3;"],
    ["and changes it back", "held[0].unit = count === 3 ? 3 : 2;"],
    ["through a built-in", "if (count === 3) Object.assign(held[0], { unit: 3 });"],
    [
      "after dropping an object",
      "if (count === 2) first = undefined; if (count === 4) held[0].unit = 3;",
    ],
  ])("sees a later step that changes a class through an object %s", (_name, change) => {
    const result = runProgram(`class Limit {
  static unit = 2;
}
let count = 0;
let first: object | undefined = { size: 1 };
const held = [Limit];
export const grow = () => {
  if (count === 5) return;
  count += 1;
  ${change}
};
export const check = (size: 1 | 2) => BigInt(size) / BigInt(3 - Limit.unit);
`);
    expect(result.status).toBe(14);
  });

  it.each([
    ["under a joined name", '([] as any)["filter"]["constr" + "uctor"]'],
    ["as a property", "([] as any).filter.constructor"],
    [
      "from a pattern",
      '((made: any) => { const { ["constr" + "uctor"]: found } = made; return found; })(() => 1)',
    ],
    [
      "from a list of properties",
      '(Object.values(Object.getOwnPropertyDescriptors(Object.getPrototypeOf(() => 1))) as any[]).find((held) => held.value?.name === "Func" + "tion").value',
    ],
  ])("sees what a step changes in code that a check builds %s", (_name, build) => {
    const getCheck = (code: string) =>
      `export const check = (size: 0 | 1) => new Box(size).read() + ${build}(${JSON.stringify(code)})();\n`;
    const failing = 'return typeof count === "number" && count === 2 ? undefined.x : 1';
    expect(runProgram(getHeapProgram({ check: getCheck(failing) })).status).toBe(14);
    expect(runProgram(getHeapProgram({ check: getCheck("return 1") })).status).toBe(0);
  });

  it("sees a class that a step changes in code it builds", () => {
    const step = 'if (count === 2) ([] as any)["filter"]["constr" + "uctor"]("Box = undefined")();';
    expect(runProgram(getHeapProgram({ step })).status).toBe(14);
  });

  it("sees a change that only one of two actions makes", () => {
    const result = runProgram(`class Limit {
  static unit = 2;
}
let count = 0;
const held = [Limit];
export const grow = () => {
  if (count < 3) count += 1;
};
export const spoil = () => {
  if (count === 2) held[0].unit = 3;
};
export const check = (size: 1 | 2) => BigInt(size) / BigInt(3 - Limit.unit);
`);
    expect(result.status).toBe(14);
  });

  it("takes each action once for each argument beside a repeated check", () => {
    const actions = ["add", "take", "drop"]
      .map(
        (name) => `let ${name}Total = 0;
export const ${name} = (value: 1 | 2) => {
  if (${name}Total < 2) ${name}Total += value;
};
`,
      )
      .join("");
    const result = runProgram(`${BOX}${actions}${CHECK}`);
    expect(result.stdout).toContain("193 states generated, 64 distinct states found");
    expect(result.status).toBe(0);
  });

  it("passes a fair check that a property needs", () => {
    const result = runProgram(`import { TLA } from "tla";
${getHeapProgram({})}TLA.fair(check);
TLA.fair(grow);
export const isEventuallyFull = TLA.eventually(() => count === 2);
`);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
  });
});
