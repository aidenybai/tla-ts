import { attempt, FINGERPRINT_BODY, RuleLevel } from "./rule-plans";
import { createPlainFunctions, type PlainFunctionPlan } from "./plain-order";
import { createPlanFingerprinter } from "./state-fingerprint";

export { createPlanFingerprinter } from "./state-fingerprint";
import { createCodec, hashStateWords, type CodecPlan } from "./state-codec";
import { createKeyHasher, createViewHasher, type StateKeyPlan } from "./state-key";
import { createRepresentative, type StateImagePlan } from "./state-image";
import {
  addPage,
  type Arena,
  DEOPT,
  HELPERS,
  type CodeInputs,
  type CompiledSpec,
  type FastEmitContext,
  type FingerprinterCode,
  type Plain,
  type RecPool,
  type ReplaceSearch,
  type WorkerEmitContext,
} from "./typed-tier-runtime";
import { compileRule, type RuleScope, type RuleShape, type RuleOperator } from "./rule-program";
import { createRuleRunner, type RuleRunner } from "./rule-engine";
import { toRule } from "./rule-markers";

/** The rules of a specification, as data that a worker can receive. */
export interface SpecRules {
  init: string | undefined;
  next: string;
  invariants: string[];
  constraints: string[];
  actionConstraints: string[];
  actionProperties: string | undefined;
  /** Predicates of a step, and then one for each position that `liveStep` sets. */
  liveAtoms: string[];
  liveStep: string;
  stepPositions: number[];
  liveChanges: string[];
  shapes: RuleShape[];
  /** The functions that the generator writes for the types of a specification. */
  functions: PlainFunctionPlan[];
  operators: RuleOperator[];
  areWordsBooleans: boolean[];
  /** Whether a state is its words, so that a search can hash and store what the engine emits. */
  isWordSearch: boolean;
  /** Absent when the generated code reads and writes the states. */
  codec: CodecPlan | undefined;
  /** Absent when no `VIEW` or `SYMMETRY` decides which states are new, or when the generated code writes the key. */
  key: StateKeyPlan | undefined;
  /** Absent without `SYMMETRY`, or when the generated code finds the image of a state that stands for it. */
  image: StateImagePlan | undefined;
}

const RULE_BODY = toRule(FINGERPRINT_BODY);

const ignoreEmit = () => {};
const NO_VALUES: Plain[] = [];
const LARGEST_DIRECT_PREDICATE = 6;

