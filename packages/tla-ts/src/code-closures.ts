import { generateLoop } from "./generated-loop";
import { TlaError } from "./errors";
import type { GeneratedUnit } from "./generated-code";
import {
  RuleParser,
  UnsupportedRule,
  type RuleExpression,
  type RuleStatement,
} from "./rule-syntax";
import { isEqualLikeTlc, type FunctionValue } from "./values";

type Frame = unknown[];
type Run = (frame: Frame) => unknown;
type Callable = (...inputs: unknown[]) => unknown;

const TOKEN =
  /\s+|\/\*.*?\*\/|(\d+)|([A-Za-z_$][\w$]*)|("(?:[^"\\]|\\.)*"|\?\.(?=\[)|\?\?=|===|!==|=>|<=|>=|&&|\|\||\?\?|\+\+|--|[-+*/%!<>=?:;,.()[\]{}])/suy;

interface NamedFunction {
  name: string;
  value: RuleExpression;
}

const getReturned = (statement: RuleStatement) => {
  if (statement.kind !== "block" || statement.body.length !== 2) return undefined;
  const [first, last] = statement.body;
  if (first.kind !== "declare" || first.declarations.length !== 1) return undefined;
  const declaration = first.declarations[0];
  const isReturned =
    last.kind === "return" &&
    last.value?.kind === "name" &&
    last.value.name === declaration.name &&
    declaration.lazy === undefined;
  return isReturned ? declaration.value : undefined;
};

class CodeParser extends RuleParser {
  readonly functions: NamedFunction[] = [];

  readonly isNested: boolean;

  constructor(source: string, isNested: boolean) {
    super(source, TOKEN);
    this.isNested = isNested;
  }

  createCall(callee: RuleExpression, inputs: RuleExpression[]): RuleExpression {
    return { kind: "call", callee, inputs };
  }

  getNamedFunction(): NamedFunction {
    const name = this.getName();
    const parameters: string[] = [];
    this.expect("(");
    while (!this.skip(")")) {
      parameters.push(this.getName());
      this.skip(",");
    }
    this.expect("{");
    const value: RuleExpression = { kind: "function", parameters, body: this.getStatements("}") };
    return { name, value };
  }

  getStatement(): RuleStatement {
    if (this.skip("function")) {
      const named = this.getNamedFunction();
      if (this.isNested) {
        const declaration = { name: named.name, value: named.value, lazy: undefined };
        return { kind: "declare", declarations: [declaration] };
      }
      this.functions.push(named);
      return { kind: "block", body: [] };
    }
    if (this.skip("var")) return this.getDeclarations();
    const statement = super.getStatement();
    const value = getReturned(statement);
    return value === undefined ? statement : { kind: "return", value };
  }

  getUnary(): RuleExpression {
    if (this.skip("typeof")) return { kind: "unary", operator: "typeof", operand: this.getUnary() };
    return super.getUnary();
  }

  getPostfix(): RuleExpression {
    const expression = super.getPostfix();
    if (!this.skip("?.")) return expression;
    this.expect("[");
    const index = this.getSequence();
    this.expect("]");
    return {
      kind: "conditional",
      test: {
        kind: "binary",
        operator: "===",
        left: expression,
        right: { kind: "constant", value: undefined },
      },
      pass: { kind: "constant", value: undefined },
      fail: { kind: "index", object: expression, index },
    };
  }

  getConstruction(): RuleExpression {
    let operand: RuleExpression = { kind: "name", name: this.getName() };
    while (this.skip(".")) {
      operand = { kind: "member", object: operand, property: this.getName() };
    }
    this.expect("(");
    const callee: RuleExpression = { kind: "unary", operator: "new", operand };
    return { kind: "call", callee, inputs: this.getInputs() };
  }

  getObject(): RuleExpression {
    const names: string[] = [];
    const inputs: RuleExpression[] = [];
    while (!this.skip("}")) {
      const token = this.tokens[this.position];
      if (token.startsWith('"')) {
        this.position++;
        names.push(String(JSON.parse(token)));
      } else {
        names.push(this.getName());
      }
      this.expect(":");
      inputs.push(this.getExpression());
      this.skip(",");
    }
    const create = (...values: unknown[]) => {
      const result: Record<string, unknown> = {};
      for (let index = 0; index < names.length; index++) result[names[index]] = values[index];
      return result;
    };
    return { kind: "call", callee: { kind: "constant", value: create }, inputs };
  }

  getPrimary(): RuleExpression {
    if (this.skip("function")) return this.getNamedFunction().value;
    if (this.skip("null")) return { kind: "constant", value: null };
    if (this.skip("new")) return this.getConstruction();
    if (this.skip("{")) return this.getObject();
    const token = this.tokens[this.position];
    if (token?.startsWith('"')) {
      this.position++;
      const value: unknown = JSON.parse(token);
      return { kind: "constant", value };
    }
    return super.getPrimary();
  }
}

class Variable {
  readonly name: string;
  readonly owner: Scope;
  uses = 0;
  writes = 0;
  isCaptured = false;
  isLazy = false;
  isDeclared = false;

  constructor(name: string, owner: Scope) {
    this.name = name;
    this.owner = owner;
  }

  isCell() {
    return this.isCaptured && this.writes > 0;
  }
}

class Scope {
  readonly parent: Scope | undefined;
  readonly slots = new Map<Variable, number>();
  readonly captures: Variable[] = [];
  size = 0;

  constructor(parent: Scope | undefined) {
    this.parent = parent;
  }

  getSlot(variable: Variable) {
    const known = this.slots.get(variable);
    if (known !== undefined) return known;
    const slot = this.size++;
    this.slots.set(variable, slot);
    return slot;
  }
}

type Code =
  | { kind: "constant"; value: unknown }
  | { kind: "input"; name: string }
  | { kind: "named"; index: number }
  | { kind: "variable"; variable: Variable; scope: Scope }
  | { kind: "unary"; operator: string; operand: Code }
  | { kind: "binary"; operator: string; left: Code; right: Code }
  | { kind: "conditional"; test: Code; pass: Code; fail: Code }
  | { kind: "assign"; variable: Variable; scope: Scope; operator: string; value: Code }
  | { kind: "member"; object: Code; property: string }
  | { kind: "index"; object: Code; index: Code }
  | { kind: "call"; callee: Code; inputs: Code[] }
  | { kind: "array"; items: Code[] }
  | { kind: "field"; record: Code; slots: Code; select: Code }
  | { kind: "block"; body: Step[] }
  | { kind: "function"; scope: Scope; parameters: Variable[]; body: Step[] };

type Step =
  | { kind: "declare"; variable: Variable; scope: Scope; value: Code | undefined }
  | { kind: "if"; test: Code; pass: Step; fail: Step | undefined }
  | { kind: "for"; start: Step[]; test: Code | undefined; step: Code | undefined; body: Step }
  | { kind: "each"; list: Code; element: Variable; scope: Scope; body: Step }
  | { kind: "block"; body: Step[] }
  | { kind: "return"; value: Code | undefined }
  | { kind: "break" }
  | { kind: "continue" }
  | { kind: "evaluate"; expression: Code };

type Names = Map<string, Variable>;

const isCode = <Kind extends Code["kind"]>(
  code: Code | undefined,
  kind: Kind,
): code is Extract<Code, { kind: Kind }> => code?.kind === kind;

