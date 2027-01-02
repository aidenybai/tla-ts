import { hasTarget, Operation, OP_STRIDE } from "./rule-operations";
import type { LaneCall } from "./lane-arrays";
import { PackedReader, PackedWriter } from "./packed-layout";
import { HashedValues } from "./packed-states";
import type { RuleCall, RuleProgram } from "./rule-program";
import { countBits, DEOPT, HELPERS, RecPool, type Plain } from "./typed-tier-runtime";
import { createRecordHash } from "./rule-hash";
import { isLaneProgram, LaneRunner, separateOperations } from "./rule-lanes";
import { addState, createSteps, loadState, runWords, StateBatch } from "./rule-words";

export interface RuleRunner {
  /** The words of the states that the rule reads, and what it computes. */
  registers: Int32Array;
  /** The arrays of those states. */
  references: Plain[];
  /** The places of the variables that the rule reads, in all its states. */
  readInputs: number[];
  /** How many operations the rule has. */
  size: number;
  run: () => number;
  /** Whether a predicate holds in the states at the places in a list, which are its first states. */
  holdsInAll: (
    states: Plain[][],
    order: Int32Array,
    count: number,
    arrays: Int32Array,
    words: Int32Array,
  ) => boolean;
  /** Runs the rule for each state at the places in a list with the word for it, and keeps what each run gives. */
  collect: (
    states: Plain[][],
    order: Int32Array,
    count: number,
    arrays: Int32Array,
    words: Int32Array,
    known: Int32Array,
    results: Int32Array,
  ) => void;
  /** How many words the rule emitted since they were last set. */
  getEmittedSize: () => number;
  /** Sets where the rule writes the states that it emits, and how many words are there already. */
  setEmitted: (states: Int32Array, size: number) => void;
  /** Runs the rule for several states together, once the rule has its faster code and if every operation can. */
  createLanes: () => LaneRunner | undefined;
  /** Whether the rule has its faster code. */
  isFaster: () => boolean;
  /** Makes the faster code now if the rule will need it when it runs this many times as often as it has. */
  prepare: (growth: number) => void;
  /** Counts work that one run does as this many more runs, so that the faster code comes in time. */
  countRuns: (count: number) => void;
}

/** The code of a rule that runs often, for the threads that run the same rule. */
export interface FasterRule {
  source: string;
  plain: Int32Array;
  registers: Int32Array;
  code: Int32Array;
  fused: Int32Array;
}

const EMPTY = new Int32Array(0);
const EMPTY_ARRAY: Plain[] = [];

const toWord = (value: number) => {
  if (value !== (value | 0)) throw DEOPT;
  return value;
};

const toPlain = (value: unknown): Plain => {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (!Array.isArray(value)) throw DEOPT;
  return value;
};

const toArray = (value: Plain): Plain[] => {
  if (typeof value !== "object") throw DEOPT;
  return value;
};

const InputKind = { Constant: 0, Word: 1, Reference: 2, Boolean: 3 } as const;

const createCall = (
  call: RuleCall,
  registers: Int32Array,
  references: Plain[],
): (() => unknown) => {
  const target = call.target;
  const inputs = call.inputs;
  const method: (...values: unknown[]) => unknown = Reflect.get(target, call.method);
  const first = inputs[0];
  const second = inputs[1];
  const third = inputs[2];
  if (inputs.length === 1 && typeof first === "number") {
    return () => method.call(target, registers[first]);
  }
  if (inputs.length === 1 && typeof first === "object" && "reference" in first) {
    const reference = first.reference;
    return () => method.call(target, references[reference]);
  }
  if (inputs.length === 2 && typeof first === "object" && "reference" in first) {
    const reference = first.reference;
    if (typeof second === "number") {
      return () => method.call(target, references[reference], registers[second]);
    }
    if ("reference" in second) {
      const other = second.reference;
      return () => method.call(target, references[reference], references[other]);
    }
  }
  if (inputs.length === 2 && typeof first === "number" && typeof second === "number") {
    return () => method.call(target, registers[first], registers[second]);
  }
  if (
    inputs.length === 3 &&
    typeof first === "number" &&
    typeof second === "number" &&
    typeof third === "number"
  ) {
    return () => method.call(target, registers[first], registers[second], registers[third]);
  }
  const values: unknown[] = inputs.map((input) =>
    typeof input === "object" && "value" in input ? input.value : undefined,
  );
  const kinds = new Int32Array(inputs.length);
  const indexes = new Int32Array(inputs.length);
  for (const [position, input] of inputs.entries()) {
    if (typeof input === "number") {
      kinds[position] = InputKind.Word;
      indexes[position] = input;
    } else if ("reference" in input) {
      kinds[position] = InputKind.Reference;
      indexes[position] = input.reference;
    } else if ("boolean" in input) {
      kinds[position] = InputKind.Boolean;
      indexes[position] = input.boolean;
    }
  }
  return () => {
    for (let position = 0; position < kinds.length; position++) {
      const kind = kinds[position];
      const index = indexes[position];
      if (kind === InputKind.Word) values[position] = registers[index];
      else if (kind === InputKind.Reference) values[position] = references[index];
      else if (kind === InputKind.Boolean) values[position] = registers[index] !== 0;
    }
    return method.apply(target, values);
  };
};

