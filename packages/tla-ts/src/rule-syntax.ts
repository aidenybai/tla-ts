export type RuleExpression =
  | { kind: "constant"; value: unknown }
  | { kind: "name"; name: string }
  | { kind: "unary"; operator: string; operand: RuleExpression }
  | { kind: "binary"; operator: string; left: RuleExpression; right: RuleExpression }
  | { kind: "conditional"; test: RuleExpression; pass: RuleExpression; fail: RuleExpression }
  | { kind: "assign"; target: RuleExpression; operator: string; value: RuleExpression }
  | { kind: "member"; object: RuleExpression; property: string }
  | { kind: "index"; object: RuleExpression; index: RuleExpression }
  | { kind: "call"; callee: RuleExpression; inputs: RuleExpression[] }
  | { kind: "array"; items: RuleExpression[] }
  | { kind: "function"; parameters: string[]; body: RuleStatement[] };

/** A variable that `??=` sets where it is first needed. */
export interface RuleLazy {
  uses: number;
  depth: number;
  /** Whether more than one place, or a place that can run again, needs the value. */
  isShared: boolean;
}

export interface RuleDeclaration {
  name: string;
  value: RuleExpression | undefined;
  lazy: RuleLazy | undefined;
}

export interface RuleCase {
  value: RuleExpression | undefined;
  body: RuleStatement[];
}

export type RuleStatement =
  | { kind: "declare"; declarations: RuleDeclaration[] }
  | { kind: "if"; test: RuleExpression; pass: RuleStatement; fail: RuleStatement | undefined }
  | {
      kind: "for";
      start: RuleStatement | undefined;
      test: RuleExpression | undefined;
      step: RuleExpression | undefined;
      body: RuleStatement;
    }
  | { kind: "block"; body: RuleStatement[] }
  | { kind: "switch"; value: RuleExpression; cases: RuleCase[] }
  | { kind: "return"; value: RuleExpression | undefined }
  | { kind: "break"; label: string | undefined }
  | { kind: "labeled"; label: string; body: RuleStatement }
  | { kind: "continue" }
  | { kind: "evaluate"; expression: RuleExpression };

export class UnsupportedRule extends Error {}

const TOKEN =
  /\s+|\/\*.*?\*\/|(0x[\da-fA-F]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)|([A-Za-z_$][\w$]*)|(>>>=|\?\?=|===|!==|>>>|<<=|>>=|\*\*|=>|<=|>=|==|!=|&&|\|\||\?\?|\+\+|--|<<|>>|[-+*/%&|^]=|[-+*/%&|^~!<>=?:;,.()[\]{}])/suy;

const PRECEDENCE: Record<string, number> = {
  "??": 1,
  "||": 2,
  "&&": 3,
  "|": 4,
  "^": 5,
  "&": 6,
  "===": 7,
  "!==": 7,
  "<": 8,
  ">": 8,
  "<=": 8,
  ">=": 8,
  "<<": 9,
  ">>": 9,
  ">>>": 9,
  "+": 10,
  "-": 10,
  "*": 11,
  "/": 11,
  "%": 11,
};
const ASSIGNMENTS = new Set(["=", "+=", "-=", "*=", "|=", "&=", "^=", "<<=", ">>=", ">>>=", "??="]);
const LITERALS = new Map<string, unknown>([
  ["true", true],
  ["false", false],
  ["undefined", undefined],
]);

const getClosings = (tokens: string[]) => {
  const closings = new Int32Array(tokens.length);
  const open: number[] = [];
  for (let index = 0; index < tokens.length; index++) {
    if (tokens[index] === "(") open.push(index);
    else if (tokens[index] === ")") closings[open.pop() ?? index] = index;
  }
  return closings;
};

const getTokens = (source: string, pattern: RegExp) => {
  const tokens: string[] = [];
  pattern.lastIndex = 0;
  while (pattern.lastIndex < source.length) {
    const position = pattern.lastIndex;
    const match = pattern.exec(source);
    if (match === null) throw new UnsupportedRule(source.slice(position, position + 20));
    const token = match[1] ?? match[2] ?? match[3];
    if (token !== undefined) tokens.push(token);
  }
  return tokens;
};

