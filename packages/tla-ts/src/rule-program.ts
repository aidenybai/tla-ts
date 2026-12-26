import { parseRule, UnsupportedRule, type RuleExpression, type RuleStatement } from "./rule-syntax";
import { RecPool, type Plain } from "./typed-tier-runtime";

export const OP_STRIDE = 6;

export const Operation = {
  Jump: 0,
  JumpEqual: 1,
  JumpNotEqual: 2,
  JumpLess: 3,
  JumpAtLeast: 4,
  JumpBelow: 5,
  JumpNotBelow: 6,
  JumpFieldEqual: 7,
  JumpFieldNotEqual: 8,
  JumpNoBits: 9,
  JumpAnyBits: 10,
  JumpMaskEqual: 11,
  JumpMaskNotEqual: 12,
  JumpNoTableBits: 13,
  JumpAnyTableBits: 14,
  JumpFieldInMask: 15,
  JumpFieldNotInMask: 16,
  JumpSameArray: 17,
  JumpDifferentArray: 18,
  Move: 19,
  BitAnd: 20,
  BitOr: 21,
  BitXor: 22,
  Add: 23,
  Subtract: 24,
  Multiply: 25,
  ShiftLeft: 26,
  ShiftRight: 27,
  ShiftRightUnsigned: 28,
  BitNot: 29,
  Field: 30,
  FieldAt: 31,
  MultiplyAddField: 32,
  Replace: 33,
  Load: 34,
  LoadOrCall: 35,
  CountLeadingZeros: 36,
  HashByte: 37,
  HashWord: 38,
  HashRun: 39,
  HashScalar: 40,
  HashTerms: 41,
  HashRecords: 42,
  LoadChecked: 43,
  LoadItem: 44,
  LoadArray: 45,
  Length: 46,
  MoveArray: 47,
  CopyArray: 48,
  SetItem: 49,
  StoreItem: 50,
  AppendItem: 51,
  PushItem: 52,
  TailArray: 53,
  NewArray: 54,
  Store: 55,
  Call: 56,
  Emit: 57,
  EmitState: 58,
  Return: 59,
} as const;

export interface RuleCall {
  target: object;
  method: string;
  /** Registers are numbers. Other inputs are passed as they are. */
  inputs: (number | { value: unknown } | { reference: number })[];
}

/** The tables that extend a fingerprint, as `F` in the generated code. */
export interface HashTables {
  slices: Int32Array;
  runs: Int32Array;
  runStarts: Int32Array;
}

/** How a value of the state is stored. A mixed one is either a number, a boolean or an array. */
export type RuleShape = { kind: "word" } | { kind: "boolean" } | { kind: "mixed" } | ArrayShape;

export interface ArrayShape {
  kind: "array";
  item: RuleShape | undefined;
  fields: RuleShape[];
}

export const ItemKind = { Number: 0, Boolean: 1, Array: 2 } as const;

export interface RuleProgram {
  code: number[];
  registers: number[];
  references: (Plain[] | undefined)[];
  tables: (Int32Array | Uint8Array)[];
  calls: RuleCall[];
  emits: number[];
  stateWidth: number;
  pools: RecPool[];
  hashTables: HashTables | undefined;
}

export interface RuleScope {
  /** Objects that the rule reads by name, such as its constants. */
  constants: Record<string, unknown>;
  /** Names that hold a state. The words of the first start at register 0. */
  states: string[];
  shapes: RuleShape[];
  hashTables?: HashTables;
  /** Set if `emit` takes a whole state, and not the words of one. */
  isStateEmitted?: boolean;
}

type Value =
  | { kind: "constant"; value: unknown }
  | { kind: "register"; register: number; isBoolean: boolean; isVariable: boolean }
  | { kind: "unsigned"; register: number }
  | { kind: "field"; register: number; shift: number; mask: number }
  | { kind: "array"; register: number; shape: ArrayShape; isVariable: boolean }
  | { kind: "state"; start: number }
  | { kind: "function"; definition: RuleExpression & { kind: "function" }; scopes: Scope[] };

type Scope = Map<string, Variable>;

interface Variable {
  node: object;
  value: Value | undefined;
  isStale: boolean;
  /** Set if the variable keeps one register, because its value depends on the path. */
  register: number;
  /** The place that keeps an array. */
  reference: number;
  shape: ArrayShape | undefined;
  isBoolean: boolean | undefined;
  /** Set by `??=`, whose value is computed again where it is needed. */
  isLazy: boolean;
}

interface Label {
  position: number;
  jumps: number[];
}

interface Exit {
  pass: Label;
  fail: Label;
  end: Label;
  /** -1 if the function is a condition, which jumps instead of returning a value. */
  register: number;
  reference: number;
  shape: ArrayShape | undefined;
  isBoolean: boolean | undefined;
}

interface Loop {
  exit: Label;
  next: Label;
}

const MAXIMUM_CODE = 1 << 17;
const MAXIMUM_WORK = 1 << 19;
const MAXIMUM_TURNS = 64;
const MAXIMUM_RESTARTS = 400;
const MAXIMUM_CALL_DEPTH = 12;

const PURE_HELPERS = new Set([
  "add",
  "subtract",
  "multiply",
  "modulo",
  "divide",
  "power",
  "bit",
  "range",
  "has",
  "count",
  "int",
  "intervalSize",
  "isInInterval",
  "compareMasks",
  "invertBits",
  "shiftRight",
  "packGet",
  "packGetBool",
  "packSet",
  "packSetBool",
  "allPackedInMask",
  "rankMask",
  "allInMask",
]);
const ARRAY_HELPERS = new Set(["append", "tail", "setAt"]);
const RECORD_HELPERS = new Set(["bit2", "bit3", "has2", "has3", "maskOf2", "maskOf3", "rankMask"]);
const FIXED_TABLES = new Set(["fast2", "fast3", "EMPTY"]);
const MAXIMUM_SHAPE_DEPTH = 8;
const THROWING_HELPERS = new Set(["deopt", "fnWide"]);
const BOOLEAN_HELPERS = new Set([
  "has",
  "has2",
  "has3",
  "isInInterval",
  "packGetBool",
  "allPackedInMask",
  "allInMask",
]);
const ARITHMETIC = new Map([
  ["+", Operation.Add],
  ["-", Operation.Subtract],
  ["*", Operation.Multiply],
  ["&", Operation.BitAnd],
  ["|", Operation.BitOr],
  ["^", Operation.BitXor],
  ["<<", Operation.ShiftLeft],
  [">>", Operation.ShiftRight],
]);
const CHECKED_HELPERS = new Map([
  ["add", Operation.Add],
  ["subtract", Operation.Subtract],
  ["multiply", Operation.Multiply],
]);
const COMPARISONS = new Set(["===", "!==", "<", "<=", ">", ">="]);

const foldBinary = (operator: string, left: number, right: number): number | boolean => {
  switch (operator) {
    case "+":
      return left + right;
    case "-":
      return left - right;
    case "*":
      return left * right;
    case "&":
      return left & right;
    case "|":
      return left | right;
    case "^":
      return left ^ right;
    case "<<":
      return left << right;
    case ">>":
      return left >> right;
    case ">>>":
      return left >>> right;
    case "===":
      return left === right;
    case "!==":
      return left !== right;
    case "<":
      return left < right;
    case "<=":
      return left <= right;
    case ">":
      return left > right;
    case ">=":
      return left >= right;
  }
  throw new UnsupportedRule(operator);
};

const isWord = (value: unknown): value is number =>
  typeof value === "number" && value === (value | 0) && !Object.is(value, -0);

const isScalar = (value: unknown): value is number | boolean =>
  typeof value === "number" || typeof value === "boolean";

const isUnknownShape = (shape: ArrayShape) => shape.item === undefined && shape.fields.length === 0;

const isSameShape = (
  left: RuleShape | undefined,
  right: RuleShape | undefined,
  depth = 0,
): boolean => {
  if (left === right) return true;
  if (left === undefined || right === undefined || depth > MAXIMUM_SHAPE_DEPTH) return false;
  if (left.kind !== "array" || right.kind !== "array") return left.kind === right.kind;
  return (
    isSameShape(left.item, right.item, depth + 1) &&
    left.fields.length === right.fields.length &&
    left.fields.every((field, index) => isSameShape(field, right.fields[index], depth + 1))
  );
};

