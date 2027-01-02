import { hasTarget, OP_STRIDE, Operation } from "./rule-operations";
import { getOperandKind, OperandKind, type RuleRegisters } from "./rule-operands";
import {
  type Effect,
  getEffect,
  getEffects,
  getFlowOrder,
  getSuccessors,
  removeOperations,
} from "./rule-liveness";

const MAXIMUM_WORDS = 1 << 22;
const UNKNOWN = -1;

const isLoad = (operation: number) =>
  operation === Operation.LoadArray ||
  operation === Operation.LoadMixed ||
  operation === Operation.LoadItem ||
  operation === Operation.LoadBoolean ||
  operation === Operation.Length;

interface Load {
  offset: number;
  register: number;
}

class ValueNumbers {
  readonly numbers: Int32Array;
  readonly loads: Load[][];
  readonly known: Map<string, number>;
  count: number;

  constructor(code: number[], registers: RuleRegisters, effects: Effect[], inputs: number) {
    this.numbers = new Int32Array(registers.size).fill(UNKNOWN);
    this.loads = [];
    this.known = new Map();
    this.count = 0;
    const definitions = new Int32Array(registers.size);
    for (const effect of effects) for (const register of effect.changed) definitions[register]++;
    for (let register = 0; register < registers.size; register++) {
      const isInput =
        register < inputs || (register >= registers.words && register < registers.words + inputs);
      const isGiven = isInput || registers.constants[register] === 1;
      if (isGiven && definitions[register] === 0) this.numbers[register] = this.addNumber();
    }
    let isChanged = true;
    while (isChanged) {
      isChanged = false;
      for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
        const changed = effects[offset / OP_STRIDE].changed;
        if (changed.length !== 1 || definitions[changed[0]] !== 1) continue;
        if (this.numbers[changed[0]] !== UNKNOWN) continue;
        const number = this.getNumber(code, offset, registers.words);
        if (number === UNKNOWN) continue;
        this.numbers[changed[0]] = number;
        isChanged = true;
      }
    }
  }

  addNumber() {
    this.loads.push([]);
    return this.count++;
  }

  getNumber(code: number[], offset: number, words: number) {
    const operation = code[offset];
    const source = this.numbers[words + code[offset + 2]];
    if (operation === Operation.MoveArray) return source;
    if (!isLoad(operation) || source === UNKNOWN) return UNKNOWN;
    const position = operation === Operation.Length ? 0 : this.numbers[code[offset + 3]];
    if (position === UNKNOWN) return UNKNOWN;
    // oxlint-disable-next-line tla-ts/no-joined-keys -- the parts are numbers, and the table holds one function
    const key = `${operation} ${source} ${position}`;
    const number = this.known.get(key) ?? this.addNumber();
    this.known.set(key, number);
    const isWord = getOperandKind(code, offset, 1) === OperandKind.WordResult;
    this.loads[number].push({ offset, register: (isWord ? 0 : words) + code[offset + 1] });
    return number;
  }
}

const getRepeated = (code: number[], values: Int32Array, count: number) => {
  const length = values.length;
  const width = (count + 31) >>> 5;
  const known = new Int32Array(width * (length + 1)).fill(-1);
  known.fill(0, 0, width);
  const current = new Int32Array(width);
  const successors = getSuccessors(code);
  for (let isChanged = true; isChanged;) {
    isChanged = false;
    for (let index = 0; index < length; index++) {
      const start = index * width;
      for (let word = 0; word < width; word++) current[word] = known[start + word];
      const value = values[index];
      if (value !== UNKNOWN) current[value >>> 5] |= 1 << (value & 31);
      for (const next of successors[index]) {
        const target = next * width;
        for (let word = 0; word < width; word++) {
          const joined = known[target + word] & current[word];
          if (joined === known[target + word]) continue;
          known[target + word] = joined;
          if (next <= index) isChanged = true;
        }
      }
    }
  }
  return (index: number) => {
    const value = values[index];
    if (value === UNKNOWN) return false;
    return ((known[index * width + (value >>> 5)] >>> (value & 31)) & 1) === 1;
  };
};

