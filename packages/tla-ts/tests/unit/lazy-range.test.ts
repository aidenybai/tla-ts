import { describe, expect, it } from "vite-plus/test";
import {
  CanonicalPage,
  copySequence,
  createCanonicalizer,
  createRecord,
  createSet,
  createTuple,
  createWrittenRecord,
  finishLazyRange,
  formatValue,
  getPageRecord,
  getValueFingerprint,
  KeptValues,
  LazyRangeFunction,
  markNormalized,
  normalizeDeeply,
  setFunctionValue,
  stringToUnits,
  TextUnits,
  truncatePage,
  valuesEqual,
  VALUE_LAZY_RANGE,
  writePageRecords,
  type FunctionValue,
  type Value,
} from "../../src/values";
import {
  attachWalkLogs,
  canonicalizeWithWalkLog,
  createCanonicalOut,
  isCheckKept,
} from "../../src/js-tla-canonical";

const buildRecord = () =>
  createRecord([
    [
      "props",
      createWrittenRecord(
        ["configurable", "get", "value"],
        [2, 1, 0],
        [1, 2, createTuple([3])],
        ["value", "get", "configurable"],
      ),
    ],
    ["class", "ordinary"],
  ]);

class LazyRecord implements FunctionValue {
  readonly kind = "Function";
  domain: Value[];
  hash = 0;
  fingerprint = 0;
  writtenKeys: Value[] | undefined;
  functionClass: FunctionValue["functionClass"] = "record";
  shape = 0;
  flags = VALUE_LAZY_RANGE;
  fpCache = 0;
  builds = 0;
  made: FunctionValue | undefined = undefined;

  constructor() {
    const shown = buildRecord();
    this.domain = shown.domain;
    this.writtenKeys = shown.writtenKeys;
  }

  get range(): Value[] {
    if (this.made === undefined) {
      this.builds++;
      this.made = buildRecord();
      finishLazyRange(this, this.made);
    }
    return this.made.range;
  }
}

describe("normalizes a function whose range a getter builds", () => {
  it("builds nothing to normalize it", () => {
    const lazy = new LazyRecord();
    normalizeDeeply(createTuple([lazy]));
    expect(lazy.builds).toBe(0);
  });

  it("builds the form that normalizing the built range eagerly makes", () => {
    const eager = buildRecord();
    normalizeDeeply(createTuple([eager]));
    const lazy = new LazyRecord();
    normalizeDeeply(createTuple([lazy]));
    expect(formatValue(lazy)).toBe(formatValue(eager));
    expect(formatValue(lazy)).not.toBe(formatValue(buildRecord()));
    expect(getValueFingerprint(lazy)).toBe(getValueFingerprint(eager));
    expect(lazy.builds).toBe(1);
  });
});

const buildDescriptor = () =>
  createWrittenRecord(
    ["configurable", "value"],
    [1, 0],
    [createTuple([3]), true],
    ["value", "configurable"],
  );

const buildSharingRecord = (descriptor: Value) =>
  createRecord([
    ["props", createRecord([["x", descriptor]])],
    ["class", "ordinary"],
  ]);

class SharingRecord extends LazyRangeFunction implements FunctionValue {
  readonly kind = "Function";
  domain: Value[];
  hash = 0;
  fingerprint = 0;
  writtenKeys: Value[] | undefined;
  functionClass: FunctionValue["functionClass"] = "record";
  shape = 0;
  flags = VALUE_LAZY_RANGE;
  fpCache = 0;
  builds = 0;
  made: FunctionValue | undefined = undefined;
  readonly descriptor: Value;

  constructor(descriptor: Value) {
    super();
    const shown = buildSharingRecord(descriptor);
    this.domain = shown.domain;
    this.writtenKeys = shown.writtenKeys;
    this.descriptor = descriptor;
  }

  get range(): Value[] {
    if (this.made === undefined) {
      this.builds++;
      this.made = buildSharingRecord(this.descriptor);
      finishLazyRange(this, this.made);
    }
    return this.made.range;
  }

  getSharedParts() {
    return { keys: [], items: [this.descriptor] };
  }
}

describe("marks a function whose range a getter builds", () => {
  it("builds nothing to mark it, and marks the values it shares", () => {
    const descriptor = buildDescriptor();
    const lazy = new SharingRecord(descriptor);
    markNormalized(createTuple([lazy]));
    expect(lazy.builds).toBe(0);
    expect(formatValue(descriptor)).not.toBe(formatValue(buildDescriptor()));
  });

  it("builds the form that marking the built range eagerly makes", () => {
    const eager = buildSharingRecord(buildDescriptor());
    normalizeDeeply(createTuple([eager]));
    markNormalized(createTuple([eager]));
    const descriptor = buildDescriptor();
    const lazy = new SharingRecord(descriptor);
    normalizeDeeply(createTuple([lazy]));
    markNormalized(createTuple([lazy]));
    expect(formatValue(descriptor)).not.toBe(formatValue(buildDescriptor()));
    expect(lazy.builds).toBe(0);
    expect(formatValue(lazy)).toBe(formatValue(eager));
    expect(getValueFingerprint(lazy)).toBe(getValueFingerprint(eager));
    expect(lazy.builds).toBe(1);
  });
});

