import { getCompiledProgram } from "../compile";
import {
  TlaMethodError,
  TlaMissingBackendError,
  TlaProverError,
  TlaUnsupportedError,
} from "../errors";
import {
  getLocusPosition,
  getLocusPrefix,
  type ObligationWarning,
  type Sequent,
  type Warn,
} from "../obligations/expression";
import { formatLocus, getObligations, type PrintedObligation } from "../obligations";
import { renderDoc } from "../obligations/format";
import { formatObligation, printSequent, type PrinterOptions } from "../obligations/printer";
import {
  findSmtSolver,
  getMissingMessage,
  isBackend,
  type Backend,
  type Decision,
  type Solver,
  type SolverLookups,
  type Verdict,
} from "./backends";
import { encodeIsabelle, encodeIsabelleTheory } from "./isabelle/encode";
import { processObligation } from "./prep/action";
import { getFingerprint, getIsabelleFingerprint } from "./prep/fingerprint";
import {
  expandDefs,
  flatten,
  isTrivial,
  normalizeExpand,
  normalizeSequent,
} from "./prep/normalize";
import {
  FRONTENDS,
  findMethods,
  getBackendMethod,
  getBudget,
  type BackendLimit,
  type Method,
} from "./prep/methods";
import { encodePtl } from "./ptl/encode";
import { createSlots } from "./slots";
import { encodeSmt } from "./smt/encode";
import { convertToTptp } from "./smt/tptp";
import type { EncodingSession, SmtEncoding } from "./smt/rewrite";
import { encodeZenon } from "./zenon/encode";
import { TLAPM_LIBRARY } from "./tlapm-library";

interface ObligationBase {
  id: number;
  location: string;
  text: string;
}

export interface ProvedObligation extends ObligationBase {
  status: "proved";
  prover: string;
}

export interface TrivialObligation extends ObligationBase {
  status: "trivial";
}

export interface UnprovedObligation extends ObligationBase {
  status: "failed" | "unsupported";
  reason: string;
}

export type ProofObligation = ProvedObligation | TrivialObligation | UnprovedObligation;

export type ProofStatus = ProofObligation["status"];

export interface ProveResult {
  obligations: ProofObligation[];
  missingProofCount: number;
  omittedProofCount: number;
}

export interface ProveOptions {
  source: string;
  loadModule?: (name: string) => string | undefined;
  signal?: AbortSignal;
  onObligation?: (obligation: ProofObligation) => void;
  /** How many provers run at once. The default is the number of CPUs. */
  workers?: number;
  /** The provers to try in order on a step that names none, or "tlapm" to hand the whole module to an installed tlapm. The default is tlapm's: SMT, Zenon, then Isabelle. */
  backends?: "tlapm" | readonly (Backend | BackendLimit)[];
  /** The directory that keeps each prover's results for the next run, or false to prove every obligation again. The default is .tla-proofs. */
  cache?: string | false;
}