/** Removes the loads whose results a register has already. The first `inputs` registers don't change. */
export const reuseLoads = (code: number[], registers: RuleRegisters, inputs: number) => {
  if (registers.frames.length > 0) return code;
  const effects = getEffects(code, registers);
  const isHidden = new Uint8Array(registers.size);
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    for (const register of registers.getHiddenReads(code, offset)) isHidden[register] = 1;
  }
  const numbers = new ValueNumbers(code, registers, effects, inputs);
  const values = new Int32Array(effects.length).fill(UNKNOWN);
  const groups: Load[][] = [];
  for (const loads of numbers.loads) {
    const group = loads.filter((load) => isHidden[load.register] === 0);
    if (group.length < 2) continue;
    for (const load of group) values[load.offset / OP_STRIDE] = groups.length;
    groups.push(group);
  }
  if (groups.length === 0 || ((groups.length + 31) >>> 5) * effects.length > MAXIMUM_WORDS) {
    return code;
  }
  const isRepeated = getRepeated(code, values, groups.length);
  const renamed = Int32Array.from({ length: registers.size }, (_value, register) => register);
  for (const group of groups) {
    if (!group.some((load) => isRepeated(load.offset / OP_STRIDE))) continue;
    for (const load of group) renamed[load.register] = group[0].register;
  }
  const words = registers.words;
  const result = code.slice();
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    for (let field = 1; field < 5; field++) {
      const kind = getOperandKind(code, offset, field);
      if (kind === OperandKind.Number) continue;
      const base = kind === OperandKind.Array || kind === OperandKind.ArrayResult ? words : 0;
      result[offset + field] = renamed[base + code[offset + field]] - base;
    }
  }
  return removeOperations(result, (offset) => !isRepeated(offset / OP_STRIDE));
};

const getReturningSuccessors = (code: number[], registers: RuleRegisters) => {
  const successors = getSuccessors(code);
  const reached = successors.map<number[]>(() => []);
  const isReached = new Uint8Array(successors.length);
  isReached[0] = 1;
  const pending = [0];
  for (let index = pending.pop(); index !== undefined; index = pending.pop()) {
    const operation = code[index * OP_STRIDE];
    const isCall = operation === Operation.Call || operation === Operation.CallArray;
    if (isCall && registers.throwingCalls[code[index * OP_STRIDE + 2]] === 1) continue;
    reached[index] = successors[index];
    for (const next of successors[index]) {
      if (next >= successors.length || isReached[next] === 1) continue;
      isReached[next] = 1;
      pending.push(next);
    }
  }
  return { successors: reached, isReached };
};

const isComputed = (operation: number) =>
  operation === Operation.BitAnd ||
  operation === Operation.BitOr ||
  operation === Operation.BitXor ||
  operation === Operation.Add ||
  operation === Operation.Subtract ||
  operation === Operation.Multiply ||
  operation === Operation.Modulo ||
  operation === Operation.Divide ||
  operation === Operation.CountBits ||
  operation === Operation.Field ||
  operation === Operation.ShiftLeft ||
  operation === Operation.ShiftRight ||
  operation === Operation.ShiftRightUnsigned;

const isSharedLoad = (operation: number) =>
  isLoad(operation) || operation === Operation.LoadTagged || operation === Operation.MoveArray;

const isFound = (operation: number) =>
  operation === Operation.FindRecord ||
  operation === Operation.FindTagged ||
  operation === Operation.FindTaggedPair;

const getSharedArrays = (
  code: number[],
  registers: RuleRegisters,
  effects: Effect[],
  inputs: number,
) => {
  const words = registers.words;
  const isShared = new Uint8Array(registers.size);
  isShared.fill(1, words);
  const isWritten = new Uint8Array(registers.size);
  for (const effect of effects) for (const register of effect.changed) isWritten[register] = 1;
  for (let register = words + inputs; register < registers.size; register++) {
    if (isWritten[register] === 0) isShared[register] = registers.constants[register];
  }
  for (let isChanged = true; isChanged;) {
    isChanged = false;
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      const isKept =
        code[offset] === Operation.CallArray
          ? registers.sharedCalls[code[offset + 2]] === 1
          : (isSharedLoad(code[offset]) || isFound(code[offset])) &&
            isShared[words + code[offset + 2]] === 1;
      if (isKept) continue;
      for (const register of effects[offset / OP_STRIDE].changed) {
        if (isShared[register] === 0) continue;
        isShared[register] = 0;
        isChanged = true;
      }
    }
  }
  return isShared;
};

interface Result {
  register: number;
  sources: number[];
}

const isWordTest = (operation: number) =>
  operation === Operation.JumpLess ||
  operation === Operation.JumpAtLeast ||
  operation === Operation.JumpEqual ||
  operation === Operation.JumpNotEqual;

