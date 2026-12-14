import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getNpmRepositories } from "../scripts/npm-corpus";
import { formatCanonical, parseCanonical } from "./canonical";
import { minimize } from "./minimize";

interface Finding {
  pkg: string;
  fn: string;
  property: string;
  input: string;
}

interface Witness {
  pkg: string;
  fn: string;
  property: string;
  witness: string;
  expected: string;
  actual: string;
}

const directories = new Map(
  [
    ...getNpmRepositories(),
    ...getNpmRepositories(undefined, join(import.meta.dirname, "../npm-extra-repositories.json")),
  ].map((repository) => [repository.packages[0], repository.directory]),
);
const load = async (name: string, file: string) => {
  const directory = directories.get(name);
  if (directory === undefined) throw new Error(`Unknown security package: ${name}`);
  return import(join(directory, file));
};

const dequal = await load("dequal", "src/index.js");
const fastEquals = await load("fast-equals", "src/index.ts");
const underscore = await load("underscore", "underscore-esm.js");
const lodash = await load("lodash", "lodash.js");
const klona = await load("klona", "src/index.js");
const rfdc = await load("rfdc", "index.js");
const objectHash = await load("object-hash", "index.js");

const equalities = new Map<string, (left: unknown, right: unknown) => unknown>([
  ["dequal", (left, right) => dequal.dequal(left, right)],
  ["fast-equals", (left, right) => fastEquals.deepEqual(left, right)],
  ["underscore", (left, right) => underscore.isEqual(left, right)],
]);
const createRfdc = rfdc.default();
const createRfdcProto = rfdc.default({ proto: true });
const createRfdcCircles = rfdc.default({ circles: true });
const cloners = new Map<string, (value: unknown) => unknown>([
  ["klona|clone", (value) => klona.klona(value)],
  ["rfdc|clone", (value) => createRfdc(value)],
  ["rfdc|cloneProto", (value) => createRfdcProto(value)],
  ["rfdc|cloneCircles", (value) => createRfdcCircles(value)],
  ["lodash|clone", (value) => lodash.cloneDeep(value)],
]);
const hash = (value: unknown) => objectHash.default(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const clonePlain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(clonePlain);
  if (isRecord(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      Object.defineProperty(copy, key, {
        value: clonePlain(item),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return copy;
  }
  return value;
};

const failsFor = (finding: Finding): ((value: unknown) => boolean) => {
  const equality = equalities.get(finding.pkg);
  if (equality)
    return (value) => {
      try {
        return equality(value, clonePlain(value)) !== true;
      } catch {
        return true;
      }
    };
  const clone = cloners.get(`${finding.pkg}|${finding.fn}`);
  if (clone)
    return (value) => {
      try {
        return formatCanonical(clone(value)) !== formatCanonical(value);
      } catch {
        return true;
      }
    };
  return (value) => {
    try {
      const base = isRecord(value) ? value.left : undefined;
      const shared = { left: base, right: base };
      const copied = { left: clonePlain(base), right: clonePlain(base) };
      return hash(shared) !== hash(copied);
    } catch {
      return true;
    }
  };
};

const findings: Finding[] = JSON.parse(
  readFileSync(join(import.meta.dirname, "findings.json"), "utf8"),
);
const measure = (finding: Finding, value: unknown) => {
  const equality = equalities.get(finding.pkg);
  if (equality)
    return { expected: "true", actual: String(equality(value, clonePlain(value))) };
  const clone = cloners.get(`${finding.pkg}|${finding.fn}`);
  if (clone) return { expected: formatCanonical(value), actual: formatCanonical(clone(value)) };
  const base = isRecord(value) ? value.left : undefined;
  return {
    expected: hash({ left: clonePlain(base), right: clonePlain(base) }),
    actual: hash({ left: base, right: base }),
  };
};

const seen = new Set<string>();
const witnesses: Witness[] = [];
for (const finding of findings) {
  const minimized = minimize(parseCanonical(finding.input), failsFor(finding));
  const text = formatCanonical(minimized);
  const key = `${finding.pkg}|${finding.fn}|${finding.property}|${text}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const measured = measure(finding, minimized);
  witnesses.push({
    pkg: finding.pkg,
    fn: finding.fn,
    property: finding.property,
    witness: text,
    expected: measured.expected,
    actual: measured.actual,
  });
}
witnesses.sort(
  (left, right) =>
    left.pkg.localeCompare(right.pkg) ||
    left.fn.localeCompare(right.fn) ||
    left.witness.localeCompare(right.witness),
);
const byPackage: Record<string, number> = {};
for (const witness of witnesses) byPackage[witness.pkg] = (byPackage[witness.pkg] ?? 0) + 1;
writeFileSync(
  join(import.meta.dirname, "witnesses.json"),
  `${JSON.stringify(witnesses, null, 2)}\n`,
);
console.log(`witnesses: ${witnesses.length}`);
console.log(byPackage);