export const ONE: RuleExpression = { kind: "constant", value: 1 };

const LOOP = "for (let index = 0; index < items.length; index++)";
const ARRAY_METHODS = new Map([
  [
    "every",
    `(items, test) => { ${LOOP} { if (!test(items[index], index)) return false; } return true; }`,
  ],
  [
    "some",
    `(items, test) => { ${LOOP} { if (test(items[index], index)) return true; } return false; }`,
  ],
  [
    "map",
    `(items, get) => { const result = []; ${LOOP} result.push(get(items[index], index)); return result; }`,
  ],
  [
    "filter",
    `(items, test) => { const result = []; ${LOOP} { const item = items[index]; if (test(item, index)) result.push(item); } return result; }`,
  ],
  [
    "includes",
    `(items, value) => { ${LOOP} if (items[index] === value) return true; return false; }`,
  ],
  [
    "reduce",
    `(items, next, start) => { let result = start; ${LOOP} result = next(result, items[index], index); return result; }`,
  ],
]);

const HELPER_CODE = new Map([
  ["isInInterval", "(item, low, high) => item >= low && item <= high"],
  [
    "lookupMask",
    "(map, key) => H.has(map[0], key) ? map[1][H.count(map[0] & ((1 << key) - 1))] : H.deopt()",
  ],
  [
    "combineMasks",
    "(left, right) => { const keys = left[0] | right[0]; const values = []; for (let rest = keys; rest !== 0; rest &= rest - 1) { const bit = rest & -rest; if ((left[0] & bit) !== 0) values.push(left[1][H.count(left[0] & (bit - 1))]); else values.push(right[1][H.count(right[0] & (bit - 1))]); } return [keys, values]; }",
  ],
  [
    "fromSequence",
    "(values) => { if (values.length > H.maximumSetSize()) H.deopt(); if (values.length > 0 && values.length <= H.sequenceKeys.length) return [H.sequenceKeys[values.length - 1], values]; const keys = []; for (let index = 1; index <= values.length; index++) keys.push(index); return [keys, values]; }",
  ],
  [
    "toSequence",
    "(map) => { for (let index = 0; index < map[0].length; index++) if (map[0][index] !== index + 1) H.deopt(); return map[1]; }",
  ],
  ["fromSequenceMask", "(values) => [H.range(1, values.length), values]"],
  ["toSequenceMask", "(map) => map[0] === H.range(1, map[1].length) ? map[1] : H.deopt()"],
  ["findMaskKey", "(mask, key) => H.has(mask, key) ? H.count(mask & ((1 << key) - 1)) : -1"],
]);

const isHelpers = (value: RuleExpression) => value.kind === "name" && value.name === "H";

const getCall = (callee: RuleExpression, inputs: RuleExpression[]): RuleExpression => {
  if (callee.kind === "member" && isHelpers(callee.object)) {
    const code = HELPER_CODE.get(callee.property);
    if (code === undefined) return { kind: "call", callee, inputs };
    return { kind: "call", callee: new RuleParser(code).getExpression(), inputs };
  }
  const method = callee.kind === "member" ? ARRAY_METHODS.get(callee.property) : undefined;
  if (method === undefined || callee.kind !== "member") return { kind: "call", callee, inputs };
  if (inputs.length !== (callee.property === "reduce" ? 2 : 1)) {
    throw new UnsupportedRule(callee.property);
  }
  return {
    kind: "call",
    callee: new RuleParser(method).getExpression(),
    inputs: [callee.object, ...inputs],
  };
};

export class RuleParser {
  readonly tokens: string[];
  readonly closings: Int32Array;
  position: number;
  depth: number;
  lazies: Map<string, RuleLazy>;

  constructor(source: string, pattern = TOKEN) {
    this.tokens = getTokens(source, pattern);
    this.closings = getClosings(this.tokens);
    this.position = 0;
    this.depth = 0;
    this.lazies = new Map();
  }

