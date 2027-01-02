import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { writeSpecModules } from "../contracts/module-writer";
import { isCompiledBinary } from "../compiled-binary";
import { TlaTypeScriptError } from "../errors";
import { EXIT_STATUS } from "../exit-codes";
import { readContractModule, readSpecProgram, type SpecProgram } from "../contracts/program";
import { hasLanguageImport, isRunnableLanguageFile } from "../contracts/desugar";
import { fileSystem } from "../file-system";

const LANGUAGE_PATH = fileURLToPath(
  new URL(
    isCompiledBinary() ? "../contracts-language/language.ts" : "../src/contracts/language.ts",
    import.meta.url,
  ),
);

/** Whether a file states formulas over a state, which tla-ts translates to TLA+, rather than contracts in TypeScript that runs. */
export const isSpecificationFile = (path: string) => {
  if (!path.endsWith(".tla.ts") || !fileSystem.existsSync(path)) return false;
  const source = fileSystem.readFileSync(path, "utf8");
  return hasLanguageImport(source, path) && !isRunnableLanguageFile(source, path);
};

export const readLanguageFile = (path: string) =>
  readSpecProgram(fileSystem.realpathSync(path), LANGUAGE_PATH);

export const checkSpecification = async <Result>(
  program: SpecProgram,
  configPath: string,
  check: (specPath: string) => Promise<Result>,
) => {
  if (!fileSystem.existsSync(configPath)) {
    throw new TlaTypeScriptError(`Write ${configPath}, which says what to check`);
  }
  const directory = fileSystem.mkdtempSync(
    join(fileSystem.realpathSync(tmpdir()), "tla-ts-specification-"),
  );
  try {
    for (const [name, text] of writeSpecModules(program)) {
      fileSystem.writeFileSync(join(directory, `${name}.tla`), text);
    }
    const specPath = join(directory, `${program.main.moduleName}.tla`);
    fileSystem.copyFileSync(configPath, specPath.replace(/\.tla$/, ".cfg"));
    return await check(specPath);
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};

export const checkContractTrace = async (program: SpecProgram, tracePath: string) => {
  const trace = (await import("./trace-file")).readTraceFile(tracePath);
  const report = await (
    await import("../contracts/trace")
  ).validateContractTrace(readContractModule(program), trace);
  if (report.skipped.length > 0) {
    console.log(
      `tla-ts skipped ${report.skipped.join(", ")}, which it can't evaluate on the trace's values`,
    );
  }
  if (report.omitted.length > 0) {
    console.log(
      `The trace leaves out ${report.omitted.join(", ")}, so tla-ts doesn't check what the contracts say about ${report.omitted.length === 1 ? "it" : "them"}`,
    );
  }
  if (report.mismatch !== undefined) {
    console.log(
      `Error: ${report.mismatch.message}.\nStep ${report.mismatch.step} of the trace:\n${report.mismatch.values.join("\n")}`,
    );
    return EXIT_STATUS.traceMismatch;
  }
  if (report.violation !== undefined) {
    console.log(
      `Error: Invariant ${report.violation.name} is violated at step ${report.violation.step} of the trace.`,
    );
    return EXIT_STATUS.safetyViolation;
  }
  console.log(
    `The contracts allow the trace: ${trace.length === 1 ? "its 1 step keeps" : `all of its ${trace.length} steps keep`} to them.`,
  );
  return EXIT_STATUS.success;
};

export const checkContracts = async (program: SpecProgram, workers: number | undefined) => {
  const report = await (
    await import("../contracts/verify")
  ).verifyContracts({
    contractModule: readContractModule(program),
    workers,
  });
  for (const result of report.results) {
    console.log(
      `${result.status} ${result.name}${result.status === "blocked" ? `: it relies on ${result.blockers.join(", ")}` : ""}`,
    );
    for (const failure of result.failures) {
      console.log(`  ${relative(process.cwd(), failure.path)}:${failure.line} ${failure.message}`);
    }
  }
  for (const assumption of report.assumptions) console.log(`assumed: ${assumption}`);
  const replay = report.replay;
  if (replay.names.length > 0) {
    console.log(`JS.tla ran ${replay.names.join(", ")} through ${replay.states} states`);
  }
  if (replay.skipped.length > 0) {
    console.log(`JS.tla skipped ${replay.skipped.join(", ")}, whose contracts it can't evaluate`);
  }
  if (replay.problem !== undefined) console.log(`JS.tla stopped: ${replay.problem}`);
  const unproved = report.results.filter((result) => result.status !== "proved");
  return unproved.length === 0
    ? replay.problem === undefined
      ? EXIT_STATUS.success
      : EXIT_STATUS.specEvaluationFailure
    : unproved.every((result) => result.kind === "liveness")
      ? EXIT_STATUS.livenessViolation
      : EXIT_STATUS.safetyViolation;
};
