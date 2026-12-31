import { ComponentFingerprints } from "./component-fingerprints";
import { createFingerprintProgram, type FingerprintProgram } from "./fingerprint-program";
import {
  HashNode,
  INTEGER_COUNT,
  RUNS_UNTIL_JOINED,
  StateHasher,
  WIDE_INTEGER_COUNT,
  type FingerprintTables,
  type HashPlan,
  type HashStep,
} from "./state-hasher";
import type { Plain, RecPool } from "./typed-tier-runtime";

const MAXIMUM_MISSES = 1 << 16;
const MISSES_UNTIL_WIDER = 4096;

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
  let components: ComponentFingerprints | undefined;
  let runs = 0;
  let misses = 0;
  const createProgram = (known: StateHasher, state: Plain[], integerCount: number) =>
    createFingerprintProgram(known.createCopy(), steps, plans, state, integerCount);
  return (state: Plain[], numbers?: Int32Array) => {
    hasher ??= new StateHasher(tables, words, recPools);
    if (numbers !== undefined) {
      components ??= new ComponentFingerprints(steps, plans, tables, recPools);
      while (!components.run(hasher, state, numbers));
      return;
    }
    if (program !== undefined) {
      if (program.run(hasher, state)) return;
      misses++;
      if (misses === MISSES_UNTIL_WIDER) {
        program = createProgram(hasher, state, WIDE_INTEGER_COUNT) ?? program;
      } else if (misses > MAXIMUM_MISSES) {
        program = undefined;
      }
    } else if (runs < RUNS_UNTIL_JOINED && ++runs === RUNS_UNTIL_JOINED) {
      program = createProgram(hasher, state, INTEGER_COUNT);
    }
    for (let index = 0; index < length; index++) hasher.addStep(steps[index], plans[index], state);
  };
};
