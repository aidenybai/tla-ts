import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { TlaTypeScriptError } from "../../src/errors";
import { compileProofSpec } from "../../src/typescript/proof";
import { FIXTURES } from "./check-harness";

const PROOFS = join(FIXTURES, "typescript/proof");

const readProof = (name: string) => readFileSync(join(PROOFS, name), "utf8");

const compileSource = (source: string) => compileProofSpec({ source, fileName: "spec.ts" });

const compileModules = (source: string, files: Record<string, string>) =>
  compileProofSpec({ source, fileName: "/spec.ts", files: new Map(Object.entries(files)) });

const PACKAGE = {
  "/node_modules/pkg/package.json":
    '{"name":"pkg","type":"module","exports":"./index.js","types":"index.d.ts"}',
  "/node_modules/pkg/index.js": "export const helper = (n) => n;\n",
  "/node_modules/pkg/index.d.ts":
    "export interface Shape { size: number }\nexport declare const helper: (n: number) => number;\n",
};

const getSection = (source: string, start: string) => {
  const from = source.indexOf(start);
  if (from === -1) throw new Error(`no section ${start}`);
  return source.slice(from, source.indexOf("\n\n", from));
};

const COUNTER_MODULE = `---- MODULE counter ----
EXTENDS Integers, Sequences, FiniteSets, TLAPS

VARIABLE count

vars == <<count>>

TypeOK == count \\in Int

Init == count = 0

increment == count' = count + 1

reset == count' = 0

Next == \\/ increment
        \\/ reset

Spec == Init /\\ [][Next]_vars

isNonNegative == count >= 0

Inv == /\\ TypeOK
       /\\ isNonNegative

THEOREM Invariance == Spec => []Inv
<1>1. Init => Inv
  BY DEF Init, Inv, TypeOK, isNonNegative
<1>2. Inv /\\ [Next]_vars => Inv'
  <2> SUFFICES ASSUME Inv, [Next]_vars PROVE Inv' OBVIOUS
  <2>1. ASSUME increment PROVE Inv'
    BY <2>1 DEF Inv, TypeOK, increment, vars, isNonNegative
  <2>2. ASSUME reset PROVE Inv'
    BY <2>2 DEF Inv, TypeOK, reset, vars, isNonNegative
  <2>3. CASE UNCHANGED vars
    BY <2>3 DEF Inv, TypeOK, vars, isNonNegative
  <2>. QED BY <2>1, <2>2, <2>3 DEF Next
<1>. QED BY <1>1, <1>2, PTL DEF Spec

THEOREM Spec => []isNonNegative BY Invariance, PTL DEF Inv

====
`;