type Binary<Operator extends string> = Extract<Code, { kind: "binary" }> & { operator: Operator };

const isOperator = <Operator extends string>(
  code: Code,
  operator: Operator,
): code is Binary<Operator> => code.kind === "binary" && code.operator === operator;

const isMemberOf = (code: Code, variable: Variable, property: string) =>
  code.kind === "member" &&
  code.property === property &&
  code.object.kind === "variable" &&
  code.object.variable === variable;

const isUndefined = (code: Code) => code.kind === "constant" && code.value === undefined;

const isEqualTo = (code: Code, value: string): code is Binary<"==="> =>
  isOperator(code, "===") && isCode(code.right, "constant") && code.right.value === value;

const isTypeTest = (code: Code, variable: Variable, type: string) =>
  isEqualTo(code, type) &&
  code.left.kind === "unary" &&
  code.left.operator === "typeof" &&
  isCode(code.left.operand, "variable") &&
  code.left.operand.variable === variable;

const isKindTest = (code: Code, variable: Variable, kind: string) =>
  isEqualTo(code, kind) && isMemberOf(code.left, variable, "kind");

const RECORD_USES = 4;

const getFieldRead = (left: Code, right: Code): Code | undefined => {
  if (left.kind !== "assign" || left.operator !== "" || right.kind !== "conditional") return;
  const record = left.variable;
  const test = right.test;
  const pass = right.pass;
  const fail = right.fail;
  if (!isOperator(test, "&&") || !isOperator(test.left, ">") || !isOperator(test.right, ">=")) {
    return;
  }
  const found = test.right.left;
  if (found.kind !== "assign" || found.value.kind !== "index") return;
  if (!isMemberOf(test.left.left, record, "shape")) return;
  if (!isMemberOf(found.value.index, record, "shape")) return;
  if (pass.kind !== "index" || !isMemberOf(pass.object, record, "range")) return;
  if (!isCode(pass.index, "variable") || pass.index.variable !== found.variable) return;
  if (fail.kind !== "call" || fail.inputs.length !== 1) return;
  const input = fail.inputs[0];
  if (!isCode(input, "variable") || input.variable !== record) return;
  if (found.variable.uses !== 1 || found.variable.writes !== 1) return;
  if (record.uses !== RECORD_USES || record.writes !== 1) return;
  for (const variable of [record, found.variable]) {
    variable.uses = 0;
    variable.writes = 0;
  }
  return { kind: "field", record: left.value, slots: found.value.object, select: fail.callee };
};

const HELPERS = "H";

interface EachLoop {
  list: RuleExpression;
  element: string;
  body: RuleStatement[];
}

const getEachLoop = (statement: RuleStatement): EachLoop | undefined => {
  if (statement.kind !== "for" || statement.start?.kind !== "declare") return undefined;
  const low = statement.start.declarations[1]?.value;
  const first = statement.body.kind === "block" ? statement.body.body[0] : undefined;
  if (low?.kind !== "member" || low.object.kind !== "name" || first?.kind !== "declare") {
    return undefined;
  }
  return {
    list: low.object,
    element: first.declarations[0].name,
    body: statement.body.kind === "block" ? statement.body.body.slice(1) : [],
  };
};

const getLoopShape = (statement: RuleStatement) => {
  const names: string[] = [];
  return JSON.stringify(
    statement.kind === "for" && statement.body.kind === "block"
      ? { ...statement, body: statement.body.body[0] }
      : statement,
    (key, value: unknown) => {
      if (key !== "name" || typeof value !== "string" || value === HELPERS || value === "Array") {
        return value;
      }
      if (!names.includes(value)) names.push(value);
      return names.indexOf(value);
    },
  );
};

const getGeneratedLoopShape = () => {
  const names = { count: 0 };
  const createName = (owner: typeof names) => `local${owner.count++}`;
  const source = generateLoop(names, createName, "list", "element", "");
  return getLoopShape(new CodeParser(source, false).getStatement());
};

class Resolver {
  readonly named: Map<string, number>;
  loopShape: string | undefined;

  constructor(functions: NamedFunction[]) {
    this.named = new Map(functions.map((entry, index) => [entry.name, index]));
    this.loopShape = undefined;
  }

  getVariable(name: string, scopes: Names[], scope: Scope) {
    for (let index = scopes.length - 1; index >= 0; index--) {
      const variable = scopes[index].get(name);
      if (variable === undefined) continue;
      for (
        let current: Scope | undefined = scope;
        current !== undefined && current !== variable.owner;
        current = current.parent
      ) {
        if (!variable.isDeclared) throw new UnsupportedRule("a capture before the declaration");
        variable.isCaptured = true;
        if (!current.captures.includes(variable)) current.captures.push(variable);
      }
      return variable;
    }
    return undefined;
  }

  resolve(expression: RuleExpression, scopes: Names[], scope: Scope): Code {
    const resolve = (child: RuleExpression) => this.resolve(child, scopes, scope);
    switch (expression.kind) {
      case "constant":
        return expression;
      case "name": {
        const variable = this.getVariable(expression.name, scopes, scope);
        if (variable !== undefined) {
          variable.uses++;
          return { kind: "variable", variable, scope };
        }
        const index = this.named.get(expression.name);
        return index === undefined
          ? { kind: "input", name: expression.name }
          : { kind: "named", index };
      }
      case "unary":
        return {
          kind: "unary",
          operator: expression.operator,
          operand: resolve(expression.operand),
        };
      case "binary": {
        const left = resolve(expression.left);
        const right = resolve(expression.right);
        const read = expression.operator === "," ? getFieldRead(left, right) : undefined;
        return read ?? { kind: "binary", operator: expression.operator, left, right };
      }
      case "conditional":
        return {
          kind: "conditional",
          test: resolve(expression.test),
          pass: resolve(expression.pass),
          fail: resolve(expression.fail),
        };
      case "assign": {
        if (expression.target.kind !== "name") throw new UnsupportedRule("a write to an object");
        const value = resolve(expression.value);
        const variable = this.getVariable(expression.target.name, scopes, scope);
        if (variable === undefined) throw new UnsupportedRule(expression.target.name);
        variable.writes++;
        if (expression.operator === "??") variable.isLazy = true;
        return { kind: "assign", variable, scope, operator: expression.operator, value };
      }
      case "member":
        return {
          kind: "member",
          object: resolve(expression.object),
          property: expression.property,
        };
      case "index":
        return {
          kind: "index",
          object: resolve(expression.object),
          index: resolve(expression.index),
        };
      case "call": {
        const callee = expression.callee;
        if (
          callee.kind === "function" &&
          callee.parameters.length === 0 &&
          expression.inputs.length === 0
        ) {
          return { kind: "block", body: this.resolveBody(callee.body, scopes, scope) };
        }
        return { kind: "call", callee: resolve(callee), inputs: expression.inputs.map(resolve) };
      }
      case "array":
        return { kind: "array", items: expression.items.map(resolve) };
      case "function":
        return this.resolveFunction(expression, scopes, scope);
    }
  }

