import { describe, expect, it } from "vite-plus/test";
import { HashPlanKind } from "../../src/rule-plans";
import { createPlanFingerprinter } from "../../src/state-fingerprint";
import type { HashPlan, HashStep } from "../../src/state-hasher";
import {
  combineExtensions,
  extendFingerprint,
  getExtension,
  getFingerprintTables,
  getFunctionHeaderExtension,
  getPairExtension,
  getSetHeaderExtension,
  getZeroRunTables,
} from "../../src/tlc/fingerprint";
import {
  addZeroRunLength,
  ATOM_BASE,
  type Plain,
  RecPool,
  type ZeroRuns,
} from "../../src/typed-tier-runtime";
import "../../src/typed-tier";
import { createWordFingerprinter } from "../../src/word-fingerprint";
import { createFunction, createRecord, createSet, createTuple, type Value } from "../../src/values";

const IS_START = true;
const IS_LATER = false;

type Extension = readonly number[];

const NO_WORDS = new Int32Array(0);
const ATOMS = ["a", "a much longer string", "b"];
const LONGEST = 256;

const join = (first: Extension, second: Extension) =>
  combineExtensions(first[0], first[1], first[2], second[0], second[1], second[2]);

const createPlan = (
  kind: number,
  entries: Extension[] = [],
  items: HashPlan[] = [],
  layout: number[] = [],
  base = 0,
): HashPlan => ({
  kind,
  table: Int32Array.from(entries.flat()),
  layout: Int32Array.from(layout),
  base,
  items,
});

const INTEGER = createPlan(HashPlanKind.Integer);
const ATOM = createPlan(HashPlanKind.Entry, ATOMS.map(getExtension));
const BOOLEAN = createPlan(HashPlanKind.Entry, [getExtension(false), getExtension(true)]);
const OPTION = createPlan(HashPlanKind.Option, ATOMS.map(getExtension), [BOOLEAN]);
const MIXED = createPlan(HashPlanKind.Mixed, ATOMS.map(getExtension));
const RECORD_HEADER = join(getFunctionHeaderExtension(2), getExtension("left"));
const RECORD = createPlan(
  HashPlanKind.Fields,
  [RECORD_HEADER, getExtension("right")],
  [INTEGER, OPTION],
  [2, 1],
);
const TAGGED = createPlan(
  HashPlanKind.Tagged,
  [],
  [RECORD, createPlan(HashPlanKind.Constant, [getFunctionHeaderExtension(0)])],
);
const JOINED = createPlan(
  HashPlanKind.Joined,
  [
    ...[false, true].flatMap((first) =>
      [false, true].map((second) =>
        join(
          join(getFunctionHeaderExtension(3), getPairExtension(1, first)),
          getPairExtension(2, second),
        ),
      ),
    ),
    ...[false, true].map((value) => getPairExtension(3, value)),
  ],
  [],
  [0, 2, 0, 3, 4],
  2,
);
const JOINED_BITS = createPlan(
  HashPlanKind.JoinedBits,
  ATOMS.flatMap((first) =>
    ATOMS.map((second) =>
      join(
        join(getFunctionHeaderExtension(2), getPairExtension(1, first)),
        getPairExtension(2, second),
      ),
    ),
  ),
  [],
  [3, 2, 0],
  ATOMS.length,
);
const RANK_TABLES = [0, 1].flatMap((group) =>
  Array.from({ length: 256 }, (_value, mask) =>
    group === 0 ? ((mask & 1) << 1) | ((mask >>> 1) & 1) : (mask & 1) << 8,
  ),
);
const MASK_ENTRIES = [
  [0, 0, 0],
  getExtension("a"),
  getExtension("b"),
  getPairExtension("a", "b"),
  ...Array.from({ length: 252 }, () => [0, 0, 0]),
  [0, 0, 0],
  getExtension("c"),
];
const PACKED = createPlan(
  HashPlanKind.Packed,
  [0, 1, 2, 3].map((value) => join(getFunctionHeaderExtension(1), getPairExtension(1, value))),
  [],
  [2, 3, 0],
);

