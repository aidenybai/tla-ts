import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getDiff } from "./diff";
import {
  CRASH_EXIT,
  createProgress,
  createWorkers,
  getHost,
  getSuiteCommand,
  HOSTS,
  runPool,
  runTest,
  WORKERS,
  type HostResult,
} from "./hosts";
import {
  findTests,
  getContexts,
  getCorrection,
  getRecording,
  getShard,
  isSameFiles,
  type Recording,
  type SuiteTest,
} from "./test-file";
import { getTlapmStatuses } from "./tlapm";
import { getMessageCodes } from "./transcript";

type Verdict =
  | "pass"
  | "file-mismatch"
  | "text-mismatch"
  | "message-mismatch"
  | "exit-mismatch"
  | "time-limit"
  | "memory-limit"
  | "crash"
  | "unrecorded";

interface ResultEntry {
  id: string;
  verdict: Verdict;
  expected: Recording | undefined;
  actual: HostResult;
}

const args = process.argv.slice(2);
const getOption = (name: string) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args.splice(index, 2)[1];
};
const hasFlag = (name: string) => {
  const index = args.indexOf(name);
  if (index !== -1) args.splice(index, 1);
  return index !== -1;
};

const hostName = getOption("--host") ?? "tla-ts";
const shard = getOption("--shard");
const timeLimit = getOption("--time-limit");
const memoryLimit = getOption("--memory-limit");
const options = {
  workers:
    hasFlag("--reuse-workers") || hasFlag("--reuse-expressions")
      ? createWorkers(import.meta.dirname)
      : undefined,
  ...(timeLimit ? { milliseconds: Number(timeLimit) * 1000 } : {}),
  ...(memoryLimit ? { memoryBytes: Number(memoryLimit) * 1024 * 1024 } : {}),
};
const isUpdatingBaseline = hasFlag("--update-baseline");
const isVerbose = hasFlag("--verbose");
const hostLabel = HOSTS.has(hostName) ? hostName : "custom";
const baselinePath = join(import.meta.dirname, "../baselines", `${hostLabel}.json`);
const baseline: Record<string, Verdict> = existsSync(baselinePath)
  ? JSON.parse(readFileSync(baselinePath, "utf8"))
  : {};

const getMessages = (test: SuiteTest, transcript: string) => {
  if (test.kind === "tlc") return getMessageCodes(transcript);
  return getTlapmStatuses(transcript);
};

const getVerdict = (
  test: SuiteTest,
  expected: Recording | undefined,
  actual: HostResult,
): Verdict => {
  if (!expected) return "unrecorded";
  if (actual.exceeded) return `${actual.exceeded}-limit`;
  if (actual.exit === CRASH_EXIT) return "crash";
  if (actual.exit !== expected.exit) return "exit-mismatch";
  const expectedTranscript = expected.transcript ?? "";
  if (getMessages(test, actual.transcript) !== getMessages(test, expectedTranscript))
    return "message-mismatch";
  if (actual.transcript !== expectedTranscript) return "text-mismatch";
  return isSameFiles(actual, expected) ? "pass" : "file-mismatch";
};

const host = getHost(hostName);
const tests = getShard(
  findTests(args).filter((test) => getSuiteCommand(host, test) !== undefined),
  shard,
);
const results: ResultEntry[] = [];
const isProgressDue = createProgress(500);

try {
  await runPool(tests, WORKERS, async (test) => {
    for (const context of getContexts(test)) {
      const actual = await runTest(host, test, context, options);
      const expected =
        (hostName === test.suite ? undefined : getCorrection(test, context.name)) ??
        getRecording(test, context.name);
      results.push({
        id: context.name === "model" ? test.id : `${test.id}#${context.name}`,
        verdict: getVerdict(test, expected, actual),
        expected,
        actual,
      });
    }
    if (isProgressDue(results.length)) console.log(`${results.length} runs`);
  });
} finally {
  await options.workers?.close();
}
results.sort((left, right) => (left.id < right.id ? -1 : 1));

const resultsPath = join(import.meta.dirname, "../.results", `${hostLabel}.json`);
mkdirSync(dirname(resultsPath), { recursive: true });
writeFileSync(resultsPath, `${JSON.stringify(results, null, 2)}\n`);

const getTopic = (id: string) => id.split("/").slice(0, 3).join("/");
const topics = new Map<string, { passed: number; total: number }>();
for (const result of results) {
  const topic = topics.get(getTopic(result.id)) ?? { passed: 0, total: 0 };
  topic.total += 1;
  topic.passed += result.verdict === "pass" ? 1 : 0;
  topics.set(getTopic(result.id), topic);
}
for (const entry of [...topics.entries()].sort((left, right) => (left[0] < right[0] ? -1 : 1)))
  console.log(`${entry[0].padEnd(48)} ${String(entry[1].passed).padStart(6)}/${entry[1].total}`);

const tally = results.reduce<Record<string, number>>((counts, result) => {
  counts[result.verdict] = (counts[result.verdict] ?? 0) + 1;
  return counts;
}, {});
const passed = tally.pass ?? 0;
console.log(
  `\n${hostLabel}: ${passed}/${results.length} pass (${results.length === 0 ? "no tests matched" : `${((passed / results.length) * 100).toFixed(1)}%`})`,
);
console.log(JSON.stringify(tally));

const failures = results.filter((result) => result.verdict !== "pass");
const regressions = failures.filter((result) => !(result.id in baseline));
const changed = failures.filter(
  (result) => result.id in baseline && baseline[result.id] !== result.verdict,
);
const fixed = results.filter((result) => result.verdict === "pass" && result.id in baseline);

const formatFiles = (recording: Recording | undefined) =>
  Object.entries(recording?.files ?? {})
    .map((entry) => `\n${entry[0]}:\n${entry[1] ?? "(not written)"}`)
    .join("");

if (isVerbose) {
  for (const result of failures)
    console.log(
      `\n--- ${result.id}: ${result.verdict}\nexpected exit ${result.expected?.exit}\n${result.expected?.transcript ?? ""}${formatFiles(result.expected)}\nactual exit ${result.actual.exit}\n${result.actual.transcript}${formatFiles(result.actual)}`,
    );
}

if (isUpdatingBaseline) {
  const isFiltered = args.length > 0 || shard !== undefined;
  const kept = isFiltered
    ? Object.entries(baseline).filter((entry) => !results.some((result) => result.id === entry[0]))
    : [];
  const updated = Object.fromEntries(
    [...kept, ...failures.map((result): [string, Verdict] => [result.id, result.verdict])].sort(
      (left, right) => (left[0] < right[0] ? -1 : 1),
    ),
  );
  mkdirSync(dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(updated, null, 2)}\n`);
  console.log(`Wrote ${Object.keys(updated).length} known failures to ${baselinePath}`);
  process.exit(0);
}

for (const result of regressions.slice(0, 100)) {
  console.log(`NEW ${result.verdict} ${result.id}`);
  if (result.expected && !result.actual.exceeded)
    process.stdout.write(getDiff(result.expected, result.actual));
}
for (const result of changed.slice(0, 100))
  console.log(`CHANGED ${baseline[result.id]} -> ${result.verdict} ${result.id}`);
for (const result of fixed.slice(0, 100)) console.log(`FIXED ${result.id}`);
console.log(
  `${regressions.length} not in the baseline, ${changed.length} failing differently, ${fixed.length} fixed since the baseline`,
);
process.exit(regressions.length === 0 ? 0 : 1);