const joinShapes = (left: ArrayShape | undefined, right: ArrayShape): ArrayShape => {
  if (left === undefined || isUnknownShape(left)) return right;
  if (isUnknownShape(right) || isSameShape(left, right)) return left;
  throw new UnsupportedRule("mixed arrays");
};

const getConstantShape = (value: unknown): RuleShape => {
  if (typeof value === "number") return { kind: isWord(value) ? "word" : "mixed" };
  if (typeof value === "boolean") return { kind: "boolean" };
  if (!Array.isArray(value)) return { kind: "mixed" };
  const fields = value.map(getConstantShape);
  const isList = fields.every((field) => isSameShape(field, fields[0]));
  return isList
    ? { kind: "array", item: fields[0], fields: [] }
    : { kind: "array", item: undefined, fields };
};

const addAssigned = (node: unknown, names: Set<string>) => {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) addAssigned(item, names);
    return;
  }
  const target: unknown = Reflect.get(node, "target");
  if (typeof target === "object" && target !== null && Reflect.get(target, "kind") === "name") {
    names.add(String(Reflect.get(target, "name")));
  }
  for (const child of Object.values(node)) addAssigned(child, names);
};

const getAssigned = (...nodes: unknown[]) => {
  const names = new Set<string>();
  addAssigned(nodes, names);
  return names;
};

const hasLoopExit = (statement: RuleStatement | undefined): boolean => {
  switch (statement?.kind) {
    case "break":
    case "continue":
      return true;
    case "block":
      return statement.body.some(hasLoopExit);
    case "if":
      return hasLoopExit(statement.pass) || hasLoopExit(statement.fail);
  }
  return false;
};

class Restart extends Error {}

const isJump = (operation: number) => operation <= Operation.JumpDifferentArray;

const simplifyJumps = (source: number[]) => {
  let code = source;
  for (;;) {
    const length = code.length;
    const isTarget = new Uint8Array(length + OP_STRIDE);
    for (let offset = 0; offset < length; offset += OP_STRIDE) {
      if (!isJump(code[offset])) continue;
      let target = code[offset + 5];
      for (let step = 0; step < 100 && code[target] === Operation.Jump; step++)
        target = code[target + 5];
      code[offset + 5] = target;
      isTarget[target] = 1;
    }
    const isKept = new Uint8Array(length);
    let isReached = true;
    for (let offset = 0; offset < length; offset += OP_STRIDE) {
      isReached ||= isTarget[offset] === 1;
      if (!isReached) continue;
      const next = offset + OP_STRIDE;
      const operation: number = code[offset];
      if (isJump(operation) && code[offset + 5] === next) continue;
      isKept[offset] = 1;
      const isOverJump =
        isJump(operation) &&
        operation !== Operation.Jump &&
        code[next] === Operation.Jump &&
        code[offset + 5] === next + OP_STRIDE &&
        isTarget[next] === 0;
      if (isOverJump) {
        code[offset] = operation % 2 === 1 ? operation + 1 : operation - 1;
        code[offset + 5] = code[next + 5];
        offset = next;
      }
      isReached = operation !== Operation.Jump && operation !== Operation.Return;
    }
    const positions = new Int32Array(length + OP_STRIDE);
    let size = 0;
    for (let offset = 0; offset < length; offset += OP_STRIDE) {
      positions[offset] = size;
      if (isKept[offset] === 1) size += OP_STRIDE;
    }
    if (size === length) return code;
    const result: number[] = [];
    for (let offset = 0; offset < length; offset += OP_STRIDE) {
      if (isKept[offset] === 0) continue;
      const target = isJump(code[offset]) ? positions[code[offset + 5]] : code[offset + 5];
      result.push(...code.slice(offset, offset + 5), target);
    }
    code = result;
  }
};

class RuleCompiler {
  readonly scope: RuleScope;
  readonly statements: RuleStatement[];
  readonly dynamic: Set<object>;
  code: number[];
  registers: number[];
  references: (Plain[] | undefined)[];
  words: Map<number, number>;
  constants: Map<number, number>;
  tables: (Int32Array | Uint8Array)[];
  calls: RuleCall[];
  emits: number[];
  pools: RecPool[];
  scopes: Scope[];
  outputs: (Value | undefined)[];
  constantReferences: Map<unknown, number>;
  assigned: Variable[];
  exits: Exit[];
  loops: Loop[];
  isReachable: boolean;
  placed: number;
  named: Set<number>;
  work: number;

  constructor(scope: RuleScope, statements: RuleStatement[]) {
    this.scope = scope;
    this.statements = statements;
    this.dynamic = new Set();
    this.code = [];
    this.registers = [];
    this.references = [];
    this.words = new Map();
    this.constants = new Map();
    this.tables = [];
    this.calls = [];
    this.emits = [];
    this.pools = [];
    this.scopes = [];
    this.outputs = [];
    this.constantReferences = new Map();
    this.assigned = [];
    this.exits = [];
    this.loops = [];
    this.isReachable = true;
    this.placed = -1;
    this.named = new Set();
    this.work = 0;
  }

  compile(): RuleProgram {
    for (let restart = 0; restart < MAXIMUM_RESTARTS; restart++) {
      try {
        this.start();
        this.compileStatements(this.statements);
        this.add(Operation.Return, this.getWord(1));
        return {
          code: simplifyJumps(this.code),
          registers: this.registers,
          references: this.references,
          tables: this.tables,
          calls: this.calls,
          emits: this.emits,
          stateWidth: this.scope.shapes.length,
          pools: this.pools,
          hashTables: this.scope.hashTables,
        };
      } catch (error) {
        if (!(error instanceof Restart)) throw error;
      }
    }
    throw new UnsupportedRule("restarts");
  }

  start() {
    const width = this.scope.shapes.length;
    this.code = [];
    this.registers = [];
    this.references = [];
    for (let word = 0; word < width * this.scope.states.length; word++) {
      this.registers.push(0);
      this.references.push(undefined);
    }
    this.words = new Map();
    this.constants = new Map();
    this.tables = [];
    this.calls = [];
    this.emits = [];
    this.pools = [];
    this.outputs = [];
    this.constantReferences = new Map();
    this.assigned = [];
    this.exits = [];
    this.loops = [];
    this.isReachable = true;
    this.placed = -1;
    this.named = new Set();
    const names: Scope = new Map();
    for (const [name, value] of Object.entries(this.scope.constants)) {
      names.set(name, this.createVariable(this.scope, { kind: "constant", value }));
    }
    for (const [position, name] of this.scope.states.entries()) {
      names.set(name, this.createVariable(this.scope, { kind: "state", start: position * width }));
    }
    this.scopes = [names, new Map([["t", this.declare(this.statements)]])];
  }

  restartWith(node: object): never {
    if (this.dynamic.has(node)) throw new UnsupportedRule("path");
    this.dynamic.add(node);
    throw new Restart();
  }

  createVariable(node: object, value: Value | undefined): Variable {
    return {
      node,
      value,
      isStale: false,
      register: -1,
      reference: -1,
      shape: undefined,
      isBoolean: undefined,
      isLazy: false,
    };
  }

  declare(node: object): Variable {
    const variable = this.createVariable(node, undefined);
    if (this.dynamic.has(node)) {
      variable.register = this.getRegister();
      variable.reference = this.getReference();
    }
    return variable;
  }

  getRegister() {
    this.registers.push(0);
    return this.registers.length - 1;
  }

  getReference() {
    return this.references.push(undefined) - 1;
  }

  getWord(value: number) {
    const known = this.words.get(value);
    if (known !== undefined) return known;
    const register = this.getRegister();
    this.registers[register] = value;
    this.words.set(value, register);
    this.constants.set(register, value);
    return register;
  }

  add(operation: number, first = 0, second = 0, third = 0, fourth = 0, fifth = 0) {
    if (!this.isReachable) return -1;
    if (this.code.length > MAXIMUM_CODE || ++this.work > MAXIMUM_WORK)
      throw new UnsupportedRule("size");
    this.code.push(operation, first, second, third, fourth, fifth);
    return this.code.length - OP_STRIDE;
  }

