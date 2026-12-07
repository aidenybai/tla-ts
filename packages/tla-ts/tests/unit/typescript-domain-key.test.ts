import { describe, expect, it } from "vite-plus/test";
import { parseModule } from "../../src/parser";
import { getDomainKey } from "../../src/typescript/spec/frame";

const getKey = (domain: string) =>
  getDomainKey(parseModule(`---- MODULE Field ----\nField == ${domain}\n====`).definitions);

describe("key a domain by its structure", () => {
  it("gives domains that differ only in bound names and layout one key", () => {
    expect(getKey("{[a |-> x] : x \\in 1..3} \\cup {<<y, z>> : y \\in {0}, z \\in BOOLEAN}")).toBe(
      getKey("{[a |-> v] : v \\in 1..3}\n  \\cup {<<p, q>> : p \\in {0}, q \\in BOOLEAN}"),
    );
  });

  it("gives domains that differ in an operator, a field or a free name other keys", () => {
    const key = getKey("{[a |-> x] : x \\in 1..3}");
    expect(getKey("{[a |-> x] : x \\in 1..4}")).not.toBe(key);
    expect(getKey("{[b |-> x] : x \\in 1..3}")).not.toBe(key);
    expect(getKey("{[a |-> y] : x \\in 1..3}")).not.toBe(key);
  });
});
