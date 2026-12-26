import { parseRule, UnsupportedRule, type RuleExpression, type RuleStatement } from "./rule-syntax";

export const OP_STRIDE = 6;

// Bun and V8 build a jump table only if the cases of a switch are literals. Each conditional jump
// is next to its opposite: an odd one and the even one after it.
export const enum Op {
  Jump = 0,
  JumpEqual = 1,
  JumpNotEqual = 2,
  JumpLess = 3,
  JumpAtLeast = 4,
  JumpBelow = 5,
  JumpNotBelow = 6,
  JumpFieldEqual = 7,
  JumpFieldNotEqual = 8,
  JumpNoBits = 9,
  JumpAnyBits = 10,
  JumpMaskEqual = 11,
  JumpMaskNotEqual = 12,
  JumpNoTableBits = 13,
  JumpAnyTableBits = 14,
  Move = 15,
  And = 16,
  Or = 17,
  Xor = 18,
  Add = 19,
  Subtract = 20,
  Multiply = 21,
  ShiftLeft = 22,
  ShiftRight = 23,
  ShiftRightUnsigned = 24,
  Not = 25,
  Field = 26,
  FieldAt = 27,
  Replace = 28,
  Load = 29,
  LoadOrCall = 30,
  Store = 31,
  Call = 32,
  Emit = 33,
  Return = 34,
}

export interface RuleCall {
  target: object;
  method: string;
  /** Registers are numbers. Other inputs are passed as they are. */
  inputs: (number | { value: unknown })[];
}

export interface RuleProgram {
  code: number[];
  registers: number[];
  tables: Int32Array[];
  calls: RuleCall[];
  emits: number[];
}

export interface RuleScope {
  /** Objects that the rule reads by name, such as its constants. */
  constants: Record<string, unknown>;
  /** Names that hold a state. The words of the first start at register 0. */
  states: string[];
  areWordsBooleans: boolean[];
}

type Value =
  | { kind: "constant"; value: unknown }
  | { kind: "register"; register: number; isBoolean: boolean; isVariable: boolean }
  | { kind: "unsigned"; register: number }
  | { kind: "field"; register: number; shift: number; mask: number }
  | { kind: "state"; start: number }
  | { kind: "function"; definition: RuleExpression & { kind: "function" }; scopes: Scope[] };

type Scope = Map<string, Variable>;

interface Variable {
  node: object;
  value: Value | undefined;
  isStale: boolean;
  /** Set if the variable keeps one register, because its value depends on the path. */
  register: number;
  isBoolean: boolean | undefined;
}

interface Label {
  position: number;
  jumps: number[];
}

interface Exit {
  yes: Label;
  no: Label;
  end: Label;
  /** -1 if the function is a condition, which jumps instead of returning a value. */
  register: number;
  isBoolean: boolean | undefined;
}

interface Loop {
  exit: Label;
  next: Label;
}

