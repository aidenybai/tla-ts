import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { getNpmRepositories } from "../scripts/npm-corpus";

const ORACLES = join(import.meta.dirname, "../.oracles/npm");
const directories = new Map(
  [
    ...getNpmRepositories(),
    ...getNpmRepositories(undefined, join(import.meta.dirname, "../npm-extra-repositories.json")),
  ].map((repository) => [repository.packages[0], repository.directory]),
);
const pathOf = (name: string) => directories.get(name)!;

interface Finding {
  pkg: string;
  version: string;
  fn: string;
  property: string;
  input: string;
  expected: string;
  actual: string;
  kind: "validation" | "cache-key" | "parsing" | "integrity" | "routing" | "race" | "dos";
  proof: string;
}

const findings: Finding[] = [];
const seen = new Set<string>();

const proofOf = (pkg: string, fn: string): string => {
  if (pkg === "rfdc") return "rfdc-own-proto";
  if (pkg === "klona" || pkg === "lodash") return "sparse-holes";
  if (pkg === "object-hash") return "object-hash-aliasing";
  return "constructor-field";
};

const report = (finding: Finding) => {
  const key = `${finding.pkg}|${finding.fn}|${finding.property}|${finding.input}`;
  if (seen.has(key)) return;
  seen.add(key);
  findings.push({ ...finding, proof: proofOf(finding.pkg, finding.fn) });
};

let seed = 0x9e3779b9;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000;
};
const int = (max: number) => Math.floor(random() * max);
const pick = <T,>(values: T[]): T => values[int(values.length)];
const chance = (n: number) => random() < n;

const keys = ["a", "b", "c", "x", "constructor", "toString", "valueOf"];
const strings = [
  "",
  "a",
  "b",
  "✓",
  "\u0000",
  " ",
  "a b",
  "__proto__",
  "0",
  "01",
  "null",
  "undefined",
  "NaN",
  "\n",
];
const numbers = [0, -0, 1, -1, 2.5, NaN, Infinity, -Infinity, 255, 4294967295];

const primitive = (): unknown => {
  const roll = int(6);
  if (roll === 0) return pick(strings);
  if (roll === 1) return pick(numbers);
  if (roll === 2) return pick([true, false, null, undefined]);
  if (roll === 3) return pick([511n, 0n]);
  return pick([null, undefined, true, false, 0, "a"]);
};