  resolveFunction(
    expression: RuleExpression & { kind: "function" },
    scopes: Names[],
    parent: Scope | undefined,
  ): Extract<Code, { kind: "function" }> {
    const scope = new Scope(parent);
    const names: Names = new Map();
    const parameters = expression.parameters.map((name) => {
      const variable = new Variable(name, scope);
      variable.isDeclared = true;
      if (name !== HELPERS) names.set(name, variable);
      return variable;
    });
    const body = this.resolveBody(expression.body, [...scopes, names], scope);
    return { kind: "function", scope, parameters, body };
  }

  resolveBody(body: RuleStatement[], scopes: Names[], scope: Scope): Step[] {
    const names: Names = new Map();
    for (const statement of body) {
      if (statement.kind !== "declare") continue;
      for (const declaration of statement.declarations) {
        names.set(declaration.name, new Variable(declaration.name, scope));
      }
    }
    const inner = names.size === 0 ? scopes : [...scopes, names];
    return body.flatMap((statement) => this.resolveStatement(statement, inner, scope));
  }

  resolveOne(statement: RuleStatement, scopes: Names[], scope: Scope): Step {
    const steps = this.resolveBody([statement], scopes, scope);
    return steps.length === 1 ? steps[0] : { kind: "block", body: steps };
  }

  resolveEach(statement: RuleStatement, scopes: Names[], scope: Scope): Step | undefined {
    const loop = getEachLoop(statement);
    if (loop === undefined) return undefined;
    this.loopShape ??= getGeneratedLoopShape();
    if (getLoopShape(statement) !== this.loopShape) return undefined;
    const list = this.resolve(loop.list, scopes, scope);
    const element = new Variable(loop.element, scope);
    element.isDeclared = true;
    const inner = [...scopes, new Map([[loop.element, element]])];
    const body = this.resolveBody(loop.body, inner, scope);
    if (element.isCell()) throw new UnsupportedRule("a write to an element");
    return { kind: "each", list, element, scope, body: { kind: "block", body } };
  }

  resolveStatement(statement: RuleStatement, scopes: Names[], scope: Scope): Step[] {
    switch (statement.kind) {
      case "declare":
        return statement.declarations.map((declaration): Step => {
          const value =
            declaration.value === undefined
              ? undefined
              : this.resolve(declaration.value, scopes, scope);
          const variable = scopes[scopes.length - 1].get(declaration.name);
          if (variable === undefined) throw new UnsupportedRule(declaration.name);
          variable.isDeclared = true;
          return { kind: "declare", variable, scope, value };
        });
      case "if":
        return [
          {
            kind: "if",
            test: this.resolve(statement.test, scopes, scope),
            pass: this.resolveOne(statement.pass, scopes, scope),
            fail:
              statement.fail === undefined
                ? undefined
                : this.resolveOne(statement.fail, scopes, scope),
          },
        ];
      case "for": {
        const each = this.resolveEach(statement, scopes, scope);
        if (each !== undefined) return [each];
        const names: Names = new Map();
        const start = statement.start;
        if (start?.kind === "declare") {
          for (const declaration of start.declarations) {
            names.set(declaration.name, new Variable(declaration.name, scope));
          }
        }
        const inner = [...scopes, names];
        const steps = start === undefined ? [] : this.resolveStatement(start, inner, scope);
        const test =
          statement.test === undefined ? undefined : this.resolve(statement.test, inner, scope);
        const body = this.resolveOne(statement.body, inner, scope);
        const step =
          statement.step === undefined ? undefined : this.resolve(statement.step, inner, scope);
        for (const variable of names.values()) {
          if (variable.isCell()) throw new UnsupportedRule("a captured loop variable");
        }
        return [{ kind: "for", start: steps, test, step, body }];
      }
      case "block":
        return [{ kind: "block", body: this.resolveBody(statement.body, scopes, scope) }];
      case "return":
        return [
          {
            kind: "return",
            value:
              statement.value === undefined
                ? undefined
                : this.resolve(statement.value, scopes, scope),
          },
        ];
      case "break":
        if (statement.label !== undefined) throw new UnsupportedRule("a label");
        return [{ kind: "break" }];
      case "continue":
        return [{ kind: "continue" }];
      case "evaluate":
        return [
          { kind: "evaluate", expression: this.resolve(statement.expression, scopes, scope) },
        ];
      default:
        throw new UnsupportedRule(statement.kind);
    }
  }
}

class Cell {
  value: unknown = undefined;
}

class Signal {}

const NEXT = new Signal();
const BREAK = new Signal();
const CONTINUE = new Signal();

// Bun compiles `instanceof` to a call, and the slot of a captured variable holds nothing else.
const isCell = (value: unknown): value is Cell => value !== undefined;

const isCallable = (value: unknown): value is Callable => typeof value === "function";

const isObject = (value: unknown): value is Record<string, unknown> =>
  (typeof value === "object" && value !== null) || typeof value === "function";

const isList = (value: unknown): value is unknown[] => Array.isArray(value);

const isSlots = (value: unknown): value is number[] => Array.isArray(value);

const isShaped = (value: unknown): value is FunctionValue =>
  typeof value === "object" && value !== null;

const getCallable = (value: unknown): Callable => {
  if (isCallable(value)) return value;
  throw new TlaError(`${String(value)} is not a function`);
};

const isTrue = (value: unknown) => value === true || (value !== false && Boolean(value));

const getMember = (object: unknown, property: string): unknown => {
  if (isObject(object)) return object[property];
  if (typeof object === "string" && property === "length") return object.length;
  if (object === undefined || object === null) {
    throw new TlaError(`Cannot read properties of ${object} (reading '${property}')`);
  }
  return undefined;
};

interface FieldParts {
  local: number;
  slots: number[];
  select: Callable;
}

interface EvaluateMany {
  evaluate: Callable;
  evaluateChecked?: Callable;
}

const isEvaluateMany = (value: unknown): value is EvaluateMany =>
  isObject(value) && typeof value.evaluate === "function";

interface EvaluateBinary {
  evaluateBinary: (left: unknown, right: unknown) => unknown;
}

const isEvaluateBinary = (value: unknown): value is EvaluateBinary =>
  isObject(value) && typeof value.evaluateBinary === "function";

type Methods = Record<string, Callable>;

const hasMethod = (value: unknown, name: string): value is Methods =>
  isObject(value) && typeof value[name] === "function";

interface Runner {
  run: Callable;
}

const isRunner = (value: unknown): value is Runner =>
  isObject(value) && typeof value.run === "function";

type Class = new (...inputs: unknown[]) => unknown;

const isClass = (value: unknown): value is Class => typeof value === "function";

interface ContextHolder {
  context: unknown;
}

const isContextHolder = (value: unknown): value is ContextHolder =>
  isObject(value) && "context" in value;

const CHECKS = new Set(["condition", "caseCondition", "junct", "body", "filterPredicate"]);

const isCheck = (callee: Code) =>
  callee.kind === "member" &&
  callee.object.kind === "input" &&
  callee.object.name === "H" &&
  CHECKS.has(callee.property);

const NOTHING: Run = () => undefined;

const getConstantRun =
  (value: unknown): Run =>
  () =>
    value;

