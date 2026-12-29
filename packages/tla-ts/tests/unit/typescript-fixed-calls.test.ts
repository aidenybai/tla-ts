import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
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
    declarations: "export const use = () => check(1, [1] as any);\n",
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