const MAXIMUM_COPIED_WORDS = 64;

const getCallTables = (call: RuleCall): { reads: unknown[]; writes: unknown[] } => {
  const target = call.target;
  if (target instanceof PackedReader) return { reads: [target.words], writes: [] };
  const isWriter = target instanceof PackedWriter || target instanceof HashedValues;
  if (isWriter) return { reads: [], writes: call.method === "get" ? [] : [target.words] };
  const values = call.inputs.flatMap((input) =>
    typeof input === "object" && "value" in input && input.value instanceof Int32Array
      ? [input.value]
      : [],
  );
  return call.method === "writeIds" ? { reads: [], writes: values } : { reads: values, writes: [] };
};

const createLaneCalls = (
  program: RuleProgram,
  tables: Int32Array[],
  calls: (() => unknown)[],
): (LaneCall | undefined)[] => {
  const used = program.calls.map(getCallTables);
  const written = new Set(used.flatMap((call) => call.writes));
  for (let offset = 0; offset < program.code.length; offset += OP_STRIDE) {
    if (program.code[offset] === Operation.Store) written.add(tables[program.code[offset + 1]]);
    if (program.code[offset] === Operation.SelectIds) {
      written.add(tables[program.code[offset + 3]]);
    }
  }
  return program.calls.map((call, index) => {
    const reads = used[index].reads.filter((table) => written.has(table));
    const places = new Set([...reads, ...used[index].writes]);
    const isShort = tables.every(
      (table) => !places.has(table) || table.length <= MAXIMUM_COPIED_WORDS,
    );
    if (!isShort) return undefined;
    const getPlaces = (values: unknown[]) =>
      Int32Array.from(tables.flatMap((table, place) => (values.includes(table) ? [place] : [])));
    return {
      run: calls[index],
      words: Int32Array.from(
        call.inputs.flatMap((input) =>
          typeof input === "number" ? [input] : "boolean" in input ? [input.boolean] : [],
        ),
      ),
      references: Int32Array.from(
        call.inputs.flatMap((input) =>
          typeof input === "object" && "reference" in input ? [input.reference] : [],
        ),
      ),
      reads: getPlaces(reads),
      writes: getPlaces(used[index].writes),
    };
  });
};

// The words that the calls of a recursive operator can save, far more than the stack of Node allows.
const STACK_WORDS = 1 << 18;
const RUNS_UNTIL_FASTER = 2000;
const RUNS_UNTIL_LOOK = 100;

const areEqual = (words: Int32Array, others: Int32Array) => {
  if (words.length !== others.length) return false;
  for (let index = 0; index < words.length; index++) {
    if (words[index] !== others[index]) return false;
  }
  return true;
};

const getFasterRule = (program: RuleProgram, plain: Int32Array): FasterRule => {
  const faster = program.getFasterCode();
  return {
    source: program.source,
    plain,
    registers: new Int32Array(program.registers),
    code: new Int32Array(faster.code),
    fused: new Int32Array(faster.fused),
  };
};

const BATCH_STATES = 64;

const isEmittedLast = (code: Int32Array, actionTable: number) => {
  let lastStore = -1;
  let firstEmit = code.length;
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (code[offset] === Operation.Store && code[offset + 1] !== actionTable) lastStore = offset;
    if (code[offset] === Operation.EmitState) firstEmit = Math.min(firstEmit, offset);
  }
  if (lastStore > firstEmit) return false;
  for (let offset = firstEmit; offset < code.length; offset += OP_STRIDE) {
    if (hasTarget(code[offset]) && code[offset + 5] <= lastStore) return false;
  }
  return true;
};

const ignoreState = () => {};

/** Takes the first states of a list, whether each equals its parent and the action that it's a step of. */
export type EmitStates = (
  states: Plain[][],
  unchanged: Int32Array,
  count: number,
  taken: Int32Array,
) => void;