export type ProofAttempt =
  | {
      kind: "decided";
      method: Method;
      verdict: Verdict;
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

interface ProofResult {
  obligation: ProofObligation;
  attempts: ProofAttempt[];
}

interface ProofReport extends ProofResult {
  warnings: ObligationWarning[];
}

// tlapm checks a backend's time limit only once its --wait period has passed.
const BACKEND_WAIT_MS = 3000;

const getEnforcedLimit = (method: Method) =>
  method.isLimitExact ? method.timeLimitMs : Math.max(method.timeLimitMs, BACKEND_WAIT_MS);

const FAILING_FRONTENDS: Method["prover"][] = [
  "expandenabled",
  "expandcdot",
  "lambdify",
  "enabledaxioms",
  "levelcomparison",
];

interface MethodFailure {
  reason: string;
  isDecided: boolean;
}

interface Attempted {
  attempt?: ProofAttempt;
  failure?: MethodFailure;
  isRepeatable?: boolean;
}

interface Spare {
  attempting: Promise<Attempted>;
  isHoldingSlot: boolean;
}

const STORED_ATTEMPTS = new Set<ProofAttempt["kind"]>(["decided", "unencoded", "unavailable"]);

const SPARE_DELAY_MS = 500;

type Solving = ReturnType<typeof import("./solve").startSolving>;

interface ProveRun {
  running: Map<number, Promise<void>>;
  session: EncodingSession;
  results: Map<string, Map<string, ProofAttempt>>;
  isFingerprinted: (obligation: PrintedObligation) => boolean;
  lastByFingerprint: Map<string, number>;
  solving: Solving | undefined;
  slots: ReturnType<typeof createSlots>;
  cache: ReturnType<typeof import("./proof-cache").openProofCache> | undefined;
  settings: ProverSettings;
}

export const TLAPM_VERSION = "b91fb6c";

interface BackendInput {
  obligation: PrintedObligation;
  sequent: Sequent;
  getShipped: () => Sequent;
  method: Method;
  session: EncodingSession;
  name: string;
  settings: ProverSettings;
  isHeaderOmitted: boolean;
  write: (text: string) => void;
}

interface Encoder {
  encode: (input: BackendInput) => void;
  suffix: string;
  getProof?: (method: Method, input: string, decision: Decision) => string;
  getNote?: (decision: Decision) => string | undefined;
}

const shipFirstOrder = (sequent: Sequent, settings: BackendSettings) => {
  const processed = processObligation(sequent);
  return settings.isFlattened ? flatten(processed) : processed;
};

const getLocation = (obligation: PrintedObligation) =>
  obligation.locus
    ? `file ${JSON.stringify(obligation.locus.file)}, ${getLocusPosition(obligation.locus)}`
    : "<unknown location>";

const encodeSmtProblem = (input: BackendInput) => {
  const shipped = input.getShipped();
  const encoding = encodeSmt(
    shipped,
    input.session,
    {
      version: TLAPM_VERSION,
      id: input.obligation.id,
      location: getLocation(input.obligation),
      logic: input.settings.smtLogic,
    },
    input.settings.smtEncoding,
    input.isHeaderOmitted,
  );
  const header = input.isHeaderOmitted
    ? ""
    : `;; Proof obligation:\n${renderDoc(printSequent(shipped)).replace(/^/gm, ";;\t")}\n`;
  input.write(
    `${header}${
      input.method.rlimit === undefined ? "" : `(set-option :rlimit ${input.method.rlimit})\n`
    }${encoding}`,
  );
};

const getSmtNote = (decision: Decision) =>
  /^(sat|unknown)/.test(decision.output)
    ? `\n(* SMT failed with status = ${decision.output} *)\n`
    : undefined;

const encodeUninterpreted = (input: BackendInput) =>
  encodeSmtProblem({
    ...input,
    settings: {
      ...input.settings,
      smtLogic: "UF",
      smtEncoding: { ...input.settings.smtEncoding, isArithmetic: false, isTyped: false },
    },
  });

// Deviation from tlapm: it sends SPASS and E SMT-LIB, which they can't read, and Zipperposition THF.
const encodeTptp = (input: BackendInput) => {
  const chunks: string[] = [];
  encodeUninterpreted({ ...input, write: (text) => chunks.push(text) });
  input.write(convertToTptp(chunks.join("")));
};

const SMT_LIB = { encode: encodeSmtProblem, getNote: getSmtNote };

const ENCODERS: Record<Solver, Encoder> = {
  z3: { ...SMT_LIB, suffix: ".smt2" },
  cvc5: { ...SMT_LIB, suffix: ".smt" },
  verit: {
    ...SMT_LIB,
    encode: (input) =>
      encodeSmtProblem({
        ...input,
        settings: {
          ...input.settings,
          smtLogic: input.settings.smtEncoding.isArithmetic ? "UFLIA" : "UF",
        },
      }),
    suffix: ".smt2",
  },
  // Deviation from tlapm: Yices rejects quantifiers next to arithmetic.
  yices: { ...SMT_LIB, encode: encodeUninterpreted, suffix: ".ys" },
  spass: { encode: encodeTptp, suffix: ".tptp" },
  tptp: { encode: encodeTptp, suffix: ".tptp" },
  zipper: { encode: encodeTptp, suffix: ".p" },
  zenon: {
    encode: (input) => input.write(encodeZenon(input.obligation.id, input.getShipped())),
    suffix: ".znn",
    getProof: (_method, input, decision) =>
      `\n(* BEGIN ZENON INPUT\n;; zenon -p0 -x tla -oisar -max-time 1d\n${input}\nEND ZENON  INPUT *)\n${decision.output}`,
  },
  isabelle: {
    encode: (input) =>
      encodeIsabelle(
        input.obligation.id,
        input.getShipped(),
        input.method.tactic ?? "auto",
        input.name,
        {
          location: getLocation(input.obligation),
          fingerprint: getIsabelleFingerprint(input.obligation.sequent),
        },
        input.write,
      ),
    suffix: ".thy",
    getProof: (method) => `using assms by ${method.tactic ?? "auto"}\n`,
  },
  ls4: { encode: (input) => input.write(encodePtl(input.sequent)), suffix: ".ls4" },
};

const getEncoder = (backend: Backend, solver: Solver): Encoder =>
  backend === "smt" ? { ...ENCODERS[solver], suffix: ".smt" } : ENCODERS[backend];

const getLaunch = (
  backend: Backend,
  method: Method,
  solvers: SolverLookups,
  smtCommand: string | undefined,
) => {
  if (backend !== "smt") return solvers[backend];
  if (smtCommand !== undefined) return { kind: "shell" as const, command: smtCommand };
  // An rlimit counts Z3's own steps.
  return method.rlimit === undefined ? findSmtSolver(solvers) : solvers.z3;
};

const getTemporaryName = () =>
  `tlapm_${Math.floor(Math.random() * 0x1000000)
    .toString(16)
    .padStart(6, "0")}`;

const getModuleName = (source: string) => /-{4,}\s*MODULE\s+(\w+)/.exec(source)?.[1] ?? "Main";

export const makeProofObligation = <Extra extends object>(
  obligation: PrintedObligation,
  extra: Extra,
): ObligationBase & Extra => ({
  id: obligation.id,
  location: formatLocus(obligation.locus),
  get text() {
    return obligation.text;
  },
  ...extra,
});

const getUnprovedReport = (
  obligation: PrintedObligation,
  status: "failed" | "unsupported",
  reason: string,
  attempts: ProofAttempt[] = [],
): ProofResult => ({ obligation: makeProofObligation(obligation, { status, reason }), attempts });

export const isProvedAttempt = (attempt: ProofAttempt) =>
  attempt.kind === "decided"
    ? attempt.verdict === "unsat"
    : "isProved" in attempt && attempt.isProved;

export const getFailureReason = (attempt: ProofAttempt) => {
  switch (attempt.kind) {
    case "decided":
      if (attempt.verdict === "unsat") return undefined;
      return attempt.timeUsedMs >= getEnforcedLimit(attempt.method) ? "timeout" : "false";
    case "error":
      return "false";
    case "unavailable":
      return undefined;
    default:
      return attempt.reason;
  }
};

export const formatNormalized = (
  obligation: PrintedObligation,
  attempt: ProofAttempt,
  options: PrinterOptions,
) =>
  `${formatObligation(
    attempt.kind === "reused" || FRONTENDS.has(attempt.method.prover)
      ? normalizeSequent(expandDefs(obligation.sequent, attempt.kind !== "reused"))
      : normalizeExpand(obligation),
    options,
  )}\n`;

export const encodeProofTheory = (
  name: string,
  reports: ProofReport[],
  obligations: PrintedObligation[],
  settings: BackendSettings,
) =>
  encodeIsabelleTheory(
    name,
    reports.flatMap((report, index) =>
      report.attempts.flatMap((attempt) =>
        attempt.kind === "decided" && attempt.proof
          ? [
              {
                id: report.obligation.id,
                sequent: shipFirstOrder(normalizeExpand(obligations[index]), settings),
                proof: attempt.proof,
              },
            ]
          : [],
      ),
    ),
  );

export const encodeForBackend = (
  obligation: PrintedObligation,
  prover: Backend,
  session: EncodingSession,
) => {
  const methods = findMethods(obligation);
  const method = methods.provers.find((candidate) => candidate.prover === prover) ?? {
    prover,
    timeLimitMs: Infinity,
  };
  const chunks: string[] = [];
  const sequent = normalizeExpand(obligation, methods);
  getEncoder(prover, "z3").encode({
    obligation,
    sequent,
    getShipped: () => shipFirstOrder(sequent, DEFAULT_SETTINGS),
    method,
    session,
    name: getTemporaryName(),
    settings: DEFAULT_SETTINGS,
    isHeaderOmitted: false,
    write: (text) => chunks.push(text),
  });
  return chunks.join("");
};

const attemptMethod = async (
  input: Omit<BackendInput, "name" | "isHeaderOmitted" | "write">,
  solving: Solving,
  signal: AbortSignal,
): Promise<Attempted> => {
  const method = input.method;
  const skip = (reason: string): Attempted => ({
    attempt: { kind: "skipped", method, reason },
    failure: { reason, isDecided: false },
  });
  if (method.prover === "fail") return { failure: { reason: "the fail method", isDecided: true } };
  if (method.prover === "cooper") {
    const warning = "Cooper's method is not available any more.\n";
    return {
      attempt: {
        kind: "unavailable",
        method,
        warning,
        shipped: `${formatObligation(input.getShipped())}\n`,
      },
      failure: { reason: warning.trim(), isDecided: true },
    };
  }
  if (!isBackend(method.prover)) return skip(`tla-ts has no ${method.prover} backend`);
  const launch = getLaunch(method.prover, method, solving.solvers, input.settings.smtCommand);
  if (launch.kind === "missing") {
    const hint = getMissingMessage(method.rlimit === undefined ? method.prover : "z3");
    // Deviation from tlapm: it stores this as a failed proof, and skips the prover even once it is installed.
    return {
      attempt: {
        kind: "missing",
        method,
        reason: `Executable ${JSON.stringify(launch.executable)} not found in this PATH:\n${launch.searchPath}\n`,
        hint,
      },
      failure: { reason: hint, isDecided: false },
    };
  }
  const encoder = getEncoder(method.prover, launch.kind === "installed" ? launch.solver : "z3");
  const name = getTemporaryName();
  const file = `${name}${encoder.suffix}`;
  const chunks: string[] = [];
  const saveInput = () => {
    const text = chunks.join("");
    input.settings.onInput?.(file, text);
    return text;
  };
  try {
    encoder.encode({
      ...input,
      name,
      isHeaderOmitted: input.settings.onInput === undefined && launch.kind === "installed",
      write: (text) => chunks.push(text),
    });
  } catch (error) {
    saveInput();
    if (error instanceof TlaUnsupportedError)
      return skip(`${method.prover} can't encode ${error.message}`);
    if (!(error instanceof TlaProverError)) throw error;
    return {
      attempt: { kind: "unencoded", method, reason: error.message },
      failure: { reason: `${method.prover} failed: ${error.message}`, isDecided: true },
    };
  }
  const text = saveInput();
  const timeLimitMs = getEnforcedLimit(method);
  try {
    const decision = await solving.solve({
      backend: method.prover,
      launch,
      file,
      text,
      timeLimitMs,
      isIsolated: method.rlimit !== undefined,
      signal,
    });
    input.settings.onOutput?.(`${file}.out`, decision.output);
    const isProved = decision.verdict === "unsat";
    return {
      attempt: {
        kind: "decided",
        method,
        verdict: decision.verdict,
        timeUsedMs: decision.timeUsedMs,
        ...(isProved
          ? { proof: encoder.getProof?.(method, text, decision) ?? "" }
          : decision.timeUsedMs < timeLimitMs && { note: encoder.getNote?.(decision) }),
        errorOutput: decision.errorOutput,
      },
      isRepeatable: decision.isRepeatable,
      ...(!isProved && {
        failure: {
          reason: `${method.prover} ${decision.failure ?? `answered ${decision.verdict}`}`,
          isDecided: true,
        },
      }),
    };
  } catch (error) {
    if (!(error instanceof TlaProverError)) throw error;
    // Deviation from tlapm: it stores this as a failed proof, and skips the prover even once it can start.
    return {
      attempt: { kind: "error", method },
      failure: { reason: `${method.prover} failed: ${error.message}`, isDecided: true },
    };
  }
};

const proveWithBackends = async (
  obligation: PrintedObligation,
  index: number,
  run: ProveRun,
  onWarning: Warn,
): Promise<ProofResult> => {
  if (obligation.kind.kind === "Error")
    return getUnprovedReport(obligation, "failed", obligation.kind.message);
  const found = findMethods(obligation, run.settings.defaultMethods);
  const methods = {
    ...found,
    provers: found.provers.map((method) => ({
      ...method,
      timeLimitMs: method.timeLimitMs * run.settings.stretch,
    })),
  };
  const fingerprint = getFingerprint(obligation, methods);
  const earlier = run.lastByFingerprint.get(fingerprint.key);
  run.lastByFingerprint.set(fingerprint.key, index);
  await (earlier === undefined ? undefined : run.running.get(earlier));
  const attempts: ProofAttempt[] = [];
  const failures: MethodFailure[] = [];
  const getProvedReport = (prover: string): ProofResult => ({
    obligation: makeProofObligation(obligation, { status: "proved" as const, prover }),
    attempts,
  });
  const findCached = (method: Method): ProofAttempt | undefined => {
    const found =
      run.cache?.find(fingerprint.key, method) ??
      (fingerprint.failureKey ? run.cache?.find(fingerprint.failureKey, method) : undefined);
    return (
      found && {
        kind: "cached",
        method,
        isProved: found.failure === undefined,
        reason: found.failure,
      }
    );
  };
  const getPrior = (method: Method) => {
    if (!run.isFingerprinted(obligation)) {
      run.results.delete(fingerprint.key);
      if (fingerprint.failureKey) run.results.delete(fingerprint.failureKey);
    }
    const prior =
      run.results.get(fingerprint.key)?.get(method.prover) ??
      (fingerprint.failureKey
        ? run.results.get(fingerprint.failureKey)?.get(method.prover)
        : undefined);
    if (
      prior?.kind === "stored" &&
      prior.isLegacy &&
      (fingerprint.legacyResults === "none" ||
        (fingerprint.legacyResults === "failures" && prior.isProved))
    )
      return undefined;
    return prior && prior.method.tactic === method.tactic ? prior : findCached(method);
  };
  const reuse = (prior: ProofAttempt, shipped = "shipped" in prior ? prior.shipped : undefined) =>
    attempts.push({
      kind: "reused",
      method: prior.method,
      isProved: isProvedAttempt(prior),
      reason: getFailureReason(prior),
      shipped,
    });
  const getResultKey = (attempt: ProofAttempt) =>
    fingerprint.failureKey && !isProvedAttempt(attempt) ? fingerprint.failureKey : fingerprint.key;
  const record = (attempt: ProofAttempt) => {
    attempts.push(attempt);
    const key = getResultKey(attempt);
    run.results.set(key, (run.results.get(key) ?? new Map()).set(attempt.method.prover, attempt));
  };
  const firstPrior = getPrior(methods.provers[0]);
  if (firstPrior && isProvedAttempt(firstPrior)) {
    reuse(firstPrior);
    return getProvedReport(firstPrior.method.prover);
  }
  const expanded = (() => {
    try {
      return normalizeExpand(obligation, methods, onWarning);
    } catch (error) {
      if (!(error instanceof TlaProverError)) throw error;
      return error;
    }
  })();
  if (expanded instanceof TlaProverError) {
    const prover = FAILING_FRONTENDS.find((name) => methods.frontends.has(name));
    if (prover === undefined) throw expanded;
    record({
      kind: "refused",
      method: { prover, timeLimitMs: Infinity },
      reason: expanded.message,
    });
    // tlapm's Prep.ship goes on with the obligation normalize_expand left, whose goal is FALSE.
    const falsified: Sequent = {
      ...normalizeSequent(expandDefs(obligation.sequent)),
      active: { kind: "Internal", builtin: "FALSE" },
    };
    if (obligation.kind.kind === "Support" && isTrivial(falsified))
      return {
        obligation: makeProofObligation(obligation, { status: "trivial" as const }),
        attempts,
      };
    for (const method of methods.provers) {
      const prior = method === methods.provers[0] ? firstPrior : getPrior(method);
      if (prior && isProvedAttempt(prior)) {
        reuse(prior);
        return getProvedReport(method.prover);
      }
      if (prior && getBudget(prior.method) >= getBudget(method))
        reuse(
          prior,
          methods.frontends.has("expandenabled") ? `${formatObligation(falsified)}\n` : undefined,
        );
    }
    return getUnprovedReport(
      obligation,
      "failed",
      `${prover} failed: ${expanded.message}`,
      attempts,
    );
  }
  const sequent = expanded;
  if (obligation.kind.kind === "Support" && isTrivial(sequent)) {
    run.results.set(fingerprint.key, run.results.get(fingerprint.key) ?? new Map());
    return {
      obligation: makeProofObligation(obligation, { status: "trivial" as const }),
      attempts,
    };
  }
  let shipped: Sequent | undefined;
  const getShipped = () => {
    if (shipped === undefined) shipped = shipFirstOrder(sequent, run.settings);
    return shipped;
  };
  const finished = new AbortController();
  const tried = new Set<Method>();
  const spares = new Map<Method, Spare>();
  const attempt = (method: Method, solving: Solving) =>
    attemptMethod(
      { obligation, sequent, getShipped, method, session: run.session, settings: run.settings },
      solving,
      finished.signal,
    );
  const freeSlot = (spare: Spare) => {
    if (spare.isHoldingSlot) run.slots.release();
    spare.isHoldingSlot = false;
  };
  const startSpares = async (solving: Solving) => {
    for (const method of methods.provers.slice(1)) {
      await run.slots.take("spare");
      if (finished.signal.aborted || tried.has(method) || getPrior(method)) run.slots.release();
      else {
        const spare = { attempting: attempt(method, solving), isHoldingSlot: true };
        spares.set(method, spare);
        const free = () => freeSlot(spare);
        spare.attempting.then(free, free);
      }
    }
  };
  const solving = run.solving;
  // HACK: most obligations end sooner, and starting another prover for each would slow the rest down.
  const timer = solving && setTimeout(() => void startSpares(solving), SPARE_DELAY_MS);
  try {
    for (const method of methods.provers) {
      const prior = getPrior(method);
      if (prior && isProvedAttempt(prior)) {
        reuse(prior);
        return getProvedReport(method.prover);
      }
      if (prior && getBudget(prior.method) >= getBudget(method)) {
        reuse(prior);
        failures.push({
          reason:
            prior.kind === "cached"
              ? `${prior.reason} on an earlier run`
              : `${method.prover} failed on an obligation with the same fingerprint`,
          isDecided: true,
        });
        continue;
      }
      if (solving === undefined) continue;
      if (method.prover === "trivial")
        return getUnprovedReport(obligation, "failed", "the trivial method", attempts);
      tried.add(method);
      const spare = spares.get(method);
      if (spare) freeSlot(spare);
      const attempted = await (spare?.attempting ?? attempt(method, solving));
      if (attempted.attempt && attempted.isRepeatable)
        run.cache?.add(getResultKey(attempted.attempt), method, attempted.failure?.reason);
      if (attempted.attempt) {
        if (STORED_ATTEMPTS.has(attempted.attempt.kind)) record(attempted.attempt);
        else attempts.push(attempted.attempt);
      }
      if (attempted.failure === undefined) return getProvedReport(method.prover);
      failures.push(attempted.failure);
    }
  } finally {
    clearTimeout(timer);
    finished.abort();
  }
  return getUnprovedReport(
    obligation,
    failures.some((failure) => failure.isDecided) ? "failed" : "unsupported",
    failures.map((failure) => failure.reason).join(", "),
    attempts,
  );
};

const getErrorReport = (obligation: PrintedObligation, error: unknown, onWarning: Warn) => {
  if (error instanceof TlaMethodError) {
    onWarning({ text: `${getLocusPrefix(error.locus)}${error.message}`, channel: "toolbox" });
    return getUnprovedReport(obligation, "failed", error.message);
  }
  if (error instanceof TlaUnsupportedError)
    return getUnprovedReport(obligation, "unsupported", error.message);
  if (error instanceof TlaProverError)
    return getUnprovedReport(obligation, "failed", error.message);
  throw error;
};

export interface BackendSettings {
  defaultMethods?: Method[];
  stretch: number;
  isFlattened: boolean;
  smtLogic: string;
  smtEncoding: SmtEncoding;
}

interface ProverSettings extends BackendSettings {
  onInput?: (file: string, text: string) => void;
  onOutput?: (file: string, text: string) => void;
  smtCommand?: string;
}

const DEFAULT_SETTINGS: ProverSettings = {
  stretch: 1,
  isFlattened: true,
  smtLogic: "UFNIA",
  smtEncoding: { isArithmetic: true, rewriteLevel: 0, isSetExtensional: true, isTyped: false },
};

interface ObligationsOptions extends Partial<ProverSettings> {
  workers?: number;
  signal?: AbortSignal;
  onReport?: (report: ProofReport, obligation: PrintedObligation) => void;
  results?: Map<string, Map<string, ProofAttempt>>;
  isFingerprinted?: (obligation: PrintedObligation) => boolean;
  isProving?: boolean;
  cacheDirectory?: string;
}

export const proveObligations = async (
  obligations: PrintedObligation[],
  options: ObligationsOptions,
) => {
  const reports: ProofReport[] = [];
  if (obligations.length === 0) return reports;
  options.signal?.throwIfAborted();
  const solving =
    options.isProving === false
      ? undefined
      : (await import("./solve")).startSolving({
          workers: options.workers,
          signal: options.signal,
        });
  const run: ProveRun = {
    running: new Map(),
    session: { caseErrors: 0 },
    results: options.results ?? new Map(),
    isFingerprinted: options.isFingerprinted ?? (() => true),
    solving,
    cache:
      solving && options.cacheDirectory !== undefined
        ? (await import("./proof-cache")).openProofCache(options.cacheDirectory, solving.solvers)
        : undefined,
    slots: createSlots(solving?.workers ?? 1),
    lastByFingerprint: new Map(),
    settings: {
      defaultMethods: options.defaultMethods,
      stretch: options.stretch ?? DEFAULT_SETTINGS.stretch,
      isFlattened: options.isFlattened ?? DEFAULT_SETTINGS.isFlattened,
      smtLogic: options.smtLogic ?? DEFAULT_SETTINGS.smtLogic,
      smtEncoding: options.smtEncoding ?? DEFAULT_SETTINGS.smtEncoding,
      onInput: options.onInput,
      onOutput: options.onOutput,
      smtCommand: options.smtCommand,
    },
  };
  const tasks: Promise<ProofReport>[] = [];
  const reportSettled = async () => {
    while (reports.length < tasks.length && !run.running.has(reports.length)) {
      options.signal?.throwIfAborted();
      const report = await tasks[reports.length];
      reports.push(report);
      options.onReport?.(report, obligations[reports.length - 1]);
    }
  };
  try {
    for (const [index, obligation] of obligations.entries()) {
      await run.slots.take("obligation");
      await reportSettled();
      options.signal?.throwIfAborted();
      const warnings: ObligationWarning[] = [];
      const onWarning: Warn = (warning) => warnings.push(warning);
      const report = proveWithBackends(obligation, index, run, onWarning)
        .catch((error: unknown) => getErrorReport(obligation, error, onWarning))
        .then((result): ProofReport => ({ ...result, warnings }));
      const settle = () => {
        run.running.delete(index);
        run.slots.release();
      };
      tasks.push(report);
      run.running.set(index, report.then(settle, settle));
    }
    await Promise.all(run.running.values());
    await reportSettled();
  } finally {
    solving?.close();
    await Promise.all(run.running.values());
  }
  return reports;
};

const checkBackends = (backends: readonly Backend[], solvers: SolverLookups) => {
  if (backends.length === 0) throw new TlaMissingBackendError("The list of backends is empty.");
  const missing = backends.find(
    (backend) => (backend === "smt" ? findSmtSolver(solvers) : solvers[backend]).kind === "missing",
  );
  if (missing !== undefined) throw new TlaMissingBackendError(getMissingMessage(missing));
};

/** Proves the theorems of a TLA+ module, or the invariants of the TypeScript program that compile() compiled into the spec it's given, with the provers installed on this machine. */
export const prove = async (options: ProveOptions): Promise<ProveResult> => {
  if (options.workers !== undefined && !(Number.isInteger(options.workers) && options.workers > 0))
    throw new TlaProverError(`workers must be a positive integer, not ${options.workers}`);
  const program = getCompiledProgram(options);
  const source =
    program === undefined
      ? options.source
      : (await import("../typescript/proof")).compileProofSpec(program).source;
  const backends = options.backends;
  const defaultMethods =
    backends === undefined || backends === "tlapm" ? undefined : backends.map(getBackendMethod);
  const loadedModules = new Map<string, string>();
  const results = getObligations(
    [{ file: `${getModuleName(source)}.tla`, source }],
    (moduleName) => {
      const provided = program === undefined ? options.loadModule?.(moduleName) : undefined;
      if (provided !== undefined) loadedModules.set(moduleName, provided);
      const loaded = provided ?? TLAPM_LIBRARY.get(moduleName);
      return loaded === undefined ? undefined : { file: `${moduleName}.tla`, source: loaded };
    },
  );
  const obligations = results.flatMap((result) => result.obligations);
  const counts = {
    missingProofCount: results.reduce((total, result) => total + result.summary.absent.length, 0),
    omittedProofCount: results.reduce((total, result) => total + result.summary.omitted.length, 0),
  };
  if (backends === "tlapm") {
    const tlapm = await import("./tlapm/delegate");
    const reports = await tlapm.proveWithTlapm({
      obligations,
      modules: loadedModules.set(getModuleName(source), source),
      rootName: getModuleName(source),
      workers: options.workers,
      signal: options.signal,
    });
    for (const report of reports) options.onObligation?.(report);
    return { obligations: reports, ...counts };
  }
  if (backends !== undefined) {
    const { findSolvers } = await import("./find-solvers");
    checkBackends(
      backends.map((backend) => (typeof backend === "string" ? backend : backend.name)),
      findSolvers(process.env),
    );
  }
  const reports = await proveObligations(obligations, {
    defaultMethods,
    workers: options.workers,
    signal: options.signal,
    cacheDirectory: options.cache === false ? undefined : (options.cache ?? ".tla-proofs"),
    onReport: (report) => options.onObligation?.(report.obligation),
  });
  return { obligations: reports.map((report) => report.obligation), ...counts };
};
