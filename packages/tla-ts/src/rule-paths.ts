import {
  hasTarget,
  isJump,
  OP_STRIDE,
  Operation,
  simplifyJumps,
  WORD_RESULTS,
} from "./rule-operations";

const MAXIMUM_VERSIONS = 4;
const MAXIMUM_STEPS = 1000;
const MAXIMUM_TEST_CODE = 2;
const MAXIMUM_PASSES = 32;
const EQUAL_SHARE = 0.1;
const GROWTH = 2;
const ADDED_CODE = 256 * OP_STRIDE;
const MAXIMUM_TRACKED_CODE = 512 * OP_STRIDE;
const MAXIMUM_SPECIALIZED_CODE = 4096 * OP_STRIDE;

const TARGET_ONLY = WORD_RESULTS.slice();
for (const operation of [
  Operation.Move,
  Operation.LoadOrCall,
  Operation.LoadItemNear,
  Operation.LoadTableItem,
  Operation.CountLeadingZeros,
  Operation.MultiplyAddField,
  Operation.Replace,
  Operation.Truth,
  Operation.MixedSubtract,
]) {
  TARGET_ONLY[operation] = 1;
}

const WRITES_NOTHING = new Uint8Array(128);
for (const operation of [
  Operation.JumpItemEqual,
  Operation.JumpItemNotEqual,
  Operation.Emit,
  Operation.EmitState,
  Operation.Return,
  Operation.Store,
  Operation.PushItem,
  Operation.StoreItem,
  Operation.SetItem,
  Operation.NewArray,
  Operation.MoveArray,
  Operation.LoadArray,
  Operation.LoadMixed,
  Operation.LoadTagged,
  Operation.CopyArray,
  Operation.CallArray,
  Operation.Box,
]) {
  WRITES_NOTHING[operation] = 1;
}

const IS_PURE = new Uint8Array(128);
for (const operation of [
  Operation.Move,
  Operation.BitAnd,
  Operation.BitOr,
  Operation.BitXor,
  Operation.BitNot,
  Operation.ShiftLeft,
  Operation.ShiftRight,
  Operation.ShiftRightUnsigned,
  Operation.Field,
  Operation.Replace,
]) {
  IS_PURE[operation] = 1;
}

const getWritten = (code: number[], offset: number) => {
  const operation = code[offset];
  if (isJump(operation) || WRITES_NOTHING[operation] === 1) return [];
  if (TARGET_ONLY[operation] === 1) return [code[offset + 1]];
  return code.slice(offset + 1, offset + 5);
};

class Facts {
  readonly values: Map<number, number>;
  readonly tests: Map<number, boolean>;

  constructor(values: Map<number, number>, tests: Map<number, boolean>) {
    this.values = values;
    this.tests = tests;
  }

  copy() {
    return new Facts(new Map(this.values), new Map(this.tests));
  }

  getKey() {
    const parts: string[] = [];
    for (const [register, value] of this.values) parts.push(`${register}=${value}`);
    for (const [test, isHeld] of this.tests) parts.push(isHeld ? `+${test}` : `-${test}`);
    return parts.sort().join();
  }
}

interface PathNode {
  offset: number;
  facts: Facts;
  code: number[];
  next: number;
  target: number;
}

const getSuccessors = (code: number[], offset: number) => {
  const operation = code[offset];
  if (operation === Operation.Return) return [];
  if (operation === Operation.Jump) return [code[offset + 5] / OP_STRIDE];
  const next = offset / OP_STRIDE + 1;
  return hasTarget(operation) ? [next, code[offset + 5] / OP_STRIDE] : [next];
};

interface Effect {
  used: number[];
  changed: number[];
  /** Set if the operation only matters when something reads what it changes. */
  isPure: boolean;
}

class Liveness {
  readonly words: Int32Array;
  readonly width: number;
  readonly bits: Int32Array;

