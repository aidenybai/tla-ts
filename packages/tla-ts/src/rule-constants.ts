import { PlainFunction } from "./plain-order";
import { isError } from "./realm-checks";
import type { RuleExpression, RuleStatement } from "./rule-syntax";

type FunctionNode = RuleExpression & { kind: "function" };

interface Binding {
  value: unknown;
}

interface Environment {
  names: Map<string, Binding>;
  outer: Environment | Outside;
}

/** The names around an expression, which its evaluation can read but not change. */
export interface Outside {
  read: (name: string) => Binding | undefined;
}

/** A function of a rule, with the names that it can read. */
export class ClosedFunction {
  readonly definition: FunctionNode;
  readonly environment: Environment | Outside;

  constructor(definition: FunctionNode, environment: Environment | Outside) {
    this.definition = definition;
    this.environment = environment;
  }
}

/** The helpers that an evaluation can call, and how many steps it and later ones can take. */
export interface ConstantScope {
  helpers: object;
  names: ReadonlySet<string>;
  steps: number;
}

type Completion = { kind: "return"; value: unknown } | { kind: "break" } | { kind: "continue" };

const OPEN = { reason: "open" };
const MAXIMUM_STEPS = 20_000;
const MAXIMUM_DEPTH = 100;
const BREAK: Completion = { kind: "break" };
const CONTINUE: Completion = { kind: "continue" };

const applyBinary = (operator: string, left: unknown, right: unknown): unknown => {
  if (operator === "===") return left === right;
  if (operator === "!==") return left !== right;
  if (typeof left === "object" || typeof right === "object") throw OPEN;
  const first = Number(left);
  const second = Number(right);
  switch (operator) {
    case "+":
      return first + second;
    case "-":
      return first - second;
    case "*":
      return first * second;
    case "&":
      return first & second;
    case "|":
      return first | second;
    case "^":
      return first ^ second;
    case "<<":
      return first << second;
    case ">>":
      return first >> second;
    case ">>>":
      return first >>> second;
    case "<":
      return first < second;
    case "<=":
      return first <= second;
    case ">":
      return first > second;
    case ">=":
      return first >= second;
  }
  throw OPEN;
};

class ConstantEvaluator {
  readonly scope: ConstantScope;
  readonly end: number;
  depth: number;

  constructor(scope: ConstantScope) {
    this.scope = scope;
    this.end = Math.max(0, scope.steps - MAXIMUM_STEPS);
    this.depth = 0;
  }

  find(name: string, environment: Environment | Outside): Binding {
    let current = environment;
    while ("names" in current) {
      const known = current.names.get(name);
      if (known !== undefined) return known;
      current = current.outer;
    }
    const known = current.read(name);
    if (known === undefined) throw OPEN;
    return known;
  }

  isInside(name: string, environment: Environment | Outside) {
    let current = environment;
    while ("names" in current) {
      if (current.names.has(name)) return true;
      current = current.outer;
    }
    return false;
  }

  evaluate(expression: RuleExpression, environment: Environment | Outside): unknown {
    if (--this.scope.steps < this.end) throw OPEN;
    switch (expression.kind) {
      case "constant":
        return expression.value;
      case "name":
        return this.find(expression.name, environment).value;
      case "array":
        return expression.items.map((item) => this.evaluate(item, environment));
      case "function":
        return new ClosedFunction(expression, environment);
      case "conditional":
        return this.evaluate(
          this.evaluate(expression.test, environment) ? expression.pass : expression.fail,
          environment,
        );
      case "unary": {
        const operand = this.evaluate(expression.operand, environment);
        if (expression.operator === "!") return !operand;
        if (typeof operand !== "number") throw OPEN;
        if (expression.operator === "~") return ~operand;
        if (expression.operator === "-") return -operand;
        throw OPEN;
      }
      case "binary":
        return this.evaluateBinary(expression, environment);
      case "assign":
        return this.assign(expression, environment);
      case "index": {
        const object = this.evaluate(expression.object, environment);
        const index = this.evaluate(expression.index, environment);
        const isList = Array.isArray(object) || object instanceof Int32Array;
        if (!isList && !(object instanceof Uint8Array)) throw OPEN;
        return typeof index === "number" ? object[index] : undefined;
      }
      case "member": {
        const object = this.evaluate(expression.object, environment);
        if (!Array.isArray(object) || expression.property !== "length") throw OPEN;
        return object.length;
      }
      case "call":
        return this.call(expression, environment);
    }
  }

  evaluateBinary(
    expression: RuleExpression & { kind: "binary" },
    environment: Environment | Outside,
  ): unknown {
    const left = this.evaluate(expression.left, environment);
    switch (expression.operator) {
      case ",":
        return this.evaluate(expression.right, environment);
      case "&&":
        return left ? this.evaluate(expression.right, environment) : left;
      case "||":
        return left ? left : this.evaluate(expression.right, environment);
      case "??":
        return left === undefined ? this.evaluate(expression.right, environment) : left;
    }
    return applyBinary(expression.operator, left, this.evaluate(expression.right, environment));
  }

