import { hasTarget, OP_STRIDE, Operation } from "./rule-operations";
import { getOperandKind, OperandKind, type RuleRegisters } from "./rule-operands";
import {
  getEffect,
  getEffects,
  getFlowOrder,
  getSuccessors,
  Liveness,
  removeOperations,
} from "./rule-liveness";

const MAXIMUM_COPIES = 1 << 11;

const isCopy = (operation: number) =>
  operation === Operation.Move || operation === Operation.MoveArray;

const getFieldBase = (code: number[], offset: number, field: number, words: number) => {
  const kind = getOperandKind(code, offset, field);
  return kind === OperandKind.Array || kind === OperandKind.ArrayResult ? words : 0;
};

const isRead = (kind: number) => kind === OperandKind.Word || kind === OperandKind.Array;

const intersect = (paths: Map<number, number>[]) => {
  const joined = new Map(paths[0]);
  if (paths.length === 1) return joined;
  for (const [copy, source] of joined) {
    if (paths.some((path) => path.get(copy) !== source)) joined.delete(copy);
  }
  return joined;
};

const visitCopies = (
  code: number[],
  registers: RuleRegisters,
  visit: (offset: number, sources: Map<number, number>) => void,
) => {
  const words = registers.words;
  const entries = new Int32Array(code.length / OP_STRIDE + 1);
  const successors = getSuccessors(code);
  for (const following of successors) for (const next of following) entries[next]++;
  entries[0]++;
  const passed = new Map<number, Map<number, number>[]>();
  const pass = (target: number, sources: Map<number, number>) => {
    const paths = passed.get(target);
    if (paths === undefined) passed.set(target, [sources]);
    else paths.push(sources);
  };
  const isVisited = new Uint8Array(successors.length);
  const order = getFlowOrder(successors);
  for (const index of order) isVisited[index] = 1;
  for (let index = 0; index < isVisited.length; index++)
    if (isVisited[index] === 0) order.push(index);
  for (const index of order) {
    const offset = index * OP_STRIDE;
    const operation = code[offset];
    const paths = passed.get(offset) ?? [];
    const isKnown = paths.length > 0 && paths.length === entries[index];
    const sources = isKnown ? intersect(paths) : new Map<number, number>();
    passed.delete(offset);
    visit(offset, sources);
    for (const register of getEffect(code, offset, registers).changed) {
      sources.delete(register);
      for (const [copy, copied] of sources) if (copied === register) sources.delete(copy);
    }
    if (isCopy(operation) && code[offset + 1] !== code[offset + 2]) {
      const base = operation === Operation.Move ? 0 : words;
      const read = base + code[offset + 2];
      sources.set(base + code[offset + 1], sources.get(read) ?? read);
    }
    if (hasTarget(operation) && operation !== Operation.SaveFrame) {
      pass(code[offset + 5], sources);
    }
    const isEnd =
      operation === Operation.Jump ||
      operation === Operation.Return ||
      operation === Operation.RestoreFrame;
    if (!isEnd) pass(offset + OP_STRIDE, sources);
  }
};

/** Makes the operations after a copy read what it copied. */
export const readSources = (source: number[], registers: RuleRegisters) => {
  const code = source.slice();
  const words = registers.words;
  visitCopies(code, registers, (offset, sources) => {
    for (let field = 1; field < 5; field++) {
      if (!isRead(getOperandKind(code, offset, field))) continue;
      const base = getFieldBase(code, offset, field, words);
      const read = sources.get(base + code[offset + field]);
      if (read !== undefined) code[offset + field] = read - base;
    }
  });
  return code;
};

class CopyMerger {
  readonly code: number[];
  readonly registers: RuleRegisters;
  readonly copied: number[];
  readonly numbers: Int32Array;
  readonly tracked: Uint8Array;
  readonly width: number;
  readonly conflicts: Int32Array;
  readonly parents: Int32Array;
  readonly isFixed: Uint8Array;
  readonly isKept: Uint8Array;