  constructor(code: number[], tracked: Uint8Array, effects: Effect[]) {
    const bits = new Int32Array(tracked.length).fill(-1);
    let bitCount = 0;
    for (let item = 0; item < tracked.length; item++) {
      if (tracked[item] === 1) bits[item] = bitCount++;
    }
    const count = effects.length;
    const width = (bitCount + 31) >>> 5;
    const words = new Int32Array(width * count);
    const current = new Int32Array(width);
    const nexts = new Int32Array(count).fill(-1);
    const targets = new Int32Array(count).fill(-1);
    for (let index = 0; index < count; index++) {
      const successors = getSuccessors(code, index * OP_STRIDE);
      nexts[index] = successors[0] ?? -1;
      targets[index] = successors[1] ?? -1;
    }
    this.words = words;
    this.width = width;
    this.bits = bits;
    for (let isChanged = true; isChanged;) {
      isChanged = false;
      for (let index = count - 1; index >= 0; index--) {
        const next = Math.max(nexts[index], 0) * width;
        const target = targets[index] * width;
        for (let word = 0; word < width; word++) {
          current[word] = words[next + word] | (target >= 0 ? words[target + word] : 0);
        }
        const used = effects[index].used;
        const changed = effects[index].changed;
        let isNeeded = !effects[index].isPure;
        for (let position = 0; position < changed.length; position++) {
          const bit = bits[changed[position]];
          if (bit === -1) continue;
          isNeeded ||= ((current[bit >>> 5] >>> (bit & 31)) & 1) === 1;
          current[bit >>> 5] &= ~(1 << (bit & 31));
        }
        for (let position = 0; isNeeded && position < used.length; position++) {
          const bit = bits[used[position]];
          if (bit !== -1) current[bit >>> 5] |= 1 << (bit & 31);
        }
        const start = index * width;
        for (let word = 0; word < width; word++) {
          if (words[start + word] === current[word]) continue;
          words[start + word] = current[word];
          isChanged = true;
        }
      }
    }
  }

  has(index: number, item: number) {
    const bit = this.bits[item];
    return bit !== -1 && ((this.words[index * this.width + (bit >>> 5)] >>> (bit & 31)) & 1) === 1;
  }
}

const isTest = (operation: number) =>
  operation > Operation.Jump && operation < Operation.JumpSameArray;

const isFieldTest = (operation: number) =>
  operation === Operation.JumpFieldEqual || operation === Operation.JumpFieldNotEqual;

const isTableTest = (operation: number) =>
  operation === Operation.JumpNoTableBits || operation === Operation.JumpAnyTableBits;

interface RuleTest {
  /** The jump that is taken if the test holds, and its registers and numbers. */
  code: number[];
  /** Tests of the same field for other values. */
  siblings: number[];
}

class PathCompiler {
  readonly isFieldTracked: boolean;
  readonly code: number[];
  readonly size: number;
  readonly constants: Map<number, number>;
  readonly registers: Map<number, number>;
  readonly tests: RuleTest[];
  readonly testAt: Int32Array;
  readonly dependents: Map<number, number[]>;
  readonly live: Liveness;
  readonly changed: Map<number, Set<number>>;
  readonly nodes: PathNode[];
  readonly versions: Map<number, Map<string, number>>;

  constructor(
    code: number[],
    size: number,
    constants: Map<number, number>,
    isFieldTracked: boolean,
  ) {
    this.isFieldTracked = isFieldTracked;
    this.code = code;
    this.size = size;
    this.constants = constants;
    this.registers = new Map();
    for (const [register, value] of constants) this.registers.set(value | 0, register);
    this.tests = [];
    this.testAt = new Int32Array(code.length / OP_STRIDE).fill(-1);
    this.dependents = new Map();
    this.addTests();
    this.live = this.getLiveFacts();
    this.changed = this.getChangedInLoops();
    this.nodes = [];
    this.versions = new Map();
  }

