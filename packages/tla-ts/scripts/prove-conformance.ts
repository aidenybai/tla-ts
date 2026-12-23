import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { type ProofObligation, TlaError } from "../src";
import { findMethods, type Method } from "../src/prover/prep/methods";
import { CONFORMANCE_DIRECTORY, CORPORA_DIRECTORY, writeResults } from "./corpora";
import { tlaTs } from "./dist";
import { runModuleWorkers } from "./module-workers";
import {
  getModuleLoader,
  getObligationsById,
  printResults,
  readProofRecords,
  type ModuleProofRecord,
  type ObligationRecord,
} from "./proof-records";
import { getDeviation } from "./tlapm-deviations";

const VERDICTS = [
  "agree",
  "deviation",
  "late",
  "prover",
  "missed",
  "extra",
  "unsound",
  "trivial",
  "absent",
] as const;

type Verdict = (typeof VERDICTS)[number];

const isDifference = (verdict: Verdict) =>
  verdict !== "agree" && verdict !== "deviation" && verdict !== "late";

interface Result {
  module: string;
  id: number;
  verdict: Verdict;
  expected: string;
  actual?: string;
  reason?: string;
  backend?: string;
}

const RESULTS_PATH = join(CONFORMANCE_DIRECTORY, ".prove-results.json");

const isProved = (status: string) => status === "proved" || status === "trivial";

const getExpected = (record: ObligationRecord) =>
  record.status === "proved" ? `proved by ${record.prover}` : record.status;

const getActual = (obligation: ProofObligation) =>
  obligation.status === "proved" ? `proved by ${obligation.prover}` : obligation.status;

const getBackendVerdict = (record: ObligationRecord, prover: string) => {
  if (!("prover" in record)) return undefined;
  return prover === "smt" || prover === "z3"
    ? record.smt?.verdict
    : prover === "zenon"
      ? record.zenon?.verdict
      : prover === "isabelle"
        ? record.isabelle?.verdict
        : undefined;
};

const getVerdict = (expected: ObligationRecord, actual: ProofObligation | undefined): Verdict => {
  if (!actual) return "absent";
  if ((expected.status === "trivial") !== (actual.status === "trivial")) return "trivial";
  if (
    actual.status === "proved" &&
    !(expected.status === "proved" && expected.prover === actual.prover) &&
    getBackendVerdict(expected, actual.prover) === "unsat"
  )
    return "late";
  if (isProved(actual.status) && !isProved(expected.status))
    return actual.status === "proved" && getBackendVerdict(expected, actual.prover) === "sat"
      ? "unsound"
      : "extra";
  if (isProved(expected.status) && !isProved(actual.status)) return "missed";
  if (
    actual.status === "proved" &&
    expected.status === "proved" &&
    expected.prover !== actual.prover
  )
    return "prover";
  return "agree";
};

const getBackend = (
  provers: Method[],
  expected: ObligationRecord,
  actual: ProofObligation | undefined,
) => {
  const getPosition = (prover: string) => {
    const position = provers.findIndex((method) => method.prover === prover);
    return position === -1 ? Infinity : position;
  };
  return (
    [
      ...(expected.status === "proved" ? [expected.prover] : []),
      ...(actual?.status === "proved" ? [actual.prover] : []),
    ].toSorted((left, right) => getPosition(left) - getPosition(right))[0] ?? "prep"
  );
};

const proveModule = async (record: ModuleProofRecord): Promise<Result[]> => {
  const path = join(CORPORA_DIRECTORY, record.id);
  const proved = await tlaTs
    .prove({
      cache: false,
      source: readFileSync(path, "utf8"),
      loadModule: getModuleLoader(path),
      workers: 1,
    })
    .then(
      (result) => result.obligations,
      (error: unknown) => {
        if (!(error instanceof tlaTs.TlaError)) throw error;
        return error;
      },
    );
  const byId = new Map(
    proved instanceof tlaTs.TlaError ? [] : proved.map((obligation) => [obligation.id, obligation]),
  );
  const results = record.obligations.map((expected): Result => {
    const actual = byId.get(expected.id);
    const verdict = getVerdict(expected, actual);
    const deviation = verdict === "agree" ? undefined : getDeviation(record.id, expected.id);
    const reason =
      deviation ??
      (proved instanceof tlaTs.TlaError
        ? proved.message
        : actual?.status === "failed" || actual?.status === "unsupported"
          ? actual.reason
          : undefined);
    return {
      module: record.id,
      id: expected.id,
      verdict: deviation === undefined ? verdict : "deviation",
      expected: getExpected(expected),
      ...(actual ? { actual: getActual(actual) } : {}),
      ...(reason === undefined ? {} : { reason }),
    };
  });
  if (proved instanceof tlaTs.TlaError || !results.some((result) => isDifference(result.verdict)))
    return results;
  const printed = getObligationsById(path);
  const withBackends: Result[] = [];
  for (const [index, result] of results.entries()) {
    const obligation = printed.get(result.id);
    if (!isDifference(result.verdict) || !obligation) {
      withBackends.push(result);
      continue;
    }
    const expected = record.obligations[index];
    const actual = byId.get(result.id);
    const provers = findMethods(obligation).provers;
    const backend = getBackend(provers, expected, actual);
    withBackends.push({ ...result, backend });
  }
  return withBackends;
};

const records = readProofRecords();
const byModule = await runModuleWorkers(records, proveModule, availableParallelism());
const results = records.flatMap(
  (record, index) =>
    byModule.get(index) ??
    record.obligations.map((expected): Result => ({
      module: record.id,
      id: expected.id,
      verdict: "absent",
      expected: getExpected(expected),
      reason: "the worker exited",
    })),
);
writeResults(RESULTS_PATH, results);
printResults(
  results,
  VERDICTS,
  ["deviation", "late", "unsound", "missed", "extra", "trivial", "absent", "prover"],
  (result) =>
    `${result.verdict} ${result.module} #${result.id}: tlapm ${result.expected}, tla-ts ${result.actual ?? "none"}${result.reason ? ` (${result.reason})` : ""}`,
);
const differences = Map.groupBy(
  results.filter((result) => isDifference(result.verdict)),
  (result) => `${result.verdict} ${result.backend ?? "prep"}`,
);
for (const group of [...differences].toSorted((left, right) => right[1].length - left[1].length))
  console.log(`  ${group[0]}: ${group[1].length}`);
