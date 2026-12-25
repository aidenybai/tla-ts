import { createHash } from "node:crypto";
import { join } from "node:path";
import { getErrorCode } from "../errors";
import { fileSystem } from "../file-system";
import { BACKENDS, findSmtSolver, type SolverLookup, type SolverLookups } from "./backends";
import { getBudget, type Method } from "./prep/methods";

declare const __TLA_TS_BUILD_ID__: string | undefined;

const BUILD_ID = typeof __TLA_TS_BUILD_ID__ === "string" ? __TLA_TS_BUILD_ID__ : "";

interface CachedResult {
  budget: number;
  failure: string | undefined;
}

const RESULT = /^([0-9a-f]{64}) (?:proved|failed ([\d.]+) (.+))$/;

const readResults = (path: string) => {
  const results = new Map<string, CachedResult>();
  if (!fileSystem.existsSync(path)) return results;
  for (const line of fileSystem.readFileSync(path, "utf8").split("\n")) {
    const match = RESULT.exec(line);
    if (match) results.set(match[1], { budget: Number(match[2] ?? 0), failure: match[3] });
  }
  return results;
};

const identifySolver = (lookup: SolverLookup) =>
  lookup.kind === "missing"
    ? undefined
    : lookup.paths.map((path) => {
        const status = fileSystem.statSync(path);
        return [path, status.size, status.mtimeMs];
      });

export const openProofCache = (directory: string, solvers: SolverLookups) => {
  const path = join(directory, "results");
  const identities = new Map<Method["prover"], ReturnType<typeof identifySolver>>(
    BACKENDS.map((backend) => [
      backend,
      identifySolver(backend === "smt" ? findSmtSolver(solvers) : solvers[backend]),
    ]),
  );
  const warn = (action: string, error: unknown) =>
    process.emitWarning(`tla-ts can't ${action} ${path}: ${getErrorCode(error)}`);
  const results = (() => {
    try {
      return readResults(path);
    } catch (error) {
      if (getErrorCode(error) === undefined) throw error;
      warn("read", error);
      return new Map<string, CachedResult>();
    }
  })();
  let isWritable = true;
  let isDirectoryCreated = false;
  const getKey = (fingerprint: string, method: Method) => {
    const identity = identities.get(method.prover);
    return (
      identity &&
      createHash("sha256")
        .update(
          JSON.stringify([
            BUILD_ID,
            fingerprint,
            method.prover,
            method.tactic,
            method.rlimit === undefined ? "seconds" : "steps",
            identity,
          ]),
        )
        .digest("hex")
    );
  };
  return {
    find: (fingerprint: string, method: Method) => {
      const key = getKey(fingerprint, method);
      const result = key === undefined ? undefined : results.get(key);
      return result && (result.failure === undefined || result.budget >= getBudget(method))
        ? result
        : undefined;
    },
    add: (fingerprint: string, method: Method, failure: string | undefined) => {
      const key = getKey(fingerprint, method);
      if (key === undefined || !isWritable) return;
      const result = failure === undefined ? "proved" : `failed ${getBudget(method)} ${failure}`;
      try {
        if (!isDirectoryCreated) {
          fileSystem.mkdirSync(directory, { recursive: true });
          isDirectoryCreated = true;
        }
        // Node can stop halfway through a line, so each result starts on a new one.
        fileSystem.appendFileSync(path, `\n${key} ${result}`);
      } catch (error) {
        if (getErrorCode(error) === undefined) throw error;
        isWritable = false;
        warn("write", error);
      }
    },
  };
};
