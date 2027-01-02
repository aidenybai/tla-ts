import { describe, expect, it } from "vite-plus/test";
import { holdsInNode, isProved } from "./contract-harness";

const PLAIN = "class Box { a = 1; get(): number { return this.a; } }";
const ACCESSOR = "class Box { a = 1; get b(): number { return 1; } }";
const PRIVATE = "class Box { a = 1; #pin = 1; pin(): number { return this.#pin; } }";

const create = (setup: string, right: string, body: string, claim: string) =>
  `${setup}
export const run = (left: Box, right: ${right}): any => { ${body} };
TLA.contract(run, ({ exit }) => !exit.ok || ${claim});`;

const SAME =
  "(() => { const both = Object.assign(new Box(), { extra: 1 }); return [both, both]; })()";

const BREAKING = [
  ["a comparison", "return (left as any) === right;", "exit.value === false"],
  ["a write", "(right as any).a = 2; left.a = 1; return (right as any).a;", "exit.value === 2"],
  [
    "a defined key",
    'left.a = 1; Object.defineProperty(right, "a", { value: 7 }); return left.a;',
    "exit.value === 1",
  ],
  [
    "Object.assign",
    "left.a = 1; Object.assign(right, { a: 7 }); return left.a;",
    "exit.value === 1",
  ],
  [
    "a freeze",
    "Object.freeze(right); try { left.a = 5; } catch { return 1; } return 2;",
    "exit.value === 2",
  ],
  [
    "a test for a freeze",
    "Object.freeze(right); return Object.isFrozen(left);",
    "exit.value === false",
  ],
  ["a delete", 'delete (right as any).a; return "a" in left;', "exit.value === true"],
  [
    "a prototype",
    "Object.setPrototypeOf(right, null); return Object.getPrototypeOf(left) === null;",
    "exit.value === false",
  ],
  ["a set", "return new Set<any>([left, right]).size;", "exit.value === 2"],
  ["a list", "return ([left] as any[]).includes(right);", "exit.value === false"],
];

const MATCHING = ["{ extra: number }", "{ a: number; extra: number }"];

describe("contracts on a class instance and an object that may be the same", () => {
  for (const setup of [PLAIN, ACCESSOR, `export ${PRIVATE}`]) {
    for (const right of MATCHING) {
      it.each(BREAKING)(
        `doesn't prove a claim that %s breaks for ${setup} and ${right}`,
        (_title, body, claim) => {
          const program = create(setup, right, body, claim);
          expect(holdsInNode(program, SAME)).toBe(false);
          expect(isProved(program)).toBe(false);
        },
      );
    }
  }

  it.each(BREAKING.filter((row) => !/isFrozen|getPrototypeOf/.test(row[1])))(
    "keeps an instance that no caller can hold apart under %s",
    (_title, body, claim) => {
      expect(isProved(create(PRIVATE, "{ a: number; extra: number }", body, claim))).toBe(true);
    },
  );

  it.each([
    [
      "a write of another key",
      "const old = left.a; right.extra = 7; return left.a === old;",
      "exit.value === true",
    ],
    [
      "a delete of another key",
      "const old = left.a; delete (right as any).extra; return left.a === old;",
      "exit.value === true",
    ],
    [
      "a checked difference",
      "if ((left as any) === right) return 2; (right as any).a = 2; left.a = 1; return (right as any).a;",
      "exit.value === 2",
    ],
  ])("proves what %s keeps", (_title, body, claim) => {
    expect(isProved(create(PLAIN, "{ a: number; extra: number }", body, claim))).toBe(true);
  });
});
