import semver, { Comparator, Range } from "semver";
import { TLA } from "tla";
import { isVersion, PARTS } from "./semver-parts";

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.minVersion(`>=${version}`)?.version === version &&
    semver.minVersion(`>${version}`)?.version === `${major}.${minor}.${patch + 1}`
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.validRange(`>=${version}`) === (major + minor + patch === 0 ? "*" : `>=${version}`) &&
    semver.validRange(`${version} or so`) === null
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.toComparators(`>=${version}`)[0]?.join() ===
    (major + minor + patch === 0 ? "" : `>=${version}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    new Comparator(`>${version}`).test(`${major + 1}.0.0`) &&
    !new Comparator(`>${version}`).test(version) &&
    new Comparator(`>${version}`).intersects(new Comparator(`>=${version}`))
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    new Range(version).test(version) &&
    new Range(`>=${version}`).intersects(new Range(`<=${version}`)) &&
    new Range(`=${version}`).range === version
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return semver.simplifyRange([version], `>=${version} || <0.0.0`) === "*";
});