  addTests() {
    const known = new Map<string, number>();
    const fields = new Map<string, number[]>();
    for (let offset = 0; offset < this.code.length; offset += OP_STRIDE) {
      const operation = this.code[offset];
      if (!isTest(operation) || isTableTest(operation)) continue;
      const isOpposite = operation % 2 === 0;
      const held = isOpposite ? operation - 1 : operation;
      const code = [held, ...this.code.slice(offset + 1, offset + 5)];
      const key = code.join();
      let test = known.get(key);
      if (test === undefined) {
        const field = isFieldTest(operation) ? code.slice(0, 4).join() : key;
        const siblings = fields.get(field) ?? [];
        fields.set(field, siblings);
        test = this.tests.push({ code, siblings }) - 1;
        siblings.push(test);
        known.set(key, test);
        for (const register of new Set(code.slice(1))) {
          const dependents = this.dependents.get(register) ?? [];
          this.dependents.set(register, dependents);
          dependents.push(test);
        }
      }
      this.testAt[offset / OP_STRIDE] = test;
    }
  }

  getLiveFacts() {
    const effects: Effect[] = [];
    const tracked = new Uint8Array(this.size + this.tests.length);
    for (let offset = 0; offset < this.code.length; offset += OP_STRIDE) {
      const test = this.testAt[offset / OP_STRIDE];
      const used = this.getDecidingRegisters(offset).filter((item) => !this.constants.has(item));
      if (test !== -1) used.push(this.size + test);
      for (const item of used) tracked[item] = 1;
      const changed: number[] = [];
      for (const register of getWritten(this.code, offset)) {
        if (register < 0 || register >= this.size) continue;
        changed.push(register);
        for (const dependent of this.dependents.get(register) ?? []) {
          changed.push(this.size + dependent);
        }
      }
      effects.push({ used, changed, isPure: false });
    }
    return new Liveness(this.code, tracked, effects);
  }

  getDecidingRegisters(offset: number) {
    const operation = this.code[offset];
    const isOne = isFieldTest(operation) || operation === Operation.Field;
    const isTwo =
      (isTest(operation) && operation <= Operation.JumpAnyBits) ||
      operation === Operation.BitAnd ||
      operation === Operation.BitOr ||
      operation === Operation.BitXor;
    if (operation === Operation.Move) return [this.code[offset + 2]];
    if (isOne) return [this.code[offset + (operation === Operation.Field ? 2 : 1)]];
    if (!isTwo) return [];
    const first = isTest(operation) ? 1 : 2;
    return this.code.slice(offset + first, offset + first + 2);
  }

  getChangedInLoops() {
    const changed = new Map<number, Set<number>>();
    for (let offset = 0; offset < this.code.length; offset += OP_STRIDE) {
      const start = this.code[offset + 5];
      if (!hasTarget(this.code[offset]) || start > offset) continue;
      const registers = changed.get(start) ?? new Set();
      changed.set(start, registers);
      for (let inner = start; inner <= offset; inner += OP_STRIDE) {
        for (const register of getWritten(this.code, inner)) registers.add(register);
      }
    }
    return changed;
  }

  getValue(facts: Facts, register: number) {
    const value = this.constants.get(register);
    return value === undefined ? facts.values.get(register) : value | 0;
  }

  getUseful(facts: Facts, offset: number) {
    const changed = this.changed.get(offset);
    const index = offset / OP_STRIDE;
    const useful = new Facts(new Map(), new Map());
    for (const [register, value] of facts.values) {
      if (changed?.has(register) === true || !this.live.has(index, register)) continue;
      useful.values.set(register, value);
    }
    for (const [test, isHeld] of facts.tests) {
      const code = this.tests[test].code;
      const siblings = this.tests[test].siblings;
      const isUsed = isHeld
        ? siblings.some((sibling) => this.live.has(index, this.size + sibling))
        : this.live.has(index, this.size + test);
      const isChanged =
        changed !== undefined && code.some((field, place) => place > 0 && changed.has(field));
      if (isUsed && !isChanged) useful.tests.set(test, isHeld);
    }
    return useful;
  }

