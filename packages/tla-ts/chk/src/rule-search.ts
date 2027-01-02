import { attempt, FINGERPRINT_BODY, RuleLevel } from "./rule-plans";
import { once } from "./once";
import { createPlainFunctions, type PlainFunctionPlan } from "./plain-order";
import { createPlanFingerprinter } from "./state-fingerprint";
import type { HashStep } from "./state-hasher";

export { createPlanFingerprinter } from "./state-fingerprint";
import { createRowFingerprinter } from "./row-fingerprint";
import type { LayoutKey } from "./packed-layout";
import { findRowPlan, isRowPlanFor, PackedStates, type RowPlan } from "./packed-states";
import { createRowImages, fingerprintImages, type RowImages } from "./row-images";
import { createCodec, type CodecPlan } from "./state-codec";
import { createKeyHasher, createViewHasher, type StateKeyPlan } from "./state-key";
import { SuccessorKeys } from "./successor-keys";
import { createRepresentative, getReadImagePlan, type StateImagePlan } from "./state-image";
import {
  type Arena,
  DEOPT,
  HELPERS,
  type CodeInputs,
  type CompiledSpec,
  type ExpandWords,
  type WordExpander,
  type FastEmitContext,
  type FingerprinterCode,
  type Plain,
  type RecPool,
  type ReplaceSearch,
  type WorkerEmitContext,
  UNDECIDED,
} from "./typed-tier-runtime";
import { compileRule, type RuleScope, type RuleShape, type RuleOperator } from "./rule-program";
import { createRuleRunner, type EmitStates, type FasterRule, type RuleRunner } from "./rule-engine";
import { toRule } from "./rule-markers";
import { createWordFingerprinter } from "./word-fingerprint";
import { createWordNext, createWordWorkerNext, type WordSearch } from "./word-search";

const IS_CHANGED = false;

export { createWordFingerprinter };

const hasOtherScalar = (reads: number[], state: Plain[], next: Plain[]) => {
  for (let place = 0; place < reads.length; place = (place + 1) | 0) {
    const index = reads[place] | 0;
    const item = state[index];
    const other = next[index];
    if (typeof item === "number" && typeof other === "number" && item !== other) return true;
  }
  return false;
};

/** The rules of a specification, as data that a worker can receive. */
export interface SpecRules {
  init: string | undefined;
  next: string;
  invariants: string[];
  /** The variables that decide each invariant, or undefined if something else does too. */
  invariantReads: (number[] | undefined)[];
  constraints: string[];
  constraintReads: (number[] | undefined)[];
  actionConstraints: string[];
  actionProperties: string | undefined;
  /** Predicates of a step, and then one for each position that `liveStep` sets. */
  liveAtoms: string[];
  liveStep: string;
  /** The bits of the atoms that hold in a step, without those that the word `known` has. */
  liveStepBits: string | undefined;
  stepPositions: number[];
  liveChanges: string[];
  /** The variables that decide each change, or undefined if something else does too. */
  liveChangeReads: (number[] | undefined)[];
  shapes: RuleShape[];
  /** The functions that the generator writes for the types of a specification. */
  functions: PlainFunctionPlan[];
  operators: RuleOperator[];
  areWordsBooleans: boolean[];
  /** Whether a state is its words, so that a search can hash and store what the engine emits. */
  isWordSearch: boolean;
  /** The faster code of the rules that ran often, which the main thread shares with its workers. */
  fasterRules: FasterRule[];
  /** Absent when the generated code reads and writes the states. */
  codec: CodecPlan | undefined;
  /** Set if states are rows of packed values, and the codec only tells their types. */
  rows: RowPlan | undefined;
  /** Absent when no `VIEW` or `SYMMETRY` decides which states are new, or when the generated code writes the key. */
  key: StateKeyPlan | undefined;
  /** Absent without `SYMMETRY`, or when the generated code finds the image of a state that stands for it. */
  image: StateImagePlan | undefined;
  /** Emits the value of a `VIEW` that isn't a list of variables. */
  view: { source: string; shapes: RuleShape[] } | undefined;
}

