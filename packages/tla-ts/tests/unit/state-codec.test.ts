import { describe, expect, it } from "vite-plus/test";
import { HashKind, PlanKind } from "../../src/rule-plans";
import { createStateCodec, type StatePlan, type VariablePlan } from "../../src/state-codec";
import {
  ATOM_BASE,
  hashIntMatrix,
  mixHash,
  type Arena,
  type Plain,
} from "../../src/typed-tier-runtime";

const IS_IN_PLACE = true;
const IS_COPIED = false;

const createPlan = (kind: number, items: StatePlan[] = [], extra: Partial<StatePlan> = {}) => ({
  kind,
  byteCount: 0,
  isRecursive: false,
  items,
  shapes: [],
  ...extra,
});

const createArena = (): Arena => {
  const data = new Uint8Array(1 << 22);
  return {
    pages: [data],
    ends: [],
    spares: [],
    data,
    words: new Int32Array(data.buffer),
    size: 0,
    start: 0,
  };
};

const createRandom = (seed: number) => {
  let state = seed;
  return (limit: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return (state >>> 8) % limit;
  };
};

const getLastBytes = (arena: Arena) => arena.data.slice(arena.start, arena.size);

const getList = (value: Plain) => {
  if (!Array.isArray(value)) throw new TypeError("Expected a list");
  return value;
};

const SCALAR = createPlan(PlanKind.Scalar);
const BOOLEAN = createPlan(PlanKind.Boolean);
const OPTION = createPlan(PlanKind.Option);
const MIXED = createPlan(PlanKind.Mixed);
const RECORD = createPlan(PlanKind.Tagged, [], { shapes: [[SCALAR, BOOLEAN], [], [MIXED]] });

const VARIABLES: VariablePlan[] = [
  { plan: SCALAR, hashKind: HashKind.Word },
  { plan: BOOLEAN, hashKind: HashKind.Word },
  { plan: OPTION, hashKind: HashKind.Word },
  { plan: createPlan(PlanKind.Packed, [], { byteCount: 4 }), hashKind: HashKind.Word },
  { plan: createPlan(PlanKind.List, [SCALAR]), hashKind: HashKind.Integers },
  { plan: createPlan(PlanKind.List, [BOOLEAN]), hashKind: HashKind.Booleans },
  {
    plan: createPlan(PlanKind.List, [createPlan(PlanKind.List, [SCALAR])]),
    hashKind: HashKind.Matrix,
  },
  { plan: createPlan(PlanKind.Fixed, [SCALAR, OPTION, BOOLEAN]), hashKind: HashKind.Fields },
  { plan: createPlan(PlanKind.List, [RECORD]), hashKind: HashKind.Bytes },
  { plan: createPlan(PlanKind.Tuple, [SCALAR, MIXED]), hashKind: HashKind.Bytes },
];

const STATES: Plain[][] = [
  [0, false, false, 0, [], [], [], [0, true, false], [], [1]],
  [
    -1,
    true,
    7,
    -5,
    [127, 128, -300, 2147483647, -2147483648],
    [true, false],
    [[1, 2], [], [3]],
    [-9, 5, true],
    [[0, 300, true], [1], [2, ATOM_BASE + 3], [2, ATOM_BASE + 900], [2, 63], [2, -70]],
    [4, ATOM_BASE],
  ],
  [2147483647, false, true, 0x7fffffff, [1], [false], [[]], [1, false, false], [[1]], 200],
];

