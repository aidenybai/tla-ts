import { createFingerprintProgram, type FingerprintProgram } from "./fingerprint-program";
import {
  HashNode,
  RUNS_UNTIL_JOINED,
  StateHasher,
  type FingerprintTables,
  type HashPlan,
  type HashStep,
} from "./state-hasher";
import type { Plain, RecPool } from "./typed-tier-runtime";

const MAXIMUM_MISSES = 1 << 16;

/** Fingerprints states as the generated code does. */
export const createPlanFingerprinter = (
  steps: HashStep[],
  tables: FingerprintTables,
  words: Int32Array,
  recPools: RecPool[],
) => {
  const length = steps.length;
  let hasher: StateHasher | undefined;
  const nodes = new Map<HashPlan, HashNode>();
  const plans = steps.map((step) =>
    step.plan === undefined ? undefined : (nodes.get(step.plan) ?? new HashNode(step.plan, nodes)),
  );
  let program: FingerprintProgram | undefined;
  let runs = 0;
  let misses = 0;
  return (state: Plain[]) => {
    hasher ??= new StateHasher(tables, words, recPools);
    if (program !== undefined) {
      if (program.run(hasher, state)) return;
      if (++misses > MAXIMUM_MISSES) program = undefined;
    } else if (runs < RUNS_UNTIL_JOINED && ++runs === RUNS_UNTIL_JOINED) {
      program = createFingerprintProgram(hasher.createCopy(), steps, plans, state);
    }
    for (let index = 0; index < length; index++) hasher.addStep(steps[index], plans[index], state);
  };
};
