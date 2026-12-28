import { expect, it } from "vite-plus/test";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { NPM_STUDIES } from "../npm-studies";
import { MEASURED_STUDIES } from "../measurements/model";
import { STUDY_REVISIONS } from "../study-revisions";
import { getNpmDirectory, getNpmRepositories } from "../scripts/npm-corpus";
import { getStudyRevision, getStudyRepository } from "../scripts/study-revision";

it("keeps the original checkout and patch when the revision flag is absent", () => {
  const repository = getNpmRepositories("lodash")[0];
  expect(getStudyRevision([])).toBeUndefined();
  expect(getStudyRepository([repository], "lodash", undefined)).toBe(repository);
});

it("uses the same commit for the source and checkout directory", () => {
  const repository = getNpmRepositories("lodash")[0];
  const revision = getStudyRevision(["--revision", "lodash-map"]);
  const pin = getStudyRepository([repository], "lodash", revision);
  expect(pin.commit).toBe(revision?.commit);
  expect(pin.directory).toBe(getNpmDirectory(repository.repository, pin.commit));
  expect(pin.commit).not.toBe(repository.commit);
});

it("rejects missing, ambiguous and unknown revision requests", () => {
  expect(() => getStudyRevision(["--revision"])).toThrow(TlaConfigError);
  expect(() => getStudyRevision(["--revision=lodash-map"])).toThrow(TlaConfigError);
  expect(() => getStudyRevision(["lodash-map"])).toThrow(TlaConfigError);
  expect(() => getStudyRevision(["--revision", "lodash-map", "underscore"])).toThrow(
    TlaConfigError,
  );
  expect(() => getStudyRevision(["--revision", "no-such-study"])).toThrow(TlaConfigError);
});

it("pairs each revised patch with exactly one existing study", () => {
  const studies = [...NPM_STUDIES, ...MEASURED_STUDIES];
  for (const entry of STUDY_REVISIONS) {
    const revision = entry[1];
    const matches = studies.filter((study) => (study.slug ?? study.name) === entry[0]);
    expect(matches).toHaveLength(1);
    expect(revision.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(revision.changes.patch ?? matches[0].patch).toMatch(/^diff --git /);
  }
});