  isNext(token: string) {
    return this.tokens[this.position] === token;
  }

  skip(token: string) {
    if (!this.isNext(token)) return false;
    this.position++;
    return true;
  }

  expect(token: string) {
    if (!this.skip(token)) {
      throw new UnsupportedRule(`${token} before ${this.tokens[this.position]}`);
    }
  }

  getName() {
    const name = this.tokens[this.position++];
    if (name === undefined || !/^[A-Za-z_$]/u.test(name)) throw new UnsupportedRule(`${name}`);
    return name;
  }

  isFunctionNext() {
    return this.tokens[this.closings[this.position] + 1] === "=>";
  }

  getStatements(end: string | undefined) {
    const body: RuleStatement[] = [];
    while (this.position < this.tokens.length && (end === undefined || !this.isNext(end))) {
      if (!this.skip(";")) body.push(this.getStatement());
    }
    if (end !== undefined) this.expect(end);
    return body;
  }

  getDeclarations(): RuleStatement {
    const declarations: RuleDeclaration[] = [];
    do {
      const name = this.getName();
      if (this.skip("=")) {
        declarations.push({ name, value: this.getExpression(), lazy: undefined });
      } else {
        declarations.push({ name, value: undefined, lazy: this.createLazy(name) });
      }
    } while (this.skip(","));
    return { kind: "declare", declarations };
  }

  getStatement(): RuleStatement {
    if (this.skip("{")) return { kind: "block", body: this.getStatements("}") };
    if (this.skip(";")) return { kind: "block", body: [] };
    if (this.skip("const") || this.skip("let")) return this.getDeclarations();
    if (this.skip("if")) {
      this.expect("(");
      const test = this.getSequence();
      this.expect(")");
      const pass = this.getStatement();
      this.skip(";");
      return { kind: "if", test, pass, fail: this.skip("else") ? this.getStatement() : undefined };
    }
    if (this.skip("for")) {
      this.expect("(");
      const start = this.isNext(";")
        ? undefined
        : this.skip("let") || this.skip("const")
          ? this.getDeclarations()
          : this.getStatement();
      this.skip(";");
      this.depth++;
      const test = this.isNext(";") ? undefined : this.getSequence();
      this.expect(";");
      const step = this.isNext(")") ? undefined : this.getSequence();
      this.expect(")");
      const body = this.getStatement();
      this.depth--;
      return { kind: "for", start, test, step, body };
    }
    if (this.skip("return")) {
      const isEmpty = this.isNext(";") || this.isNext("}");
      return { kind: "return", value: isEmpty ? undefined : this.getSequence() };
    }
    if (this.skip("switch")) {
      this.expect("(");
      const value = this.getSequence();
      this.expect(")");
      this.expect("{");
      const cases: RuleCase[] = [];
      while (!this.skip("}")) {
        const isDefault = this.skip("default");
        if (!isDefault) this.expect("case");
        const test = isDefault ? undefined : this.getExpression();
        this.expect(":");
        const body: RuleStatement[] = [];
        while (!this.isNext("case") && !this.isNext("default") && !this.isNext("}")) {
          if (!this.skip(";")) body.push(this.getStatement());
        }
        cases.push({ value: test, body });
      }
      return { kind: "switch", value, cases };
    }
    if (this.skip("break")) {
      const isPlain = this.isNext(";") || this.isNext("}");
      return { kind: "break", label: isPlain ? undefined : this.getName() };
    }
    if (this.skip("continue")) return { kind: "continue" };
    const expression = this.getSequence();
    if (expression.kind === "name" && this.skip(":")) {
      return { kind: "labeled", label: expression.name, body: this.getStatement() };
    }
    return { kind: "evaluate", expression };
  }

  getSequence(): RuleExpression {
    let expression = this.getExpression();
    while (this.skip(",")) {
      expression = { kind: "binary", operator: ",", left: expression, right: this.getExpression() };
    }
    return expression;
  }

