import { TlaInvariantError } from "../../errors";
import { getPresent } from "../../get-present";

const IS_COMMUTATIVE = true;

export type Sort = "Bool" | "Int" | "Num" | "String";

export type Constant = boolean | number | string;

interface Operation {
  sort: Sort;
  smt: string | undefined;
  isCommutative?: boolean;
  compute: (constants: readonly Constant[]) => Constant;
}

export interface LiteralTerm {
  kind: "literal";
  id: number;
  sort: Sort;
  value: Constant;
}

export interface SymbolTerm {
  kind: "symbol";
  id: number;
  sort: Sort;
}

interface ApplicationTerm {
  kind: "application";
  id: number;
  sort: Sort;
  operator: Operator;
  operands: readonly Term[];
}

export type Term = LiteralTerm | SymbolTerm | ApplicationTerm;

export type Assignment = ReadonlyMap<Term, Constant>;

export const EMPTY_CONSTANTS: Record<Sort, Constant> = { Bool: false, Int: 0, Num: 0, String: "" };

const toNumber = (constant: Constant) => {
  if (typeof constant !== "number") throw new TlaInvariantError("A number term isn't a number");
  return constant;
};

const toText = (constant: Constant) => {
  if (typeof constant !== "string") throw new TlaInvariantError("A string term isn't a string");
  return constant;
};

const isTrue = (constant: Constant) => constant === true;

const define = (
  sort: Sort,
  smt: string | undefined,
  compute: Operation["compute"],
  isCommutative?: boolean,
): Operation => ({ sort, smt, compute, isCommutative });

const defineUnary = (sort: Sort, smt: string | undefined, compute: (value: number) => Constant) =>
  define(sort, smt, (constants) => compute(toNumber(constants[0])));

const defineBinary = (
  sort: Sort,
  smt: string | undefined,
  compute: (left: number, right: number) => Constant,
  isCommutative?: boolean,
) =>
  define(
    sort,
    smt,
    (constants) => compute(toNumber(constants[0]), toNumber(constants[1])),
    isCommutative,
  );

const defineText = (sort: Sort, smt: string, compute: (left: string, right: string) => Constant) =>
  define(sort, smt, (constants) => compute(toText(constants[0]), toText(constants[1])));

const OPERATIONS = {
  and: define("Bool", "and", (constants) => constants.every(isTrue)),
  not: define("Bool", "not", (constants) => !isTrue(constants[0])),
  choose: define("Bool", "ite", (constants) =>
    isTrue(constants[0]) ? constants[1] : constants[2],
  ),
  equal: define("Bool", "=", (constants) => Object.is(constants[0], constants[1]), IS_COMMUTATIVE),
  add: defineBinary("Num", "fp.add RNE", (left, right) => left + right, IS_COMMUTATIVE),
  subtract: defineBinary("Num", "fp.sub RNE", (left, right) => left - right),
  multiply: defineBinary("Num", "fp.mul RNE", (left, right) => left * right, IS_COMMUTATIVE),
  divide: defineBinary("Num", "fp.div RNE", (left, right) => left / right),
  negate: defineUnary("Num", "fp.neg", (value) => -value),
  absolute: defineUnary("Num", "fp.abs", Math.abs),
  root: defineUnary("Num", "fp.sqrt RNE", Math.sqrt),
  floor: defineUnary("Num", "fp.roundToIntegral RTN", Math.floor),
  ceiling: defineUnary("Num", "fp.roundToIntegral RTP", Math.ceil),
  truncate: defineUnary("Num", "fp.roundToIntegral RTZ", Math.trunc),
  larger: defineBinary("Num", "larger", (left, right) => Math.max(left, right), IS_COMMUTATIVE),
  smaller: defineBinary("Num", "smaller", (left, right) => Math.min(left, right), IS_COMMUTATIVE),
  isNaN: defineUnary("Bool", "fp.isNaN", Number.isNaN),
  isLess: defineBinary("Bool", "fp.lt", (left, right) => left < right),
  isAtMost: defineBinary("Bool", "fp.leq", (left, right) => left <= right),
  isSameNumber: defineBinary("Bool", "fp.eq", (left, right) => left === right, IS_COMMUTATIVE),
  isLessCount: defineBinary("Bool", "<", (left, right) => left < right),
  getLength: define("Int", "str.len", (constants) => toText(constants[0]).length),
  toFloat: defineUnary("Num", "toFloat", (value) => value),
  concatenate: defineText("String", "str.++", (left, right) => left + right),
  startsWith: defineText("Bool", "startsWith", (text, part) => text.startsWith(part)),
  endsWith: defineText("Bool", "endsWith", (text, part) => text.endsWith(part)),
  includes: defineText("Bool", "str.contains", (text, part) => text.includes(part)),
  isTextLess: defineText("Bool", "str.<", (left, right) => left < right),
  remainder: defineBinary("Num", undefined, (left, right) => left % right),
  power: defineBinary("Num", undefined, (left, right) => left ** right),
  round: defineUnary("Num", undefined, Math.round),
  bitAnd: defineBinary("Num", undefined, (left, right) => left & right, IS_COMMUTATIVE),
  bitOr: defineBinary("Num", undefined, (left, right) => left | right, IS_COMMUTATIVE),
  bitXor: defineBinary("Num", undefined, (left, right) => left ^ right, IS_COMMUTATIVE),
  shiftLeft: defineBinary("Num", undefined, (left, right) => left << right),
  shiftRight: defineBinary("Num", undefined, (left, right) => left >> right),
  shiftRightUnsigned: defineBinary("Num", undefined, (left, right) => left >>> right),
  formatNumber: defineUnary("String", undefined, String),
  parseNumber: define("Num", undefined, (constants) => Number(toText(constants[0]))),
  lowerCase: define("String", undefined, (constants) => toText(constants[0]).toLowerCase()),
  upperCase: define("String", undefined, (constants) => toText(constants[0]).toUpperCase()),
  trim: define("String", undefined, (constants) => toText(constants[0]).trim()),
} satisfies Record<string, Operation>;