  addJump(label: Label, operation: number, first = 0, second = 0, third = 0, fourth = 0) {
    const offset = this.add(operation, first, second, third, fourth, label.position);
    if (offset !== -1 && label.position === -1) label.jumps.push(offset);
    if (operation === Operation.Jump) this.isReachable = false;
  }

  createLabel(): Label {
    return { position: -1, jumps: [] };
  }

  place(label: Label) {
    if (label.jumps.length > 0) this.isReachable = true;
    const last = this.code.length - OP_STRIDE;
    if (
      this.placed !== last + OP_STRIDE &&
      this.code[last] === Operation.Jump &&
      label.jumps.at(-1) === last
    ) {
      label.jumps.pop();
      this.code.length = last;
    }
    label.position = this.code.length;
    this.placed = label.position;
    for (const jump of label.jumps) this.code[jump + OP_STRIDE - 1] = label.position;
  }

  getLast(operation: number, value: Value) {
    const last = this.code.length - OP_STRIDE;
    const isLast =
      this.isReachable &&
      last >= 0 &&
      this.placed !== last + OP_STRIDE &&
      (value.kind === "register" || value.kind === "unsigned") &&
      !this.named.has(value.register) &&
      this.code[last] === operation &&
      this.code[last + 1] === value.register;
    return isLast ? last : -1;
  }

  compute(operation: number, first: number, second = 0, third = 0, fourth = 0): Value {
    const register = this.getRegister();
    this.add(operation, register, first, second, third, fourth);
    return { kind: "register", register, isBoolean: false, isVariable: false };
  }

  find(name: string): Variable {
    for (let index = this.scopes.length - 1; index >= 0; index--) {
      const variable = this.scopes[index].get(name);
      if (variable !== undefined) return variable;
    }
    throw new UnsupportedRule(name);
  }

  read(name: string): Value {
    const variable = this.find(name);
    if (variable.shape !== undefined) {
      const shape = variable.shape;
      return { kind: "array", register: variable.reference, shape, isVariable: true };
    }
    if (variable.register !== -1) {
      return {
        kind: "register",
        register: variable.register,
        isBoolean: variable.isBoolean ?? false,
        isVariable: true,
      };
    }
    if (variable.isLazy) throw new UnsupportedRule("lazy value");
    if (variable.isStale) this.restartWith(variable.node);
    return variable.value ?? { kind: "constant", value: undefined };
  }

  write(variable: Variable, value: Value) {
    if (value.kind === "register" || value.kind === "unsigned") this.named.add(value.register);
    if (variable.register === -1) {
      const isCopied = (value.kind === "register" || value.kind === "array") && value.isVariable;
      variable.value = isCopied ? this.copy(value) : value;
      variable.isStale = false;
      this.assigned.push(variable);
      return;
    }
    if (this.isArray(value)) {
      if (variable.isBoolean !== undefined) throw new UnsupportedRule("mixed variable");
      const array = this.getArray(value);
      variable.shape = joinShapes(variable.shape, array.shape);
      this.add(Operation.MoveArray, variable.reference, array.register);
      return;
    }
    if (variable.shape !== undefined) throw new UnsupportedRule("mixed variable");
    const isBoolean = this.isBoolean(value);
    if (variable.isBoolean !== undefined && variable.isBoolean !== isBoolean) {
      throw new UnsupportedRule("mixed variable");
    }
    variable.isBoolean = isBoolean;
    this.add(Operation.Move, variable.register, this.getInteger(value));
  }

  isArray(value: Value) {
    return value.kind === "array" || (value.kind === "constant" && Array.isArray(value.value));
  }

  getArray(value: Value): Value & { kind: "array" } {
    if (value.kind === "array") return value;
    if (value.kind !== "constant" || !Array.isArray(value.value)) {
      throw new UnsupportedRule(`array ${value.kind}`);
    }
    const shape = getConstantShape(value.value);
    if (shape.kind !== "array") throw new UnsupportedRule("constant array");
    let register = this.constantReferences.get(value.value);
    if (register === undefined) {
      register = this.references.push(value.value) - 1;
      this.constantReferences.set(value.value, register);
    }
    return { kind: "array", register, shape, isVariable: false };
  }

  getItemKind(value: Value) {
    if (this.isArray(value)) return ItemKind.Array;
    return this.isBoolean(value) ? ItemKind.Boolean : ItemKind.Number;
  }

  getItemRegister(value: Value) {
    return this.isArray(value) ? this.getArray(value).register : this.getInteger(value);
  }

  getItemShape(value: Value): RuleShape {
    if (this.isArray(value)) return this.getArray(value).shape;
    return { kind: this.isBoolean(value) ? "boolean" : "word" };
  }

  createArray(shape: ArrayShape): Value & { kind: "array" } {
    return { kind: "array", register: this.getReference(), shape, isVariable: false };
  }

  copy(value: Value & { kind: "register" | "array" }): Value {
    if (value.kind === "array") {
      const array = this.createArray(value.shape);
      this.add(Operation.MoveArray, array.register, value.register);
      return array;
    }
    const register = this.getRegister();
    this.add(Operation.Move, register, value.register);
    return { kind: "register", register, isBoolean: value.isBoolean, isVariable: false };
  }

  isBoolean(value: Value) {
    if (value.kind === "constant") return typeof value.value === "boolean";
    return value.kind === "register" && value.isBoolean;
  }

  getInteger(value: Value): number {
    switch (value.kind) {
      case "constant":
        if (typeof value.value === "boolean") return this.getWord(value.value ? 1 : 0);
        if (isWord(value.value)) return this.getWord(value.value);
        break;
      case "register":
        return value.register;
      case "field":
        return this.getInteger(
          this.compute(Operation.Field, value.register, value.shift, value.mask),
        );
    }
    throw new UnsupportedRule(`integer ${value.kind}`);
  }

  getBits(value: Value): number {
    if (value.kind === "unsigned") return value.register;
    if (value.kind === "constant" && typeof value.value === "number") {
      return this.getWord(value.value | 0);
    }
    return this.getInteger(value);
  }

  getNumber(value: Value): number {
    if (this.isBoolean(value)) throw new UnsupportedRule("boolean arithmetic");
    return this.getInteger(value);
  }

  branch(run: () => void) {
    const outer = this.assigned;
    this.assigned = [];
    this.outputs = [];
    run();
    this.outputs = [];
    for (const variable of this.assigned) {
      variable.isStale = true;
      outer.push(variable);
    }
    this.assigned = outer;
  }

  compileStatements(statements: RuleStatement[]) {
    for (const statement of statements) {
      if (!this.isReachable) return;
      this.compileStatement(statement);
    }
  }

  compileStatement(statement: RuleStatement) {
    switch (statement.kind) {
      case "block":
        this.scopes.push(new Map());
        this.compileStatements(statement.body);
        this.scopes.pop();
        return;
      case "declare":
        for (const declaration of statement.declarations) {
          const variable = this.declare(declaration);
          const scope = this.scopes[this.scopes.length - 1];
          if (declaration.value === undefined) {
            scope.set(declaration.name, variable);
            continue;
          }
          const value = this.getValue(declaration.value);
          scope.set(declaration.name, variable);
          this.write(variable, value);
        }
        return;
      case "evaluate":
        this.evaluate(statement.expression);
        return;
      case "if": {
        const test = this.getTest(statement.test);
        const end = this.createLabel();
        const run = (body: RuleStatement) =>
          test.isKnown
            ? this.compileStatement(body)
            : this.branch(() => this.compileStatement(body));
        this.place(test.pass);
        if (this.isReachable) run(statement.pass);
        if (statement.fail !== undefined) this.addJump(end, Operation.Jump);
        this.place(test.fail);
        if (statement.fail !== undefined && this.isReachable) run(statement.fail);
        this.place(end);
        return;
      }
      case "for":
        this.compileFor(statement);
        return;
      case "return":
        this.compileReturn(statement.value);
        return;
      case "switch":
        this.compileSwitch(statement);
        return;
      case "break":
      case "continue": {
        const loop = this.loops[this.loops.length - 1];
        this.addJump(statement.kind === "break" ? loop.exit : loop.next, Operation.Jump);
        return;
      }
    }
  }

