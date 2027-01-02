import { describe, expect, it } from "vite-plus/test";
import { countFromZero } from "../../src/rule-counts";
import { OP_STRIDE, Operation } from "../../src/rule-operations";
import type { RuleRegisters } from "../../src/rule-operands";
import type { Plain } from "../../src/typed-tier-runtime";

const WORDS = { sum: 0, index: 1, limit: 2, one: 3, place: 4, other: 5, zero: 6, wanted: 7 };
const ITEMS = { list: 0, item: 1, second: 2 };
const WORD_COUNT = 9;
const ITEM_COUNT = 3;
const LISTS: Plain[][] = [
  [],
  [[1, 1]],
  [
    [1, 1],
    [1, 2],
    [0, 3],
  ],
  [
    [0, 4],
    [1, 2],
    [2, 1],
    [1, 4],
  ],
];

enum Exit {
  Test = -1,
  Step = -2,
  Jump = -3,
  End = -4,
  Failed = -5,
  Body = -6,
}

interface Header {
  first: number;
  added: number;
  limit: number;
  place: number;
  entry: number;
}

const HEADER: Header = {
  first: WORDS.one,
  added: WORDS.one,
  limit: WORDS.limit,
  place: WORDS.place,
  entry: Exit.Test,
};

const HEADERS: Header[] = [
  HEADER,
  { ...HEADER, first: WORDS.zero },
  { ...HEADER, added: WORDS.wanted },
  { ...HEADER, added: WORDS.index },
  { ...HEADER, limit: WORDS.index },
  { ...HEADER, place: WORDS.index },
  { ...HEADER, place: WORDS.limit },
  { ...HEADER, place: WORDS.wanted, added: WORDS.wanted },
  { ...HEADER, first: WORDS.wanted, entry: Exit.Body },
  { ...HEADER, first: WORDS.wanted, entry: Exit.Step },
  { ...HEADER, first: WORDS.wanted, entry: Exit.Jump },
];

const createLoop = (tests: number[][], header: Header) => {
  const operations = [
    [Operation.Move, WORDS.index, header.first, 0, 0, 0],
    [Operation.Length, header.limit, ITEMS.list, 0, 0, 0],
    [Operation.JumpLess, WORDS.zero, WORDS.wanted, 0, 0, header.entry],
    [Operation.JumpLess, header.limit, WORDS.index, 0, 0, Exit.End],
    [Operation.Subtract, header.place, WORDS.index, WORDS.one, 0, 0],
    ...tests,
    [Operation.BitXor, WORDS.sum, WORDS.sum, WORDS.index, 0, 0],
    [Operation.Add, WORDS.index, WORDS.index, header.added, 0, 0],
    [Operation.Jump, 0, 0, 0, 0, Exit.Test],
    [Operation.Return, WORDS.one, 0, 0, 0, 0],
    [Operation.Return, WORDS.zero, 0, 0, 0, 0],
  ];
  const last = (operations.length - 1) * OP_STRIDE;
  const targets = new Map<number, number>([
    [Exit.Test, 3 * OP_STRIDE],
    [Exit.Body, 4 * OP_STRIDE],
    [Exit.Step, last - 3 * OP_STRIDE],
    [Exit.Jump, last - 2 * OP_STRIDE],
    [Exit.End, last - OP_STRIDE],
    [Exit.Failed, last],
  ]);
  return operations.flatMap((operation) => [
    ...operation.slice(0, 5),
    targets.get(operation[5]) ?? operation[5],
  ]);
};

const TESTS = [
  [Operation.LoadArray, ITEMS.item, ITEMS.list, WORDS.place, 0, 0],
  [Operation.JumpItemNotEqual, ITEMS.item, WORDS.zero, 0, WORDS.wanted, Exit.Step],
  [Operation.Subtract, WORDS.other, WORDS.index, WORDS.one, 0, 0],
  [Operation.LoadArray, ITEMS.second, ITEMS.list, WORDS.other, 0, 0],
  [Operation.JumpItemEqual, ITEMS.second, WORDS.one, 0, WORDS.index, Exit.Failed],
];

const FIELD_COUNTS = [3, 4, 3, 3, 4];

const getVariants = () => {
  const turn = [Operation.BitXor, WORDS.place, WORDS.place, WORDS.one, 0, 0];
  const variants = [TESTS, TESTS.slice(0, 2), TESTS.slice(2), [], [...TESTS, turn]];
  for (const [place, operation] of TESTS.entries()) {
    for (let field = 1; field <= FIELD_COUNTS[place]; field++) {
      for (let register = 0; register < WORD_COUNT; register++) {
        variants.push(TESTS.with(place, operation.with(field, register)));
      }
    }
    if (operation[5] === 0) continue;
    for (const exit of [Exit.Test, Exit.Body, Exit.Step, Exit.Jump, Exit.End, Exit.Failed]) {
      variants.push(TESTS.with(place, operation.with(5, exit)));
    }
  }
  return variants.filter(
    (tests) =>
      !tests.some(
        (test) =>
          test[0] === Operation.Subtract && (test[1] === WORDS.one || test[1] === WORDS.zero),
      ),
  );
};

