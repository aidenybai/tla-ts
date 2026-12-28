import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, it } from "vite-plus/test";

interface Outcome {
  status: string;
  message: string | undefined;
  distinct: number;
  generated: number;
  trace: Record<string, string>[] | undefined;
}

interface Run {
  name: string;
  source?: string;
  replace?: [string, string];
  stop?: string;
  isSlow?: boolean;
  wrong?: string;
}

interface ScriptRun extends Run {
  thrown?: string;
}

interface ModelRun extends Run {
  status: string;
  distinct?: number;
  generated?: number;
  trace?: Record<string, string>[];
  failure?: string[];
}

interface Group<GroupRun extends Run> {
  name: string;
  fileName?: string;
  isModule?: boolean;
  source: string;
  runs: GroupRun[];
}

interface ExpressionCase {
  group: string;
  expression: string;
  setup: string;
  shown: string;
  stop?: string;
}

interface StatementsCase {
  group: string;
  variables: string;
  statements: string;
  setup: string;
  names: string[];
  shown: string;
  stop?: string;
}

interface Corpus {
  expressions: ExpressionCase[];
  statements: StatementsCase[];
  scripts: Group<ScriptRun>[];
  models: Group<ModelRun>[];
}

const SHOWN = `const getQuoted = (text: string) =>
  JSON.stringify(text).replace(/[^ -~]/g, (unit) => \`\\\\u\${unit.charCodeAt(0).toString(16).padStart(4, "0")}\`);
const getShown = (value: unknown, seen: unknown[] = []): string => {
  if (typeof value === "string") return getQuoted(value);
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : String(value);
  if (typeof value === "bigint") return \`\${value}n\`;
  if (typeof value === "function") return "function";
  if (typeof value === "symbol") return \`Symbol(\${getQuoted(value.description ?? "")})\`;
  if (typeof value !== "object" || value === null) return String(value);
  if (seen.includes(value)) return "cycle";
  const getInner = (inner: unknown) => getShown(inner, [...seen, value]);
  if (Array.isArray(value)) return \`[\${Array.from(value, getInner).join(",")}]\`;
  if (value instanceof Set) return \`Set{\${Array.from(value, getInner).join(",")}}\`;
  if (value instanceof Map) {
    return \`Map{\${Array.from(value, (entry) => \`\${getInner(entry[0])}=>\${getInner(entry[1])}\`).join(",")}}\`;
  }
  const record = value as Record<string, unknown>;
  return \`{\${Object.keys(record)
    .map((key) => \`\${getQuoted(key)}:\${getInner(record[key])}\`)
    .join(",")}}\`;
};
`;

const PACKAGE = join(import.meta.dirname, "../..");
const SHARD = (process.env.CORPUS_SHARD ?? "0/1").split("/").map(Number);
const isInShard = (index: number) => index % SHARD[1] === SHARD[0];
const getShardGroups = <GroupRun extends Run>(groups: Group<GroupRun>[]) =>
  groups
    .map((group, groupIndex) => ({
      ...group,
      runs: group.runs.filter((_run, index) => isInShard(groupIndex + index)),
    }))
    .filter((group) => group.runs.length > 0);
const fullCorpus: Corpus = JSON.parse(
  readFileSync(join(PACKAGE, "tests/fixtures/typescript/js-tla-corpus.json"), "utf8"),
);
const corpus: Corpus = {
  expressions: fullCorpus.expressions.filter((_entry, index) => isInShard(index)),
  statements: fullCorpus.statements.filter((_entry, index) => isInShard(index)),
  scripts: getShardGroups(fullCorpus.scripts),
  models: getShardGroups(fullCorpus.models),
};

const WORKER = String.raw`const { register } = require("node:module");
const { parentPort, workerData } = require("node:worker_threads");
// HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
register("data:text/javascript," + encodeURIComponent("export const resolve = (specifier, context, next) => next(specifier, context).catch((error) => (specifier.startsWith('.') ? next(specifier + '.ts', context) : Promise.reject(error)));"));
const SCRIPT_STEPS = String.raw${"`"}VARIABLE programDone
ScriptCharacter == [u \in {CharacterUnits[c] : c \in DOMAIN CharacterUnits} |-> CHOOSE c \in DOMAIN CharacterUnits : CharacterUnits[c] = u]
RECURSIVE ScriptText(_)
ScriptText(units) ==
  IF units = <<>> THEN ""
  ELSE IF Head(units) \notin DOMAIN ScriptCharacter THEN Assert(FALSE, "tla-ts can't show a string of a character TLA+ strings lack")
  ELSE ScriptCharacter[Head(units)] \o ScriptText(Tail(units))
