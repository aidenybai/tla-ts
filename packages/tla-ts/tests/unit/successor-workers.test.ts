import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MessageChannel,
  type MessagePort,
  receiveMessageOnPort,
  Worker,
} from "node:worker_threads";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import {
  addSeenFingerprint,
  createSeenFingerprints,
  getStateHash,
  hasSeenFingerprint,
  writeStateFingerprint,
} from "../../src/fingerprints";
import { getJsTlaRuntime } from "../../src/compile";
import { parseConfig } from "../../src/config";
import {
  attachWalkLogs,
  CanonicalOut,
  createCanonicalOut,
  getCanonicalOutNumbers,
  createPlanLevels,
  createSlotPlan,
  getMadeKey,
  makeRecord,
} from "../../src/js-tla-canonical";
import { natives } from "../../src/js-tla-native";
import { createCheckEnvironment, createSearch, reportStartup } from "../../src/search";
import { forEachSuccessor, getInitialStates } from "../../src/successors";
import {
  encodeWorkerModules,
  readWorkerProgram,
  type WorkerProgram,
} from "../../src/typescript/spec/worker-program";
import { getBuiltBody } from "../../src/lazy-body";
import { TokenLocation } from "../../src/source-location";
import {
  encodeWorkerValues,
  getWorkerReach,
  installWorkerValues,
} from "../../src/typescript/spec/worker-values";
import {
  addTableObjects,
  createObjectTable,
  extendStringOrder,
  createHandoffPace,
  postPlainRecord,
  startSuccessorWorkers,
  type WorkerMessage,
  type WorkerStart,
  type WorkerStartup,
  type WorkerUpdate,
  successorWorkerLauncher,
} from "../../src/successor-workers";
import { createSuccessorList, type StateExpansion } from "../../src/state-expansion";
import { check, checkWithClock } from "../../src/parallel";
import { createRuntime, reportLeftTask } from "../../src/runtime";
import {
  AWAITED,
  CLAIM,
  claimState,
  getClaimWord,
  getControlLength,
  getStatusWord,
  GIVEN_UP,
  LIMIT,
  notify,
  PUBLISHED,
  RESULTS,
  SIGNAL,
  STARTED,
  STOPPED,
  WORKER_GONE,
  WORKER_READY,
} from "../../src/successor-control";
import { createStateDecoder, createStateEncoder, type ObjectBase } from "../../src/transfer";
import type { PreparedModule } from "../../src/tlc/order";
import { createEnvironment } from "../../src/environment";
import type { OperatorLevels } from "../../src/levels";
import { compileAndCheck } from "./compile-worker";
import type { PlainRecord } from "../../src/plain-module";
import { type LetOwners, type LocalFacts, noteLetOwners } from "../../src/dependencies";
import type { Environment } from "../../src/evaluate";
import { type Definition, type Expression, getDefinitionExpressions } from "../../src/ast";
import { forEachChild } from "../../src/instances";
import { DIST_CLI } from "./cli-harness";
import { runStepsInNode } from "./node-steps";
import { TlaWithheldValueError } from "../../src/errors";
import {
  applyFunction,
  CanonicalPage,
  compareValues,
  createModelValue,
  createRecord,
  createSet,
  createSortedFunction,
  createTuple,
  createWrittenRecord,
  EDGE_STARTS,
  formatValue,
  getRankedStrings,
  rankString,
  valuesEqual,
  getValueFlags,
  setStringOrder,
  type FunctionValue,
  getDomainInterval,
  getFunctionDomain,
  getValueFingerprint,
  getValueHash,
  PAGE_SIZE,
  type LazyFunctionValue,
  type Value,
  updateFunction,
} from "../../src/values";

const describeValue = (value: Value): unknown => {
  if (typeof value !== "object") return value;
  if (value.kind === "ModelValue" || value.kind === "Interval") return value;
  if (value instanceof CanonicalPage) {
    return {
      page: [...value.edges],
      flags: value.flags,
      hash: value.hash,
      fingerprint: value.fingerprint,
      hashes: [...value.hashes],
      fingerprints: [...value.fingerprints],
      locations: value.locations,
      sources: value.sources.map(describeValue),
      records: value.records.map((record) =>
        record === undefined ? "unmade" : describeValue(record),
      ),
      isMade: value.made !== undefined,
    };
  }
  if (value.kind === "Set") {
    return {
      class: value.constructor.name,
      flags: value.flags,
      hash: value.hash,
      fingerprint: value.fingerprint,
      elements: value.elements.map(describeValue),
      written: value.writtenElements?.map(describeValue),
    };
  }
  if (value.kind === "LazyFunction") {
    return { lazy: value.enumerated && describeValue(value.enumerated), flags: value.flags };
  }
  if (value.kind === "Function") {
    return {
      class: value.constructor.name,
      functionClass: value.functionClass,
      flags: value.flags,
      hash: value.hash,
      fingerprint: value.fingerprint,
      domain: value.domain.map(describeValue),
      range: value.range.map(describeValue),
      written: value.writtenKeys?.map(describeValue),
    };
  }
  return formatValue(value);
};

const toFunction = (value: Value): FunctionValue => {
  if (typeof value !== "object" || value.kind !== "Function") throw new Error("not a function");
  return value;
};

const getRoundTrip = (states: Value[][], base?: ObjectBase, readBase?: ObjectBase) => {
  const encoder = createStateEncoder();
  const isEncoded = states.every((state) => encoder.encode(state, base));
  const objectLists: object[][] = [];
  const read = createStateDecoder(states[0].length)(encoder.finish(), readBase, objectLists);
  return { isEncoded, states: read, objects: encoder.getObjects(), objectLists };
};

const findPath = (value: Value, number: number, field?: string): Value[] | undefined => {
  if (typeof value !== "object" || value.kind !== "Function") return undefined;
  for (const [index, item] of value.range.entries()) {
    const key = value.domain[index];
    const isFound = item === number && (field === undefined || key === field);
    const found = isFound ? [] : findPath(item, number, field);
    if (found !== undefined) return [key, ...found];
  }
  return undefined;
};

const getPath = (value: Value, number: number, field?: string) => {
  const path = findPath(value, number, field);
  if (path === undefined) throw new Error(`the state holds no ${number}`);
  return path;
};

const detachWalkLog = (state: Value) => {
  const out = applyFunction(state, "out");
  if (!(out instanceof CanonicalOut)) throw new Error("the state holds no walk log");
  const detached = createCanonicalOut(
    getCanonicalOutNumbers(out),
    out.log.weakMaps,
    out.log.weakNodes,
  );
  const states = [updateFunction(state, ["out"], 0, () => detached)];
  attachWalkLogs(states);
  return states;
};

const getObjectId = (path: readonly Value[]) => (Number(path[2]) - 1) * PAGE_SIZE + Number(path[3]);

const createPage = () => {
  const records = [createRecord([["a", 1]]), createRecord([["a", 2]])];
  const page = new CanonicalPage(
    Int32Array.from([0, 1, 2]),
    [undefined, undefined],
    [undefined, undefined],
    records,
    [undefined, records[1]],
    Int32Array.from([7, 8]),
    Int32Array.from([9, 10]),
    11,
    makeRecord,
    undefined,
  );
  page.fingerprint = 13;
  return page;
};

const createParent = (): Value[] => {
  const written = createWrittenRecord(["a", "b"], [1, 0], [2, 1], ["b", "a"]);
  const set = createSet([3, 1, 2]);
  set.flags = 1;
  set.writtenElements = [3, 1, 2];
  const shared = createTuple([1, 2]);
  shared.hash = 17;
  const lazy: LazyFunctionValue = {
    kind: "LazyFunction",
    domain: createSet([1]),
    apply: () => 0,
    isApplicationObserved: false,
    enumerated: createTuple([0]),
    flags: 2,
  };
  return [
    createPage(),
    createTuple([written, set, createModelValue("m"), { kind: "Interval", low: 1, high: 3 }]),
    createTuple([shared, shared, lazy, "text"]),
  ];
};

const createLocatedPage = () => {
  const ref = createRecord([
    ["type", "object"],
    ["id", 3],
  ]);
  const inner = createRecord([
    ["x", 4],
    ["y", 7],
  ]);
  const source = createRecord([
    ["a", ref],
    ["b", inner],
    ["c", 9],
  ]);
  const getStep = (record: Value, field: string) => toFunction(record).domain.indexOf(field) << 1;
  const plain = createRecord([["d", 1]]);
  const first = EDGE_STARTS + PAGE_SIZE + 1;
  const edges = new Int32Array(first + 2);
  edges[EDGE_STARTS] = first;
  edges[EDGE_STARTS + 1] = first + 2;
  edges[first] = 12;
  edges[first + 1] = -8;
  const located = Int32Array.from([
    0,
    1,
    getStep(source, "a"),
    1,
    2,
    getStep(source, "b"),
    getStep(inner, "x"),
  ]);
  return new CanonicalPage(
    edges,
    [located, undefined],
    [undefined, undefined],
    [source, plain],
    [undefined, plain],
    Int32Array.from([0, 0]),
    Int32Array.from([
      getMadeKey(
        createPlanLevels(),
        edges,
        first,
        createSlotPlan(source, getValueHash(source), located),
        1,
      ),
      getValueFingerprint(plain),
    ]),
    0,
    makeRecord,
    undefined,
  );
};