const build = (depth: number): unknown => {
  if (depth <= 0 || chance(0.4)) return primitive();
  const roll = int(4);
  if (roll === 0 || roll === 1) {
    const length = int(4);
    const array = new Array(length);
    for (let index = 0; index < length; index++) {
      if (chance(0.15)) continue;
      array[index] = build(depth - 1);
    }
    return array;
  }
  if (roll === 2) {
    const object: Record<string, unknown> = {};
    Object.defineProperty(object, "__proto__", {
      value: build(depth - 1),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    object.a = build(depth - 1);
    return object;
  }
  const object: Record<string, unknown> = {};
  const count = int(4);
  for (let index = 0; index < count; index++) object[pick(keys)] = build(depth - 1);
  return object;
};

const canonical = (value: unknown): string => {
  const walk = (inner: unknown): string => {
    if (inner === null) return "null";
    if (inner === undefined) return "undefined";
    const type = typeof inner;
    if (type === "number") {
      if (Number.isNaN(inner as number)) return "number:NaN";
      if (Object.is(inner, -0)) return "number:-0";
      if (inner === Infinity) return "number:Infinity";
      if (inner === -Infinity) return "number:-Infinity";
      return `number:${String(inner)}`;
    }
    if (type === "bigint") return `bigint:${String(inner)}`;
    if (type === "string") return `string:${JSON.stringify(inner)}`;
    if (type === "boolean") return `boolean:${String(inner)}`;
    if (type === "symbol") return `symbol:${String(inner)}`;
    if (type === "function") return `function:${(inner as () => void).name}`;
    if (Array.isArray(inner)) {
      const parts: string[] = [];
      for (let index = 0; index < inner.length; index++) {
        parts.push(index in inner ? walk(inner[index]) : "hole");
      }
      return `array:[${parts.join(",")}]`;
    }
    const entries = Object.keys(inner as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${walk((inner as Record<string, unknown>)[key])}`);
    return `object:{${entries.join(",")}}`;
  };
  return walk(value);
};

const jsonStrings = ["", "a", "✓", "\u0000", " ", "a b", "__proto__", "0", "01", "null", "\n", "\\", "\""];
const jsonNumbers = [0, 1, -1, 2.5, 255, 4294967295, -2.5];
const jsonValues: unknown[] = [true, false, null];
const buildJson = (depth: number, extended: boolean): unknown => {
  if (depth <= 0 || chance(0.4)) {
    const roll = int(5);
    if (roll === 0) return pick(jsonStrings);
    if (roll === 1) return pick(jsonNumbers);
    if (roll === 2) return pick(jsonValues);
    if (roll === 3) return extended ? pick([undefined, NaN, Infinity, -Infinity]) : 0;
    return pick([true, false, null, 0, "a"]);
  }
  if (chance(0.5)) {
    const length = int(4);
    const array: unknown[] = [];
    for (let index = 0; index < length; index++) array.push(buildJson(depth - 1, extended));
    return array;
  }
  if (chance(0.3)) return JSON.parse(JSON.stringify({ ["__proto__"]: buildJson(depth - 1, extended) }));
  const object: Record<string, unknown> = {};
  const count = int(4);
  for (let index = 0; index < count; index++) object[pick(keys)] = buildJson(depth - 1, extended);
  return object;
};

const twin = () => {
  const state = seed;
  const value = build(3);
  seed = state;
  const copy = build(3);
  return { value, copy };
};

const add = (
  pkg: string,
  version: string,
  fn: string,
  property: string,
  input: string,
  expected: unknown,
  actual: unknown,
  kind: Finding["kind"],
) =>
  report({
    pkg,
    version,
    fn,
    property,
    input,
    expected: String(expected),
    actual: String(actual),
    kind,
  });

const loadOptional = async (path: string) => {
  try {
    return await import(path);
  } catch {
    return undefined;
  }
};

const dequal = await loadOptional(join(pathOf("dequal"), "src/index.js"));
const fastEquals = await loadOptional(join(pathOf("fast-equals"), "src/index.ts"));
const deepEql = await loadOptional(join(pathOf("deep-eql"), "index.js"));
const underscore = await loadOptional(join(pathOf("underscore"), "underscore-esm.js"));
const lodash = await loadOptional(join(pathOf("lodash"), "lodash.js"));
const ramda = await loadOptional(join(pathOf("ramda"), "source/index.js"));
const klona = await loadOptional(join(pathOf("klona"), "src/index.js"));
const rfdc = await loadOptional(join(pathOf("rfdc"), "index.js"));
const objectHash = await loadOptional(join(pathOf("object-hash"), "index.js"));
const flatted = await loadOptional(join(pathOf("flatted"), "esm/index.js"));
const stable = await loadOptional(join(pathOf("fast-json-stable-stringify"), "index.js"));

const equalityLibraries: Array<[string, string, (a: unknown, b: unknown) => boolean]> = [];
if (dequal) equalityLibraries.push(["dequal", "2.0.3", dequal.dequal as (a: unknown, b: unknown) => boolean]);
if (fastEquals) equalityLibraries.push(["fast-equals", "6.4.2", fastEquals.deepEqual as (a: unknown, b: unknown) => boolean]);
if (deepEql) equalityLibraries.push(["deep-eql", "5.0.2", deepEql.default as (a: unknown, b: unknown) => boolean]);
if (underscore) equalityLibraries.push(["underscore", "1.13.7", (a, b) => underscore.isEqual(a, b)]);
if (lodash) equalityLibraries.push(["lodash", "4.17.21", (a, b) => lodash.isEqual(a, b)]);
if (ramda) equalityLibraries.push(["ramda", "0.32.0", (a, b) => ramda.equals(a, b)]);

const guard = (fn: () => boolean): boolean | string => {
  try {
    return fn();
  } catch (error: any) {
    return `THROW ${String(error?.message).slice(0, 60)}`;
  }
};

const ITERATIONS = 2000;

for (const [pkg, version, equal] of equalityLibraries) {
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    const { value, copy } = twin();
    const label = canonical(value);
    const reflexive = guard(() => equal(value, value));
    if (reflexive !== true)
      add(pkg, version, "isEqual", "reflexive", label, true, reflexive, "cache-key");
    const twinned = guard(() => equal(value, copy));
    if (twinned !== true)
      add(pkg, version, "isEqual", "equal-content", label, true, twinned, "cache-key");
    const reverse = guard(() => equal(copy, value));
    if (twinned !== reverse)
      add(pkg, version, "isEqual", "symmetric", label, String(twinned), String(reverse), "cache-key");
  }
}

const cloners: Array<[string, string, (value: unknown) => unknown]> = [];
if (klona) cloners.push(["klona", "2.0.2", klona.klona as (value: unknown) => unknown]);
if (rfdc) cloners.push(["rfdc", "1.3.1", rfdc.default()]);
if (lodash) cloners.push(["lodash", "4.17.21", (value) => lodash.cloneDeep(value)]);

for (const [pkg, version, clone] of cloners) {
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    const { value } = twin();
    const label = canonical(value);
    let copy: unknown;
    try {
      copy = clone(value);
    } catch (error: any) {
      add(pkg, version, "clone", "clones", label, "value", `THROW ${String(error?.message).slice(0, 60)}`, "integrity");
      continue;
    }
    const after = canonical(copy);
    if (label !== after) add(pkg, version, "clone", "preserves-content", label, label, after, "integrity");
  }
}

if (objectHash) {
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    const { value, copy } = twin();
    const label = canonical(value);
    let first: string, second: string;
    try {
      first = objectHash.default(value);
      second = objectHash.default(copy);
    } catch {
      continue;
    }
    if (first !== second) add("object-hash", "2.2.0", "hash", "equal-content", label, first, second, "cache-key");
  }
}

const checkRoundTrip = (
  pkg: string,
  version: string,
  stringify: (value: unknown) => string,
  parse: (text: string) => unknown,
  extended: boolean,
) => {
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    const value = buildJson(3, extended);
    const label = canonical(value);
    let text: string;
    try {
      text = stringify(value);
    } catch {
      continue;
    }
    let back: unknown;
    try {
      back = parse(text);
    } catch (error: any) {
      add(pkg, version, "parse", "round-trip", label, "value", `THROW ${String(error?.message).slice(0, 60)}`, "parsing");
      continue;
    }
    if (canonical(back) !== label) add(pkg, version, "parse", "round-trip", label, label, canonical(back), "parsing");
  }
};

if (stable) checkRoundTrip("fast-json-stable-stringify", "2.1.0", stable.default, (text) => JSON.parse(text), false);
if (flatted) checkRoundTrip("flatted", "3.4.1", flatted.stringify, flatted.parse, false);


// Aliasing: equal content must hash equal even when one value shares a subtree.
const clonePlain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(clonePlain);
  if (value !== null && typeof value === "object") {
    const copy: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>)) {
      Object.defineProperty(copy, key, {
        value: clonePlain((value as Record<string, unknown>)[key]),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return copy;
  }
  return value;
};

if (objectHash) {
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    const base = build(2);
    const shared = { left: base, right: base };
    const copied = { left: clonePlain(base), right: clonePlain(base) };
    const label = canonical(shared);
    let sharedHash: string, copiedHash: string;
    try {
      sharedHash = objectHash.default(shared);
      copiedHash = objectHash.default(copied);
    } catch {
      continue;
    }
    if (sharedHash !== copiedHash)
      add("object-hash", "2.2.0", "hash", "aliased-content", label, copiedHash, sharedHash, "cache-key");
  }
}

const byPkg: Record<string, number> = {};
for (const finding of findings) byPkg[finding.pkg] = (byPkg[finding.pkg] ?? 0) + 1;
console.log(`findings: ${findings.length}`);
console.log(byPkg);
writeFileSync(join(import.meta.dirname, "findings.json"), JSON.stringify(findings, null, 2));