describe("the proof compiler writes a TLA+ module that proves the exported booleans invariant", () => {
  it("writes a counter's state, actions, invariant and inductive proof", () => {
    const spec = compileProofSpec({ source: readProof("counter.ts"), fileName: "counter.ts" });
    expect(spec.name).toBe("counter");
    expect(spec.source).toBe(COUNTER_MODULE);
  });

  it("names the module after the file", () => {
    const source = readProof("counter.ts");
    expect(compileProofSpec({ source }).name).toBe("spec");
    expect(compileProofSpec({ source, fileName: "lib/my-counter.tla.ts" }).name).toBe("my_counter");
    expect(compileProofSpec({ source, fileName: "/counter.ts", files: new Map() }).name).toBe(
      "counter",
    );
  });

  it("writes records in a sequence, a pure helper, an inlined switch and a reused value", () => {
    const spec = compileProofSpec({
      source: readProof("continuations.ts"),
      fileName: "continuations.ts",
    });
    expect(getSection(spec.source, "TypeOK ==")).toBe(
      `TypeOK == /\\ stack \\in Seq([kind: {"call", "handler"}, value: Int])
          /\\ cont \\in Int
          /\\ depth \\in Int`,
    );
    expect(spec.source).toContain("\nAbs(a) == IF a >= 0 THEN a ELSE -a\n");
    expect(spec.source).toContain("\nMAX_DEPTH == 8\n\nisFull == Len(stack) >= MAX_DEPTH\n");
    expect(getSection(spec.source, "push(value) ==")).toBe(
      `push(value) ==
  IF isFull \\/ value < 0
    THEN UNCHANGED vars
    ELSE /\\ stack' = Append(stack, [kind |-> "call", value |-> value])
         /\\ depth' = depth + 1
         /\\ UNCHANGED cont`,
    );
    expect(getSection(spec.source, "pop ==")).toBe(
      `pop ==
  LET top == stack[Len(stack)]
  IN  IF Len(stack) = 0
        THEN UNCHANGED vars
        ELSE /\\ stack' = SubSeq(stack, 1, Len(stack) - 1)
             /\\ cont' = IF top.kind = "call"
                          THEN top.value
                          ELSE IF top.kind = "handler"
                                 THEN cont + top.value
                                 ELSE cont
             /\\ depth' = depth - 1`,
    );
    expect(getSection(spec.source, "Next ==")).toBe(
      `Next == \\/ \\E value \\in Int : push(value)
        \\/ \\E value \\in Int : pushHandler(value)
        \\/ pop`,
    );
    expect(spec.source).toContain("\ngetCont == cont\n");
    expect(spec.source).toContain(
      "\nholdsNonNegative == \\A i \\in DOMAIN stack : stack[i].value >= 0\n",
    );
    expect(spec.source).toContain("\ntracksDepth == depth = Len(stack)\n");
    expect(spec.source).toContain(
      "  <2>3. ASSUME pop PROVE Inv'\n    BY <2>3 DEF Inv, TypeOK, pop, vars, Abs, MAX_DEPTH, isFull, getCont, isBounded, holdsNonNegative, isContNonNegative, tracksDepth\n",
    );
  });

  it("nests the branches of early returns", () => {
    const spec = compileSource(
      `let x = 0;
let y = 0;
export const move = (n: number) => {
  if (n < 0) {
    y = 1;
    return;
  }
  x = n;
  if (n > 10) {
    if (n > 20) return;
    y = 2;
  }
  x += 1;
};
export const isOk = () => x >= 0;
`,
    );
    expect(getSection(spec.source, "move(n) ==")).toBe(
      `move(n) ==
  IF n < 0
    THEN /\\ y' = 1
         /\\ UNCHANGED x
    ELSE IF n > 10
           THEN IF n > 20
                  THEN /\\ x' = n
                       /\\ UNCHANGED y
                  ELSE /\\ x' = n + 1
                       /\\ y' = 2
           ELSE /\\ x' = n + 1
                /\\ UNCHANGED y`,
    );
  });

  it("merges the branches of a switch that goes on, grouping its cases", () => {
    const spec = compileSource(
      `let state: "a" | "b" | "c" = "a";
let steps = 0;
export const next = () => {
  switch (state) {
    case "a":
    case "b": {
      state = "c";
      break;
    }
    default:
      state = "a";
      steps += 1;
  }
  steps += 1;
};
export const counted = () => steps >= 0;
`,
    );
    expect(getSection(spec.source, "next ==")).toBe(
      `next ==
  LET steps_1 == IF state = "a" \\/ state = "b" THEN steps ELSE steps + 1
  IN  /\\ state' = IF state = "a" \\/ state = "b" THEN "c" ELSE "a"
      /\\ steps' = steps_1 + 1`,
    );
  });

  it("binds a value that a later read reuses, once", () => {
    const spec = compileSource(
      `let counts: Record<string, number> = { a: 0 };
let done = false;
const mark = (key: string) => {
  counts[key] = 0;
  done = true;
};
export const step = (count: number) => {
  counts.b = count;
  counts.a = count;
  if ("b" in counts) counts.a++;
  if (count > 0) {
    mark("c");
    return;
  }
  mark("d");
};
export const ok = () => counts.a >= 0;
`,
    );
    expect(getSection(spec.source, "step(count) ==")).toBe(
      `step(count) ==
  LET counts_1 == [counts EXCEPT !["b"] = count]
      counts_2 == [counts_1 EXCEPT !["a"] = count]
      counts_3 == IF "b" \\in DOMAIN counts_2 THEN [counts_2 EXCEPT !["a"] = @ + 1] ELSE counts_2
  IN  IF count > 0
        THEN /\\ counts' = [counts_3 EXCEPT !["c"] = 0]
             /\\ done' = TRUE
        ELSE /\\ counts' = [counts_3 EXCEPT !["d"] = 0]
             /\\ done' = TRUE`,
    );
  });

  it("writes sets, tuples, strings, spreads, Math and the index parameter of every", () => {
    const spec = compileSource(
      `interface Job { id: number; tags: number[] }
let jobs: Job[] = [];
let slots: Set<number> = new Set([1]);
let pair: [number, boolean] = [0, true];
let label = "x";
let current: Job = { id: 0, tags: [] };
export const add = (job: Job, count: number) => {
  const first = jobs.length === 0 ? job : jobs[0];
  if (count % 2 === 0 || Math.floor(count / 2) > Math.max(count, 3)) return;
  jobs = [...jobs, job];
  jobs = [job, ...jobs.slice(1, 2), ...jobs];
  slots.add(count);
  slots.delete(first.id);
  label += "!";
  pair = [Math.abs(-count) + Math.min(count, 2), !pair[1]];
  current = { ...current, id: first.id };
  current.tags.push(count);
  current.tags[0] = 1;
  const last = jobs.pop();
  jobs.unshift(last!);
};
export const isTagged = () => jobs.every((job, index) => job.tags.includes(index) && job.id >= 0);
export const hasSlots = () => slots.has(1) || slots.size > 0 || jobs.some((job) => job.id > 0);
export const isLabeled = () => label.length >= 1 && label !== "" && pair[0] >= 0;
export const last = () => jobs.at(-1);
`,
    );
    expect(getSection(spec.source, "TypeOK ==")).toBe(
      `TypeOK == /\\ jobs \\in Seq([id: Int, tags: Seq(Int)])
          /\\ slots \\in SUBSET Int
          /\\ pair \\in Int \\X BOOLEAN
          /\\ label \\in STRING
          /\\ current \\in [id: Int, tags: Seq(Int)]`,
    );
    expect(getSection(spec.source, "Init ==")).toBe(
      `Init == /\\ jobs = <<>>
        /\\ slots = {1}
        /\\ pair = <<0, TRUE>>
        /\\ label = "x"
        /\\ current = [id |-> 0, tags |-> <<>>]`,
    );
    expect(getSection(spec.source, "add(job, count) ==")).toBe(
      `add(job, count) ==
  LET jobs_1 == Append(jobs, job)
      slots_1 == slots \\cup {count}
      first == IF Len(jobs) = 0 THEN job ELSE jobs[1]
      current_1 == [current EXCEPT !.id = first.id]
      current_2 == [current_1 EXCEPT !.tags = Append(@, count)]
      jobs_2 == <<job>> \\o SubSeq(jobs_1, 2, Min(2, Len(jobs_1))) \\o jobs_1
      jobs_3 == SubSeq(jobs_2, 1, Len(jobs_2) - 1)
      last_1 == jobs_2[Len(jobs_2)]
  IN  IF Remainder(count, 2) = 0 \\/ FloorDiv(count, 2) > Max(count, 3)
        THEN UNCHANGED vars
        ELSE /\\ jobs' = <<last_1>> \\o jobs_3
             /\\ slots' = slots_1 \\ {first.id}
             /\\ pair' = <<Abs(-count) + Min(count, 2), ~pair[2]>>
             /\\ label' = label \\o "!"
             /\\ current' = [current_2 EXCEPT !.tags[1] = 1]`,
    );
    expect(spec.source).toContain(
      "\nisTagged ==\n  \\A i \\in DOMAIN jobs : (\\E i_1 \\in DOMAIN jobs[i].tags : jobs[i].tags[i_1] = i - 1) /\\ jobs[i].id >= 0\n",
    );
    expect(spec.source).toContain(
      "\nhasSlots ==\n  1 \\in slots \\/ Cardinality(slots) > 0 \\/ (\\E i \\in DOMAIN jobs : jobs[i].id > 0)\n",
    );
    expect(spec.source).toContain(
      '\nisLabeled == Len(label) >= 1 /\\ label # "" /\\ pair[1] >= 0\n',
    );
    expect(spec.source).toContain("\nlast == jobs[Len(jobs)]\n");
    expect(spec.source).toContain(
      "\nRemainder(a, b) == IF a >= 0 THEN a % Abs(b) ELSE -((-a) % Abs(b))\n",
    );
  });

  it("lets a state variable without a value start anywhere in its type", () => {
    const spec = compileProofSpec({
      source: readFileSync(join(FIXTURES, "typescript/examples/hour-clock/hour-clock.ts"), "utf8"),
      fileName: "hour-clock.ts",
    });
    expect(spec.source).toContain("\nTypeOK == hr \\in {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}\n");
    expect(spec.source).toContain("\nInit == hr \\in {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}\n");
    expect(spec.source).toContain("\ntick == hr' = IF hr # 12 THEN hr + 1 ELSE 1\n");
  });

  it("quantifies an invariant with parameters and renames what TLA+ reserves", () => {
    const spec = compileSource(
      `let Len = 0;
let Init = 1;
const LIMIT = 2;
export const step = (count: number) => {
  Len = count + Init;
};
export const isSmall = (bound: number) => bound < 0 || Len <= bound + LIMIT;
`,
    );
    expect(spec.source).toContain("\nVARIABLES Len_1, Init_1\n");
    expect(spec.source).toContain(
      "\nstep(count) ==\n  /\\ Len_1' = count + Init_1\n  /\\ UNCHANGED Init_1\n",
    );
    expect(spec.source).toContain(
      "\nInv == /\\ TypeOK\n       /\\ \\A bound \\in Int : isSmall(bound)\n",
    );
    expect(spec.source).toContain(
      "\nTHEOREM Spec => [](\\A bound \\in Int : isSmall(bound)) BY Invariance, PTL DEF Inv\n",
    );
  });

  it("proves only type correctness of a module without invariants", () => {
    const spec = compileSource("let count = 0;\nexport const bump = () => {\n  count += 1;\n};\n");
    expect(spec.source).toContain("\nInv == TypeOK\n");
    expect(spec.source).not.toContain("THEOREM Spec => []");
  });

  it("parenthesizes an operand of another operator of the same precedence, and a value it equates", () => {
    const spec = compileSource(
      `let ok = true;
let count = 0;
let seen: Set<number> = new Set([1, 2]);
export const step = (a: boolean, b: boolean, c: boolean, d: boolean, n: number) => {
  ok = (a && b) || (c && d);
  count = (n + 1) - (n - 1) - -n - -(-n);
  seen.add(n);
  seen.delete(n - 1);
};
export const flip = (n: number) => {
  ok = n > 0 && false;
};
export const isOk = () => ok && (count > 0 || !ok);
`,
    );
    expect(getSection(spec.source, "step(a, b, c, d, n) ==")).toBe(
      `step(a, b, c, d, n) ==
  LET seen_1 == seen \\cup {n}
  IN  /\\ ok' = ((a /\\ b) \\/ (c /\\ d))
      /\\ count' = (n + 1) - (n - 1) - -n - -(-n)
      /\\ seen' = seen_1 \\ {n - 1}`,
    );
    expect(getSection(spec.source, "flip(n) ==")).toBe(
      "flip(n) ==\n  /\\ ok' = (n > 0 /\\ FALSE)\n  /\\ UNCHANGED <<count, seen>>",
    );
    expect(spec.source).toContain("\nisOk == ok /\\ (count > 0 \\/ ~ok)\n");
  });

  it("stutters where nothing changes the state", () => {
    const spec = compileSource("let count = 0;\nexport const isZero = () => count === 0;\n");
    expect(spec.source).toContain("\nNext == UNCHANGED vars\n");
    expect(spec.source).toContain(
      "  <2>1. CASE UNCHANGED vars\n    BY <2>1 DEF Inv, TypeOK, vars, isZero\n  <2>. QED BY <2>1 DEF Next\n",
    );
  });
});