  getExpression(): RuleExpression {
    const left = this.getBinary(0);
    if (this.skip("?")) {
      const pass = this.getExpression();
      this.expect(":");
      return { kind: "conditional", test: left, pass, fail: this.getExpression() };
    }
    const operator = this.tokens[this.position];
    if (!ASSIGNMENTS.has(operator)) return left;
    this.position++;
    if (operator === "??=" && left.kind === "name") this.addLazyUse(left.name);
    return {
      kind: "assign",
      target: left,
      operator: operator.slice(0, -1),
      value: this.getExpression(),
    };
  }

  addLazyUse(name: string) {
    const lazy = this.lazies.get(name);
    if (lazy === undefined) throw new UnsupportedRule("lazy value");
    if (++lazy.uses > 1 || this.depth > lazy.depth) lazy.isShared = true;
  }

  createLazy(name: string) {
    const lazy = { uses: 0, depth: this.depth, isShared: false };
    this.lazies.set(name, lazy);
    return lazy;
  }

  getBinary(minimum: number): RuleExpression {
    let left = this.getUnary();
    for (;;) {
      const operator = this.tokens[this.position];
      const precedence = PRECEDENCE[operator] ?? 0;
      if (precedence <= minimum) return left;
      this.position++;
      left = { kind: "binary", operator, left, right: this.getBinary(precedence) };
    }
  }

  getUnary(): RuleExpression {
    for (const operator of ["!", "~", "-", "+"]) {
      if (this.skip(operator)) return { kind: "unary", operator, operand: this.getUnary() };
    }
    for (const [token, operator] of [
      ["++", "+"],
      ["--", "-"],
    ]) {
      if (this.skip(token)) {
        return { kind: "assign", target: this.getUnary(), operator, value: ONE };
      }
    }
    return this.getPostfix();
  }

  getPostfix(): RuleExpression {
    let expression = this.getPrimary();
    for (;;) {
      if (this.skip(".")) {
        expression = { kind: "member", object: expression, property: this.getName() };
      } else if (this.skip("[")) {
        expression = { kind: "index", object: expression, index: this.getSequence() };
        this.expect("]");
      } else if (this.skip("(")) {
        expression = this.createCall(expression, this.getInputs());
      } else if (this.isNext("++") || this.isNext("--")) {
        const operator = this.tokens[this.position++][0];
        return {
          kind: "binary",
          operator: operator === "+" ? "-" : "+",
          left: { kind: "assign", target: expression, operator, value: ONE },
          right: ONE,
        };
      } else {
        return expression;
      }
    }
  }

  createCall(callee: RuleExpression, inputs: RuleExpression[]) {
    return getCall(callee, inputs);
  }

  getInputs() {
    const inputs: RuleExpression[] = [];
    while (!this.skip(")")) {
      inputs.push(this.getExpression());
      if (!this.isNext(")")) this.expect(",");
    }
    return inputs;
  }

  getFunction(): RuleExpression {
    const parameters: string[] = [];
    this.expect("(");
    while (!this.skip(")")) {
      parameters.push(this.getName());
      this.skip(",");
    }
    this.expect("=>");
    this.depth++;
    const body: RuleStatement[] = this.skip("{")
      ? this.getStatements("}")
      : [{ kind: "return", value: this.getExpression() }];
    this.depth--;
    return { kind: "function", parameters, body };
  }

  getPrimary(): RuleExpression {
    if (this.isNext("(")) {
      if (this.isFunctionNext()) return this.getFunction();
      this.expect("(");
      const expression = this.getSequence();
      this.expect(")");
      return expression;
    }
    this.skip("new");
    if (this.skip("[")) {
      const items: RuleExpression[] = [];
      while (!this.skip("]")) {
        items.push(this.getExpression());
        this.skip(",");
      }
      return { kind: "array", items };
    }
    const token = this.tokens[this.position];
    if (token !== undefined && /^\d/u.test(token)) {
      this.position++;
      return { kind: "constant", value: Number(token) };
    }
    const name = this.getName();
    return LITERALS.has(name)
      ? { kind: "constant", value: LITERALS.get(name) }
      : { kind: "name", name };
  }
}

export const parseRule = (source: string) => new RuleParser(source).getStatements(undefined);