  getTest(test: RuleExpression) {
    const pass = this.createLabel();
    const fail = this.createLabel();
    this.addCondition(test, pass, fail);
    return { pass, fail, isKnown: pass.jumps.length === 0 || fail.jumps.length === 0 };
  }

  compileFor(statement: RuleStatement & { kind: "for" }) {
    this.scopes.push(new Map());
    if (statement.start !== undefined) this.compileStatement(statement.start);
    if (this.dynamic.has(statement)) this.compileLoop(statement);
    else if (hasLoopExit(statement.body)) this.branch(() => this.unroll(statement));
    else this.unroll(statement);
    this.scopes.pop();
  }

  unroll(statement: RuleStatement & { kind: "for" }) {
    const exit = this.createLabel();
    for (let turn = 0; ; turn++) {
      if (turn > MAXIMUM_TURNS) this.restartWith(statement);
      if (statement.test !== undefined) {
        const test = this.getTest(statement.test);
        if (!test.isKnown) this.restartWith(statement);
        this.place(test.pass);
        if (!this.isReachable) {
          this.place(test.fail);
          break;
        }
      }
      const next = this.createLabel();
      this.loops.push({ exit, next });
      if (hasLoopExit(statement.body)) this.branch(() => this.compileStatement(statement.body));
      else this.compileStatement(statement.body);
      this.loops.pop();
      this.place(next);
      if (!this.isReachable) break;
      if (statement.step !== undefined) this.evaluate(statement.step);
    }
    this.place(exit);
  }

  compileLoop(statement: RuleStatement & { kind: "for" }) {
    for (const name of getAssigned(statement.test, statement.step, statement.body)) {
      const variable = this.scopes.findLast((scope) => scope.has(name))?.get(name);
      if (variable !== undefined && variable.register === -1) this.restartWith(variable.node);
    }
    const exit = this.createLabel();
    const next = this.createLabel();
    const start = this.createLabel();
    this.place(start);
    this.branch(() => {
      if (statement.test !== undefined) {
        const test = this.getTest(statement.test);
        this.place(test.pass);
        exit.jumps.push(...test.fail.jumps);
      }
      this.loops.push({ exit, next });
      this.compileStatement(statement.body);
      this.loops.pop();
      this.place(next);
      if (statement.step !== undefined) this.evaluate(statement.step);
      this.addJump(start, Operation.Jump);
    });
    this.place(exit);
  }

  returnFrom(label: Label, result: number) {
    this.place(label);
    this.add(Operation.Return, this.getWord(result));
    this.isReachable = false;
  }

  compileSwitch(statement: RuleStatement & { kind: "switch" }) {
    const value = this.getValue(statement.value);
    const exit = this.createLabel();
    const outer = this.loops.at(-1);
    this.loops.push({ exit, next: outer === undefined ? this.createLabel() : outer.next });
    for (const item of statement.cases) {
      const next = this.createLabel();
      if (item.value !== undefined) {
        const body = this.createLabel();
        this.addWordComparison("===", value, this.getValue(item.value), body, next);
        this.place(body);
      }
      this.scopes.push(new Map());
      this.branch(() => this.compileStatements(item.body));
      this.scopes.pop();
      const last = item.body.at(-1);
      if (this.isReachable && item !== statement.cases.at(-1)) {
        throw new UnsupportedRule(`case ends with ${last?.kind}`);
      }
      this.addJump(exit, Operation.Jump);
      this.place(next);
      if (!this.isReachable) break;
    }
    this.loops.pop();
    this.place(exit);
  }

  compileReturn(value: RuleExpression | undefined) {
    const exit = this.exits[this.exits.length - 1];
    if (value === undefined) throw new UnsupportedRule("empty return");
    if (exit === undefined) {
      const test = this.getTest(value);
      this.returnFrom(test.pass, 1);
      this.returnFrom(test.fail, 0);
      return;
    }
    if (exit.register === -1) {
      this.addCondition(value, exit.pass, exit.fail);
      return;
    }
    const result = this.getValue(value);
    if (this.isArray(result)) {
      if (exit.isBoolean !== undefined) throw new UnsupportedRule("mixed return");
      const array = this.getArray(result);
      exit.shape = joinShapes(exit.shape, array.shape);
      this.add(Operation.MoveArray, exit.reference, array.register);
      this.addJump(exit.end, Operation.Jump);
      return;
    }
    const isBoolean = this.isBoolean(result);
    if (exit.shape !== undefined) throw new UnsupportedRule("mixed return");
    if (exit.isBoolean !== undefined && exit.isBoolean !== isBoolean) {
      throw new UnsupportedRule("mixed return");
    }
    exit.isBoolean = isBoolean;
    this.add(Operation.Move, exit.register, this.getInteger(result));
    this.addJump(exit.end, Operation.Jump);
  }

  evaluate(expression: RuleExpression) {
    if (expression.kind === "binary" && expression.operator === ",") {
      this.evaluate(expression.left);
      this.evaluate(expression.right);
      return;
    }
    this.getValue(expression);
  }

  callFunction(value: Value & { kind: "function" }, inputs: RuleExpression[], exit: Exit) {
    if (this.exits.length > MAXIMUM_CALL_DEPTH) throw new UnsupportedRule("call depth");
    const names: Scope = new Map();
    for (const [position, name] of value.definition.parameters.entries()) {
      const variable = this.createVariable(value.definition, undefined);
      if (position < inputs.length) this.write(variable, this.getValue(inputs[position]));
      names.set(name, variable);
    }
    const scopes = this.scopes;
    const loops = this.loops;
    this.scopes = [...value.scopes, names, new Map()];
    this.loops = [];
    this.exits.push(exit);
    this.branch(() => this.compileStatements(value.definition.body));
    if (this.isReachable) {
      if (exit.register !== -1 && (exit.isBoolean !== undefined || exit.shape !== undefined)) {
        throw new UnsupportedRule("missing return");
      }
      this.addJump(exit.end, Operation.Jump);
    }
    this.exits.pop();
    this.scopes = scopes;
    this.loops = loops;
  }

  getCallee(expression: RuleExpression) {
    if (expression.kind !== "call") return undefined;
    if (expression.callee.kind !== "function" && expression.callee.kind !== "name")
      return undefined;
    if (expression.callee.kind === "name" && expression.callee.name === "emit") return undefined;
    const callee = this.getValue(expression.callee);
    return callee.kind === "function" ? callee : undefined;
  }

  addCondition(expression: RuleExpression, pass: Label, fail: Label) {
    if (!this.isReachable) return;
    if (expression.kind === "unary" && expression.operator === "!") {
      this.addCondition(expression.operand, fail, pass);
      return;
    }
    if (expression.kind === "binary") {
      const operator = expression.operator;
      const left = expression.left;
      const right = expression.right;
      if (operator === "&&" || operator === "||") {
        const rest = this.createLabel();
        if (operator === "&&") this.addCondition(left, rest, fail);
        else this.addCondition(left, pass, rest);
        this.place(rest);
        if (this.isReachable) this.branch(() => this.addCondition(right, pass, fail));
        return;
      }
      if (COMPARISONS.has(operator)) {
        this.addComparison(operator, left, right, pass, fail);
        return;
      }
    }
    if (expression.kind === "assign" && expression.operator === "??") {
      this.addCondition(expression.value, pass, fail);
      return;
    }
    if (expression.kind === "conditional") {
      const test = this.getTest(expression.test);
      this.place(test.pass);
      if (this.isReachable) this.branch(() => this.addCondition(expression.pass, pass, fail));
      this.place(test.fail);
      if (this.isReachable) this.branch(() => this.addCondition(expression.fail, pass, fail));
      return;
    }
    const callee = this.getCallee(expression);
    if (callee !== undefined && expression.kind === "call") {
      const end = this.createLabel();
      this.callFunction(callee, expression.inputs, {
        pass,
        fail,
        end,
        register: -1,
        reference: -1,
        shape: undefined,
        isBoolean: undefined,
      });
      return;
    }
    const value = this.getValue(expression);
    if (!this.isReachable) return;
    if (value.kind === "constant") {
      this.addJump(value.value ? pass : fail, Operation.Jump);
      return;
    }
    if (value.kind === "field") {
      this.addJump(fail, Operation.JumpFieldEqual, value.register, value.shift, value.mask, 0);
    } else {
      this.addJump(fail, Operation.JumpEqual, this.getBits(value), this.getWord(0));
    }
    this.addJump(pass, Operation.Jump);
  }

