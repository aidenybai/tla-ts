import { describe, expect, it } from "vite-plus/test";
import { createRuleRunner } from "../../src/rule-engine";
import { ItemKind, OP_STRIDE, Operation } from "../../src/rule-operations";
import { testLoopsLast } from "../../src/rule-searches";
import type { Plain } from "../../src/typed-tier-runtime";

const WORDS = {
  index: 0,
  length: 1,
  step: 2,
  zero: 3,
  tag: 4,
  place: 5,
  wanted: 6,
  sum: 7,
  boxed: 8,
};
const ITEMS = { list: 0, item: 1, first: 2, firstWanted: 3, second: 4, secondWanted: 5, box: 6 };
const WORD_COUNT = 9;
const ITEM_COUNT = 9;
const TABLES = [Int32Array.of(3, 1, 2, 3), Int32Array.of(1, 2, 3, 3), Int32Array.of(2, 3, 2, -1)];
const LISTS: Plain[][] = [
  [],
  [[0, 5, 6, 7]],
  [
    [3, 7, 7, 7],
    [1, 5, 6, 5],
  ],
  [
    [0, 6, 6, 5],
    [1, 5, 6, 7],
    [2, 6, 5, 6],
    [0, 5, 7, 5],
  ],
  [
    [1, 5, 5, 5],
    [0, 7, 6, 5],
    [2, 7, 5, 6],
  ],
  [
    [0, 1, 6, 5],
    [1, 6, 7, 5],
    [2, 5, 7, 6],
    [0, 6, 5, 7],
  ],
  [
    [3, 6, 5, 5],
    [1, 5, 2, 6],
  ],
];

enum Exit {
  Step = -1,
  End = -2,
  Failed = -3,
}

const createLoop = (tests: number[][], isTestedLast: boolean) => {
  const operations = [
    [Operation.Move, WORDS.index, WORDS.zero, 0, 0, 0],
    [Operation.Length, WORDS.length, ITEMS.list, 0, 0, 0],
    [Operation.JumpAtLeast, WORDS.index, WORDS.length, 0, 0, Exit.End],
    ...tests,
    [Operation.BitXor, WORDS.sum, WORDS.sum, WORDS.index, 0, 0],
    [Operation.BitXor, WORDS.sum, WORDS.sum, WORDS.boxed, 0, 0],
    [Operation.Add, WORDS.index, WORDS.index, WORDS.step, 0, 0],
    isTestedLast
      ? [Operation.JumpLess, WORDS.index, WORDS.length, 0, 0, 3 * OP_STRIDE]
      : [Operation.Jump, 0, 0, 0, 0, OP_STRIDE],
    [Operation.Return, WORDS.step, 0, 0, 0, 0],
    [Operation.Return, WORDS.zero, 0, 0, 0, 0],
  ];
  const last = (operations.length - 1) * OP_STRIDE;
  const targets = new Map<number, number>([
    [Exit.Step, last - 3 * OP_STRIDE],
    [Exit.End, last - OP_STRIDE],
    [Exit.Failed, last],
  ]);
  return operations.flatMap((operation) => [
    ...operation.slice(0, 5),
    targets.get(operation[5]) ?? operation[5],
  ]);
};

const LOAD = [Operation.LoadArray, ITEMS.item, ITEMS.list, WORDS.index, 0, 0];

const RECORD_TESTS = [
  LOAD,
  [Operation.JumpItemNotEqual, ITEMS.item, WORDS.tag, 0, WORDS.wanted, Exit.Step],
];

const PAIR_TESTS = [
  LOAD,
  [Operation.LoadTagged, ITEMS.first, ITEMS.item, WORDS.tag, 0, 0],
  [Operation.JumpDifferentArray, ITEMS.first, ITEMS.firstWanted, 0, 0, Exit.Step],
  [Operation.LoadTableItem, WORDS.place, ITEMS.item, WORDS.tag, 1, 0],
  [Operation.JumpLess, WORDS.place, WORDS.zero, 0, 0, Exit.Failed],
  [Operation.LoadTagged, ITEMS.second, ITEMS.item, WORDS.tag, 1, 0],
  [Operation.JumpDifferentArray, ITEMS.second, ITEMS.secondWanted, 0, 0, Exit.Step],
];

const FIELD_COUNTS = new Map<number, number>([
  [Operation.LoadArray, 3],
  [Operation.LoadTagged, 3],
  [Operation.LoadTableItem, 3],
  [Operation.JumpLess, 2],
  [Operation.JumpDifferentArray, 2],
  [Operation.JumpItemNotEqual, 4],
  [Operation.Box, 2],
]);