const RULE_BODY = toRule(FINGERPRINT_BODY);

const ignoreEmit = () => {};
const NO_VALUES: Plain[] = [];
const LARGEST_DIRECT_PREDICATE = 6;

const areSame = (reads: number[], state: Plain[], parent: Plain[]) => {
  for (let place = 0; place < reads.length; place = (place + 1) | 0) {
    const index = reads[place] | 0;
    if (!Object.is(state[index], parent[index])) return false;
  }
  return true;
};

type HashKey = (state: Plain[], arena: Arena, hash: Int32Array) => void;

const reuseKeys = (
  variables: number[],
  hashNew: HashKey,
  start?: (state: Plain[] | undefined) => void,
) => {
  const successors = new SuccessorKeys(Int32Array.from(variables));
  return {
    hashKey: (state: Plain[], arena: Arena, hash: Int32Array) => {
      if (successors.find(state, hash)) return;
      hashNew(state, arena, hash);
      successors.add(hash);
    },
    startParent: (state: Plain[] | undefined) => {
      successors.start(state);
      start?.(state);
    },
  };
};

interface ExpandedRecords {
  variable: number;
  pool: RecPool;
  words: Plain;
  records: Plain;
}

const withNumberedRecords = (
  key: StateKeyPlan | undefined,
  recPools: RecPool[],
  represent: (state: Plain[]) => Plain[],
) => {
  const expanded = (key?.pools ?? []).flatMap((pool, index): ExpandedRecords[] =>
    pool === undefined || key === undefined
      ? []
      : [{ variable: key.variables[index], pool: recPools[pool], words: false, records: false }],
  );
  if (expanded.length === 0) return represent;
  return (state: Plain[]) => {
    const plain = state.slice();
    for (const item of expanded) {
      const words = state[item.variable];
      if (!Array.isArray(words)) throw DEOPT;
      if (words !== item.words) {
        item.records = item.pool.expand(words);
        item.words = words;
      }
      plain[item.variable] = item.records;
    }
    const image = represent(plain);
    for (const item of expanded) {
      const records = image[item.variable];
      if (!Array.isArray(records)) throw DEOPT;
      image[item.variable] = records === item.records ? item.words : item.pool.pack(records);
    }
    return image;
  };
};

const createRuleKeys = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  view: CompiledSpec["view"],
) => {
  const images = rules.image === undefined ? undefined : createRepresentative(rules.image, inputs);
  const getImage = images && withNumberedRecords(rules.key, recPools, images.represent);
  let viewed = NO_VALUES;
  const keepView = (state: Plain[]) => {
    viewed = state;
  };
  const represent =
    view === undefined
      ? (getImage ?? compiled.represent)
      : (state: Plain[]) => {
          view(getImage === undefined ? state : getImage(state), keepView);
          return viewed;
        };
  if (rules.key === undefined) return { represent, startParent: undefined };
  const everyVariable = rules.shapes.map((_shape, variable) => variable);
  if (rules.key.isSymmetric) {
    const hasher = createKeyHasher(rules.key, inputs, recPools);
    return { represent, ...reuseKeys(everyVariable, hasher.hashKey, hasher.startParent) };
  }
  const hashView = createViewHasher(rules.key);
  if (rules.image === undefined && view === undefined) {
    return { represent, startParent: undefined, hashKey: hashView };
  }
  if (rules.image !== undefined && view === undefined) {
    const reads = rules.key.variables;
    const plan = getReadImagePlan(rules.image, reads);
    const readImages = createRepresentative(plan, inputs);
    return {
      represent,
      ...reuseKeys(
        [...new Set([...plan.variables, ...reads])],
        (state, arena, hash) => hashView(readImages.represent(state), arena, hash),
        readImages.startParent,
      ),
    };
  }
  return {
    represent,
    ...reuseKeys(
      everyVariable,
      (state, arena, hash) => hashView(represent(state), arena, hash),
      images?.startParent,
    ),
  };
};

const getBody = (source: string) =>
  source.slice(source.indexOf("=> {") + "=> {".length, source.lastIndexOf("}"));

