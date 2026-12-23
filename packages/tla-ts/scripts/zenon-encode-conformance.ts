import { join } from "node:path";
import { TlaError } from "../src/errors";
import { encodeForBackend } from "../src/prover/prove";
import { CORPORA_DIRECTORY } from "./corpora";
import { getInputDigest, getObligationsById, readProofRecords } from "./proof-records";

const loadObligations = (moduleId: string) => {
  try {
    return getObligationsById(join(CORPORA_DIRECTORY, moduleId));
  } catch (error) {
    if (error instanceof TlaError) return undefined;
    throw error;
  }
};

const getOutcome = (
  obligations: ReturnType<typeof loadObligations>,
  id: number,
  input: string,
) => {
  if (obligations === undefined) return "module error";
  const obligation = obligations.get(id);
  if (obligation === undefined) return "missing";
  try {
    return getInputDigest(encodeForBackend(obligation, "zenon", { caseErrors: 0 })) === input
      ? "match"
      : "mismatch";
  } catch (error) {
    if (error instanceof Error) return error.name;
    throw error;
  }
};

const outcomes = readProofRecords().flatMap((module) => {
  const runs = module.obligations.flatMap((obligation) =>
    (obligation.status !== "proved" && obligation.status !== "failed") ||
    obligation.zenon === undefined
      ? []
      : [{ id: obligation.id, input: obligation.zenon.input }],
  );
  if (runs.length === 0) return [];
  const obligations = loadObligations(module.id);
  return runs.map((run) => {
    const outcome = getOutcome(obligations, run.id, run.input);
    if (outcome !== "match") console.log(`${outcome.padEnd(12)} ${module.id} #${run.id}`);
    return outcome;
  });
});

for (const [outcome, matching] of Map.groupBy(outcomes, (innerOutcome) => innerOutcome))
  console.log(`${outcome}: ${matching.length}`);
if (outcomes.some((outcome) => outcome !== "match")) process.exitCode = 1;