describe("a page's fingerprint", () => {
  it("is the fingerprint of the records it would make, which it leaves unmade", () => {
    const page = createLocatedPage();
    const made = createTuple([
      createRecord([
        [
          "a",
          createRecord([
            ["type", "object"],
            ["id", 12],
          ]),
        ],
        [
          "b",
          createRecord([
            ["x", 8],
            ["y", 7],
          ]),
        ],
        ["c", 9],
      ]),
      createRecord([["d", 1]]),
    ]);
    expect([getValueFingerprint(page), page.records[0]]).toEqual([
      getValueFingerprint(made),
      undefined,
    ]);
    expect(getValueFingerprint(createTuple(createLocatedPage().range))).toBe(
      getValueFingerprint(made),
    );
  });
});

describe("a worker's states", () => {
  it("read back as the values the worker holds, flags, hashes, written order and pages too", () => {
    const parent = createParent();
    const read = getRoundTrip([parent]);
    const tuple = read.states[0][2];
    expect([
      read.isEncoded,
      read.states[0].map(describeValue),
      read.states[0][0] instanceof CanonicalPage,
      typeof tuple === "object" && tuple.kind === "Function" && tuple.range[0] === tuple.range[1],
    ]).toEqual([true, parent.map(describeValue), true, true]);
  });

  it("share the values that a successor keeps of its state with the reader's copy of the state", () => {
    const parent = createParent();
    const trip = getRoundTrip([parent]);
    const copy = trip.states[0];
    const numbers = new Map(trip.objectLists[0].map((object, number) => [object, number]));
    const kept = toFunction(copy[1]).range;
    const successor = [copy[0], createTuple([kept[0], "changed", ...kept.slice(2)]), copy[2]];
    const read = getRoundTrip(
      [successor],
      createObjectTable(0, { objects: trip.objectLists[0], numbers }),
      createObjectTable(0, { objects: trip.objects, numbers: new Map() }),
    ).states[0];
    expect([
      read.map(describeValue),
      read[0] === parent[0],
      read[2] === parent[2],
      toFunction(read[1]).range[0] === toFunction(parent[1]).range[0],
    ]).toEqual([successor.map(describeValue), true, true, true]);
  });

  it("read back a function over an interval that starts at 0 over the same interval", () => {
    const zeroBased = createSortedFunction(
      getFunctionDomain({ kind: "Interval", low: 0, high: 2 }),
      [5, 6, 7],
    );
    const read = toFunction(getRoundTrip([[zeroBased]]).states[0][0]);
    expect([describeValue(read), getDomainInterval(read.domain)]).toEqual([
      describeValue(zeroBased),
      { kind: "Interval", low: 0, high: 2 },
    ]);
  });

  it("written against the table of earlier states read back as the states the search holds", () => {
    const first = createParent();
    const kept = toFunction(first[1]).range;
    const second = [first[0], createTuple([kept[0], "changed", ...kept.slice(2)]), first[2]];
    const searchTable = createObjectTable(0);
    const workerTable = createObjectTable(0);
    const read = [first, second].map((state) => {
      const encoder = createStateEncoder();
      expect(encoder.encode(state, searchTable)).toBe(true);
      addTableObjects(searchTable, encoder.getObjects());
      const encoded = encoder.finish();
      const objectLists: object[][] = [];
      const copy = createStateDecoder(state.length)(encoded, workerTable, objectLists)[0];
      addTableObjects(workerTable, objectLists[0] ?? []);
      return { copy, words: encoded.words.length };
    });
    expect([
      read.map((item) => item.copy.map(describeValue)),
      read[1].copy[0] === read[0].copy[0],
      read[1].copy[2] === read[0].copy[2],
      read[1].words < read[0].words,
      workerTable.objects.length,
    ]).toEqual([
      [first.map(describeValue), second.map(describeValue)],
      true,
      true,
      true,
      searchTable.objects.length,
    ]);
  });

  it("written against seeds and a table of later objects are the words one table of all of them writes, across an epoch", () => {
    const seed = createTuple([1, 2]);
    const seedEncoder = createStateEncoder();
    seedEncoder.encodeEach([createTuple([seed, 3])]);
    const seeds = seedEncoder.getSeeds();
    const added = createTuple([5, 6]);
    const states = [
      [createTuple([seed, added])],
      [createTuple([added, seed])],
      [createTuple([seed, added])],
    ];
    const resetBefore = 2;
    let table = createObjectTable(0, seeds);
    let numbers = new Map(seeds.numbers);
    const written = states.map((state, index) => {
      if (index === resetBefore) {
        table = createObjectTable(1, seeds);
        numbers = new Map(seeds.numbers);
      }
      const encoder = createStateEncoder();
      encoder.encode(state, table);
      addTableObjects(table, encoder.getObjects());
      const oneTable = createStateEncoder();
      oneTable.encode(state, { seeds: { objects: [], numbers }, objects: [], numbers: new Map() });
      for (const object of oneTable.getObjects()) numbers.set(object, numbers.size);
      return [[...encoder.finish().words], [...oneTable.finish().words]];
    });
    expect(written.map((pair) => pair[0])).toEqual(written.map((pair) => pair[1]));
  });

  it("keep the walk log of a canonical state, for the canonical forms of its steps", () => {
    const out = createCanonicalOut(
      Int32Array.of(5, 3, 20, 7),
      Int32Array.of(9),
      Int32Array.of(9, 12),
    );
    const state = createRecord([
      ["objs", createRecord([["size", 25]])],
      ["out", out],
    ]);
    const read = getRoundTrip([[state]]).states[0][0];
    const readOut =
      typeof read === "object" && read.kind === "Function" ? read.range[1] : undefined;
    expect(
      readOut instanceof CanonicalOut && [
        [...getCanonicalOutNumbers(readOut)],
        [...readOut.log.weakMaps],
        [...readOut.log.weakNodes],
        readOut.log.state === read,
      ],
    ).toEqual([[5, 3, 20, 7], [9], [9, 12], true]);
  });

  it.each([
    {
      change: "a number",
      write: (state: Value) => updateFunction(state, getPath(state, 987654), 0, () => 987655),
    },
    {
      change: "a reference",
      write: (state: Value) => {
        const item = getObjectId(getPath(state, 987654));
        const other = getObjectId(getPath(state, 123457));
        const path = getPath(applyFunction(state, "objs"), item, "id");
        return updateFunction(state, ["objs", ...path], 0, () => other);
      },
    },
  ])(
    "step to the hashes of the search's states where a write after the canonical form changes $change",
    async (testCase) => {
      const directory = mkdtempSync(join(tmpdir(), "tla-ts-written-slot-"));
      try {
        const path = join(directory, "kept.ts");
        writeFileSync(
          path,
          "const read = (parts: TemplateStringsArray) => parts;\nconst parts = read`first`;\nconst holder = { item: { size: 987654 } };\nconst other = { size: 123457 };\nlet turn = 0;\nexport const step = () => {\n  turn = 1 - turn;\n};\nexport const holds = () => holder.item.size > 0 && other.size > 0;\n",
        );
        const compiled = await compileTypeScriptFile(path);
        const config = parseConfig(compiled.config);
        const checked = createCheckEnvironment(
          config,
          {
            source: compiled.source,
            loadModule: compiled.loadModule,
            preparedModules: compiled.preparedModules,
            natives,
          },
          () => {},
        );
        const environment = checked.specification.environment;
        reportStartup(checked.specification, config, undefined);
        const search = createSearch(
          config,
          environment,
          checked,
          undefined,
          checked.specification.moduleOperators,
        );
        const init = search.spec.init;
        const next = search.spec.next;
        if (init === undefined || next === undefined)
          throw new Error("kept.ts has an Init and a Next");
        const state = getInitialStates(init, environment, search.spec.scope)[0];
        const written = [testCase.write(state[0])];
        const getSuccessors = (expanded: Value[]) => {
          const successors: Value[] = [];
          forEachSuccessor(
            next,
            expanded,
            environment,
            (successor) => {
              successors.push(successor.state[0]);
              return false;
            },
            search.spec.scope,
          );
          return successors;
        };
        const getHashes = (expanded: Value[]) =>
          getSuccessors(expanded).map((value) => getStateHash([value]));
        expect(getHashes(getRoundTrip([written]).states[0])).toEqual(getHashes(written));
        const stepped = getSuccessors(detachWalkLog(written[0]))[0];
        expect(compareValues(stepped, getSuccessors(state)[0])).not.toBe(0);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it("written one by one keep the values that can be written, and what they share", () => {
    const shared = createTuple([1, 2]);
    const later = createTuple([5, 6]);
    const broken = createTuple([shared, createTuple([3]), 2.5]);
    const values: Value[] = [
      createTuple([shared]),
      broken,
      createSet([shared, later]),
      createTuple([later, 7]),
    ];
    const encoder = createStateEncoder();
    const kept = encoder.encodeEach(values);
    const read = createStateDecoder(kept.length)(encoder.finish())[0];
    const set = read[1];
    const isShared = (value: Value) =>
      typeof set === "object" && set.kind === "Set" && set.elements.includes(value);
    expect([
      kept,
      read.map(describeValue),
      isShared(toFunction(read[0]).range[0]),
      isShared(toFunction(read[2]).range[0]),
    ]).toEqual([[0, 2, 3], [values[0], values[2], values[3]].map(describeValue), true, true]);
  });

  it("hold a lazy function whose body has effects as the values it already computed", () => {
    const observed: LazyFunctionValue = {
      kind: "LazyFunction",
      domain: createSet([1]),
      apply: () => 0,
      isApplicationObserved: true,
      enumerated: createTuple([5]),
    };
    const read = getRoundTrip([[observed]]);
    expect([read.isEncoded, applyFunction(read.states[0][0], 1)]).toEqual([true, 5]);
  });

  it("leave to the search a value that the worker can't write as it is", () => {
    const pending: LazyFunctionValue = {
      kind: "LazyFunction",
      domain: createSet([1]),
      apply: () => 0,
      isApplicationObserved: true,
    };
    const counted = {
      ...pending,
      enumerated: createTuple([0]),
      costModel: undefined,
    };
    expect([pending, counted].map((value) => getRoundTrip([[1, value]]).isEncoded)).toEqual([
      false,
      false,
    ]);
  });
});

const getStateKey = (state: Value[]) => {
  const fingerprint = new Int32Array(2);
  writeStateFingerprint(state, fingerprint);
  return [getStateHash(state), fingerprint[0], fingerprint[1]] as const;
};

describe("the fingerprints a search shares with its workers", () => {
  it("hold each state the search added, as it grows, and no other state", () => {
    const seen = createSeenFingerprints();
    const keys = [...Array(20_000).keys()].map((index) =>
      getStateKey([index, createTuple([index % 7, "x"])]),
    );
    for (const key of keys) addSeenFingerprint(seen, ...key);
    const unseen = [...Array(2_000).keys()].map((index) =>
      getStateKey([index, createTuple([index % 7, "y"])]),
    );
    expect([
      keys.every((key) => hasSeenFingerprint(seen.slots, ...key)),
      unseen.some((key) => hasSeenFingerprint(seen.slots, ...key)),
      seen.size,
    ]).toEqual([true, false, keys.length]);
  });

  it("hold a fingerprint only with the hash and both words it was added with", () => {
    const seen = createSeenFingerprints();
    addSeenFingerprint(seen, 5, 7, 11);
    expect([
      hasSeenFingerprint(seen.slots, 5, 7, 11),
      hasSeenFingerprint(seen.slots, 6, 7, 11),
      hasSeenFingerprint(seen.slots, 5, 7, 12),
      hasSeenFingerprint(seen.slots, 5, 8, 11),
    ]).toEqual([true, false, false, false]);
  });

  it("keep, in the buffer a worker read before they grew, the states added until then", () => {
    const seen = createSeenFingerprints();
    const keys = [...Array(10_000).keys()].map((index) => getStateKey([index]));
    const firstSlots = seen.slots;
    const grownAt = keys.findIndex((key) => {
      addSeenFingerprint(seen, ...key);
      return seen.slots !== firstSlots;
    });
    expect([
      grownAt > 0,
      keys.slice(0, grownAt).every((key) => hasSeenFingerprint(firstSlots, ...key)),
      hasSeenFingerprint(firstSlots, ...keys[grownAt]),
      hasSeenFingerprint(seen.slots, ...keys[grownAt]),
    ]).toEqual([true, true, false, true]);
  });
});

const getKeptSuccessors = (isRepeatSkipped: boolean) => {
  const seen = createSeenFingerprints();
  addSeenFingerprint(seen, ...getStateKey([createTuple([9, "seen"])]));
  const successors = createSuccessorList(seen.slots, isRepeatSkipped);
  const states: Value[][] = [
    [createTuple([1, "a"])],
    [createTuple([2, "b"])],
    [createTuple([1, "a"])],
    [createTuple([9, "seen"])],
    [createTuple([2, "b"])],
    [createTuple([3, "c"])],
    [createTuple([3936, "c"])],
    [createTuple([5927, "c"])],
  ];
  for (const state of states) successors.add(state);
  return {
    kept: successors.states.map((state) => (state === undefined ? -1 : states.indexOf(state))),
    repeats: successors.repeats,
    keys: Array.from(states.keys(), (position) => [
      successors.hashes[position],
      successors.fingerprints[2 * position],
      successors.fingerprints[2 * position + 1],
    ]),
    expected: states.map(getStateKey),
  };
};

describe("the successors a worker keeps of a state it expands", () => {
  it("are the first with each fingerprint, none that the search has seen, and each one's key", () => {
    const successors = getKeptSuccessors(true);
    expect(successors.kept).toEqual([0, 1, -1, -1, -1, 5, 6, 7]);
    expect(successors.repeats).toEqual([-1, -1, 0, -1, 1, -1, -1, -1]);
    expect(successors.keys).toEqual(successors.expected);
  });

  it("keep a successor whose hash alone repeats an earlier one's", () => {
    const successors = getKeptSuccessors(true);
    const keys = successors.keys;
    expect([keys[7][0] === keys[6][0], keys[7][1] === keys[6][1], successors.kept[7]]).toEqual([
      true,
      false,
      7,
    ]);
  });

  it("are each that the search hasn't seen where the search keeps repeated successors", () => {
    expect(getKeptSuccessors(false).kept).toEqual([0, 1, 2, -1, 4, 5, 6, 7]);
  });
});

describe("the strings a worker ranks once its search has started", () => {
  it("follow its own in the search's order, where its own are the search's first", () => {
    setStringOrder(["a", "b"]);
    expect(extendStringOrder(["a", "b", "c", "d"])).toBe(true);
    expect(getRankedStrings()).toEqual(["a", "b", "c", "d"]);
  });

  it("are none where it ranked a string the search hasn't, or out of the search's order", () => {
    setStringOrder(["a", "c"]);
    expect(extendStringOrder(["a", "b", "c"])).toBe(false);
    expect(getRankedStrings()).toEqual(["a", "c"]);
  });
});

describe("the states a search hands to its workers", () => {
  const addStates = (
    pace: ReturnType<typeof createHandoffPace>,
    now: number,
    states: [waited: number, expanded: number | undefined][],
  ) => {
    for (const state of states) pace.add(now, state[0], state[1]);
  };

  it.each([2, 4])("are none while fewer than %i states wait, where that is the least", (least) => {
    const pace = createHandoffPace(2, least);
    expect([least - 1, least].map((waitingStates) => pace.isDue(0, waitingStates))).toEqual([
      false,
      true,
    ]);
  });

  it("go on while the search waits for less time than the workers need", () => {
    const pace = createHandoffPace(2, 4);
    addStates(pace, 100, [
      [1, 9],
      [5, 9],
      [5, 6],
    ]);
    expect(pace.isDue(100, 4)).toBe(true);
  });

  it("pause for 16 times as long as the search waited in a window that cost it more", () => {
    const pace = createHandoffPace(2, 4);
    addStates(pace, 100, [
      [1, 9],
      [6, 9],
      [4, undefined],
    ]);
    expect([259, 260].map((now) => pace.isDue(now, 4))).toEqual([false, true]);
  });

  it("are measured from a worker's first answer, a window at a time", () => {
    const pace = createHandoffPace(2, 4);
    addStates(pace, 100, [
      [50, undefined],
      [50, undefined],
      [50, 1],
      [9, 1],
    ]);
    expect(pace.isDue(100, 4)).toBe(true);
    addStates(pace, 100, [[1, 1]]);
    expect(pace.isDue(100, 4)).toBe(false);
    addStates(pace, 300, [
      [1, 9],
      [1, 9],
    ]);
    expect(pace.isDue(300, 4)).toBe(true);
  });
});

const WORKERS = join(import.meta.dirname, "../fixtures/typescript/workers");

const getLocatedDump = (value: unknown) =>
  JSON.stringify(value, (_key, item: unknown) =>
    item instanceof TokenLocation
      ? { line: item.line, column: item.column, range: item.range }
      : ArrayBuffer.isView(item)
        ? undefined
        : item,
  );

const checkWorkers = (file: string, args: string[], variables?: NodeJS.ProcessEnv) =>
  spawnSync(
    process.execPath,
    [DIST_CLI, file, "-fp", "1", "-seed", "1", "-noGenerateSpecTE", ...args],
    { cwd: WORKERS, encoding: "utf8", env: { ...process.env, ...variables } },
  );

const getShown = (stdout: string) =>
  stdout
    .split("\n")
    .filter((line) => !/^(?:Running |Starting\.\.\.|Progress\(|Finished in )/.test(line))
    .map((line) => line.replace(/ at \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.$/, "."));

const linkCode = (
  compiled: Awaited<ReturnType<typeof compileTypeScriptFile>>,
  preparedModules: readonly PreparedModule[],
  localFacts?: LocalFacts,
) => {
  const found: LocalFacts[] = [];
  const records: PlainRecord[] = [];
  const code = preparedModules.find((module) => module.name === "ProgramCode")?.module;
  const environment = createEnvironment(parseConfig(compiled.config), {
    source: compiled.source,
    loadModule: compiled.loadModule,
    preparedModules,
    natives,
    onPlainModule: (module, record) => {
      if (module === code) records.push(record());
    },
    localFacts,
    onLocalFacts: (local) => {
      found.push(local);
    },
    print: () => {},
    files: {
      readFile: undefined,
      writeFile: undefined,
      appendFile: undefined,
      makeDirectory: undefined,
    },
  }).environment;
  return { environment, found, records };
};

const getLetEffects = (environment: Environment) => {
  const effects: (number | undefined)[] = [];
  const visit = (expression: Expression) => {
    if (expression.kind === "Let") {
      for (const definition of expression.definitions) {
        effects.push(environment.facts.getLetEffects(definition));
      }
    }
    forEachChild(expression, visit);
  };
  for (const definition of environment.facts.ids.keys()) {
    if (definition.kind === "Operator") visit(definition.body);
  }
  return effects;
};

const getLetOwnerNames = (definitions: readonly Definition[], letOwners: LetOwners | undefined) => {
  const names: string[] = [];
  const visit = (expression: Expression) => {
    if (expression.kind === "Let") {
      for (const definition of expression.definitions) {
        names.push(`${definition.name} in ${String(letOwners?.get(definition)?.name)}`);
      }
    }
    forEachChild(expression, visit);
  };
  for (const definition of definitions) {
    for (const expression of getDefinitionExpressions(definition)) visit(expression);
  }
  return names;
};

describe("a worker's program", () => {
  it("lays out the program's code as the compile did", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
    const written = structuredClone(encodeWorkerModules(compiled.preparedModules)());
    const prepared = readWorkerProgram(written, await getJsTlaRuntime());
    const getCode = (modules: readonly PreparedModule[]) =>
      modules.find((module) => module.name === "ProgramCode");
    expect(written.modules.map((module) => module.kind)).toContain("layout");
    expect(getCode(prepared)?.module).toEqual(getCode(compiled.preparedModules)?.module);
    expect(getCode(prepared)?.checkedLiterals?.size).toBe(
      getCode(compiled.preparedModules)?.checkedLiterals?.size,
    );
  });

  it("lays out the program's code as the compile did after another file compiles", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
    const getProgram = encodeWorkerModules(compiled.preparedModules);
    await compileTypeScriptFile(join(WORKERS, "walk.ts"));
    const prepared = readWorkerProgram(structuredClone(getProgram()), await getJsTlaRuntime());
    const getCode = (modules: readonly PreparedModule[]) =>
      modules.find((module) => module.name === "ProgramCode");
    expect(getCode(prepared)?.module).toEqual(getCode(compiled.preparedModules)?.module);
  });

  it("builds each body of the program's code on its first read, with the facts the compile derived", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "walk.ts"));
    const runtime = await getJsTlaRuntime();
    const getCode = (modules: readonly PreparedModule[]) =>
      modules.find((module) => module.name === "ProgramCode");
    const written = encodeWorkerModules(compiled.preparedModules)();
    const layout = written.modules.find((module) => module.kind === "layout");
    const checked = linkCode(compiled, compiled.preparedModules);
    const workerModules = readWorkerProgram(
      { ...structuredClone(written), plain: checked.records[0] },
      runtime,
    );
    const lazy = getCode(workerModules);
    const eager = getCode(compiled.preparedModules);
    expect(
      lazy?.module.definitions.filter((definition) => getBuiltBody(definition) === undefined)
        .length,
    ).toBe(layout?.kind === "layout" ? layout.shipped.trees.length / 3 : -1);
    const replayed = linkCode(compiled, workerModules, checked.found[0]);
    const dump = getLocatedDump(lazy?.module);
    expect(dump).toBe(getLocatedDump(eager?.module));
    const eagerOwners: LetOwners = new WeakMap();
    for (const definition of eager?.module.definitions ?? [])
      noteLetOwners(definition, eagerOwners);
    const owners = getLetOwnerNames(lazy?.module.definitions ?? [], lazy?.letOwners);
    expect(owners).toEqual(getLetOwnerNames(eager?.module.definitions ?? [], eagerOwners));
    expect(owners.some((owner) => owner.endsWith(" in undefined"))).toBe(false);
    expect([lazy?.hasLetInstances, lazy?.checkedLiterals?.size, lazy?.texts]).toEqual([
      eager?.hasLetInstances,
      eager?.checkedLiterals?.size,
      eager?.texts,
    ]);
    expect(Array.from(replayed.environment.facts.rows)).toEqual(
      Array.from(checked.environment.facts.rows),
    );
    expect(getLetEffects(replayed.environment)).toEqual(getLetEffects(checked.environment));
    const getReadDump = (program: WorkerProgram) =>
      getLocatedDump(getCode(readWorkerProgram(program, runtime))?.module);
    const unshifted = getReadDump(structuredClone(written));
    if (layout?.kind === "layout") layout.shipped.trees[0] += 1;
    expect(getReadDump(structuredClone(written))).not.toBe(unshifted);
  });

  it("reads the compile's code rows in place and keeps no copy of them or of the layout", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
    const written = encodeWorkerModules(compiled.preparedModules)();
    const layout = written.modules.find((module) => module.kind === "layout");
    const prepared = readWorkerProgram(structuredClone(written), await getJsTlaRuntime());
    const code = prepared.find((module) => module.name === "ProgramCode");
    expect(
      layout?.kind === "layout" &&
        [layout.rows.kinds, layout.rows.names, layout.rows.operands].map(
          (rows) => rows.buffer instanceof SharedArrayBuffer,
        ),
    ).toEqual([true, true, true]);
    expect(code?.layout).toBeUndefined();
    expect(() => code?.text).toThrow("A check's worker doesn't hold its program's text.");
  });

  it("starts the spec that the check started, with the values of its startup", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
    const config = parseConfig(compiled.config);
    const settings = { source: compiled.source, loadModule: compiled.loadModule, natives };
    const written = encodeWorkerModules(compiled.preparedModules)();
    const checkEnvironment = createCheckEnvironment(
      config,
      { ...settings, preparedModules: compiled.preparedModules },
      () => {},
    );
    reportStartup(checkEnvironment.specification, config, undefined);
    const strings = getRankedStrings();
    const values = structuredClone(
      encodeWorkerValues(
        compiled.preparedModules,
        checkEnvironment.specification.environment,
        new Set(checkEnvironment.specification.environment.facts.ids.keys()),
      ).values,
    );
    const program = structuredClone(written);
    const prepared = readWorkerProgram(program, await getJsTlaRuntime());
    const worker = createCheckEnvironment(
      config,
      { ...settings, preparedModules: prepared, rankedStrings: strings },
      () => {},
    );
    installWorkerValues(values, prepared, worker.specification.environment);
    reportStartup(worker.specification, config, undefined);
    const getValues = (environment: typeof worker.specification.environment) =>
      [...environment.facts.ids].flatMap((entry) => {
        const value = environment.startupValues[entry[1]];
        return value === undefined ? [] : [[entry[0].name, formatValue(value)]];
      });
    expect(values.valued.length).toBeGreaterThan(0);
    expect(getValues(worker.specification.environment)).toEqual(
      getValues(checkEnvironment.specification.environment),
    );
    expect(getRankedStrings()).toEqual(strings);
  });

  it("posts the words of its startup values once, for every worker to read in place", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
    const config = parseConfig(compiled.config);
    const checkEnvironment = createCheckEnvironment(
      config,
      {
        source: compiled.source,
        loadModule: compiled.loadModule,
        natives,
        preparedModules: compiled.preparedModules,
      },
      () => {},
    );
    reportStartup(checkEnvironment.specification, config, undefined);
    const words = encodeWorkerValues(
      compiled.preparedModules,
      checkEnvironment.specification.environment,
      new Set(checkEnvironment.specification.environment.facts.ids.keys()),
    ).values.values.words;
    const posted = structuredClone(words);
    const first = words[0];
    posted[0] = first + 1;
    expect([words.buffer instanceof SharedArrayBuffer, words[0] === first + 1]).toEqual([
      true,
      true,
    ]);
  });

  it("reads a state that holds the runtime's initial state as the worker's own", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
    const config = parseConfig(compiled.config);
    const settings = { source: compiled.source, loadModule: compiled.loadModule, natives };
    const written = encodeWorkerModules(compiled.preparedModules)();
    const checkEnvironment = createCheckEnvironment(
      config,
      { ...settings, preparedModules: compiled.preparedModules },
      () => {},
    );
    reportStartup(checkEnvironment.specification, config, undefined);
    const strings = getRankedStrings();
    const encoded = encodeWorkerValues(
      compiled.preparedModules,
      checkEnvironment.specification.environment,
      new Set(checkEnvironment.specification.environment.facts.ids.keys()),
    );
    const program = structuredClone(written);
    const prepared = readWorkerProgram(program, await getJsTlaRuntime());
    const worker = createCheckEnvironment(
      config,
      { ...settings, preparedModules: prepared, rankedStrings: strings },
      () => {},
    );
    const environment = worker.specification.environment;
    const seeds = installWorkerValues(structuredClone(encoded.values), prepared, environment);
    const getNamedValues = (inner: typeof environment) =>
      new Map([...inner.facts.ids].map((entry) => [entry[0].name, inner.startupValues[entry[1]]]));
    const searchValue = getNamedValues(checkEnvironment.specification.environment).get(
      "InitialState",
    );
    const workerValue = getNamedValues(environment).get("InitialState");
    const encoder = createStateEncoder();
    expect(
      searchValue !== undefined &&
        encoder.encode([searchValue], createObjectTable(0, encoded.seeds)),
    ).toBe(true);
    const read = createStateDecoder(1)(encoder.finish(), createObjectTable(0, seeds))[0];
    expect([workerValue !== undefined, read[0] === workerValue]).toEqual([true, true]);
  });

  it("sends the startup values that Next and every operator can read, and withholds the others", async () => {
    const expanded = await expandOnWorkerValues(getWorkerReach);
    expect([expanded.withheld, expanded.read()]).toEqual([
      ["ModelStartState", "InitialSet"],
      expanded.expected,
    ]);
  });

  it("keeps the field order of up(2) when the worker fingerprints right(2)", async () => {
    const expanded = await expandOnWorkerValues(getWorkerReach);
    const states: Value[][] = [];
    const printed = expanded.read((state) => states.push(state));
    writeStateFingerprint(states[1], new Int32Array(2));
    expect(formatValue(states[3][0])).toBe(printed[3]);
  });

  it("withholds only a value the check holds, even where Next reads no definition", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
    const config = parseConfig(compiled.config);
    const checkEnvironment = createCheckEnvironment(
      config,
      {
        source: compiled.source,
        loadModule: compiled.loadModule,
        natives,
        preparedModules: compiled.preparedModules,
      },
      () => {},
    );
    const environment = checkEnvironment.specification.environment;
    reportStartup(checkEnvironment.specification, config, undefined);
    const withheld = encodeWorkerValues(
      compiled.preparedModules,
      environment,
      new Set(),
    ).values.deferred.flatMap((key) =>
      key[2] === "withheld" ? [compiled.preparedModules[key[0]].module.definitions[key[1]]] : [],
    );
    const getValue = (definition: Definition) =>
      environment.startupValues[environment.facts.ids.get(definition) ?? -1];
    expect([
      withheld.length > 0,
      getValue(getNamedDefinition(environment, "Init")),
      withheld.filter((definition) => getValue(definition) === undefined),
    ]).toEqual([true, undefined, []]);
  });

  it("stops a worker that reads a value it wasn't sent, naming the value", async () => {
    const expanded = await expandOnWorkerValues(getReachWithout(DROPPED));
    expect(expanded.read).toThrow(new TlaWithheldValueError(DROPPED));
  });

  it("replays the check's plain check of its program, with the names and levels it found", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "walk.ts"));
    const config = parseConfig(compiled.config);
    const written = encodeWorkerModules(compiled.preparedModules)();
    const link = (preparedModules: readonly PreparedModule[]) => {
      const code = preparedModules.find((module) => module.name === "ProgramCode")?.module;
      const levels: (OperatorLevels | undefined)[][] = [];
      const records: PlainRecord[] = [];
      createEnvironment(config, {
        source: compiled.source,
        loadModule: compiled.loadModule,
        preparedModules,
        onModuleLevels: (module, moduleLevels) => {
          if (module.name === "ProgramCode") levels.push(moduleLevels);
        },
        onPlainModule: (module, record) => {
          if (module === code) records.push(record());
        },
        print: () => {},
        files: {
          readFile: undefined,
          writeFile: undefined,
          appendFile: undefined,
          makeDirectory: undefined,
        },
      });
      return { code, levels, records };
    };
    const checked = link(compiled.preparedModules);
    const record = checked.records[0];
    const replayed = link(
      readWorkerProgram({ ...structuredClone(written), plain: record }, await getJsTlaRuntime()),
    );
    expect([checked.records.length, record.count > 0, checked.levels.length]).toEqual([1, true, 1]);
    expect(record.names.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(replayed.records).toEqual([]);
    expect(replayed.code).toEqual(checked.code);
    expect(replayed.levels).toEqual(checked.levels);
  });

  it("gives a worker the local facts the check found, so it reads the facts the check read", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "walk.ts"));
    const written = encodeWorkerModules(compiled.preparedModules)();
    const checked = linkCode(compiled, compiled.preparedModules);
    const found = checked.found;
    const replayed = linkCode(
      compiled,
      readWorkerProgram(
        { ...structuredClone(written), plain: checked.records[0] },
        await getJsTlaRuntime(),
      ),
      found[0],
    );
    const checkedEffects = getLetEffects(checked.environment);
    expect([found.length, found[0].rows.buffer instanceof SharedArrayBuffer]).toEqual([1, true]);
    expect(checkedEffects.some((effects) => effects !== undefined)).toBe(true);
    expect(Array.from(replayed.environment.facts.rows)).toEqual(
      Array.from(checked.environment.facts.rows),
    );
    expect(getLetEffects(replayed.environment)).toEqual(checkedEffects);
  });
});