/** Runs a rule in one loop, because an executable can't compile code that it generates. */
export const createRuleRunner = (
  program: RuleProgram,
  emitted: Int32Array,
  onEmit: (size: number) => void,
  onState: (state: Plain[], isUnchanged: boolean) => void = ignoreState,
  fasterRules: FasterRule[] = [],
  onStates?: EmitStates,
  action: Int32Array = new Int32Array(1),
): RuleRunner => {
  const hasFrames = program.hasFrames;
  let plainCode: Int32Array = new Int32Array(program.code);
  let code: Int32Array = new Int32Array(program.fused);
  let steps = createSteps(code);
  let runsLeft = RUNS_UNTIL_FASTER;
  let lookRuns = 1;
  let runsUntilLook = 1;
  let lookedCount = -1;
  const stack = program.registers.length;
  const registers = new Int32Array(stack + (hasFrames ? STACK_WORDS : 0));
  registers.set(program.registers);
  const references = program.references.map((reference) => reference ?? EMPTY_ARRAY);
  const stateWords = program.stateWidth;
  const emits = Int32Array.of(0, emitted.length - stateWords, ...program.emits);
  const tables = program.tables.map((table) =>
    table instanceof Int32Array ? table : new Int32Array(table),
  );
  tables.push(emits, emitted);
  const calls = program.calls.map((call) => createCall(call, registers, references));
  const pools = program.calls.map((call) =>
    call.target instanceof RecPool ? call.target : undefined,
  );
  const slices = program.hashTables?.slices ?? EMPTY;
  const runs = program.hashTables?.runs ?? EMPTY;
  const runStarts = program.hashTables?.runStarts ?? EMPTY;
  const recordHashes = program.pools.map((pool) => createRecordHash(pool, slices));
  const stateWidth = program.stateWidth;
  const isBatched = isEmittedLast(plainCode, program.tables.indexOf(action));
  const batch = new StateBatch(stateWidth, isBatched ? BATCH_STATES : 0, action);
  const flush = () => {
    const count = batch.count | 0;
    const states = batch.states;
    const unchanged = batch.unchanged;
    const taken = batch.taken;
    const current = action[0] | 0;
    batch.count = 0;
    if (onStates === undefined) {
      for (let index = 0; index < count; index = (index + 1) | 0) {
        action[0] = taken[index] | 0;
        onState(states[index], unchanged[index] !== 0);
      }
    } else {
      onStates(states, unchanged, count, taken);
    }
    action[0] = current;
  };
  const level = program.level;
  const levelRegister = program.levelRegister;
  const findFasterRule = () => {
    if (fasterRules.length === lookedCount) return undefined;
    lookedCount = fasterRules.length;
    return fasterRules.find(
      (rule) =>
        rule.source === program.source &&
        areEqual(rule.plain, plainCode) &&
        areEqual(rule.registers, new Int32Array(program.registers)),
    );
  };
  const useFasterCode = () => {
    const known = findFasterRule();
    if (known === undefined && runsLeft > 0) {
      lookRuns = Math.min(RUNS_UNTIL_LOOK, runsLeft);
      runsUntilLook = lookRuns;
      return;
    }
    const faster = known ?? getFasterRule(program, plainCode);
    if (known === undefined) fasterRules.push(faster);
    plainCode = faster.code;
    code = faster.fused;
    steps = createSteps(code);
  };
  const countRuns = (count: number) => {
    if (runsUntilLook <= 0) return;
    const next = runsUntilLook - count;
    if (next < 1) runsLeft += next - 1;
    runsUntilLook = Math.max(1, next);
  };
  const run = (): number => {
    if (level !== undefined) registers[levelRegister] = level.value;
    if (--runsUntilLook === 0) {
      runsLeft -= lookRuns;
      useFasterCode();
    }
    let offset = 0;
    if (hasFrames) {
      registers[stack] = stack + 2;
      registers[stack + 1] = program.references.length;
    }
    for (;;) {
      offset = runWords(
        code,
        steps,
        registers,
        references,
        tables,
        slices,
        runs,
        runStarts,
        calls,
        pools,
        offset,
        batch,
      );
      const target = plainCode[offset + 1] | 0;
      const first = plainCode[offset + 2] | 0;
      const second = plainCode[offset + 3] | 0;
      switch (plainCode[offset] | 0) {
        case 19 satisfies typeof Operation.JumpMixedLess:
          if (Number(references[target]) < Number(references[first])) {
            offset = plainCode[offset + 5] | 0;
            continue;
          }
          break;
        case 20 satisfies typeof Operation.JumpMixedAtLeast:
          if (Number(references[target]) >= Number(references[first])) {
            offset = plainCode[offset + 5] | 0;
            continue;
          }
          break;
        case 37 satisfies typeof Operation.LoadOrCall: {
          const value = tables[first][registers[second]] | 0;
          const isMissing = value === (plainCode[offset + 5] | 0);
          registers[target] = isMissing ? toWord(Number(calls[plainCode[offset + 4]]())) : value;
          break;
        }
        case 44 satisfies typeof Operation.HashRecords: {
          const records = registers[plainCode[offset + 4]] | 0;
          recordHashes[second](registers, target, first, records, countBits(records));
          break;
        }
        case 55 satisfies typeof Operation.TailArray:
          if (toArray(references[first]).length === 0) throw DEOPT;
          references[target] = toArray(references[first]).slice(1);
          break;
        case 97 satisfies typeof Operation.HasItem:
        case 98 satisfies typeof Operation.HasItems:
          registers[target] = toWord(Number(calls[plainCode[offset + 5]]()));
          break;
        case 99 satisfies typeof Operation.WithoutItem:
        case 100 satisfies typeof Operation.WithItem:
          references[target] = toPlain(calls[plainCode[offset + 5]]());
          break;
        case 59 satisfies typeof Operation.Emit: {
          const size = emits[0];
          emits[0] = 0;
          onEmit(size);
          break;
        }
        case 60 satisfies typeof Operation.EmitState:
          if (batch.count > 0) flush();
          addState(batch, emits, registers, references, (target + 2) | 0, registers[first] | 0);
          if (batch.capacity === 0) flush();
          break;
        case 61 satisfies typeof Operation.Return:
          if (batch.count > 0) flush();
          return registers[target] | 0;
        case 66 satisfies typeof Operation.Truth:
          registers[target] = references[first] ? 1 : 0;
          break;
        case 67 satisfies typeof Operation.MixedSubtract:
          registers[target] = toWord(Number(references[first]) - Number(references[second]));
          break;
        case 95 satisfies typeof Operation.PackSet: {
          const layout = plainCode[offset + 5] | 0;
          const bits = layout >>> 8;
          const value = registers[plainCode[offset + 4]];
          registers[target] = HELPERS.packSet(
            registers[first],
            registers[second],
            value,
            layout & 255,
            bits,
            (1 << bits) - 1,
          );
          break;
        }
        default:
          throw DEOPT;
      }
      offset = (offset + OP_STRIDE) | 0;
    }
  };
  const holdsInAll: RuleRunner["holdsInAll"] = (states, order, count, arrays, words) => {
    batch.checked = states;
    batch.order = order;
    batch.arrays = arrays;
    batch.words = words;
    if (!hasFrames) countRuns(count - 1);
    try {
      for (let left = count | 0; left > 0;) {
        left = (left - 1) | 0;
        loadState(batch, registers, references, left);
        batch.unchecked = hasFrames ? 0 : left;
        if (run() === 0) return false;
        if (!hasFrames) left = 0;
      }
      return true;
    } finally {
      batch.unchecked = 0;
    }
  };
  const collect: RuleRunner["collect"] = (states, order, count, arrays, words, known, results) => {
    batch.checked = states;
    batch.order = order;
    batch.arrays = arrays;
    batch.words = words;
    batch.known = known;
    batch.results = results;
    batch.isCollected = true;
    if (!hasFrames) countRuns(count - 1);
    try {
      for (let left = count | 0; left > 0;) {
        left = (left - 1) | 0;
        loadState(batch, registers, references, left);
        batch.unchecked = hasFrames ? 0 : left;
        const result = run();
        results[hasFrames ? left : 0] = result;
        if (!hasFrames) left = 0;
      }
    } finally {
      batch.unchecked = 0;
      batch.isCollected = false;
    }
  };
  const runEmitter = (): number => {
    try {
      return run();
    } catch (error) {
      flush();
      throw error;
    }
  };
  const prepare = (growth: number) => {
    if (runsLeft === RUNS_UNTIL_FASTER || runsUntilLook <= 0) return;
    const countedRuns = RUNS_UNTIL_FASTER - runsLeft + lookRuns - runsUntilLook;
    if (countedRuns * growth < RUNS_UNTIL_FASTER) return;
    runsUntilLook = 0;
    runsLeft = 0;
    useFasterCode();
  };
  return {
    registers,
    references,
    readInputs: program.readInputs,
    size: program.size,
    run: onState === ignoreState ? run : runEmitter,
    holdsInAll,
    collect,
    getEmittedSize: () => emits[0],
    setEmitted: (states, size) => {
      tables[tables.length - 1] = states;
      emits[0] = size;
      emits[1] = states.length - stateWords;
    },
    createLanes: () => {
      if (hasFrames) return undefined;
      const lanes = {
        code: separateOperations(new Int32Array(process.env.PROBE_PLAIN === "1" ? plainCode : program.code)),
        registers: new Int32Array(program.registers),
        tables,
        references: program.references.map((reference) => reference ?? EMPTY_ARRAY),
        calls: createLaneCalls(program, tables, calls),
        inputs: { registers, references },
        emits,
        stateWidth,
        level,
        levelRegister,
      };
      return isLaneProgram(lanes) ? new LaneRunner(lanes) : undefined;
    },
    isFaster: () => runsUntilLook <= 0,
    prepare,
    countRuns,
  };
};