  constructor(code: number[], registers: RuleRegisters) {
    this.code = code;
    this.registers = registers;
    this.copied = [];
    this.numbers = new Int32Array(registers.size).fill(-1);
    const isCopied = new Uint8Array(registers.size);
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      if (!isCopy(code[offset])) continue;
      const base = code[offset] === Operation.Move ? 0 : registers.words;
      if (registers.constants[base + code[offset + 2]] === 1) continue;
      isCopied[base + code[offset + 1]] = 1;
      isCopied[base + code[offset + 2]] = 1;
    }
    for (let register = 0; register < isCopied.length; register++) {
      if (isCopied[register] === 1) this.numbers[register] = this.copied.push(register) - 1;
    }
    this.tracked = isCopied;
    const count = this.copied.length;
    this.width = (count + 31) >>> 5;
    this.conflicts = new Int32Array(this.width * count);
    this.parents = Int32Array.from({ length: count }, (_value, index) => index);
    this.isFixed = new Uint8Array(count);
    this.isKept = new Uint8Array(count);
  }

  findConflicts() {
    const code = this.code;
    const registers = this.registers;
    const copied = this.copied;
    const numbers = this.numbers;
    const width = this.width;
    const conflicts = this.conflicts;
    const effects = getEffects(code, registers);
    const live = new Liveness(code, this.tracked, effects);
    const successors = getSuccessors(code);
    const later = new Int32Array(width);
    visitCopies(code, registers, (offset, sources) => {
      const index = offset / OP_STRIDE;
      for (const register of registers.getHiddenReads(code, offset)) {
        const number = numbers[register];
        if (number !== undefined && number !== -1) this.isFixed[number] = 1;
      }
      const changed: number[] = [];
      for (const register of effects[index].changed) {
        const number = numbers[register];
        if (number !== undefined && number !== -1) changed.push(number);
      }
      if (changed.length === 0) return;
      later.fill(0);
      for (const next of successors[index]) {
        for (let word = 0; word < width; word++) later[word] |= live.words[next * width + word];
      }
      if (isCopy(code[offset])) {
        const base = code[offset] === Operation.Move ? 0 : registers.words;
        const read = base + code[offset + 2];
        const source = sources.get(read) ?? read;
        const equal = [source];
        for (const [copy, original] of sources) if (original === source) equal.push(copy);
        for (const register of equal) {
          const number = numbers[register];
          if (number !== -1) later[number >>> 5] &= ~(1 << (number & 31));
        }
      }
      for (const number of changed) later[number >>> 5] |= 1 << (number & 31);
      for (const number of changed) {
        for (let word = 0; word < width; word++) conflicts[number * width + word] |= later[word];
      }
    });
    for (let item = 0; item < copied.length; item++) {
      const isGiven = registers.constants[copied[item]] === 1 || live.has(0, copied[item]);
      if (isGiven) this.isKept[item] = 1;
      for (let word = 0; word < width; word++) {
        for (let rest = conflicts[item * width + word]; rest !== 0; rest &= rest - 1) {
          this.addConflict((word << 5) + 31 - Math.clz32(rest & -rest), item);
        }
      }
    }
  }

  addConflict(first: number, second: number) {
    if (first === second) return;
    this.conflicts[first * this.width + (second >>> 5)] |= 1 << (second & 31);
    this.conflicts[second * this.width + (first >>> 5)] |= 1 << (first & 31);
  }

  hasConflict(first: number, second: number) {
    return ((this.conflicts[first * this.width + (second >>> 5)] >>> (second & 31)) & 1) === 1;
  }

  getRoot(number: number) {
    let root = number;
    while (this.parents[root] !== root) root = this.parents[root];
    return root;
  }

  isSameFrame(first: number, second: number) {
    const frames = this.registers.frames;
    const words = this.registers.words;
    for (let frame = 0; frame < frames.length; frame += 2) {
      const base = frame % 4 === 0 ? 0 : words;
      const start = base + frames[frame];
      const end = base + frames[frame + 1];
      if ((first >= start && first < end) !== (second >= start && second < end)) return false;
    }
    return true;
  }

  merge(first: number, second: number) {
    const isSecondKept = this.isFixed[second] === 1;
    const root = isSecondKept ? second : first;
    const other = isSecondKept ? first : second;
    this.parents[other] = root;
    for (let item = 0; item < this.copied.length; item++) {
      if (this.hasConflict(other, item)) this.addConflict(root, item);
    }
  }

  getMerged(register: number) {
    const number = this.numbers[register];
    if (number === undefined || number === -1) return register;
    return this.copied[this.getRoot(number)];
  }

  run() {
    if (this.copied.length === 0 || this.copied.length > MAXIMUM_COPIES) return this.code;
    this.findConflicts();
    const code = this.code;
    const registers = this.registers;
    const numbers = this.numbers;
    const copied = this.copied;
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      if (!isCopy(code[offset])) continue;
      const base = code[offset] === Operation.Move ? 0 : registers.words;
      if (numbers[base + code[offset + 1]] === -1 || numbers[base + code[offset + 2]] === -1) {
        continue;
      }
      const target = this.getRoot(numbers[base + code[offset + 1]]);
      const source = this.getRoot(numbers[base + code[offset + 2]]);
      if (target === source || this.isKept[target] === 1 || this.isKept[source] === 1) continue;
      if (this.isFixed[target] === 1 && this.isFixed[source] === 1) continue;
      if (this.hasConflict(target, source)) continue;
      if (this.isSameFrame(copied[target], copied[source])) this.merge(target, source);
    }
    const merged = code.slice();
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      for (let field = 1; field < 5; field++) {
        if (getOperandKind(code, offset, field) === OperandKind.Number) continue;
        const base = getFieldBase(code, offset, field, registers.words);
        merged[offset + field] = this.getMerged(base + code[offset + field]) - base;
      }
    }
    return removeOperations(
      merged,
      (offset) => !isCopy(merged[offset]) || merged[offset + 1] !== merged[offset + 2],
    );
  }
}

/** Removes the copies between two registers that can be one register. */
export const mergeCopies = (code: number[], registers: RuleRegisters) =>
  new CopyMerger(code, registers).run();
