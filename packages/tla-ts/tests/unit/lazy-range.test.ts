import { describe, expect, it } from "vite-plus/test";
import {
  CanonicalPage,
  copySequence,
  createCanonicalizer,
  createRecord,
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
  VALUE_LAZY_RANGE,
  type FunctionValue,
  type Value,
} from "../../src/values";
import {
  attachWalkLogs,
  canonicalizeWithWalkLog,
  createCanonicalOut,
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