ScriptThrownText(r) ==
  LET v == r.c.value
      m == IF IsObject(v) THEN Get(r.s, v, SV("message")) ELSE Ok(r.s, Undefined)
      t == IF ~IsAbrupt(m) /\ IsString(Val(m)) THEN m ELSE ToStr(r.s, v)
  IN IF ~IsAbrupt(t) /\ IsString(Val(t)) THEN ScriptText(Val(t).value) ELSE "a value that isn't a string"
Init ==
  LET r == ApplyTo(RunProgram, InitialState) IN
  /\ CASE r.c.type # "throw" -> TRUE
       [] r.c.target # Empty /\ r.c.target.kind = "rejection" -> Assert(FALSE, "A promise rejected with no handler")
       [] OTHER -> Assert(FALSE, ScriptThrownText(r))
  /\ programDone = TRUE
Next == UNCHANGED programDone${"`"};
const loading = Promise.all([
  import(workerData.source + "/parallel.ts"),
  import(workerData.source + "/values.ts"),
  import(workerData.source + "/typescript/spec/compile.ts"),
  import(workerData.source + "/typescript/spec/model.ts"),
  import(workerData.source + "/typescript/spec/prepare.ts"),
  import(workerData.source + "/typescript/spec/library.ts"),
  import(workerData.source + "/contracts/desugar.ts"),
]).then(([parallel, values, compile, model, prepare, library, language]) => ({
  parallel, values, compile, model, desugar: language.desugar, runtime: prepare.prepareRuntime(workerData.directory),
  steps: { steps: library.foldNames(SCRIPT_STEPS), entries: [] },
}));
loading.then(() => parentPort.postMessage({ id: -1 }));
parentPort.on("message", async (spec) => {
  const loaded = await loading;
  try {
    const compiled = spec.isModel
      ? loaded.model.compileModelToJsTla(loaded.desugar(spec.source, spec.fileName, "check"), spec.fileName, loaded.runtime, { isStrict: true })
      : loaded.compile.compileToJsTla(spec.source, spec.fileName, loaded.runtime, { isModule: spec.isModule, model: loaded.steps });
    const result = await loaded.parallel.check({ ...compiled, workers: 1, onPrint: () => {} });
    parentPort.postMessage({
      id: spec.id,
      status: result.status,
      message: result.failure?.message ?? result.violation?.message,
      distinct: result.distinctStates,
      generated: result.generatedStates,
      trace: result.violation?.trace.map((step) =>
        Object.fromEntries(Object.entries(step.state).map((entry) => [entry[0], loaded.values.formatValue(entry[1])])),
      ),
    });
  } catch (error) {
    parentPort.postMessage({ id: spec.id, status: "stopped", message: error.message });
  }
});`;

const workers = Array.from(
  {
    length: Number(
      process.env.JS_TLA_WORKERS ??
        Math.max(1, Math.min(4, Math.floor(availableParallelism() / 4))),
    ),
  },
  () =>
    new Worker(WORKER, {
      eval: true,
      workerData: {
        source: pathToFileURL(join(PACKAGE, "src")).href,
        directory: join(PACKAGE, "ecmascript"),
      },
      resourceLimits: { stackSizeMb: 256 },
    }),
);
for (const worker of workers) worker.unref();
afterAll(() => Promise.all(workers.map((worker) => worker.terminate())));

const pending: ((outcome: Outcome) => void)[] = [];
const idle: Worker[] = [];
const queued: ((worker: Worker) => void)[] = [];
const ready = Promise.all(
  workers.map(
    (worker) =>
      new Promise((resolve) => {
        worker.on("message", (outcome: Outcome & { id: number }) => {
          (outcome.id === -1 ? resolve : pending[outcome.id])(outcome);
          const post = queued.shift();
          return post === undefined ? idle.push(worker) : post(worker);
        });
      }),
  ),
);
beforeAll(() => ready);

interface Program {
  source: string;
  fileName?: string;
  isModule: boolean;
  isModel: boolean;
}

const checkProgram = (program: Program) =>
  new Promise<Outcome>((resolve) => {
    const id = pending.length;
    pending.push(resolve);
    const post = (worker: Worker) =>
      worker.postMessage({
        ...program,
        id,
        fileName: program.fileName === undefined ? "spec.ts" : join(PACKAGE, program.fileName),
      });
    const worker = idle.pop();
    return worker === undefined ? queued.push(post) : post(worker);
  });

const ESCAPES: Record<string, string> = {
  '"': '\\"',
  "\\": "\\\\",
  "\t": "\\t",
  "\n": "\\n",
  "\f": "\\f",
  "\r": "\\r",
};

// The failure of a check whose script throws text, as TLC prints Assert's message.
const getFailure = (text: string) =>
  `the second argument was:\n"${text.replace(/["\\\t\n\f\r]/g, (character) => ESCAPES[character])}"`;