const CASES: { plan: HashPlan; plain: Plain; value: Value }[] = [
  { plan: INTEGER, plain: -7, value: -7 },
  { plan: ATOM, plain: 1, value: ATOMS[1] },
  { plan: BOOLEAN, plain: true, value: true },
  { plan: OPTION, plain: false, value: false },
  { plan: OPTION, plain: 2, value: "b" },
  { plan: MIXED, plain: 300, value: 300 },
  { plan: MIXED, plain: ATOM_BASE + 1, value: ATOMS[1] },
  { plan: createPlan(HashPlanKind.Integers), plain: 0b10110, value: createSet([1, 2, 4]) },
  {
    plan: createPlan(HashPlanKind.Atoms, MASK_ENTRIES, [], RANK_TABLES),
    plain: 0b1_0000_0011,
    value: createSet(["a", "b", "c"]),
  },
  {
    plan: createPlan(HashPlanKind.Atoms, MASK_ENTRIES, [], RANK_TABLES),
    plain: 0b1,
    value: createSet(["b"]),
  },
  { plan: JOINED_BITS, plain: 0b010_001, value: createTuple([ATOMS[1], ATOMS[2]]) },
  {
    plan: createPlan(HashPlanKind.Sequence, [], [MIXED]),
    plain: [5, ATOM_BASE, -1],
    value: createTuple([5, "a", -1]),
  },
  {
    plan: createPlan(HashPlanKind.Set, [], [INTEGER]),
    plain: [-3, 0, 2_147_483_647],
    value: createSet([-3, 0, 2_147_483_647]),
  },
  {
    plan: createPlan(HashPlanKind.MaskedMap, [], [ATOM]),
    plain: [0b1010, [0, 1]],
    value: createFunction([
      [1, "a"],
      [3, ATOMS[1]],
    ]),
  },
  {
    plan: createPlan(HashPlanKind.Map, [], [INTEGER, BOOLEAN]),
    plain: [
      [-4, 9],
      [true, false],
    ],
    value: createFunction([
      [-4, true],
      [9, false],
    ]),
  },
  {
    plan: TAGGED,
    plain: [0, 2, 8],
    value: createRecord([
      ["left", 8],
      ["right", "b"],
    ]),
  },
  { plan: TAGGED, plain: [1], value: createFunction([]) },
  {
    plan: createPlan(HashPlanKind.Tuple, ATOMS.map(getExtension), [INTEGER, BOOLEAN]),
    plain: [6],
    value: createTuple([6]),
  },
  {
    plan: createPlan(HashPlanKind.Tuple, ATOMS.map(getExtension), [INTEGER, BOOLEAN]),
    plain: 0,
    value: "a",
  },
  {
    plan: createPlan(
      HashPlanKind.Function,
      [join(getFunctionHeaderExtension(2), getExtension("a")), getExtension("b")],
      [INTEGER],
    ),
    plain: [1, -1],
    value: createFunction([
      ["a", 1],
      ["b", -1],
    ]),
  },
  { plan: JOINED, plain: [true, false, true], value: createTuple([true, false, true]) },
  { plan: PACKED, plain: 0b1101, value: createTuple([3]) },
  {
    plan: createPlan(HashPlanKind.Constant, [getSetHeaderExtension(0)]),
    plain: 0,
    value: createSet([]),
  },
];

const getTables = (plans: HashPlan[]) => {
  const runs: ZeroRuns = new Map();
  const visit = (plan: HashPlan) => {
    for (let entry = 0; entry < plan.table.length; entry += 3) {
      if (plan.table[entry] >= 8) addZeroRunLength(runs, plan.table[entry]);
    }
    for (const item of plan.items) visit(item);
  };
  for (const plan of plans) visit(plan);
  return { ...getFingerprintTables(), ...getZeroRunTables(runs, LONGEST) };
};

