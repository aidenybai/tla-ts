import semver, { SemVer } from "semver";

const patterns: RegExp[] = Reflect.get(semver, "re");
const sources: string[] = Reflect.get(semver, "src");
const tokens: Record<"FULL" | "NUMERICIDENTIFIER", number> = Reflect.get(semver, "tokens");

// HACK: the first call moves lastIndex of the shared regular expression to -1, where every call leaves it
semver.coerce("1", { rtl: true });

let major = 0;
let minor = 0;
let patch = 0;
let candidate = 0;
let released = 0;

const isSafe = (part: number) => part >= 0 && part < Number.MAX_SAFE_INTEGER;

const areSafe = () => isSafe(major) && isSafe(minor) && isSafe(patch) && isSafe(candidate);

const writeRelease = () => `${major}.${minor}.${patch}`;

const writeCandidate = () => `${writeRelease()}-rc.${candidate}`;

const isSmall = (part: number) => part >= 0 && part < 2;

const areSmall = () => isSmall(major) && isSmall(minor) && isSmall(patch) && isSmall(candidate);

const read = (text: string | null) => {
  const version = new SemVer(text ?? "");
  major = version.major;
  minor = version.minor;
  patch = version.patch;
  candidate = Number(version.prerelease[1] ?? 0);
};

export const releaseMajor = () => {
  if (!areSmall()) return;
  released += 1 - minor - patch - candidate;
  read(semver.inc(writeRelease(), "major"));
};

export const releaseMinor = () => {
  if (!areSmall()) return;
  released += 1 - patch - candidate;
  read(semver.inc(writeRelease(), "minor"));
};

export const releasePatch = () => {
  if (!areSmall()) return;
  released += 1 - candidate;
  read(semver.inc(writeRelease(), "patch"));
};

export const releaseCandidate = () => {
  if (!areSmall()) return;
  released += 1;
  read(semver.inc(writeCandidate(), "prerelease"));
};

export const isEveryReleaseKept = () => released === major + minor + patch + candidate;

export const areKept = () => areSafe();

export const isParsed = () =>
  !areSafe() ||
  (semver.parse(writeCandidate())?.version === writeCandidate() &&
    semver.valid(`v${writeCandidate()}+build`) === writeCandidate() &&
    semver.clean(` =v${writeRelease()} `) === writeRelease());

export const arePartsRight = () =>
  !areSafe() ||
  (semver.major(writeCandidate()) === major &&
    semver.minor(writeCandidate()) === minor &&
    semver.patch(writeCandidate()) === patch);

export const isPrereleaseRight = () =>
  !areSafe() ||
  (semver.prerelease(writeCandidate())?.join() === `rc,${candidate}` &&
    semver.prerelease(writeRelease()) === null);

export const isReleaseRight = () =>
  !areSafe() ||
  (semver.inc(writeRelease(), "major") === `${major + 1}.0.0` &&
    semver.inc(writeRelease(), "minor") === `${major}.${minor + 1}.0` &&
    semver.inc(writeRelease(), "patch") === `${major}.${minor}.${patch + 1}`);

export const isEarlyReleaseRight = () =>
  !areSafe() ||
  (semver.inc(writeRelease(), "premajor", "rc") === `${major + 1}.0.0-rc.0` &&
    semver.inc(writeRelease(), "preminor", "rc") === `${major}.${minor + 1}.0-rc.0` &&
    semver.inc(writeRelease(), "prepatch", "rc") === `${major}.${minor}.${patch + 1}-rc.0`);

export const isCandidateRight = () =>
  !areSafe() ||
  (semver.inc(writeCandidate(), "prerelease") === `${writeRelease()}-rc.${candidate + 1}` &&
    semver.inc(writeCandidate(), "patch") === writeRelease() &&
    semver.inc(writeCandidate(), "release") === writeRelease());

export const isTruncated = () =>
  !areSafe() ||
  (semver.truncate(writeCandidate(), "major") === `${major}.0.0` &&
    semver.truncate(writeCandidate(), "minor") === `${major}.${minor}.0` &&
    semver.truncate(writeCandidate(), "patch") === writeRelease());

export const isCoerced = () =>
  !areSafe() || semver.coerce(`v${major}.${minor} out`)?.version === `${major}.${minor}.0`;

export const isCandidateEarlier = () =>
  !areSafe() ||
  (semver.lt(writeCandidate(), writeRelease()) &&
    new SemVer(writeCandidate()).comparePre(`${writeRelease()}-rc.${candidate + 1}`) === -1 &&
    new SemVer(writeCandidate()).compareMain(writeRelease()) === 0);

export const isTextKept = () =>
  !areSafe() || new SemVer(`${writeCandidate()}+build`).toString() === writeCandidate();

export const isOptionRead = () =>
  !areSafe() ||
  (semver.parse(`=v${writeRelease()}rc.${candidate}`, { loose: true })?.version ===
    writeCandidate() &&
    semver.parse(`${writeRelease()}rc.${candidate}`) === null &&
    semver.coerce(`v${writeCandidate()} out`, { includePrerelease: true })?.version ===
      writeCandidate());

export const isLastVersionRead = () =>
  !areSafe() || semver.coerce(`v7 then ${major}.4.2`, { rtl: true })?.version === `${major}.4.2`;

export const isMatched = () =>
  !areSafe() ||
  (patterns[tokens.FULL].test(writeCandidate()) &&
    sources[tokens.NUMERICIDENTIFIER] === "0|[1-9]\\d*");

export const areConstantsRight = () =>
  semver.SEMVER_SPEC_VERSION === "2.0.0" &&
  semver.RELEASE_TYPES.join() === "major,premajor,minor,preminor,patch,prepatch,prerelease";
