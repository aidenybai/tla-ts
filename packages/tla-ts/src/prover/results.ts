import type { Decision, Verdict } from "./backends";
import type { ProofFingerprint } from "./prep/fingerprint";
import type { Method } from "./prep/methods";
import type { openProofCache } from "./proof-cache";

export type ProofAttempt =
  | {
      kind: "decided";
      method: Method;
      verdict: Verdict;
      ending: Decision["ending"];
      timeUsedMs: number;
      proof?: string;
      note?: string;
      errorOutput: string;
    }
  | { kind: "error"; method: Method }
  | { kind: "refused" | "unencoded"; method: Method; reason: string }
  // Cooper's method, which tlapm warns it no longer has.
  | { kind: "unavailable"; method: Method; warning: string; shipped: string }
  | { kind: "skipped"; method: Method; reason: string }
  | { kind: "missing"; method: Method; reason: string; hint: string }
  | { kind: "cached"; method: Method; isProved: boolean; reason?: string }
  | { kind: "stored"; method: Method; isLegacy: boolean; isProved: boolean; reason?: string }
  | { kind: "reused"; method: Method; isProved: boolean; reason?: string; shipped?: string };

export type ResultTable = Map<string, Map<string, ProofAttempt>>;

interface ObligationResultsOptions {
  fingerprint: ProofFingerprint;
  isFingerprinted: boolean;
  couldBeFalseProof: (prover: Method["prover"]) => boolean;
  table: ResultTable;
  cache: ReturnType<typeof openProofCache> | undefined;
}

const STORED_ATTEMPTS = new Set<ProofAttempt["kind"]>([
  "decided",
  "refused",
  "unencoded",
  "unavailable",
]);

export const isProvedAttempt = (attempt: ProofAttempt) =>
  attempt.kind === "decided"
    ? attempt.verdict === "unsat"
    : "isProved" in attempt && attempt.isProved;

export const getFailureReason = (attempt: ProofAttempt) => {
  switch (attempt.kind) {
    case "decided":
      if (attempt.verdict === "unsat") return undefined;
      return attempt.ending === "timed out" ? "timeout" : "false";
    case "error":
      return "false";
    case "unavailable":
      return undefined;
    default:
      return attempt.reason;
  }
};

export const openObligationResults = (options: ObligationResultsOptions) => {
  const fingerprint = options.fingerprint;
  const findByKey = <Result>(find: (key: string) => Result | undefined) =>
    find(fingerprint.key) ??
    (fingerprint.failureKey === undefined ? undefined : find(fingerprint.failureKey));
  const findCached = (method: Method): ProofAttempt | undefined => {
    const found = findByKey((key) => options.cache?.find(key, method));
    return (
      found && {
        kind: "cached",
        method,
        isProved: found.failure === undefined,
        reason: found.failure,
      }
    );
  };
  const addAttempts = (key: string) => {
    const attempts = options.table.get(key) ?? new Map<string, ProofAttempt>();
    options.table.set(key, attempts);
    return attempts;
  };
  return {
    find: (method: Method) => {
      if (!options.isFingerprinted) {
        options.table.delete(fingerprint.key);
        if (fingerprint.failureKey !== undefined) options.table.delete(fingerprint.failureKey);
      }
      const prior = findByKey((key) => options.table.get(key)?.get(method.prover));
      if (
        prior?.kind === "stored" &&
        prior.isLegacy &&
        (fingerprint.legacyResults === "none" ||
          (prior.isProved &&
            (fingerprint.legacyResults === "failures" || options.couldBeFalseProof(method.prover))))
      )
        return undefined;
      return prior && prior.method.tactic === method.tactic ? prior : findCached(method);
    },
    add: (attempt: ProofAttempt, failure: string | undefined) => {
      if (!STORED_ATTEMPTS.has(attempt.kind)) return;
      const key = isProvedAttempt(attempt)
        ? fingerprint.key
        : (fingerprint.failureKey ?? fingerprint.key);
      addAttempts(key).set(attempt.method.prover, attempt);
      if (attempt.kind === "decided" && attempt.ending !== "cut off")
        options.cache?.add(key, attempt.method, failure);
    },
    addTrivial: () => {
      addAttempts(fingerprint.key);
    },
  };
};
