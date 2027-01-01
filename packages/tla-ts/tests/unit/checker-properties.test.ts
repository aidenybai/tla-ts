import { assume, gen, property } from "@anomaly/tear/pbt";
import { describe, expect } from "vite-plus/test";
import { check, parseConfig, parseModule } from "../../src";
import { TlaError } from "../../src/errors";
import { readJson } from "../../src/json-reader";
import { prettyPrint } from "../../src/pretty-print";
import { testProperty } from "./property-seeds";

interface Arithmetic {
  text: string;
  value: number;
}

const getGreatestCommonDivisor = (left: number, right: number): number => {
  let currentLeft = left;
  let currentRight = right;
  for (;;) {
    if (currentRight === 0) return currentLeft;
    const nextLeft = currentRight;
    currentRight = currentLeft % currentRight;
    currentLeft = nextLeft;
  }
};

const arithmetic = gen.recursive<Arithmetic | undefined>(
  gen
    .int({ min: -9, max: 9 })
    .map((value) => ({ text: value < 0 ? `(${value})` : String(value), value })),
  (self) =>
    gen
      .tuple(self, self, gen.constantFrom("+", "-", "*", "\\div", "%"))
      .map((drawn): Arithmetic | undefined => {
        const left = drawn[0];
        const right = drawn[1];
        if (!left || !right) return undefined;
        const text = `(${left.text} ${drawn[2]} ${right.text})`;
        if (drawn[2] === "+") return { text, value: left.value + right.value };
        if (drawn[2] === "-") return { text, value: left.value - right.value };
        if (drawn[2] === "*") return { text, value: left.value * right.value };
        if (drawn[2] === "\\div") {
          return right.value === 0
            ? undefined
            : { text, value: Math.floor(left.value / right.value) };
        }
        return right.value <= 0
          ? undefined
          : { text, value: ((left.value % right.value) + right.value) % right.value };
      }),
  { maxDepth: 3 },
);

const soup = (words: string[]) =>
  gen.array(gen.constantFrom(...words), { maxLength: 14 }).map((drawn) => drawn.join(" "));

const expectNamedError = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(TlaError);
  }
};

describe("property: checker", () => {
  testProperty(
    "finds the orbit of a counter that steps around a modulus",
    { maxRuns: 40 },
    property(
      gen.int({ min: 1, max: 12 }),
      gen.int({ min: 0, max: 12 }),
      gen.int({ min: 0, max: 11 }),
      async (modulus, step, start) => {
        assume(start < modulus);
        const result = await check({
          source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = ${start}\nNext == x' = (x + ${step}) % ${modulus}\n====`,
          config: "INIT Init\nNEXT Next",
        });
        expect(result.status).toBe("success");
        expect(result.distinctStates).toBe(modulus / getGreatestCommonDivisor(modulus, step));
      },
    ),
  );

  testProperty(
    "reports the shortest way to break an invariant",
    { maxRuns: 40 },
    property(gen.int({ min: 0, max: 9 }), gen.int({ min: 1, max: 4 }), async (bound, stride) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1 \\/ x' = x + ${stride}\nSmall == x < ${bound}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Small",
      });
      expect(result.violation?.trace).toHaveLength(Math.ceil(bound / stride) + 1);
    }),
  );

  testProperty(
    "evaluates integer arithmetic as floored division and a positive modulus",
    { maxRuns: 60 },
    property(arithmetic, async (drawn) => {
      assume(drawn !== undefined);
      if (!drawn) return;
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = ${drawn.text}\nNext == x' = x\nSame == x = ${drawn.value < 0 ? `(${drawn.value})` : drawn.value}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Same",
      });
      expect([result.status, result.failure?.message]).toEqual(["success", undefined]);
    }),
  );
});