  getMasked(expression: RuleExpression): { left: Value; right: Value } | undefined {
    if (expression.kind !== "binary" || expression.operator !== "&") return undefined;
    const left = this.getOperand(expression.left, expression.right);
    return { left, right: this.getValue(expression.right) };
  }

  addComparison(
    operator: string,
    left: RuleExpression,
    right: RuleExpression,
    pass: Label,
    fail: Label,
  ) {
    if (
      (operator === "===" || operator === "!==") &&
      right.kind === "constant" &&
      right.value === 0
    ) {
      const masked = this.getMasked(left);
      if (masked !== undefined) {
        const second = masked.right;
        const value = this.combine("&", masked.left, second);
        const chosen = this.getLast(Operation.FieldAt, value);
        if (chosen !== -1 && this.code[chosen + 4] === 1) {
          const field = this.code[chosen + 3];
          const mask = this.constants.get(this.code[chosen + 2]);
          const last = chosen - OP_STRIDE;
          const isField =
            mask !== undefined &&
            this.placed !== chosen &&
            !this.named.has(field) &&
            this.code[last] === Operation.Field &&
            this.code[last + 1] === field;
          if (isField) {
            const [word, shift, bits] = this.code.slice(last + 2, last + 5);
            this.code.length = last;
            const target = operator === "===" ? pass : fail;
            this.addJump(target, Operation.JumpFieldNotInMask, word, shift, bits, mask);
            this.addJump(operator === "===" ? fail : pass, Operation.Jump);
            return;
          }
        }
        if (value.kind === "constant" || value.kind === "field") {
          this.addWordComparison(operator, value, { kind: "constant", value: 0 }, pass, fail);
          return;
        }
        const last = this.getLast(Operation.BitAnd, value);
        if (last !== -1) {
          const [leftWord, rightWord] = [this.code[last + 2], this.code[last + 3]];
          this.code.length = last;
          const target = operator === "===" ? pass : fail;
          const load = this.getLast(Operation.Load, second);
          if (load === -1) {
            this.addJump(target, Operation.JumpNoBits, leftWord, rightWord);
          } else {
            const [table, index] = [this.code[load + 2], this.code[load + 3]];
            this.code.length = load;
            this.addJump(target, Operation.JumpNoTableBits, leftWord, table, index);
          }
          this.addJump(operator === "===" ? fail : pass, Operation.Jump);
          return;
        }
        this.addWordComparison(operator, value, { kind: "constant", value: 0 }, pass, fail);
        return;
      }
    }
    const first = this.getOperand(left, right);
    this.addWordComparison(operator, first, this.getValue(right), pass, fail);
  }

  addWordComparison(operator: string, left: Value, right: Value, pass: Label, fail: Label) {
    if (!this.isReachable) return;
    if (left.kind === "constant" && right.kind === "constant") {
      const isEquality = operator === "===" || operator === "!==";
      const isYes = isEquality
        ? (left.value === right.value) === (operator === "===")
        : isScalar(left.value) && isScalar(right.value)
          ? foldBinary(operator, Number(left.value), Number(right.value)) === true
          : undefined;
      if (isYes === undefined) throw new UnsupportedRule("comparison");
      this.addJump(isYes ? pass : fail, Operation.Jump);
      return;
    }
    if (
      (operator === "===" || operator === "!==") &&
      (left.kind === "state" ||
        right.kind === "state" ||
        (left.kind === "constant" && left.value === undefined) ||
        (right.kind === "constant" && right.value === undefined))
    ) {
      this.addJump(operator === "===" ? fail : pass, Operation.Jump);
      return;
    }
    if (this.isArray(left) && this.isArray(right)) {
      if (operator !== "===" && operator !== "!==") throw new UnsupportedRule("array order");
      const [target, other] = operator === "===" ? [pass, fail] : [fail, pass];
      const [first, second] = [this.getArray(left).register, this.getArray(right).register];
      this.addJump(other, Operation.JumpDifferentArray, first, second);
      this.addJump(target, Operation.Jump);
      return;
    }
    if (this.isArray(left) || this.isArray(right)) throw new UnsupportedRule("mixed types");
    if (this.isBoolean(left) !== this.isBoolean(right)) throw new UnsupportedRule("mixed types");
    if (left.kind === "unsigned" || right.kind === "unsigned") {
      const other = left.kind === "unsigned" ? right : left;
      const isBelow = other.kind === "constant" && isWord(other.value) && other.value >= 0;
      if (!isBelow) throw new UnsupportedRule("unsigned comparison");
    }
    const isUnsigned = left.kind === "unsigned" || right.kind === "unsigned";
    const less = isUnsigned ? Operation.JumpBelow : Operation.JumpLess;
    const atLeast = isUnsigned ? Operation.JumpNotBelow : Operation.JumpAtLeast;
    if (operator === "===" || operator === "!==") {
      const [target, other] = operator === "===" ? [pass, fail] : [fail, pass];
      const field = left.kind === "field" ? left : right.kind === "field" ? right : undefined;
      const constant =
        left.kind === "constant" ? left.value : right.kind === "constant" ? right.value : undefined;
      if (field !== undefined && isWord(constant)) {
        this.addJump(
          other,
          Operation.JumpFieldNotEqual,
          field.register,
          field.shift,
          field.mask,
          constant,
        );
      } else {
        const last = this.getLast(Operation.BitAnd, left);
        const [leftWord, rightWord] = [this.getBits(left), this.getBits(right)];
        if (last === -1) {
          this.addJump(other, Operation.JumpNotEqual, leftWord, rightWord);
        } else {
          const [value, mask] = [this.code[last + 2], this.code[last + 3]];
          this.code.length = last;
          this.addJump(other, Operation.JumpMaskNotEqual, value, mask, rightWord);
        }
      }
      this.addJump(target, Operation.Jump);
      return;
    }
    const leftWord = this.getBits(left);
    const rightWord = this.getBits(right);
    if (operator === "<") this.addJump(fail, atLeast, leftWord, rightWord);
    else if (operator === ">=") this.addJump(fail, less, leftWord, rightWord);
    else if (operator === ">") this.addJump(fail, atLeast, rightWord, leftWord);
    else this.addJump(fail, less, rightWord, leftWord);
    this.addJump(pass, Operation.Jump);
  }

  getOperand(left: RuleExpression, right: RuleExpression): Value {
    const value = this.getValue(left);
    if (value.kind !== "register" || !value.isVariable || getAssigned(right).size === 0) {
      return value;
    }
    return this.copy(value);
  }

  combine(operator: string, left: Value, right: Value): Value {
    if (
      left.kind === "constant" &&
      right.kind === "constant" &&
      isScalar(left.value) &&
      isScalar(right.value)
    ) {
      return {
        kind: "constant",
        value: foldBinary(operator, Number(left.value), Number(right.value)),
      };
    }
    if (operator === ">>>") return this.shiftUnsigned(left, right);
    if (operator === "&") {
      const field = this.getField(left, right) ?? this.getField(right, left);
      if (field !== undefined) return field;
    }
    if (operator === "|") {
      if (right.kind === "constant" && right.value === 0) return this.getSigned(left);
      const replaced = this.replace(left, right);
      if (replaced !== undefined) return replaced;
    }
    const operation = ARITHMETIC.get(operator);
    if (operation === undefined) throw new UnsupportedRule(operator);
    const isChecked =
      operation === Operation.Add ||
      operation === Operation.Subtract ||
      operation === Operation.Multiply;
    if (isChecked) {
      if (right.kind === "constant" && right.value === (operation === Operation.Multiply ? 1 : 0))
        return left;
      if (operation === Operation.Add && right.kind === "field") {
        const last = this.getLast(Operation.Multiply, left);
        const bits = 32 - Math.clz32(right.mask);
        if (last !== -1 && bits < 32 && right.mask === 2 ** bits - 1) {
          this.code[last] = Operation.MultiplyAddField;
          this.code[last + 4] = right.register;
          this.code[last + 5] = right.shift | (bits << 5);
          return left;
        }
      }
      return this.compute(operation, this.getNumber(left), this.getNumber(right));
    }
    return this.compute(operation, this.getBits(left), this.getBits(right));
  }