const createRuleFingerprinter = (
  code: FingerprinterCode,
  words: Int32Array,
  recPools: RecPool[],
): ((state: Plain[]) => void) | undefined =>
  attempt(() => {
    const shapes = code.shapes;
    const source = toRule(code.source.slice(code.source.indexOf("\n")));
    const start = source.lastIndexOf(RULE_BODY);
    const body = source.slice(start + RULE_BODY.length, source.lastIndexOf("}"));
    const scope: RuleScope = {
      constants: {
        H: HELPERS,
        S: code.slices,
        A: code.atoms,
        Z: code.zeroRuns,
        Q: code.zeroRunStarts,
        W: words,
        RP: recPools,
        Math,
        ...Object.fromEntries(code.domains.map((domain, index) => [`D${index}`, domain])),
        ...Object.fromEntries(code.terms.map((terms, index) => [`E${index}`, terms])),
      },
      states: ["s"],
      hashTables: { slices: code.slices, runs: code.zeroRuns, runStarts: code.zeroRunStarts },
      shapes,
    };
    const program = compileRule(`let h = 0, l = 0;${source.slice(0, start)};${body}`, scope);
    const runner = createRuleRunner(program, new Int32Array(0), ignoreEmit);
    const input = new RuleInputs(runner, 0, getArrayVariables(shapes));
    return (state: Plain[]) => {
      input.load(state);
      runner.run();
    };
  });

export const createInterpretedFingerprinter = (
  code: FingerprinterCode,
  words: Int32Array,
  recPools: RecPool[],
) =>
  code.steps === undefined
    ? createRuleFingerprinter(code, words, recPools)
    : createPlanFingerprinter(code.steps, code, words, recPools);

const getConstants = (
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: Pick<CompiledSpec, "taken" | "composed">,
  functions: PlainFunctionPlan[],
  level: RuleLevel,
): Record<string, unknown> => ({
  J: level,
  ...createPlainFunctions(inputs.ranks, functions),
  H: HELPERS,
  C: compiled.taken,
  G: compiled.composed,
  RP: recPools,
  K: inputs.constants,
  S: inputs.constantSets,
  B: inputs.bitmaps,
  R: inputs.ranks,
  RI: inputs.rankOrder,
  D: inputs.indexes,
  L: inputs.lookups,
  Math,
});

type EmitState = (state: Plain[], isUnchanged: boolean) => void;

const getArrayVariables = (shapes: RuleShape[]) =>
  Uint8Array.from(shapes, (shape) => (shape.kind === "array" ? 1 : 0));

const EMPTY = new Int32Array(0);

type HoldsInAll = NonNullable<CompiledSpec["holdInAll"]>;

interface Expansion {
  /** The state whose steps a rule emits now, which doesn't change until it has emitted them all. */
  state: Plain[];
  count: number;
}

class RuleInputs {
  readonly registers: Int32Array;
  readonly references: Plain[];
  readonly start: number;
  readonly words: Int32Array;
  readonly arrays: Int32Array;
  loaded = 0;

  constructor(runner: RuleRunner | undefined, start: number, isArray: Uint8Array) {
    const places = (runner?.readInputs ?? [])
      .map((place) => place - start)
      .filter((index) => index >= 0 && index < isArray.length);
    this.registers = runner?.registers ?? EMPTY;
    this.references = runner?.references ?? [];
    this.start = start;
    this.words = Int32Array.from(places.filter((index) => isArray[index] === 0));
    this.arrays = Int32Array.from(places.filter((index) => isArray[index] === 1));
  }

  loadSource(state: Plain[], expansion: Expansion) {
    if (state !== expansion.state) {
      this.loaded = 0;
    } else if (this.loaded === expansion.count) {
      return;
    } else {
      this.loaded = expansion.count;
    }
    this.load(state);
  }

  load(state: Plain[]) {
    const start = this.start;
    const arrays = this.arrays;
    const references = this.references;
    for (let place = 0; place < arrays.length; place++) {
      const index = arrays[place] | 0;
      references[start + index] = state[index];
    }
    const words = this.words;
    const registers = this.registers;
    for (let place = 0; place < words.length; place++) {
      const index = words[place] | 0;
      const value = state[index];
      registers[start + index] = typeof value === "number" ? value : value ? 1 : 0;
    }
  }
}