  assign(
    expression: RuleExpression & { kind: "assign" },
    environment: Environment | Outside,
  ): unknown {
    const target = expression.target;
    if (target.kind !== "name") throw OPEN;
    if (!this.isInside(target.name, environment)) {
      if (expression.operator !== "??") throw OPEN;
      return this.evaluate(expression.value, environment);
    }
    const binding = this.find(target.name, environment);
    if (expression.operator === "??" && binding.value !== undefined) return binding.value;
    const value = this.evaluate(expression.value, environment);
    binding.value =
      expression.operator === "" || expression.operator === "??"
        ? value
        : applyBinary(expression.operator, binding.value, value);
    return binding.value;
  }

  call(expression: RuleExpression & { kind: "call" }, environment: Environment | Outside): unknown {
    const callee = expression.callee;
    if (callee.kind === "member") return this.callMember(callee, expression.inputs, environment);
    const target = this.evaluate(callee, environment);
    const inputs = expression.inputs.map((input) => this.evaluate(input, environment));
    if (target instanceof PlainFunction) return Reflect.apply(target.run, target, inputs);
    if (!(target instanceof ClosedFunction)) throw OPEN;
    const definition = target.definition;
    const names = new Map(
      definition.parameters.map((name, index): [string, Binding] => [
        name,
        { value: inputs[index] },
      ]),
    );
    if (++this.depth > MAXIMUM_DEPTH) throw OPEN;
    const completion = this.run(definition.body, { names, outer: target.environment });
    this.depth--;
    if (completion?.kind !== "return") throw OPEN;
    return completion.value;
  }

  callMember(
    callee: RuleExpression & { kind: "member" },
    expressions: RuleExpression[],
    environment: Environment | Outside,
  ): unknown {
    const isHelper = callee.object.kind === "name" && callee.object.name === "H";
    if (isHelper) {
      if (!this.scope.names.has(callee.property)) throw OPEN;
      const values = expressions.map((input) => this.evaluate(input, environment));
      return Reflect.apply(
        Reflect.get(this.scope.helpers, callee.property),
        this.scope.helpers,
        values,
      );
    }
    const isPushed =
      callee.property === "push" &&
      callee.object.kind === "name" &&
      this.isInside(callee.object.name, environment);
    const object = this.evaluate(callee.object, environment);
    const inputs = expressions.map((input) => this.evaluate(input, environment));
    if (!Array.isArray(object)) throw OPEN;
    if (isPushed) return object.push(...inputs);
    if (callee.property === "slice" && inputs.length === 0) return object.slice();
    throw OPEN;
  }

  run(statements: RuleStatement[], outer: Environment | Outside): Completion | undefined {
    const environment = "names" in outer ? outer : { names: new Map<string, Binding>(), outer };
    for (const statement of statements) {
      const completion = this.runStatement(statement, environment);
      if (completion !== undefined) return completion;
    }
    return undefined;
  }

  runStatement(statement: RuleStatement, environment: Environment): Completion | undefined {
    if (--this.scope.steps < this.end) throw OPEN;
    switch (statement.kind) {
      case "declare":
        for (const declaration of statement.declarations) {
          const initial = declaration.value;
          environment.names.set(declaration.name, {
            value: initial === undefined ? undefined : this.evaluate(initial, environment),
          });
        }
        return undefined;
      case "evaluate":
        this.evaluate(statement.expression, environment);
        return undefined;
      case "return":
        if (statement.value === undefined) throw OPEN;
        return { kind: "return", value: this.evaluate(statement.value, environment) };
      case "if": {
        const body = this.evaluate(statement.test, environment) ? statement.pass : statement.fail;
        return body && this.runStatement(body, environment);
      }
      case "block":
        return this.run(statement.body, { names: new Map(), outer: environment });
      case "for":
        return this.runLoop(statement, { names: new Map(), outer: environment });
      case "break":
        if (statement.label !== undefined) throw OPEN;
        return BREAK;
      case "continue":
        return CONTINUE;
    }
    throw OPEN;
  }

  runLoop(
    statement: RuleStatement & { kind: "for" },
    environment: Environment,
  ): Completion | undefined {
    if (statement.start !== undefined) this.runStatement(statement.start, environment);
    while (statement.test === undefined || this.evaluate(statement.test, environment)) {
      const completion = this.runStatement(statement.body, environment);
      if (completion?.kind === "return") return completion;
      if (completion?.kind === "break") return undefined;
      if (statement.step !== undefined) this.evaluate(statement.step, environment);
    }
    return undefined;
  }
}

const isWord = (value: unknown) => typeof value === "number" && Object.is(value | 0, value);

const isConstant = (value: unknown): boolean =>
  typeof value === "boolean" || isWord(value) || (Array.isArray(value) && value.every(isConstant));

/** Returns the value of an expression that reads only constants, or undefined if it reads anything else. */
export const evaluateConstant = (
  expression: RuleExpression,
  outside: Outside,
  scope: ConstantScope,
): unknown => {
  if (scope.steps <= 0) return undefined;
  try {
    const value = new ConstantEvaluator(scope).evaluate(expression, outside);
    return isConstant(value) ? value : undefined;
  } catch (error) {
    if (isError(error)) throw error;
    return undefined;
  }
};
