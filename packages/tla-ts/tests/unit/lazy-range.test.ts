import { describe, expect, it } from "vite-plus/test";
import {
  createRecord,
  createTuple,
  finishLazyRange,
  formatValue,
  getValueFingerprint,
  normalizeDeeply,
  VALUE_LAZY_RANGE,
  type FunctionValue,
  type Value,
} from "../../src/values";

const buildRecord = () =>
  createRecord([
    ["props", createRecord([["value", 1], ["get", 2], ["configurable", createTuple([3])]])],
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