const createRuleSteps = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  level: RuleLevel,
): Partial<CompiledSpec> => {
  const constants = getConstants(inputs, recPools, compiled, rules.functions, level);
  const operators = rules.operators;
  const shapes = rules.shapes;
  const isArray = getArrayVariables(shapes);
  const width = shapes.length;
  const runners: RuleRunner[] = [];
  const expansion: Expansion = { state: [], count: 0 };
  const createRunner = (
    source: string,
    scope: Partial<RuleScope>,
    onState?: EmitState,
    onStates?: EmitStates,
  ) =>
    attempt(() => {
      const runner = createRuleRunner(
        compileRule(source, { operators, constants, states: [], shapes, ...scope }),
        new Int32Array(0),
        ignoreEmit,
        onState,
        rules.fasterRules,
        onStates,
        compiled.taken,
      );
      runners.push(runner);
      return runner;
    });
  const batches = new Map<(typeof compiled.invariants)[number], HoldsInAll>();
  const createStatePredicate = (
    source: string,
    original: (typeof compiled.invariants)[number],
    reads: number[] | undefined,
  ) => {
    const step = createRunner(getBody(source), { states: ["state", "parent"] });
    const getInitial = once(() => {
      const runner = createRunner(getBody(source), {
        states: ["state"],
        constants: { ...constants, parent: undefined },
      });
      return { runner, inputs: new RuleInputs(runner, 0, isArray) };
    });
    if (step !== undefined && step.size <= LARGEST_DIRECT_PREDICATE) {
      if (reads === undefined) return original;
      const holdsDirectly = (state: Plain[], parent?: Plain[]) =>
        (parent !== undefined && areSame(reads, state, parent)) || original(state, parent);
      batches.set(holdsDirectly, (states, order, count, parent) => {
        for (let place = 0; place < count; place = (place + 1) | 0) {
          const state = states[order[place]];
          if (!areSame(reads, state, parent) && !original(state, parent)) return false;
        }
        return true;
      });
      return holdsDirectly;
    }
    const stepState = new RuleInputs(step, 0, isArray);
    const stepParent = new RuleInputs(step, width, isArray);
    const holds = (state: Plain[], parent?: Plain[]) => {
      if (reads !== undefined && parent !== undefined && areSame(reads, state, parent)) {
        return true;
      }
      if (parent === undefined) {
        const initial = getInitial();
        if (initial.runner === undefined) return original(state, parent);
        initial.inputs.load(state);
        return initial.runner.run() !== 0;
      }
      if (step === undefined) return original(state, parent);
      stepState.load(state);
      stepParent.load(parent);
      return step.run() !== 0;
    };
    if (step === undefined) return holds;
    let changed = new Int32Array(64);
    batches.set(holds, (states, order, count, parent) => {
      let checked = order;
      let size = count;
      if (reads !== undefined) {
        if (changed.length < count) changed = new Int32Array(2 * count);
        checked = changed;
        size = 0;
        for (let place = 0; place < count; place = (place + 1) | 0) {
          const index = order[place] | 0;
          if (areSame(reads, states[index], parent)) continue;
          changed[size] = index;
          size = (size + 1) | 0;
        }
      }
      if (size === 0) return true;
      stepParent.load(parent);
      return step.holdsInAll(states, checked, size, stepState.arrays, stepState.words);
    });
    return holds;
  };
  const createStepPredicate = (
    source: string,
    original: (state: Plain[], next: Plain[], bound: Plain[]) => boolean,
  ) => {
    const runner = createRunner(getBody(source), { states: ["state", "next"], list: "bound" });
    if (runner === undefined || runner.size <= LARGEST_DIRECT_PREDICATE) return original;
    const current = new RuleInputs(runner, 0, isArray);
    const following = new RuleInputs(runner, width, isArray);
    return (state: Plain[], next: Plain[], bound: Plain[]) => {
      current.loadSource(state, expansion);
      following.load(next);
      runner.references[width * 2] = bound;
      return runner.run() !== 0;
    };
  };
  const createChangePredicate = (
    source: string,
    original: (state: Plain[], next: Plain[]) => boolean,
  ) => {
    const predicate = createStepPredicate(source, original);
    return (state: Plain[], next: Plain[]) => predicate(state, next, NO_VALUES);
  };
  const createEmitter = (
    source: string,
    states: string[],
    original: (state: Plain[], emit: EmitState) => void,
    emittedShapes?: RuleShape[],
  ) => {
    let onState: EmitState = ignoreEmit;
    let onStates: EmitStates | undefined;
    let isRunning = false;
    const runner = createRunner(
      source,
      { states, isStateEmitted: true, emittedShapes },
      (state, isUnchanged) => onState(state, isUnchanged),
      (emitted, unchanged, count, actions) => {
        if (onStates !== undefined) {
          onStates(emitted, unchanged, count, actions);
          return;
        }
        for (let index = 0; index < count; index = (index + 1) | 0) {
          compiled.taken[0] = actions[index] | 0;
          onState(emitted[index], unchanged[index] !== 0);
        }
      },
    );
    if (runner === undefined) return original;
    const input = new RuleInputs(runner, 0, isArray);
    return (state: Plain[], emit: EmitState, emitAll?: EmitStates) => {
      if (isRunning) {
        original(state, emit);
        return;
      }
      isRunning = true;
      onState = emit;
      onStates = emitAll;
      try {
        input.load(state);
        runner.run();
      } finally {
        isRunning = false;
      }
    };
  };
  const stepPositions = rules.stepPositions;
  const stepCount = stepPositions.length;
  const resultCount = Math.max(-1, ...stepPositions) + 1;
  const taken = new Int32Array(resultCount);
  const step = createRunner(getBody(rules.liveStep), {
    states: ["state", "next"],
    constants: { ...constants, results: taken },
  });
  const liveState = new RuleInputs(step, 0, isArray);
  const liveNext = new RuleInputs(step, width, isArray);
  const liveStep =
    step === undefined
      ? compiled.liveStep
      : (state: Plain[], next: Plain[], results: Int8Array) => {
          liveState.loadSource(state, expansion);
          liveNext.load(next);
          for (let index = 0; stepCount > 1 && index < stepCount; index++) {
            const position = stepPositions[index];
            taken[position] = results[position];
          }
          step.run();
          for (let index = 0; index < stepCount; index++) {
            const position = stepPositions[index];
            results[position] = taken[position];
          }
        };
  const stepBits =
    rules.liveStepBits === undefined
      ? undefined
      : createRunner(getBody(rules.liveStepBits), {
          states: ["next", "state"],
          word: "known",
          isWordReturned: true,
        });
  const bitsNext = new RuleInputs(stepBits, 0, isArray);
  const bitsState = new RuleInputs(stepBits, width, isArray);
  const firstStep = rules.liveAtoms.length - rules.stepPositions.length;
  const stepResults = new Int8Array(resultCount);
  const init = compiled.init;
  const initialRule = rules.init;
  const getInitialEmitter =
    init === undefined || initialRule === undefined
      ? undefined
      : once(() =>
          createEmitter(initialRule, [], (_state, emit) =>
            init((state) => emit(state, IS_CHANGED)),
          ),
        );
  const property = compiled.actionProperties;
  const propertyRule =
    property === undefined || rules.actionProperties === undefined
      ? undefined
      : createRunner(getBody(rules.actionProperties), {
          states: ["state"],
          list: "successors",
          isListOfStates: true,
        });
  const propertyRunner =
    propertyRule !== undefined && propertyRule.size > LARGEST_DIRECT_PREDICATE
      ? propertyRule
      : undefined;
  const propertyState = new RuleInputs(propertyRunner, 0, isArray);
  const successors: Plain[][] = [];
  const holdProperties = (runner: RuleRunner, parent: Plain[]) => {
    propertyState.loadSource(parent, expansion);
    runner.references[width] = successors;
    runner.countRuns(successors.length - 1);
    return runner.run() !== 0;
  };
  const getStepEmitter = once(() => createEmitter(rules.next, ["state"], compiled.next));
  const invariants = compiled.invariants.map((invariant, index) =>
    createStatePredicate(rules.invariants[index], invariant, rules.invariantReads[index]),
  );
  const invariantBatches = invariants.map(
    (invariant): HoldsInAll =>
      batches.get(invariant) ??
      ((states, order, count, parent) => {
        for (let place = 0; place < count; place = (place + 1) | 0) {
          if (!invariant(states[order[place]], parent)) return false;
        }
        return true;
      }),
  );
  return {
    view:
      compiled.view && rules.view !== undefined
        ? createEmitter(rules.view.source, ["state"], compiled.view, rules.view.shapes)
        : undefined,
    init: getInitialEmitter && ((emit) => getInitialEmitter()(NO_VALUES, emit)),
    next: (state, emit, emitAll) => {
      expansion.state = state;
      expansion.count = (expansion.count + 1) | 0;
      try {
        getStepEmitter()(state, emit, emitAll);
      } finally {
        expansion.state = NO_VALUES;
      }
    },
    invariants,
    holdInAll: (states, order, count, parent) => {
      for (let index = 0; index < invariantBatches.length; index = (index + 1) | 0) {
        if (!invariantBatches[index](states, order, count, parent)) return false;
      }
      return true;
    },
    constraints: compiled.constraints.map((constraint, index) =>
      createStatePredicate(rules.constraints[index], constraint, rules.constraintReads[index]),
    ),
    actionConstraints: compiled.actionConstraints.map((constraint, index) =>
      createChangePredicate(rules.actionConstraints[index], constraint),
    ),
    actionProperties:
      propertyRunner === undefined
        ? property
        : (state) => (next) => {
            successors.length = 1;
            successors[0] = next;
            return holdProperties(propertyRunner, state);
          },
    holdPropertiesInAll:
      propertyRunner === undefined
        ? undefined
        : (states, order, count, parent) => {
            successors.length = count;
            for (let place = 0; place < count; place = (place + 1) | 0) {
              successors[place] = states[order[place]];
            }
            return holdProperties(propertyRunner, parent);
          },
    liveAtoms: compiled.liveAtoms.map((atom, index) => {
      if (index < firstStep) return createStepPredicate(rules.liveAtoms[index], atom);
      const position = rules.stepPositions[index - firstStep];
      return (state, next) => {
        stepResults.fill(UNDECIDED);
        liveStep(state, next, stepResults);
        return stepResults[position] === 1;
      };
    }),
    liveStep,
    liveStepsInAll:
      stepBits &&
      ((states, order, count, parent, known, results) => {
        bitsState.loadSource(parent, expansion);
        stepBits.collect(states, order, count, bitsNext.arrays, bitsNext.words, known, results);
      }),
    liveChanges: compiled.liveChanges.map((change, index) => {
      const predicate = createChangePredicate(rules.liveChanges[index], change);
      const reads = rules.liveChangeReads[index];
      return reads === undefined
        ? predicate
        : (state, next) => hasOtherScalar(reads, state, next) || predicate(state, next);
    }),
    prepareRules: (growth) => {
      for (const runner of runners) runner.prepare(growth);
    },
  };
};