const expandOnWorkerValues = async (
  getReached: (environment: Environment, next: Expression) => ReadonlySet<Definition>,
) => {
  const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
  const config = parseConfig(compiled.config);
  const settings = { source: compiled.source, loadModule: compiled.loadModule, natives };
  const written = encodeWorkerModules(compiled.preparedModules)();
  const checkEnvironment = createCheckEnvironment(
    config,
    { ...settings, preparedModules: compiled.preparedModules },
    () => {},
  );
  const environment = checkEnvironment.specification.environment;
  reportStartup(checkEnvironment.specification, config, undefined);
  const search = createSearch(
    config,
    environment,
    checkEnvironment,
    undefined,
    checkEnvironment.specification.moduleOperators,
  );
  const init = search.spec.init;
  const next = search.spec.next;
  if (init === undefined || next === undefined) throw new Error("grid.ts has an Init and a Next");
  const state = getInitialStates(init, environment, search.spec.scope)[0];
  const encoded = encodeWorkerValues(
    compiled.preparedModules,
    environment,
    getReached(environment, next),
  );
  const prepared = readWorkerProgram(structuredClone(written), await getJsTlaRuntime());
  const worker = createCheckEnvironment(
    config,
    { ...settings, preparedModules: prepared, rankedStrings: getRankedStrings() },
    () => {},
  );
  const workerEnvironment = worker.specification.environment;
  const seeds = installWorkerValues(structuredClone(encoded.values), prepared, workerEnvironment);
  reportStartup(worker.specification, config, undefined);
  const workerSearch = createSearch(
    config,
    workerEnvironment,
    worker,
    undefined,
    worker.specification.moduleOperators,
  );
  const workerNext = workerSearch.spec.next;
  if (workerNext === undefined) throw new Error("grid.ts has a Next");
  const encoder = createStateEncoder();
  if (!encoder.encode(state, createObjectTable(0, encoded.seeds))) {
    throw new Error("grid.ts writes its initial state");
  }
  const workerState = createStateDecoder(state.length)(
    encoder.finish(),
    createObjectTable(0, seeds),
  )[0];
  const getSuccessors = (
    expanded: Value[],
    action: Expression,
    inner: Environment,
    scope: typeof search.spec.scope,
    onState?: (state: Value[]) => void,
  ) => {
    const found: string[] = [];
    forEachSuccessor(
      action,
      expanded,
      inner,
      (successor) => {
        onState?.(successor.state);
        found.push(successor.state.map((value) => formatValue(value)).join(" "));
        return false;
      },
      scope,
    );
    return found;
  };
  return {
    withheld: encoded.values.deferred.flatMap((key) =>
      key[2] === "withheld" ? [prepared[key[0]].module.definitions[key[1]].name] : [],
    ),
    expected: getSuccessors(state, next, environment, search.spec.scope),
    read: (onState?: (state: Value[]) => void) =>
      getSuccessors(workerState, workerNext, workerEnvironment, workerSearch.spec.scope, onState),
  };
};