describe("the proof compiler reads the modules a program imports, as compile loads them", () => {
  it("names each module's state apart, and loads a module that two modules import once", () => {
    const spec = compileModules(
      `import { bump } from "./left.ts";
import { bumpRight } from "./right.ts";
import { count as shared } from "./shared.ts";
let count = 0;
export const step = () => {
  bump();
  bumpRight();
  count += 1;
};
export const agrees = () => shared >= 0 && count >= 0;
`,
      {
        "/shared.ts":
          "export let count = 0;\nexport const add = (n: number) => {\n  count += n;\n};\n",
        "/left.ts": 'import { add } from "./shared.ts";\nexport const bump = () => add(1);\n',
        "/right.ts":
          'import * as Shared from "./shared.ts";\nexport const bumpRight = () => Shared.add(2);\n',
      },
    );
    expect(spec.source).toContain("\nVARIABLES count, count_1\n");
    expect(getSection(spec.source, "step ==")).toBe(
      `step ==
  LET count_2 == count_1 + 1
  IN  /\\ count' = count + 1
      /\\ count_1' = count_2 + 2`,
    );
    expect(spec.source).toContain("\nagrees == count_1 >= 0 /\\ count >= 0\n");
  });

  it("follows default, namespace and star exports, and leaves out what only types import", () => {
    const spec = compileModules(
      `import { type Effect, isSuccess } from "./effect.ts";
import type { Shape } from "pkg";
import * as Runtime from "./runtime/index.ts";
import { double } from "./runtime/index.ts";
let results: number[] = [];
let runs = 0;
let shape: Shape = { size: 1 };
export const run = (effect: Effect) => {
  Runtime.record();
  runs += 1;
  if (isSuccess(effect)) results.push(double(effect.value));
};
export const tracks = () => Runtime.runs === runs && shape.size > 0;
`,
      {
        ...PACKAGE,
        "/effect.ts": `export interface Effect { kind: "succeed" | "fail"; value: number }
export const succeed = (value: number): Effect => ({ kind: "succeed", value });
export const isSuccess = (effect: Effect) => effect.kind === "succeed";
export let runs = 0;
export const record = () => {
  runs += 1;
};
`,
        "/runtime/index.ts":
          'export * from "../effect.ts";\nexport { default as double } from "./double.ts";\n',
        "/runtime/double.ts": "export default (n: number) => n * 2;\n",
      },
    );
    expect(spec.source).toContain("\nVARIABLES results, runs, shape, runs_1\n");
    expect(spec.source).toContain(
      '\nisSuccess(effect) == effect.kind = "succeed"\n\ndefault(n) == n * 2\n',
    );
    expect(spec.source).not.toContain("succeed(value)");
    expect(getSection(spec.source, "run(effect) ==")).toBe(
      `run(effect) ==
  /\\ results' = IF isSuccess(effect)
                  THEN Append(results, default(effect.value))
                  ELSE results
  /\\ runs' = runs + 1
  /\\ runs_1' = runs_1 + 1
  /\\ UNCHANGED shape`,
    );
    expect(spec.source).toContain("\ntracks == runs_1 = runs /\\ shape.size > 0\n");
  });

  it("reads modules that import each other, and an imported enum as its values", () => {
    const cycle = compileModules(
      `import { even } from "./even.ts";
let parity = true;
export const step = (n: 0 | 1 | 2) => {
  parity = even(n);
};
export const isBoolean = () => parity || !parity;
`,
      {
        "/even.ts":
          'import { isZero } from "./odd.ts";\nexport const even = (n: number) => isZero(n % 2);\nexport const one = 1;\n',
        "/odd.ts":
          'import { one } from "./even.ts";\nexport const isZero = (n: number) => n !== one;\n',
      },
    );
    expect(cycle.source).toContain(
      "\none == 1\n\nisZero(n) == n # one\n\neven(n) == isZero(Remainder(n, 2))\n",
    );
    const light = compileModules(
      `import { Light, next } from "./light.ts";
let light: Light = Light.Red;
export const step = () => {
  light = next(light);
};
export const isLit = () => light === Light.Red || light === Light.Green || light === Light.Yellow;
`,
      {
        "/light.ts": `export enum Light { Red = "red", Green = "green", Yellow = "yellow" }
export const next = (light: Light) =>
  light === Light.Red ? Light.Green : light === Light.Green ? Light.Yellow : Light.Red;
`,
      },
    );
    expect(light.source).toContain('\nTypeOK == light \\in {"red", "green", "yellow"}\n');
    expect(light.source).toContain(
      '\nnext(light_1) ==\n  IF light_1 = "red" THEN "green" ELSE IF light_1 = "green" THEN "yellow" ELSE "red"\n',
    );
  });

  it("loads x.ts for ./x.js, takes the entry's re-exports, and changes what a module exports", () => {
    expect(
      compileModules(
        'import { double } from "./math.js";\nlet n = 0;\nexport const step = () => {\n  n = double(n);\n};\nexport const isEven = () => n % 2 === 0;\n',
        { "/math.ts": "export const double = (n: number) => n * 2;\n" },
      ).source,
    ).toContain("\ndouble(n_1) == n_1 * 2\n");
    const reexported = compileModules(
      'export { step } from "./store.ts";\nexport { isSmall } from "./store.ts";\n',
      {
        "/store.ts":
          "let count = 0;\nexport const step = () => {\n  count = 0;\n};\nexport const isSmall = () => count < 10;\n",
      },
    );
    expect(reexported.source).toContain("\nNext == step\n");
    expect(reexported.source).toContain("\nTHEOREM Spec => []isSmall BY Invariance, PTL DEF Inv\n");
    expect(
      compileModules(
        'import { items } from "./store.ts";\nexport const step = (n: number) => {\n  items.push(n);\n};\nexport const ok = () => items.length >= 0;\n',
        { "/store.ts": "export const items: number[] = [];\n" },
      ).source,
    ).toContain("\nstep(n) == items' = Append(items, n)\n");
  });

  const STEP = "let n = 0;\nexport const ok = () => n >= 0;\n";

  it.each([
    [
      "an import without the extension that Node needs",
      `import { double } from "./math";\n${STEP}`,
      { "/math.ts": "export const double = (n: number) => n * 2;\n" },
      "/spec.ts:1:24 tla-ts can't load the module ./math",
    ],
    [
      "an import of a directory",
      `import { double } from "./math";\n${STEP}`,
      { "/math/index.ts": "export const double = (n: number) => n * 2;\n" },
      "/spec.ts:1:24 tla-ts can't load the module ./math",
    ],
    [
      "a value from a package",
      `import { helper } from "pkg";\nlet n = 0;\nexport const step = () => {\n  n = helper(n);\n};\nexport const ok = () => n >= 0;\n`,
      PACKAGE,
      "/spec.ts:4:7 tla-ts can't prove helper, which /node_modules/pkg/index.d.ts declares: it proves the program's own TypeScript modules",
    ],
    [
      "a module that runs a statement as it loads",
      `import "./setup.ts";\n${STEP}`,
      { "/setup.ts": "console.log(1);\n" },
      "/setup.ts:1:1 tla-ts can't prove the top-level statement console.log(1);: it proves let, const, function, interface, type, enum, import and export declarations",
    ],
    [
      "a write to an import",
      `import { count } from "./store.ts";\n${STEP}export const step = () => {\n  count = 1;\n};\n`,
      { "/store.ts": "export let count = 0;\n" },
      "/spec.ts:5:3 tla-ts can't prove a write to the import count: JavaScript's imports are read-only, so call a function of its module that writes it",
    ],
    [
      "a module as a value",
      `import * as Store from "./store.ts";\n${STEP}export const step = () => {\n  n = Store;\n};\n`,
      { "/store.ts": "export let count = 0;\n" },
      "/spec.ts:5:7 tla-ts can't prove the module Store as a value: read or call what it exports",
    ],
    [
      "an exported state variable",
      "let count = 0;\nexport { count };\nexport const ok = () => count >= 0;\n",
      {},
      "/spec.ts:2:10 tla-ts can't prove the exported value count: export functions, and keep the state in a let",
    ],
  ])("rejects %s", (_name, source, files, message) => {
    expect(() => compileModules(source, files)).toThrow(TlaTypeScriptError);
    expect(() => compileModules(source, files)).toThrow(message);
  });
});