export type Operator = keyof typeof OPERATIONS;

const HEADER = `(define-sort Num () Float64)
(define-fun larger ((left Num) (right Num)) Num (ite (or (fp.isNaN left) (fp.isNaN right)) (_ NaN 11 53) (ite (fp.lt left right) right (ite (fp.lt right left) left (ite (fp.isNegative left) right left)))))
(define-fun smaller ((left Num) (right Num)) Num (ite (or (fp.isNaN left) (fp.isNaN right)) (_ NaN 11 53) (ite (fp.lt left right) left (ite (fp.lt right left) right (ite (fp.isNegative left) left right)))))
(define-fun toFloat ((count Int)) Num ((_ to_fp 11 53) RNE (to_real count)))
(define-fun startsWith ((text String) (part String)) Bool (str.prefixof part text))
(define-fun endsWith ((text String) (part String)) Bool (str.suffixof part text))`;

const LITERAL_LEAVES = 16;

const escapeText = (value: string) =>
  Array.from({ length: value.length }, (_value, index) => {
    const unit = value.charCodeAt(index);
    return unit >= 32 && unit < 127 && unit !== 34 && unit !== 92
      ? value[index]
      : `\\u{${unit.toString(16)}}`;
  }).join("");

const formatFloat = (value: number) => {
  if (Number.isNaN(value)) return "(_ NaN 11 53)";
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return `((_ to_fp 11 53) #x${view.getBigUint64(0).toString(16).padStart(16, "0")})`;
};

const formatConstant = (term: LiteralTerm) =>
  typeof term.value === "number"
    ? term.sort === "Num"
      ? formatFloat(term.value)
      : term.value < 0
        ? `(- ${BigInt(-term.value)})`
        : `${BigInt(term.value)}`
    : typeof term.value === "string"
      ? `"${escapeText(term.value)}"`
      : String(term.value);

export const getName = (term: Term) => `t${term.id}`;

export const hasCostlyTerms = (terms: readonly Term[]) =>
  terms.some((term) => term.kind === "application" && isCostly(term));

export const getSubterms = (roots: readonly Term[]) => {
  const found = new Set<Term>();
  const pending = [...roots];
  for (let term = pending.pop(); term !== undefined; term = pending.pop()) {
    if (found.has(term)) continue;
    found.add(term);
    if (term.kind === "application") pending.push(...term.operands);
  }
  return [...found].sort((left, right) => left.id - right.id);
};

const COSTLY_OPERATORS = new Set<Operator>(["multiply", "divide", "root"]);

const isCostly = (term: ApplicationTerm) =>
  COSTLY_OPERATORS.has(term.operator) ||
  ((term.operator === "add" || term.operator === "subtract") &&
    term.operands.every((operand) => operand.kind !== "literal"));

