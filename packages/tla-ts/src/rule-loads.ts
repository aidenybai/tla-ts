import { hasTarget, OP_STRIDE, Operation } from "./rule-operations";
import { getOperandKind, OperandKind, type RuleRegisters } from "./rule-operands";
import {
  type Effect,
  getEffect,
  getEffects,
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

/** The operations that can run after each one that can run, where a call that throws has none. */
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

/** What is known at a place in the code. */
interface Known {
  /** Which way each test went. */
  tests: Map<string, Test>;
  results: Map<string, Result>;
  /** The register that each copy came from. */
  sources: Map<number, number>;
}

const isFixedLoad = (code: number[], offset: number, registers: RuleRegisters) => {
  const operation = code[offset];
  if (operation === Operation.Load) return registers.fixedTables[code[offset + 2]] === 1;
  return (
    (operation === Operation.LoadTagged || operation === Operation.LoadTableItem) &&
    registers.fixedTables[code[offset + 4]] === 1
  );
};

/** Reads registers in place of their copies. */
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
export const reuseResults = (code: number[], registers: RuleRegisters, inputs: number) => {
  const words = registers.words;
  const effects = getEffects(code, registers);
  const isShared = getSharedArrays(code, registers, effects, inputs);
  const entries = new Int32Array(effects.length + 1);
  const { successors, isReached } = getReturningSuccessors(code, registers);
  for (const following of successors) for (const next of following) entries[next]++;
  entries[0]++;
  const reused = code.slice();
  const passed = new Map<number, Known>();
  let results = new Map<string, Result>();
  let sources = new Map<number, number>();
  let tests = new Map<string, Test>();
  const isRemoved = new Uint8Array(effects.length);
  let isPassed = false;
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    const operation = code[offset];
    if (isReached[offset / OP_STRIDE] === 0) {
      isPassed = false;
      continue;
    }
    const isJoined = entries[offset / OP_STRIDE] !== 1;
    if (isJoined || !isPassed) {
      const known = isJoined ? undefined : passed.get(offset);
      results = known?.results ?? new Map();
      sources = known?.sources ?? new Map();
      tests = known?.tests ?? new Map();
    }
    readFirst(reused, offset, registers, sources);
    const effect = getEffect(reused, offset, registers);
    if (isWordTest(operation)) {
      const target = reused[offset + 5];
      const key = reused.slice(offset, offset + 3).join();
      const earlier = tests.get(key);
      if (earlier === undefined) {
        passed.set(target, {
          results: new Map(results),
          sources: new Map(sources),
          tests: new Map(tests).set(key, { isTaken: true, sources: effect.used }),
        });
        tests.set(key, { isTaken: false, sources: effect.used });
        isPassed = true;
      } else if (earlier.isTaken) {
        reused.splice(offset, OP_STRIDE, Operation.Jump, 0, 0, 0, 0, target);
        passed.set(target, { results, sources, tests });
        isPassed = false;
      } else {
        isRemoved[offset / OP_STRIDE] = 1;
        isPassed = true;
      }
      continue;
    }
    const isReusable =
      isComputed(operation) ||
      operation === Operation.MixedSubtract ||
      operation === Operation.Unbox ||
      (operation === Operation.Load && isFixedLoad(code, offset, registers)) ||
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
    }
    if (known !== undefined && known.register !== register) sources.set(register, known.register);
    if (isReusable && known === undefined && !effect.used.includes(register)) {
      results.set(key, { register, sources: effect.used });
    }
    if (hasTarget(operation) && operation !== Operation.SaveFrame) {
      passed.set(code[offset + 5], {
        results: new Map(results),
        sources: new Map(sources),
        tests: new Map(tests),
      });
    }
    isPassed =
      operation !== Operation.Jump &&
      operation !== Operation.Return &&
      operation !== Operation.RestoreFrame &&
      successors[offset / OP_STRIDE].length > 0;
  }
  return removeOperations(reused, (offset) => isRemoved[offset / OP_STRIDE] === 0);
};