  getSigned(value: Value): Value {
    if (value.kind === "field") return value;
    return {
      kind: "register",
      register: this.getBits(value),
      isBoolean: false,
      isVariable: value.kind === "register" && value.isVariable,
    };
  }

  shiftUnsigned(left: Value, right: Value): Value {
    const shift = right.kind === "constant" ? Number(right.value) & 31 : undefined;
    if (shift === undefined) {
      const shifted = this.compute(
        Operation.ShiftRightUnsigned,
        this.getBits(left),
        this.getNumber(right),
      );
      return { kind: "unsigned", register: this.getInteger(shifted) };
    }
    if (shift === 0) {
      return left.kind === "field" ? left : { kind: "unsigned", register: this.getBits(left) };
    }
    const mask = 0xffff_ffff >>> shift;
    if (left.kind === "field") {
      return shift + left.shift < 32
        ? {
            kind: "field",
            register: left.register,
            shift: left.shift + shift,
            mask: left.mask >>> shift,
          }
        : { kind: "constant", value: 0 };
    }
    if (left.kind === "register" && left.isVariable) {
      return this.compute(Operation.Field, left.register, shift, mask);
    }
    return { kind: "field", register: this.getBits(left), shift, mask };
  }

  getField(value: Value, mask: Value): Value | undefined {
    if (mask.kind !== "constant" || typeof mask.value !== "number") return undefined;
    if (value.kind === "field") return { ...value, mask: value.mask & mask.value };
    if (value.kind === "unsigned") {
      const last = this.getLast(Operation.ShiftRightUnsigned, value);
      if (last === -1 || mask.value < 0) return undefined;
      this.code[last] = Operation.FieldAt;
      this.code[last + 4] = mask.value;
      return { kind: "register", register: value.register, isBoolean: false, isVariable: false };
    }
    if (value.kind === "register" && !value.isVariable && mask.value >= 0) {
      return { kind: "field", register: value.register, shift: 0, mask: mask.value };
    }
    return undefined;
  }

  replace(left: Value, right: Value): Value | undefined {
    if (right.kind !== "constant" || typeof right.value !== "number") return undefined;
    const last = this.getLast(Operation.BitAnd, left);
    if (last === -1) return undefined;
    this.code[last] = Operation.Replace;
    this.code[last + 4] = right.value | 0;
    return left;
  }

  getValue(expression: RuleExpression): Value {
    switch (expression.kind) {
      case "constant":
        return { kind: "constant", value: expression.value };
      case "name":
        return this.read(expression.name);
      case "array":
        return this.getNewArray(expression.items);
      case "function":
        return { kind: "function", definition: expression, scopes: [...this.scopes] };
      case "unary":
        return this.getUnary(expression);
      case "binary":
        return this.getBinary(expression);
      case "conditional": {
        const test = this.getTest(expression.test);
        if (test.isKnown) {
          const isYes = test.fail.jumps.length === 0;
          this.place(isYes ? test.pass : test.fail);
          return this.getValue(isYes ? expression.pass : expression.fail);
        }
        return this.merge([test.pass, expression.pass], [test.fail, expression.fail]);
      }
      case "assign":
        return this.assign(expression);
      case "member": {
        const object = this.getValue(expression.object);
        if (object.kind === "array" && expression.property === "length") {
          return this.compute(Operation.Length, object.register);
        }
        if (object.kind !== "constant") throw new UnsupportedRule(expression.property);
        const isFixed = Array.isArray(object.value) || ArrayBuffer.isView(object.value);
        if (
          !FIXED_TABLES.has(expression.property) &&
          !(isFixed && expression.property === "length")
        ) {
          throw new UnsupportedRule(expression.property);
        }
        const property: unknown = Reflect.get(Object(object.value), expression.property);
        return { kind: "constant", value: property };
      }
      case "index":
        return this.getItem(expression);
      case "call":
        return this.call(expression);
    }
  }

  getNewArray(expressions: RuleExpression[]): Value {
    const values = expressions.map((item) =>
      this.getOperand(item, { kind: "array", items: expressions }),
    );
    const shape: ArrayShape = {
      kind: "array",
      item: undefined,
      fields: values.map((value) => this.getItemShape(value)),
    };
    const array = this.createArray(shape);
    this.add(Operation.NewArray, array.register);
    for (const value of values) this.push(array, value);
    return array;
  }

  push(array: Value & { kind: "array" }, value: Value) {
    const register = this.getItemRegister(value);
    this.add(Operation.PushItem, array.register, register, this.getItemKind(value));
  }

  merge(...paths: [Label, RuleExpression][]): Value {
    const register = this.getRegister();
    const end = this.createLabel();
    const reference = this.getReference();
    let shape: ArrayShape | undefined;
    let isBoolean: boolean | undefined;
    for (const [label, expression] of paths) {
      this.place(label);
      this.branch(() => {
        if (!this.isReachable) return;
        const value = this.getValue(expression);
        if (!this.isReachable) return;
        if (this.isArray(value)) {
          const array = this.getArray(value);
          if (isBoolean !== undefined) throw new UnsupportedRule("mixed paths");
          shape = joinShapes(shape, array.shape);
          this.add(Operation.MoveArray, reference, array.register);
          this.addJump(end, Operation.Jump);
          return;
        }
        const isMixed = isBoolean !== undefined && isBoolean !== this.isBoolean(value);
        if (isMixed || shape !== undefined) throw new UnsupportedRule("mixed paths");
        isBoolean = this.isBoolean(value);
        this.add(Operation.Move, register, this.getInteger(value));
        this.addJump(end, Operation.Jump);
      });
    }
    this.place(end);
    if (shape !== undefined) {
      return { kind: "array", register: reference, shape, isVariable: false };
    }
    return { kind: "register", register, isBoolean: isBoolean ?? false, isVariable: false };
  }

  getUnary(expression: RuleExpression & { kind: "unary" }): Value {
    if (expression.operator === "!") return this.getTruth(expression);
    const operand = this.getValue(expression.operand);
    if (operand.kind === "constant" && typeof operand.value === "number") {
      const value = operand.value;
      return {
        kind: "constant",
        value: expression.operator === "~" ? ~value : expression.operator === "-" ? -value : value,
      };
    }
    if (expression.operator === "~") return this.compute(Operation.BitNot, this.getBits(operand));
    if (expression.operator === "-") {
      return this.compute(Operation.Subtract, this.getWord(0), this.getNumber(operand));
    }
    throw new UnsupportedRule(expression.operator);
  }

  getTruth(expression: RuleExpression): Value {
    const test = this.getTest(expression);
    if (test.isKnown) {
      const isYes = test.fail.jumps.length === 0;
      this.place(isYes ? test.pass : test.fail);
      return { kind: "constant", value: isYes };
    }
    return this.merge(
      [test.pass, { kind: "constant", value: true }],
      [test.fail, { kind: "constant", value: false }],
    );
  }