export const formatScript = (terms: readonly Term[], isExact: boolean) => {
  const opaque = new Set<string>();
  const lines = terms.map((term) => {
    if (term.kind === "symbol") return `(declare-const ${getName(term)} ${term.sort})`;
    if (term.kind === "literal") {
      return `(define-fun ${getName(term)} () ${term.sort} ${formatConstant(term)})`;
    }
    const smt = isExact || !isCostly(term) ? OPERATIONS[term.operator].smt : undefined;
    if (smt === undefined) {
      const sorts = term.operands.map((operand) => operand.sort).join(" ");
      opaque.add(`(declare-fun ${term.operator} (${sorts}) ${term.sort})`);
    }
    return `(define-fun ${getName(term)} () ${term.sort} (${smt ?? term.operator} ${term.operands.map(getName).join(" ")}))`;
  });
  return [HEADER, ...opaque, ...lines].join("\n");
};

export const evaluateTerms = (terms: readonly Term[], assignment: Assignment) => {
  const values = new Map<Term, Constant>();
  for (const term of terms) {
    values.set(
      term,
      term.kind === "literal"
        ? term.value
        : term.kind === "symbol"
          ? (assignment.get(term) ?? EMPTY_CONSTANTS[term.sort])
          : OPERATIONS[term.operator].compute(
              term.operands.map((operand) => getPresent(values.get(operand))),
            ),
    );
  }
  return values;
};

const getLiteralLeaves = (term: Term): number =>
  term.kind === "literal"
    ? 1
    : term.kind === "application" && term.operator === "choose"
      ? getLiteralLeaves(term.operands[1]) + getLiteralLeaves(term.operands[2])
      : Infinity;

