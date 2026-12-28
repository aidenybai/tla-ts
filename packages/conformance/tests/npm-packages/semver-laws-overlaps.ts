import semver from "semver";
import { TLA } from "tla";
import { isVersion, PARTS } from "./semver-parts";

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.gtr(`${major + 1}.0.0`, `~${version}`) &&
    semver.outside(`${major + 1}.0.0`, `~${version}`, ">") &&
    !semver.gtr(version, `~${version}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.ltr(version, `>${version}`) &&
    semver.outside(version, `>${version}`, "<") &&
    !semver.ltr(version, `>=${version}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return (
    semver.intersects(`^${version}`, `>=${version}`) &&
    !semver.intersects(`<${version}`, `>${version}`)
  );
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return semver.subset(`~${version}`, `^${version}`) === (major > 0 || minor > 0);
});

TLA.forall(PARTS, PARTS, PARTS, (major: number, minor: number, patch: number) => {
  if (!isVersion(major, minor, patch)) return true;
  const version = `${major}.${minor}.${patch}`;
  return semver.subset(version, `>=${version}`) && !semver.subset(`>=${version}`, version);
});
