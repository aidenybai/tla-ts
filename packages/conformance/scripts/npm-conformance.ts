import { join } from "node:path";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { runPool, WORKERS } from "./hosts";
import { checkNpmFile, getNpmFiles, getNpmRepositories } from "./npm-corpus";

const runNpmConformance = async () => {
  const args = process.argv.slice(2);
  if (args.length !== 0 && (args.length !== 2 || args[0] !== "--package"))
    throw new TlaConfigError("Usage: npm-conformance [--package <name>]");
  if (!Number.isSafeInteger(WORKERS) || WORKERS < 1)
    throw new TlaConfigError("CONFORMANCE_WORKERS must be a positive integer.");

  const repositories = getNpmRepositories(args[1]);
  const cli = join(import.meta.dirname, "../../tla-ts/dist/cli.js");
  if (!fileSystem.existsSync(cli)) throw new TlaConfigError("Run `pnpm build` first.");
  const output = join(import.meta.dirname, "../.results/npm");
  fileSystem.mkdirSync(output, { recursive: true });
  let failedFiles = 0;
  let completedFiles = 0;
  const counts = new Map<string, number>();

  const runs = await Promise.all(
    repositories.map(async (repository) => {
      const files = await getNpmFiles(repository);
      if (files.length === 0)
        throw new TlaConfigError(`No source/test files for ${repository.packages.join(", ")}`);
      const report = join(output, `${repository.packages[0].replace("/", "__")}.json`);
      return {
        repository,
        files,
        results: new Array<Awaited<ReturnType<typeof checkNpmFile>>>(),
        report,
        journal: report.replace(/\.json$/, ".jsonl"),
      };
    }),
  );

  for (const run of runs) {
    fileSystem.rmSync(run.report, { force: true });
    fileSystem.writeFileSync(
      run.journal,
      `${JSON.stringify({ packages: run.repository.packages, repository: run.repository.repository, commit: run.repository.commit, files: run.files })}\n`,
    );
  }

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
          completedRepositories: runs.filter((run) => run.results.length === run.files.length)
            .length,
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
    const result = await checkNpmFile(run.repository.directory, task.file);
    run.results.push(result);
    completedFiles++;
    counts.set(result.kind, (counts.get(result.kind) ?? 0) + 1);
    if (result.kind !== "pass") failedFiles++;
    console.log(
      `[${completedFiles}/${tasks.length}] ${result.kind} ${run.repository.packages[0]}/${task.file}`,
    );
    fileSystem.appendFileSync(run.journal, `${JSON.stringify(result)}\n`);
    writeSummary();
    if (run.results.length !== run.files.length) return;
    fileSystem.writeFileSync(
      run.report,
      `${JSON.stringify(
        {
          packages: run.repository.packages,
          repository: run.repository.repository,
          commit: run.repository.commit,
          totalFiles: run.files.length,
          completedFiles: run.results.length,
          results: run.results.toSorted((left, right) => left.file.localeCompare(right.file)),
        },
        null,
        2,
      )}\n`,
    );
  });

  console.log(
    `${tasks.length - failedFiles}/${tasks.length} files passed across ${repositories.length} repositories`,
  );
  process.exitCode = failedFiles === 0 ? 0 : 1;
};

await runNpmConformance();