const DROPPED = "Units1";

const INTERPRETED_SET_SIZE = 1_000_000;

const getReachWithout = (name: string) => (environment: Environment, next: Expression) => {
  const reached = new Set(getWorkerReach(environment, next));
  reached.delete(getNamedDefinition(environment, name));
  return reached;
};

const getNamedDefinition = (environment: Environment, name: string) => {
  const found = [...environment.facts.ids.keys()].find((definition) => definition.name === name);
  if (found === undefined) throw new Error(`grid.ts defines ${name}`);
  return found;
};

const expandGridState = async (
  isPlainPosted: boolean,
  getReached: (
    environment: Environment,
    next: Expression,
  ) => ReadonlySet<Definition> = getWorkerReach,
  file = "grid.ts",
  awaited: readonly number[] = [-1],
  givenUp = 0,
) => {
  const compiled = await compileTypeScriptFile(join(WORKERS, file));
  const config = parseConfig(compiled.config);
  const laidOut = compiled.preparedModules.find((prepared) => prepared.layout !== undefined);
  const records: (() => PlainRecord)[] = [];
  const facts: LocalFacts[] = [];
  const checkEnvironment = createCheckEnvironment(
    config,
    {
      source: compiled.source,
      loadModule: compiled.loadModule,
      preparedModules: compiled.preparedModules,
      natives,
      onPlainModule: (module, record) => {
        if (module === laidOut?.module) records.push(record);
      },
      onLocalFacts: (local) => {
        facts.push(local);
      },
    },
    () => {},
  );
  const specification = checkEnvironment.specification;
  const environment = specification.environment;
  reportStartup(specification, config, undefined);
  const search = createSearch(
    config,
    environment,
    checkEnvironment,
    undefined,
    specification.moduleOperators,
  );
  const init = search.spec.init;
  const next = search.spec.next;
  if (init === undefined || next === undefined) throw new Error(`${file} has an Init and a Next`);
  const state = getInitialStates(init, environment, search.spec.scope)[0];
  const values = encodeWorkerValues(
    compiled.preparedModules,
    environment,
    getReached(environment, next),
  );
  const control = new Int32Array(new SharedArrayBuffer(4 * getControlLength(1)));
  control[getClaimWord(0)] = -1;
  control[GIVEN_UP] = givenUp;
  const channel = new MessageChannel();
  const supervisor = new Worker(join(DIST_CLI, "../successor-supervisor.js"), {
    workerData: {
      start: {
        source: compiled.source,
        program: { ...encodeWorkerModules(compiled.preparedModules)(), localFacts: facts[0] },
        config,
        settings: {},
        modules: [],
        classes: [],
        strings: getRankedStrings(),
        control,
        window: 16,
        seen: createSeenFingerprints().slots.buffer,
      } satisfies WorkerStart,
      ports: [channel.port2],
      heapLimitMb: 4096,
    },
    transferList: [channel.port2],
  });
  postPlainRecord([channel.port1], isPlainPosted ? records[0] : undefined);
  channel.port1.postMessage({
    isRepeatSkipped: false,
    values: values.values,
    modules: [],
    classes: [],
    strings: getRankedStrings(),
    flags: getValueFlags(),
  } satisfies WorkerStartup);
  const table = createObjectTable(0, values.seeds);
  notify(control, STARTED);
  const messages: (WorkerMessage | undefined)[] = [];
  for (const [index, awaitedIndex] of awaited.entries()) {
    const encoder = createStateEncoder();
    if (encoder.encode(state, table)) addTableObjects(table, encoder.getObjects());
    channel.port1.postMessage({
      first: index,
      epoch: 0,
      states: [encoder.finish()],
      levels: [1],
      strings: [],
      flags: getValueFlags(),
      seen: undefined,
    } satisfies WorkerUpdate);
    control[AWAITED] = awaitedIndex + 1;
    control[PUBLISHED] = index + 1;
    control[LIMIT] = index + 1;
    notify(control, SIGNAL);
    messages.push(
      await Promise.race([
        once(channel.port1, "message").then((event): WorkerMessage => event[0]),
        once(supervisor, "exit").then(() => undefined),
      ]),
    );
  }
  const message = messages[0];
  const result = message?.kind === "expanded" ? message : undefined;
  const status = Atomics.load(control, getStatusWord(0));
  Atomics.store(control, STOPPED, 1);
  notify(control, SIGNAL);
  await supervisor.terminate();
  channel.port1.close();
  for (const text of result?.strings ?? []) rankString(text);
  const expected: Value[][] = [];
  forEachSuccessor(
    next,
    state,
    environment,
    (successor) => {
      expected.push(successor.state);
      return false;
    },
    search.spec.scope,
  );
  const decode = createStateDecoder(environment.variables.length);
  return {
    status,
    withheld: message?.kind === "withheld" ? message.definition : undefined,
    index: result?.index,
    events: result?.events,
    isExpanded: messages.map(
      (received) => received?.kind === "expanded" && received.successors !== undefined,
    ),
    successors: result?.successors?.map(
      (encoded, position) =>
        encoded !== undefined &&
        decode(encoded, table)[0].every((value, variable) =>
          valuesEqual(value, expected[position][variable]),
        ),
    ),
    expected: expected.length,
  };
};