interface Test {
  isTaken: boolean;
  sources: number[];
}

const removeSources = (known: Map<string, Test | Result>, changed: number) => {
  for (const [key, item] of known) {
    const isResult = "register" in item && item.register === changed;
    if (isResult || item.sources.includes(changed)) known.delete(key);
  }
};

interface Known {
  /** Which way each test went. */
  tests: Map<string, Test>;
  results: Map<string, Result>;
  /** The register that each copy came from. */
  sources: Map<number, number>;
  /** The indexes that a load proved to be in range, each with its list as `list * size + index`. */
  insides: Set<number>;
}

const copyKnown = (known: Known | undefined): Known => ({
  tests: new Map(known?.tests),
  results: new Map(known?.results),
  sources: new Map(known?.sources),
  insides: new Set(known?.insides),
});

const joinPaths = (paths: Known[]): Known => {
  const first = paths[0] ?? copyKnown(undefined);
  if (paths.length < 2) return first;
  for (const [key, test] of first.tests) {
    if (paths.some((path) => path.tests.get(key)?.isTaken !== test.isTaken)) {
      first.tests.delete(key);
    }
  }
  for (const [key, result] of first.results) {
    if (paths.some((path) => path.results.get(key)?.register !== result.register)) {
      first.results.delete(key);
    }
  }
  for (const [copy, source] of first.sources) {
    if (paths.some((path) => path.sources.get(copy) !== source)) first.sources.delete(copy);
  }
  for (const inside of first.insides) {
    if (paths.some((path) => !path.insides.has(inside))) first.insides.delete(inside);
  }
  return first;
};

const LENGTH = `${Operation.Length},`;

const isLengthOf = (known: Known, register: number, index: number, size: number) => {
  for (const [key, result] of known.results) {
    if (result.register !== register || !key.startsWith(LENGTH)) continue;
    if (known.insides.has(result.sources[0] * size + index)) return true;
  }
  return false;
};

const getRangeTest = (
  code: number[],
  offset: number,
  known: Known,
  constants: Map<number, number>,
  size: number,
): Test | undefined => {
  const operation = code[offset];
  if (operation !== Operation.JumpLess && operation !== Operation.JumpAtLeast) return undefined;
  const index = code[offset + 1];
  const limit = code[offset + 2];
  if (isLengthOf(known, limit, index, size)) {
    return { isTaken: operation === Operation.JumpLess, sources: [] };
  }
  if (constants.get(limit) !== 0) return undefined;
  for (const inside of known.insides) {
    if (inside % size === index) {
      return { isTaken: operation === Operation.JumpAtLeast, sources: [] };
    }
  }
  return undefined;
};

const isFixedLoad = (code: number[], offset: number, registers: RuleRegisters) => {
  const operation = code[offset];
  if (operation === Operation.Load || operation === Operation.LoadOrCall) {
    return registers.fixedTables[code[offset + 2]] === 1;
  }
  return (
    (operation === Operation.LoadTagged || operation === Operation.LoadTableItem) &&
    registers.fixedTables[code[offset + 4]] === 1
  );
};

const readFirst = (
  code: number[],
  offset: number,
  registers: RuleRegisters,
  sources: Map<number, number>,
) => {
  if (sources.size === 0 || isFound(code[offset])) return;
  for (let field = 1; field < 5; field++) {
    const kind = getOperandKind(code, offset, field);
    if (kind !== OperandKind.Word && kind !== OperandKind.Array) continue;
    const base = kind === OperandKind.Array ? registers.words : 0;
    const source = sources.get(base + code[offset + field]);
    if (source !== undefined) code[offset + field] = source - base;
  }
};