const createStep = (table: Extension, isStart: boolean, plan?: HashPlan): HashStep => ({
  table: Int32Array.from(table),
  isStart,
  terms: NO_WORDS,
  termTable: NO_WORDS,
  variable: 0,
  plan,
});

it.each(CASES)("fingerprints a value as TLC does: $plain", (entry) => {
  const tables = getTables([entry.plan]);
  const words = new Int32Array(2);
  const start = [0, tables.initialHigh, tables.initialLow];
  createPlanFingerprinter(
    [createStep(start, IS_START, entry.plan)],
    tables,
    words,
    [],
  )([entry.plain]);
  const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
  extendFingerprint(expected, entry.value);
  expect([...words]).toEqual([...expected]);
});

const WORD_KINDS: number[] = [
  HashPlanKind.Entry,
  HashPlanKind.Integer,
  HashPlanKind.Packed,
  HashPlanKind.JoinedBits,
  HashPlanKind.Atoms,
];

it.each(
  CASES.filter((entry) => WORD_KINDS.includes(entry.plan.kind) && typeof entry.plain !== "object"),
)("fingerprints many states of words as TLC does: $plain", (entry) => {
  const tables = getTables([entry.plan]);
  const start = [0, tables.initialHigh, tables.initialLow];
  const steps = [
    { ...createStep(start, IS_START, INTEGER), variable: 1 },
    { ...createStep(getExtension("next"), IS_LATER, entry.plan), variable: 0 },
    { ...createStep(getExtension("last"), IS_LATER, INTEGER), variable: 1 },
  ];
  const fingerprinter = createWordFingerprinter(steps, tables, [], 2);
  const states = Int32Array.from([
    9,
    9,
    ...[3, 4, 5].flatMap((last) => [Number(entry.plain), last]),
  ]);
  fingerprinter?.fingerprint(states, 2, 3);
  for (const [lane, last] of [3, 4, 5].entries()) {
    const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
    for (const value of [last, "next", entry.value, "last", last])
      extendFingerprint(expected, value);
    expect([fingerprinter?.lows[lane], fingerprinter?.highs[lane]]).toEqual([...expected]);
  }
});

it.each([3, 30])("fingerprints many states that have sets of %i records as TLC does", (count) => {
  const pool = new RecPool(1, (left, right) => Number(left[0]) - Number(right[0]));
  const read = (plain: Plain) =>
    createRecord([["id", Array.isArray(plain) ? Number(plain[0]) : 0]]);
  for (let id = count - 1; id >= 0; id--) pool.bit([id]);
  const runs: ZeroRuns = new Map();
  const longest = pool.ensureFingerprints(read, runs);
  const tables = {
    ...getFingerprintTables(),
    ...getZeroRunTables(runs, Math.max(LONGEST, longest)),
  };
  const plan = createPlan(HashPlanKind.Records);
  const start = [0, tables.initialHigh, tables.initialLow];
  const fingerprinter = createWordFingerprinter(
    [createStep(start, IS_START, plan)],
    tables,
    [pool],
    1,
  );
  const masks = [0, 1, 0b101, 2 ** count - 1];
  fingerprinter?.fingerprint(Int32Array.from(masks), 0, masks.length);
  for (const [lane, mask] of masks.entries()) {
    const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
    const members = pool.records.filter((_record, id) => ((mask >>> id) & 1) === 1);
    extendFingerprint(expected, createSet(members.map(read)));
    expect([fingerprinter?.lows[lane], fingerprinter?.highs[lane]]).toEqual([...expected]);
  }
});

it("leaves states that have lists to another fingerprinter", () => {
  const plan = createPlan(HashPlanKind.Set, [], [INTEGER]);
  const tables = getTables([plan]);
  const start = [0, tables.initialHigh, tables.initialLow];
  expect(
    createWordFingerprinter([createStep(start, IS_START, plan)], tables, [], 1),
  ).toBeUndefined();
});