export const createRuledSpec = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  level: RuleLevel,
): CompiledSpec => {
  const steps = createRuleSteps(rules, inputs, recPools, compiled, level);
  const { startParent, ...keys } = createRuleKeys(rules, inputs, recPools, compiled, steps.view);
  const next = steps.next ?? compiled.next;
  return {
    ...compiled,
    ...(rules.codec && createCodec(rules.codec)),
    ...keys,
    ...steps,
    next:
      startParent === undefined
        ? next
        : (state, emit, emitAll) => {
            startParent(state);
            try {
              next(state, emit, emitAll);
            } finally {
              startParent(undefined);
            }
          },
    createFastEmit: undefined,
    createFastNext: undefined,
    createWorkerEmit: undefined,
    createWorkerNext: undefined,
  };
};

const compileWordSearch = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  ruleLevel: RuleLevel,
  packed?: PackedStates,
  images?: RowImages,
): WordSearch | undefined => {
  const shapes =
    packed === undefined
      ? rules.areWordsBooleans.map((isBoolean): RuleShape =>
          isBoolean ? { kind: "boolean" } : { kind: "word" },
        )
      : rules.shapes;
  const constants = getConstants(inputs, recPools, compiled, rules.functions, ruleLevel);
  const operators = rules.operators;
  const next = attempt(() =>
    compileRule(rules.next, {
      operators,
      constants,
      states: ["state"],
      shapes,
      isStateEmitted: packed !== undefined,
      packed,
    }),
  );
  if (next === undefined) return undefined;
  const predicates = [...rules.invariants, ...rules.constraints];
  const invariants = predicates.map((predicate): RuleRunner | undefined =>
    attempt(() =>
      createRuleRunner(
        compileRule(getBody(predicate), {
          operators,
          constants,
          states: ["state", "parent"],
          shapes,
          packed,
        }),
        new Int32Array(0),
        ignoreEmit,
        ignoreEmit,
        rules.fasterRules,
      ),
    ),
  );
  return {
    packed: packed && { states: packed, next: compiled.next, images },
    next,
    invariants,
    constraintCount: rules.constraints.length,
    originals: [...compiled.invariants, ...compiled.constraints],
    areWordsBooleans: rules.areWordsBooleans,
    fasterRules: rules.fasterRules,
  };
};

