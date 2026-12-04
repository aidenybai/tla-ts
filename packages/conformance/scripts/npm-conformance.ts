import { join } from "node:path";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { runPool, WORKERS } from "./hosts";
import { checkNpmFiles, getNpmFiles, getNpmRepositories } from "./npm-corpus";
import { getNpmConformanceOptions } from "./npm-options";
import { appendNpmResult, createNpmJournal, writeNpmReport } from "./npm-report";

const BATCH_SIZE = 64;

const runNpmConformance = async () => {
  const options = getNpmConformanceOptions(process.argv.slice(2));
  if (!Number.isSafeInteger(WORKERS) || WORKERS < 1)
    throw new TlaConfigError("CONFORMANCE_WORKERS must be a positive integer.");

  const repositories = getNpmRepositories(options.package);
  const cli = join(import.meta.dirname, "../../tla-ts/dist/cli.js");
  if (!fileSystem.existsSync(cli)) throw new TlaConfigError("Run `pnpm build` first.");
  const output = options.output;
  fileSystem.mkdirSync(output, { recursive: true });
  let failedFiles = 0;
  let completedFiles = 0;
  const counts = new Map<string, number>();

  const prepared = await Promise.all(
    repositories.map(async (repository) => {
      const files = await getNpmFiles(repository);
      if (files.length === 0)
        throw new TlaConfigError(`No source/test files for ${repository.packages.join(", ")}`);
      const report = join(output, `${repository.packages[0].replace("/", "__")}.json`);
      return {
        repository,
        files,
        report,
      };
    }),
  );

  const runs = prepared.map((run) => {
    fileSystem.rmSync(run.report, { force: true });
    return {
      repository: run.repository,
      files: run.files,
      report: run.report,
      journal: createNpmJournal(run.report.replace(/\.json$/, ".jsonl"), run.repository, run.files),
    };
  });

  const tasks = runs
    .flatMap((run) =>
      Array.from({ length: Math.ceil(run.files.length / BATCH_SIZE) }, (_value, index) => ({
        run,
        files: run.files.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE),
        index,
      })),
    )
    .sort((left, right) => left.index - right.index);
  const totalFiles = runs.reduce((total, run) => total + run.files.length, 0);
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
          totalFiles,
          completedFiles,
          isComplete: completedFiles === totalFiles,
          counts: Object.fromEntries(
            [...counts].sort((left, right) => left[0].localeCompare(right[0])),
          ),
        },
        null,
        2,
      )}\n`,
    );
  writeSummary();
  console.log(`Checking ${totalFiles} source/test files across ${runs.length} repositories`);
  await runPool(tasks, WORKERS, async (task) => {
    const run = task.run;
    for (const result of await checkNpmFiles(run.repository.directory, task.files)) {
      appendNpmResult(run.journal, result);
      completedFiles++;
      counts.set(result.kind, (counts.get(result.kind) ?? 0) + 1);
      if (result.kind !== "pass") failedFiles++;
      console.log(
        `[${completedFiles}/${totalFiles}] ${result.kind} ${run.repository.packages[0]}/${result.file}`,
      );
    }
    if (run.journal.entries.length === run.files.length) writeNpmReport(run.report, run.journal);
    writeSummary();
  });

  console.log(
    `${totalFiles - failedFiles}/${totalFiles} files passed across ${repositories.length} repositories`,
  );
  process.exitCode = failedFiles === 0 ? 0 : 1;
};

await runNpmConformance();