  getDecision(facts: Facts, offset: number): boolean | undefined {
    const operation = this.code[offset];
    if (operation === Operation.Jump) return true;
    const test = this.testAt[offset / OP_STRIDE];
    if (test === -1) return undefined;
    const isHeld = this.getTestResult(facts, test);
    return isHeld === undefined ? undefined : isHeld === (operation % 2 === 1);
  }

  getTestResult(facts: Facts, test: number): boolean | undefined {
    const code = this.tests[test].code;
    const siblings = this.tests[test].siblings;
    const known = facts.tests.get(test);
    if (known !== undefined) return known;
    if (siblings.some((sibling) => facts.tests.get(sibling) === true)) return false;
    const left = this.getValue(facts, code[1]);
    if (left === undefined) return undefined;
    if (code[0] === Operation.JumpFieldEqual) return ((left >>> code[2]) & code[3]) === code[4];
    const right = this.getValue(facts, code[2]);
    if (right === undefined) return undefined;
    switch (code[0]) {
      case Operation.JumpEqual:
        return left === right;
      case Operation.JumpLess:
        return left < right;
      case Operation.JumpBelow:
        return left >>> 0 < right >>> 0;
      case Operation.JumpNoBits:
        return (left & right) === 0;
    }
    return undefined;
  }

  reduceFacts(facts: Facts) {
    const equalities = new Map<number, boolean>();
    for (const [test, isHeld] of facts.tests) {
      if (this.tests[test].code[0] === Operation.JumpEqual) equalities.set(test, isHeld);
    }
    if (equalities.size < facts.tests.size) return new Facts(facts.values, equalities);
    return new Facts(facts.tests.size === 0 ? new Map() : facts.values, new Map());
  }

  getNode(start: number, startFacts: Facts): number {
    let offset = start;
    let facts = this.getUseful(startFacts, offset);
    for (let step = 0; step < MAXIMUM_STEPS && offset < this.code.length; step++) {
      const isTaken = this.getDecision(facts, offset);
      if (isTaken === undefined) break;
      offset = isTaken ? this.code[offset + 5] : offset + OP_STRIDE;
      facts = this.getUseful(facts, offset);
    }
    if (offset >= this.code.length) return -1;
    const versions = this.versions.get(offset) ?? new Map<string, number>();
    this.versions.set(offset, versions);
    const isLarge = this.nodes.length * OP_STRIDE > GROWTH * this.code.length + ADDED_CODE;
    for (let limit = MAXIMUM_VERSIONS; ; limit += MAXIMUM_VERSIONS) {
      const key = facts.getKey();
      const known = versions.get(key);
      if (known !== undefined) return known;
      if (key === "" || (versions.size < limit && !isLarge)) {
        const code = this.code.slice(offset, offset + OP_STRIDE);
        const node = this.nodes.push({ offset, facts, code, next: -1, target: -1 }) - 1;
        versions.set(key, node);
        return node;
      }
      facts = this.reduceFacts(facts);
    }
  }

  getResult(facts: Facts, code: number[]): number | undefined {
    const operation = code[0];
    const first = this.getValue(facts, code[2]);
    if (first === undefined) return undefined;
    if (operation === Operation.Move) return first;
    if (operation === Operation.Field) return (first >>> code[3]) & code[4];
    const second = this.getValue(facts, code[3]);
    if (second === undefined) return undefined;
    if (operation === Operation.BitAnd) return first & second;
    if (operation === Operation.BitOr) return first | second;
    if (operation === Operation.BitXor) return first ^ second;
    return undefined;
  }

