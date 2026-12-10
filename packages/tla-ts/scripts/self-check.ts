import { readdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { EXIT_STATUS } from "../src/exit-codes";
import { runConcurrently, runProcess } from "./corpora";

interface Checked {
  path: string;
  verdict: "pass" | "fault" | "stop" | "error";
  lines: string[];
}

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const CLI_PATH = join(PACKAGE_DIRECTORY, "dist/cli.js");

const paths =
  process.argv.length > 2
    ? process.argv.slice(2)
    : readdirSync(join(PACKAGE_DIRECTORY, "src"), { recursive: true, encoding: "utf8" })
        .filter((path) => path.endsWith(".ts") && !path.endsWith(".d.ts"))
        .map((path) => join("src", path))
        .toSorted();

const checked: Checked[] = [];
await runConcurrently(paths, Math.max(1, Math.floor(availableParallelism() / 2)), async (path) => {
  const run = await runProcess(process.execPath, [CLI_PATH, "-workers", "1", path], {
    directory: PACKAGE_DIRECTORY,
  });
  const lines = run.output.split("\n");
  const fault = lines.findIndex((line) => line.startsWith('"') && line.includes(" throws: "));
  const faultEnd = lines.findIndex(
    (line, index) => index > fault && (line.startsWith('"') || line.startsWith("Error:")),
  );
  const verdict =
    run.exitCode === EXIT_STATUS.success
      ? "pass"
      : run.exitCode === EXIT_STATUS.assumptionViolation
        ? "fault"
        : run.exitCode === EXIT_STATUS.specEvaluationFailure
          ? "stop"
          : "error";
  checked.push({
    path,
    verdict,
    lines:
      verdict === "fault" && fault !== -1
        ? lines.slice(fault, faultEnd)
        : verdict === "error"
          ? lines.filter((line) => /^(Tla[A-Za-z]*Error|Error):/.test(line)).slice(0, 1)
          : [],
  });
});

const sorted = checked.toSorted((left, right) => (left.path < right.path ? -1 : 1));
for (const result of sorted.filter(
  (innerResult) => innerResult.verdict === "fault" || innerResult.verdict === "error",
)) {
  console.log(`${result.verdict} ${result.path}`);
  for (const line of result.lines) console.log(`  ${line}`);
}
const counts = Map.groupBy(sorted, (result) => result.verdict);
process.exitCode = counts.has("fault") || counts.has("error") ? 1 : 0;
console.log(
  `passes: ${counts.get("pass")?.length ?? 0}, faults: ${counts.get("fault")?.length ?? 0}, stops: ${counts.get("stop")?.length ?? 0}, errors: ${counts.get("error")?.length ?? 0}`,
);
