import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const getClaim = (parameters: string, body: string, claim: string) => {
  const source = desugar(
    `import { TLA } from "tla";
class Box { n = 0; }
export const run = (${parameters}): any => { ${body} };
TLA.contract(run, ({ args, exit }) => !exit.ok || (${claim}));
`,
    "/spec.ts",
    "prove",
  );
  const spec = compileSymbolicProofSpec({ source, fileName: "/spec.ts", files: new Map() });
  return /\nrunContract\w*(?:\([^)]*\))? ==\n([\s\S]*?)\n\n/.exec(spec.source)?.[1].trim();
};

const LABELED = "Made: { new (): object; label: number }";
const TAKING = "Made: new (given: any) => object";

describe("a contract on a function that runs a caller's constructor", () => {
  it.each([
    [LABELED, "Made.label = 2; new Made(); return Made.label;"],
    [LABELED, "Made.label = 2; Reflect.construct(Made, []); return Made.label;"],
    [LABELED, "Made.label = 2; new (Made.bind(null))(); return Made.label;"],
    [LABELED, "Made.label = 2; try { new Made(); } catch {} return Made.label;"],
    ["Made: new () => object, row: { n: number }", "row.n = 2; new Made(); return row.n;"],
    ["Made: new () => object, box: Box", "box.n = 2; new Made(); return box.n;"],
    [
      "held: { Made: new () => object; label: number }",
      "held.label = 2; new held.Made(); return held.label;",
    ],
    [
      "Made: new () => { n: number }",
      "const made = new Made(); made.n = 2; new Made(); return made.n;",
    ],
  ])("with %s asks whether the field is still 2 after %s", (parameters, body) => {
    expect(getClaim(parameters, body, "exit.value === 2")).toContain("= 2");
  });

  it.each([
    [LABELED, "new Made(); Made.label = 2; return Made.label;", "exit.value === 2"],
    [LABELED, "new Made(); return Made.label;", "exit.value === args[0].label"],
    [
      "Made: new () => object",
      "const own = { n: 2 }; new Made(); return own.n;",
      "exit.value === 2",
    ],
    [
      "Made: new () => object",
      "const own = { n: 2 }; new Made(); [1].map((one) => one); return own.n;",
      "exit.value === 2",
    ],
    [
      "Made: new () => object",
      "const own = { n: 2 }; const all: object[] = []; all.push(new Made()); return own.n;",
      "exit.value === 2",
    ],
    [
      TAKING,
      "const own = { n: 2 }; new Made(() => 1); new Made(1); return own.n;",
      "exit.value === 2",
    ],
    [
      TAKING,
      "const own = { n: 2 }; const list: any[] = []; new Made(list.values()); new Made(1); return own.n;",
      "exit.value === 2",
    ],
    ...["new Made(); new Made(); new Made();", "const all = [new Made(), new Made()];"].map(
      (made): [string, string, string] => [
        "Made: new () => object",
        `let count = 1; ${made} while (Math.max(1, 0) > 5 && count < 2) count++; return count;`,
        "exit.value === 1 || exit.value === 2",
      ],
    ),
    [
      "Made: new () => object",
      "let count = 1; new Made(); if (Math.max(1, 0) > 5) count++; if (Math.min(1, 0) > 5) count = 2; return count;",
      "exit.value === 1 || exit.value === 2",
    ],
  ])("proves with %s that %s gives what it has to", (parameters, body, claim) => {
    expect(getClaim(parameters, body, claim)).toBe("TRUE");
  });

  it.each([
    ["const list: any[] = [];", "list", "list.push(own);"],
    ["const list: any[] = [];", "list.values()", "list.push(own);"],
    ["const list: any[] = [0];", "list.values()", "list[0] = own;"],
    ["const list: any[] = [0];", "[list.entries()]", "list[0] = own;"],
    ["const map = new Map<number, any>();", "map.values()", "map.set(1, own);"],
    ["let held: any = 0;", "() => held", "held = own;"],
  ])("refuses after %s where the constructor takes %s before %s", (create, given, fill) => {
    const body = `const own = { n: 2 }; ${create} new Made(${given}); ${fill} new Made(1); return own.n;`;
    expect(() => getClaim(TAKING, body, "exit.value === 2")).toThrow("tla-ts can't prove");
  });

  it.each(["return Math.max(1, 2);", "return [1, 1].map((one) => one).length;"])(
    "proves no claim about a built-in that the constructor may replace in %s",
    (body) => {
      const given = "Made: new () => object";
      expect(getClaim(given, `new Made(); ${body}`, "exit.value === 2")).not.toBe("TRUE");
    },
  );

  it("refuses a claim about a push that the constructor may replace", () => {
    const body = "const list = [1]; new Made(); list.push(2); return list.length;";
    expect(() => getClaim("Made: new () => object", body, "exit.value === 2")).toThrow(
      "tla-ts can't prove",
    );
  });
});

describe("a contract on the name and the length of a caller's class", () => {
  it.each(["new () => object", "{ new (): object }", "abstract new () => object", "typeof Box"])(
    "of type %s knows neither",
    (type) => {
      for (const read of ["held.name", '(held as any)["name"]', "(({ name }) => name)(held)"]) {
        expect(getClaim(`held: ${type}`, `return ${read};`, 'exit.value === "held"')).not.toBe(
          "TRUE",
        );
      }
      expect(getClaim(`held: ${type}`, "return held.length;", "exit.value === 0")).not.toBe("TRUE");
      expect(getClaim(`held: ${type}`, "return held.name;", 'exit.value !== "zz"')).not.toBe(
        "TRUE",
      );
    },
  );

  it.each(["new () => object", "{ new (): object }", "typeof Box"])(
    "of type %s knows that it's a function",
    (type) => {
      expect(getClaim(`held: ${type}`, "return typeof held;", 'exit.value === "function"')).toBe(
        "TRUE",
      );
      expect(
        getClaim(`held: ${type}`, 'return Object.hasOwn(held, "name");', "exit.value === true"),
      ).toBe("TRUE");
    },
  );

  it.each([
    [
      "held: new () => object",
      "return Function.prototype.bind.call(held, null).name;",
      'exit.value === "bound held"',
    ],
    [
      "held: new () => object",
      "return Function.prototype.bind.call(held, null).length;",
      "exit.value === 0",
    ],
    [
      "held: () => void",
      "return Function.prototype.bind.call(held, null).name;",
      'exit.value === "bound "',
    ],
    [
      "held: new () => object",
      "return Function.prototype.bind.call(held, null).name;",
      'exit.value === "bound "',
    ],
  ])("with %s doesn't prove what %s gives", (parameters, body, claim) => {
    expect(getClaim(parameters, body, claim)).not.toBe("TRUE");
  });

  it("names a bound function after a function whose name isn't a text", () => {
    const body =
      'const own = (_left: number, _right: number) => 1; Object.defineProperty(own, "name", { value: 5 }); return own.bind(null, 1);';
    expect(getClaim("", body, 'exit.value.name === "bound "')).toBe("TRUE");
    expect(getClaim("", body, "exit.value.length === 1")).toBe("TRUE");
    expect(getClaim("", body, 'exit.value.name === "bound 5"')).not.toBe("TRUE");
  });
});