export const createTerms = () => {
  const table = new Map<string, Term>();
  let nextId = 0;

  const intern = (key: string, create: (id: number) => Term) => {
    const known = table.get(key);
    if (known !== undefined) return known;
    const created = create(nextId++);
    table.set(key, created);
    return created;
  };

  const literal = (sort: Sort, value: Constant) =>
    intern(`${sort} ${Object.is(value, -0) ? "-0" : value}`, (id) => ({
      kind: "literal",
      id,
      sort,
      value,
    }));

  // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
  const TRUE = literal("Bool", true);
  // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
  const FALSE = literal("Bool", false);

  const createSymbol = (sort: Sort): SymbolTerm => ({ kind: "symbol", id: nextId++, sort });

  const applyRaw = (operator: Operator, sort: Sort, operands: readonly Term[]) =>
    intern(`${operator} ${operands.map((operand) => operand.id).join(" ")}`, (id) => ({
      kind: "application",
      id,
      sort,
      operator,
      operands,
    }));

  const not = (term: Term): Term => {
    if (term === TRUE) return FALSE;
    if (term === FALSE) return TRUE;
    return term.kind === "application" && term.operator === "not"
      ? term.operands[0]
      : applyRaw("not", "Bool", [term]);
  };

  const getConjuncts = (term: Term): readonly Term[] =>
    term.kind === "application" && term.operator === "and" ? term.operands : [term];

  const and = (...operands: Term[]): Term => {
    const conjuncts = new Set(operands.flatMap(getConjuncts));
    for (let hasChanged = true; hasChanged;) {
      hasChanged = false;
      for (const conjunct of conjuncts) {
        if (conjunct === FALSE || conjuncts.has(not(conjunct))) return FALSE;
        if (conjunct === TRUE) {
          conjuncts.delete(conjunct);
          continue;
        }
        if (conjunct.kind !== "application" || conjunct.operator !== "not") continue;
        const members = getConjuncts(conjunct.operands[0]);
        if (members.length === 1) continue;
        if (members.some((member) => conjuncts.has(not(member)))) {
          conjuncts.delete(conjunct);
          continue;
        }
        const open = members.filter((member) => !conjuncts.has(member));
        if (open.length === members.length) continue;
        conjuncts.delete(conjunct);
        for (const added of getConjuncts(not(and(...open)))) conjuncts.add(added);
        hasChanged = true;
      }
    }
    if (conjuncts.size === 0) return TRUE;
    const sorted = [...conjuncts].sort((left, right) => left.id - right.id);
    return sorted.length === 1 ? sorted[0] : applyRaw("and", "Bool", sorted);
  };

  const choose = (test: Term, whenTrue: Term, whenFalse: Term): Term => {
    let currentTest = test;
    let currentWhenTrue = whenTrue;
    let currentWhenFalse = whenFalse;
    for (;;) {
      if (currentTest === TRUE || currentWhenTrue === currentWhenFalse) return currentWhenTrue;
      if (currentTest === FALSE) return currentWhenFalse;
      if (currentWhenTrue.sort === "Bool") {
        return and(
          not(and(currentTest, not(currentWhenTrue))),
          not(and(not(currentTest), not(currentWhenFalse))),
        );
      }
      if (currentTest.kind === "application" && currentTest.operator === "not") {
        const nextWhenTrue = currentWhenFalse;
        currentTest = currentTest.operands[0];
        currentWhenFalse = currentWhenTrue;
        currentWhenTrue = nextWhenTrue;
        continue;
      }
      if (currentWhenTrue.kind === "application" && currentWhenTrue.operator === "choose") {
        if (currentWhenTrue.operands[0] === currentTest) {
          currentWhenTrue = currentWhenTrue.operands[1];
          continue;
        }
      }
      if (currentWhenFalse.kind === "application" && currentWhenFalse.operator === "choose") {
        if (currentWhenFalse.operands[0] === currentTest) {
          currentWhenFalse = currentWhenFalse.operands[2];
          continue;
        }
      }
      return applyRaw("choose", currentWhenTrue.sort, [
        currentTest,
        currentWhenTrue,
        currentWhenFalse,
      ]);
    }
  };

  const getCount = (term: Term) =>
    term.kind === "application" && term.operator === "toFloat" ? term.operands[0] : undefined;

  const compareCounts = (operator: Operator, left: Term, right: Term): Term | undefined => {
    const count = getCount(left) ?? getCount(right);
    if (count === undefined) return undefined;
    const round = (term: Term, toInteger: (value: number) => number) =>
      getCount(term) ??
      (term.kind === "literal" && Number.isFinite(term.value)
        ? literal("Int", toInteger(toNumber(term.value)) + 0)
        : undefined);
    const compare = (first: Term, second: Term) => {
      const low = round(first, Math.floor);
      const high = round(second, Math.ceil);
      return low === undefined || high === undefined
        ? undefined
        : applyRaw("isLessCount", "Bool", [low, high]);
    };
    if (operator === "isLess") return compare(left, right);
    if (operator === "isAtMost") {
      const isMore = compare(right, left);
      return isMore === undefined ? undefined : not(isMore);
    }
    if (operator !== "isSameNumber" && operator !== "equal") return undefined;
    const other = getCount(left) === undefined ? left : right;
    if (other.kind === "literal") {
      const isNever =
        !Number.isInteger(other.value) || (operator === "equal" && Object.is(other.value, -0));
      if (isNever) return FALSE;
    }
    const first = round(left, Math.trunc);
    const second = round(right, Math.trunc);
    return first === undefined || second === undefined ? undefined : apply("equal", first, second);
  };

  const apply = (operator: Operator, ...operands: Term[]): Term => {
    if (operator === "and") return and(...operands);
    if (operator === "not") return not(operands[0]);
    if (operator === "choose") return choose(operands[0], operands[1], operands[2]);
    const operation = OPERATIONS[operator];
    const left = operands[0];
    const right = operands[1];
    if (operator === "equal") {
      if (left === right) return TRUE;
      if (left.sort === "Bool") return choose(left, right, not(right));
    }
    const constants = operands.flatMap((operand) =>
      operand.kind === "literal" ? [operand.value] : [],
    );
    if (constants.length === operands.length) {
      return literal(operation.sort, operation.compute(constants));
    }
    if (
      operands.reduce((leaves, operand) => leaves * getLiteralLeaves(operand), 1) <= LITERAL_LEAVES
    ) {
      const index = operands.findIndex((operand) => operand.kind === "application");
      const chosen = operands[index];
      if (chosen.kind === "application") {
        const [test, whenTrue, whenFalse] = chosen.operands;
        return choose(
          test,
          apply(operator, ...operands.with(index, whenTrue)),
          apply(operator, ...operands.with(index, whenFalse)),
        );
      }
    }
    const compared = right === undefined ? undefined : compareCounts(operator, left, right);
    if (compared !== undefined) return compared;
    return applyRaw(
      operator,
      operation.sort,
      operation.isCommutative === true && right.id < left.id ? [right, left] : operands,
    );
  };

  const substitute = (root: Term, replacements: ReadonlyMap<Term, Term>) => {
    const results = new Map<Term, Term>();
    for (const term of getSubterms([root])) {
      const operands =
        term.kind === "application"
          ? term.operands.map((operand) => getPresent(results.get(operand)))
          : [];
      results.set(
        term,
        replacements.get(term) ??
          (term.kind === "application" &&
          operands.some((operand, index) => operand !== term.operands[index])
            ? apply(term.operator, ...operands)
            : term),
      );
    }
    return getPresent(results.get(root));
  };

  return {
    TRUE,
    FALSE,
    literal,
    createSymbol,
    and,
    or: (...operands: Term[]) => not(and(...operands.map(not))),
    not,
    choose,
    apply,
    substitute,
  };
};

export type Terms = ReturnType<typeof createTerms>;