it("adds the bits of several variables at once", () => {
  const tables = getTables([]);
  const words = new Int32Array(2);
  const flags = [getExtension(false), getExtension(true)];
  const zeros = [flags[0][0], 0, 0];
  const step = {
    ...createStep(join([0, tables.initialHigh, tables.initialLow], join(zeros, zeros)), IS_START),
    terms: Int32Array.of(0, 0, 1, 0, 1, 0, 1, 4),
    termTable: Int32Array.from([
      ...flags.flatMap((flag) => join(flag, zeros).slice(1)),
      ...flags.flatMap((flag) => flag.slice(1)),
    ]),
  };
  const fingerprint = createPlanFingerprinter(
    [step, createStep(getExtension("next"), IS_LATER, INTEGER)],
    tables,
    words,
    [],
  );
  for (const state of [
    [false, true],
    [true, false],
  ]) {
    fingerprint([...state]);
    const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
    for (const value of [...state, "next"]) extendFingerprint(expected, value);
    extendFingerprint(expected, Number(state[0]));
    expect([...words]).toEqual([...expected]);
  }
});

const BYTE_EDGES = [
  -65_537, -65_536, -257, -256, -1, 127, 128, 255, 256, 257, 1007, 1008, 1023, 1024, 65_535, 65_536,
  16_777_215, 16_777_216, 2_147_483_647, -2_147_483_648,
];

it.each([
  ["", 0],
  [", with many integers past its first tables", 5000],
])("fingerprints records of a shape that it has seen often as TLC does%s", (_name, missed) => {
  const texts = ["a", "b", "much longer"];
  const table = texts.map(getExtension);
  const fields = createPlan(
    HashPlanKind.Fields,
    [
      join(getFunctionHeaderExtension(3), getExtension("count")),
      getExtension("name"),
      getExtension("value"),
    ],
    [INTEGER, createPlan(HashPlanKind.Entry, table), createPlan(HashPlanKind.Mixed, table)],
    [2, 0, 1],
  );
  const tables = getTables([fields]);
  const words = new Int32Array(2);
  const start = [0, tables.initialHigh, tables.initialLow];
  const fingerprint = createPlanFingerprinter(
    [createStep(start, IS_START, fields)],
    tables,
    words,
    [],
  );
  for (let run = 0; run < 5000; run++) fingerprint([[1, ATOM_BASE + 1, 7]]);
  for (let run = 0; run < missed; run++) fingerprint([[1, 900, 500 + run]]);
  for (const name of [0, 1, 2]) {
    for (const value of [ATOM_BASE, ATOM_BASE + 2, 5, -1]) {
      for (const count of [-17, -16, 0, 111, 112, ...BYTE_EDGES]) {
        fingerprint([[name, value, count]]);
        const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
        extendFingerprint(
          expected,
          createRecord([
            ["count", count],
            ["name", texts[name]],
            ["value", value < ATOM_BASE ? value : texts[value - ATOM_BASE]],
          ]),
        );
        expect([...words]).toEqual([...expected]);
      }
    }
  }
});

const createRandom = (seed: number) => {
  let word = seed;
  return (count: number) => {
    word = (Math.imul(word, 1_103_515_245) + 12_345) >>> 0;
    return (word >>> 8) % count;
  };
};

