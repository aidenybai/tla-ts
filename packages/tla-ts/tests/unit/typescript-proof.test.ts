import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { TlaTypeScriptError } from "../../src/errors";
import { compileProofSpec } from "../../src/typescript/proof";
import { FIXTURES } from "./check-harness";

const PROOFS = join(FIXTURES, "typescript/proof");

const readProof = (name: string) => readFileSync(join(PROOFS, name), "utf8");

const compileSource = (source: string) => compileProofSpec({ source, fileName: "spec.ts" });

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
      jobs_2 == <<job>> \\o SubSeq(jobs_1, 2, 2) \\o jobs_1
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

describe("the proof compiler tells what lies outside the provable subset", () => {
  const STATE = "let count = 0;\n";
  const INVARIANT = "export const isSmall = () => count < 10;\n";
  const getStep = (body: string) => `${STATE}export const step = () => {\n${body}};\n${INVARIANT}`;

  it.each([
    [
      "a loop",
      getStep("  while (count < 3) count += 1;\n"),
      "spec.ts:3:3 tla-ts can't prove a loop: write the iteration with every, some or map",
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
      "an import",
      `import { x } from "./x";\n${STATE}${INVARIANT}`,
      "spec.ts:1:1 tla-ts proves one file: move what it imports into the file",
    ],
    [
      "a module without state",
      "export const isSmall = () => 1 < 10;\n",
      "spec.ts:1:1 tla-ts finds no state to prove: declare the state with a top-level let",
    ],
    [
      "a top-level statement",
      `${STATE}console.log(count);\n${INVARIANT}`,
      "spec.ts:2:1 tla-ts can't prove the top-level statement console.log(count);: it proves let, const, function, interface and type declarations",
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
  ])("rejects %s", (_name, source, message) => {
    expect(() => compileSource(source)).toThrow(TlaTypeScriptError);
    expect(() => compileSource(source)).toThrow(message);
  });
});