const MAXIMUM_CODE = 1 << 17;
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
  "index",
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
]);
const RECORD_HELPERS = new Set(["bit2", "bit3", "has2", "has3", "maskOf2", "maskOf3", "rankMask"]);
const THROWING_HELPERS = new Set(["deopt", "fnWide"]);
const BOOLEAN_HELPERS = new Set([
  "has",
  "has2",
  "has3",
  "isInInterval",
  "packGetBool",
  "allPackedInMask",
]);
const ARITHMETIC = new Map([
  ["+", Op.Add],
  ["-", Op.Subtract],
  ["*", Op.Multiply],
  ["&", Op.And],
  ["|", Op.Or],
  ["^", Op.Xor],
  ["<<", Op.ShiftLeft],
  [">>", Op.ShiftRight],
]);
const CHECKED_HELPERS = new Map([
  ["add", Op.Add],
  ["subtract", Op.Subtract],
  ["multiply", Op.Multiply],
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

const addAssigned = (node: unknown, names: Set<string>) => {
  if (typeof node !== "object" || node === null) return;
  if (Array.isArray(node)) {
    for (const item of node) addAssigned(item, names);
    return;
  }
  const { kind, target } = node as { kind?: string; target?: RuleExpression };
  if (kind === "assign" && target?.kind === "name") names.add(target.name);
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
      return hasLoopExit(statement.yes) || hasLoopExit(statement.no);
  }
  return false;
};

class Restart extends Error {}

const isJump = (op: Op) => op <= Op.JumpAnyTableBits;

/** Removes jumps to jumps, jumps over jumps, and code that nothing reaches. */
const simplifyJumps = (source: number[]) => {
  let code = source;
  for (;;) {
    const { length } = code;
    const targets = new Set<number>();
    for (let at = 0; at < length; at += OP_STRIDE) {
      if (!isJump(code[at])) continue;
      let target = code[at + 5];
      for (let step = 0; step < 100 && code[target] === Op.Jump; step++) target = code[target + 5];
      code[at + 5] = target;
      targets.add(target);
    }
    const isKept = new Uint8Array(length);
    let isReached = true;
    for (let at = 0; at < length; at += OP_STRIDE) {
      isReached ||= targets.has(at);
      if (!isReached) continue;
      const next = at + OP_STRIDE;
      const op: Op = code[at];
      if (isJump(op) && code[at + 5] === next) continue;
      isKept[at] = 1;
      const isOverJump =
        isJump(op) &&
        op !== Op.Jump &&
        code[next] === Op.Jump &&
        code[at + 5] === next + OP_STRIDE &&
        !targets.has(next);
      if (isOverJump) {
        code[at] = op % 2 === 1 ? op + 1 : op - 1;
        code[at + 5] = code[next + 5];
        at = next;
      }
      isReached = op !== Op.Jump && op !== Op.Return;
    }
    const positions = new Int32Array(length + OP_STRIDE);
    let size = 0;
    for (let at = 0; at < length; at += OP_STRIDE) {
      positions[at] = size;
      if (isKept[at] === 1) size += OP_STRIDE;
    }
    if (size === length) return code;
    const result: number[] = [];
    for (let at = 0; at < length; at += OP_STRIDE) {
      if (isKept[at] === 0) continue;
      const target = isJump(code[at]) ? positions[code[at + 5]] : code[at + 5];
      result.push(...code.slice(at, at + 5), target);
    }
    code = result;
  }
};

class RuleCompiler {
  readonly scope: RuleScope;
  readonly statements: RuleStatement[];
  /** Variables that keep one register, and loops that stay loops. */
  readonly dynamic: Set<object>;
  code: number[];
  registers: number[];
  words: Map<number, number>;
  tables: Int32Array[];
  calls: RuleCall[];
  emits: number[];
  scopes: Scope[];
  assigned: Variable[];
  exits: Exit[];
  loops: Loop[];
  isReachable: boolean;
  /** The position of the last label. */
  placed: number;
  /** Registers that a variable names, so an instruction that sets one has to stay. */
  named: Set<number>;

  constructor(scope: RuleScope, statements: RuleStatement[]) {
    this.scope = scope;
    this.statements = statements;
    this.dynamic = new Set();
    this.code = [];
    this.registers = [];
    this.words = new Map();
    this.tables = [];
    this.calls = [];
    this.emits = [];
    this.scopes = [];
    this.assigned = [];
    this.exits = [];
    this.loops = [];
    this.isReachable = true;
    this.placed = -1;
    this.named = new Set();
  }

  compile(): RuleProgram {
    for (let restart = 0; restart < MAXIMUM_RESTARTS; restart++) {
      try {
        this.start();
        this.compileStatements(this.statements);
        this.add(Op.Return, this.getWord(1));
        return {
          code: simplifyJumps(this.code),
          registers: this.registers,
          tables: this.tables,
          calls: this.calls,
          emits: this.emits,
        };
      } catch (error) {
        if (!(error instanceof Restart)) throw error;
      }
    }
    throw new UnsupportedRule("restarts");
  }

  start() {
    const width = this.scope.areWordsBooleans.length;
    this.code = [];
    this.registers = Array.from({ length: width * this.scope.states.length }, () => 0);
    this.words = new Map();
    this.tables = [];
    this.calls = [];
    this.emits = [];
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
    return { node, value, isStale: false, register: -1, isBoolean: undefined };
  }

  declare(node: object): Variable {
    const variable = this.createVariable(node, undefined);
    if (this.dynamic.has(node)) variable.register = this.getRegister();
    return variable;
  }

  getRegister() {
    this.registers.push(0);
    return this.registers.length - 1;
  }

  getWord(value: number) {
    const known = this.words.get(value);
    if (known !== undefined) return known;
    const register = this.getRegister();
    this.registers[register] = value;
    this.words.set(value, register);
    return register;
  }

  add(op: number, a = 0, b = 0, c = 0, d = 0, e = 0) {
    if (!this.isReachable) return -1;
    if (this.code.length > MAXIMUM_CODE) throw new UnsupportedRule("size");
    this.code.push(op, a, b, c, d, e);
    return this.code.length - OP_STRIDE;
  }

  addJump(label: Label, op: number, a = 0, b = 0, c = 0, d = 0) {
    const at = this.add(op, a, b, c, d, label.position);
    if (at !== -1 && label.position === -1) label.jumps.push(at);
    if (op === Op.Jump) this.isReachable = false;
  }

  createLabel(): Label {
    return { position: -1, jumps: [] };
  }

  place(label: Label) {
    if (label.jumps.length > 0) this.isReachable = true;
    const last = this.code.length - OP_STRIDE;
    if (
      this.placed !== last + OP_STRIDE &&
      this.code[last] === Op.Jump &&
      label.jumps.at(-1) === last
    ) {
      label.jumps.pop();
      this.code.length = last;
    }
    label.position = this.code.length;
    this.placed = label.position;
    for (const jump of label.jumps) this.code[jump + OP_STRIDE - 1] = label.position;
  }

  /** The last instruction if it computes this unnamed value and no jump lands after it. */
  getLast(op: Op, value: Value) {
    const last = this.code.length - OP_STRIDE;
    const isLast =
      this.isReachable &&
      last >= 0 &&
      this.placed !== last + OP_STRIDE &&
      (value.kind === "register" || value.kind === "unsigned") &&
      !this.named.has(value.register) &&
      this.code[last] === op &&
      this.code[last + 1] === value.register;
    return isLast ? last : -1;
  }

  compute(op: number, a: number, b = 0, c = 0, d = 0): Value {
    const register = this.getRegister();
    this.add(op, register, a, b, c, d);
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
    if (variable.register !== -1) {
      return {
        kind: "register",
        register: variable.register,
        isBoolean: variable.isBoolean ?? false,
        isVariable: true,
      };
    }
    if (variable.isStale) this.restartWith(variable.node);
    return variable.value ?? { kind: "constant", value: undefined };
  }

  write(variable: Variable, value: Value) {
    if (value.kind === "register" || value.kind === "unsigned") this.named.add(value.register);
    if (variable.register === -1) {
      variable.value = value.kind === "register" && value.isVariable ? this.copy(value) : value;
      variable.isStale = false;
      this.assigned.push(variable);
      return;
    }
    const isBoolean = this.isBoolean(value);
    if (variable.isBoolean !== undefined && variable.isBoolean !== isBoolean) {
      throw new UnsupportedRule("mixed variable");
    }
    variable.isBoolean = isBoolean;
    this.add(Op.Move, variable.register, this.getInteger(value));
  }

  copy(value: Value & { kind: "register" }): Value {
    const register = this.getRegister();
    this.add(Op.Move, register, value.register);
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
        return this.getInteger(this.compute(Op.Field, value.register, value.shift, value.mask));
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

  /** Runs code that only some paths reach, so what it assigns is unknown afterwards. */
  branch(run: () => void) {
    const outer = this.assigned;
    this.assigned = [];
    run();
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
        const { yes, no, isKnown } = this.getTest(statement.test);
        const end = this.createLabel();
        const run = (body: RuleStatement) =>
          isKnown ? this.compileStatement(body) : this.branch(() => this.compileStatement(body));
        this.place(yes);
        if (this.isReachable) run(statement.yes);
        if (statement.no !== undefined) this.addJump(end, Op.Jump);
        this.place(no);
        if (statement.no !== undefined && this.isReachable) run(statement.no);
        this.place(end);
        return;
      }
      case "for":
        this.compileFor(statement);
        return;
      case "return":
        this.compileReturn(statement.value);
        return;
      case "break":
      case "continue": {
        const loop = this.loops[this.loops.length - 1];
        this.addJump(statement.kind === "break" ? loop.exit : loop.next, Op.Jump);
        return;
      }
    }
  }

  /** Jumps for a test. `isKnown` is set if only one of its labels can be reached. */
  getTest(test: RuleExpression) {
    const yes = this.createLabel();
    const no = this.createLabel();
    this.addCondition(test, yes, no);
    return { yes, no, isKnown: yes.jumps.length === 0 || no.jumps.length === 0 };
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
        const { yes, no, isKnown } = this.getTest(statement.test);
        if (!isKnown) this.restartWith(statement);
        this.place(yes);
        if (!this.isReachable) {
          this.place(no);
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
        const { yes, no } = this.getTest(statement.test);
        this.place(yes);
        exit.jumps.push(...no.jumps);
      }
      this.loops.push({ exit, next });
      this.compileStatement(statement.body);
      this.loops.pop();
      this.place(next);
      if (statement.step !== undefined) this.evaluate(statement.step);
      this.addJump(start, Op.Jump);
    });
    this.place(exit);
  }

  compileReturn(value: RuleExpression | undefined) {
    const exit = this.exits[this.exits.length - 1];
    if (value === undefined) throw new UnsupportedRule("empty return");
    if (exit === undefined) {
      this.add(Op.Return, this.getInteger(this.getValue(value)));
      this.isReachable = false;
      return;
    }
    if (exit.register === -1) {
      this.addCondition(value, exit.yes, exit.no);
      return;
    }
    const result = this.getValue(value);
    const isBoolean = this.isBoolean(result);
    if (exit.isBoolean !== undefined && exit.isBoolean !== isBoolean) {
      throw new UnsupportedRule("mixed return");
    }
    exit.isBoolean = isBoolean;
    this.add(Op.Move, exit.register, this.getInteger(result));
    this.addJump(exit.end, Op.Jump);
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
    if (this.isReachable) throw new UnsupportedRule("missing return");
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

  addCondition(expression: RuleExpression, yes: Label, no: Label) {
    if (!this.isReachable) return;
    if (expression.kind === "unary" && expression.operator === "!") {
      this.addCondition(expression.operand, no, yes);
      return;
    }
    if (expression.kind === "binary") {
      const { operator, left, right } = expression;
      if (operator === "&&" || operator === "||") {
        const rest = this.createLabel();
        if (operator === "&&") this.addCondition(left, rest, no);
        else this.addCondition(left, yes, rest);
        this.place(rest);
        if (this.isReachable) this.branch(() => this.addCondition(right, yes, no));
        return;
      }
      if (COMPARISONS.has(operator)) {
        this.addComparison(operator, left, right, yes, no);
        return;
      }
    }
    if (expression.kind === "assign" && expression.operator === "??") {
      this.addCondition(expression.value, yes, no);
      return;
    }
    if (expression.kind === "conditional") {
      const test = this.getTest(expression.test);
      this.place(test.yes);
      if (this.isReachable) this.branch(() => this.addCondition(expression.yes, yes, no));
      this.place(test.no);
      if (this.isReachable) this.branch(() => this.addCondition(expression.no, yes, no));
      return;
    }
    const callee = this.getCallee(expression);
    if (callee !== undefined && expression.kind === "call") {
      const end = this.createLabel();
      this.callFunction(callee, expression.inputs, {
        yes,
        no,
        end,
        register: -1,
        isBoolean: undefined,
      });
      return;
    }
    const value = this.getValue(expression);
    if (!this.isReachable) return;
    if (value.kind === "constant") {
      this.addJump(value.value ? yes : no, Op.Jump);
      return;
    }
    if (value.kind === "field") {
      this.addJump(no, Op.JumpFieldEqual, value.register, value.shift, value.mask, 0);
    } else {
      this.addJump(no, Op.JumpEqual, this.getBits(value), this.getWord(0));
    }
    this.addJump(yes, Op.Jump);
  }

  /** The two registers of `(a & b)`, to test its bits without storing them. */
  getMasked(expression: RuleExpression): [Value, Value] | undefined {
    if (expression.kind !== "binary" || expression.operator !== "&") return undefined;
    const left = this.getOperand(expression.left, expression.right);
    return [left, this.getValue(expression.right)];
  }

  addComparison(
    operator: string,
    left: RuleExpression,
    right: RuleExpression,
    yes: Label,
    no: Label,
  ) {
    if (
      (operator === "===" || operator === "!==") &&
      right.kind === "constant" &&
      right.value === 0
    ) {
      const masked = this.getMasked(left);
      if (masked !== undefined) {
        const [first, second] = masked;
        const value = this.combine("&", first, second);
        if (value.kind === "constant" || value.kind === "field") {
          this.addWordComparison(operator, value, { kind: "constant", value: 0 }, yes, no);
          return;
        }
        const last = this.getLast(Op.And, value);
        if (last !== -1) {
          const [a, b] = [this.code[last + 2], this.code[last + 3]];
          this.code.length = last;
          const target = operator === "===" ? yes : no;
          const load = this.getLast(Op.Load, second);
          if (load === -1) {
            this.addJump(target, Op.JumpNoBits, a, b);
          } else {
            const [table, index] = [this.code[load + 2], this.code[load + 3]];
            this.code.length = load;
            this.addJump(target, Op.JumpNoTableBits, a, table, index);
          }
          this.addJump(operator === "===" ? no : yes, Op.Jump);
          return;
        }
        this.addWordComparison(operator, value, { kind: "constant", value: 0 }, yes, no);
        return;
      }
    }
    const first = this.getOperand(left, right);
    this.addWordComparison(operator, first, this.getValue(right), yes, no);
  }

  addWordComparison(operator: string, left: Value, right: Value, yes: Label, no: Label) {
    if (!this.isReachable) return;
    if (left.kind === "constant" && right.kind === "constant") {
      const isEquality = operator === "===" || operator === "!==";
      const isYes = isEquality
        ? (left.value === right.value) === (operator === "===")
        : isScalar(left.value) && isScalar(right.value)
          ? foldBinary(operator, Number(left.value), Number(right.value)) === true
          : undefined;
      if (isYes === undefined) throw new UnsupportedRule("comparison");
      this.addJump(isYes ? yes : no, Op.Jump);
      return;
    }
    if (
      (operator === "===" || operator === "!==") &&
      (left.kind === "state" ||
        right.kind === "state" ||
        (left.kind === "constant" && left.value === undefined) ||
        (right.kind === "constant" && right.value === undefined))
    ) {
      this.addJump(operator === "===" ? no : yes, Op.Jump);
      return;
    }
    if (this.isBoolean(left) !== this.isBoolean(right)) throw new UnsupportedRule("mixed types");
    if (left.kind === "unsigned" || right.kind === "unsigned") {
      const other = left.kind === "unsigned" ? right : left;
      const isBelow = other.kind === "constant" && isWord(other.value) && other.value >= 0;
      if (!isBelow) throw new UnsupportedRule("unsigned comparison");
    }
    const isUnsigned = left.kind === "unsigned" || right.kind === "unsigned";
    const less = isUnsigned ? Op.JumpBelow : Op.JumpLess;
    const atLeast = isUnsigned ? Op.JumpNotBelow : Op.JumpAtLeast;
    if (operator === "===" || operator === "!==") {
      const [target, other] = operator === "===" ? [yes, no] : [no, yes];
      const field = left.kind === "field" ? left : right.kind === "field" ? right : undefined;
      const constant =
        left.kind === "constant" ? left.value : right.kind === "constant" ? right.value : undefined;
      if (field !== undefined && isWord(constant)) {
        this.addJump(
          other,
          Op.JumpFieldNotEqual,
          field.register,
          field.shift,
          field.mask,
          constant,
        );
      } else {
        const last = this.getLast(Op.And, left);
        const [a, b] = [this.getBits(left), this.getBits(right)];
        if (last === -1) {
          this.addJump(other, Op.JumpNotEqual, a, b);
        } else {
          const [value, mask] = [this.code[last + 2], this.code[last + 3]];
          this.code.length = last;
          this.addJump(other, Op.JumpMaskNotEqual, value, mask, b);
        }
      }
      this.addJump(target, Op.Jump);
      return;
    }
    const a = this.getBits(left);
    const b = this.getBits(right);
    if (operator === "<") this.addJump(no, atLeast, a, b);
    else if (operator === ">=") this.addJump(no, less, a, b);
    else if (operator === ">") this.addJump(no, atLeast, b, a);
    else this.addJump(no, less, b, a);
    this.addJump(yes, Op.Jump);
  }

  /** The value of a left operand, copied if the right one assigns to its variable. */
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
    const op = ARITHMETIC.get(operator);
    if (op === undefined) throw new UnsupportedRule(operator);
    const isChecked = op === Op.Add || op === Op.Subtract || op === Op.Multiply;
    if (isChecked) {
      if (right.kind === "constant" && right.value === (op === Op.Multiply ? 1 : 0)) return left;
      return this.compute(op, this.getNumber(left), this.getNumber(right));
    }
    return this.compute(op, this.getBits(left), this.getBits(right));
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
        Op.ShiftRightUnsigned,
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
      return this.compute(Op.Field, left.register, shift, mask);
    }
    return { kind: "field", register: this.getBits(left), shift, mask };
  }

  getField(value: Value, mask: Value): Value | undefined {
    if (mask.kind !== "constant" || typeof mask.value !== "number") return undefined;
    if (value.kind === "field") return { ...value, mask: value.mask & mask.value };
    if (value.kind === "unsigned") {
      const last = this.getLast(Op.ShiftRightUnsigned, value);
      if (last === -1 || mask.value < 0) return undefined;
      this.code[last] = Op.FieldAt;
      this.code[last + 4] = mask.value;
      return { kind: "register", register: value.register, isBoolean: false, isVariable: false };
    }
    if (value.kind === "register" && !value.isVariable && mask.value >= 0) {
      return { kind: "field", register: value.register, shift: 0, mask: mask.value };
    }
    return undefined;
  }

  /** `(a & kept) | set` in one step, if the code just computed `a & kept`. */
  replace(left: Value, right: Value): Value | undefined {
    if (right.kind !== "constant" || typeof right.value !== "number") return undefined;
    const last = this.getLast(Op.And, left);
    if (last === -1) return undefined;
    this.code[last] = Op.Replace;
    this.code[last + 4] = right.value | 0;
    return left;
  }

  getValue(expression: RuleExpression): Value {
    switch (expression.kind) {
      case "constant":
        return { kind: "constant", value: expression.value };
      case "name":
        return this.read(expression.name);
      case "function":
        return { kind: "function", definition: expression, scopes: [...this.scopes] };
      case "unary":
        return this.getUnary(expression);
      case "binary":
        return this.getBinary(expression);
      case "conditional": {
        const test = this.getTest(expression.test);
        if (test.isKnown) {
          const isYes = test.no.jumps.length === 0;
          this.place(isYes ? test.yes : test.no);
          return this.getValue(isYes ? expression.yes : expression.no);
        }
        return this.merge([test.yes, expression.yes], [test.no, expression.no]);
      }
      case "assign":
        return this.assign(expression);
      case "member": {
        const object = this.getValue(expression.object);
        if (object.kind !== "constant") throw new UnsupportedRule(expression.property);
        return {
          kind: "constant",
          value: Reflect.get(Object(object.value), expression.property) as unknown,
        };
      }
      case "index":
        return this.getItem(expression);
      case "call":
        return this.call(expression);
    }
  }

  /** The value of the first path that is reached. Its label is placed before it runs. */
  merge(...paths: [Label, RuleExpression][]): Value {
    const register = this.getRegister();
    const end = this.createLabel();
    let isBoolean: boolean | undefined;
    for (const [label, expression] of paths) {
      this.place(label);
      this.branch(() => {
        if (!this.isReachable) return;
        const value = this.getValue(expression);
        if (!this.isReachable) return;
        if (isBoolean !== undefined && isBoolean !== this.isBoolean(value)) {
          throw new UnsupportedRule("mixed paths");
        }
        isBoolean = this.isBoolean(value);
        this.add(Op.Move, register, this.getInteger(value));
        this.addJump(end, Op.Jump);
      });
    }
    this.place(end);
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
    if (expression.operator === "~") return this.compute(Op.Not, this.getBits(operand));
    if (expression.operator === "-") {
      return this.compute(Op.Subtract, this.getWord(0), this.getNumber(operand));
    }
    throw new UnsupportedRule(expression.operator);
  }

  getTruth(expression: RuleExpression): Value {
    const test = this.getTest(expression);
    if (test.isKnown) {
      const isYes = test.no.jumps.length === 0;
      this.place(isYes ? test.yes : test.no);
      return { kind: "constant", value: isYes };
    }
    return this.merge(
      [test.yes, { kind: "constant", value: true }],
      [test.no, { kind: "constant", value: false }],
    );
  }

  getBinary(expression: RuleExpression & { kind: "binary" }): Value {
    const { operator, left, right } = expression;
    if (COMPARISONS.has(operator)) return this.getTruth(expression);
    if (operator === ",") {
      this.evaluate(left);
      return this.getValue(right);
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
      this.add(Op.Move, register, this.getInteger(first));
      this.addJump(
        end,
        operator === "&&" ? Op.JumpEqual : Op.JumpNotEqual,
        register,
        this.getWord(0),
      );
      this.branch(() => {
        const second = this.getValue(right);
        if (!this.isReachable) return;
        if (this.isBoolean(second) !== isBoolean) throw new UnsupportedRule("mixed operands");
        this.add(Op.Move, register, this.getInteger(second));
      });
      this.place(end);
      return { kind: "register", register, isBoolean, isVariable: false };
    }
    const first = this.getOperand(left, right);
    return this.combine(operator, first, this.getValue(right));
  }

  /** `table[index] || pool.bit(...)` in one step, if the inputs need no code of their own. */
  loadOrCall(first: Value, right: RuleExpression): Value | undefined {
    const load = this.getLast(Op.Load, first);
    if (load === -1 || right.kind !== "call") return undefined;
    const isSimple = (input: RuleExpression) => input.kind === "constant" || input.kind === "name";
    if (!right.inputs.every(isSimple)) return undefined;
    const value = this.getValue(right);
    const call = load + OP_STRIDE;
    if (this.code.length !== call + OP_STRIDE || this.code[call] !== Op.Call) {
      throw new UnsupportedRule("table");
    }
    this.code[load] = Op.LoadOrCall;
    this.code[load + 4] = this.code[call + 2];
    this.code.length = call;
    return value.kind === "register" ? { ...value, register: this.code[load + 1] } : undefined;
  }

  assign(expression: RuleExpression & { kind: "assign" }): Value {
    const { target, operator } = expression;
    if (target.kind === "index") {
      const table = this.getValue(target.object);
      const index = this.getValue(target.index);
      if (operator !== "" || table.kind !== "constant" || !(table.value instanceof Int32Array)) {
        throw new UnsupportedRule("store");
      }
      const value = this.getValue(expression.value);
      this.add(Op.Store, this.getTable(table.value), this.getNumber(index), this.getNumber(value));
      return value;
    }
    if (target.kind !== "name") throw new UnsupportedRule("target");
    const variable = this.find(target.name);
    // The generated code only uses `??=` to compute a value once.
    const value =
      operator === "" || operator === "??"
        ? this.getValue(expression.value)
        : this.combine(operator, this.read(target.name), this.getValue(expression.value));
    if (operator === "??") return value;
    this.write(variable, value.kind === "unsigned" ? this.getSigned(value) : value);
    return this.read(target.name);
  }

  getTable(table: Int32Array) {
    const known = this.tables.indexOf(table);
    return known === -1 ? this.tables.push(table) - 1 : known;
  }

  getItem(expression: RuleExpression & { kind: "index" }): Value {
    const object = this.getValue(expression.object);
    const index = this.getValue(expression.index);
    if (object.kind === "state") {
      if (index.kind !== "constant" || typeof index.value !== "number") {
        throw new UnsupportedRule("state index");
      }
      return {
        kind: "register",
        register: object.start + index.value,
        isBoolean: this.scope.areWordsBooleans[index.value],
        isVariable: false,
      };
    }
    if (object.kind !== "constant") throw new UnsupportedRule("index");
    if (object.value instanceof Int32Array) {
      return this.compute(Op.Load, this.getTable(object.value), this.getNumber(index));
    }
    if (!Array.isArray(object.value)) throw new UnsupportedRule("indexed object");
    if (index.kind === "constant") {
      return { kind: "constant", value: object.value[Number(index.value)] as unknown };
    }
    const items: unknown[] = object.value;
    if (!items.every(isWord)) throw new UnsupportedRule("indexed items");
    return this.compute(Op.Load, this.getTable(new Int32Array(items)), this.getNumber(index));
  }

  call(expression: RuleExpression & { kind: "call" }): Value {
    const { callee, inputs } = expression;
    if (callee.kind === "name" && callee.name === "emit") {
      const registers = inputs
        .slice(0, this.scope.areWordsBooleans.length)
        .map((input) => this.getInteger(this.getValue(input)));
      this.add(Op.Emit, this.emits.length);
      this.emits.push(...registers);
      return { kind: "constant", value: undefined };
    }
    const definition = this.getCallee(expression);
    if (definition !== undefined) {
      const register = this.getRegister();
      const end = this.createLabel();
      const exit: Exit = { yes: end, no: end, end, register, isBoolean: undefined };
      this.callFunction(definition, inputs, exit);
      this.place(end);
      return { kind: "register", register, isBoolean: exit.isBoolean ?? false, isVariable: false };
    }
    if (callee.kind !== "member") throw new UnsupportedRule("callee");
    const target = this.getValue(callee.object);
    if (target.kind !== "constant") throw new UnsupportedRule(callee.property);
    return this.callHelper(target.value as object, callee.property, inputs);
  }

  callHelper(target: object, method: string, expressions: RuleExpression[]): Value {
    const isHelpers = target === this.scope.constants.H;
    if (isHelpers && THROWING_HELPERS.has(method)) {
      this.add(Op.Call, 0, this.calls.length);
      this.calls.push({ target, method, inputs: [] });
      this.isReachable = false;
      return { kind: "constant", value: 0 };
    }
    if (!(isHelpers ? PURE_HELPERS : RECORD_HELPERS).has(method)) throw new UnsupportedRule(method);
    const values = expressions.map((input) => this.getValue(input));
    if (isHelpers && values.every((value) => value.kind === "constant")) {
      const known = this.callNow(target, method, values);
      if (known !== undefined) return known;
    }
    const op = isHelpers ? CHECKED_HELPERS.get(method) : undefined;
    if (op !== undefined) {
      return this.compute(op, this.getNumber(values[0]), this.getNumber(values[1]));
    }
    const inputs = values.map((value) =>
      value.kind === "constant" && (this.isBoolean(value) || !isWord(value.value))
        ? { value: value.value }
        : this.getHelperInput(value),
    );
    const register = this.getRegister();
    this.add(Op.Call, register, this.calls.length);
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
      const helper = Reflect.get(target, method) as (...inputs: unknown[]) => unknown;
      const value = helper(...inputs);
      return isScalar(value) ? { kind: "constant", value } : undefined;
    } catch {
      return undefined;
    }
  }
}

export const compileRule = (source: string, scope: RuleScope): RuleProgram =>
  new RuleCompiler(scope, parseRule(source)).compile();