describe("state codec", () => {
  it.each([true, false])("reads back the states that it writes, in place: %s", (isInPlace) => {
    const codec = createStateCodec(VARIABLES, isInPlace);
    const arena = createArena();
    for (const state of STATES) codec.encode(state, arena);
    const cursor = { data: arena.data, position: 0 };
    for (const state of STATES) {
      expect(codec.decode(cursor)).toEqual(state);
      expect(cursor.position % 4).toBe(0);
    }
    expect(cursor.position).toBe(arena.size);
  });

  it("hashes and writes a state that it just read like a new one", () => {
    const codec = createStateCodec(VARIABLES, IS_IN_PLACE);
    const arena = createArena();
    for (const state of STATES) codec.encode(state, arena);
    const bytes = arena.data.slice(0, arena.size);
    const cursor = { data: arena.data, position: 0 };
    const known = new Int32Array(2);
    const fresh = new Int32Array(2);
    const hashes = new Set<string>();
    for (const state of STATES) {
      const start = cursor.position;
      const current = codec.decode(cursor);
      const size = arena.size;
      codec.hash(state, arena, fresh);
      for (let turn = 0; turn < 2; turn++) {
        codec.hash(current, arena, known);
        expect(known).toEqual(fresh);
      }
      expect(arena.size).toBe(size);
      codec.encode(current, arena);
      expect(arena.data.slice(arena.start, arena.size)).toEqual(
        bytes.slice(start, cursor.position),
      );
      hashes.add(known.join());
    }
    expect(hashes.size).toBe(STATES.length);
  });

  it.each([true, false])(
    "reads states that repeat parts of earlier ones, in place: %s",
    (isInPlace) => {
      const message = createPlan(PlanKind.Fixed, [SCALAR, MIXED, BOOLEAN]);
      const queue = createPlan(PlanKind.List, [message]);
      const row = createPlan(PlanKind.Fixed, [queue, queue]);
      const variables: VariablePlan[] = [
        ...VARIABLES,
        { plan: createPlan(PlanKind.Fixed, [row, row, row]), hashKind: HashKind.Bytes },
        { plan: createPlan(PlanKind.Fixed, [message, message]), hashKind: HashKind.Bytes },
      ];
      const random = createRandom(7);
      const pick = (values: number[]) => values[random(values.length)];
      const createMessage = (): Plain => [
        pick([0, 1, 127, 128, -1, 300]),
        pick([0, 1, 64, ATOM_BASE, ATOM_BASE + 1, ATOM_BASE + 200]),
        random(2) === 1,
      ];
      const createQueue = (): Plain => Array.from({ length: random(4) }, createMessage);
      const createRow = (): Plain => [createQueue(), createQueue()];
      const createState = (): Plain[] => [
        ...STATES[random(STATES.length)],
        [createRow(), createRow(), createRow()],
        [createMessage(), createMessage()],
      ];
      const mix = (value: Plain, earlier: Plain, depth: number): Plain => {
        if (random(2) === 0) return earlier;
        if (depth === 0 || !Array.isArray(value) || !Array.isArray(earlier)) return value;
        if (value.length !== earlier.length) return value;
        return value.map((item, index) => mix(item, earlier[index], depth - 1));
      };
      const codec = createStateCodec(variables, isInPlace);
      const known = new Int32Array(2);
      const fresh = new Int32Array(2);
      const arena = createArena();
      const written = createArena();
      const expectedBytes = createArena();
      let state = createState();
      for (let page = 0; page < 20; page++) {
        arena.size = 0;
        const states: Plain[][] = [];
        for (let index = 0; index < 40; index++) {
          const next = createState();
          state = state.map((value, variable) => mix(next[variable], value, variable < 10 ? 0 : 3));
          states.push(state);
          createStateCodec(variables, isInPlace).encode(state, arena);
        }
        const cursor = { data: arena.data, position: 0 };
        for (const expected of states) {
          const read = codec.decode(cursor);
          expect(read).toEqual(expected);
          const successor = mix(createState(), read, 4);
          for (const value of [read, getList(successor)]) {
            const copy = structuredClone(value);
            codec.hash(value, arena, known);
            createStateCodec(variables, isInPlace).hash(copy, arena, fresh);
            expect(known).toEqual(fresh);
            codec.encode(value, written);
            createStateCodec(variables, isInPlace).encode(copy, expectedBytes);
            expect(getLastBytes(written)).toEqual(getLastBytes(expectedBytes));
          }
        }
      }
    },
  );

  it("writes a state after it hashed another one", () => {
    const codec = createStateCodec(VARIABLES, IS_IN_PLACE);
    const arena = createArena();
    const fresh = createArena();
    const hash = new Int32Array(2);
    for (const state of STATES) {
      for (const other of STATES) {
        codec.hash(state, arena, hash);
        codec.hash(other, arena, hash);
        codec.encode(state, arena);
        createStateCodec(VARIABLES, IS_IN_PLACE).encode(state, fresh);
        expect(getLastBytes(arena)).toEqual(getLastBytes(fresh));
      }
    }
  });

  it("writes and reads with a plan from another thread that contains itself", () => {
    const tree = createPlan(PlanKind.Tagged, [], { isRecursive: true });
    const variables: VariablePlan[] = [
      { plan: { ...tree, shapes: [[SCALAR], []] }, hashKind: HashKind.Bytes },
    ];
    variables[0].plan.shapes[1].push(variables[0].plan, variables[0].plan);
    const state: Plain[] = [[1, [1, [0, 5], [0, 300]], [0, 7]]];
    const [first, second] = [variables, structuredClone(variables)].map((plans) => {
      const codec = createStateCodec(plans, IS_COPIED);
      const arena = createArena();
      const hash = new Int32Array(2);
      codec.hash(state, arena, hash);
      codec.encode(state, arena);
      expect(codec.decode({ data: arena.data, position: arena.start })).toEqual(state);
      return [[...hash], [...arena.data.subarray(arena.start, arena.size)]];
    });
    expect(second).toEqual(first);
  });

  it("hashes the parts that a step changed as it hashes the whole state", () => {
    const message = createPlan(PlanKind.Fixed, [SCALAR, MIXED, BOOLEAN]);
    const queue = createPlan(PlanKind.List, [message]);
    const row = createPlan(PlanKind.Fixed, [queue, queue]);
    const network = createPlan(PlanKind.Fixed, [row, row]);
    const processes = createPlan(PlanKind.Fixed, [message, message]);
    const codec = createStateCodec(
      [
        { plan: network, hashKind: HashKind.Bytes },
        { plan: processes, hashKind: HashKind.Bytes },
      ],
      IS_IN_PLACE,
    );
    const arena = createArena();
    const start: Plain[] = [
      [
        [[], [[1, 2, true]]],
        [
          [
            [1, 2, true],
            [3, 4, false],
          ],
          [],
        ],
      ],
      [
        [0, 1, false],
        [1, 0, false],
      ],
    ];
    codec.encode(start, arena);
    const parent = codec.decode({ data: arena.data, position: 0 });
    const parentNetwork = getList(parent[0]);
    const parentProcesses = getList(parent[1]);
    const firstRow = getList(parentNetwork[0]);
    const secondRow = getList(parentNetwork[1]);
    const successors: Plain[][] = [
      parent,
      [[[[[1, 2, true]], firstRow[1]], secondRow], parentProcesses],
      [[[firstRow[0], []], secondRow], parentProcesses],
      [[[[[1, 2, true]], []], secondRow], parentProcesses],
      [
        [
          firstRow,
          [
            [
              [3, 4, false],
              [1, 2, true],
            ],
            secondRow[1],
          ],
        ],
        parentProcesses,
      ],
      [[firstRow, [[[1, 2, true]], secondRow[1]]], parentProcesses],
      [[firstRow, [secondRow[1], secondRow[0]]], parentProcesses],
      [parentNetwork, [parentProcesses[1], parentProcesses[0]]],
      [parentNetwork, [parentProcesses[0], [1, 0, true]]],
      [[secondRow, firstRow], parentProcesses],
    ];
    const changed = new Int32Array(2);
    const whole = new Int32Array(2);
    const hashes = new Set<string>();
    for (const successor of successors) {
      codec.hash(successor, arena, changed);
      codec.hash(structuredClone(successor), arena, whole);
      expect(changed).toEqual(whole);
      hashes.add(changed.join());
    }
    expect(hashes.size).toBe(successors.length);
  });

  it.each([true, false])(
    "hashes a queue that keeps its parent's first rows as it hashes the whole queue, in place: %s",
    (isInPlace) => {
      const message = createPlan(PlanKind.Fixed, [SCALAR, SCALAR]);
      const variables = [{ plan: createPlan(PlanKind.List, [message]), hashKind: HashKind.Matrix }];
      const codec = createStateCodec(variables, isInPlace);
      const arena = createArena();
      const random = createRandom(11);
      const createRow = () => [random(9), random(3)];
      const queues = Array.from({ length: 120 }, (_queue, index) =>
        Array.from({ length: (index * 7) % 45 }, createRow),
      );
      for (const queue of queues) codec.encode([queue], arena);
      const cursor = { data: arena.data, position: 0 };
      const found = new Int32Array(2);
      const wanted = new Int32Array(2);
      for (const queue of queues) {
        const rows = getList(codec.decode(cursor)[0]);
        expect(rows).toEqual(queue);
        const place = random(rows.length + 1);
        const steps = [
          [...rows, createRow()],
          rows.slice(1),
          rows.slice(0, place),
          [...rows, createRow(), createRow()],
          [...rows.slice(0, place), createRow(), ...rows.slice(place)],
          rows,
          [createRow(), ...rows],
          rows.toReversed(),
          [...rows, createRow()],
        ];
        for (const step of steps) {
          codec.hash([step], arena, found);
          const numbers = step.map((row) => getList(row).map(Number));
          hashIntMatrix(numbers, mixHash(0x811c9dc5), mixHash(0x9747b28c), wanted);
          expect(found).toEqual(wanted);
        }
      }
    },
  );

  it("tells a string from the integer with the same number in records that it hashes by parts", () => {
    const record = createPlan(PlanKind.Fixed, [MIXED]);
    const codec = createStateCodec(
      [
        { plan: createPlan(PlanKind.Fixed, [record, record]), hashKind: HashKind.Bytes },
        {
          plan: createPlan(PlanKind.Fixed, [
            createPlan(PlanKind.List, [record]),
            createPlan(PlanKind.List, [record]),
          ]),
          hashKind: HashKind.Bytes,
        },
      ],
      IS_IN_PLACE,
    );
    const arena = createArena();
    const words = [0, 1, ATOM_BASE, ATOM_BASE + 1];
    const hash = new Int32Array(2);
    const hashes = new Set<string>();
    for (const first of words) {
      for (const second of words) {
        codec.hash(
          [
            [[first], [second]],
            [[[0]], []],
          ],
          arena,
          hash,
        );
        hashes.add(hash.join());
        codec.hash(
          [
            [[0], [0]],
            [[[first], [second]], [[1]]],
          ],
          arena,
          hash,
        );
        hashes.add(hash.join());
      }
    }
    expect(hashes.size).toBe(2 * words.length ** 2);
  });

  it("tells a string from the integer with the same number in the fields of a record", () => {
    const codec = createStateCodec(
      [{ plan: createPlan(PlanKind.Fixed, [MIXED, MIXED]), hashKind: HashKind.Fields }],
      IS_IN_PLACE,
    );
    const words = [0, 1, ATOM_BASE, ATOM_BASE + 1];
    const hash = new Int32Array(2);
    const hashes = new Set<string>();
    for (const first of words) {
      for (const second of words) {
        codec.hash([[first, second]], createArena(), hash);
        hashes.add(hash.join());
      }
    }
    expect(hashes.size).toBe(words.length ** 2);
  });
});
