import semver, { SemVer } from "semver";
import { TLA } from "tla";
import { isVersion, PARTS } from "./semver-parts";

const patterns: RegExp[] = Reflect.get(semver, "re");
const sources: string[] = Reflect.get(semver, "src");
const tokens: { FULL: number } = Reflect.get(semver, "tokens");

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.valid(version) === version &&
    semver.clean(` =v${version} `) === version &&
    semver.valid(`${version}.1`) === null
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.major(version) === major &&
    semver.minor(version) === minor &&
    semver.patch(version) === patch
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.parse(version)?.version === version &&
    new SemVer(`v${version}+build`).version === version &&
    new SemVer(version).compare(version) === 0
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.inc(version, "major") === `${major + 1}.0.0` &&
    semver.inc(version, "minor") === `${major}.${minor + 1}.0` &&
    semver.inc(version, "patch") === `${major}.${minor}.${patch + 1}`
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.inc(version, "premajor", "beta") === `${major + 1}.0.0-beta.0` &&
    semver.inc(version, "preminor", "beta") === `${major}.${minor + 1}.0-beta.0` &&
    semver.inc(version, "prepatch", "beta") === `${major}.${minor}.${patch + 1}-beta.0`
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  const tagged = `${version}-beta.${patch}`;
  return (
    semver.inc(tagged, "prerelease") === `${version}-beta.${patch + 1}` &&
    semver.inc(tagged, "release") === version &&
    semver.inc(tagged, "patch") === version
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  const tagged = `${version}-beta.${patch}`;
  return (
    semver.prerelease(tagged)?.join() === `beta,${patch}` &&
    semver.prerelease(version) === null &&
    semver.lt(tagged, version)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.truncate(`${version}-beta.1`, "patch") === version &&
    semver.truncate(version, "minor") === `${major}.${minor}.0` &&
    semver.truncate(version, "major") === `${major}.0.0`
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  const next = `${major}.${minor}.${patch + 1}`;
  return (
    semver.compare(version, next) === -1 &&
    semver.rcompare(version, next) === 1 &&
    semver.lt(version, next) &&
    semver.gt(next, version) &&
    semver.neq(version, next)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.eq(version, version) &&
    semver.gte(version, version) &&
    semver.lte(version, version) &&
    semver.cmp(version, "<=", version) &&
    !semver.gt(version, version)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.compareBuild(`${version}+1`, `${version}+2`) === -1 &&
    semver.compare(`${version}+1`, `${version}+2`) === 0 &&
    semver.compareLoose(`v${version}`, version) === 0
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  const next = `${major}.${minor}.${patch + 1}`;
  return (
    semver.diff(version, next) === "patch" &&
    semver.diff(version, `${major + 1}.0.0`) === "major" &&
    semver.diff(version, `${major}.${minor + 1}.0`) === "minor" &&
    semver.diff(version, version) === null
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  const next = `${major}.${minor}.${patch + 1}`;
  return (
    semver.sort([next, version]).join() === `${version},${next}` &&
    semver.rsort([version, next]).join() === `${next},${version}`
  );
});

TLA.forall(PARTS, (part: number) => {
  if (!isVersion(part, 0, 0)) return true;
  return (
    semver.compareIdentifiers(`${part}`, `${part + 1}`) === -1 &&
    semver.rcompareIdentifiers(`${part}`, `${part + 1}`) === 1 &&
    semver.compareIdentifiers(`${part}`, "beta") === -1
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.coerce(`v${major}.${minor}`)?.version === `${major}.${minor}.0` &&
    semver.coerce(major)?.version === `${major}.0.0` &&
    semver.coerce(`${version} 4.5.6`, { rtl: true })?.version === "4.5.6"
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.valid(`${version}beta`) === null &&
    semver.valid(`${version}beta`, { loose: true }) === `${version}-beta`
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.SEMVER_SPEC_VERSION === "2.0.0" &&
    semver.RELEASE_TYPES.every((kind) => semver.gt(semver.inc(version, kind) ?? "", version)) &&
    patterns[tokens.FULL].test(version) &&
    new RegExp(sources[tokens.FULL]).test(version)
  );
});
