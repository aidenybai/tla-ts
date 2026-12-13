import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { NPM_STUDIES } from "../npm-studies";
import { checkNpmFile, fetchNpmRepository, getNpmRepositories } from "./npm-corpus";

process.env.TZ = "UTC";

for (const study of NPM_STUDIES) {
  const [repository] = getNpmRepositories(study.name);
  if (!fileSystem.existsSync(join(repository.directory, ".git")))
    await fetchNpmRepository(repository);
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "npm-study-"));
  try {
    const source = join(directory, "package");
    execFileSync("git", ["clone", "--quiet", "--no-checkout", repository.directory, source]);
    execFileSync(
      "git",
      [
        "restore",
        "--source",
        repository.commit,
        "--worktree",
        "--",
        study.name === "date-fns" ? study.file : ".",
      ],
      { cwd: source },
    );
    fileSystem.writeFileSync(join(directory, "model.ts"), study.model);
    fileSystem.writeFileSync(
      join(directory, "replay.ts"),
      `${study.model}\nawait ${study.action};\nconsole.log(JSON.stringify([${study.observation}, ${study.invariant}()]));\n`,
    );
    for (const isPatched of [false, true]) {
      if (isPatched) execFileSync("git", ["apply", "-"], { cwd: source, input: study.patch });
      if (study.isBundled)
        execFileSync("bun", [
          "build",
          join(source, study.file),
          "--target=browser",
          "--define=process:undefined",
          "--format=esm",
          "--outfile",
          join(directory, "module.js"),
        ]);
      if (study.record) {
        fileSystem.writeFileSync(join(directory, "record.ts"), study.record);
        const outputs = execFileSync(process.execPath, ["record.ts"], {
          cwd: directory,
          encoding: "utf8",
        });
        fileSystem.writeFileSync(
          join(directory, "outputs.ts"),
          `export const outputs = ${outputs.trim()};\n`,
        );
      }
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