  getBinary(expression: RuleExpression & { kind: "binary" }): Value {
    const operator = expression.operator;
    const left = expression.left;
    const right = expression.right;
    if (COMPARISONS.has(operator)) return this.getTruth(expression);
    if (operator === ",") {
      this.evaluate(left);
      return this.getValue(right);
    }
    if (operator === "??") {
      const first = this.getValue(left);
      if (first.kind === "constant") {
        return first.value === undefined ? this.getValue(right) : first;
      }
      if (!this.isReachable) return first;
      const isDeopt =
        right.kind === "call" &&
        right.callee.kind === "member" &&
        right.callee.property === "deopt";
      if (!isDeopt) throw new UnsupportedRule("default value");
      if (first.kind === "array" || this.getLast(Operation.LoadItem, first) !== -1) return first;
      const load = this.getLast(Operation.Load, first);
      if (load === -1) throw new UnsupportedRule("checked value");
      this.code[load] = Operation.LoadChecked;
      return first;
    }
    if (operator === "&&" || operator === "||") {
      const first = this.getValue(left);
      if (first.kind === "constant") {
        return Boolean(first.value) === (operator === "&&") ? this.getValue(right) : first;
      }
      if (operator === "||") {
        const loaded = this.loadOrCall(first, right);
        if (loaded !== undefined) return loaded;
      }
      const register = this.getRegister();
      const end = this.createLabel();
      const isBoolean = this.isBoolean(first);
      this.add(Operation.Move, register, this.getInteger(first));
      this.addJump(
        end,
        operator === "&&" ? Operation.JumpEqual : Operation.JumpNotEqual,
        register,
        this.getWord(0),
      );
      this.branch(() => {
        const second = this.getValue(right);
        if (!this.isReachable) return;
        if (this.isBoolean(second) !== isBoolean) throw new UnsupportedRule("mixed operands");
        this.add(Operation.Move, register, this.getInteger(second));
      });
      this.place(end);
      return { kind: "register", register, isBoolean, isVariable: false };
    }
    const first = this.getOperand(left, right);
    return this.combine(operator, first, this.getValue(right));
  }

  loadOrCall(first: Value, right: RuleExpression): Value | undefined {
    const load = this.getLast(Operation.Load, first);
    if (load === -1 || right.kind !== "call") return undefined;
    const isSimple = (input: RuleExpression) => input.kind === "constant" || input.kind === "name";
    if (!right.inputs.every(isSimple)) return undefined;
    const value = this.getValue(right);
    const call = load + OP_STRIDE;
    if (this.code.length !== call + OP_STRIDE || this.code[call] !== Operation.Call) {
      throw new UnsupportedRule("table");
    }
    this.code[load] = Operation.LoadOrCall;
    this.code[load + 4] = this.code[call + 2];
    this.code.length = call;
    return value.kind === "register" ? { ...value, register: this.code[load + 1] } : undefined;
  }

  assign(expression: RuleExpression & { kind: "assign" }): Value {
    const target = expression.target;
    const operator = expression.operator;
    if (target.kind === "index") {
      if (target.object.kind === "name" && target.object.name === "S0") {
        const position = this.getValue(target.index);
        if (position.kind !== "constant") throw new UnsupportedRule("output");
        const output = this.getOperand(expression.value, expression);
        this.outputs[Number(position.value)] = output;
        return output;
      }
      const table = this.getValue(target.object);
      const index = this.getValue(target.index);
      if (table.kind === "array") {
        if (operator !== "") throw new UnsupportedRule("item assignment");
        return this.storeItem(table, index, this.getValue(expression.value));
      }
      if (table.kind !== "constant" || !(table.value instanceof Int32Array)) {
        throw new UnsupportedRule("store");
      }
      const input = this.getValue(expression.value);
      const value =
        operator === ""
          ? input
          : this.combine(
              operator,
              this.compute(Operation.Load, this.getTable(table.value), this.getNumber(index)),
              input,
            );
      this.add(
        Operation.Store,
        this.getTable(table.value),
        this.getNumber(index),
        this.getNumber(value),
      );
      return value;
    }
    if (target.kind !== "name") throw new UnsupportedRule("target");
    const variable = this.find(target.name);
    const value =
      operator === "" || operator === "??"
        ? this.getValue(expression.value)
        : this.combine(operator, this.read(target.name), this.getValue(expression.value));
    if (operator === "??") {
      variable.isLazy = true;
      return value;
    }
    this.write(variable, value.kind === "unsigned" ? this.getSigned(value) : value);
    return this.read(target.name);
  }

  storeItem(array: Value & { kind: "array" }, index: Value, value: Value) {
    const field = index.kind === "constant" ? array.shape.fields[Number(index.value)] : undefined;
    const shape = field ?? array.shape.item;
    const stored = this.getItemShape(value);
    const isKnown =
      shape !== undefined &&
      (shape.kind === "array" && stored.kind === "array"
        ? joinShapes(shape, stored) === shape
        : shape.kind === stored.kind);
    if (!isKnown) throw new UnsupportedRule("stored item");
    this.add(
      Operation.StoreItem,
      array.register,
      this.getNumber(index),
      this.getItemRegister(value),
      this.getItemKind(value),
    );
    return value;
  }

  getTable(table: Int32Array | Uint8Array) {
    const known = this.tables.indexOf(table);
    return known === -1 ? this.tables.push(table) - 1 : known;
  }

  getShaped(shape: RuleShape | undefined, register: number): Value {
    if (shape === undefined || shape.kind === "mixed") throw new UnsupportedRule("mixed value");
    return shape.kind === "array"
      ? { kind: "array", register, shape, isVariable: false }
      : { kind: "register", register, isBoolean: shape.kind === "boolean", isVariable: false };
  }

  loadItem(object: Value & { kind: "array" }, index: Value, shape: RuleShape | undefined): Value {
    const position = this.getNumber(index);
    if (shape?.kind !== "array") {
      const register = this.getRegister();
      const item = this.getShaped(shape, register);
      this.add(Operation.LoadItem, register, object.register, position);
      return item;
    }
    const item = this.createArray(shape);
    this.add(Operation.LoadArray, item.register, object.register, position);
    return item;
  }

  getItem(expression: RuleExpression & { kind: "index" }): Value {
    const object = this.getValue(expression.object);
    const index = this.getValue(expression.index);
    if (object.kind === "state") {
      if (index.kind !== "constant" || typeof index.value !== "number") {
        throw new UnsupportedRule("state index");
      }
      const shape = this.scope.shapes[index.value];
      return this.getShaped(shape, object.start + index.value);
    }
    if (object.kind === "array") {
      const fields = object.shape.fields;
      const shape =
        index.kind === "constant" ? (fields[Number(index.value)] ?? object.shape.item) : undefined;
      return this.loadItem(object, index, shape ?? object.shape.item);
    }
    if (object.kind !== "constant") throw new UnsupportedRule("index");
    if (object.value instanceof Uint8Array) {
      const bytes = object.value;
      if (index.kind === "constant") return { kind: "constant", value: bytes[Number(index.value)] };
      return this.compute(Operation.Load, this.getTable(bytes), this.getNumber(index));
    }
    if (object.value instanceof Int32Array) {
      return this.compute(Operation.Load, this.getTable(object.value), this.getNumber(index));
    }
    if (!Array.isArray(object.value)) throw new UnsupportedRule("indexed object");
    if (index.kind === "constant") {
      const item: unknown = object.value[Number(index.value)];
      return { kind: "constant", value: item };
    }
    const items: unknown[] = object.value;
    if (!items.every(isWord)) {
      const array = this.getArray(object);
      return this.loadItem(array, index, array.shape.item);
    }
    return this.compute(
      Operation.Load,
      this.getTable(new Int32Array(items)),
      this.getNumber(index),
    );
  }

  call(expression: RuleExpression & { kind: "call" }): Value {
    const callee = expression.callee;
    const inputs = expression.inputs;
    if (callee.kind === "name" && callee.name === "emit" && this.scope.isStateEmitted === true) {
      this.emitState(inputs);
      return { kind: "constant", value: undefined };
    }
    if (callee.kind === "name" && callee.name === "emit") {
      const registers = inputs
        .slice(0, this.scope.shapes.length)
        .map((input) => this.getInteger(this.getValue(input)));
      this.add(Operation.Emit, this.emits.length);
      this.emits.push(...registers);
      return { kind: "constant", value: undefined };
    }
    const definition = this.getCallee(expression);
    if (definition !== undefined) {
      const register = this.getRegister();
      const end = this.createLabel();
      const reference = this.getReference();
      const exit: Exit = {
        pass: end,
        fail: end,
        end,
        register,
        reference,
        shape: undefined,
        isBoolean: undefined,
      };
      this.callFunction(definition, inputs, exit);
      this.place(end);
      if (exit.shape !== undefined) {
        return { kind: "array", register: reference, shape: exit.shape, isVariable: false };
      }
      return { kind: "register", register, isBoolean: exit.isBoolean ?? false, isVariable: false };
    }
    if (callee.kind !== "member") throw new UnsupportedRule("callee");
    if (callee.object.kind === "name" && callee.object.name === "F") {
      return this.extendHash(callee.property, inputs);
    }
    const target = this.getValue(callee.object);
    if (target.kind === "array" || (target.kind === "constant" && Array.isArray(target.value))) {
      return this.callArray(this.getArray(target), callee.property, inputs);
    }
    if (target.kind !== "constant") throw new UnsupportedRule(callee.property);
    if (target.value === Math) {
      if (callee.property !== "clz32") throw new UnsupportedRule(callee.property);
      return this.compute(Operation.CountLeadingZeros, this.getBits(this.getValue(inputs[0])));
    }
    return this.callHelper(Object(target.value), callee.property, inputs);
  }