it("reads a full copy of long text without expanding the source", () => {
  const source = stringToUnits(`${"a".repeat(1024)}😀`);
  const copy = copySequence(source);
  for (const sequence of [source, copy]) {
    expect(sequence).toBeInstanceOf(TextUnits);
    expect(Object.getOwnPropertyDescriptor(sequence, "domain")?.get).toBeDefined();
    expect(Object.getOwnPropertyDescriptor(sequence, "range")?.get).toBeDefined();
  }
  expect(copy.range.slice(-2)).toEqual([0xd83d, 0xde00]);
  expect(Object.getOwnPropertyDescriptor(copy, "range")?.get).toBeUndefined();
  expect(Object.getOwnPropertyDescriptor(source, "range")?.get).toBeDefined();
});

it("checks the new contents when EXCEPT replaces a scalar with a record", () => {
  const source = createTuple([2, 4]);
  const saved = copySequence(source);
  expect(saved.range).toBe(source.range);
  const original = buildRecord();
  const changed = setFunctionValue(source, 0, original);
  const copy = copySequence(changed);
  const canonicalize = createCanonicalizer();
  const stored = buildRecord();
  canonicalize([stored]);
  canonicalize([changed]);
  expect(changed.range[0]).toBe(stored);
  expect(copy.range[0]).toBe(original);
  expect(saved.range).toEqual([2, 4]);
});

it("keeps the source record when a full sequence copy is canonicalized", () => {
  const canonicalize = createCanonicalizer();
  const stored = buildRecord();
  canonicalize([stored]);
  const original = buildRecord();
  const source = createTuple([original]);
  const copy = copySequence(source);
  canonicalize([copy]);
  expect(copy.range[0]).toBe(stored);
  expect(source.range[0]).toBe(original);
});

describe("normalizes a page whose records it builds on demand", () => {
  const createPage = () => {
    let builds = 0;
    const page = new CanonicalPage(
      new Int32Array(0),
      [],
      [],
      [],
      [buildRecord(), undefined, undefined],
      new Int32Array(3),
      new Int32Array(3),
      0,
      () => {
        builds++;
        return buildRecord();
      },
      undefined,
    );
    return { page, getBuilds: () => builds };
  };

  it("builds no record to normalize it", () => {
    const made = createPage();
    normalizeDeeply(createTuple([made.page]));
    expect(made.getBuilds()).toBe(0);
  });

  it("builds each record in the form that normalizing the page eagerly makes", () => {
    const eager = createPage();
    const eagerRange = eager.page.range;
    normalizeDeeply(createTuple([eager.page]));
    const lazy = createPage();
    normalizeDeeply(createTuple([lazy.page]));
    expect(formatValue(getPageRecord(lazy.page, 1))).toBe(formatValue(eagerRange[1]));
    expect(formatValue(truncatePage(lazy.page, 3).range[2])).toBe(formatValue(eagerRange[2]));
    expect(formatValue(lazy.page.range[0])).toBe(formatValue(eagerRange[0]));
    expect(formatValue(eagerRange[1])).not.toBe(formatValue(buildRecord()));
    expect(lazy.getBuilds()).toBe(2);
  });
});

describe("shares a record that a stored page builds later", () => {
  const createPage = (value: number) =>
    new CanonicalPage(
      new Int32Array(0),
      [],
      [],
      [],
      [undefined],
      Int32Array.from([value]),
      new Int32Array(1),
      0,
      () => createRecord([["count", value]]),
      undefined,
    );

  it("gives the page the copy that the check already keeps", () => {
    const canonicalize = createCanonicalizer();
    const stored = createRecord([["count", 1]]);
    const page = createPage(1);
    canonicalize([stored]);
    canonicalize([page]);
    expect(getPageRecord(page, 0)).toBe(stored);
  });

  it("keeps a record that differs from every stored one", () => {
    const canonicalize = createCanonicalizer();
    const page = createPage(2);
    canonicalize([createRecord([["count", 1]])]);
    canonicalize([page]);
    expect(formatValue(getPageRecord(page, 0))).toBe("[count |-> 2]");
  });

  it("builds its own record where the page is normalized, which changes how a record prints", () => {
    const canonicalize = createCanonicalizer();
    const stored = createRecord([["count", 1]]);
    const page = createPage(1);
    canonicalize([stored]);
    canonicalize([page]);
    normalizeDeeply(createTuple([page]));
    expect(getPageRecord(page, 0)).not.toBe(stored);
  });

  it("gives the state that a walk log holds the same copies as the stored state", () => {
    const canonicalize = createCanonicalizer();
    const stored = createRecord([["count", 1]]);
    const objs = createRecord([["count", 1]]);
    const out = createCanonicalOut(new Int32Array(4), new Int32Array(0), new Int32Array(0));
    const createState = (time: number) =>
      createRecord([
        ["time", time],
        ["objs", objs],
        ["out", out],
      ]);
    const walked = createState(5);
    const stepped = createState(0);
    attachWalkLogs([walked]);
    canonicalize([stored]);
    canonicalizeWithWalkLog([stepped], canonicalize);
    expect(stepped.range).toContain(stored);
    expect(walked.range).toContain(stored);
    expect(walked.range).toContain(5);
  });

  it("holds no stored value once the check ends", () => {
    const kept = new KeptValues();
    const canonicalize = createCanonicalizer(false, kept);
    const stored = createRecord([["count", 1]]);
    const page = createPage(1);
    canonicalize([stored]);
    canonicalize([page]);
    kept.release();
    expect(getPageRecord(page, 0)).not.toBe(stored);
    expect(formatValue(getPageRecord(page, 0))).toBe(formatValue(stored));
  });
});