const createRuleKeys = (rules: SpecRules, inputs: CodeInputs, compiled: CompiledSpec) => {
  const represent =
    rules.image === undefined ? compiled.represent : createRepresentative(rules.image, inputs);
  if (rules.key === undefined) return { represent };
  if (rules.key.isSymmetric) return { represent, hashKey: createKeyHasher(rules.key, inputs) };
  const hashView = createViewHasher(rules.key);
  return {
    represent,
    hashKey:
      rules.image === undefined
        ? hashView
        : (state: Plain[], arena: Arena, hash: Int32Array) =>
            hashView(represent(state), arena, hash),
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
    const isArray = getArrayVariables(shapes);
    return (state: Plain[]) => {
      loadState(runner, 0, state, isArray);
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

const loadState = (runner: RuleRunner, start: number, state: Plain[], isArray: Uint8Array) => {
  const registers = runner.registers;
  const references = runner.references;
  const width = state.length;
  for (let index = 0; index < width; index++) {
    const value = state[index];
    if (isArray[index] === 1) references[start + index] = value;
    else if (typeof value === "number") registers[start + index] = value;
    else registers[start + index] = value ? 1 : 0;
  }
};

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
  const createRunner = (source: string, scope: Partial<RuleScope>, onState?: EmitState) =>
    attempt(() =>
      createRuleRunner(
        compileRule(source, { operators, constants, states: [], shapes, ...scope }),
        new Int32Array(0),
        ignoreEmit,
        onState,
      ),
    );
  const createStatePredicate = (source: string, original: (typeof compiled.invariants)[number]) => {
    const step = createRunner(getBody(source), { states: ["state", "parent"] });
    const initial = createRunner(getBody(source), {
      states: ["state"],
      constants: { ...constants, parent: undefined },
    });
    if (step !== undefined && step.size <= LARGEST_DIRECT_PREDICATE) return original;
    const isStateRead = step === undefined || (step.readStates & 1) !== 0;
    const isParentRead = step === undefined || (step.readStates & 2) !== 0;
    return (state: Plain[], parent?: Plain[]) => {
      const runner = parent === undefined ? initial : step;
      if (runner === undefined) return original(state, parent);
      if (isStateRead || parent === undefined) loadState(runner, 0, state, isArray);
      if (isParentRead && parent !== undefined) loadState(runner, width, parent, isArray);
      return runner.run() !== 0;
    };
  };
  const createStepPredicate = (
    source: string,
    original: (state: Plain[], next: Plain[], bound: Plain[]) => boolean,
  ) => {
    const runner = createRunner(getBody(source), { states: ["state", "next"], list: "bound" });
    if (runner === undefined) return original;
    const isStateRead = (runner.readStates & 1) !== 0;
    const isNextRead = (runner.readStates & 2) !== 0;
    return (state: Plain[], next: Plain[], bound: Plain[]) => {
      if (isStateRead) loadState(runner, 0, state, isArray);
      if (isNextRead) loadState(runner, width, next, isArray);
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
  ) => {
    let onState: EmitState = ignoreEmit;
    let isRunning = false;
    const runner = createRunner(source, { states, isStateEmitted: true }, (state, isUnchanged) =>
      onState(state, isUnchanged),
    );
    if (runner === undefined) return original;
    return (state: Plain[], emit: EmitState) => {
      if (isRunning) {
        original(state, emit);
        return;
      }
      isRunning = true;
      onState = emit;
      try {
        loadState(runner, 0, state, isArray);
        runner.run();
      } finally {
        isRunning = false;
      }
    };
  };
  const resultCount = Math.max(-1, ...rules.stepPositions) + 1;
  const taken = new Int32Array(resultCount);
  const step = createRunner(getBody(rules.liveStep), {
    states: ["state", "next"],
    constants: { ...constants, results: taken },
  });
  const liveStep =
    step === undefined
      ? compiled.liveStep
      : (state: Plain[], next: Plain[], results: Int8Array) => {
          loadState(step, 0, state, isArray);
          loadState(step, width, next, isArray);
          step.run();
          for (let index = 0; index < rules.stepPositions.length; index++) {
            const position = rules.stepPositions[index];
            results[position] = taken[position];
          }
        };
  const firstStep = rules.liveAtoms.length - rules.stepPositions.length;
  const stepResults = new Int8Array(resultCount);
  const init = compiled.init;
  const emitInitial =
    init === undefined || rules.init === undefined
      ? undefined
      : createEmitter(rules.init, [], (_state, emit) => init((state) => emit(state, false)));
  const property = compiled.actionProperties;
  const holdsProperties =
    property === undefined || rules.actionProperties === undefined
      ? undefined
      : createChangePredicate(rules.actionProperties, (state, next) => property(state)(next));
  return {
    init: emitInitial && ((emit) => emitInitial(NO_VALUES, emit)),
    next: createEmitter(rules.next, ["state"], compiled.next),
    invariants: compiled.invariants.map((invariant, index) =>
      createStatePredicate(rules.invariants[index], invariant),
    ),
    constraints: compiled.constraints.map((constraint, index) =>
      createStatePredicate(rules.constraints[index], constraint),
    ),
    actionConstraints: compiled.actionConstraints.map((constraint, index) =>
      createChangePredicate(rules.actionConstraints[index], constraint),
    ),
    actionProperties: holdsProperties && ((state) => (next) => holdsProperties(state, next)),
    liveAtoms: compiled.liveAtoms.map((atom, index) => {
      if (index < firstStep) return createStepPredicate(rules.liveAtoms[index], atom);
      const position = rules.stepPositions[index - firstStep];
      return (state, next) => {
        liveStep(state, next, stepResults);
        return stepResults[position] === 1;
      };
    }),
    liveStep,
    liveChanges: compiled.liveChanges.map((change, index) =>
      createChangePredicate(rules.liveChanges[index], change),
    ),
  };
};

export const createRuledSpec = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  level: RuleLevel,
): CompiledSpec => ({
  ...compiled,
  ...(rules.codec && createCodec(rules.codec)),
  ...createRuleKeys(rules, inputs, compiled),
  ...createRuleSteps(rules, inputs, recPools, compiled, level),
  createFastEmit: undefined,
  createFastNext: undefined,
  createWorkerEmit: undefined,
  createWorkerNext: undefined,
});

const compileWordSearch = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  ruleLevel: RuleLevel,
) => {
  const shapes = rules.areWordsBooleans.map((isBoolean): RuleShape =>
    isBoolean ? { kind: "boolean" } : { kind: "word" },
  );
  const constants = getConstants(inputs, recPools, compiled, rules.functions, ruleLevel);
  const operators = rules.operators;
  const next = attempt(() =>
    compileRule(rules.next, { operators, constants, states: ["state"], shapes }),
  );
  if (next === undefined) return undefined;
  const invariants = rules.invariants.map((invariant): RuleRunner | undefined =>
    attempt(() =>
      createRuleRunner(
        compileRule(getBody(invariant), {
          operators,
          constants,
          states: ["state", "parent"],
          shapes,
        }),
        new Int32Array(0),
        ignoreEmit,
      ),
    ),
  );
  return { next, invariants };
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

/** Expands a state in a worker as `createRuleNext` does in a search of one thread. */
export const createRuleWorkerNext = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  ruleLevel: RuleLevel,
  context: WorkerEmitContext,
): ((state: Plain[]) => void) | undefined => {
  const search = compileWordSearch(rules, inputs, recPools, compiled, ruleLevel);
  if (search === undefined) return undefined;
  const areWordsBooleans = rules.areWordsBooleans;
  const width = areWordsBooleans.length;
  const byteLength = width * 4;
  const invariants = search.invariants;
  const invariantCount = invariants.length;
  const sent = context.sent;
  const records = context.records;
  const bytes = context.bytes;
  const emitted = new Int32Array(width);
  const current = new Int32Array(width);
  const hash = new Int32Array(2);
  let page = bytes.data;
  let pageWords = new Int32Array(page.buffer);
  let slots = sent.slots;
  let sentMask = sent.mask;
  let merged: Int32Array = new Int32Array(0);
  let mergedMask = -1;
  const getState = () =>
    Array.from(emitted, (word, index): Plain => (areWordsBooleans[index] ? word !== 0 : word));
  const holds = (index: number) => {
    const invariant = invariants[index];
    if (invariant === undefined) return compiled.invariants[index](getState(), context.parent);
    const inputWords = invariant.registers;
    for (let word = 0; word < width; word++) {
      inputWords[word] = emitted[word] | 0;
      inputWords[width + word] = current[word] | 0;
    }
    return invariant.run() !== 0;
  };
  const sendState = (low: number, high: number) => {
    for (let index = 0; index < invariantCount; index++) {
      if (!holds(index)) throw DEOPT;
    }
    while (bytes.size + byteLength > bytes.data.length) context.growBytes(bytes);
    if (bytes.data !== page) {
      page = bytes.data;
      pageWords = new Int32Array(page.buffer);
    }
    const start = bytes.size >>> 2;
    for (let word = 0; word < width; word++) pageWords[start + word] = emitted[word] | 0;
    bytes.size = (start + width) << 2;
    if (records.size + 3 > records.data.length) context.growRecords(records);
    const data = records.data;
    const size = records.size;
    data[size] = byteLength;
    data[size + 1] = low;
    data[size + 2] = high;
    records.size = size + 3;
  };
  const emit = () => {
    context.successors++;
    let changes = 0;
    for (let word = 0; word < width; word++) changes |= emitted[word] ^ current[word];
    if (changes === 0) return;
    hashStateWords(emitted, width, hash);
    const low = hash[0] | 0;
    const high = hash[1] | 0;
    if ((low | high) === 0) {
      if (sent.hasZero) return;
      sent.hasZero = true;
      sendState(low, high);
      return;
    }
    if (mergedMask !== -1 && low !== 0 && high !== 0) {
      const mergedWrap = (mergedMask << 1) | 1;
      for (let base = (low & mergedMask) << 1; ; base = (base + 2) & mergedWrap) {
        const storedLow = merged[base] | 0;
        const storedHigh = merged[base + 1] | 0;
        if (storedLow === low && storedHigh === high) return;
        if (storedLow === 0 && storedHigh === 0) break;
      }
    }
    const wrap = (sentMask << 1) | 1;
    for (let base = (low & sentMask) << 1; ; base = (base + 2) & wrap) {
      const storedLow = slots[base] | 0;
      const storedHigh = slots[base + 1] | 0;
      if (storedLow === low && storedHigh === high) return;
      if ((storedLow | storedHigh) === 0) {
        slots[base] = low;
        slots[base + 1] = high;
        if (++context.sentCount * 2 > sentMask + 1) {
          context.growSent(sent);
          slots = sent.slots;
          sentMask = sent.mask;
        }
        sendState(low, high);
        return;
      }
    }
  };
  const runner = createRuleRunner(search.next, emitted, emit);
  const registers = runner.registers;
  return (state) => {
    const hashes = context.coordHashes;
    mergedMask = hashes === undefined ? -1 : context.coordMask;
    if (hashes !== undefined) merged = hashes;
    for (let word = 0; word < width; word++) {
      const value = Number(state[word]) | 0;
      registers[word] = value;
      current[word] = value;
    }
    runner.run();
  };
};

export const createRuleNext = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  ruleLevel: RuleLevel,
  context: FastEmitContext,
): ((state: Plain[]) => void) | undefined => {
  const search = compileWordSearch(rules, inputs, recPools, compiled, ruleLevel);
  if (search === undefined) return undefined;
  const areWordsBooleans = rules.areWordsBooleans;
  const width = areWordsBooleans.length;
  const byteLength = width * 4;
  const invariants = search.invariants;
  const invariantCount = invariants.length;
  const table = context.table;
  const keys = context.keys;
  const statistics = context.statistics;
  const expansion = context.expansion;
  const level = context.level;
  const expanding = context.expanding;
  const emitted = new Int32Array(width);
  const current = new Int32Array(width);
  const hash = new Int32Array(2);
  let hashes = table.hashes;
  let mask = table.mask;
  let page = keys.data;
  let pageWords = keys.words;
  const getState = () =>
    Array.from(emitted, (word, index): Plain => (areWordsBooleans[index] ? word !== 0 : word));
  const holds = (index: number) => {
    const invariant = invariants[index];
    if (invariant === undefined) return compiled.invariants[index](getState(), expanding.state);
    const inputWords = invariant.registers;
    for (let word = 0; word < width; word++) {
      inputWords[word] = emitted[word] | 0;
      inputWords[width + word] = current[word] | 0;
    }
    return invariant.run() !== 0;
  };
  const addState = () => {
    const distinct = statistics.distinct;
    if (++statistics.distinct > table.capacity) {
      context.growTable(table);
      hashes = table.hashes;
      mask = table.mask;
    }
    expansion.newStates++;
    if (level.depth >= statistics.depth) statistics.depth = level.depth + 1;
    keys.start = keys.size;
    if (keys.size + byteLength > keys.data.length) addPage(keys);
    if (keys.data !== page) {
      page = keys.data;
      pageWords = keys.words;
    }
    const start = keys.size >>> 2;
    for (let word = 0; word < width; word++) pageWords[start + word] = emitted[word] | 0;
    keys.size = (start + width) << 2;
    for (let index = 0; index < invariantCount; index++) {
      if (!holds(index)) context.stopOnViolation(getState(), distinct);
    }
  };
  const emit = () => {
    expansion.successors++;
    let changes = 0;
    for (let word = 0; word < width; word++) changes |= emitted[word] ^ current[word];
    if (changes === 0) return;
    hashStateWords(emitted, width, hash);
    const low = hash[0] | 0;
    const high = hash[1] | 0;
    if ((low | high) === 0) {
      if (table.zeroIndex !== -1) return;
      table.zeroIndex = statistics.distinct;
      addState();
      return;
    }
    const wrap = (mask << 1) | 1;
    for (let base = (low & mask) << 1; ; base = (base + 2) & wrap) {
      const storedLow = hashes[base] | 0;
      const storedHigh = hashes[base + 1] | 0;
      if (storedLow === low && storedHigh === high) return;
      if ((storedLow | storedHigh) === 0) {
        hashes[base] = low;
        hashes[base + 1] = high;
        addState();
        return;
      }
    }
  };
  const runner = createRuleRunner(search.next, emitted, emit);
  const registers = runner.registers;
  return (state) => {
    hashes = table.hashes;
    mask = table.mask;
    for (let word = 0; word < width; word++) {
      const value = Number(state[word]) | 0;
      registers[word] = value;
      current[word] = value;
    }
    runner.run();
  };
};

/** Gives a worker the rule engine when the main thread uses it. */
export const replaceSearch: ReplaceSearch = (worker, compiled, words, recPools, level) => {
  const rules = worker.rules;
  if (rules === undefined) return { compiled, fingerprint: undefined };
  const code = worker.fingerprinter;
  const inputs = worker.code.inputs;
  const ruleLevel = new RuleLevel(level);
  const isWordSearch = rules.isWordSearch && worker.live === undefined;
  return {
    compiled: {
      ...createRuledSpec(rules, inputs, recPools, compiled, ruleLevel),
      createWorkerNext: isWordSearch
        ? (context) => createRuleWorkerNext(rules, inputs, recPools, compiled, ruleLevel, context)
        : undefined,
    },
    fingerprint: code && createInterpretedFingerprinter(code, words, recPools),
  };
};