describe("the proof compiler runs a local function where the code calls it", () => {
  it("inlines closures that read and write what's around them, callbacks and made functions", () => {
    const spec = compileSource(
      `let total = 0;
let items: number[] = [];
const twice = (f: (n: number) => number, n: number) => f(f(n));
const makeAdder = (k: number) => (n: number) => n + k;
export const step = (n: number) => {
  const add = (m: number) => m + n;
  const bump = (by: number) => {
    total += by;
  };
  bump(add(1));
  const add2 = makeAdder(2);
  total = twice(add2, total);
  function helper(x: number, y = 3) {
    return x * y;
  }
  items.push(helper(n));
  const ok = items.every((item) => item >= add(0) - n);
  if (!ok) return;
  bump(1);
};
export const isNonNegative = () => total >= 0;
`,
    );
    expect(spec.source).not.toContain("twice");
    expect(getSection(spec.source, "step(n) ==")).toBe(
      `step(n) ==
  LET by == 1 + n
      total_1 == total + by
      n_1 == total_1 + 2
      items_1 == Append(items, n * 3)
      ok == \\A i \\in DOMAIN items_1 : items_1[i] >= (0 + n) - n
      total_2 == n_1 + 2
  IN  IF ~ok
        THEN /\\ total' = n_1 + 2
             /\\ items' = items_1
        ELSE /\\ total' = total_2 + 1
             /\\ items' = items_1`,
    );
  });

  it("reads what a closure captures when it runs, and what a made function captured when made", () => {
    expect(
      compileSource(
        "let flag = false;\nexport const step = () => {\n  let ready = false;\n  const check = () => ready;\n  ready = true;\n  flag = check();\n};\nexport const isOff = () => !flag;\n",
      ).source,
    ).toContain("\nstep == flag' = TRUE\n");
    expect(
      compileSource(
        "let n = 0;\nconst make = (k: number) => () => k;\nexport const step = () => {\n  const one = make(1);\n  const two = make(2);\n  n = one() + two();\n};\nexport const ok = () => n >= 0;\n",
      ).source,
    ).toContain("\nstep == n' = 3\n");
  });

  it("runs a helper's body where the action has changed the state that the helper reads", () => {
    const spec = compileSource(
      "let count = 0;\nconst isBig = () => count > 5;\nexport const step = () => {\n  count = 10;\n  if (!isBig()) count = 0;\n};\nexport const isSmall = () => count <= 5;\n",
    );
    expect(spec.source).toContain("\nstep == count' = 10\n");
  });

  it("reads a new object that a function built, after a write to the state", () => {
    expect(
      compileSource(
        `interface Effect { status: "succeed" | "fail"; value: number }
const succeed = (value: number): Effect => ({ status: "succeed", value });
let items: number[] = [];
let total = 0;
export const step = (n: number) => {
  const effect = succeed(n);
  items.push(2);
  total = effect.value;
};
export const ok = () => total >= 0;
`,
      ).source,
    ).toContain("\n  IN  /\\ items' = Append(items, 2)\n      /\\ total' = effect.value\n");
  });

  it("runs forEach as a loop, and a reduce of an array whose length is fixed", () => {
    const spec = compileSource(
      `let total = 0;
let seen: Set<number> = new Set();
const WEIGHTS = [1, 2, 3];
export const step = (xs: number[]) => {
  xs.forEach((x) => {
    seen.add(x);
  });
  total = WEIGHTS.reduce((sum, weight) => sum + weight, total);
};
export const ok = () => total >= 0;
`,
    );
    expect(getSection(spec.source, "step(xs) ==")).toBe(
      `step(xs) ==
  LET accumulated == total + WEIGHTS[1]
      accumulated_1 == accumulated + WEIGHTS[2]
      accumulated_2 == accumulated_1 + WEIGHTS[3]
  IN  /\\ total' = accumulated_2
      /\\ seen' = seen \\cup {xs[i] : i \\in DOMAIN xs}`,
    );
  });
});

