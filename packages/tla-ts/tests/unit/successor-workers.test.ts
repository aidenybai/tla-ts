import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { makeRecord } from "../../src/js-tla-canonical";
import { createStateDecoder, createStateEncoder } from "../../src/transfer";
import { DIST_CLI } from "./cli-harness";
import {
  CanonicalPage,
  createModelValue,
  createRecord,
  createSet,
  createSortedFunction,
  createTuple,
  createWrittenRecord,
  formatValue,
  type FunctionValue,
  getDomainInterval,
  getFunctionDomain,
  type LazyFunctionValue,
  type Value,
} from "../../src/values";

// What another thread could tell of a value: its kind, class, flags, hash, fingerprint and written
// order, a page's tables and the records it has made, and the same of what it holds.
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

// A trip of states from one thread to another: the writer's base is the objects of the state it
// read last, by their numbers, and the reader's the objects of the state it wrote, as a worker's and
// the search's are.
const getRoundTrip = (
  states: Value[][],
  base?: ReadonlyMap<object, number>,
  readBase?: object[],
) => {
  const encoder = createStateEncoder();
  const isEncoded = states.every((state) => encoder.encode(state, base));
  const objectLists: object[][] = [];
  const read = createStateDecoder(states[0].length)(encoder.finish(), readBase, objectLists);
  return { isEncoded, states: read, objects: encoder.getObjects(), objectLists };
};

const createPage = () => {
  const records = [createRecord([["a", 1]]), createRecord([["a", 2]])];
  const page = new CanonicalPage(
    Int32Array.from([0, 1, 2]),
    [undefined, undefined],
    [undefined, undefined],
    records,
    [undefined, records[1]],
    Int32Array.from([7, 8]),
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
    // The worker holds its own copy of the state, of which the successor keeps all but one value.
    const trip = getRoundTrip([parent]);
    const copy = trip.states[0];
    const numbers = new Map(trip.objectLists[0].map((object, number) => [object, number]));
    const kept = toFunction(copy[1]).range;
    const successor = [copy[0], createTuple([kept[0], "changed", ...kept.slice(2)]), copy[2]];
    const read = getRoundTrip([successor], numbers, trip.objects).states[0];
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

  it("leave to the search a value that the worker can't write as it is", () => {
    const observed: LazyFunctionValue = {
      kind: "LazyFunction",
      domain: createSet([1]),
      apply: () => 0,
      isApplicationObserved: true,
      enumerated: createTuple([0]),
    };
    expect(getRoundTrip([[1, observed]]).isEncoded).toBe(false);
  });
});

const WORKERS = join(import.meta.dirname, "../fixtures/typescript/workers");

const checkGrid = (args: string[]) =>
  spawnSync(
    process.execPath,
    [DIST_CLI, "grid.ts", "-fp", "1", "-seed", "1", "-noGenerateSpecTE", ...args],
    { cwd: WORKERS, encoding: "utf8" },
  );

// A check's output but what differs from run to run: the banner, with the workers and the process,
// the times, and the progress, which the search reports by the clock.
const getShown = (stdout: string) =>
  stdout
    .split("\n")
    .filter((line) => !/^(?:Running |Starting\.\.\.|Progress\(|Finished in )/.test(line))
    .map((line) => line.replace(/ at \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.$/, "."));

describe("a check on several workers", () => {
  it("reports the states, the violation and its trace that one worker does", () => {
    const one = checkGrid(["-workers", "1"]);
    const several = checkGrid(["-workers", "2"]);
    expect([several.status, getShown(several.stdout)]).toEqual([one.status, getShown(one.stdout)]);
    expect(getShown(one.stdout)).toEqual(
      expect.arrayContaining([
        "Error: Invariant notCorner is violated.",
        "1322 states generated, 361 distinct states found, 5 states left on queue.",
      ]),
    );
  }, 300_000);

  it("is the default only for a large program, whose workers start before its search ends", () => {
    expect(checkGrid([]).stdout).toContain(" with 1 worker on ");
  }, 120_000);
});
