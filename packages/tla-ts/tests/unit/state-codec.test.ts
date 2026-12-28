import { describe, expect, it } from "vite-plus/test";
import { HashKind, PlanKind } from "../../src/rule-plans";
import { createStateCodec, type StatePlan, type VariablePlan } from "../../src/state-codec";
import { ATOM_BASE, type Arena, type Plain } from "../../src/typed-tier-runtime";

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
    const codec = createStateCodec(VARIABLES, true);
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
      true,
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
      true,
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
});