describe("the proof compiler unrolls loops with literal bounds and summarizes loops over collections", () => {
  it("unrolls loops whose conditions fold, with break, continue, labels and do...while", () => {
    const spec = compileProofSpec({ source: readProof("loops.ts"), fileName: "loops.ts" });
    expect(getSection(spec.source, "settle ==")).toBe(
      `settle ==
  LET steps_1 == steps + 1
      steps_2 == steps_1 + 2
      steps_3 == steps_2 + 1
      steps_4 == steps_3 + 1
      steps_5 == steps_4 + 2
      steps_6 == steps_5 + 1
  IN  /\\ steps' = steps_6 + 1
      /\\ UNCHANGED <<grid, tags, isFlagged>>`,
    );
  });

  it("summarizes loops over arrays, sets and ranges as sequences, set images and quantifiers", () => {
    const spec = compileProofSpec({ source: readProof("loops.ts"), fileName: "loops.ts" });
    expect(getSection(spec.source, "fill(n) ==")).toBe(
      `fill(n) ==
  LET row == [j \\in 1..Max(n, 0) |-> LET i == j - 1 IN i]
  IN  /\\ grid' = row
      /\\ UNCHANGED <<tags, steps, isFlagged>>`,
    );
    expect(getSection(spec.source, "tally(xs) ==")).toBe(
      `tally(xs) ==
  /\\ tags' = tags \\cup {xs[i] : i \\in {i \\in DOMAIN xs : ~(xs[i] < 0)}}
  /\\ steps' = steps + Len(xs)
  /\\ isFlagged' = IF \\E i_1 \\in DOMAIN xs : xs[i_1] > 1000
                    THEN TRUE
                    ELSE isFlagged
  /\\ UNCHANGED grid`,
    );
    expect(spec.source).toContain(
      "\nisGridNatural == IF \\E i \\in DOMAIN grid : grid[i] < 0 THEN FALSE ELSE TRUE\n",
    );
  });

  it("counts down, nests loops over collections, and runs no iteration of an empty loop", () => {
    expect(
      compileSource(
        "let out: number[] = [];\nexport const step = (n: number) => {\n  for (let i = n; i >= 1; i--) out.push(i);\n};\nexport const ok = () => out.every((x) => x >= 1);\n",
      ).source,
    ).toContain(
      "\nstep(n) == out' = out \\o [j \\in 1..Max(n, 0) |-> LET i == n - (j - 1) IN i]\n",
    );
    expect(
      compileSource(
        "let seen: Set<number> = new Set();\nexport const step = (rows: number[][]) => {\n  for (const row of rows) {\n    for (const cell of row) seen.add(cell);\n  }\n};\nexport const ok = () => !seen.has(-1);\n",
      ).source,
    ).toContain(
      "\nstep(rows) ==\n  seen' = seen \\cup UNION {{rows[i][i_1] : i_1 \\in DOMAIN rows[i]} : i \\in DOMAIN rows}\n",
    );
    expect(
      compileSource(
        "let total = 0;\nexport const step = () => {\n  for (const x of []) total += 1;\n  for (let i = 0; i < 0; i++) total += 1;\n  for (let i = 5; i < 2; i++) total += 1;\n};\nexport const ok = () => total >= 0;\n",
      ).source,
    ).toContain("\nstep == UNCHANGED vars\n");
  });

  it("gives each iteration its own let, and folds a switch on the counter of an unrolled loop", () => {
    expect(
      compileSource(
        "let out: number[] = [];\nexport const step = () => {\n  for (let i = 0; i < 3; i++) {\n    const get = () => i * 2;\n    out.push(get());\n  }\n};\nexport const ok = () => out.length >= 0;\n",
      ).source,
    ).toContain(
      "\nstep ==\n  LET out_1 == Append(out, 0)\n      out_2 == Append(out_1, 2)\n  IN  out' = Append(out_2, 4)\n",
    );
    expect(
      compileSource(
        "let total = 0;\nexport const step = () => {\n  for (let i = 0; i < 4; i++) {\n    switch (i) {\n      case 1:\n        continue;\n      case 2:\n        break;\n      default:\n        total += 10;\n    }\n    total += 1;\n  }\n};\nexport const ok = () => total >= 0;\n",
      ).source,
    ).toContain(
      "\nstep ==\n  LET total_1 == total + 10\n      total_2 == total_1 + 1\n      total_3 == total_2 + 1\n      total_4 == total_3 + 10\n  IN  total' = total_4 + 1\n",
    );
  });

  it("iterates over the keys of a Record and the elements of a Set", () => {
    expect(
      getSection(
        compileSource(
          'let seen: Set<string> = new Set();\nlet marks: Set<number> = new Set();\nexport const step = (counts: Record<string, number>, xs: Set<number>) => {\n  for (const key in counts) seen.add(key);\n  xs.forEach((x) => {\n    if (x > 0) marks.add(x);\n  });\n};\nexport const ok = () => !seen.has("") || marks.size >= 0;\n',
        ).source,
        "step(counts, xs) ==",
      ),
    ).toBe(
      "step(counts, xs) ==\n  /\\ seen' = seen \\cup DOMAIN counts\n  /\\ marks' = marks \\cup {x \\in xs : x > 0}",
    );
  });

  it("inlines a function called where it's written, a generic helper, and a default of an earlier parameter", () => {
    expect(
      compileSource(
        "let n = 0;\nexport const step = (k: number) => {\n  n = ((a: number, b = a + 1) => a + b)(k);\n};\nexport const ok = () => n >= 0;\n",
      ).source,
    ).toContain("\nstep(k) ==\n  LET b == k + 1\n  IN  n' = k + b\n");
    expect(
      compileSource(
        "let n = 0;\nconst first = <T>(xs: T[], fallback: T) => (xs.length > 0 ? xs[0] : fallback);\nexport const step = (xs: number[]) => {\n  n = first(xs, 0);\n};\nexport const ok = () => n >= 0;\n",
      ).source,
    ).toContain("\nstep(xs) == n' = IF Len(xs) > 0 THEN xs[1] ELSE 0\n");
  });

  it("defines a helper that only an initial value calls", () => {
    const source = compileSource(
      `const LIMIT: number = 4;
let count = Math.max(LIMIT, 2);
export const isSmall = () => count < 10;
`,
    ).source;
    expect(getSection(source, "Max(a, b) ==")).toBe("Max(a, b) == IF a >= b THEN a ELSE b");
    expect(getSection(source, "Init ==")).toBe("Init == count = Max(LIMIT, 2)");
  });

  it("changes a new local array, and breaks out of a labeled block", () => {
    expect(
      compileSource(
        "let out: number[] = [];\nexport const step = (n: number) => {\n  const local: number[] = [];\n  local.push(n);\n  local.push(n + 1);\n  local[0] = 7;\n  out = local;\n};\nexport const ok = () => out.length >= 0;\n",
      ).source,
    ).toContain(
      "\nstep(n) ==\n  LET local == Append(<<>>, n)\n      local_1 == Append(local, n + 1)\n      local_2 == [local_1 EXCEPT ![1] = 7]\n  IN  out' = local_2\n",
    );
    expect(
      compileSource(
        "let n = 0;\nexport const step = (k: number) => {\n  done: {\n    if (k > 3) break done;\n    n = k;\n  }\n};\nexport const ok = () => n <= 3;\n",
      ).source,
    ).toContain("\nstep(k) == n' = IF k > 3 THEN n ELSE k\n");
  });
});

