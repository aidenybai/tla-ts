import ts from "@typescript/typescript6";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { writeSpecModules } from "../contracts/module-writer";
import type { UseFiles } from "../contracts/replay";
import { TlaTypeScriptError } from "../errors";
import { EXIT_STATUS } from "../exit-codes";
import { LANGUAGE_MODULES, readSpecProgram, type SpecProgram } from "../contracts/program";
import { fileSystem } from "../file-system";

const LANGUAGE_PATH = fileURLToPath(new URL("../src/contracts/language.ts", import.meta.url));

const isLanguageImport = (statement: ts.Statement) => {
  if (
    !ts.isImportDeclaration(statement) ||
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    !LANGUAGE_MODULES.includes(statement.moduleSpecifier.text)
  ) {
    return false;
  }
  const bindings = statement.importClause?.namedBindings;
  return (
    bindings !== undefined &&
    ts.isNamedImports(bindings) &&
    bindings.elements.some((element) => (element.propertyName ?? element.name).text === "TLA")
  );
};

export const isLanguageFile = (path: string) =>
  path.endsWith(".tla.ts") &&
  fileSystem.existsSync(path) &&
  ts
    .createSourceFile(path, fileSystem.readFileSync(path, "utf8"), ts.ScriptTarget.ESNext)
    .statements.some(isLanguageImport);

export const readLanguageFile = (path: string) =>
  readSpecProgram(fileSystem.realpathSync(path), LANGUAGE_PATH);

const useFiles: UseFiles = async (files, use) => {
  const directory = fileSystem.mkdtempSync(
    join(fileSystem.realpathSync(tmpdir()), "tla-ts-specification-"),
  );
  try {
    for (const [name, text] of files) fileSystem.writeFileSync(join(directory, name), text);
    return await use(directory);
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};

export const checkSpecification = async <Result>(
  program: SpecProgram,
  configPath: string,
  check: (specPath: string) => Promise<Result>,
) => {
  if (!fileSystem.existsSync(configPath)) {
    throw new TlaTypeScriptError(`Write ${configPath}, which says what to check`);
  }
  const files = new Map(
    Array.from(writeSpecModules(program), (entry) => [`${entry[0]}.tla`, entry[1]]),
  );
  return useFiles(files, (directory) => {
    const specPath = join(directory, `${program.main.moduleName}.tla`);
    fileSystem.copyFileSync(configPath, specPath.replace(/\.tla$/, ".cfg"));
    return check(specPath);
  });
};

export const checkContracts = async (program: SpecProgram, workers: number | undefined) => {
  const report = await (
    await import("../contracts/verify")
  ).verifyContracts({
    program,
    workers,
    useFiles,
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
    console.log(
      `JS.tla ran ${replay.names.join(", ")} through ${replay.states} states${replay.isClockStopped ? " with the clock stopped" : ""}`,
    );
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
