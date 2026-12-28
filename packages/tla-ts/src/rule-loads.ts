import { hasTarget, OP_STRIDE, Operation } from "./rule-operations";
import { getOperandKind, OperandKind, type RuleRegisters } from "./rule-operands";
import { type Effect, getEffects, getSuccessors, removeOperations } from "./rule-liveness";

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
      const isKept = isSharedLoad(code[offset]) && isShared[words + code[offset + 2]] === 1;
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

/** Copies the results that a register has already, instead of working them out again. */
export const reuseResults = (code: number[], registers: RuleRegisters, inputs: number) => {
  const words = registers.words;
  const effects = getEffects(code, registers);
  const isShared = getSharedArrays(code, registers, effects, inputs);
  const entries = new Int32Array(effects.length + 1);
  for (const successors of getSuccessors(code)) for (const next of successors) entries[next]++;
  entries[0]++;
  const reused = code.slice();
  const passed = new Map<number, Map<string, Result>>();
  let results = new Map<string, Result>();
  let isPassed = false;
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    const operation = code[offset];
    if (entries[offset / OP_STRIDE] !== 1) results = new Map();
    else if (!isPassed) results = passed.get(offset) ?? new Map();
    const effect = effects[offset / OP_STRIDE];
    const isReusable =
      isComputed(operation) || (isLoad(operation) && isShared[words + code[offset + 2]] === 1);
    const key = isReusable ? [operation, ...code.slice(offset + 2, offset + 5)].join() : "";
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
      for (const [other, result] of results) {
        if (result.register === changed || result.sources.includes(changed)) results.delete(other);
      }
    }
    if (isReusable && known === undefined && !effect.used.includes(register)) {
      results.set(key, { register, sources: effect.used });
    }
    if (hasTarget(operation) && operation !== Operation.SaveFrame) {
      passed.set(code[offset + 5], new Map(results));
    }
    isPassed =
      operation !== Operation.Jump &&
      operation !== Operation.Return &&
      operation !== Operation.RestoreFrame;
  }
  return reused;
};