describe("the proof compiler tells what lies outside the provable subset", () => {
  const STATE = "let count = 0;\n";
  const INVARIANT = "export const isSmall = () => count < 10;\n";
  const getStep = (body: string) => `${STATE}export const step = () => {\n${body}};\n${INVARIANT}`;

  it.each([
    [
      "a loop whose end depends on the state",
      getStep("  while (count < 3) count += 1;\n"),
      "spec.ts:3:10 tla-ts can't prove a loop whose condition count < 3 depends on what it can't know before the loop runs: count from a start to a bound by one, iterate over an array or a Set, or bound the loop with literals",
    ],
    [
      "a throw",
      getStep('  if (count > 3) throw new Error("big");\n  count += 1;\n'),
      "spec.ts:3:18 tla-ts can't prove a function that throws: return early to leave the state as it is, or make the condition an invariant",
    ],
    [
      "loose equality",
      `${STATE}export const isSmall = () => count == 10;\n`,
      "spec.ts:2:30 tla-ts can't prove count == 10, which coerces its operands: write ===",
    ],
    [
      "division",
      getStep("  count = count / 2;\n"),
      "spec.ts:3:11 tla-ts can't prove / of numbers, which may not be an integer: write Math.floor(a / b)",
    ],
    [
      "an exponent that isn't a literal",
      getStep("  count = 2 ** count;\n"),
      "spec.ts:3:16 tla-ts can't prove 2 ** count: write the exponent as a literal, since a negative one gives a fraction",
    ],
    [
      "a fraction",
      `let count = 0.5;\n${INVARIANT}`,
      "spec.ts:1:13 tla-ts can't prove the number 0.5: it proves integers",
    ],
    [
      "an import of a module it can't find",
      `import { x } from "./x";\n${STATE}${INVARIANT}`,
      "spec.ts:1:19 tla-ts can't load the module ./x",
    ],
    [
      "a module without state",
      "export const isSmall = () => 1 < 10;\n",
      "spec.ts:1:1 tla-ts finds no state to prove: declare the state with a top-level let",
    ],
    [
      "a top-level statement",
      `${STATE}console.log(count);\n${INVARIANT}`,
      "spec.ts:2:1 tla-ts can't prove the top-level statement console.log(count);: it proves let, const, function, interface, type, enum, import and export declarations",
    ],
    [
      "an exported value",
      `export let count = 0;\n${INVARIANT}`,
      "spec.ts:1:12 tla-ts can't prove the exported value count: export functions, and keep the state in a let",
    ],
    [
      "a function as a value",
      `${STATE}const f = () => 1;\n${getStep("  count = f.length;\n").slice(STATE.length)}`,
      "spec.ts:4:11 tla-ts can't prove a function as a value: call f instead",
    ],
    [
      "equality of objects",
      "let items: number[][] = [];\nexport const isSmall = () => items[0] === items[1];\n",
      "spec.ts:2:30 tla-ts can't prove items[0] === items[1], which JavaScript compares by identity: compare the fields or elements",
    ],
    [
      "an optional field",
      "interface P { a?: number }\nlet p: P = {};\nexport const isSmall = () => 1 < 10;\n",
      "spec.ts:2:8 tla-ts can't prove an optional field: give a a value in every P",
    ],
    [
      "a value that may be undefined",
      "let p: number | undefined = undefined;\nexport const isSmall = () => 1 < 10;\n",
      "spec.ts:1:8 tla-ts can't prove a value of type undefined",
    ],
    [
      "a Map",
      "let m: Map<number, number> = new Map();\nexport const isSmall = () => 1 < 10;\n",
      "spec.ts:1:8 tla-ts can't prove a value of type a Map",
    ],
    [
      "a type that holds itself",
      "interface Tree { children: Tree[] }\nlet tree: Tree = { children: [] };\nexport const isSmall = () => 1 < 10;\n",
      "spec.ts:2:11 tla-ts can't prove a value of type Tree, whose parts nest without an end",
    ],
    [
      "a type that holds itself with larger type arguments",
      "interface Nest<Item> { value: Item; inner: Nest<Item[]>[] }\nlet nest: Nest<number> = { value: 1, inner: [] };\nexport const isSmall = () => 1 < 10;\n",
      "spec.ts:2:11 tla-ts can't prove a value of type Nest<number>, whose parts nest without an end",
    ],
    [
      "recursion",
      `${STATE}const f = (n: number): number => (n === 0 ? 0 : f(n - 1));\nexport const isSmall = () => f(count) < 10;\n`,
      "spec.ts:2:11 tla-ts can't prove f: it calls itself",
    ],
    [
      "a mutator inside an expression",
      "let items: number[] = [];\nexport const step = () => {\n  items = [items.pop()!];\n};\nexport const isSmall = () => items.length < 10;\n",
      "spec.ts:3:12 tla-ts can't prove items.pop() inside an expression: call it as a statement, or assign its result to a const",
    ],
    [
      "a boolean function that writes state",
      `${STATE}export const step = () => {\n  count += 1;\n  return true;\n};\n`,
      "spec.ts:2:21 tla-ts can't tell whether step is an action or an invariant: it returns a boolean, as an invariant does, and writes the state, as an action does. Return nothing from an action, and write no state in an invariant",
    ],
    [
      "destructuring",
      getStep("  const { a } = { a: 1 };\n  count = a;\n"),
      "spec.ts:3:9 tla-ts can't prove a destructuring declaration: name each value",
    ],
    [
      "an untyped parameter",
      `${STATE}export const step = (n) => {\n  count = n;\n};\n${INVARIANT}`,
      "spec.ts:2:22 tla-ts can't prove step: give its parameter n a type",
    ],
    [
      "a call without effect",
      `${STATE}const pure = () => 1;\nexport const step = () => {\n  pure();\n  count += 1;\n};\n${INVARIANT}`,
      "spec.ts:4:3 tla-ts can't prove a call of pure as a statement: it changes nothing",
    ],
    [
      "filter",
      "let items: number[] = [];\nexport const isSmall = () => items.filter((item) => item > 0).length < 10;\n",
      "spec.ts:2:30 tla-ts can't prove filter, whose test TLAPS can't prime: count or test the elements with every or some",
    ],
    [
      "a path that returns nothing",
      `${STATE}export const isSmall = () => {\n  if (count > 0) return true;\n};\n`,
      "spec.ts:2:24 tla-ts can't prove isSmall: it returns no value on some path",
    ],
    [
      "a truthy condition",
      getStep("  if (count) count = 0;\n"),
      "spec.ts:3:7 tla-ts can't prove count as a condition: it isn't a boolean, so compare it explicitly",
    ],
    [
      "a constant that reads state",
      `${STATE}const start = count + 1;\nexport const isSmall = () => start < 10;\n`,
      "spec.ts:2:15 tla-ts can't prove a constant that reads the state variable count",
    ],
    [
      "a string TLA+ can't hold",
      'let name = "caf\u00e9";\nexport const isSmall = () => name !== "";\n',
      'spec.ts:1:12 tla-ts can\'t prove a string with a character TLA+ strings lack: "caf\u00e9"',
    ],
    [
      "a case that falls through",
      "let s = 0;\nexport const step = () => {\n  switch (s) {\n    case 0:\n      s = 1;\n    case 1:\n      s = 2;\n      break;\n  }\n};\nexport const isSmall = () => s < 10;\n",
      "spec.ts:4:5 tla-ts can't prove a case that falls through: end it with break or return",
    ],
    [
      "a property of a union",
      "let items: number[][] = [];\nlet n = 0;\nexport const step = () => {\n  const last = items.pop();\n  n = last.length;\n};\nexport const isSmall = () => n < 10;\n",
      "spec.ts:5:7 tla-ts can't prove the property length of last, whose type is the union number[] | undefined",
    ],
    [
      "a read of a local after a write to the object it may hold",
      "interface Frame { value: number }\nlet stack: Frame[] = [];\nlet cont = 0;\nexport const step = () => {\n  const top = stack[stack.length - 1];\n  stack[stack.length - 1].value = 5;\n  cont = top.value;\n};\nexport const isSmall = () => cont < 10;\n",
      "spec.ts:7:10 tla-ts can't prove a read of top after a write to stack[].value, which may have changed the object it holds: read the state again",
    ],
    [
      "a mutation through a local",
      "let stack: number[] = [];\nexport const step = () => {\n  const items = stack;\n  items.push(1);\n};\nexport const isSmall = () => stack.length < 10;\n",
      "spec.ts:4:3 tla-ts can't prove items.push(1), which may change an object the state holds: call push on the state variable",
    ],
    [
      "a write through a parameter",
      "interface Frame { value: number }\nlet stack: Frame[] = [];\nexport const step = (frame: Frame) => {\n  frame.value = 1;\n  stack.push(frame);\n};\nexport const isSmall = () => stack.length < 10;\n",
      "spec.ts:4:3 tla-ts can't prove a write into frame, which may hold an object the state holds: write to the state variable",
    ],
    [
      "a state-changing call inside an expression",
      `${STATE}const bump = () => {\n  count += 1;\n};\nexport const isSmall = () => bump() === undefined;\n`,
      "spec.ts:5:24 tla-ts can't prove isSmall: an action that changes the state needs a block body",
    ],
    [
      "a local function that calls itself",
      getStep(
        "  const down = (k: number): number => (k === 0 ? 0 : down(k - 1));\n  count = down(3);\n",
      ),
      "spec.ts:3:54 tla-ts can't prove down: it calls itself",
    ],
    [
      "local functions that call each other",
      getStep(
        "  function isEven(k: number): boolean {\n    return k === 0 ? true : isOdd(k - 1);\n  }\n  function isOdd(k: number): boolean {\n    return k === 0 ? false : isEven(k - 1);\n  }\n  count = isEven(2) ? 1 : 0;\n",
      ),
      "spec.ts:7:30 tla-ts can't prove isEven: it calls itself",
    ],
    [
      "a returned function that reads a let of the function that returns it",
      `${STATE}const make = () => {\n  let c = 0;\n  const get = () => c;\n  c = 5;\n  return get;\n};\nexport const step = () => {\n  const get = make();\n  count = get();\n};\n${INVARIANT}`,
      "spec.ts:4:21 tla-ts can't prove make, which returns a function that reads c after make returns, while c may change: pass c to the function instead",
    ],
    [
      "a function in a let",
      getStep("  let f = (k: number) => k;\n  count = f(1);\n"),
      "spec.ts:3:7 tla-ts can't prove the function in the let f: keep a function in a const",
    ],
    [
      "a var",
      getStep("  var k = 1;\n  count = k;\n"),
      "spec.ts:3:3 tla-ts can't prove a var inside a function: declare it with let or const",
    ],
    [
      "a callback of every that writes",
      `let items: number[] = [];\n${getStep("  const isAll = items.every((item) => {\n    count += 1;\n    return item > 0;\n  });\n  if (isAll) count = 0;\n")}`,
      "spec.ts:5:5 tla-ts can't prove a write to count inside a function that runs in an expression or as a callback of every, some or map: such a function may change only its own locals, so call it as a statement",
    ],
    [
      "a call without a parameter that has no default",
      getStep("  const add = (a: number, b?: number) => a + 1;\n  count = add(1);\n"),
      "spec.ts:4:11 tla-ts can't prove a call of add without its parameter b, which would be undefined",
    ],
    [
      "a loop over a const array that is its own initializer",
      getStep("  for (const item of items) count = item;\n  const items: number[] = items;\n"),
      "spec.ts:3:22 tla-ts can't prove items",
    ],
    [
      "a sum over a collection of unknown size",
      `${STATE}export const step = (xs: number[]) => {\n  for (const x of xs) count += x;\n};\n${INVARIANT}`,
      "spec.ts:3:23 tla-ts can't prove a loop over a collection of unknown size that adds xs[i] to count, which changes from one iteration to the next: TLAPS has no sum over a collection, so write the loop with a literal bound",
    ],
    [
      "a push on only some iterations",
      `let out: number[] = [];\n${STATE}export const step = (xs: number[]) => {\n  for (const x of xs) if (x > 0) out.push(x);\n};\n${INVARIANT}`,
      "spec.ts:4:34 tla-ts can't prove a loop over a collection of unknown size that pushes to out on only some iterations: TLAPS can't filter a sequence, so push on every iteration, or write the loop with a literal bound",
    ],
    [
      "a count on only some iterations",
      `${STATE}export const step = (xs: number[]) => {\n  for (const x of xs) if (x > 0) count += 1;\n};\n${INVARIANT}`,
      "spec.ts:3:34 tla-ts can't prove a loop over a collection of unknown size that counts on only some iterations with count: TLAPS can't prove that the Cardinality of the iterations it counts is an integer, so count on every iteration over an array or a range, or write the loop with a literal bound",
    ],
    [
      "a count over a set",
      `${STATE}export const step = (xs: Set<number>) => {\n  for (const x of xs) count += 1;\n};\n${INVARIANT}`,
      "spec.ts:3:23 tla-ts can't prove a loop over a set or a record that counts with count: TLAPS can't prove that the Cardinality of a set is an integer, so count on every iteration over an array or a range, or write the loop with a literal bound",
    ],
    [
      "a read of what a loop over a collection of unknown size changes",
      `${STATE}export const step = (xs: number[]) => {\n  for (const x of xs) {\n    if (count > 3) break;\n    count += 1;\n  }\n};\n${INVARIANT}`,
      "spec.ts:4:9 tla-ts can't prove a read of count in a loop over a collection of unknown size that changes it: each iteration would read what the one before wrote, so write the loop with a literal bound",
    ],
    [
      "a loop that grows the array it iterates over",
      `let xs: number[] = [];\n${STATE}export const step = () => {\n  for (const x of xs) xs.push(x);\n};\n${INVARIANT}`,
      "spec.ts:4:23 tla-ts can't prove a loop that changes xs, which decides how many times it runs",
    ],
    [
      "a loop that runs past the unrolling limit",
      getStep("  let i = 0;\n  while (i < 100) {\n    count += i;\n    i += 1;\n  }\n"),
      "spec.ts:4:10 tla-ts can't prove a loop that runs more than 64 times unless it counts by one to a bound or iterates over an array or a Set: TLAPS has no closed form of what its iterations do",
    ],
    [
      "a loop that stops with the element it stops at",
      `${STATE}export const step = (xs: number[]) => {\n  for (const x of xs) {\n    if (x > 0) {\n      count = x;\n      break;\n    }\n  }\n};\n${INVARIANT}`,
      "spec.ts:3:3 tla-ts can't prove a loop over a collection of unknown size that stops with what depends on the element it stops at: TLAPS can't find the first such element, so test the elements with every or some, or write the loop with a literal bound",
    ],
    [
      "a push in a loop over a set",
      `let out: number[] = [];\n${STATE}export const step = (xs: Set<number>) => {\n  for (const x of xs) out.push(x);\n};\n${INVARIANT}`,
      "spec.ts:4:23 tla-ts can't prove a loop over a set or a record that pushes to out: the order of the pushes depends on an order TLA+ leaves out",
    ],
    [
      "a read through a local, after a write, of an object that a LET binding named",
      "interface Frame { value: number }\nlet stack: Frame[] = [{ value: 0 }];\nlet cont = 0;\nexport const step = () => {\n  const top = stack[0];\n  const before = top.value;\n  stack[0].value = 5;\n  cont = top.value + before;\n};\nexport const isSmall = () => cont < 10;\n",
      "spec.ts:8:10 tla-ts can't prove a read of top after a write to stack[].value, which may have changed the object it holds: read the state again",
    ],
    [
      "a read through a new array of a state object written since",
      "interface Frame { value: number }\nlet current: Frame = { value: 0 };\nlet cont = 0;\nexport const step = () => {\n  const held = [current];\n  current.value = 5;\n  cont = held[0].value;\n};\nexport const isSmall = () => cont < 10;\n",
      "spec.ts:7:10 tla-ts can't prove a read of held after a write to current.value, which may have changed the object it holds: read the state again",
    ],
    [
      "a read through a local after a loop writes the object it holds",
      "interface Frame { value: number }\nlet stack: Frame[] = [{ value: 0 }];\nlet cont = 0;\nexport const step = () => {\n  const top = stack[0];\n  for (let i = 0; i < 2; i++) stack[0].value += 1;\n  cont = top.value;\n};\nexport const isSmall = () => cont < 10;\n",
      "spec.ts:7:10 tla-ts can't prove a read of top after a write to stack[].value, which may have changed the object it holds: read the state again",
    ],
    [
      "a function returned from inside a loop over a collection of unknown size",
      `${STATE}const pick = (xs: number[]) => {\n  for (const x of xs) {\n    if (x > 0) return () => x;\n  }\n  return () => 0;\n};\nexport const step = (xs: number[]) => {\n  const f = pick(xs);\n  count = f();\n};\n${INVARIANT}`,
      "spec.ts:4:23 tla-ts can't prove a function returned from inside a loop over a collection of unknown size: return it after the loop",
    ],
    [
      "an exported function that takes a function",
      `${STATE}export const step = (f: (k: number) => number) => {\n  count = f(count);\n};\n${INVARIANT}`,
      "spec.ts:2:25 tla-ts can't prove a value of type a function",
    ],
    [
      "a read after a write of the state object that a helper returned",
      "interface Frame { value: number }\nlet stack: Frame[] = [{ value: 0 }];\nlet cont = 0;\nconst top = () => stack[0];\nexport const step = () => {\n  const frame = top();\n  stack[0].value = 5;\n  cont = frame.value;\n};\nexport const isSmall = () => cont < 10;\n",
      "spec.ts:8:10 tla-ts can't prove a read of frame after a write to stack[].value, which may have changed the object it holds: read the state again",
    ],
    [
      "a Set of objects",
      "interface P { x: number }\nlet points: Set<P> = new Set();\nexport const isSmall = () => points.size >= 0;\n",
      "spec.ts:2:13 tla-ts can't prove a Set of objects, which JavaScript compares by identity: keep numbers, strings or booleans in it",
    ],
    [
      "a change to a new array after the state holds it",
      "let out: number[] = [];\nexport const step = (n: number) => {\n  const local: number[] = [];\n  out = local;\n  local.push(n);\n};\nexport const isSmall = () => out.length < 10;\n",
      "spec.ts:5:3 tla-ts can't prove local.push(n), which may change an object the state holds: call push on the state variable",
    ],
  ])("rejects %s", (_name, source, message) => {
    expect(() => compileSource(source)).toThrow(TlaTypeScriptError);
    expect(() => compileSource(source)).toThrow(message);
  });
});