/** Copies the results that a register has already, instead of working them out again. */
export const reuseResults = (
  code: number[],
  registers: RuleRegisters,
  inputs: number,
  constants: Map<number, number>,
) => {
  const words = registers.words;
  const size = registers.size;
  const effects = getEffects(code, registers);
  const isShared = getSharedArrays(code, registers, effects, inputs);
  const entries = new Int32Array(effects.length + 1);
  const returning = getReturningSuccessors(code, registers);
  const successors = returning.successors;
  for (const following of successors) for (const next of following) entries[next]++;
  entries[0]++;
  const reused = code.slice();
  const passed = new Map<number, Known[]>();
  const pass = (target: number, known: Known) => {
    const paths = passed.get(target);
    if (paths === undefined) passed.set(target, [known]);
    else paths.push(known);
  };
  const isRemoved = new Uint8Array(effects.length);
  const isVisited = new Uint8Array(effects.length);
  for (const index of getFlowOrder(successors)) {
    isVisited[index] = 1;
    const offset = index * OP_STRIDE;
    const operation = code[offset];
    const paths = passed.get(offset) ?? [];
    passed.delete(offset);
    const facts = joinPaths(paths.length === entries[index] ? paths : []);
    const results = facts.results;
    const sources = facts.sources;
    const tests = facts.tests;
    const insides = facts.insides;
    readFirst(reused, offset, registers, sources);
    const effect = getEffect(reused, offset, registers);
    if (isWordTest(operation)) {
      const target = reused[offset + 5];
      // oxlint-disable-next-line tla-ts/no-joined-keys -- the parts are numbers, and the table holds one function
      const key = reused.slice(offset, offset + 3).join();
      const earlier = tests.get(key) ?? getRangeTest(reused, offset, facts, constants, size);
      if (earlier === undefined) {
        const taken = copyKnown(facts);
        taken.tests.set(key, { isTaken: true, sources: effect.used });
        pass(target, taken);
        tests.set(key, { isTaken: false, sources: effect.used });
        pass(offset + OP_STRIDE, facts);
      } else if (earlier.isTaken) {
        reused.splice(offset, OP_STRIDE, Operation.Jump, 0, 0, 0, 0, target);
        pass(target, facts);
        entries[index + 1]--;
      } else {
        isRemoved[index] = 1;
        entries[target / OP_STRIDE]--;
        pass(offset + OP_STRIDE, facts);
      }
      continue;
    }
    const isReusable =
      isComputed(operation) ||
      operation === Operation.MixedSubtract ||
      operation === Operation.Unbox ||
      ((operation === Operation.Load || operation === Operation.LoadOrCall) &&
        isFixedLoad(code, offset, registers)) ||
      ((isLoad(operation) || isFixedLoad(code, offset, registers)) &&
        isShared[words + code[offset + 2]] === 1);
    const key = isReusable ? [operation, ...reused.slice(offset + 2, offset + 5)].join() : "";
    const known = isReusable ? results.get(key) : undefined;
    const register = effect.changed[0];
    if (known !== undefined) {
      const isArray = register >= words;
      const base = isArray ? words : 0;
      const copy = isArray ? Operation.MoveArray : Operation.Move;
      reused.splice(offset, OP_STRIDE, copy, register - base, known.register - base, 0, 0, 0);
    }
    for (const changed of effect.changed) {
      if (known?.register === changed) continue;
      removeSources(results, changed);
      removeSources(tests, changed);
      for (const [copy, source] of sources) {
        if (copy === changed || source === changed) sources.delete(copy);
      }
      for (const inside of insides) {
        const list = Math.floor(inside / size);
        if (list === changed || inside - list * size === changed) insides.delete(inside);
      }
    }
    if (known !== undefined && known.register !== register) sources.set(register, known.register);
    if (operation === Operation.Move && register !== reused[offset + 2]) {
      sources.set(register, reused[offset + 2]);
    }
    if (isReusable && known === undefined && !effect.used.includes(register)) {
      results.set(key, { register, sources: effect.used });
    }
    if (isLoad(operation) && operation !== Operation.Length && known === undefined) {
      const place = reused[offset + 3];
      const list = words + reused[offset + 2];
      if (register !== place && register !== list) insides.add(list * size + place);
    }
    const isEnd =
      operation === Operation.Jump ||
      operation === Operation.Return ||
      operation === Operation.RestoreFrame ||
      successors[index].length === 0;
    if (hasTarget(operation) && operation !== Operation.SaveFrame) {
      pass(code[offset + 5], isEnd ? facts : copyKnown(facts));
    }
    if (!isEnd) pass(offset + OP_STRIDE, facts);
  }
  for (let index = 0; index < isVisited.length; index++) {
    if (isVisited[index] === 1) continue;
    const isAfterThrow =
      index > 0 && isVisited[index - 1] === 1 && successors[index - 1].length === 0;
    if (isAfterThrow) {
      reused.splice(index * OP_STRIDE, OP_STRIDE, Operation.Return, 0, 0, 0, 0, 0);
    } else {
      isRemoved[index] = 1;
    }
  }
  return removeOperations(reused, (offset) => isRemoved[offset / OP_STRIDE] === 0);
};
