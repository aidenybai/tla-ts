import semver, { Comparator, Range, SemVer } from "semver";

type Version = "1.2.3" | "1.2.3-beta.1" | "1.2.3-beta.2" | "1.10.0" | "2.0.0+build.5";

const ORDERED: readonly Version[] = [
  "1.2.3-beta.1",
  "1.2.3-beta.2",
  "1.2.3",
  "1.10.0",
  "2.0.0+build.5",
];

const patterns: RegExp[] = Reflect.get(semver, "re");
const sources: string[] = Reflect.get(semver, "src");
const tokens: { FULL: number } = Reflect.get(semver, "tokens");

let version: Version = "1.2.3";
let isEveryOrderRight = true;
let isEveryPartRight = true;
let isEveryReleaseRight = true;

export const choose = (next: Version) => {
  version = next;
};

export const compareVersions = (other: Version) => {
  const order = Math.sign(ORDERED.indexOf(version) - ORDERED.indexOf(other));
  isEveryOrderRight =
    semver.compare(version, other) === order &&
    semver.rcompare(other, version) === order &&
    semver.compareLoose(version, other) === order &&
    semver.compareBuild(version, other) === order &&
    new SemVer(version).compare(other) === order &&
    semver.gt(version, other) === order > 0 &&
    semver.gte(version, other) === order >= 0 &&
    semver.lt(version, other) === order < 0 &&
    semver.lte(version, other) === order <= 0 &&
    semver.eq(version, other) === (order === 0) &&
    semver.neq(version, other) === (order !== 0) &&
    semver.cmp(version, "<=", other) === order <= 0 &&
    (semver.diff(version, other) === null) === (order === 0) &&
    semver.sort([version, other])[0] === (order <= 0 ? version : other) &&
    semver.rsort([version, other])[0] === (order >= 0 ? version : other) &&
    semver.compareIdentifiers("beta", "1") === 1 &&
    semver.rcompareIdentifiers("beta", "1") === -1;
};

export const readParts = () => {
  const parsed = semver.parse(version);
  const core = `${semver.major(version)}.${semver.minor(version)}.${semver.patch(version)}`;
  const tag = semver.prerelease(version);
  isEveryPartRight =
    parsed !== null &&
    parsed.version === semver.valid(version) &&
    parsed.version === version.split("+")[0] &&
    semver.clean(` =v${version} `) === parsed.version &&
    semver.coerce(`v${core} is out`)?.version === core &&
    parsed.version === (tag === null ? core : `${core}-${tag.join(".")}`) &&
    semver.valid("1.2") === null &&
    patterns[tokens.FULL].test(version) &&
    sources[tokens.FULL] === patterns[tokens.FULL].source &&
    semver.SEMVER_SPEC_VERSION === "2.0.0";
};

export const releaseNext = () => {
  isEveryReleaseRight = semver.RELEASE_TYPES.every((kind) => {
    const next = semver.inc(version, kind, "rc");
    return (
      next !== null &&
      semver.gt(next, version) &&
      semver.gte(semver.truncate(next, "patch") ?? "", next)
    );
  });
};

const checkRanges = () => {
  const caret = new Range("^1.2.3-beta.2");
  const isAllowed = semver.satisfies(version, caret);
  const isMinimum = semver.gte(version, "1.2.3-beta.2");
  return (
    caret.test(version) === isAllowed &&
    isAllowed === (isMinimum && semver.major(version) === 1) &&
    new Comparator(">=1.2.3-beta.2").test(version) === isMinimum &&
    semver.minVersion(caret)?.version === "1.2.3-beta.2" &&
    semver.toComparators(caret)[0].join(" ") === ">=1.2.3-beta.2 <2.0.0-0" &&
    semver.validRange(caret) === caret.range &&
    semver.maxSatisfying([version, "1.2.3"], caret) ===
      (isAllowed && semver.gt(version, "1.2.3") ? version : "1.2.3") &&
    semver.minSatisfying([version, "1.99.0"], caret) === (isAllowed ? version : "1.99.0") &&
    semver.gtr(version, caret) === (semver.major(version) === 2) &&
    semver.ltr(version, caret) === !isMinimum &&
    semver.outside(version, caret, ">") === semver.gtr(version, caret) &&
    semver.intersects(caret, ">=1.2.3-beta.2") &&
    semver.subset(caret, ">=1.2.3-beta.2") &&
    semver.simplifyRange(["1.2.3", "1.10.0"], caret) === "*"
  );
};

let isEveryRangeRight = checkRanges();

export const readRanges = () => {
  isEveryRangeRight = checkRanges();
};

export const isOrderKept = () => isEveryOrderRight;

export const isEveryPartRead = () => isEveryPartRight;

export const isEveryReleaseNewer = () => isEveryReleaseRight;

export const isEveryRangeKept = () => isEveryRangeRight;
