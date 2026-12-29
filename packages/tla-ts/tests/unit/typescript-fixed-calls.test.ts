import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { frameModel } from "../../src/typescript/spec/frame";
import { copyFixtures, runCli } from "./typescript-cli-harness";

interface ChangedProgram {
  name: string;
  declarations?: string;
  change: string;
  check: string;
  argument?: string;
}

const NO_ITERATOR = "(Array.prototype as any)[Symbol.iterator] = undefined;";
const NO_TEXT = "(Array.prototype as any).join = () => ({});";
const PAIR = { change: NO_ITERATOR, argument: "[1, 2]" };
const HELD = "const held: { step: number } = { step: 1 };\nconst list = [held];\n";
const STEP_CHANGE = "(list[0] as any).step = 1n;";
const BOX = `${HELD}interface Sized {
  readonly size: number;
}
const box: Sized = new (class {
  get size() {
    return held.step + 1;
  }
})();
`;

const MADE_TYPE = "interface Box {\n  readonly value: number;\n  bump(): void;\n}\n";
const MADE_GETTER = `${HELD}${MADE_TYPE}export const createBox = (): Box => ({\n  get value() {\n    return held.step;\n  },\n  bump() {},\n});\n`;

const CHANGED_PROGRAMS: ChangedProgram[] = [
  {
    ...PAIR,
    name: "for...of",
    check: "(pair: readonly [1, 2]) => {\n  for (const item of pair) return item;\n  return 0;\n}",
  },
  {
    ...PAIR,
    name: "a spread argument",
    declarations: "const add = (left: number, right: number) => left + right;\n",
    check: "(pair: readonly [1, 2]) => add(...pair)",
  },
  {
    ...PAIR,
    name: "an array pattern",
    check: "(pair: readonly [1, 2]) => {\n  const [first] = pair;\n  return first;\n}",
  },
  {
    name: "an object pattern",
    change: "(Array.prototype as any).mark = 1n;",
    check:
      "(pair: readonly [1, 2]) => {\n  const { mark = 1 } = pair as any;\n  return mark + 1;\n}",
    argument: "[1, 2]",
  },
  {
    ...PAIR,
    name: "a template with an object",
    change: NO_TEXT,
    check: "(pair: readonly [1, 2]) => `${pair}`",
  },
  {
    ...PAIR,
    name: "+ with an object",
    change: NO_TEXT,
    check: "(pair: readonly [1, 2]) => (pair as any) + 1",
  },
  {
    ...PAIR,
    name: "== with an object",
    change: NO_TEXT,
    check: "(pair: readonly [1, 2]) => ((pair as any) == 1 ? 1 : 0)",
  },
  {
    name: "instanceof",
    declarations: "class Box {}\n",
    change: "Object.defineProperty(Box, Symbol.hasInstance, { value: 1 });",
    check: "(item: { readonly size: 1 }) => (item instanceof Box ? 1 : 0)",
    argument: "{ size: 1 }",
  },
  {
    ...PAIR,
    name: "in",
    change: "(Array.prototype as any).mark = 1;",
    check: '(pair: readonly [1, 2]) => (("mark" in pair ? 1n : 1) as number) + 1',
  },
  {
    name: "a getter",
    declarations: BOX,
    change: STEP_CHANGE,
    check: "() => box.size",
  },
  {
    name: "a getter in another function",
    declarations: `${BOX}const read = (item: Sized) => item.size;\n`,
    change: STEP_CHANGE,
    check: "() => read(box)",
  },
  {
    name: "a getter that TypeScript declares as a property",
    change: 'Object.defineProperty(Set.prototype, "size", { value: 1n });',
    check: "(items: ReadonlySet<1>) => items.size + 1",
    argument: "new Set([1])",
  },
  {
    name: "an async function",
    declarations: "const count = async () => 1;\n",
    change: "(Promise.prototype as any).toString = () => ({});",
    check: "() => `${count()}`",
  },
  {
    name: "a generator",
    declarations: "const count = function* () {\n  return 1;\n};\n",
    change: "Object.getPrototypeOf(count).prototype.toString = () => ({});",
    check: "() => `${count()}`",
  },
  {
    name: "new",
    declarations:
      "const held = { run: () => 1 };\nclass Box {\n  constructor() {\n    held.run();\n  }\n}\n",
    change: "(held as any).run = undefined;",
    check: "() => typeof new Box()",
  },
  {
    name: "a tagged template",
    change: "(String as any).raw = undefined;",
    check: "() => String.raw`a`",
  },
  {
    name: "a regular expression",
    change: "(RegExp.prototype as any).exec = () => 1;",
    check: '(text: "a" | "b") => (/a/.test(text) ? 1 : 0)',
    argument: '"a"',
  },
  {
    name: "a method of a string",
    change: "(String.prototype as any).at = undefined;",
    check: '(text: "a" | "b") => text.at(0)',
    argument: '"a"',
  },
  {
    name: "a property of a string",
    change: "(String.prototype as any).mark = 1n;",
    check: '(text: "a" | "b") => ((text as any).mark ?? 1) + 1',
    argument: '"a"',
  },
  {
    name: "a global function",
    change: "(globalThis as any).isNaN = undefined;",
    check: "(size: 1 | 2) => (isNaN(size) ? 1 : 0)",
    argument: "1",
  },
  {
    name: "a constant whose type is cast",
    declarations: "const LIMIT = [1] as unknown as number;\n",
    change: NO_TEXT,
    check: "() => LIMIT + 1",
  },
  {
    name: "an object outside the function",
    declarations: HELD,
    change: STEP_CHANGE,
    check: "() => held.step + 1",
  },
  {
    name: "this",
    declarations:
      "const held: { step: number; run?: () => number } = { step: 1 };\nheld.run = function (this: { step: number }) {\n  return this.step + 1;\n};\nconst list = [held];\n",
    change: STEP_CHANGE,
    check: "() => held.run!()",
  },
  {
    name: "a getter of an argument that the program makes",
    declarations: MADE_GETTER,
    change: STEP_CHANGE,
    check: "(box: Box) => box.value + 1",
    argument: "model.createBox()",
  },
  {
    name: "a record that holds an object that the program makes",
    declarations: MADE_GETTER,
    change: STEP_CHANGE,
    check: "(item: { readonly box: Box }) => item.box.value + 1",
    argument: "{ box: model.createBox() }",
  },
  {
    name: "an argument that the program shares",
    declarations: `${MADE_TYPE}const only: Box = { value: 1, bump() {} };\nconst boxes = [only];\nexport const getBox = (): Box => only;\n`,
    change: "(boxes[0] as any).value = 1n;",
    check: "(box: Box) => box.value + 1",
    argument: "model.getBox()",
  },
  {
    name: "an argument that a call in the file passes",
    declarations:
      "export const use = () => {\n  try {\n    check(1, [1] as any);\n  } catch {}\n};\n",
    change: NO_TEXT,
    check: "(_unread: any, size: number) => size + 1",
    argument: "1, [1]",
  },
];

