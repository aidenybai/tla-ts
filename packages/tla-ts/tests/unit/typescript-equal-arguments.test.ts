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

const SAME = "value === (item as any)";

const createClaim = (type: string, given: string, body: string, claim: string) => `
export const put = (value: ${type}, item: { n: number }${given}): any => { ${body} };
TLA.contract(put, ({ args, exit, pre }) => !exit.ok || ${claim});
`;

describe.each(["object", "{}", "unknown"])("the proof of a value of type %s", (type) => {
  it.each([
    ["", `item.n = 1; return ${SAME} ? (value as any).n : 1;`, "exit.value === 1"],
    ["", `if (${SAME}) { (value as any).n = 2; return item.n; } return 2;`, "exit.value === 2"],
    ["", `const held: any = value; item.n = 1; return ${SAME} ? held.n : 1;`, "exit.value === 1"],
    ["", `item.n = 1; if (!(${SAME})) return 1; return (value as any).n;`, "exit.value === 1"],
    ["", "item.n = 1; return (item as any) === value ? (value as any).n : 1;", "exit.value === 1"],
    ["", "item.n = 1; return Object.is(value, item) ? (value as any).n : 1;", "exit.value === 1"],
    [
      "",
      `if (${SAME}) { (value as any).n = 2; return 1; } return 0;`,
      "(exit.value === 0 || args[1].n === 2)",
    ],
    [
      "",
      `return ${SAME} ? typeof value : "object";`,
      'exit.value === "object" || exit.value === "function"',
    ],
    ["", `return ${SAME} ? value == (item as any) : true;`, "exit.value === true"],
    [
      "",
      `item.n = 0; for (let index = 0; index < 3; index += 1) { if (${SAME}) (value as any).n += 1; else item.n += 1; } return item.n;`,
      "exit.value === 3",
    ],
  ])("takes it for the argument that it equals: %s%s, %s", (given, body, claim) => {
    expect(isProved(createClaim(type, given, body, claim))).toBe(true);
  });

  it.each([
    ["", `return ${SAME};`, "exit.value === false"],
    ["", `return ${SAME};`, "exit.value === true"],
    ["", `return ${SAME} ? typeof value : "object";`, 'exit.value === "object"'],
    ["", "return value == (item as any);", "exit.value === false"],
    ["", `item.n = 1; if (${SAME}) (value as any).n = 2; return item.n;`, "exit.value === 1"],
    ["", `if (${SAME}) (value as any).n = 2; return 0;`, "args[1].n === pre(args[1].n)"],
    ["", `if (${SAME}) return 1; item.n = 1; return (value as any).n;`, "exit.value === 1"],
    [
      ", third: { n: number }",
      `item.n = 1; third.n = 2; return ${SAME} ? (value as any).n : 1;`,
      "exit.value === 1",
    ],
    [
      ", third: { n: number }",
      `if (${SAME} && value === (third as any)) { item.n = 5; third.n = 6; return item.n; } return 5;`,
      "exit.value === 5",
    ],
    [
      ", call: () => void",
      `item.n = 1; if (!(${SAME})) return 1; call(); return (value as any).n;`,
      "exit.value === 1",
    ],
    [
      "",
      `if (!(${SAME})) return "undefined"; return typeof (value as any).other;`,
      'exit.value === "undefined"',
    ],
  ])("doesn't take it for more than that: %s, %s, %s", (given, body, claim) => {
    expect(isProved(createClaim(type, given, body, claim))).toBe(false);
  });
});

it.each([
  ["object", true],
  ["{}", false],
  ["unknown", false],
])("knows two objects that are loosely equal for a value of type %s", (type, isKnown) => {
  const body = "item.n = 1; return value == (item as any) ? (value as any).n : 1;";
  expect(isProved(createClaim(type, "", body, "exit.value === 1"))).toBe(isKnown);
});