  emitState(inputs: RuleExpression[]) {
    const isWhole = inputs[0].kind === "name" && inputs[0].name === "S0";
    const outputs = isWhole
      ? this.outputs
      : inputs.slice(0, -1).map((input) => this.getOperand(input, inputs[inputs.length - 1]));
    const entries = this.scope.shapes.map((shape, index) => {
      const value = outputs[index];
      if (value === undefined) throw new UnsupportedRule("missing output");
      if (value.kind === "constant" && value.value === undefined) {
        throw new UnsupportedRule("undefined output");
      }
      const kind = this.getItemKind(value);
      const isExpected =
        shape.kind === "array"
          ? kind === ItemKind.Array
          : kind === (shape.kind === "boolean" ? ItemKind.Boolean : ItemKind.Number);
      if (!isExpected || shape.kind === "mixed") throw new UnsupportedRule("output kind");
      return [this.getItemRegister(value), kind];
    });
    const unchanged = this.getInteger(this.getTruth(inputs[inputs.length - 1]));
    this.add(Operation.EmitState, this.emits.length, unchanged);
    this.emits.push(...entries.flat());
  }

  callArray(
    array: Value & { kind: "array" },
    method: string,
    expressions: RuleExpression[],
  ): Value {
    if (method === "slice" && expressions.length === 0) {
      const copy = this.createArray(array.shape);
      this.add(Operation.CopyArray, copy.register, array.register);
      return copy;
    }
    if (method === "push" && expressions.length === 1) {
      const value = this.getValue(expressions[0]);
      const shape = this.getItemShape(value);
      if (array.shape.fields.length > 0) throw new UnsupportedRule("push to a tuple");
      if (array.shape.item === undefined) array.shape.item = shape;
      else if (!isSameShape(array.shape.item, shape)) throw new UnsupportedRule("pushed item");
      this.push(array, value);
      return { kind: "constant", value: undefined };
    }
    throw new UnsupportedRule(method);
  }

  callArrayHelper(method: string, values: Value[]): Value | undefined {
    if (method !== "append" && method !== "tail" && method !== "setAt") return undefined;
    const source = this.getArray(values[0]);
    if (method === "tail") {
      const rest = this.createArray(source.shape);
      this.add(Operation.TailArray, rest.register, source.register);
      return rest;
    }
    const value = values[values.length - 1];
    const stored = this.getItemShape(value);
    const index = values[1];
    const field =
      method === "setAt" && index.kind === "constant"
        ? source.shape.fields[Number(index.value)]
        : undefined;
    const known = field ?? source.shape.item;
    const isEmpty = method === "append" && isUnknownShape(source.shape);
    const isKnown = known !== undefined && (known === stored || isSameShape(known, stored));
    if (!isEmpty && !isKnown) throw new UnsupportedRule("replaced item");
    const shape: ArrayShape = isEmpty ? { kind: "array", item: stored, fields: [] } : source.shape;
    const result = this.createArray(shape);
    const register = this.getItemRegister(value);
    const kind = this.getItemKind(value);
    if (method === "append") {
      this.add(Operation.AppendItem, result.register, source.register, register, kind);
    } else {
      const position = this.getNumber(index);
      this.add(Operation.SetItem, result.register, source.register, position, register, kind);
    }
    return result;
  }

  getPinned(name: string) {
    const variable = this.find(name);
    if (variable.register === -1) this.restartWith(variable.node);
    return variable.register;
  }

  extendHash(step: string, inputs: RuleExpression[]): Value {
    const high = this.getPinned("h");
    const low = this.getPinned("l");
    const getTable = (input: RuleExpression) => {
      const table = this.getValue(input);
      if (table.kind !== "constant" || !(table.value instanceof Int32Array)) {
        throw new UnsupportedRule(step);
      }
      return this.getTable(table.value);
    };
    switch (step) {
      case "byte":
        this.add(Operation.HashByte, high, low, this.getBits(this.getValue(inputs[0])));
        break;
      case "word":
        this.add(Operation.HashWord, high, low, this.getBits(this.getValue(inputs[0])));
        break;
      case "run":
        this.add(Operation.HashRun, high, low, this.getNumber(this.getValue(inputs[0])));
        break;
      case "scalar": {
        const table = getTable(inputs[0]);
        this.add(Operation.HashScalar, high, low, table, this.getNumber(this.getValue(inputs[1])));
        break;
      }
      case "terms":
        this.add(Operation.HashTerms, high, low, getTable(inputs[0]), getTable(inputs[1]));
        break;
      case "records": {
        const pool = this.getValue(inputs[0]);
        if (pool.kind !== "constant" || !(pool.value instanceof RecPool))
          throw new UnsupportedRule(step);
        const value = this.getNumber(this.getValue(inputs[1]));
        this.add(Operation.HashRecords, high, low, this.pools.push(pool.value) - 1, value);
        break;
      }
      default:
        throw new UnsupportedRule(step);
    }
    return { kind: "constant", value: undefined };
  }

  callHelper(target: object, method: string, expressions: RuleExpression[]): Value {
    const isHelpers = target === this.scope.constants.H;
    if (isHelpers && THROWING_HELPERS.has(method)) {
      this.add(Operation.Call, 0, this.calls.length);
      this.calls.push({ target, method, inputs: [] });
      this.isReachable = false;
      return { kind: "constant", value: 0 };
    }
    if (
      !(isHelpers ? PURE_HELPERS : RECORD_HELPERS).has(method) &&
      !(isHelpers && ARRAY_HELPERS.has(method))
    )
      throw new UnsupportedRule(method);
    const values = expressions.map((input) => this.getValue(input));
    const array = isHelpers ? this.callArrayHelper(method, values) : undefined;
    if (array !== undefined) return array;
    if (isHelpers && values.every((value) => value.kind === "constant")) {
      const known = this.callNow(target, method, values);
      if (known !== undefined) return known;
    }
    const operation = isHelpers ? CHECKED_HELPERS.get(method) : undefined;
    if (operation !== undefined) {
      return this.compute(operation, this.getNumber(values[0]), this.getNumber(values[1]));
    }
    const inputs = values.map((value) =>
      value.kind === "array"
        ? { reference: value.register }
        : value.kind === "constant" && (this.isBoolean(value) || !isWord(value.value))
          ? { value: value.value }
          : this.getHelperInput(value),
    );
    const register = this.getRegister();
    this.add(Operation.Call, register, this.calls.length);
    this.calls.push({ target, method, inputs });
    return {
      kind: "register",
      register,
      isBoolean: BOOLEAN_HELPERS.has(method),
      isVariable: false,
    };
  }

  getHelperInput(value: Value) {
    if (this.isBoolean(value)) throw new UnsupportedRule("boolean input");
    return this.getInteger(value);
  }

  callNow(target: object, method: string, values: Value[]): Value | undefined {
    const inputs = values.map((value) => (value.kind === "constant" ? value.value : undefined));
    try {
      const helper: (...values: unknown[]) => unknown = Reflect.get(target, method);
      const value = helper(...inputs);
      return isScalar(value) ? { kind: "constant", value } : undefined;
    } catch {
      return undefined;
    }
  }
}

export const compileRule = (source: string, scope: RuleScope): RuleProgram =>
  new RuleCompiler(scope, parseRule(source)).compile();
