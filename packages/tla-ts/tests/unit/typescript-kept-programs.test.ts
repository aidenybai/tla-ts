import { stripTypeScriptTypes } from "node:module";
import { describe, expect, it } from "vite-plus/test";
import { desugar } from "../../src/contracts/desugar";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

interface Program {
  parameter: string;
  samples: readonly unknown[];
  body: string;
}

const CLASSES = `
class Point {
  #y = 2;
  read() { return this.#y; }
}
class Loose {
  x = 1;
}
`;

const isProved = (program: Program, claim: string) => {
  const source = compileSymbolicProofSpec({
    source: desugar(
      `import { TLA } from "tla";
let count = 0;
export const step = () => {
  count = 1 - count;
};
export ${CLASSES.trim().replace("\nclass", "\nexport class")}
export const put = (${program.parameter}) => {
  ${program.body}
};
TLA.contract(put, ({ args, exit }) => ${claim});
`,
      "spec.ts",
      "prove",
    ),
    fileName: "spec.ts",
  }).source;
  return /\nputContract ==\s+TRUE\n/.test(source);
};

const holdsInNode = (program: Program, claim: string) => {
  const put = Function(
    `${stripTypeScriptTypes(`${CLASSES} function put(${program.parameter}) { ${program.body} }`)}; return put;`,
  )();
  const isTrue = Function("args", "exit", `return ${claim};`);
  return program.samples.every((sample) => {
    let exit: unknown;
    try {
      exit = { ok: true, value: put(sample) };
    } catch (error) {
      exit = { ok: false, error };
    }
    return isTrue([sample], exit);
  });
};

const createStartProgram = (body: string): Program => ({
  parameter: "start: number",
  samples: [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5],
  body,
});

const createChoiceProgram = (body: string): Program => ({
  parameter: "isOwn: boolean",
  samples: [true, false],
  body: `const pattern: any = /a/g; ${body}`,
});

const createPlainProgram = (body: string): Program => ({
  parameter: "_size: number",
  samples: [0, 1],
  body,
});

const createNoteProgram = (body: string): Program => ({
  parameter: "note: unknown",
  samples: [undefined, null, 0, 5, NaN, "", "a", true, Symbol("a"), Symbol.for("a"), 1n, {}, []],
  body,
});

const SPLIT = '"bab".split(pattern).length';
const MATCH = '[..."aa".matchAll(pattern)].length';

const listClaims = (): [string, Program, string, string][] => [
  ...[
    [
      "return [1, 2, 3].includes(1, start) ? 1 : 2;",
      "exit.value === 1 || exit.value === 2",
      "exit.value === 1",
    ],
    ["return [1, 2, 3].includes(4, start);", "exit.value === false", "exit.value === true"],
    [
      "return start >= -3 && start <= 0 ? [7, 8, 9].includes(7, start) : true;",
      "(args[0] !== -3 && args[0] !== 0) || exit.value === true",
      "exit.value === true",
    ],
    [
      "return start === -1 || start === 2 ? [1, 2, 1].indexOf(1, start) : 2;",
      "exit.value === 2",
      "exit.value === 0",
    ],
    [
      "return start > 2 ? [1, 2, 1].indexOf(1, start) : -1;",
      "exit.value === -1",
      "exit.value === 2",
    ],
    [
      "return start === -4 ? [1, 2, 1].indexOf(1, start) : 0;",
      "exit.value === 0",
      "exit.value === -1",
    ],
    [
      "return start === -3 ? [1, 2, 1].indexOf(1, start / 2) : 2;",
      "exit.value === 2",
      "exit.value === 0",
    ],
    [
      "return new Uint8Array([1, 2]).includes(1, start) ? 1 : 2;",
      "exit.value > 0",
      "exit.value === 1",
    ],
  ].map(([body, right, wrong]): [string, Program, string, string] => [
    body,
    createStartProgram(body),
    right,
    wrong,
  ]),
  ...[SPLIT, MATCH].flatMap((use) =>
    [
      [
        `if (isOwn) pattern.constructor = 5; return ${use};`,
        "args[0] ? !exit.ok : exit.value === 2",
        "exit.ok",
      ],
      [
        `pattern.constructor = isOwn ? RegExp : Map; return ${use};`,
        "!args[0] || exit.value === 2",
        "exit.ok",
      ],
      [
        `pattern.constructor = isOwn ? RegExp : undefined; return ${use};`,
        "exit.ok && exit.value === 2",
        "!exit.ok",
      ],
      [
        `pattern.constructor = isOwn ? { [Symbol.species]: RegExp } : RegExp; return ${use};`,
        "exit.ok && exit.value === 2",
        "exit.value === 1",
      ],
      [
        `pattern.constructor = isOwn ? { [Symbol.species]: null } : {}; return ${use};`,
        "exit.ok && exit.value === 2",
        "!exit.ok",
      ],
      [
        `Object.defineProperty(pattern, "constructor", { get: () => (isOwn ? RegExp : 5) }); return ${use};`,
        "args[0] ? exit.value === 2 : !exit.ok",
        "exit.ok",
      ],
      [
        `if (isOwn) Object.defineProperty(pattern, "flags", { value: "gi" }); return ${use.replace("bab", "bAb").replace('"aa"', '"aA"')};`,
        "exit.value === (args[0] ? 2 : 1)",
        "exit.value === 1",
      ],
      [
        `pattern.lastIndex = isOwn ? 1 : 0; return ${use};`,
        use === SPLIT ? "exit.value === 2" : "exit.value === (args[0] ? 1 : 2)",
        use === SPLIT ? "exit.value === 1" : "exit.value === 2",
      ],
    ].map(([body, right, wrong]): [string, Program, string, string] => [
      body,
      createChoiceProgram(body),
      right,
      wrong,
    ]),
  ),
  ...[
    [
      "[1, 2].concat({ [Symbol.isConcatSpreadable]: true, length: 2 ** 53, 0: 5 } as never); return 1;",
      "!exit.ok && exit.error instanceof TypeError",
      "exit.ok",
    ],
    ["return [1, 2].values().toArray().length;", "exit.value === 2", "exit.value !== 2"],
    [
      "return new Map([[1, 2]]).keys().toArray()[0];",
      "exit.value === 1",
      "exit.value === undefined",
    ],
    ["return RegExp[Symbol.species] === RegExp;", "exit.value", "!exit.value"],
  ].map(([body, right, wrong]): [string, Program, string, string] => [
    body,
    createPlainProgram(body),
    right,
    wrong,
  ]),
  ...[
    [
      'if (typeof note === "string") new WeakSet().add(note as never); return 1;',
      "args[0] !== undefined || exit.ok",
      "exit.ok",
    ],
    [
      "if (note === null) new WeakSet().add(note as never); return 1;",
      'typeof args[0] !== "string" || exit.ok',
      "exit.ok",
    ],
    [
      'if (typeof note === "number") [1, 2].includes(1, note); return 1;',
      'typeof args[0] === "number" || exit.value === 1',
      'typeof args[0] !== "number" && exit.value === 1',
    ],
  ].map(([body, right, wrong]): [string, Program, string, string] => [
    body,
    createNoteProgram(body),
    right,
    wrong,
  ]),
];

describe("contracts whose code uses a built-in in an unusual way", () => {
  it.each(listClaims())(
    "proves what holds and not what doesn't: %s",
    (_body, program, right, wrong) => {
      expect(holdsInNode(program, right)).toBe(true);
      expect(isProved(program, right)).toBe(true);
      expect(holdsInNode(program, wrong)).toBe(false);
      expect(isProved(program, wrong)).toBe(false);
    },
  );
});