const NUMERIC = new Map<string, (left: unknown, right: unknown) => unknown>([
  ["===", (left, right) => left === right],
  ["!==", (left, right) => left !== right],
  ["<", (left, right) => Number(left) < Number(right)],
  [">", (left, right) => Number(left) > Number(right)],
  ["<=", (left, right) => Number(left) <= Number(right)],
  [">=", (left, right) => Number(left) >= Number(right)],
  ["+", (left, right) => Number(left) + Number(right)],
  ["-", (left, right) => Number(left) - Number(right)],
]);

class Linker {
  readonly inputs: Map<string, unknown>;
  readonly constants: string;
  readonly functions: Callable[];

  constructor(inputs: Map<string, unknown>, constants: string) {
    this.inputs = inputs;
    this.constants = constants;
    this.functions = [];
  }

  getConstant(code: Code): readonly [unknown] | undefined {
    if (code.kind === "constant") return [code.value];
    if (code.kind === "input") {
      if (code.name === "Array") return [Array];
      if (!this.inputs.has(code.name)) throw new UnsupportedRule(code.name);
      return [this.inputs.get(code.name)];
    }
    if (code.kind === "index" && code.object.kind === "input" && code.index.kind === "constant") {
      if (code.object.name !== this.constants) return undefined;
      const values = this.inputs.get(code.object.name);
      return isList(values) ? [values[Number(code.index.value)]] : undefined;
    }
    if (code.kind === "member" && code.object.kind === "input" && code.object.name === "H") {
      const helpers = this.inputs.get("H");
      return isObject(helpers) ? [helpers[code.property]] : undefined;
    }
    return undefined;
  }

  getSlotRun(variable: Variable, scope: Scope): Run {
    const slot = scope.getSlot(variable);
    if (!variable.isCell()) return (frame) => frame[slot];
    return (frame) => {
      const cell = frame[slot];
      return isCell(cell) ? cell.value : undefined;
    };
  }

  getRun(code: Code): Run {
    const constant = this.getConstant(code);
    if (constant !== undefined) return getConstantRun(constant[0]);
    switch (code.kind) {
      case "named": {
        const functions = this.functions;
        const index = code.index;
        return () => functions[index];
      }
      case "variable":
        return this.getSlotRun(code.variable, code.scope);
      case "unary":
        return this.getUnaryRun(code);
      case "binary":
        return this.getBinaryRun(code);
      case "conditional": {
        const read = this.getOptionalRead(code) ?? this.getCheckedFunction(code);
        if (read !== undefined) return read;
        const test = this.getTest(code.test);
        const pass = this.getRun(code.pass);
        const fail = this.getRun(code.fail);
        return (frame) => (test(frame) ? pass(frame) : fail(frame));
      }
      case "assign":
        return this.getAssignRun(code);
      case "member": {
        const object = this.getRun(code.object);
        const property = code.property;
        const holder = this.getConstant(code.object)?.[0];
        if (property === "context" && isContextHolder(holder)) return () => holder.context;
        return (frame) => getMember(object(frame), property);
      }
      case "index": {
        const object = this.getRun(code.object);
        const place = this.getConstant(code.index)?.[0];
        if (typeof place === "number") {
          return (frame) => {
            const list = object(frame);
            return isList(list) ? list[place] : getMember(list, String(place));
          };
        }
        const index = this.getRun(code.index);
        return (frame) => {
          const list = object(frame);
          const position = index(frame);
          return isList(list) ? list[Number(position)] : getMember(list, String(position));
        };
      }
      case "call":
        return this.getCallRun(code);
      case "array":
        return this.getArrayRun(code.items);
      case "field":
        return this.getFieldRun(code);
      case "block": {
        const body = this.getBody(code.body);
        return (frame) => {
          const result = body(frame);
          return result === NEXT ? undefined : result;
        };
      }
      case "function":
        return this.getFunctionRun(code);
      default:
        throw new UnsupportedRule(code.kind);
    }
  }

  isBoolean(code: Code): boolean {
    if (isOperator(code, "&&") || isOperator(code, "||")) {
      return this.isBoolean(code.left) && this.isBoolean(code.right);
    }
    if (code.kind === "unary") return code.operator === "!";
    return (
      code.kind === "call" && (isCheck(code.callee) || this.getEqualityTest(code) !== undefined)
    );
  }

  getCheckedTest(code: Code & { kind: "call" }): ((frame: Frame) => boolean) | undefined {
    if (!isCheck(code.callee)) return undefined;
    const input = code.inputs[0];
    if (this.isBoolean(input)) return this.getTest(input);
    const check = getCallable(this.getConstant(code.callee)?.[0]);
    const value = this.getRun(input);
    const second = this.getConstant(code.inputs[1])?.[0];
    const third = code.inputs.length === 3 ? this.getConstant(code.inputs[2])?.[0] : undefined;
    return (frame) => {
      const result = value(frame);
      return typeof result === "boolean" ? result : isTrue(check(result, second, third));
    };
  }

  getOptionalRead(code: Code & { kind: "conditional" }): Run | undefined {
    const test = code.test;
    const fail = code.fail;
    if (!isOperator(test, "===") || !isCode(test.left, "variable")) return undefined;
    if (!isUndefined(test.right) || !isUndefined(code.pass)) return undefined;
    const variable = test.left.variable;
    if (fail.kind !== "index" || variable.isCell()) return undefined;
    if (!isCode(fail.object, "variable") || fail.object.variable !== variable) return undefined;
    const place = this.getConstant(fail.index)?.[0];
    if (typeof place !== "number") return undefined;
    const slot = test.left.scope.getSlot(variable);
    return (frame) => {
      const list = frame[slot];
      if (isList(list)) return list[place];
      return list === undefined ? undefined : getMember(list, String(place));
    };
  }

  getCheckedFunction(code: Code & { kind: "conditional" }): Run | undefined {
    const test = code.test;
    if (!isCode(code.pass, "variable") || code.pass.variable.isCell()) return undefined;
    const variable = code.pass.variable;
    if (!isOperator(test, "&&") || !isTypeTest(test.left, variable, "object")) return undefined;
    const kinds = test.right;
    if (!isOperator(kinds, "||") || !isKindTest(kinds.left, variable, "Function")) return undefined;
    if (!isKindTest(kinds.right, variable, "LazyFunction")) return undefined;
    const fail = this.getRun(code.fail);
    const slot = code.pass.scope.getSlot(variable);
    return (frame) => {
      const value = frame[slot];
      if (isShaped(value)) {
        const kind: string = value.kind;
        if (kind === "Function" || kind === "LazyFunction") return value;
      }
      return fail(frame);
    };
  }

  getOperation(callee: Code): unknown {
    if (callee.kind !== "member" || callee.property !== "evaluateBinary") {
      return this.getConstant(callee)?.[0];
    }
    const holder = this.getConstant(callee.object)?.[0];
    return isEvaluateBinary(holder) ? holder.evaluateBinary : undefined;
  }