/** Gives a search whose states are rows of packed values, or undefined if the plan isn't for its types. */
export const createPackedSearch = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  level: RuleLevel,
  rows: RowPlan,
) => {
  const plans = rules.codec?.variables;
  if (plans === undefined || !isRowPlanFor(rows, plans)) return undefined;
  const states = new PackedStates(rows);
  const images =
    rules.key && rules.image && createRowImages(rules.key, rules.image, inputs, recPools, states);
  if (rules.key !== undefined && images === undefined) return undefined;
  const compile = () => compileWordSearch(rules, inputs, recPools, compiled, level, states, images);
  let first: WordSearch | undefined;
  const takeSearch = () => {
    const search = first ?? compile();
    first = undefined;
    return search;
  };
  const codec = states.createCodec();
  const row = new Int32Array(rows.width);
  const hashImages = (state: Plain[], _arena: Arena, hash: Int32Array) => {
    states.write(state, row, 0);
    images?.hashRow(row, 0, hash);
  };
  return {
    ...codec,
    ...(images && { hash: hashImages, hashKey: hashImages }),
    stateBytes: rows.width * 4,
    packedStates: states,
    rowImages: images,
    prepare: () => {
      first = compile();
      return first !== undefined;
    },
    createWordNext: (context: FastEmitContext): WordExpander | undefined => {
      const search = takeSearch();
      return search && createWordNext(search, context);
    },
    createWordWorkerNext: (context: WorkerEmitContext): ExpandWords | undefined => {
      const search = takeSearch();
      return search && createWordWorkerNext(search, context);
    },
  };
};