describe("reads a type that a file declares under the name of a built-in one", () => {
  const callInNode = (source: string, call: string) =>
    spawnSync(
      process.execPath,
      ["--input-type=module-typescript", "-e", `${source}${call};\nconsole.log(isZero());\n`],
      { encoding: "utf8" },
    ).stdout;
  const getSource = (declared: string, used: string, condition: string) =>
    `interface ${declared}\nlet count = 0;\nexport const take = (box: ${used}) => {\n  if (${condition}) count = 1;\n};\nexport const isZero = () => count === 0;\n`;

  it.each(["Set", "ReadonlySet", "Map", "ReadonlyMap"])(
    "gives a parameter of an interface %s its own fields",
    (name) => {
      const source = getSource(`${name}<Item> { size: Item }`, `${name}<number>`, "box.size < 0");
      expect(callInNode(source, "take({ size: -1 })")).toBe("false\n");
      const spec = compileSource(source).source;
      expect(spec).toContain("[size: Int]");
      expect(spec).not.toContain("SUBSET");
      expect(spec).not.toContain("Cardinality");
    },
  );

  it("doesn't read a method of an interface Set as a Set's", () => {
    const source = getSource("Set<Item> { has(item: Item): boolean }", "Set<1>", "box.has(2 as 1)");
    expect(callInNode(source, "take({ has: () => true })")).toBe("false\n");
    expect(() => compileSource(source)).toThrow("tla-ts can't prove a value of type a function");
  });

  it("still reads JavaScript's Set as a set", () => {
    const source = getSource("Box { size: number }", "Set<1>", "box.size < 0");
    expect(callInNode(source, "take(new Set([1]))")).toBe("true\n");
    expect(compileSource(source).source).toContain("SUBSET {1}");
  });
});