  getEqualityTest(code: Code & { kind: "call" }): ((frame: Frame) => boolean) | undefined {
    const callee = code.callee;
    const inputs = code.inputs;
    const compare = this.getOperation(callee);
    if (inputs.length !== 2 || compare !== isEqualLikeTlc || !isCallable(compare)) return undefined;
    const right = this.getConstant(inputs[1])?.[0];
    if (typeof right !== "string") return undefined;
    if (inputs[0].kind === "field") {
      const parts = this.getFieldParts(inputs[0]);
      const local = parts.local;
      const slots = parts.slots;
      const select = parts.select;
      const source = this.getRun(inputs[0].record);
      return (frame) => {
        const record = local === -1 ? source(frame) : frame[local];
        const slot = isShaped(record) && record.shape > 0 ? slots[record.shape] : -1;
        const value = slot >= 0 && isShaped(record) ? record.range[slot] : select(record);
        return typeof value === "string" ? value === right : isTrue(compare(value, right));
      };
    }
    const left = this.getRun(inputs[0]);
    return (frame) => {
      const value = left(frame);
      return typeof value === "string" ? value === right : isTrue(compare(value, right));
    };
  }

  getTest(code: Code): (frame: Frame) => boolean {
    if (code.kind === "unary" && code.operator === "!") {
      const operand = this.getTest(code.operand);
      return (frame) => !operand(frame);
    }
    if (isOperator(code, "&&")) {
      const left = this.getTest(code.left);
      const right = this.getTest(code.right);
      return (frame) => left(frame) && right(frame);
    }
    if (isOperator(code, "||")) {
      const left = this.getTest(code.left);
      const right = this.getTest(code.right);
      return (frame) => left(frame) || right(frame);
    }
    if (isOperator(code, "===") || isOperator(code, "!==")) {
      const isSame = code.operator === "===";
      const left = this.getRun(code.left);
      const constant = this.getConstant(code.right);
      if (constant === undefined) {
        const right = this.getRun(code.right);
        return (frame) => (left(frame) === right(frame)) === isSame;
      }
      const expected = constant[0];
      return isSame ? (frame) => left(frame) === expected : (frame) => left(frame) !== expected;
    }
    if (code.kind === "call") {
      const checked = this.getCheckedTest(code) ?? this.getEqualityTest(code);
      if (checked !== undefined) return checked;
    }
    const run = this.getRun(code);
    return (frame) => isTrue(run(frame));
  }

  getUnaryRun(code: Code & { kind: "unary" }): Run {
    if (code.operator === "!") return this.getTest(code);
    const operand = this.getRun(code.operand);
    if (code.operator === "typeof") return (frame) => typeof operand(frame);
    if (code.operator === "-") return (frame) => -Number(operand(frame));
    throw new UnsupportedRule(code.operator);
  }

  getSequenceRun(code: Code & { kind: "binary" }): Run {
    const items: Code[] = [code.right];
    let first = code.left;
    while (first.kind === "binary" && first.operator === ",") {
      items.push(first.right);
      first = first.left;
    }
    items.push(first);
    let rest = this.getRun(items[0]);
    for (let index = 1; index < items.length; index++) {
      const item = items[index];
      const after = rest;
      if (item.kind === "assign" && item.operator === "" && !item.variable.isCell()) {
        const slot = item.scope.getSlot(item.variable);
        const value = this.getRun(item.value);
        rest = (frame) => {
          frame[slot] = value(frame);
          return after(frame);
        };
        continue;
      }
      const run = this.getRun(item);
      rest = (frame) => {
        run(frame);
        return after(frame);
      };
    }
    return rest;
  }

  getBinaryRun(code: Code & { kind: "binary" }): Run {
    if (code.operator === ",") return this.getSequenceRun(code);
    if (this.isBoolean(code)) return this.getTest(code);
    const left = this.getRun(code.left);
    const right = this.getRun(code.right);
    switch (code.operator) {
      case "&&":
        return (frame) => {
          const value = left(frame);
          return isTrue(value) ? right(frame) : value;
        };
      case "||":
        return (frame) => {
          const value = left(frame);
          return isTrue(value) ? value : right(frame);
        };
      case "??":
        return (frame) => left(frame) ?? right(frame);
      case "===": {
        const constant = this.getConstant(code.right);
        if (constant === undefined) return (frame) => left(frame) === right(frame);
        const expected = constant[0];
        return (frame) => left(frame) === expected;
      }
    }
    const operate = NUMERIC.get(code.operator);
    if (operate === undefined) throw new UnsupportedRule(code.operator);
    return (frame) => operate(left(frame), right(frame));
  }

  getAssignRun(code: Code & { kind: "assign" }): Run {
    const slot = code.scope.getSlot(code.variable);
    const value = this.getRun(code.value);
    const isShared = code.variable.isCell();
    const write = (frame: Frame, next: unknown) => {
      const cell = isShared ? frame[slot] : undefined;
      if (isCell(cell)) cell.value = next;
      else frame[slot] = next;
      return next;
    };
    const read = this.getSlotRun(code.variable, code.scope);
    switch (code.operator) {
      case "":
        if (isShared) {
          return (frame) => {
            const cell = frame[slot];
            const next = value(frame);
            if (isCell(cell)) cell.value = next;
            return next;
          };
        }
        return (frame) => (frame[slot] = value(frame));
      case "??":
        return (frame) => read(frame) ?? write(frame, value(frame));
      case "+":
        return (frame) => write(frame, Number(read(frame)) + Number(value(frame)));
      case "-":
        return (frame) => write(frame, Number(read(frame)) - Number(value(frame)));
      default:
        throw new UnsupportedRule(`${code.operator}=`);
    }
  }

  getArrayRun(items: Code[]): Run {
    const runs = items.map((item) => this.getRun(item));
    const first = runs[0];
    const second = runs[1];
    const third = runs[2];
    switch (runs.length) {
      case 0:
        return () => [];
      case 1:
        return (frame) => [first(frame)];
      case 2:
        return (frame) => [first(frame), second(frame)];
      case 3:
        return (frame) => [first(frame), second(frame), third(frame)];
      default:
        return (frame) => {
          const values: unknown[] = [];
          for (let index = 0; index < runs.length; index++) values.push(runs[index](frame));
          return values;
        };
    }
  }

  getLocal(code: Code): number {
    return code.kind === "variable" && !code.variable.isCell()
      ? code.scope.getSlot(code.variable)
      : -1;
  }

  getThunkLocal(code: Code): number {
    return code.kind === "call" && code.inputs.length === 0 ? this.getLocal(code.callee) : -1;
  }

  getFieldParts(code: Code & { kind: "field" }): FieldParts {
    const slots = this.getConstant(code.slots)?.[0];
    const select = this.getConstant(code.select)?.[0];
    if (!isSlots(slots) || !isCallable(select)) throw new UnsupportedRule("a field");
    return { local: this.getLocal(code.record), slots, select };
  }

  getFieldRun(code: Code & { kind: "field" }): Run {
    const parts = this.getFieldParts(code);
    const local = parts.local;
    const slots = parts.slots;
    const select = parts.select;
    if (local !== -1) {
      return (frame) => {
        const value = frame[local];
        if (isShaped(value) && value.shape > 0) {
          const slot = slots[value.shape];
          if (slot >= 0) return value.range[slot];
        }
        return select(value);
      };
    }
    const thunk = this.getThunkLocal(code.record);
    if (thunk !== -1) {
      return (frame) => {
        const value = getCallable(frame[thunk])();
        if (isShaped(value) && value.shape > 0) {
          const slot = slots[value.shape];
          if (slot >= 0) return value.range[slot];
        }
        return select(value);
      };
    }
    const record = this.getRun(code.record);
    return (frame) => {
      const value = record(frame);
      if (isShaped(value) && value.shape > 0) {
        const slot = slots[value.shape];
        if (slot >= 0) return value.range[slot];
      }
      return select(value);
    };
  }

