import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { NPM_FUZZ_STUDIES } from "../fuzz-studies";
import { NPM_STUDIES } from "../npm-studies";
import { checkNpmFile, fetchNpmRepository, getNpmRepositories } from "./npm-corpus";
import { getStudyRepository, getStudyRevision } from "./study-revision";
import { buildStudy, checkOutStudy, createStudyDirectory } from "./npm-study";

process.env.TZ = "UTC";

const repositories = [
  ...getNpmRepositories(),
  ...getNpmRepositories(undefined, join(import.meta.dirname, "../npm-extra-repositories.json")),
];

const args = process.argv.slice(2);
const revision = args[0] === "--study" ? undefined : getStudyRevision(args);
const slug = args[0] === "--study" ? args[1] : revision?.slug;
const allStudies = [...NPM_STUDIES, ...NPM_FUZZ_STUDIES];
const studies =
  args.length === 0
    ? allStudies
    : allStudies.filter((study) => (study.slug ?? study.name) === slug);
if (args.length !== 0 && studies.length !== 1)
  throw new TlaConfigError(`Unknown npm study: ${slug}`);

for (const original of studies) {
  const study = revision ? { ...original, ...revision.changes } : original;
  const repository = getStudyRepository(repositories, study.name, revision);
  if (!fileSystem.existsSync(join(repository.directory, ".git")))
    await fetchNpmRepository(repository);
  const directory = createStudyDirectory();
  try {
    checkOutStudy(study, repository, directory);
    fileSystem.writeFileSync(
      join(directory, "replay.ts"),
      `${study.model}\nawait ${study.action};\nconsole.log(JSON.stringify([${study.observation}, ${study.invariant}()]));\n`,
    );
    for (const isPatched of [false, true]) {
      if (isPatched)
        execFileSync("git", ["apply", "-"], {
          cwd: join(directory, "package"),
          input: study.patch,
        });
      buildStudy(study, directory);
      const replay = execFileSync(process.execPath, ["replay.ts"], {
        cwd: directory,
        encoding: "utf8",
      });
      const expected = JSON.stringify([isPatched ? study.expected : study.actual, isPatched]);
      if (replay.trim() !== expected)
        throw new TlaConfigError(
          `${study.name} returned ${replay.trim()} in Node. Expected ${expected}.`,
        );
      const result = await checkNpmFile(directory, "model.ts");
      const hasExpectedVerdict = isPatched
        ? result.kind === "pass" &&
          result.stdout.includes("Model checking completed. No error has been found.") &&
          result.stdout.includes(`, ${study.states} distinct states found,`)
        : result.kind === "failure" &&
          result.stdout.includes(`Error: Invariant ${study.invariant} is violated.`) &&
          result.stdout
            .replace(/ line \d+, col \d+ to line \d+, col \d+ of module ProgramCode>/, ">")
            .includes(study.trace);
      if (!hasExpectedVerdict)
        throw new TlaConfigError(`${study.name}\n${result.stdout}\n${result.stderr}`);
    }
    console.log(
      `${study.name} ${repository.commit}  ${study.action}  ${study.invariant} failed before and passed after the patch in Node and TLA-ts`,
    );
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
}
