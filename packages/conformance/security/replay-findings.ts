import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getNpmRepositories } from "../scripts/npm-corpus";
import { formatCanonical, parseCanonical } from "./canonical";

interface Finding {
  pkg: string;
  version: string;
  fn: string;
  property: string;
  input: string;
  expected: string;
  actual: string;
  kind: string;
  proof: string;
}

const directories = new Map(
  [
    ...getNpmRepositories(),
    ...getNpmRepositories(undefined, join(import.meta.dirname, "../npm-extra-repositories.json")),
  ].map((repository) => [repository.packages[0], repository.directory]),
);
const load = async (name: string, file: string) => {
  const directory = directories.get(name);
  if (!directory) throw new Error(`Unknown security package: ${name}`);
  return import(join(directory, file));
};

const dequal = await load("dequal", "src/index.js");
const fastEquals = await load("fast-equals", "src/index.ts");
const deepEql = await load("deep-eql", "index.js");
const underscore = await load("underscore", "underscore-esm.js");
const lodash = await load("lodash", "lodash.js");
const ramda = await load("ramda", "source/index.js");
const klona = await load("klona", "src/index.js");
const rfdc = await load("rfdc", "index.js");
const objectHash = await load("object-hash", "index.js");

type Equality = (a: unknown, b: unknown) => unknown;
const equalities = new Map<string, Equality>([
  ["dequal", dequal.dequal as Equality],
  ["fast-equals", fastEquals.deepEqual as Equality],
  ["deep-eql", deepEql.default as Equality],
  ["underscore", (a, b) => underscore.isEqual(a, b)],
  ["lodash", (a, b) => lodash.isEqual(a, b)],
  ["ramda", (a, b) => ramda.equals(a, b)],
]);
const cloners = new Map<string, (value: unknown) => unknown>([
  ["klona", klona.klona as (value: unknown) => unknown],
  ["rfdc", (rfdc.default as () => (value: unknown) => unknown)()],
  ["lodash", (value) => lodash.cloneDeep(value)],
]);
const hash = objectHash.default as (value: unknown) => string;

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

const guard = (run: () => unknown): string => {
  try {
    return String(run());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return `THROW ${message.slice(0, 60)}`;
  }
};

const replay = (finding: Finding): { expected: string; actual: string } => {
  const value = parseCanonical(finding.input);
  if (finding.fn === "isEqual") {
    const equal = equalities.get(finding.pkg);
    if (!equal) throw new Error(`Unknown equality function: ${finding.pkg}`);
    const copy = clonePlain(value);
    if (finding.property === "reflexive") return { expected: "true", actual: guard(() => equal(value, value)) };
    if (finding.property === "equal-content")
      return { expected: "true", actual: guard(() => equal(value, copy)) };
    return {
      expected: guard(() => equal(value, copy)),
      actual: guard(() => equal(copy, value)),
    };
  }
  if (finding.fn === "clone") {
    const clone = cloners.get(finding.pkg);
    if (!clone) throw new Error(`Unknown clone function: ${finding.pkg}`);
    return { expected: finding.input, actual: guard(() => formatCanonical(clone(value))) };
  }
  if (finding.fn === "hash") {
    if (finding.property === "equal-content") {
      const copy = clonePlain(value);
      return { expected: guard(() => hash(value)), actual: guard(() => hash(copy)) };
    }
    const base = (value as { left: unknown }).left;
    const shared = { left: base, right: base };
    const copied = { left: clonePlain(base), right: clonePlain(base) };
    return { expected: guard(() => hash(copied)), actual: guard(() => hash(shared)) };
  }
  throw new Error(`Unknown security function: ${finding.pkg}.${finding.fn}`);
};

const findings: Finding[] = JSON.parse(
  readFileSync(join(import.meta.dirname, "findings.json"), "utf8"),
);
const failures: Array<{ finding: Finding; replayed: { expected: string; actual: string } }> = [];
for (const finding of findings) {
  const replayed = replay(finding);
  if (replayed.expected !== finding.expected || replayed.actual !== finding.actual)
    failures.push({ finding, replayed });
}
const byPackage: Record<string, number> = {};
for (const finding of findings) byPackage[finding.pkg] = (byPackage[finding.pkg] ?? 0) + 1;
console.log(`issues replayed: ${findings.length - failures.length}/${findings.length}`);
console.log(byPackage);
for (const { finding, replayed } of failures.slice(0, 8))
  console.log(finding.pkg, finding.fn, finding.property, finding.input.slice(0, 60), {
    expected: finding.expected.slice(0, 40),
    actual: finding.actual.slice(0, 40),
    replayed,
  });
if (failures.length > 0) process.exitCode = 1;