const IDLE =
  "let isChanged = false;\nexport const change = () => {\n  if (isChanged) return;\n  isChanged = true;\n};\n";

describe("repeats a check only where a state can change what it does", () => {
  it.each(CHANGED_PROGRAMS)("reports a later throw in a check with $name", (program) => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      `${IDLE.replace("isChanged = true;", `isChanged = true;\n  ${program.change}`)}${program.declarations ?? ""}export const check = ${program.check};\n`,
    );
    const node = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const model = await import("./model.ts"); const values = [${program.argument ?? ""}]; await model.check.apply(undefined, values); model.change(); try { await model.check.apply(undefined, values); } catch (error) { process.stdout.write(error.name); }`,
      ],
      { cwd: directory, encoding: "utf8" },
    );
    expect(node.stdout).toBe("TypeError");
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toMatch(/"TypeError[:,] /);
    expect(result.stdout).toContain("State 2:");
    expect(result.status).toBe(14);
  });

  it.each([
    ["its arguments", "", "(left: 1 | 2, right: 1 | 2) => (left < right ? left : -right) * 2"],
    [
      "a field that another function reads",
      "const show = (item: { readonly name: string; readonly id: number }) => `${item.name}:${item.id}`;\n",
      '(item: { readonly name: "a" | "b"; readonly id: 1 | 2 }) => show(item)',
    ],
    [
      "local variables and an imported constant",
      'import { LIMIT } from "./limit.ts";\n',
      "(size: 1 | 2) => {\n  let total = size as number;\n  if (total < LIMIT) total += LIMIT;\n  return typeof total;\n}",
    ],
  ])("calls a check that reads only %s in the start state alone", (_name, declarations, check) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "limit.ts"), "export const LIMIT = 2;\n");
    writeFileSync(
      join(directory, "model.ts"),
      `${declarations}${IDLE}export const check = ${check};\n`,
    );
    const result = runCli(directory, ["-coverage", "1", "model.ts"]);
    expect(result.stdout).toContain("<change ");
    expect(result.stdout).not.toContain("<check ");
    expect(result.stdout).toContain("2 distinct states found");
    expect(result.status).toBe(0);
  });

  it("reports a throw in the start state of a check that it doesn't repeat", () => {
    const directory = copyFixtures("passing");
    writeFileSync(
      join(directory, "model.ts"),
      `${IDLE}export const check = (size: 1 | 2) => ((size === 2 ? 1n : 1) as number) + 1;\n`,
    );
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain("check throws: TypeError: Cannot mix BigInt and other types");
    expect(result.status).toBe(10);
  });
});

const GROW = `let count = 0;
export const grow = () => {
  if (count < 2) count += 1;
};
`;
const FAULT = "(undefined as unknown as { size: number }).size";
const LISTED = `const memo = { size: 0 };
const list = [memo];
`;
const LISTED_CHECK = `export const check = (size: 0 | 1) => ([...list][0].size === 2 ? ${FAULT} : size);
`;

const GROW_FIELD = `const state = { count: 0 };
export const grow = () => {
  if (state.count < 2) state.count += 1;
};
`;

const GROW_ELEMENT = `const slots = [0, 1];
export const grow = () => {
  if (slots[0] < 2) slots[0] += 1;
};
`;

const REACHED_PROGRAMS = [
  [
    "an array that holds the array",
    `${GROW_ELEMENT}const held = [slots];
export const check = (size: 0 | 1) => (held[0][0] === 2 ? ${FAULT} : size);
`,
  ],
  [
    "a setter for an element past the end of the array",
    `const slots = [0];
const held = [{ count: 0 }];
Object.defineProperty(Array.prototype, "1", {
  set(count: number) {
    held[0].count = count;
  },
});
export const grow = () => {
  if (slots[0] === 2) return;
  slots[0] += 1;
  slots[1] = slots[0];
};
export const check = (size: 0 | 1) => (held[0].count === 2 ? ${FAULT} : size);
`,
  ],
  [
    "an array that holds the object",
    `${GROW_FIELD}const held = [state];
export const check = (size: 0 | 1) => (held[0].count === 2 ? ${FAULT} : size);
`,
  ],
  [
    "a copy of the object",
    `${GROW_FIELD}const held = [() => ({ ...state })];
export const check = (size: 0 | 1) => (held[0]().count === 2 ? ${FAULT} : size);
`,
  ],
  [
    "a setter of the object",
    `${LISTED}const state = {
  get count() { return 0; },
  set count(_count: number) { for (const item of list) item.size = 2; },
};
export const grow = () => {
  state.count = 1;
};
${LISTED_CHECK}`,
  ],
  [
    "a getter",
    `${GROW}const box = { get now() { return count; } };
export const check = (size: 0 | 1) => (box.now === 2 ? ${FAULT} : size);
`,
  ],
  [
    "a function in an array",
    `${GROW}const held = [() => count];
export const check = (size: 0 | 1) => (held[0]() === 2 ? ${FAULT} : size);
`,
  ],
  [
    "an exported function in an array",
    `${GROW}export const read = (size: 0 | 1) => count * size;
const held = [read];
export const check = (size: 0 | 1) => (held[0](1) === 2 ? ${FAULT} : size);
`,
  ],
  [
    "eval",
    `${GROW}export const check = (size: 0 | 1) => (eval("cou" + "nt") === 2 ? ${FAULT} : size);
`,
  ],
  [
    "a step that also writes elsewhere",
    `${LISTED}let count = 0;
export const grow = () => {
  if (count < 2) count += 1;
  for (const item of list) item.size = count;
};
${LISTED_CHECK}`,
  ],
  [
    "another check that writes in a later state",
    `${GROW}${LISTED}export const touch = (size: 0 | 1) => {
  if (count === 2) for (const item of list) item.size = 2;
  return size;
};
${LISTED_CHECK}`,
  ],
  [
    "an async function that writes in a later state",
    `${GROW}${LISTED}export const touch = async () => {
  if (count === 2) for (const item of list) item.size = 2;
};
${LISTED_CHECK}`,
  ],
  [
    "a check that writes and then throws in the start state",
    `${GROW}${LISTED}/** @throws {RangeError} */
export const touch = (size: 0 | 1) => {
  for (const item of list) if (item.size < 2) item.size += 1;
  throw new RangeError("full");
};
${LISTED_CHECK}`,
  ],
  [
    "a method that writes",
    `${GROW}${LISTED}export class Box {
  mark() {
    for (const item of list) item.size = 2;
  }
}
${LISTED_CHECK}`,
  ],
  [
    "an object in the variable",
    `${LISTED}const odd = { valueOf: () => { for (const item of list) item.size = 2; return 1; } };
let count = 0;
export const grow = () => {
  if (count === 0) count = odd as unknown as number;
};
export const sum = (size: 0 | 1) => count + size;
${LISTED_CHECK}`,
  ],
];

const getUnreached = (program: string) => {
  const framed = frameModel(program, "/model.ts");
  return framed.kind === "framed" ? [...framed.unreached] : [];
};

describe("calls a check in the start state alone where no step can reach what it reads", () => {
  it.each([
    ["one variable", GROW, ["check"]],
    ["a function declaration", GROW.replace("const grow = () =>", "function grow()"), ["check"]],
    ["the field of an object", GROW_FIELD, ["check"]],
    ["a cast field", GROW_FIELD.replace("state.count +=", "(state as any).count +="), ["check"]],
    ["a field that the object doesn't start with", GROW_FIELD.replace("count: 0", "size: 0"), []],
    ["an object with a prototype", GROW_FIELD.replace("{ count", "{ __proto__: null, count"), []],
    ["an element of an array", GROW_ELEMENT, ["check"]],
    ["a cast array", GROW_ELEMENT.replaceAll("slots[0]", "(slots as any)[0]"), ["check"]],
    ["an element past the end of an array", GROW_ELEMENT.replaceAll("slots[0]", "slots[2]"), []],
    [
      "an element that a variable picks",
      GROW_ELEMENT.replaceAll("slots[0]", "slots[+slots[1]]"),
      [],
    ],
    ["an array with a hole", GROW_ELEMENT.replace("[0, 1]", "[, 1]"), []],
    ["an array with a spread", GROW_ELEMENT.replace("[0, 1]", "[0, ...[1]]"), []],
    ["an array with an object", GROW_ELEMENT.replace("[0, 1]", "[0, {}]"), []],
    ["the length of an array", GROW_ELEMENT.replace("slots[0] += 1", "slots.length = 0"), []],
    ["a deleted element", GROW_ELEMENT.replace("slots[0] += 1", "delete slots[0]"), []],
    [
      "a pattern that writes an element",
      GROW_ELEMENT.replace("slots[0] += 1", "[slots[0]] = [2]"),
      [],
    ],
    ["a method of an array", GROW_ELEMENT.replace("slots[0] += 1", "slots.push(1)"), []],
    ["an optional element", GROW_ELEMENT.replace("slots[0] <", "slots?.[0] <"), []],
    ["an exported array", GROW_ELEMENT.replace("const slots", "export const slots"), []],
    ["an exported object", GROW_FIELD.replace("const state", "export const state"), []],
    ["an optional field", GROW_FIELD.replace("(state.count", "(state?.count"), []],
    ["a type of the object", `${GROW_FIELD}type State = typeof state;\n`, []],
    ["a variable in an invariant", `${GROW}export const isSmall = () => count < 3;\n`, ["check"]],
    ["an exported variable", GROW.replace("let", "export let"), []],
    ["a variable in another function", `${GROW}const read = () => count;\n`, []],
    ["a step that another function names", `${GROW}const steps = [grow];\n`, []],
    [
      "a step that calls a method",
      `${GROW}export const log = () => {\n  count = [1].length;\n};\n`,
      [],
    ],
    ["this", `${GROW}export const top = function (this: unknown) {\n  return this;\n};\n`, []],
    ["globalThis", `${GROW}void globalThis;\n`, []],
    ["an import of another file", `import "./other.ts";\n${GROW}`, []],
  ])("finds what no step can reach beside %s", (_name, steps, unreached) => {
    const check = "export const check = (size: 0 | 1) => [size, 1].join();\n";
    expect(getUnreached(`${steps}${check}`)).toEqual(unreached);
  });

  it.each([
    [
      "imports the model again",
      `import * as model from "./model.ts";
export const list = [{ get size() { return model.read(1); } }];
`,
      `${GROW}export const read = (size: 0 | 1) => count * size;
`,
    ],
    [
      "imports the model through a third file",
      `import * as model from "./third.ts";
export const list = [{ get size() { return model.read(1); } }];
`,
      `${GROW}export const read = (size: 0 | 1) => count * size;
`,
    ],
    [
      "holds an object that the step writes",
      "export const list = [{ size: 0 }];\n",
      `let count = 0;
export const grow = () => {
  if (count < 2) count += 1;
  for (const item of list) item.size = count;
};
`,
    ],
    [
      "starts a timer",
      "export const list = [{ size: 0 }];\nsetTimeout(() => {\n  for (const item of list) item.size = 2;\n}, 1000);\n",
      GROW,
    ],
  ])("reports a later throw where another file %s", (_name, other, steps) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "package.json"), '{ "type": "module" }');
    writeFileSync(join(directory, "third.ts"), 'export * from "./model.ts";\n');
    writeFileSync(join(directory, "other.ts"), other);
    writeFileSync(
      join(directory, "model.ts"),
      `import { list } from "./other.ts";\n${steps}${LISTED_CHECK}`,
    );
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
    expect(result.status).toBe(14);
  });

  it.each(REACHED_PROGRAMS)("reports a later throw that comes through %s", (_name, program) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "model.ts"), program);
    const result = runCli(directory, ["model.ts"]);
    expect(result.stdout).toContain("TypeError: Cannot read properties of undefined");
    expect(result.status).toBe(14);
  });

  it.each([
    ["exported constants", GROW],
    [
      "function declarations",
      "let count = 0;\nexport function grow() {\n  if (count < 2) count += 1;\n}\n",
    ],
    ["the field of an object", GROW_FIELD],
    ["an element of an array", GROW_ELEMENT],
    ["a file that imports a constant", `import { LIMIT } from "./limit.ts";\nvoid LIMIT;\n${GROW}`],
  ])("doesn't repeat a check beside steps in %s", (_name, steps) => {
    const directory = copyFixtures("passing");
    writeFileSync(join(directory, "limit.ts"), "export const LIMIT = 2;\n");
    writeFileSync(
      join(directory, "model.ts"),
      `${steps}export const check = (first: 0 | 1, second: 0 | 1) => [first, second].toSorted().join();\n`,
    );
    const result = runCli(directory, ["-coverage", "1", "model.ts"]);
    expect(result.stdout).toContain("<grow ");
    const calls = /^<check [^\n]*\n(?: [^\n]*\n)*? {2}\|line [^:\n]*: (\d+)\n/m.exec(result.stdout);
    expect(calls?.[1] ?? "0").toBe("0");
    expect(result.stdout).toContain("3 distinct states found");
    expect(result.status).toBe(0);
  });
});
