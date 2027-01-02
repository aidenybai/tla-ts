import type { Definition } from "./ast";
import type { CheckOptions } from "./check";
import { createDefinitionReferenceScanner } from "./dependencies";
import { isRuleEngineLoaded } from "./rule-plans";
import type { Environment } from "./evaluate";
import { getRootKey } from "./root-key";
import type { CompiledSteps, HoldsStep, StepExpressions, SteppedCheck } from "./typed-tier";
import { DEFAULT_SET_BOUND, type Value } from "./values";

export interface StepCompiler {
  compileChecks: (
    environment: Environment,
    names: string[],
    expressions: StepExpressions,
    steps: Value[][][],
  ) => HoldsStep | undefined;
  compileSteps: (
    environment: Environment,
    names: string[],
    check: SteppedCheck,
    initialStates: Value[][],
    tryBehaviors: (steps: CompiledSteps) => void,
  ) => CompiledSteps | undefined;
}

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

/** Loads the compiler for a simulation, or returns undefined if its options leave it to the interpreter. */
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
  return {
    compileChecks: (environment, names, expressions, steps) => {
      const reached = getReachedDefinitions(names, environment);
      return typedTier.compileStepChecks(environment, reached, expressions, steps, engine);
    },
    compileSteps: (environment, names, check, initialStates, tryBehaviors) => {
      const reached = getReachedDefinitions(names, environment);
      return typedTier.compileSteps(
        environment,
        reached,
        check,
        initialStates,
        tryBehaviors,
        engine,
      );
    },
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
      // HACK: a step that is not held runs again in the interpreter, which raises the error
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

/** Where a behavior starts: at one of the initial states, with the state of the random generator before its first step. */
export interface BehaviorStart {
  initial: number;
  random: bigint;
}

const KEPT_BEHAVIORS = 8;
const COMPARED_MS = 20;

/** Decides when a simulation takes its steps compiled, as `StepChecks` decides it for their checks. */
export class BehaviorSteps {
  steps: CompiledSteps | undefined;
  private readonly compile: (behaviors: BehaviorStart[]) => CompiledSteps | undefined;
  private readonly behaviors: BehaviorStart[] = [];
  private isDropped = false;
  private isWarm = false;
  private isCompared = false;
  private compiles = 0;
  private walked = 0;
  private missed = 0;
  private evaluatedStates = 0;
  private evaluatedMs = 0;
  private compiledStates = 0;
  private compiledMs = 0;

  constructor(compile: (behaviors: BehaviorStart[]) => CompiledSteps | undefined) {
    this.compile = compile;
  }

  addEvaluated(behavior: BehaviorStart, states: number, milliseconds: number) {
    if (this.isDropped || this.steps !== undefined) return;
    this.evaluatedStates += states;
    this.evaluatedMs += milliseconds;
    this.keepBehavior(this.walked++, behavior);
    if (this.evaluatedMs >= COMPILED_AFTER) this.recompile();
  }

  addCompiled(states: number, milliseconds: number) {
    this.walked++;
    if (this.isCompared) return;
    this.compiledStates += states;
    this.compiledMs += milliseconds;
    if (this.compiledMs < COMPARED_MS) return;
    if (!this.isWarm) {
      this.isWarm = true;
      this.compiledStates = 0;
      this.compiledMs = 0;
      return;
    }
    this.isCompared = true;
    const isFaster =
      this.compiledMs * this.evaluatedStates < this.evaluatedMs * this.compiledStates;
    if (!isFaster) this.drop();
  }

  addMissed(behavior: BehaviorStart) {
    this.walked++;
    this.keepBehavior(this.missed++, behavior);
    if (this.missed >= KEPT_BEHAVIORS && this.missed * 2 > this.walked) this.recompile();
  }

  private keepBehavior(position: number, behavior: BehaviorStart) {
    this.behaviors[position % KEPT_BEHAVIORS] = behavior;
  }

  private recompile() {
    this.steps =
      this.compiles++ < MAXIMUM_COMPILES ? this.compile(this.behaviors.slice()) : undefined;
    this.walked = 0;
    this.missed = 0;
    if (this.steps === undefined) this.drop();
  }

  private drop() {
    this.steps = undefined;
    this.isDropped = true;
    this.behaviors.length = 0;
  }
}
