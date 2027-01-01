import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const isProved = (body: string) => {
  try {
    const spec = compileSymbolicProofSpec({
      source: desugar(`import { TLA } from "tla";\n${body}`, "spec.ts", "prove"),
      fileName: "/spec.ts",
    });
    const definitions = [
      ...spec.source.matchAll(/\n(?:\w+Contract|isSame)[^\n]* ==\n([\s\S]*?)\n\n/g),
    ].map((found) => found[1]);
    return definitions.length > 0 && definitions.every((text) => text.trim() === "TRUE");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

const MATH = "return Math.max(0, 0);";
const TOOL = "return Tool.count();";
const STATE = "return state.count;";

const createPrograms = (use: string, object: string) => [
  `const show = async () => { const Object: any = ${object}; ${use} };`,
  `const give = (Object: any) => { ${use} }; const show = async () => { give(${object}); };`,
  `const give = (Object: any) => { ${use} }; export const run = async () => { give(${object}); }; const show = () => {};`,
];

describe("the proof next to code with its own Object", () => {
  it.each(
    [
      ["Object.assign({}).max = () => 5;", "{ assign: () => Math }", MATH],
      ["Object.freeze({}).max = () => 5;", "{ freeze: () => Math }", MATH],
      ["const held = Object.assign({}); held.max = () => 5;", "{ assign: () => Math }", MATH],
      ["const held = Object.create(null); held.max = () => 5;", "{ create: () => Math }", MATH],
      [
        'Object.defineProperty({}, "other", { value: 1 });',
        "{ defineProperty: () => { Math.max = () => 5; } }",
        MATH,
      ],
      [
        'Object.defineProperty(Math, "min", { value: 1 });',
        "{ defineProperty: (given: any) => { given.max = () => 5; } }",
        MATH,
      ],
      [
        "const held: any = Object.freeze({ max: 1 }); held.max = () => 5;",
        "{ freeze: () => Math }",
        MATH,
      ],
      ["const held = Object.assign({}, {}); held.count = 5;", "{ assign: () => state }", STATE],
      ["Object.assign({}).count = () => 5;", "{ assign: () => Tool }", TOOL],
      ["Object.freeze(Tool);", "{ freeze: (given: any) => { given.count = () => 5; } }", TOOL],
    ].flatMap(([use, object, read]) =>
      createPrograms(use, object).map((program) => [program, read]),
    ),
  )("doesn't take it for the built-in one: %s %s", (program, read) => {
    const body = `
const state: any = { count: 0 };
class Tool { static count(): number { return 0; } }
${program}
export const put = (_step: number): any => { void show(); ${read} };
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 0);
`;
    expect(isProved(body)).toBe(false);
  });

  it("doesn't take it for the built-in one that the program replaces", () => {
    const body = `
class Tool { static count(): number { return 0; } }
export const show = async () => { Object = { assign: () => Tool } as any; (Object.assign({}) as any).count = () => 5; };
export const put = (_step: number): any => Tool.count();
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 0);
`;
    expect(isProved(body)).toBe(false);
  });

  it.each([
    ["Object.assign({}, { max: 5 });", MATH],
    ["const held: any = Object.create(null); held.max = 5;", MATH],
    ["Object.freeze({ count: 5 });", TOOL],
  ])("still proves with the built-in one: %s %s", (use, read) => {
    const body = `
const state: any = { count: 0 };
class Tool { static count(): number { return 0; } }
const show = async () => { ${use} };
export const put = (_step: number): any => { void show(); ${read} };
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 0);
`;
    expect(isProved(body)).toBe(true);
  });
});
