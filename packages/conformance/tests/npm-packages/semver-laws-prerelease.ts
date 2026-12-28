import semver from "semver";
import { TLA } from "tla";

type Release = "major" | "minor" | "patch";
type Version = "0.9.9" | "1.2.3" | "1.2.3-beta.1" | "2.0.0+build.5";

TLA.forall((version: Version, release: Release) => {
  const next = semver.inc(version, release);
  return next !== null && semver.satisfies(version, "*") && semver.satisfies(next, `>${version}`);
});
