import semver, { Comparator, Range } from "semver";

// HACK: a law can't write to semver's cache of parsed ranges
const setEntry = Map.prototype.set;
Map.prototype.set = function (key, value) {
  return typeof key === "string" && /^\d:/.test(key) ? this : setEntry.call(this, key, value);
};

let part = 1;

const isSafe = () => part > 0 && part < Number.MAX_SAFE_INTEGER - 1;

export const raise = (size: 1 | 2) => {
  if (isSafe() && part < 5 && semver.satisfies(`${part + size}.0.0`, `>${part}.0.0`)) part += size;
};

export const isKept = () => isSafe();

export const isCaretRight = () =>
  !isSafe() ||
  (semver.satisfies(`${part}.4.2`, `^${part}.1.0`) &&
    !semver.satisfies(`${part + 1}.0.0`, `^${part}.1.0`));

export const isTildeRight = () =>
  !isSafe() ||
  (semver.satisfies(`1.${part}.9`, `~1.${part}.2`) &&
    !semver.satisfies(`1.${part + 1}.0`, `~1.${part}.2`));

export const isUnionRight = () =>
  !isSafe() || semver.satisfies(`${part}.0.0`, `<${part}.0.0 || >=${part}.0.0`);

export const isRangeRight = () =>
  !isSafe() ||
  (new Range(`${part}.x`).range === `>=${part}.0.0 <${part + 1}.0.0-0` &&
    semver.validRange(`^${part}`) === `>=${part}.0.0 <${part + 1}.0.0-0` &&
    semver.toComparators(`>=${part}.0.0`)[0].join() === `>=${part}.0.0`);

export const isComparatorRight = () =>
  !isSafe() ||
  (new Comparator(`>=${part}.0.0`).test(`${part}.0.0`) &&
    !new Comparator(`<${part}.0.0`).test(`${part}.0.0`) &&
    new Comparator(`<${part}.0.0`).intersects(new Comparator(`<=${part + 1}.0.0`)));

export const isRangeMethodRight = () =>
  !isSafe() ||
  (new Range(`>=${part}.0.0`).test(`${part}.0.0`) &&
    new Range(`>=${part}.0.0`).intersects(new Range(`<${part + 1}.0.0`)) &&
    new Range(` >= ${part}.2.0 `).toString() === `>=${part}.2.0` &&
    new Comparator(`<${part}.0.0`).toString() === `<${part}.0.0`);

export const isEarlyVersionRight = () =>
  !isSafe() ||
  (!semver.satisfies(`${part + 1}.0.0-rc.1`, `>=${part}.0.0`) &&
    semver.satisfies(`${part + 1}.0.0-rc.1`, `>=${part}.0.0`, { includePrerelease: true }) &&
    semver.satisfies(`${part}.0.0-rc.2`, `>=${part}.0.0-rc.1`));

export const isLeastRight = () =>
  !isSafe() || semver.minVersion(`>1.2.${part}`)?.version === `1.2.${part + 1}`;

export const isChoiceRight = () =>
  !isSafe() ||
  (semver.maxSatisfying([`1.${part + 1}.0`, `1.${part}.0`], `>=1.${part}.0`) ===
    `1.${part + 1}.0` &&
    semver.minSatisfying([`1.${part + 1}.0`, `1.${part}.0`], `>=1.${part}.0`) === `1.${part}.0`);

export const isOutsideRight = () =>
  !isSafe() ||
  (semver.gtr(`${part + 1}.0.0`, `<=${part}.0.0`) &&
    semver.ltr(`${part}.0.0`, `>${part}.0.0`) &&
    semver.outside(`${part}.0.0`, `>${part}.0.0`, "<") &&
    !semver.outside(`${part}.0.0`, `<=${part}.0.0`, ">"));

export const isSubsetRight = () =>
  !isSafe() ||
  (semver.subset(`>=${part + 1}.0.0`, `>=${part}.0.0`) &&
    !semver.subset(`>=${part}.0.0`, `>=${part + 1}.0.0`));

export const isIntersectionRight = () =>
  !isSafe() ||
  (semver.intersects(`>=${part}.0.0`, `<${part + 1}.0.0`) &&
    !semver.intersects(`<${part}.0.0`, `>=${part}.0.0`));

export const isSimplifiedRight = () =>
  !isSafe() || semver.simplifyRange([`${part}.0.0`, `${part + 1}.0.0`], `>=${part}.0.0`) === "*";
