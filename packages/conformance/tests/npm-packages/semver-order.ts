import semver, { SemVer } from "semver";

interface Version {
  major: number;
  minor: number;
  patch: number;
}

let left: Version = { major: 0, minor: 0, patch: 0 };
let right: Version = { major: 0, minor: 0, patch: 0 };

const write = (version: Version) => `${version.major}.${version.minor}.${version.patch}`;

const read = (text: string): Version => {
  const version = new SemVer(text);
  return { major: version.major, minor: version.minor, patch: version.patch };
};

const isSafe = (version: Version) =>
  version.major >= 0 &&
  version.minor >= 0 &&
  version.patch >= 0 &&
  version.major <= Number.MAX_SAFE_INTEGER &&
  version.minor <= Number.MAX_SAFE_INTEGER &&
  version.patch <= Number.MAX_SAFE_INTEGER;

const areSafe = () => isSafe(left) && isSafe(right);

const compareNumbers = (first: number, second: number) =>
  first === second ? 0 : first < second ? -1 : 1;

const getOrder = () =>
  compareNumbers(left.major, right.major) ||
  compareNumbers(left.minor, right.minor) ||
  compareNumbers(left.patch, right.patch);

const isSmall = (version: Version) => version.major < 2 && version.minor < 2 && version.patch < 1;

export const releaseLeft = (part: "major" | "minor" | "patch") => {
  if (areSafe() && isSmall(left)) left = read(semver.inc(write(left), part) ?? "");
};

export const releaseRight = (part: "major" | "minor" | "patch") => {
  if (areSafe() && isSmall(right)) right = read(semver.inc(write(right), part) ?? "");
};

export const areKept = () => areSafe();

export const isOrderRight = () =>
  !areSafe() || semver.compare(write(left), write(right)) === getOrder();

export const isReverseRight = () =>
  !areSafe() || semver.rcompare(write(right), write(left)) === getOrder();

export const isLooseRight = () =>
  !areSafe() || semver.compareLoose(`v${write(left)}`, `=${write(right)}`) === getOrder();

export const isBuildRight = () =>
  !areSafe() || semver.compareBuild(`${write(left)}+1`, `${write(right)}+2`) === (getOrder() || -1);

export const isMethodRight = () =>
  !areSafe() || new SemVer(write(left)).compare(write(right)) === getOrder();

export const isGreaterRight = () =>
  !areSafe() ||
  (semver.gt(write(left), write(right)) === getOrder() > 0 &&
    semver.lte(write(left), write(right)) === getOrder() <= 0);

export const isLessRight = () =>
  !areSafe() ||
  (semver.lt(write(left), write(right)) === getOrder() < 0 &&
    semver.gte(write(left), write(right)) === getOrder() >= 0);

export const isEqualRight = () =>
  !areSafe() ||
  (semver.eq(write(left), write(right)) === (getOrder() === 0) &&
    semver.neq(write(left), write(right)) === (getOrder() !== 0));

export const isOperatorRight = () =>
  !areSafe() || semver.cmp(write(left), "<", write(right)) === getOrder() < 0;

export const isDifferenceRight = () =>
  !areSafe() ||
  semver.diff(write(left), write(right)) ===
    (left.major !== right.major
      ? "major"
      : left.minor !== right.minor
        ? "minor"
        : left.patch !== right.patch
          ? "patch"
          : null);

export const isSortRight = () =>
  !areSafe() ||
  semver.sort([write(left), "1.2.3"])[0] ===
    (semver.gt(write(left), "1.2.3") ? "1.2.3" : write(left));

export const isReverseSortRight = () =>
  !areSafe() ||
  semver.rsort([`${left.major}.0.0`, `${right.major}.0.0`])[0] ===
    `${Math.max(left.major, right.major)}.0.0`;

export const isIdentifierRight = () =>
  !areSafe() ||
  (semver.compareIdentifiers(`${left.major}`, `${right.major}`) ===
    compareNumbers(left.major, right.major) &&
    semver.rcompareIdentifiers(`${left.major}`, `${right.major}`) ===
      compareNumbers(right.major, left.major));
