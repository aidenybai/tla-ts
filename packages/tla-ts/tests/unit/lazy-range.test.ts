import { describe, expect, it } from "vite-plus/test";
import {
  CanonicalPage,
  createRecord,
  createTuple,
  createWrittenRecord,
  finishLazyRange,
  formatValue,
  getPageRecord,
  getValueFingerprint,
  normalizeDeeply,
  truncatePage,
  VALUE_LAZY_RANGE,
  type FunctionValue,
  type Value,
} from "../../src/values";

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
    expect(lazy.getBuilds()).toBe(3);
  });
});