  addTest(facts: Facts, test: number, isHeld: boolean) {
    const code = this.tests[test].code;
    const siblings = this.tests[test].siblings;
    if (!this.isFieldTracked && code[0] !== Operation.JumpEqual) return;
    if (!isHeld || code[0] !== Operation.JumpEqual) {
      if (isHeld) for (const sibling of siblings) facts.tests.delete(sibling);
      facts.tests.set(test, isHeld);
      return;
    }
    const left = this.getValue(facts, code[1]);
    const right = this.getValue(facts, code[2]);
    if (left === undefined && right !== undefined) facts.values.set(code[1], right);
    else if (right === undefined && left !== undefined) facts.values.set(code[2], left);
    else facts.tests.set(test, true);
  }

  visit(node: PathNode) {
    const code = node.code;
    const operation = code[0];
    const next = node.offset + OP_STRIDE;
    if (operation === Operation.Return) return;
    const facts = node.facts.copy();
    const test = this.testAt[node.offset / OP_STRIDE];
    if (test !== -1) {
      const taken = node.facts.copy();
      this.addTest(taken, test, operation % 2 === 1);
      this.addTest(facts, test, operation % 2 === 0);
      node.target = this.getNode(code[5], taken);
      node.next = this.getNode(next, facts);
      return;
    }
    const value = this.getResult(facts, code);
    for (const register of getWritten(code, 0)) {
      facts.values.delete(register);
      for (const dependent of this.dependents.get(register) ?? []) facts.tests.delete(dependent);
    }
    if (value !== undefined) {
      facts.values.set(code[1], value);
      const constant = this.registers.get(value);
      if (constant !== undefined) node.code = [Operation.Move, code[1], constant, 0, 0, 0];
    }
    if (hasTarget(operation)) node.target = this.getNode(code[5], facts);
    node.next = this.getNode(next, facts);
  }

  compile() {
    const entry = this.getNode(0, new Facts(new Map(), new Map()));
    for (let node = 0; node < this.nodes.length; node++) this.visit(this.nodes[node]);
    const result: number[] = [];
    const positions = new Int32Array(this.nodes.length).fill(-1);
    const jumps: number[] = [];
    const waiting = [entry];
    const addJump = (code: number[], target: number) => {
      jumps.push(result.length, target);
      result.push(...code);
    };
    for (let start = waiting.pop(); start !== undefined; start = waiting.pop()) {
      for (let current = start; current !== -1 && positions[current] === -1;) {
        const node = this.nodes[current];
        positions[current] = result.length;
        if (node.target === -1) result.push(...node.code);
        else addJump(node.code, node.target);
        if (node.target !== -1 && positions[node.target] === -1) waiting.push(node.target);
        current = node.next;
        if (current === -1) {
          if (node.code[0] !== Operation.Return) result.push(Operation.Fail, 0, 0, 0, 0, 0);
          break;
        }
        if (positions[current] === -1) continue;
        const test = this.getLoopTest(current, node.code[0] === Operation.Add);
        if (test === -1 || positions[this.nodes[test].next] === -1) {
          addJump([Operation.Jump, 0, 0, 0, 0, 0], current);
          break;
        }
        for (; current !== test; current = this.nodes[current].next) {
          result.push(...this.nodes[current].code);
        }
        const code = this.nodes[test].code.slice();
        code[0] = code[0] % 2 === 1 ? code[0] + 1 : code[0] - 1;
        addJump(code, this.nodes[test].next);
        current = this.nodes[test].target;
        if (positions[current] !== -1) addJump([Operation.Jump, 0, 0, 0, 0, 0], current);
      }
    }
    for (let index = 0; index < jumps.length; index += 2) {
      result[jumps[index] + 5] = positions[jumps[index + 1]];
    }
    return result;
  }