describe("lists of a state that it has seen often", () => {
  const texts = ["ack", "req", "rel"];
  const createMessage = (type: number) =>
    createPlan(
      HashPlanKind.Fields,
      [join(getFunctionHeaderExtension(2), getExtension("clock")), getExtension("type")],
      [INTEGER, createPlan(type, texts.map(getExtension))],
      [1, 0],
    );
  const channels = (names: string[], item: HashPlan) =>
    createPlan(
      HashPlanKind.Function,
      names.map((name, index) =>
        index === 0
          ? join(getFunctionHeaderExtension(names.length), getExtension(name))
          : getExtension(name),
      ),
      [item],
    );

  it.each([
    [1, "text", 0],
    [2, "text", 0],
    [3, "text", 0],
    [4, "text", 0],
    [7, "text", 0],
    [3, "mixed", 0],
    [1, "text", 5000],
    [3, "text", 5000],
    [7, "text", 5000],
    [3, "mixed", 5000],
  ])(
    "fingerprints %i queues of records with a %s field as TLC does after %i integers past its first tables",
    (count, field, missed) => {
      const isMixed = field === "mixed";
      const firstText = isMixed ? ATOM_BASE : 0;
      const message = createMessage(isMixed ? HashPlanKind.Mixed : HashPlanKind.Entry);
      const toMessage = (item: number[]) =>
        createRecord([
          ["clock", item[1]],
          ["type", isMixed && item[0] < ATOM_BASE ? item[0] : texts[item[0] - firstText]],
        ]);
      const names = Array.from({ length: count }, (_name, index) => "abcdefg"[index]);
      const plan = channels(names, createPlan(HashPlanKind.Sequence, [], [message]));
      const tables = getTables([plan]);
      const words = new Int32Array(2);
      const start = [0, tables.initialHigh, tables.initialLow];
      const steps = [
        createStep(start, IS_START, plan),
        { ...createStep(getExtension("next"), IS_LATER, plan), variable: 1 },
        { ...createStep(getExtension("last"), IS_LATER, INTEGER), variable: 2 },
      ];
      const fingerprint = createPlanFingerprinter(steps, tables, words, []);
      const random = createRandom(count);
      const clocks = [-17, -16, 0, 1, 2, 3, 111, 112, ...BYTE_EDGES];
      const createQueues = (longest: number) =>
        names.map(() =>
          Array.from({ length: random(longest + 1) }, () => [
            isMixed && random(20) === 0 ? 4 : firstText + random(texts.length),
            random(20) === 0 ? clocks[random(clocks.length)] : random(8),
          ]),
        );
      for (let run = 0; run < 4096; run++)
        fingerprint([names.map(() => []), names.map(() => []), 1]);
      let first = createQueues(2);
      let second = createQueues(2);
      const repeat = (queues: number[][][], earlier: number[][][]) =>
        random(4) === 0
          ? earlier
          : queues.map((queue, index) => (random(3) === 0 ? earlier[index] : queue));
      for (let run = 0; run < missed; run++) {
        const queues = names.map((_name, index) => (index === 0 ? [[firstText, 300 + run]] : []));
        fingerprint([queues, names.map(() => []), 200 + run]);
      }
      for (let run = 0; run < 1200; run++) {
        first = repeat(createQueues([2, 3, 5, 12][random(4)]), first);
        second = repeat(createQueues([3, 2, 9, 70][random(4)]), second);
        const last = missed === 0 ? run % 100 : BYTE_EDGES[random(BYTE_EDGES.length)];
        fingerprint([first, second, last]);
        const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
        const toValue = (queues: number[][][]) =>
          createFunction(
            queues.map((queue, index): [Value, Value] => [
              names[index],
              createTuple(queue.map(toMessage)),
            ]),
          );
        extendFingerprint(expected, toValue(first));
        extendFingerprint(expected, "next");
        extendFingerprint(expected, toValue(second));
        extendFingerprint(expected, "last");
        extendFingerprint(expected, last);
        expect([...words]).toEqual([...expected]);
      }
    },
  );

  it("fingerprints sets of integers and queues of booleans as TLC does", () => {
    const sets = channels(["a", "b"], createPlan(HashPlanKind.Set, [], [INTEGER]));
    const flags = channels(["a", "b", "c"], createPlan(HashPlanKind.Sequence, [], [BOOLEAN]));
    const tables = getTables([sets, flags]);
    const words = new Int32Array(2);
    const start = [0, tables.initialHigh, tables.initialLow];
    const steps = [
      createStep(start, IS_START, sets),
      { ...createStep(getExtension("flags"), IS_LATER, flags), variable: 1 },
    ];
    const fingerprint = createPlanFingerprinter(steps, tables, words, []);
    for (let run = 0; run < 4096; run++) {
      fingerprint([
        [[], []],
        [[], [], []],
      ]);
    }
    const random = createRandom(9);
    for (let run = 0; run < 400; run++) {
      const integers = [0, 1].map(() =>
        Array.from({ length: random(7) }, (_item, index) => index * 3 + random(3) - 4),
      );
      const queues = [0, 1, 2].map(() => Array.from({ length: random(5) }, () => random(2) === 1));
      fingerprint([integers, queues]);
      const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
      extendFingerprint(
        expected,
        createFunction(
          integers.map((items, index): [Value, Value] => ["ab"[index], createSet(items)]),
        ),
      );
      extendFingerprint(expected, "flags");
      extendFingerprint(
        expected,
        createFunction(
          queues.map((items, index): [Value, Value] => ["abc"[index], createTuple(items)]),
        ),
      );
      expect([...words]).toEqual([...expected]);
    }
  });

  it("tells a string from the integer with the same number as TLC does", () => {
    const stored: Value[] = [1000, 1001, 1002];
    const mixed = createPlan(HashPlanKind.Mixed, stored.map(getExtension));
    const pair = channels(["a", "b"], mixed);
    const queues = channels(["a", "b"], createPlan(HashPlanKind.Sequence, [], [mixed]));
    const tables = getTables([pair, queues]);
    const words = new Int32Array(2);
    const start = [0, tables.initialHigh, tables.initialLow];
    const steps = [
      createStep(start, IS_START, pair),
      { ...createStep(getExtension("queues"), IS_LATER, queues), variable: 1 },
    ];
    const fingerprint = createPlanFingerprinter(steps, tables, words, []);
    const toValue = (word: number) => (word < ATOM_BASE ? word : stored[word - ATOM_BASE]);
    const toFunction = (first: Value, second: Value) =>
      createFunction([
        ["a", first],
        ["b", second],
      ]);
    for (let run = 0; run < 4096; run++) {
      fingerprint([
        [0, 0],
        [[], []],
      ]);
    }
    const items = [0, 1, 2, ATOM_BASE, ATOM_BASE + 1, ATOM_BASE + 2];
    for (const first of items) {
      for (const second of items) {
        fingerprint([
          [first, second],
          [[second, first], [first]],
        ]);
        const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
        extendFingerprint(expected, toFunction(toValue(first), toValue(second)));
        extendFingerprint(expected, "queues");
        extendFingerprint(
          expected,
          toFunction(createTuple([toValue(second), toValue(first)]), createTuple([toValue(first)])),
        );
        expect([...words]).toEqual([...expected]);
      }
    }
  });

  it("tells a queue from a set of the same items as TLC does", () => {
    const numbers = createPlan(HashPlanKind.Set, [], [INTEGER]);
    const queue = createPlan(HashPlanKind.Sequence, [], [INTEGER]);
    for (const isSetFirst of [true, false]) {
      const plans = isSetFirst ? [numbers, queue] : [queue, numbers];
      const tables = getTables(plans);
      const words = new Int32Array(2);
      const start = [0, tables.initialHigh, tables.initialLow];
      const steps = [
        createStep(start, IS_START, plans[0]),
        { ...createStep(getExtension("second"), IS_LATER, plans[1]), variable: 1 },
      ];
      const fingerprint = createPlanFingerprinter(steps, tables, words, []);
      const toValue = (items: number[], isSet: boolean) =>
        isSet ? createSet(items) : createTuple(items);
      for (let run = 0; run < 4096; run++) fingerprint([[], []]);
      for (let first = 0; first < 5; first++) {
        for (let second = 0; second < 5; second++) {
          const state = [first, second].map((length) =>
            Array.from({ length }, (_entry, index) => index + 1),
          );
          fingerprint(state);
          const expected = Int32Array.of(tables.initialLow, tables.initialHigh);
          extendFingerprint(expected, toValue(state[0], isSetFirst));
          extendFingerprint(expected, "second");
          extendFingerprint(expected, toValue(state[1], !isSetFirst));
          expect([...words]).toEqual([...expected]);
        }
      }
    }
  });
});