  getCallRun(code: Code & { kind: "call" }): Run {
    const callee = code.callee;
    const inputs = code.inputs;
    const checked = this.getCheckedTest(code) ?? this.getEqualityTest(code);
    if (checked !== undefined) return checked;
    if (callee.kind === "member" && this.getConstant(callee) === undefined) {
      return this.getMethodRun(callee, inputs);
    }
    if (callee.kind === "unary") return this.getConstructionRun(callee.operand, inputs);
    if (callee.kind === "named") {
      const functions = this.functions;
      const index = callee.index;
      return this.getDirectRun((...values) => functions[index](...values), inputs);
    }
    const constant = this.getConstant(callee);
    if (constant === undefined) {
      const local = this.getLocal(callee);
      if (local !== -1 && inputs.length <= 2) return this.getLocalCallRun(local, inputs);
      return this.getDynamicRun(this.getRun(callee), inputs);
    }
    return this.getDirectRun(getCallable(constant[0]), inputs);
  }

  getLocalCallRun(local: number, inputs: Code[]): Run {
    if (inputs.length === 0) return (frame) => getCallable(frame[local])();
    const first = this.getRun(inputs[0]);
    if (inputs.length === 1) return (frame) => getCallable(frame[local])(first(frame));
    const second = this.getRun(inputs[1]);
    return (frame) => getCallable(frame[local])(first(frame), second(frame));
  }

  getConstructionRun(operand: Code, inputs: Code[]): Run {
    const created = this.getConstant(operand)?.[0];
    if (!isClass(created)) throw new UnsupportedRule("new");
    const runs = inputs.map((input) => this.getRun(input));
    const first = runs[0];
    const second = runs[1];
    const third = runs[2];
    switch (inputs.length) {
      case 1:
        return (frame) => new created(first(frame));
      case 2:
        return (frame) => new created(first(frame), second(frame));
      case 3:
        return (frame) => new created(first(frame), second(frame), third(frame));
      default:
        return (frame) => {
          const values: unknown[] = [];
          for (let index = 0; index < runs.length; index++) values.push(runs[index](frame));
          return new created(...values);
        };
    }
  }

  getDynamicRun(run: Run, inputs: Code[]): Run {
    const runs = inputs.map((input) => this.getRun(input));
    const first = runs[0];
    const second = runs[1];
    const third = runs[2];
    const fourth = runs[3];
    switch (inputs.length) {
      case 0:
        return (frame) => getCallable(run(frame))();
      case 1:
        return (frame) => getCallable(run(frame))(first(frame));
      case 2:
        return (frame) => getCallable(run(frame))(first(frame), second(frame));
      case 3:
        return (frame) => getCallable(run(frame))(first(frame), second(frame), third(frame));
      case 4:
        return (frame) =>
          getCallable(run(frame))(first(frame), second(frame), third(frame), fourth(frame));
      default:
        return (frame) => {
          const called = getCallable(run(frame));
          const values: unknown[] = [];
          for (let index = 0; index < runs.length; index++) values.push(runs[index](frame));
          return called(...values);
        };
    }
  }

  getDirectRun(called: Callable, inputs: Code[]): Run {
    const runs = inputs.map((input) => this.getRun(input));
    const first = runs[0];
    const second = runs[1];
    const third = runs[2];
    const fourth = runs[3];
    const fifth = runs[4];
    const isConstant = inputs.map((input) => this.getConstant(input) !== undefined);
    const values = inputs.map((input) => this.getConstant(input)?.[0]);
    const secondValue = values[1];
    const thirdValue = values[2];
    switch (inputs.length) {
      case 0:
        return () => called();
      case 1:
        return (frame) => called(first(frame));
      case 2:
        if (isConstant[1]) return (frame) => called(first(frame), secondValue);
        return (frame) => called(first(frame), second(frame));
      case 3:
        if (isConstant[1] && isConstant[2]) {
          return (frame) => called(first(frame), secondValue, thirdValue);
        }
        if (isConstant[2]) return (frame) => called(first(frame), second(frame), thirdValue);
        return (frame) => called(first(frame), second(frame), third(frame));
      case 4:
        return (frame) => called(first(frame), second(frame), third(frame), fourth(frame));
      case 5:
        return (frame) =>
          called(first(frame), second(frame), third(frame), fourth(frame), fifth(frame));
      default: {
        const list = this.getArrayRun(inputs);
        return (frame) => {
          const given = list(frame);
          return isList(given) ? called(...given) : undefined;
        };
      }
    }
  }

  getManyRun(operate: Callable, items: Code[], context: Code): Run | undefined {
    const owner =
      context.kind === "member" && context.property === "context"
        ? this.getConstant(context.object)?.[0]
        : undefined;
    if (!isContextHolder(owner) || items.length === 0 || items.length > 3) return undefined;
    const runs = items.map((item) => this.getRun(item));
    const locals = items.map((item) => this.getLocal(item));
    const first = runs[0];
    const second = runs[1];
    const third = runs[2];
    const firstLocal = locals[0];
    const secondLocal = locals[1];
    const thirdLocal = locals[2];
    if (items.length === 1) {
      return (frame) => {
        const values = [firstLocal === -1 ? first(frame) : frame[firstLocal]];
        return operate(values, owner.context);
      };
    }
    if (items.length === 2) {
      return (frame) => {
        const values = [
          firstLocal === -1 ? first(frame) : frame[firstLocal],
          secondLocal === -1 ? second(frame) : frame[secondLocal],
        ];
        return operate(values, owner.context);
      };
    }
    const constant = this.getConstant(items[0]);
    if (constant !== undefined) {
      const value = constant[0];
      return (frame) => {
        const values = [
          value,
          secondLocal === -1 ? second(frame) : frame[secondLocal],
          thirdLocal === -1 ? third(frame) : frame[thirdLocal],
        ];
        return operate(values, owner.context);
      };
    }
    return (frame) => {
      const values = [
        firstLocal === -1 ? first(frame) : frame[firstLocal],
        secondLocal === -1 ? second(frame) : frame[secondLocal],
        thirdLocal === -1 ? third(frame) : frame[thirdLocal],
      ];
      return operate(values, owner.context);
    };
  }