describe("a check on several workers", () => {
  it("reports the states, the violation and its trace that one worker does", () => {
    const one = checkWorkers("grid.ts", ["-workers", "1"]);
    const several = checkWorkers("grid.ts", ["-workers", "2"]);
    expect([several.status, getShown(several.stdout)]).toEqual([one.status, getShown(one.stdout)]);
    expect(getShown(one.stdout)).toEqual(
      expect.arrayContaining([
        "Error: Invariant notCorner is violated.",
        "1322 states generated, 361 distinct states found, 5 states left on queue.",
      ]),
    );
  });

  it("reports the states that one worker does where each state has one path to it", () => {
    const one = checkWorkers("tree.ts", ["-workers", "1"]);
    const several = checkWorkers("tree.ts", ["-workers", "2"]);
    expect([several.status, getShown(several.stdout)]).toEqual([one.status, getShown(one.stdout)]);
    expect(getShown(one.stdout)).toContain(
      "1093 states generated, 1093 distinct states found, 0 states left on queue.",
    );
  });

  it("reports what one worker does where a worker first computes the name of a variable", () => {
    const variables = { FOO: "foo" };
    const one = checkWorkers("environment.ts", ["-workers", "1"], variables);
    const several = checkWorkers("environment.ts", ["-workers", "4"], variables);
    expect([several.status, getShown(several.stdout)]).toEqual([12, getShown(one.stdout)]);
    expect(several.stdout).toContain("Error: Invariant isUnread is violated.");
    expect(several.stdout).toContain('seen = "foo"');
  });

  it("reports what one worker does where a worker first calls a Node library", () => {
    const one = checkWorkers("library.ts", ["-workers", "1"]);
    const several = checkWorkers("library.ts", ["-workers", "2"]);
    expect([several.status, getShown(several.stdout)]).toEqual([12, getShown(one.stdout)]);
    expect(several.stdout).toContain("Error: Invariant isUnseen is violated.");
    expect(several.stdout).toContain('seen = "{ x: 16, y: 15 }"');
  });

  describe("stops at an error that one worker finds before a loop of many rounds", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-workers-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const SPIN = `const spin = (seed: number, rounds: number) => {
  let sum = 0;
  for (let round = 0; round < rounds; round++) sum = (sum * 31 + seed + round) % 1009;
  return sum;
};
`;
    const WALK = `${SPIN}let depth = 0;
let trail = "";
let isBroken = false;
export const breakAtEnd = () => {
  if (depth === 7) isBroken = true;
};
export const spinAtEnd = () => {
  if (depth === 7) trail = \`\${spin(depth, 200_000_000)}\`;
};
export const step = (by: 1 | 2 | 3) => {
  if (depth === 7) return;
  depth += 1;
  trail = \`\${trail}\${by}:\${spin(depth * 3 + by, 600)};\`;
};
`;
    const REPEATED = `let depth = 0;
let place = 0;
let rounds = 0;
let isBroken = false;
const mix = (seed: number) => {
  let sum = 0;
  for (let round = 0; round < 1200; round++) sum = (sum * 31 + seed + round) % 1009;
  return sum;
};
const count = (least: number) => {
  let round = 0;
  while (round < least) round++;
  return round;
};
export const step = (by: 0 | 1 | 2) => {
  if (depth === 7) return;
  depth += 1;
  place = place * 3 + by + (mix(place) > 1009 ? 1 : 0);
};
export const wait = () => {
  if (depth === 7 && place % 240 === 239) rounds = count(2_200_000);
};
export const breakLate = () => {
  if (depth === 7 && place === 1000) isBroken = true;
};
export const isIntact = () => !isBroken;
`;
    const NUMBERS = Array.from({ length: 130 }, (_value, index) => index + 1).join(" | ");
    const getCalls = (broken: string, long: string) => `${SPIN}let total = 0;
export const add = (left: ${NUMBERS}, right: ${NUMBERS}) => {
  if (total === 3 && ${broken}) {
    total = 50;
    return;
  }
  const rest = spin(1, total === 3 && ${long} ? 200_000_000 : 60);
  total = Math.min(total + ((left * right) % 3) + (rest > 1009 ? 1 : 0), 6);
};
export const isSmall = () => total < 50;
`;
    it.each([
      [
        "an invariant, where another action of the state loops",
        ["2", "4"],
        `${WALK}export const isIntact = () => !isBroken;\n`,
        "Error: Invariant isIntact is violated.",
      ],
      [
        "a law, where another action of the state loops",
        ["2", "4"],
        `import { TLA } from "tla";
${WALK}interface Shape {
  isBroken: boolean;
}
export const staysIntact = TLA.always((before: Shape) => before.isBroken || !isBroken);
`,
        "Error: Action property staysIntact is violated.",
      ],
      [
        "an invariant, where a later call with the same first argument loops",
        ["2"],
        getCalls("left === 70 && right === 70", "left === 70 && right === 130"),
        "Error: Invariant isSmall is violated.",
      ],
      [
        "an invariant, where a call with a later first argument loops",
        ["2"],
        getCalls("left === 70 && right === 129", "left === 80 && right === 129"),
        "Error: Invariant isSmall is violated.",
      ],
      [
        "an invariant, after a worker gave up two earlier states",
        ["2"],
        REPEATED,
        "Error: Invariant isIntact is violated.",
      ],
    ])("%s, with %j workers", (_title, workers, text, error) => {
      const file = join(directory, "long-loop.ts");
      writeFileSync(file, text);
      const one = checkWorkers(file, ["-workers", "1"]);
      expect(getShown(one.stdout)).toContain(error);
      for (const count of workers) {
        const several = checkWorkers(file, ["-workers", count]);
        expect([several.status, getShown(several.stdout)]).toEqual([
          one.status,
          getShown(one.stdout),
        ]);
      }
    });
  });

  describe("checks a contract whose assumptions", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-workers-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const UNMET =
      "No call that tla-ts makes meets what rightContract assumes, so a check of it says nothing";

    it.each([
      ["only the calls in one late state meet", "x === 14 && y === 14", 0, "success", undefined],
      ["no call meets", "x > size", 75, "error", UNMET],
    ])(
      "%s as one worker and the library do",
      async (title, assumption, status, libraryStatus, failure) => {
        const file = join(directory, `${title.replaceAll(" ", "-")}.ts`);
        const source = readFileSync(join(WORKERS, "grid.ts"), "utf8").replace(
          "export const notCorner = () => !(x === size && y === size);",
          `TLA.contract(right, ({ exit }) => {
  TLA.assume(${assumption});
  return exit.ok;
});`,
        );
        const written = `import { TLA } from "tla";\n${source}`;
        writeFileSync(file, written);
        const one = checkWorkers(file, ["-workers", "1"]);
        const several = checkWorkers(file, ["-workers", "2"]);
        const shown = getShown(several.stdout);
        expect([several.status, shown]).toEqual([status, getShown(one.stdout)]);
        expect(shown.includes(`Error: ${UNMET}`)).toBe(failure !== undefined);
        expect(await compileAndCheck(written, file)).toMatchObject({
          status: libraryStatus,
          distinctStates: 361,
          failure,
        });
      },
    );
  });

  describe("reads the closures that a step keeps of an earlier state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-workers-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));

    it("and reports the states that one worker does", () => {
      const one = checkWorkers("closures.ts", ["-workers", "1"]);
      const several = checkWorkers("closures.ts", ["-workers", "2"]);
      expect([several.status, getShown(several.stdout)]).toEqual([0, getShown(one.stdout)]);
    });

    it("and reports the violation that Node reaches by the same steps", () => {
      const file = join(directory, "corner.ts");
      writeFileSync(
        file,
        `${readFileSync(join(WORKERS, "closures.ts"), "utf8")}
export const isBelowCorner = () => x + y < 2 * size;
`,
      );
      const one = checkWorkers(file, ["-workers", "1"]);
      const several = checkWorkers(file, ["-workers", "2"]);
      expect([several.status, getShown(several.stdout)]).toEqual([12, getShown(one.stdout)]);
      expect(several.stdout).toContain("Error: Invariant isBelowCorner is violated.");
      const steps = [...several.stdout.matchAll(/^State \d+: <(right|up)\b/gm)];
      const results = runStepsInNode(
        file,
        steps.map((step) => step[1]),
      );
      expect(results.at(-1)).toEqual({ isShort: true, isBelowCorner: false });
    });
  });

  describe("finish where a late state runs a loop that would take minutes", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-workers-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));

    const catchLoop = (wait: string) => `
  try {${wait}
    trail = \`\${mix(depth, 1_000_000_000)}\`;
  } catch {
    isBroken = true;
  } finally {
    last = 1;
  }`;

    it.each([
      ["alone", "", "\n  trail = `${mix(depth, 1_000_000_000)}`;"],
      ["inside a try", "", catchLoop("")],
      ["after an await", "async ", catchLoop("\n    await null;")],
    ])("%s", (title, modifier, loop) => {
      const file = join(directory, `${title.replaceAll(" ", "-")}.ts`);
      writeFileSync(
        file,
        `let depth = 0;
let trail = "";
let last = 0;
let isBroken = false;
const mix = (seed: number, rounds: number) => {
  let total = 0;
  for (let round = 0; round < rounds; round++) total = (total * 31 + seed + round) % 1009;
  return total;
};
export const breakEarly = () => {
  if (depth === 7 && last === 1) isBroken = true;
};
export const runLate = ${modifier}() => {
  if (depth !== 7 || last !== 3) return;${loop}
};
export const step = (by: 1 | 2 | 3) => {
  if (depth === 7) return;
  depth += 1;
  last = by;
  trail = \`\${trail}\${by}:\${mix(depth * 3 + by, 600)};\`;
};
export const isIntact = () => !isBroken;
`,
      );
      const one = checkWorkers(file, ["-workers", "1"]);
      const several = checkWorkers(file, ["-workers", "2"]);
      expect([several.status, getShown(several.stdout)]).toEqual([12, getShown(one.stdout)]);
    });
  });

  it("start once a state waits behind the one the search expands, however many there are", () => {
    const one = checkWorkers("grid.ts", ["-workers", "1"]);
    const several = checkWorkers("grid.ts", ["-workers", "8"], { NODE_DEBUG: "worker" });
    expect([
      several.status,
      getShown(several.stdout),
      several.stderr.match(/created Worker/g)?.length ?? 0,
    ]).toEqual([one.status, getShown(one.stdout), 2]);
  });

  it("never start where no state waits behind the one the search expands", () => {
    const checked = spawnSync(
      process.execPath,
      [DIST_CLI, "still.ts", "-fp", "1", "-seed", "1", "-noGenerateSpecTE", "-workers", "4"],
      { cwd: WORKERS, encoding: "utf8", env: { ...process.env, NODE_DEBUG: "worker" } },
    );
    expect([
      checked.status,
      getShown(checked.stdout).find((line) => line.includes("distinct states found")),
      checked.stderr.match(/created Worker/g)?.length ?? 0,
    ]).toEqual([0, "1 states generated, 1 distinct states found, 0 states left on queue.", 1]);
  });

  it.each([
    ["starts several workers on a model without a note", "grid.ts", 2, false],
    ["notes that a service has one worker", "service", 1, true],
  ])("%s", (_title, file, threads, isNoted) => {
    const stderr = checkWorkers(file, ["-workers", "4"], { NODE_DEBUG: "worker" }).stderr;
    expect([
      stderr.match(/created Worker/g)?.length ?? 0,
      stderr.includes(
        "Warning: tla-ts checks this model with one worker, as its workers can't share this search.\n",
      ),
    ]).toEqual([threads, isNoted]);
  });

  it("all start when the check launches them, before a worker has paid for its states", async () => {
    const compiled = await compileTypeScriptFile(join(WORKERS, "grid.ts"));
    const count = 4;
    const control = new Int32Array(new SharedArrayBuffer(4 * (getClaimWord(count - 1) + 1)));
    control[STOPPED] = 1;
    control[STARTED] = 1;
    const channels = Array.from({ length: count }, () => new MessageChannel());
    for (const channel of channels) channel.port1.postMessage(undefined);
    const supervisor = new Worker(join(DIST_CLI, "../successor-supervisor.js"), {
      workerData: {
        start: {
          source: compiled.source,
          program: encodeWorkerModules(compiled.preparedModules)(),
          config: parseConfig(compiled.config),
          settings: {},
          modules: [],
          classes: [],
          strings: getRankedStrings(),
          control,
          window: 16 * count,
          seen: createSeenFingerprints().slots.buffer,
        } satisfies WorkerStart,
        ports: channels.map((channel) => channel.port2),
        heapLimitMb: 4096,
      },
      transferList: channels.map((channel) => channel.port2),
    });
    await once(supervisor, "exit");
    for (const channel of channels) channel.port1.close();
    expect(
      Array.from({ length: count }, (_value, worker) =>
        Atomics.load(control, getStatusWord(worker)),
      ),
    ).toEqual(Array(count).fill(WORKER_GONE));
  });

  it("expand a state with the plain record the search posts after their launch", async () => {
    expect(await expandGridState(true)).toEqual({
      status: WORKER_READY,
      index: 0,
      events: undefined,
      isExpanded: [true],
      successors: [true, true, true, true],
      expected: 4,
    });
  });

  it("send the notes of a state's calls with its successors", async () => {
    const expanded = await expandGridState(true, getWorkerReach, "notes.ts");
    expect(expanded.events).toEqual(["task wake", "throw read"]);
    expect(expanded.successors).toEqual([true]);
  });

  it.each([
    [
      "finish a long loop in a state that the search doesn't wait for",
      { file: "long-loop.ts", awaited: [1], givenUp: 0 },
      [true],
    ],
    [
      "give up a long loop twice where the search waits for it, after twice the steps the second time",
      { file: "long-loop.ts", awaited: [0, 1, 2], givenUp: 0 },
      [false, false, true],
    ],
    [
      "finish a long loop after other workers gave up two states",
      { file: "long-loop.ts", awaited: [0], givenUp: 2 },
      [true],
    ],
    [
      "finish a long loop before the first successor, where the search would run it too",
      { file: "long-loop-first.ts", awaited: [0], givenUp: 0 },
      [true],
    ],
  ])("%s", async (_title, run, isExpanded) => {
    const expanded = await expandGridState(
      true,
      getWorkerReach,
      run.file,
      run.awaited,
      run.givenUp,
    );
    expect([expanded.status, expanded.isExpanded]).toEqual([WORKER_READY, isExpanded]);
  });

  it("have a state expanded again only where the search hasn't reported one of its notes", () => {
    const noted = [
      undefined,
      ["throw read"],
      ["throw read", "task wake"],
      ["task wake"],
      ["throw read"],
    ];
    const control = new Int32Array(new SharedArrayBuffer(4 * getControlLength(1)));
    control[CLAIM] = noted.length;
    const channel = new MessageChannel();
    const reportedEvents = new Set(["throw read"]);
    const workers = startSuccessorWorkers(
      {
        control,
        window: 16,
        seen: createSeenFingerprints(),
        ports: [channel.port1],
        receive: receiveMessageOnPort,
        stop: () => {},
      },
      { objects: [], numbers: new Map() },
      noted.map((_events, index) => [index]),
      noted.map(() => 1),
      0,
      1,
      reportedEvents,
      () => undefined,
    );
    for (const [index, events] of noted.entries()) {
      channel.port2.postMessage({
        kind: "expanded",
        index,
        epoch: 0,
        expansionTime: 1,
        successors: [],
        hashes: undefined,
        fingerprints: undefined,
        actions: [],
        strings: [],
        marks: [],
        flags: getValueFlags(),
        events,
      } satisfies WorkerMessage);
    }
    const expandedAgain: number[] = [];
    for (const [index, events] of noted.entries()) {
      if (workers.take(index) !== undefined) continue;
      expandedAgain.push(index);
      for (const event of events ?? []) reportedEvents.add(event);
    }
    channel.port1.close();
    expect(expandedAgain).toEqual([2]);
  });

  it("count no event of a call that ran without notes as reported", () => {
    const runtime = createRuntime(false);
    const notes: string[] = [];
    runtime.onTaskLeft = (binding) => notes.push(binding);
    const wait = () => {
      runtime.leftTask = "timer";
      reportLeftTask(runtime, "wait", [1]);
    };
    runtime.runWithoutNotes(wait);
    expect([notes, runtime.reportedEvents]).toEqual([[], new Set()]);
    wait();
    expect([notes, runtime.reportedEvents]).toEqual([["wait"], new Set(["task wait"])]);
  });

  const createEmptyResult = (index: number) =>
    ({
      kind: "expanded",
      index,
      epoch: 0,
      expansionTime: 1,
      successors: [],
      hashes: undefined,
      fingerprints: undefined,
      actions: [],
      strings: [],
      marks: [],
      flags: getValueFlags(),
      events: undefined,
    }) satisfies WorkerMessage;

  const expandToOne = (state: Value[]): StateExpansion => {
    const successors = createSuccessorList(new Int32Array(2), false);
    successors.add([Number(state[0]) + 10]);
    return {
      successors,
      actions: [undefined],
      strings: [],
      marks: [0],
      flags: getValueFlags(),
      events: undefined,
      expansionTime: 1,
      end: "finished",
      isKept: true,
    };
  };

  const startOneWorker = (
    control: Int32Array,
    port: MessagePort,
    states: Value[][],
    expandHere: (
      state: Value[],
      level: number,
      shouldLeave: (steps: number) => boolean,
    ) => StateExpansion | undefined,
  ) =>
    startSuccessorWorkers(
      {
        control,
        window: 16,
        seen: createSeenFingerprints(),
        ports: [port],
        receive: receiveMessageOnPort,
        stop: () => {},
      },
      { objects: [], numbers: new Map() },
      states,
      [1, 1, 1, 1, 1],
      0,
      1,
      new Set(),
      expandHere,
    );

  it("leave out the states that the search expands from the far end while it waits", () => {
    const control = new Int32Array(new SharedArrayBuffer(4 * getControlLength(1)));
    const channel = new MessageChannel();
    const sendResult = (index: number) => {
      channel.port2.postMessage(createEmptyResult(index));
      notify(control, RESULTS);
    };
    const states = [[0], [1], [2], [3]];
    const expandedHere: Value[] = [];
    const awaited: number[] = [];
    const workers = startOneWorker(control, channel.port1, states, (state) => {
      expandedHere.push(state[0]);
      awaited.push(control[AWAITED] - 1);
      if (expandedHere.length === 2) sendResult(0);
      return expandToOne(state);
    });
    control[CLAIM] = 1;
    control[getClaimWord(0)] = 0;
    const taken: Value[][] = [];
    const take = (index: number) =>
      workers.take(index)?.(
        (successor) => {
          taken.push(successor.state);
          return false;
        },
        () => {},
      );
    const counts = [take(0)];
    const claimed = [claimState(control, 16, 0)];
    states.push([4]);
    sendResult(1);
    counts.push(take(1));
    claimed.push(claimState(control, 16, 0));
    counts.push(take(2), take(3));
    channel.port1.close();
    expect({ expandedHere, awaited, claimed, counts, taken }).toEqual({
      expandedHere: [3, 2],
      awaited: [0, 0],
      claimed: [1, 4],
      counts: [0, 0, 1, 1],
      taken: [[12], [13]],
    });
  });

  it.each([
    [
      "sends its result",
      (control: Int32Array, port: MessagePort) => {
        port.postMessage(createEmptyResult(0));
        control[getClaimWord(0)] = -1;
      },
    ],
    [
      "ends without one",
      (control: Int32Array) => {
        control[getStatusWord(0)] = WORKER_GONE;
      },
    ],
  ])(
    "make the search leave a long state it expands early once the worker it waits for %s",
    (_title, answer) => {
      const control = new Int32Array(new SharedArrayBuffer(4 * getControlLength(1)));
      const channel = new MessageChannel();
      const left: boolean[] = [];
      const expandedHere: Value[] = [];
      const states = [[0], [1], [2], [3]];
      const workers = startOneWorker(
        control,
        channel.port1,
        states,
        (state, _level, shouldLeave) => {
          expandedHere.push(state[0]);
          left.push(shouldLeave(2 ** 20));
          answer(control, channel.port2);
          left.push(shouldLeave(2 ** 20 - 1), shouldLeave(2 ** 20));
          return { ...expandToOne(state), end: "left", isKept: false };
        },
      );
      control[CLAIM] = 1;
      control[getClaimWord(0)] = 0;
      workers.take(0);
      const isTaken = workers.take(3) !== undefined;
      channel.port1.close();
      expect({ left, expandedHere, isTaken }).toEqual({
        left: [false, false, true],
        expandedHere: [3],
        isTaken: false,
      });
    },
  );

  it("wait for a result without expanding states once one holds a set that can't be sent", async () => {
    const control = new Int32Array(new SharedArrayBuffer(4 * getControlLength(1)));
    const channel = new MessageChannel();
    const expandedHere: Value[] = [];
    const states: Value[][] = [
      [0],
      [{ kind: "Subset", base: createSet([1, 2]), cost: undefined }],
      [2],
      [3],
    ];
    const workers = startOneWorker(control, channel.port1, states, (state) => {
      expandedHere.push(state[0]);
      return expandToOne(state);
    });
    control[CLAIM] = 1;
    control[getClaimWord(0)] = 0;
    const sender = new Worker(
      `const { workerData } = require("node:worker_threads");
      workerData.port.postMessage(workerData.result);
      Atomics.add(workerData.control, ${RESULTS}, 1);
      Atomics.notify(workerData.control, ${RESULTS});`,
      {
        eval: true,
        workerData: { control, port: channel.port2, result: createEmptyResult(0) },
        transferList: [channel.port2],
      },
    );
    const visit = workers.take(0);
    channel.port1.close();
    await sender.terminate();
    expect([visit === undefined, expandedHere]).toEqual([false, []]);
  });

  it("stop at a value a worker reads and wasn't sent, and post its name to the search", async () => {
    expect((await expandGridState(true, getReachWithout(DROPPED))).withheld).toBe(DROPPED);
  });

  it("start with the check's heap budget", async () => {
    const budgets: (number | undefined)[] = [];
    await check({
      source: "---- MODULE Still ----\nVARIABLE x\nInit == x \\in {0, 1, 2}\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      getWorkerProgram: encodeWorkerModules([]),
      workers: 2,
      maxSetSize: INTERPRETED_SET_SIZE,
      maxHeapObjects: 1200,
      successorWorkers: {
        launch: (start) => {
          budgets.push(start.settings.maxHeapObjects);
          return undefined;
        },
        encodeValues: successorWorkerLauncher.encodeValues,
      },
    });
    expect(budgets).toEqual([1200]);
  });

  it("fail the check with the name of a value one of them read and wasn't sent, before TLC reports a failure", async () => {
    const written: string[] = [];
    let takenCount = 0;
    const checked = check({
      source:
        '---- MODULE Withheld ----\nEXTENDS Json, TLC\nVARIABLE x\nInit == x \\in {0, 1, 2}\nNext == x\' = x\nReported == JsonSerialize("reported.json", <<TLCGet("level")>>)\n====',
      config: "INIT Init\nNEXT Next\nPOSTCONDITION Reported",
      getWorkerProgram: encodeWorkerModules([]),
      workers: 2,
      maxSetSize: INTERPRETED_SET_SIZE,
      successorWorkers: {
        launch: () => ({
          start: () => ({
            take: () => {
              takenCount++;
              throw new TlaWithheldValueError(DROPPED);
            },
            addSeen: () => {},
            stop: () => {},
          }),
          stop: () => {},
        }),
        encodeValues: successorWorkerLauncher.encodeValues,
      },
      writeFile: (path) => written.push(path),
    });
    await expect(checked).rejects.toThrow(new TlaWithheldValueError(DROPPED));
    expect([takenCount, written]).toEqual([1, []]);
  });

  it("stop rather than check the program's code again where the search posts no plain record", async () => {
    expect(await expandGridState(false)).toEqual({
      status: WORKER_GONE,
      index: undefined,
      isExpanded: [false],
      successors: undefined,
      expected: 4,
    });
  });

  it.each([
    ["never start by default where the search ends in less time than its spec took to load", 4, 0],
    ["start by default once the search has run for as long as its spec took to load", 400, 1],
  ])("%s", async (_title, last, launches) => {
    let launchCount = 0;
    let now = 0;
    const result = await checkWithClock(
      {
        source: `---- MODULE Counters ----
EXTENDS Integers, TLC
VARIABLES x, y
ASSUME PrintT("loading")
Init == x = 0 /\\ y = 0
Next == \\/ x < ${last} /\\ x' = x + 1 /\\ y' = y
        \\/ y < 1 /\\ y' = y + 1 /\\ x' = x
====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        onPrint: () => {
          now += 1000;
        },
        getWorkerProgram: encodeWorkerModules([]),
        maxSetSize: INTERPRETED_SET_SIZE,
        workers: 2,
        shouldDeferWorkers: true,
        successorWorkers: {
          launch: () => {
            launchCount++;
            return undefined;
          },
          encodeValues: successorWorkerLauncher.encodeValues,
        },
      },
      { now: () => (now += 10) },
    );
    expect([result.status, result.distinctStates, launchCount]).toEqual([
      "success",
      2 * (last + 1),
      launches,
    ]);
  });

  it("is the default only for a large program", () => {
    expect(checkWorkers("grid.ts", []).stdout).toContain(" with 1 worker on ");
  });
});
