import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { CONFORMANCE_DIRECTORY, getOption, listFiles, sortById, writeLines } from "./corpora";
import { root, isTest, getTestIds } from "./wpt-files";
import { isReftest, comparePair, getBatches } from "./wpt-reftests";
import {
  type WptReport,
  type WptBatch,
  type WptObserved,
  type WptRun,
  runWorker,
  isRunnerWorker,
  serveTests,
} from "./wpt-runner";

const STATUS_NAMES = ["PASS", "FAIL", "TIMEOUT", "NOTRUN", "PRECONDITION_FAILED"];

const EXPECTED_PATH = join(CONFORMANCE_DIRECTORY, "wpt.json");

type WptRecord =
  | { kind: "ran"; id: string; passed: number; failed: string[] }
  | { kind: "stopped"; id: string; reason: string };

const getDriverCommand = (run: WptReport) =>
  run.report.tests
    .map(
      (test) =>
        /([\w.]+)(?:\(\))? is not implemented by testdriver-vendor/.exec(test.message ?? "")?.[1],
    )
    .find((command) => command !== undefined);

const getRecord = (run: WptRun): WptRecord => {
  if (run.kind === "stopped") {
    return { kind: "stopped", id: run.id, reason: getStopReason(run.reason) };
  }
  const command = getDriverCommand(run);
  return command !== undefined
    ? { kind: "stopped", id: run.id, reason: `the test needs testdriver's ${command}` }
    : {
        kind: "ran",
        id: run.id,
        passed: run.report.tests.filter((test) => test.status === 0).length,
        failed: [
          ...run.report.tests
            .filter((test) => test.status !== 0)
            .map((test) => `${STATUS_NAMES[test.status]} ${test.name}`),
          ...(run.report.status === 0 ? [] : [`ERROR ${run.report.message ?? ""}`]),
        ],
      };
};

const getStopReason = (reason: string) =>
  /tla-ts can't [^"]*/.exec(reason.replaceAll(/\s+/g, " "))?.[0].trim() ??
  reason.replaceAll(/\s+/g, " ").slice(0, 200).trim();

const report = (run: WptRun, record: WptRecord) => {
  if (record.kind === "stopped") {
    console.log(`STOP ${record.id} ${record.reason}`);
    return;
  }
  const total = record.passed + record.failed.length;
  console.log(
    `${record.failed.length === 0 ? "PASS" : "FAIL"} ${record.id} ${record.passed}/${total}`,
  );
  if (run.kind === "stopped") return;
  for (const test of run.report.tests) {
    if (test.status !== 0) {
      console.log(`  ${STATUS_NAMES[test.status]} ${test.name}: ${test.message ?? ""}`);
    }
  }
};

const isWorse = (expected: WptRecord, actual: WptRecord) =>
  expected.kind === "ran" &&
  (actual.kind === "stopped" ||
    actual.passed < expected.passed ||
    actual.failed.some((name) => !expected.failed.includes(name)));

const runFiles = async (ids: readonly string[], jobs: number) => {
  const queue = [...ids];
  const records: WptRecord[] = [];
  await Promise.all(
    Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      while (queue.length > 0) {
        await runWorker(queue, (whole) => {
          for (const run of splitRun(whole)) {
            const record = getRecord(run);
            records.push(record);
            report(run, record);
          }
        });
      }
    }),
  );
  return sortById(records);
};

const isTentative = (id: string) => /[./]tentative([./]|$)/.test(id);

const splitRun = (run: WptRun | WptBatch | WptObserved): WptRun[] => {
  if (run.kind === "observed") return [];
  return run.kind === "sketched"
    ? run.ids.map((id) => ({
        kind: "reported",
        id,
        report: { status: 0, message: null, tests: [comparePair(id, run.report.sketches)] },
      }))
    : [run];
};

const runTests = async () => {
  const values = new Set([getOption("--wpt"), getOption("--jobs")]);
  const prefixes = process.argv
    .slice(2)
    .filter((argument) => !argument.startsWith("--") && !values.has(argument));
  const files = listFiles(root).map((path) => relative(root, path));
  const isAsked = (id: string) =>
    prefixes.length === 0
      ? !isTentative(id)
      : prefixes.some(
          (prefix) => id.startsWith(prefix) && (!isTentative(id) || isTentative(prefix)),
        );
  const isNamed = (file: string) =>
    prefixes.length === 0 ||
    prefixes.some((prefix) => file.startsWith(prefix.replace(/[?#].*$/, "")));
  const ids = [
    ...files.filter(isTest).flatMap(getTestIds).filter(isAsked),
    ...getBatches(
      files
        .filter((file) => isNamed(file) && isReftest(file) && !isTest(file))
        .flatMap(getTestIds)
        .filter(isAsked),
    ),
  ];
  const records = await runFiles(ids, Number(getOption("--jobs") ?? 4));
  const known: WptRecord[] = existsSync(EXPECTED_PATH)
    ? JSON.parse(readFileSync(EXPECTED_PATH, "utf8"))
    : [];
  const expected = new Map(known.map((record) => [record.id, record]));
  const passed = records.reduce(
    (sum, record) => sum + (record.kind === "ran" ? record.passed : 0),
    0,
  );
  const failed = records.reduce(
    (sum, record) => sum + (record.kind === "ran" ? record.failed.length : 0),
    0,
  );
  const stopped = records.filter((record) => record.kind === "stopped").length;
  console.log(
    `${passed} subtests pass and ${failed} fail in ${records.length - stopped} files; ${stopped} files stop`,
  );
  if (process.argv.includes("--record")) {
    for (const record of records) expected.set(record.id, record);
    writeLines(EXPECTED_PATH, sortById([...expected.values()]));
  }
  const worse = records.filter((record) => {
    const before = expected.get(record.id);
    return before !== undefined && isWorse(before, record);
  });
  for (const record of worse) console.error(`WORSE ${record.id}`);
  process.exitCode = worse.length > 0 ? 1 : 0;
};

if (isRunnerWorker) serveTests();
else await runTests();