export type PackedSearchCodec = NonNullable<ReturnType<typeof createPackedSearch>>;

/** Finds rows that can hold the states of a search, and compiles the search for them. */
export const findPackedSearch = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  level: RuleLevel,
  states: Plain[][],
  earlier: number,
) => {
  if (rules.codec === undefined || rules.codec.areWordsBooleans !== undefined) { console.error('NOROWS', rules.codec === undefined ? 'codec' : 'words'); return undefined; }
  if (rules.next.includes('G[0]')) { console.error('NOROWS G'); return undefined; }
  const key = rules.key;
  if (key !== undefined && !key.isSymmetric) return undefined;
  const keys: LayoutKey[] = [];
  for (const [index, variable] of (key?.variables ?? []).entries()) {
    if (key !== undefined) keys[variable] = { key: key.plans[index], atoms: inputs.atoms };
  }
  const rows = findRowPlan(rules.codec.variables, states, keys, earlier);
  const search = rows && createPackedSearch(rules, inputs, recPools, compiled, level, rows);
  if (rows !== undefined && search === undefined) console.error('NOROWS search');
  const isReady = rows !== undefined && search?.prepare() === true;
  if (rows !== undefined) console.error('NOROWS', isReady ? 'packed' : 'prepare');
  return rows && search && isReady ? { rows, search } : undefined;
};

