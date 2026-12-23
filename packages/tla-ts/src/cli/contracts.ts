import ts from "@typescript/typescript6";
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT_STATUS } from "../exit-codes";
import { fileSystem } from "../file-system";

export const isContractFile = (path: string) =>
  path.endsWith(".tla.ts") &&
  fileSystem.existsSync(path) &&
  ts
    .preProcessFile(fileSystem.readFileSync(path, "utf8"))
    .importedFiles.some((file) => file.fileName === "tla-ts");

export const checkContracts = async (path: string, workers: number | undefined) => {
  const report = await (
    await import("../contracts/verify")
  ).verifyContracts({
    path: fileSystem.realpathSync(path),
    languagePath: fileURLToPath(new URL("../src/contracts/language.ts", import.meta.url)),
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
