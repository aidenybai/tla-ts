import semver from "semver";
import Comparator from "semver/classes/comparator.js";
import Range from "semver/classes/range.js";
import SemVer from "semver/classes/semver.js";
import clean from "semver/functions/clean.js";
import cmp from "semver/functions/cmp.js";
import coerce from "semver/functions/coerce.js";
import compare from "semver/functions/compare.js";
import compareBuild from "semver/functions/compare-build.js";
import compareLoose from "semver/functions/compare-loose.js";
import diff from "semver/functions/diff.js";
import isEqual from "semver/functions/eq.js";
import isGreater from "semver/functions/gt.js";
import gte from "semver/functions/gte.js";
import inc from "semver/functions/inc.js";
import isLess from "semver/functions/lt.js";
import lte from "semver/functions/lte.js";
import major from "semver/functions/major.js";
import minor from "semver/functions/minor.js";
import neq from "semver/functions/neq.js";
import parse from "semver/functions/parse.js";
import patch from "semver/functions/patch.js";
import prerelease from "semver/functions/prerelease.js";
import rcompare from "semver/functions/rcompare.js";
import rsort from "semver/functions/rsort.js";
import satisfies from "semver/functions/satisfies.js";
import sort from "semver/functions/sort.js";
import truncate from "semver/functions/truncate.js";
import valid from "semver/functions/valid.js";
import gtr from "semver/ranges/gtr.js";
import intersects from "semver/ranges/intersects.js";
import ltr from "semver/ranges/ltr.js";
import maxSatisfying from "semver/ranges/max-satisfying.js";
import minSatisfying from "semver/ranges/min-satisfying.js";
import minVersion from "semver/ranges/min-version.js";
import outside from "semver/ranges/outside.js";
import simplifyRange from "semver/ranges/simplify.js";
import subset from "semver/ranges/subset.js";
import toComparators from "semver/ranges/to-comparators.js";
import validRange from "semver/ranges/valid.js";
import preloaded from "semver/preload.js";
import { TLA } from "tla";
import { isVersion, PARTS } from "./semver-parts";

const files = {
  Comparator,
  Range,
  SemVer,
  clean,
  cmp,
  coerce,
  compare,
  compareBuild,
  compareLoose,
  diff,
  eq: isEqual,
  gt: isGreater,
  gte,
  inc,
  lt: isLess,
  lte,
  major,
  minor,
  neq,
  parse,
  patch,
  prerelease,
  rcompare,
  rsort,
  satisfies,
  sort,
  truncate,
  valid,
  gtr,
  intersects,
  ltr,
  maxSatisfying,
  minSatisfying,
  minVersion,
  outside,
  simplifyRange,
  subset,
  toComparators,
  validRange,
};

TLA.forall(
  (name: keyof typeof files) => files[name] === semver[name] && preloaded[name] === semver[name],
);

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  return (
    parse(version)?.version === version &&
    valid(version) === version &&
    clean(` =v${version} `) === version &&
    coerce(`v${version} is out`)?.version === version
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  return (
    major(version) === first &&
    minor(version) === second &&
    patch(version) === third &&
    prerelease(`${version}-beta.1`)?.join() === "beta,1"
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  const next = `${first}.${second}.${third + 1}`;
  return (
    inc(version, "patch") === next &&
    truncate(`${version}-beta.1`, "patch") === version &&
    diff(version, next) === "patch"
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  const next = `${first}.${second}.${third + 1}`;
  return (
    compare(version, next) === -1 &&
    rcompare(version, next) === 1 &&
    compareLoose(version, next) === -1 &&
    compareBuild(`${version}+1`, `${version}+2`) === -1 &&
    cmp(version, "<", next)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  const next = `${first}.${second}.${third + 1}`;
  return (
    isGreater(next, version) &&
    gte(version, version) &&
    isLess(version, next) &&
    lte(version, version) &&
    isEqual(version, version) &&
    neq(version, next)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  const next = `${first}.${second}.${third + 1}`;
  return (
    sort([next, version])[0] === version &&
    rsort([version, next])[0] === next &&
    new SemVer(version).compare(next) === -1
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  const next = `${first}.${second}.${third + 1}`;
  return (
    satisfies(version, `>=${version}`) &&
    new Comparator(`>${version}`).test(next) &&
    new Range(version).test(version) &&
    !new Range(version).test(next)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  const next = `${first}.${second}.${third + 1}`;
  return (
    maxSatisfying([version, next], `>=${version}`) === next &&
    minSatisfying([version, next], `>=${version}`) === version &&
    minVersion(`>${version}`)?.version === next
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  const next = `${first}.${second}.${third + 1}`;
  return (
    gtr(next, version) &&
    ltr(version, next) &&
    outside(next, version, ">") &&
    intersects(version, version) &&
    subset(version, `>=${version}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (first: number, second: number, third: number) => {
  if (!isVersion(first, second, third)) return true;
  const version = `${first}.${second}.${third}`;
  const next = `${first}.${second}.${third + 1}`;
  return (
    validRange(version) === version &&
    toComparators(version)[0].join() === version &&
    simplifyRange([version, next], version) === version
  );
});