describe("property: parsers fail with a named error", () => {
  const moduleWords = [
    "x",
    "y",
    "==",
    "=",
    "'",
    "/\\",
    "\\/",
    "(",
    ")",
    "[",
    "]",
    "{",
    "}",
    "<<",
    ">>",
    ",",
    ":",
    "\\in",
    "\\A",
    "\\E",
    "LET",
    "IN",
    "IF",
    "THEN",
    "ELSE",
    "CASE",
    "->",
    "|->",
    "EXCEPT",
    "!",
    "@",
    "1",
    '"s"',
    "VARIABLE",
    "CONSTANT",
    "EXTENDS",
    "Integers",
    "INSTANCE",
    "WITH",
    "CHOOSE",
    "DOMAIN",
    "SUBSET",
    "UNION",
    "ENABLED",
    "UNCHANGED",
    "[]",
    "<>",
    "~",
    "=>",
    "\n",
    "(*",
    "*)",
    "\\*",
    "LAMBDA",
    "RECURSIVE",
    "THEOREM",
    "PROOF",
    "OBVIOUS",
    "<1>",
    "QED",
    "BY",
    "DEF",
    "----",
    "====",
    "MODULE",
    "LOCAL",
    "ASSUME",
    "..",
    "+",
    "-",
    "*",
    "\\X",
    "_",
    ".",
  ];

  testProperty(
    "parses a module or throws a TlaError",
    property(soup(moduleWords), gen.bool(), (body, isWrapped) => {
      expectNamedError(() => parseModule(isWrapped ? `---- MODULE M ----\n${body}\n====` : body));
    }),
  );

  testProperty(
    "parses a config or throws a TlaError",
    property(
      soup([
        "INIT",
        "NEXT",
        "SPECIFICATION",
        "INVARIANT",
        "INVARIANTS",
        "PROPERTY",
        "CONSTANT",
        "CONSTANTS",
        "SYMMETRY",
        "VIEW",
        "ALIAS",
        "CONSTRAINT",
        "ACTION_CONSTRAINT",
        "CHECK_DEADLOCK",
        "TRUE",
        "FALSE",
        "POSTCONDITION",
        "=",
        "<-",
        "{",
        "}",
        ",",
        "a",
        "B",
        "1",
        '"s"',
        "\n",
        "\\*",
        "(*",
        "*)",
        "[",
        "]",
        "!",
        "<<",
        ">>",
        "-",
        ".",
      ]),
      (source) => {
        expectNamedError(() => parseConfig(source));
      },
    ),
  );

  testProperty(
    "reads JSON or throws a TlaError",
    property(
      soup([
        "{",
        "}",
        "[",
        "]",
        ",",
        ":",
        '"a"',
        "'b'",
        "1",
        "-",
        "1e9",
        ".5",
        "true",
        "null",
        "NaN",
        "\\",
        '"',
        "//",
        "/*",
        "*/",
        "#",
        ";",
        "=",
        "=>",
        "\n",
        "0x1",
        "Infinity",
      ]),
      (source) => {
        expectNamedError(() => readJson(source));
      },
    ),
  );
});

describe("property: pretty printer", () => {
  const printed = gen.recursive<string>(
    gen.oneOf(
      gen.int({ min: -99, max: 99999 }).map(String),
      gen.constantFrom("TRUE", "FALSE", '"some text"', "a"),
    ),
    (self) =>
      gen.oneOf(
        gen.array(self, { maxLength: 6 }).map((items) => `{${items.join(", ")}}`),
        gen.array(self, { maxLength: 6 }).map((items) => `<<${items.join(", ")}>>`),
        gen
          .array(self, { minLength: 1, maxLength: 5 })
          .map(
            (items) => `[${items.map((item, index) => `field${index} |-> ${item}`).join(", ")}]`,
          ),
      ),
    { maxDepth: 4 },
  );

  testProperty(
    "changes only the white space of a value",
    property(printed, (value) => {
      expect(prettyPrint(value).replaceAll(/\s/g, "")).toBe(value.replaceAll(/\s/g, ""));
    }),
  );

  testProperty(
    "keeps a value that already fits on one line",
    property(printed, (value) => {
      assume(value.length <= 40);
      expect(prettyPrint(value)).toBe(value);
    }),
  );
});