  getMethodRun(callee: Code & { kind: "member" }, inputs: Code[]): Run {
    const holder = this.getConstant(callee.object)?.[0];
    const runs = inputs.map((input) => this.getRun(input));
    const first = runs[0];
    const second = runs[1];
    const third = runs[2];
    const fourth = runs[3];
    const property = callee.property;
    if (property === "evaluateBinary" && inputs.length === 2 && isEvaluateBinary(holder)) {
      const constant = this.getConstant(inputs[1]);
      if (constant === undefined) {
        return (frame) => holder.evaluateBinary(first(frame), second(frame));
      }
      const right = constant[0];
      return (frame) => holder.evaluateBinary(first(frame), right);
    }
    if (
      (property === "evaluate" || property === "evaluateChecked") &&
      inputs.length === 2 &&
      isEvaluateMany(holder)
    ) {
      if (inputs[0].kind !== "array") throw new UnsupportedRule("evaluate");
      const operate = getCallable(holder[property]);
      const many = this.getManyRun(operate, inputs[0].items, inputs[1]);
      if (many !== undefined) return many;
      const list = this.getArrayRun(inputs[0].items);
      return (frame) => {
        const values = list(frame);
        return operate(isList(values) ? values : [], second(frame));
      };
    }
    if (hasMethod(holder, property)) {
      switch (inputs.length) {
        case 0:
          return () => holder[property]();
        case 1:
          return (frame) => holder[property](first(frame));
        case 2:
          return (frame) => holder[property](first(frame), second(frame));
        case 3:
          return (frame) => holder[property](first(frame), second(frame), third(frame));
        case 4:
          return (frame) =>
            holder[property](first(frame), second(frame), third(frame), fourth(frame));
      }
    }
    const object = this.getRun(callee.object);
    const fifth = runs[4];
    const sixth = runs[5];
    if (property === "run" && inputs.length >= 3 && inputs.length <= 6) {
      return (frame) => {
        const receiver = object(frame);
        if (!isRunner(receiver)) throw new TlaError("tla-ts can't run a fragment");
        switch (inputs.length) {
          case 3:
            return receiver.run(first(frame), second(frame), third(frame));
          case 4:
            return receiver.run(first(frame), second(frame), third(frame), fourth(frame));
          case 5:
            return receiver.run(
              first(frame),
              second(frame),
              third(frame),
              fourth(frame),
              fifth(frame),
            );
          default:
            return receiver.run(
              first(frame),
              second(frame),
              third(frame),
              fourth(frame),
              fifth(frame),
              sixth(frame),
            );
        }
      };
    }
    const list = this.getArrayRun(inputs);
    return (frame) => {
      const receiver = object(frame);
      const method = getCallable(getMember(receiver, property));
      const values = list(frame);
      return Reflect.apply(method, receiver, isList(values) ? values : []);
    };
  }

  getFunctionRun(code: Code & { kind: "function" }): Run {
    const scope = code.scope;
    shareCopies(code.body);
    const parameters = code.parameters;
    const inner = scope.captures.map((variable) => scope.getSlot(variable));
    const parent = scope.parent;
    const outer =
      parent === undefined ? [] : scope.captures.map((variable) => parent.getSlot(variable));
    const slots = parameters.map((parameter) => scope.getSlot(parameter));
    const cells = parameters.map((parameter) => parameter.isCell());
    const body = this.getBody(code.body);
    const count = inner.length;
    const isReadOnly = scope.size === count;
    const hasCells = cells.includes(true);
    const first = slots[0];
    const second = slots[1];
    const third = slots[2];
    const fourth = slots[3];
    const size = scope.size;
    return (around) => {
      const template: unknown[] = [];
      for (let index = 0; index < size; index++) template.push(undefined);
      for (let index = 0; index < count; index++) template[inner[index]] = around[outer[index]];
      if (isReadOnly && slots.length === 0) {
        return () => {
          const result = body(template);
          return result === NEXT ? undefined : result;
        };
      }
      if (hasCells || slots.length > 4) {
        return (...given: unknown[]) => {
          const frame = template.slice();
          for (let index = 0; index < slots.length; index++) {
            if (cells[index]) {
              const cell = new Cell();
              cell.value = given[index];
              frame[slots[index]] = cell;
            } else {
              frame[slots[index]] = given[index];
            }
          }
          const result = body(frame);
          return result === NEXT ? undefined : result;
        };
      }
      switch (slots.length) {
        case 0:
          return () => {
            const result = body(template.slice());
            return result === NEXT ? undefined : result;
          };
        case 1:
          return (one: unknown) => {
            const frame = template.slice();
            frame[first] = one;
            const result = body(frame);
            return result === NEXT ? undefined : result;
          };
        case 2:
          return (one: unknown, two: unknown) => {
            const frame = template.slice();
            frame[first] = one;
            frame[second] = two;
            const result = body(frame);
            return result === NEXT ? undefined : result;
          };
        case 3:
          return (one: unknown, two: unknown, three: unknown) => {
            const frame = template.slice();
            frame[first] = one;
            frame[second] = two;
            frame[third] = three;
            const result = body(frame);
            return result === NEXT ? undefined : result;
          };
        default:
          return (one: unknown, two: unknown, three: unknown, four: unknown) => {
            const frame = template.slice();
            frame[first] = one;
            frame[second] = two;
            frame[third] = three;
            frame[fourth] = four;
            const result = body(frame);
            return result === NEXT ? undefined : result;
          };
      }
    };
  }

  getBody(steps: Step[]): Run {
    let rest: Run | undefined;
    for (let index = steps.length - 1; index >= 0; index--) {
      const step = steps[index];
      if (step.kind === "return" || step.kind === "break" || step.kind === "continue") {
        rest = this.getStep(step);
        continue;
      }
      if (step.kind === "if") {
        const test = this.getTest(step.test);
        const pass = this.getStep(step.pass);
        const fail = step.fail === undefined ? undefined : this.getStep(step.fail);
        rest = this.getChoice(test, pass, fail, rest, isEnding(step.pass));
        continue;
      }
      if (step.kind === "declare" && isDropped(step.variable, step.value)) continue;
      if (step.kind === "declare" && isCopy(step)) continue;
      if (
        step.kind === "declare" &&
        step.value !== undefined &&
        isReturned(step, steps[index + 1])
      ) {
        rest = this.getRun(step.value);
        continue;
      }
      if (step.kind === "declare" && rest !== undefined && !step.variable.isCell()) {
        const slot = step.scope.getSlot(step.variable);
        const value = step.value === undefined ? NOTHING : this.getRun(step.value);
        const after = rest;
        rest = (frame) => {
          frame[slot] = value(frame);
          return after(frame);
        };
        continue;
      }
      if (step.kind === "declare" || step.kind === "evaluate") {
        const run =
          step.kind === "evaluate" && rest !== undefined
            ? this.getRun(step.expression)
            : this.getStep(step);
        const after = rest;
        rest =
          after === undefined
            ? run
            : (frame) => {
                run(frame);
                return after(frame);
              };
        continue;
      }
      const run = this.getStep(step);
      const after = rest;
      rest =
        after === undefined
          ? run
          : (frame) => {
              const result = run(frame);
              return result === NEXT ? after(frame) : result;
            };
    }
    return rest ?? (() => NEXT);
  }

  getEachRun(step: Step & { kind: "each" }): Run {
    const read = this.getRun(step.list);
    const slot = step.scope.getSlot(step.element);
    const body = this.getStep(step.body);
    const helpers = this.inputs.get(HELPERS);
    const count = getMember(helpers, "lazySubsetCount");
    const select = getMember(helpers, "lazySubsetAt");
    return (frame) => {
      const list = read(frame);
      if (isList(list)) {
        const size = list.length;
        for (let index = 0; index < size; index++) {
          frame[slot] = list[index];
          const result = body(frame);
          if (result !== NEXT && result !== CONTINUE) return result === BREAK ? NEXT : result;
        }
        return NEXT;
      }
      const start = getMember(list, "low");
      const low = Number(start);
      const isInterval = start !== undefined;
      const size = isInterval
        ? Number(getMember(list, "high")) - low + 1
        : Number(getCallable(count)(list));
      for (let index = 0; index < size; index++) {
        frame[slot] = isInterval ? low + index : getCallable(select)(list, index);
        const result = body(frame);
        if (result !== NEXT && result !== CONTINUE) return result === BREAK ? NEXT : result;
      }
      return NEXT;
    };
  }

