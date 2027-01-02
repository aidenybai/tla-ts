import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { compilePageFile } from "../src/cli/page";
import { prepareWebRuntime } from "../src/compile";
import { check } from "../src/parallel";
import { prove } from "../src/prover/prove";
import { compileProofSpec } from "../src/typescript/proof";
import type { WebProgramRuntime } from "../src/typescript/spec/web-program";
import { CONFORMANCE_DIRECTORY } from "./corpora";
import { ScriptUsageError } from "./errors";

const TOURS_DIRECTORY = join(CONFORMANCE_DIRECTORY, "tours");
const RECORD_PATH = join(CONFORMANCE_DIRECTORY, "tours.json");

type Tour =
  | { kind: "held"; file: string; states: number }
  | { kind: "violated"; file: string; invariant: string; acts: string[] }
  | { kind: "stopped"; file: string; reason: string }
  | { kind: "proved"; file: string; obligations: number }
  | { kind: "unproved"; file: string; failed: number };

const checkPage = async (web: WebProgramRuntime, file: string): Promise<Tour> => {
  const result = await check(compilePageFile(web, join(TOURS_DIRECTORY, file)));
  if (result.violation !== undefined) {
    return {
      kind: "violated",
      file,
      invariant: result.violation.name,
      acts: result.violation.trace.map((step) => String(step.state.act)),
    };
  }
  return result.failure === undefined
    ? { kind: "held", file, states: result.distinctStates }
    : { kind: "stopped", file, reason: result.failure.message };
};

const proveModule = async (file: string): Promise<Tour> => {
  const source = readFileSync(join(TOURS_DIRECTORY, file), "utf8");
  const result = await prove(compileProofSpec({ source, fileName: file }));
  const failed = result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  ).length;
  return failed === 0
    ? { kind: "proved", file, obligations: result.obligations.length }
    : { kind: "unproved", file, failed };
};

const isRecorded = process.argv.includes("--record");
const names = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
if (isRecorded && names.length > 0) {
  throw new ScriptUsageError("--record needs every tour, so it takes no names");
}
const files = readdirSync(TOURS_DIRECTORY)
  .filter((file) => /\.(?:html|ts)$/.test(file))
  .filter((file) => names.length === 0 || names.includes(basename(file)));
const recorded: Tour[] = isRecorded ? [] : JSON.parse(readFileSync(RECORD_PATH, "utf8"));
const web = await prepareWebRuntime();
const tours: Tour[] = [];
for (const file of files) {
  const start = performance.now();
  const tour = await (file.endsWith(".ts") ? proveModule(file) : checkPage(web, file));
  tours.push(tour);
  const expected = recorded.find((other) => other.file === file);
  const isSame = isRecorded || JSON.stringify(expected) === JSON.stringify(tour);
  if (!isSame) process.exitCode = 1;
  const seconds = Math.round((performance.now() - start) / 1000);
  console.log(`${isSame ? "SAME" : "DIFF"} ${JSON.stringify(tour)} ${seconds} s`);
  if (!isSame) console.log(`  recorded ${JSON.stringify(expected)}`);
}
if (isRecorded) writeFileSync(RECORD_PATH, `${JSON.stringify(tours, null, 2)}\n`);
