import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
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

const GENERATORS = [
  ["plain yields", "{ log += 'a'; yield 1; log += 'b'; yield 2; log += 'c'; }"],
  ["a finally", "{ try { yield 1; log += 'b'; yield 2; } finally { log += 'f'; } log += 'z'; }"],
  ["a catch", "{ try { yield 1; yield 2; } catch { log += 'k'; } log += 'z'; yield 3; }"],
  [
    "a catch in a finally",
    "{ try { try { yield 1; yield 2; } catch { log += 'k'; } finally { log += 'g'; } } finally { log += 'f'; } yield 4; }",
  ],
  ["a finally that returns", "{ try { yield 1; yield 2; } finally { log += 'f'; return 9; } }"],
  [
    "a finally that throws",
    "{ try { yield 1; yield 2; } finally { log += 'f'; throw 'closing'; } }",
  ],
  [
    "a loop over a generator that returns as it closes",
    "{ for (const one of ending()) { yield one; log += 'n'; } log += 'q'; }",
  ],
  ["a loop", "{ for (let index = 0; index < 4; index += 1) { log += index; yield index; } }"],
  ["a throw", "{ yield 1; log += 't'; throw 'own'; }"],
  ["the value of a yield", "{ const got = yield 1; log += String(got); yield 2; }"],
  [
    "a generator in a loop",
    "{ try { for (const one of part()) { log += '<'; yield one * 10; log += '>'; } } finally { log += 'f'; } }",
  ],
  [
    "a generator that it hands on",
    "{ try { const got = yield* part(); log += got; yield 3; } finally { log += 'f'; } }",
  ],
  ["a list that it hands on", "{ const got = yield* [1, 2]; log += String(got); yield 3; }"],
  [
    "an iterator in a loop",
    "{ const source: any = { [Symbol.iterator]() { let at = 0; return { next: () => ({ done: at === 3, value: at++ }), return: () => { log += 'r'; return {}; } }; } }; for (const one of source) yield one; }",
  ],
];

const TAKERS = [
  ["a loop", "for (const one of list()) log += '[' + one + ']';"],
  ["a break", "for (const one of list()) { log += '!' + one; break; }"],
  ["a continue", "for (const one of list()) { if (one === 1) continue; log += '!' + one; }"],
  ["a throw", "for (const one of list()) { log += '!'; if (one === 1) throw 'body'; }"],
  [
    "a return",
    "const inner = () => { for (const one of list()) if (one !== 1) return 'R' + one; return 'N'; }; log += inner();",
  ],
  [
    "a labeled loop",
    "way: for (const two of [1, 2]) { for (const one of list()) { log += one; if (two === 1) continue way; break way; } }",
  ],
  ["a spread", "log += [0, ...list()].join();"],
  ["an argument", "log += Math.max(...list());"],
];

const PART =
  "function* part(): any { try { yield 1; yield 2; yield 3; } finally { log += 'p'; } return 5; } function* ending(): any { try { yield 1; yield 2; } finally { log += 'p'; return 3; } }";

const createLog = (generator: string, taker: string) =>
  `let log = ''; ${PART} function* list(): any ${generator} try { ${taker} } catch (error) { log += '{' + String(error) + '}'; } return log;`;

const createClaim = (body: string, operator: string, expected: string) => `
export const put = (given: number): any => { ${body} };
TLA.contract(put, ({ exit }) => exit.ok && exit.value ${operator} ${JSON.stringify(expected)});
`;

describe("the proof of code that takes the values of a generator", () => {
  it.each(GENERATORS.flatMap((generator) => TAKERS.map((taker) => [...generator, ...taker])))(
    "runs a generator with %s: %s in %s",
    (_generator, body, _taker, taker) => {
      const log = createLog(body, taker);
      const expected = String(new Function(log.replaceAll(": any", ""))());
      expect(isProved(createClaim(log, "===", expected))).toBe(true);
      expect(isProved(createClaim(log, "!==", expected))).toBe(false);
    },
  );

  it.each([
    [
      "a private method",
      "export class Item { #at = 2; *#list(): Generator<number> { yield this.#at; yield 3; } run(): number { let sum = 0; for (const one of this.#list()) sum += one; return sum; } }",
      "held.run()",
      "exit.value === 5",
      "exit.value === 6",
    ],
    [
      "a public method",
      "export class Item { *list(): Generator<number> { yield 2; yield 3; } }",
      "[...new Item().list()].length",
      "exit.value === 2",
      "exit.value === 3",
    ],
  ])("runs %s", (_title, source, call, right, wrong) => {
    const claim = (text: string) => `${source}
export const put = (held: Item): any => ${call};
TLA.contract(put, ({ exit }) => !exit.ok || ${text});
`;
    expect(isProved(claim(right))).toBe(true);
    expect(isProved(claim(wrong))).toBe(false);
  });

  it.each([
    [
      "another next",
      "Object.getPrototypeOf(function* () {}).prototype.next = () => ({ done: true });",
      "list()",
    ],
    ["its own next", "(list as any).prototype.next = () => ({ done: true });", "list()"],
    [
      "another iterator method",
      "(list as any).prototype[Symbol.iterator] = () => [7][Symbol.iterator]();",
      "list()",
    ],
    [
      "another prototype",
      "(list as any).prototype = { [Symbol.iterator]: () => [7].values() };",
      "list()",
    ],
    [
      "a yield in a finally that runs after a break",
      "function* late(): any { try { yield 1; } finally { yield 2; count = 5; } }",
      "late()",
    ],
    [
      "an iterator that doesn't say that it is done",
      "const open: any = { [Symbol.iterator]() { return { next: () => ({ done: false, value: 1 }), return: () => ({}) }; } }; function* late(): any { try { yield* open; } finally { count = 5; } }",
      "late()",
    ],
  ])("doesn't take a generator with %s as an ordinary one", (_title, change, call) => {
    const body = `
let count = 0;
function* list(): any { yield 1; count = 5; }
const take = (): any => { count = 0; ${change} for (const one of ${call}) { count += one; break; } return count; };
`;
    const claim = (text: string) => `${body}
export const put = (given: number): any => take();
TLA.contract(put, ({ exit }) => !exit.ok || ${text});
`;
    const given: unknown = runInNewContext(`${stripTypeScriptTypes(body)} take();`);
    for (const value of [0, 1, 2, 3, 5, 6, 7]) {
      if (value !== given) expect(isProved(claim(`exit.value === ${value}`))).toBe(false);
    }
  });

  it("stops at a generator that it can't run", () => {
    const claim = `
let held: any;
function* list(): any { yield 1; count = 5; }
let count = 0;
export const put = (given: number): any => { count = 0; held = list(); held.next(); held.next(); return count; };
TLA.contract(put, ({ exit }) => !exit.ok || exit.value === 0);
`;
    expect(isProved(claim)).toBe(false);
  });
});
