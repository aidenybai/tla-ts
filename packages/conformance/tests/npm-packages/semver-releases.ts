import semver from "semver";

let version = "1.2.3";
let isAllowed = true;

export const release = (kind: "major" | "minor" | "patch") => {
  const next = semver.inc(version, kind);
  if (next === null || !semver.lt(next, "3.0.0")) return;
  if (semver.minor(next) > 3 || semver.patch(next) > 4) return;
  isAllowed = semver.gt(next, version) && semver.satisfies(next, ">=1.2.3 <3.0.0");
  version = next;
};

export const isEveryReleaseAllowed = () => isAllowed;