const MAXIMUM_STEPS = 400;

const isPassed = (operation: number, isEqual: boolean) =>
  isEqual === (operation === Operation.JumpItemEqual);

const run = (code: number[], list: Plain[], wanted: number) => {
  const words = [0, 0, 0, 1, 0, 0, 0, wanted, 0];
  const items: Plain[] = [list, 7, 7];
  let position = 0;
  for (let turn = 0; turn < MAXIMUM_STEPS; turn++) {
    const [operation, target, left, right, last, exit] = code.slice(position, position + OP_STRIDE);
    position += OP_STRIDE;
    if (operation === Operation.Return) {
      const isAllRead = position === code.length;
      const read = isAllRead ? words : words.with(WORDS.index, 0).with(WORDS.place, 0);
      return { end: words[target], words: read, items };
    }
    if (operation === Operation.Jump) position = exit;
    else if (operation === Operation.Move) words[target] = words[left];
    else if (operation === Operation.Length) words[target] = list.length;
    else if (operation === Operation.Add) words[target] = words[left] + words[right];
    else if (operation === Operation.Subtract) words[target] = words[left] - words[right];
    else if (operation === Operation.BitXor) words[target] = words[left] ^ words[right];
    else if (operation === Operation.JumpLess) {
      if (words[target] < words[left]) position = exit;
    } else if (operation === Operation.LoadArray) {
      const row = items[left];
      const item = Array.isArray(row) ? row[words[right]] : undefined;
      if (!Array.isArray(item)) return "deopt";
      items[target] = item;
    } else {
      const row = items[target];
      const item = Array.isArray(row) ? row[words[left] + right] : undefined;
      if (typeof item !== "number") return "deopt";
      if (isPassed(operation, item === words[last])) position = exit;
    }
  }
  return "endless";
};

const getRegisters = (unread: number[]): RuleRegisters => {
  const all = Array.from({ length: WORD_COUNT + ITEM_COUNT }, (_value, register) => register);
  const read = all.filter((register) => !unread.includes(register));
  return {
    words: WORD_COUNT,
    size: WORD_COUNT + ITEM_COUNT,
    constants: new Uint8Array(WORD_COUNT + ITEM_COUNT),
    frames: [],
    fixedTables: new Uint8Array(0),
    throwingCalls: new Uint8Array(0),
    sharedCalls: new Uint8Array(0),
    getHiddenReads: (code, offset) => {
      if (code[offset] !== Operation.Return) return [];
      return code[offset + 1] === WORDS.zero ? all : read;
    },
  };
};

const CONSTANTS = new Map([
  [WORDS.one, 1],
  [WORDS.zero, 0],
]);

const UNREAD = [WORDS.index, WORDS.place];

describe("loops that count from 1", () => {
  it("do the same when they count from 0, whichever registers their tests share", () => {
    let changed = 0;
    let compared = 0;
    for (const tests of getVariants()) {
      for (const header of HEADERS) {
        const code = createLoop(tests, header);
        const faster = countFromZero(code, getRegisters(UNREAD), CONSTANTS);
        if (faster === code) continue;
        changed++;
        for (const list of LISTS) {
          for (let wanted = 0; wanted < 4; wanted++) {
            const expected = run(code, list, wanted);
            const result = run(faster, list, wanted);
            if (JSON.stringify(result) !== JSON.stringify(expected)) {
              expect(result, String(code)).toEqual(expected);
            }
            if (typeof expected === "object") compared++;
          }
        }
      }
    }
    expect(changed).toBeGreaterThan(100);
    expect(compared).toBeGreaterThan(1000);
  });

  it.each([WORDS.index, WORDS.place])(
    "stay as they are when something reads register %i after them",
    (register) => {
      const code = createLoop(TESTS, HEADER);
      expect(countFromZero(code, getRegisters(UNREAD), CONSTANTS)).not.toBe(code);
      const registers = getRegisters(UNREAD.filter((unread) => unread !== register));
      expect(countFromZero(code, registers, CONSTANTS)).toBe(code);
    },
  );

  it("stay as they are when they read items at another distance from the index", () => {
    const code = createLoop(TESTS, HEADER);
    const constants = new Map(CONSTANTS).set(WORDS.one, 2);
    expect(countFromZero(code, getRegisters(UNREAD), constants)).toBe(code);
  });
});
