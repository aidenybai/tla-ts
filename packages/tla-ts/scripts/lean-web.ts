import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import { compileToJsTla } from "../src/typescript/spec/compile";
import { getAgentSteps, getScriptSteps, prepareRuntime } from "../src/typescript/spec/prepare";
import { parsePrintedUnits } from "../src/values";
import { CONFORMANCE_DIRECTORY } from "./corpora";
import { ScriptUsageError } from "./errors";

type Outcome = "pass" | "wrong" | "refused" | "skipped";

interface ProgramRun {
  outcome: Outcome;
  lines: string[];
}

interface KnownDifference {
  outcome: Outcome;
  reason: string;
}

interface Program {
  body: string;
  expected: Map<string, string[]>;
}

process.env.TZ = "UTC";

// https://github.com/vjeux/lean-web/tree/aa99abf91f02be3db8a5c37e3d9638d5381f3f44/tests/profiles
const PROGRAMS_DIRECTORY = join(CONFORMANCE_DIRECTORY, "lean-web");
const PRELUDE_NAME = "prelude.js";
const PRELUDE = readFileSync(join(PROGRAMS_DIRECTORY, PRELUDE_NAME), "utf8");
const KNOWN_DIFFERENCES: Record<string, KnownDifference> = JSON.parse(
  readFileSync(join(CONFORMANCE_DIRECTORY, "lean-web.json"), "utf8"),
);
const RUNTIME = prepareRuntime(join(import.meta.dirname, "../ecmascript"));
const HOST = ts.transpileModule(
  readFileSync(join(CONFORMANCE_DIRECTORY, "test262-host.ts"), "utf8"),
  { compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } },
).outputText;

const ENGINES = ["v8", "spidermonkey", "javascriptcore", "test262"];
const COMPARED_ENGINES = ["v8", "test262"];
const PRINTED = "PrintT(r.s.out)";
const STEPS = getScriptSteps(PRINTED).replace(
  "ClockTrace(r.s) /\\",
  () => `${PRINTED} /\\ ClockTrace(r.s) /\\`,
);

const readProgram = (name: string): Program => {
  const text = readFileSync(join(PROGRAMS_DIRECTORY, name), "utf8").trimEnd();
  const start = text.lastIndexOf("\n/* ");
  if (start === -1) throw new ScriptUsageError(`${name} records no output`);
  const expected = new Map<string, string[]>();
  let engines: string[] = [];
  for (const line of text.slice(start + 4, text.lastIndexOf("\n*/")).split("\n")) {
    const labels = line.endsWith(":") ? line.slice(0, -1).split(", ") : [];
    if (labels.length > 0 && labels.every((label) => label === "all" || ENGINES.includes(label))) {
      engines = labels.includes("all") ? ENGINES : labels;
      for (const engine of engines) expected.set(engine, []);
    } else {
      for (const engine of engines) expected.get(engine)?.push(line);
    }
  }
  return { body: text.slice(0, start), expected };
};

const hasDirective = (body: string, directive: string) =>
  body.split("\n").includes(`// ${directive}`);

const getPrintedLines = (text: string) =>
  [...text.replace(/^\s*<<|>>\s*$/g, "").matchAll(/<<[\d,\s]*>>/g)].map(
    (match) => parsePrintedUnits(match[0]) ?? "",
  );

const compileProgram = (body: string, isParsed: boolean) => {
  const isModule = hasDirective(body, "mode: module");
  const strict = hasDirective(body, "mode: strict") ? '"use strict";' : "";
  const host = body.includes("$262") ? HOST : "";
  return compileToJsTla(
    isParsed ? `${strict}\n${body}` : `${strict}${host}\n${PRELUDE}\n${body}`,
    "test262.js",
    RUNTIME,
    {
      isModule,
      model: {
        steps: STEPS,
        agentSteps: getAgentSteps({ kind: "check", ended: PRINTED }),
        entries: [],
        isTest262Host: true,
        candidates: [],
      },
    },
  );
};

const runProgram = async (body: string): Promise<ProgramRun> => {
  if (hasDirective(body, "later")) return { outcome: "skipped", lines: ["runs several scripts"] };
  const isParsed = hasDirective(body, "parse");
  try {
    const spec = compileProgram(body, isParsed);
    if (isParsed) return { outcome: "pass", lines: ["is a program"] };
    const prints: string[] = [];
    const result = await check({ ...spec, onPrint: (text) => prints.push(text) });
    const lines = getPrintedLines(prints[0] ?? "");
    if (result.failure === undefined) return { outcome: "pass", lines };
    const thrown = /^\[\s*name \|->\s*<<([^>]*)>>/.exec(prints.at(-1) ?? "");
    return thrown !== null && result.failure.message.includes("the script threw an exception")
      ? { outcome: "pass", lines: [...lines, `throws ${parsePrintedUnits(thrown[1]) ?? ""}`] }
      : { outcome: "refused", lines: [result.failure.message] };
  } catch (error) {
    if (!(error instanceof TlaTypeScriptError)) throw error;
    return isParsed && !error.message.includes("tla-ts can't")
      ? { outcome: "pass", lines: ["is no program"] }
      : { outcome: "refused", lines: [error.message] };
  }
};

const prefixes = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));

const compareProgram = async (name: string): Promise<ProgramRun> => {
  const known = KNOWN_DIFFERENCES[name];
  if (known?.outcome === "skipped" && !prefixes.includes(name)) {
    return { outcome: "skipped", lines: [known.reason] };
  }
  const program = readProgram(name);
  const run = await runProgram(program.body);
  if (run.outcome !== "pass") return run;
  const printed = run.lines.join("\n");
  return COMPARED_ENGINES.some((engine) => program.expected.get(engine)?.join("\n") === printed)
    ? run
    : { ...run, outcome: "wrong" };
};

const [shard, shardCount] = (
  process.argv.find((argument) => /^--shard=\d+\/\d+$/.test(argument)) ?? "--shard=1/1"
)
  .slice("--shard=".length)
  .split("/")
  .map(Number);
const names = readdirSync(PROGRAMS_DIRECTORY)
  .filter((name) => name.endsWith(".js") && name !== PRELUDE_NAME)
  .filter((name) => prefixes.length === 0 || prefixes.some((prefix) => name.startsWith(prefix)))
  .sort()
  .filter((_name, index) => index % shardCount === shard - 1);

const counts = new Map<string, number>();
let unexpectedCount = 0;
for (const name of names) {
  const run = await compareProgram(name);
  counts.set(run.outcome, (counts.get(run.outcome) ?? 0) + 1);
  const known = KNOWN_DIFFERENCES[name];
  if (run.outcome === "skipped" || (known?.outcome ?? "pass") === run.outcome) continue;
  unexpectedCount++;
  console.log(
    `${run.outcome.toUpperCase()} ${name}${known ? `, recorded as ${known.outcome}` : ""}`,
  );
  for (const line of run.lines) console.log(`  ${line}`);
}
console.log(
  `${names.length} programs: ${[...counts].map((entry) => `${entry[1]} ${entry[0]}`).join(", ")}; ${unexpectedCount} unexpected`,
);
process.exit(names.length === 0 || unexpectedCount > 0 ? 1 : 0);
