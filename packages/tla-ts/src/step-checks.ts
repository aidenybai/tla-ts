import type { Definition } from "./ast";
import type { CheckOptions } from "./check";
import { createDefinitionReferenceScanner } from "./dependencies";
import { isRuleEngineLoaded } from "./rule-plans";
import type { Environment } from "./evaluate";
import { getRootKey } from "./root-key";
import type { HoldsStep, StepExpressions } from "./typed-tier";
import { DEFAULT_SET_BOUND, type Value } from "./values";

export type StepCompiler = (
  environment: Environment,
  names: string[],
  expressions: StepExpressions,
  steps: Value[][][],
) => HoldsStep | undefined;

const getReachedDefinitions = (
  names: string[],
  environment: Environment,
): ReadonlySet<Definition> => {
  const reached = new Set<Definition>();
  const addDefinition = (definition: Definition) => {
    reached.add(definition);
  };
  for (const name of names) {
    const definition = environment.definitions.get(getRootKey(name, environment));
    if (definition) addDefinition(definition);
  }
  const scan = createDefinitionReferenceScanner(environment);
  for (const definition of reached) scan(definition, addDefinition);
  return reached;
};

/** Loads the compiler for a simulation's checks, or returns undefined if its options leave them to the interpreter. */
export const loadStepCompiler = async (
  options: Pick<CheckOptions, "preparedModules" | "maxSetSize">,
): Promise<StepCompiler | undefined> => {
  if (
    options.preparedModules !== undefined ||
    (options.maxSetSize !== undefined && options.maxSetSize <= DEFAULT_SET_BOUND)
  ) {
    return undefined;
  }
  const typedTier = await import("./typed-tier");
  const engine = isRuleEngineLoaded() ? await import("./rule-search") : undefined;
  return (environment, names, expressions, steps) => {
    const reached = getReachedDefinitions(names, environment);
    return typedTier.compileStepChecks(environment, reached, expressions, steps, engine);
  };
};

const SAMPLED_CHECKS = 8;
const COMPILED_AFTER = 40;
const LEAST_SAMPLES = 8;
const KEPT_STEPS = 64;
const TRIED_CHECKS = 512;
const MAXIMUM_COMPILES = 4;

/** Decides when the checks of a simulated step run compiled: once the interpreter has spent as long on them as compiling takes, and only while they then run faster. */
export class StepChecks {
  private readonly compile: (steps: Value[][][]) => HoldsStep | undefined;
  private compiled: HoldsStep | undefined;
  private readonly steps: Value[][][] = [];
  private isDropped = false;
  private compiles = 0;
  private missed = 0;
  private evaluated = 0;
  private evaluatedSamples = 0;
  private evaluatedMs = 0;
  private tried = 0;
  private triedSamples = 0;
  private triedMs = 0;

  constructor(compile: (steps: Value[][][]) => HoldsStep | undefined) {
    this.compile = compile;
  }

  holds(state: Value[], next: Value[]) {
    const compiled = this.compiled;
    if (compiled === undefined) return false;
    if (this.tried >= TRIED_CHECKS) return this.isHeld(compiled, state, next);
    const isSampled = this.tried++ % SAMPLED_CHECKS === 0;
    const startedAt = isSampled ? performance.now() : 0;
    const isHeld = this.isHeld(compiled, state, next);
    if (isSampled) {
      this.triedMs += performance.now() - startedAt;
      this.triedSamples++;
    }
    if (this.tried === TRIED_CHECKS) {
      const isFaster = this.triedMs / this.triedSamples < this.evaluatedMs / this.evaluatedSamples;
      if (!isFaster) this.drop();
    }
    return isHeld;
  }

  start() {
    if (this.isDropped || this.compiled !== undefined) return undefined;
    return this.evaluated++ % SAMPLED_CHECKS === 0 ? performance.now() : undefined;
  }

  finish(startedAt: number, state: Value[], next: Value[]) {
    this.evaluatedMs += performance.now() - startedAt;
    this.keepStep(this.evaluatedSamples++, state, next);
    if (
      this.evaluatedSamples >= LEAST_SAMPLES &&
      this.evaluatedMs * SAMPLED_CHECKS >= COMPILED_AFTER
    ) {
      this.recompile();
    }
  }

  private isHeld(compiled: HoldsStep, state: Value[], next: Value[]) {
    try {
      return compiled(state, next);
    } catch {
      this.keepStep(this.missed++, state, next);
      if (this.missed % KEPT_STEPS === 0) this.recompile();
      return false;
    }
  }

  private keepStep(position: number, state: Value[], next: Value[]) {
    this.steps[position % KEPT_STEPS] = [state, next];
  }

  private recompile() {
    this.compiled =
      this.compiles++ < MAXIMUM_COMPILES ? this.compile(this.steps.slice()) : undefined;
    this.tried = 0;
    this.triedSamples = 0;
    this.triedMs = 0;
    if (this.compiled === undefined) this.drop();
  }

  private drop() {
    this.compiled = undefined;
    this.isDropped = true;
    this.steps.length = 0;
  }
}
