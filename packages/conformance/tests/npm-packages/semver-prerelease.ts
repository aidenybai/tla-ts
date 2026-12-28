import semver from "semver";

let isNewEnough = true;

export const install = (version: "1.0.0" | "2.0.0-beta.1") => {
  isNewEnough = semver.satisfies(version, ">=1.0.0") === semver.gte(version, "1.0.0");
};

export const isEveryNewVersionAllowed = () => isNewEnough;