describe("the proof compiler treats a read outside an array as undefined, so arithmetic on it is NaN", () => {
  const getHolds = (claim: string) => {
    const spec = compileSource(`let items: number[] = [];
let count = 0;
export const add = (item: number) => {
  items = [...items, item];
  count += item;
};
export const holds = () => ${claim};
`);
    return getSection(spec.source, "holds ==").replace(/\s+/g, " ");
  };

  it.each([
    ["items[0] + 1 === items[0] + 1", "items[1] + 1 = items[1] + 1 /\\ items[1] + 1 \\in Int"],
    ["items[0] + 1 !== items[0] + 1", "~(items[1] + 1 = items[1] + 1 /\\ items[1] + 1 \\in Int)"],
    ["items[0] + 0 === items[0]", "items[1] + 0 = items[1]"],
    ["+items[0] === -items[0]", "items[1] + 0 = -items[1] /\\ items[1] + 0 \\in Int"],
    ["Math.max(items[0], 1) >= 1", "MaxNumber(items[1], 1) >= 1"],
    ["Math.min(items[0], count) <= count", "MinNumber(items[1], count) <= count"],
    [
      "count % 0 === count % 0",
      "Remainder(count, 0) = Remainder(count, 0) /\\ Remainder(count, 0) \\in Int",
    ],
  ])("claims that %s only where its numbers are integers", (claim, formula) => {
    expect(getHolds(claim)).toBe(`holds == ${formula}`);
  });

  it.each([
    ["items[0] === items[1]", "items[1] = items[2]"],
    ["count + 1 === count + 1", "count + 1 = count + 1"],
    ["count + 0 === count", "count = count"],
    ["count % 2 === items.length", "Remainder(count, 2) = Len(items)"],
    ["Math.max(count, 1) >= 1", "Max(count, 1) >= 1"],
    [
      "items.every((item) => item * 2 === item + item)",
      "\\A i \\in DOMAIN items : items[i] * 2 = items[i] + items[i]",
    ],
  ])("claims %s of numbers that exist without a condition", (claim, formula) => {
    expect(getHolds(claim)).toBe(`holds == ${formula}`);
  });

  it("claims that the parameters of a helper are integers, since a call may pass NaN", () => {
    const spec = compileSource(`let items: number[] = [];
const isSame = (value: number) => value === value;
export const add = (item: number) => {
  items = [...items, item];
};
export const holds = () => isSame(items[0] + 1);
`);
    expect(getSection(spec.source, "isSame(value) ==")).toBe(
      "isSame(value) == value = value /\\ value \\in Int",
    );
  });
});

describe("the proof compiler treats a missing boolean as undefined, which && and || can return", () => {
  const compileClaim = (claim: string) =>
    compileSource(`let flags: boolean[] = [];
let count = 0;
let isOn = false;
const isBoth = (left: boolean, right: boolean) => left && right;
const isSmall = (value: number) => value > 0 && value < 5;
export const add = (flag: boolean) => {
  flags = [...flags, flag];
  count += 1;
  isOn = flag;
};
export const holds = () => ${claim};
`).source;

  it.each([
    ["(flags[0] && isOn) === true", "(IF flags[1] THEN isOn ELSE flags[1]) = TRUE"],
    ["(isOn && flags[0]) === true", "(IF isOn THEN flags[1] ELSE FALSE) = TRUE"],
    ["(isOn || flags[0]) === true", "(IF isOn THEN TRUE ELSE flags[1]) = TRUE"],
    ["!!flags[0] === flags[0]", "(~(~flags[1])) = flags[1]"],
  ])("keeps the value that %s compares", (claim, formula) => {
    expect(getSection(compileClaim(claim), "holds ==").replace(/\s+/g, " ")).toBe(
      `holds == ${formula}`,
    );
  });

  it.each([
    ["(flags[0] || isOn) === true", "(flags[1] \\/ isOn) = TRUE"],
    ["(isOn && count > 0) === true", "(isOn /\\ count > 0) = TRUE"],
    ["(!flags[0] && isOn) === true", "(~flags[1] /\\ isOn) = TRUE"],
    ["(isSmall(count) && isOn) === true", "(isSmall(count) /\\ isOn) = TRUE"],
    ["!!isOn === isOn", "isOn = isOn"],
    ["!(flags[0] && isOn)", "~(flags[1] /\\ isOn)"],
    ["(flags[0] && isOn ? 1 : 2) === 2", "(IF flags[1] /\\ isOn THEN 1 ELSE 2) = 2"],
  ])("writes %s as a formula, since it is a boolean or a condition", (claim, formula) => {
    expect(getSection(compileClaim(claim), "holds ==").replace(/\s+/g, " ")).toBe(
      `holds == ${formula}`,
    );
  });

  it("returns the left parameter of a helper, since a call may pass undefined", () => {
    expect(getSection(compileClaim("isBoth(isOn, isOn)"), "isBoth(left, right) ==")).toBe(
      "isBoth(left, right) == IF left THEN right ELSE left",
    );
  });
});
