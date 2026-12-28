import semver from "semver";
import { TLA } from "tla";
import { isVersion, PARTS } from "./semver-parts";

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.satisfies(version, `^${version}`) &&
    semver.satisfies(version, `~${version}`) &&
    !semver.satisfies(version, `>${version}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.satisfies(`${major}.${minor + 1}.0`, `^${version}`) === major > 0 &&
    !semver.satisfies(`${major + 1}.0.0`, `^${version}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.satisfies(`${major}.${minor}.${patch + 1}`, `~${version}`) &&
    !semver.satisfies(`${major}.${minor + 1}.0`, `~${version}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.satisfies(version, `${major}.${minor}.x`) &&
    semver.satisfies(version, `${major}.x || 0.0.0`) &&
    semver.satisfies(version, `${major}.${minor} - ${major + 1}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    !semver.satisfies(`${version}-beta`, "*") &&
    semver.satisfies(`${version}-beta`, "*", { includePrerelease: true })
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  const next = `${major}.${minor}.${patch + 1}`;
  return (
    semver.maxSatisfying([version, next], `~${version}`) === next &&
    semver.minSatisfying([version, next], `~${version}`) === version &&
    semver.maxSatisfying([version], `>${version}`) === null
  );
});