const SLOW = "JS.tla takes longer to check it than a unit test may take";

const isStopped = (outcomes: Outcome[], stop: string | undefined) =>
  stop !== undefined && outcomes.some((outcome) => outcome.message?.includes(stop) === true);

const getShownSource = (body: string, value: string, shown: string) =>
  `"use strict";\n${SHOWN}\n${body}\nconst shownText = getShown(${value});\nif (shownText !== ${JSON.stringify(shown)}) throw new Error(shownText);\n`;

const describeShown = (
  name: string,
  cases: { title: string; body: string; value: string; shown: string; stop?: string }[],
) =>
  describe.concurrent(name, () => {
    for (const entry of cases) {
      describe(entry.title, () => {
        it("agrees with Node", async (context) => {
          const outcome = await checkProgram({
            source: getShownSource(entry.body, entry.value, entry.shown),
            isModule: false,
            isModel: false,
          });
          if (isStopped([outcome], entry.stop)) return context.skip(entry.stop);
          context.expect(outcome.message).toBeUndefined();
        });

        it("rejects another result", async (context) => {
          const outcome = await checkProgram({
            source: getShownSource(entry.body, entry.value, `${entry.shown} `),
            isModule: false,
            isModel: false,
          });
          if (isStopped([outcome], entry.stop)) return context.skip(entry.stop);
          context.expect(outcome.message).toContain(getFailure(entry.shown));
        });
      });
    }
  });

describeShown(
  "evaluates expressions as Node does",
  corpus.expressions.map((entry) => ({
    title: `${entry.group} > ${entry.expression}`,
    body: entry.setup,
    value: entry.expression,
    shown: entry.shown,
    stop: entry.stop,
  })),
);

describeShown(
  "runs statements as Node does",
  corpus.statements.map((entry) => ({
    title: `${entry.group} > ${entry.statements}`,
    body: `${entry.setup}\nlet ${entry.variables};\nconst runStatements = () => {\n${entry.statements}\n};\nrunStatements();`,
    value: `{ ${entry.names.join(", ")} }`,
    shown: entry.shown,
    stop: entry.stop,
  })),
);

const getSource = (group: Group<Run>, run: Run) => {
  const replace = run.replace;
  return (
    run.source ??
    (replace === undefined ? group.source : group.source.replace(replace[0], () => replace[1]))
  );
};

describe.concurrent("runs today's compiler's scripts as Node does", () => {
  for (const group of corpus.scripts) {
    describe(group.name, () => {
      for (const run of group.runs) {
        (run.wrong === undefined ? it : it.fails)(run.name, async (context) => {
          if (run.isSlow === true) return context.skip(SLOW);
          const outcome = await checkProgram({
            source: getSource(group, run),
            fileName: group.fileName,
            isModule: group.isModule === true,
            isModel: false,
          });
          if (isStopped([outcome], run.stop)) return context.skip(run.stop);
          return run.thrown === undefined
            ? context.expect(outcome.message).toBeUndefined()
            : context.expect(outcome.message).toContain(getFailure(run.thrown));
        });
      }
    });
  }
});

describe.concurrent("checks today's compiler's models as it did", () => {
  for (const group of corpus.models) {
    describe(group.name, () => {
      for (const run of group.runs) {
        (run.wrong === undefined ? it : it.fails)(run.name, async (context) => {
          if (run.isSlow === true) return context.skip(SLOW);
          const outcome = await checkProgram({
            source: getSource(group, run),
            fileName: group.fileName,
            isModule: true,
            isModel: true,
          });
          if (isStopped([outcome], run.stop)) return context.skip(run.stop);
          context.expect(outcome.status).toBe(run.status);
          if (run.distinct !== undefined) context.expect(outcome.distinct).toBe(run.distinct);
          if (run.generated !== undefined) context.expect(outcome.generated).toBe(run.generated);
          if (run.trace !== undefined) context.expect(outcome.trace).toEqual(run.trace);
          for (const text of run.failure ?? []) context.expect(outcome.message).toContain(text);
        });
      }
    });
  }
});