const getVariants = (tests: number[][]) => {
  const variants = [tests];
  for (const [place, operation] of tests.entries()) {
    for (let field = 1; field <= (FIELD_COUNTS.get(operation[0]) ?? 0); field++) {
      for (let register = 0; register < WORD_COUNT; register++) {
        variants.push(tests.with(place, operation.with(field, register)));
      }
    }
  }
  return variants;
};

const getBoxedTests = (tests: number[][], place: number, kind: number) => {
  const source = kind === ItemKind.Array ? ITEMS.first : WORDS.boxed;
  const boxed = tests.toSpliced(place, 0, [Operation.Box, ITEMS.box, source, kind, 0, 0]);
  const test = boxed.findIndex(
    (operation, position) => position > place && operation[0] === Operation.JumpDifferentArray,
  );
  return test === -1 ? boxed : boxed.with(test, boxed[test].with(2, ITEMS.box));
};

const getOutcome = (code: number[], list: Plain[], seed: number) => {
  const runner = createRuleRunner(
    {
      source: "",
      code,
      fused: code,
      size: code.length / OP_STRIDE,
      getFasterCode: () => ({ code, fused: code }),
      registers: [0, 0, 1, 0, 0, 2, seed & 3, -1, 5 + (seed & 1)],
      references: [list, [1, 5, 6, 7], 7, 5 + (seed & 1), 6, 5 + (seed >> 1), 5, 7, 6],
      tables: TABLES,
      calls: [],
      emits: [],
      stateWidth: 0,
      readInputs: [],
      level: undefined,
      levelRegister: -1,
      pools: [],
      hasFrames: false,
      hashTables: undefined,
    },
    new Int32Array(0),
    () => {},
  );
  try {
    runner.run();
  } catch {
    return undefined;
  }
  return { words: [...runner.registers], items: runner.references };
};

describe("searches in loops", () => {
  it("leave every register that something reads as the loop does, whichever registers its tests share", () => {
    const forms = [RECORD_TESTS, PAIR_TESTS, PAIR_TESTS.slice(0, 3)];
    for (const tests of [RECORD_TESTS, PAIR_TESTS]) {
      for (let place = 0; place < tests.length; place++) {
        for (const kind of [ItemKind.Number, ItemKind.Array])
          forms.push(getBoxedTests(tests, place, kind));
      }
    }
    const found = new Set<number>();
    let compared = 0;
    const endless = new Set([WORDS.index, WORDS.step]);
    const otherTable = getVariants(PAIR_TESTS.with(3, PAIR_TESTS[3].with(4, 2)));
    const variants = otherTable.filter((tests) => !endless.has(tests[3][1]));
    const codes = [...variants, ...forms.flatMap(getVariants)].flatMap((tests) => [
      createLoop(tests, false),
      createLoop(tests, true),
    ]);
    for (const code of codes) {
      for (const isBoxRead of [false, true]) {
        const read = Array.from(
          { length: WORD_COUNT + ITEM_COUNT },
          (_value, register) => register,
        );
        if (!isBoxRead) read.splice(WORD_COUNT + ITEMS.box, 1);
        const faster = testLoopsLast(code.slice(), {
          words: WORD_COUNT,
          size: WORD_COUNT + ITEM_COUNT,
          constants: new Uint8Array(WORD_COUNT + ITEM_COUNT),
          frames: [],
          fixedTables: new Uint8Array(TABLES.length).fill(1),
          throwingCalls: new Uint8Array(0),
          sharedCalls: new Uint8Array(0),
          getHiddenReads: (operations, offset) =>
            operations[offset] === Operation.Return ? read : [],
        });
        for (let offset = 0; offset < faster.length; offset += OP_STRIDE) found.add(faster[offset]);
        for (const list of LISTS) {
          for (let seed = 0; seed < 4; seed++) {
            const expected = getOutcome(code, list, seed);
            const outcome = getOutcome(faster, list, seed);
            if (expected !== undefined && outcome !== undefined && !isBoxRead) {
              expected.items[ITEMS.box] = outcome.items[ITEMS.box];
            }
            const text = JSON.stringify(outcome);
            if (text !== JSON.stringify(expected)) expect(outcome, String(code)).toEqual(expected);
            if (expected !== undefined) compared++;
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(10000);
    expect(found).toContain(Operation.FindRecord);
    expect(found).toContain(Operation.FindTagged);
    expect(found).toContain(Operation.FindTaggedPair);
  });
});
