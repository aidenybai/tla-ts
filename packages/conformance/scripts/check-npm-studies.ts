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

const [part, parts] = (process.env.PART ?? "0/1").split("/").map(Number);
let bad = 0;
for (const original of studies.filter((_study, index) => index % parts === part)) {
  const label = original.slug ?? original.name;
  try {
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
      const times: number[] = [];
      const results = [];
      for (const native of [undefined, process.env.TLA_BINARY]) {
        if (native === undefined) delete process.env.TLA_NATIVE;
        else process.env.TLA_NATIVE = native;
        const start = performance.now();
        results.push(await checkNpmFile(directory, "model.ts"));
        times.push(performance.now() - start);
      }
      const clean = (text: string) => text.replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d|\(node:\d+\)|pid: \d+|\b\d+(min |ms|s\b)|^(Running |TLC2 Version|Starting\.\.\.|Finished in |Progress).*$/gm, "");
      const [onNode, result] = results;
      const isSame = onNode.exit === result.exit && clean(onNode.stdout) === clean(result.stdout) && clean(onNode.stderr) === clean(result.stderr);
      console.log(`STUDY ${JSON.stringify([label, isPatched, isSame ? "same" : "DIFF", ...times.map(Math.round), onNode.kind, result.kind])}`);
      if (!isSame) console.log(`DIFFTEXT ${label} ${JSON.stringify([onNode.exit, onNode.stdout.slice(-1500), onNode.stderr.slice(-1500), result.exit, result.stdout.slice(-1500), result.stderr.slice(-1500)])}`);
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
  } catch (error) {
    bad++;
    console.log(`STUDYFAIL ${label} ${String(error instanceof Error ? error.message : error).slice(0, 1500).replaceAll("\n", " | ")}`);
  }
}
console.log(`PART done, ${bad} failed`);
