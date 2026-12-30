import { join } from "node:path";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { runPool, WORKERS } from "./hosts";
import { checkNpmFile, getNpmCoverageNotes, getNpmFiles, getNpmRepositories } from "./npm-corpus";
import { getNpmConformanceOptions } from "./npm-options";
import { appendNpmResult, createNpmJournal, writeNpmReport } from "./npm-report";

const runNpmConformance = async () => {
  const options = getNpmConformanceOptions(process.argv.slice(2));
  if (!Number.isSafeInteger(WORKERS) || WORKERS < 1)
    throw new TlaConfigError("CONFORMANCE_WORKERS must be a positive integer.");

  const repositories = getNpmRepositories(options.package);
  const cli = join(import.meta.dirname, "../../tla-ts/dist/cli.js");
  if (!fileSystem.existsSync(cli)) throw new TlaConfigError("Run `bun run build` first.");
  const output = options.output;
  fileSystem.mkdirSync(output, { recursive: true });
  let failedFiles = 0;
  let completedFiles = 0;
  const counts = new Map<string, number>();

  const prepared = repositories.map((repository) => ({
    repository,
    files: new Array<string>(),
    report: join(output, `${repository.packages[0].replace("/", "__")}.json`),
  }));
  await runPool(prepared, WORKERS, async (run) => {
    const files = await getNpmFiles(run.repository);
    if (files.length === 0)
      throw new TlaConfigError(`No source/test files for ${run.repository.packages.join(", ")}`);
    run.files = files;
  });

  const getCoverageNotes = getNpmCoverageNotes();
  const runs = prepared.map((run) => {
    fileSystem.rmSync(run.report, { force: true });
    return {
      repository: run.repository,
      files: run.files,
      report: run.report,
      journal: createNpmJournal(run.report.replace(/\.json$/, ".jsonl"), run.repository, run.files),
      coverage: getCoverageNotes(run.repository),
    };
  });

  const tasks = runs
    .flatMap((run) => run.files.map((file, index) => ({ run, file, index })))
    .sort((left, right) => left.index - right.index);
  const writeSummary = () =>
    fileSystem.writeFileSync(
      join(output, "summary.json"),
      `${JSON.stringify(
        {
          nodeVersion: process.versions.node,
          packages: repositories.flatMap((repository) => repository.packages),
          totalRepositories: runs.length,
          completedRepositories: runs.filter(
            (run) => run.journal.entries.length === run.files.length,
          ).length,
          totalFiles: tasks.length,
          completedFiles,
          isComplete: completedFiles === tasks.length,
          counts: Object.fromEntries(
            [...counts].sort((left, right) => left[0].localeCompare(right[0])),
          ),
        },
        null,
        2,
      )}\n`,
    );
  writeSummary();
  console.log(`Checking ${tasks.length} source/test files across ${runs.length} repositories`);
  await runPool(tasks, WORKERS, async (task) => {
    const run = task.run;
    const result = await checkNpmFile(
      run.repository.directory,
      task.file,
      run.coverage.get(task.file),
    );
    appendNpmResult(run.journal, result);
    completedFiles++;
    counts.set(result.kind, (counts.get(result.kind) ?? 0) + 1);
    if (result.kind !== "pass") failedFiles++;
    console.log(
      `[${completedFiles}/${tasks.length}] ${result.kind} ${run.repository.packages[0]}/${task.file}`,
    );
    if (run.journal.entries.length === run.files.length) writeNpmReport(run.report, run.journal);
    writeSummary();
  });

  console.log(
    `${tasks.length - failedFiles}/${tasks.length} files passed across ${repositories.length} repositories`,
  );
  process.exitCode = failedFiles === 0 ? 0 : 1;
};

await runNpmConformance();