  getChoice(
    test: (frame: Frame) => boolean,
    pass: Run,
    fail: Run | undefined,
    rest: Run | undefined,
    isPassEnding: boolean,
  ): Run {
    if (rest === undefined) {
      const other = fail ?? (() => NEXT);
      return (frame) => (test(frame) ? pass(frame) : other(frame));
    }
    if (fail === undefined && isPassEnding) {
      return (frame) => (test(frame) ? pass(frame) : rest(frame));
    }
    const other = fail ?? (() => NEXT);
    return (frame) => {
      const result = test(frame) ? pass(frame) : other(frame);
      return result === NEXT ? rest(frame) : result;
    };
  }

  getStep(step: Step): Run {
    switch (step.kind) {
      case "declare": {
        const slot = step.scope.getSlot(step.variable);
        const value = step.value === undefined ? NOTHING : this.getRun(step.value);
        if (step.variable.isCell()) {
          return (frame) => {
            const cell = new Cell();
            cell.value = value(frame);
            frame[slot] = cell;
            return NEXT;
          };
        }
        return (frame) => {
          frame[slot] = value(frame);
          return NEXT;
        };
      }
      case "if":
      case "block":
        return this.getBody(step.kind === "block" ? step.body : [step]);
      case "return":
        return step.value === undefined ? NOTHING : this.getRun(step.value);
      case "break":
        return () => BREAK;
      case "continue":
        return () => CONTINUE;
      case "evaluate": {
        const run = this.getRun(step.expression);
        return (frame) => {
          run(frame);
          return NEXT;
        };
      }
      case "each":
        return this.getEachRun(step);
      case "for": {
        if (step.start.length === 0 && step.test === undefined && isReturning(step.body)) {
          return this.getStep(step.body);
        }
        const start = this.getBody(step.start);
        const test = step.test === undefined ? undefined : this.getTest(step.test);
        const advance = step.step === undefined ? undefined : this.getRun(step.step);
        const body = this.getStep(step.body);
        return (frame) => {
          start(frame);
          while (test === undefined || test(frame)) {
            const result = body(frame);
            if (result !== NEXT && result !== CONTINUE) return result === BREAK ? NEXT : result;
            if (advance !== undefined) advance(frame);
          }
          return NEXT;
        };
      }
    }
  }
}

const isEnding = (step: Step): boolean => {
  if (step.kind === "return" || step.kind === "break" || step.kind === "continue") return true;
  if (step.kind === "if") {
    return step.fail !== undefined && isEnding(step.pass) && isEnding(step.fail);
  }
  return step.kind === "block" && step.body.length > 0 && isEnding(step.body[step.body.length - 1]);
};

const isReturning = (step: Step): boolean => {
  switch (step.kind) {
    case "return":
      return true;
    case "if":
      return step.fail !== undefined && isReturning(step.pass) && isReturning(step.fail);
    case "block": {
      const last = step.body.length - 1;
      return (
        last >= 0 &&
        isReturning(step.body[last]) &&
        step.body.every((inner, index) => index === last || !hasJump(inner))
      );
    }
    default:
      return false;
  }
};

const hasJump = (step: Step): boolean => {
  switch (step.kind) {
    case "break":
    case "continue":
      return true;
    case "if":
      return hasJump(step.pass) || (step.fail !== undefined && hasJump(step.fail));
    case "block":
      return step.body.some(hasJump);
    default:
      return false;
  }
};

type Declaration = Extract<Step, { kind: "declare" }>;

const isReturned = (step: Declaration, next: Step | undefined) =>
  next?.kind === "return" &&
  isCode(next.value, "variable") &&
  next.value.variable === step.variable &&
  step.variable.uses === 1 &&
  step.variable.writes === 0 &&
  !step.variable.isCaptured;

const isCopy = (step: Declaration) =>
  isCode(step.value, "variable") &&
  step.scope.slots.get(step.variable) === step.scope.getSlot(step.value.variable);

const shareCopies = (steps: Step[]) => {
  for (const step of steps) {
    if (step.kind === "block") shareCopies(step.body);
    if (step.kind === "for" || step.kind === "each") shareCopies([step.body]);
    if (step.kind !== "declare" || !isCode(step.value, "variable")) continue;
    if (step.variable.writes > 0 || step.value.variable.writes > 0) continue;
    step.scope.slots.set(step.variable, step.scope.getSlot(step.value.variable));
  }
};

const isIdle = (code: Code): boolean =>
  code.kind === "constant" ||
  code.kind === "variable" ||
  (code.kind === "member" && isIdle(code.object));

interface ResolvedUnit {
  functions: Extract<Code, { kind: "function" }>[];
  body: Step[];
  scope: Scope;
}

const resolveUnit = (source: string): ResolvedUnit => {
  const parser = new CodeParser(source, false);
  const statements = parser.getStatements(undefined);
  const resolver = new Resolver(parser.functions);
  const scope = new Scope(undefined);
  const functions = parser.functions.map((entry) => {
    if (entry.value.kind !== "function") throw new UnsupportedRule(entry.name);
    return resolver.resolveFunction(entry.value, [], scope);
  });
  return { functions, body: resolver.resolveBody(statements, [], scope), scope };
};

const EVALUATOR_PARAMETERS = "H, X, startup, R";
const EXPRESSION_PARAMETERS = "implication, H, R";

const RUN_PARAMETERS = "H,R";

export const hasClosures = (unit: GeneratedUnit) =>
  unit.parameters.startsWith(RUN_PARAMETERS) ||
  unit.parameters === EVALUATOR_PARAMETERS ||
  unit.parameters === EXPRESSION_PARAMETERS;

/** Makes what `new Function` would from the code of an expression, out of functions that are already compiled. */
export const createClosures = (unit: GeneratedUnit): Callable => {
  const resolved = resolveUnit(unit.source);
  const names = unit.parameters.split(", ");
  const constants = unit.parameters === EVALUATOR_PARAMETERS ? "X" : "R";
  return (...inputs) => {
    const linker = new Linker(
      new Map(names.map((name, index) => [name, inputs[index]])),
      constants,
    );
    const frame: Frame = [];
    for (const code of resolved.functions) {
      linker.functions.push(getCallable(linker.getFunctionRun(code)(frame)));
    }
    return linker.getBody(resolved.body)(frame);
  };
};

const isDropped = (variable: Variable, value: Code | undefined) =>
  value === undefined
    ? !variable.isCell() && !variable.isLazy
    : variable.uses + variable.writes === 0 && isIdle(value);

/** Makes the function that `new Function` would from a unit whose first parameter always has the same value. */
export const createRunClosure = (unit: GeneratedUnit, helpers: unknown): Callable => {
  const parser = new CodeParser(unit.source, true);
  const body = parser.getStatements(undefined);
  const scope = new Scope(undefined);
  const parameters = unit.parameters.split(",");
  const code = new Resolver([]).resolveFunction({ kind: "function", parameters, body }, [], scope);
  const linker = new Linker(new Map([[HELPERS, helpers]]), "");
  return getCallable(linker.getFunctionRun(code)([]));
};