export const createRuleNext = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  ruleLevel: RuleLevel,
  context: FastEmitContext,
): WordExpander | undefined => {
  const search = compileWordSearch(rules, inputs, recPools, compiled, ruleLevel);
  return search && createWordNext(search, context);
};

const createRuleWorkerNext = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  ruleLevel: RuleLevel,
  context: WorkerEmitContext,
): ExpandWords | undefined => {
  const search = compileWordSearch(rules, inputs, recPools, compiled, ruleLevel);
  return search && createWordWorkerNext(search, context);
};

/** Evaluates a constant predicate, or returns undefined if the engine can't. */
export const evaluateRule = (
  source: string,
  rules: Pick<SpecRules, "functions" | "operators">,
  inputs: CodeInputs,
  recPools: RecPool[],
  level: RuleLevel,
): boolean | undefined => {
  const counts = { taken: new Int32Array(1), composed: new Int32Array(1) };
  const runner = attempt(() =>
    createRuleRunner(
      compileRule(source, {
        operators: rules.operators,
        constants: getConstants(inputs, recPools, counts, rules.functions, level),
        states: [],
        shapes: [],
      }),
      new Int32Array(0),
      ignoreEmit,
    ),
  );
  return runner && runner.run() !== 0;
};

/** Fingerprints packed states, or the images of them that TLC keeps. */
export const createImageFingerprinter = (
  steps: HashStep[],
  tables: FingerprinterCode,
  recPools: RecPool[],
  packed: PackedStates,
  fingerprintPlain: (states: Int32Array, start: number) => Int32Array,
  images: RowImages | undefined,
) => {
  if (images?.isOrdered === false) return undefined;
  const row = createRowFingerprinter(steps, tables, recPools, packed, fingerprintPlain);
  return images === undefined
    ? row
    : row && fingerprintImages(images, packed, row, fingerprintPlain);
};

/** Gives a worker the rule engine when the main thread uses it. */
export const replaceSearch: ReplaceSearch = (worker, compiled, words, recPools, level) => {
  const rules = worker.rules;
  if (rules === undefined) return { compiled, fingerprint: undefined };
  const code = worker.fingerprinter;
  const inputs = worker.code.inputs;
  const ruleLevel = new RuleLevel(level);
  const isWordSearch = rules.isWordSearch && worker.live === undefined;
  const ruled = createRuledSpec(rules, inputs, recPools, compiled, ruleLevel);
  const fingerprint = code && createInterpretedFingerprinter(code, words, recPools);
  const rows = rules.rows;
  const packed = rows && createPackedSearch(rules, inputs, recPools, ruled, ruleLevel, rows);
  if (rows !== undefined && packed !== undefined) {
    const fingerprintRow = (states: Int32Array, start: number) => {
      const state = packed.packedStates.read(states, start);
      fingerprint?.(worker.isRepresented ? ruled.represent(state) : state);
      return words;
    };
    return {
      compiled: { ...ruled, ...packed },
      fingerprint,
      wordFingerprinter:
        code?.steps === undefined
          ? undefined
          : createImageFingerprinter(
              code.steps,
              code,
              recPools,
              packed.packedStates,
              fingerprintRow,
              packed.rowImages,
            ),
    };
  }
  return {
    compiled: {
      ...ruled,
      createWordWorkerNext: isWordSearch
        ? (context) => createRuleWorkerNext(rules, inputs, recPools, compiled, ruleLevel, context)
        : undefined,
    },
    fingerprint,
    wordFingerprinter:
      isWordSearch && code?.steps !== undefined && !worker.isRepresented
        ? createWordFingerprinter(code.steps, code, recPools, rules.areWordsBooleans.length)
        : undefined,
  };
};