describe("compares two heaps by the hashes of their pages first", () => {
  const createHeap = (counts: Value[], pageHashes: number[]) => {
    let builds = 0;
    const pages = counts.map(
      (count, index) =>
        new CanonicalPage(
          new Int32Array(0),
          [],
          [],
          [createTuple([count])],
          [undefined],
          new Int32Array(1),
          new Int32Array(1),
          pageHashes[index],
          () => {
            builds++;
            return createRecord([["count", count]]);
          },
          undefined,
        ),
    );
    return { heap: createTuple(pages), getBuilds: () => builds };
  };

  it("builds no record of an equal page where a later page differs", () => {
    const left = createHeap([1, 2], [1, 2]);
    const right = createHeap([1, 3], [1, 3]);
    expect(valuesEqual(left.heap, right.heap)).toBe(false);
    expect([left.getBuilds(), right.getBuilds()]).toEqual([0, 0]);
  });

  it.each([
    [
      [1, 2],
      [1, 2],
    ],
    [
      [0, 0],
      [0, 0],
    ],
    [
      [1, 2],
      [1, 0],
    ],
    [
      [1, 2],
      [0, 2],
    ],
  ])("finds equal heaps equal with the page hashes %j and %j", (left, right) => {
    const heap = createHeap([1, 2], left).heap;
    expect(valuesEqual(heap, createHeap([1, 2], right).heap)).toBe(true);
    expect(valuesEqual(heap, createHeap([1, 3], [right[0], 0]).heap)).toBe(false);
  });

  it("still fails on values that TLC can't compare in a page without a hash", () => {
    const left = createHeap([1, 2], [0, 2]);
    const right = createHeap(["one", 3], [0, 3]);
    expect(() => valuesEqual(left.heap, right.heap)).toThrow("Attempted to");
  });

  it.each([true, false])("sorts heaps by their records, with page hashes: %s", (isHashed) => {
    const heaps = [3, 1, 2].map(
      (count) => createHeap([1, count], isHashed ? [1, 10 - count] : [0, 0]).heap,
    );
    const sorted = createSet(heaps).elements;
    expect(sorted.map((heap) => heaps.findIndex((item) => item === heap))).toEqual([1, 2, 0]);
  });
});

describe("tests whether a call kept the objects of two stored pages", () => {
  const createObject = (size: number) =>
    createRecord([
      ["class", "object"],
      ["size", size],
    ]);
  const createPage = (sizes: number[]) => {
    const records = sizes.map(createObject);
    return new CanonicalPage(
      new Int32Array(0),
      [],
      [],
      records,
      records,
      new Int32Array(sizes.length),
      new Int32Array(sizes.length),
      0,
      (_page, slot) => records[slot],
      undefined,
    );
  };
  const createState = (page: CanonicalPage, mark: number) =>
    createRecord([
      [
        "envs",
        createRecord([
          ["pages", createTuple([])],
          ["size", 0],
        ]),
      ],
      [
        "objs",
        createRecord([
          ["pages", createTuple([page])],
          ["size", page.records.length],
        ]),
      ],
      [
        "writeMark",
        createRecord([
          ["environments", 0],
          ["objects", mark],
        ]),
      ],
    ]);
  const isKept = (before: CanonicalPage, after: CanonicalPage, mark: number) =>
    isCheckKept(createState(before, mark), createState(after, mark));

  it("finds a change between pages with different origins that wrote no slot", () => {
    expect(isKept(createPage([1, 2, 3]), createPage([1, 9, 3]), 3)).toBe(false);
    expect(isKept(createPage([1, 2, 3]), createPage([1, 2, 3]), 3)).toBe(true);
  });

  it.each([
    ["no slot", (page: CanonicalPage) => page],
    ["another slot", (page: CanonicalPage) => writePageRecords(page, [0], [createObject(1)])],
  ])(
    "finds a change that only the earlier page wrote, where the later one wrote %s",
    (_title, write) => {
      const origin = createPage([1, 2, 3]);
      const before = writePageRecords(origin, [1], [createObject(9)]);
      expect(isKept(before, write(origin), 2)).toBe(false);
      expect(isKept(before, write(origin), 1)).toBe(true);
    },
  );
});