  getLoopTest(start: number, isStep: boolean) {
    let test = start;
    for (let step = 0; step < MAXIMUM_TEST_CODE && this.nodes[test].target === -1; step++) {
      test = this.nodes[test].next;
      if (test === -1) return -1;
    }
    const operation = this.nodes[test].code[0];
    const isTurned = isJump(operation) && operation !== Operation.Jump;
    if (!isTurned || (isStep && operation === Operation.JumpAtLeast)) return -1;
    return this.nodes[test].target === -1 ? -1 : test;
  }
}

const removeUnused = (
  code: number[],
  size: number,
  getUsed: (code: number[], offset: number) => number[],
) => {
  const effects: Effect[] = [];
  const tracked = new Uint8Array(size);
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    const used = getUsed(code, offset).filter((item) => item >= 0 && item < size);
    const target = code[offset + 1];
    const isResult = TARGET_ONLY[code[offset]] === 1;
    const isPure = IS_PURE[code[offset]] === 1;
    if (isResult) used.splice(used.indexOf(target), 1);
    if (isPure) tracked[target] = 1;
    effects.push({ used, changed: isResult ? [target] : [], isPure });
  }
  const live = new Liveness(code, tracked, effects);
  const isKept = (offset: number) =>
    IS_PURE[code[offset]] === 0 || live.has(offset / OP_STRIDE + 1, code[offset + 1]);
  const positions = new Int32Array(code.length + OP_STRIDE);
  let length = 0;
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    positions[offset] = length;
    if (isKept(offset)) length += OP_STRIDE;
  }
  const result: number[] = [];
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (!isKept(offset)) continue;
    for (let field = 0; field < 5; field++) result.push(code[offset + field]);
    result.push(hasTarget(code[offset]) ? positions[code[offset + 5]] : code[offset + 5]);
  }
  return result;
};

const getTakenShare = (operation: number) => {
  const isEquality =
    operation === Operation.JumpEqual ||
    operation === Operation.JumpFieldEqual ||
    operation === Operation.JumpMaskEqual ||
    operation === Operation.JumpItemEqual;
  const isDifference =
    operation === Operation.JumpNotEqual ||
    operation === Operation.JumpFieldNotEqual ||
    operation === Operation.JumpMaskNotEqual ||
    operation === Operation.JumpItemNotEqual;
  return isEquality ? EQUAL_SHARE : isDifference ? 1 - EQUAL_SHARE : 0.5;
};

const getExpectedLength = (code: number[]) => {
  const count = code.length / OP_STRIDE;
  let length = 0;
  let current = new Float64Array(count);
  current[0] = 1;
  for (let pass = 0; pass < MAXIMUM_PASSES; pass++) {
    const later = new Float64Array(count);
    let isLoop = false;
    for (let index = 0; index < count; index++) {
      const share = current[index];
      if (share === 0) continue;
      length += share;
      const following = getSuccessors(code, index * OP_STRIDE);
      const taken = following.length === 1 ? 1 : getTakenShare(code[index * OP_STRIDE]);
      for (let next = 0; next < following.length; next++) {
        const target = following[next];
        const passed = share * (next === following.length - 1 ? taken : 1 - taken);
        if (target > index) {
          current[target] += passed;
        } else {
          later[target] += passed;
          isLoop = true;
        }
      }
    }
    if (!isLoop) break;
    current = later;
  }
  return length;
};

/** Removes the tests that earlier tests decide, and the words that nothing reads. */
export const specializePaths = (
  code: number[],
  size: number,
  constants: Map<number, number>,
  getUsed: (code: number[], offset: number) => number[],
) => {
  if (code.length > MAXIMUM_SPECIALIZED_CODE) return code;
  const compile = (isFieldTracked: boolean) => {
    const paths = new PathCompiler(code, size, constants, isFieldTracked).compile();
    return removeUnused(simplifyJumps(paths), size, getUsed);
  };
  const plain = compile(false);
  if (code.length > MAXIMUM_TRACKED_CODE) return plain;
  const tracked = compile(true);
  return getExpectedLength(tracked) < getExpectedLength(plain) ? tracked : plain;
};
