import { MIXED, RuleLevel } from "./rule-plans";
import {
  ADVANCE,
  ADVANCE_ITEMS,
  ARRAY_FUNCTIONS,
  CONCAT,
  FLAT,
  MISSING,
  NEW_ARRAY,
  PICK,
  PlainFunction,
  SAME,
  SUB_SEQ,
  type ShortSetUse,
} from "./plain-order";
import { toRule } from "./rule-markers";
import {
  hasTarget,
  isJump,
  ItemKind,
  OP_STRIDE,
  Operation,
  simplifyJumps,
  WORD_RESULTS,
} from "./rule-operations";
import { ARRAY_RESULTS, getOperandKind, OperandKind, type RuleRegisters } from "./rule-operands";
import {
  ClosedFunction,
  evaluateConstant,
  type ConstantScope,
  type Outside,
} from "./rule-constants";
import { getEffects, Liveness } from "./rule-liveness";
import { mergeCopies } from "./rule-copies";
import { countFromZero } from "./rule-counts";
import { fuseOperations } from "./rule-fusion";
import { reuseLoads } from "./rule-loads";
import { specializePaths } from "./rule-paths";
import { testLoopsLast } from "./rule-searches";
import {
  ONE,
  parseRule,
  UnsupportedRule,
  type RuleExpression,
  type RuleStatement,
} from "./rule-syntax";
import {
  createNumberList,
  getNumberCount,
  getUsedBits,
  getWordCount,
  joinNumberLists,
  LayoutKind,
  getEvenItem,
  isNumberLayout,
  PACKED_BITS,
  PackedReader,
  PackedWriter,
  tryPackConstant,
  type PackedLayout,
} from "./packed-layout";
import { RowKind, type PackedStates } from "./packed-states";
import {
  ESCAPED,
  HELPERS,
  MASK_BITS,
  MISSING_FIELD,
  RecPool,
  type Plain,
  TEST_ROW_START,
} from "./typed-tier-runtime";

export interface RuleCall {
  target: object;
  method: string;
  /** Registers are numbers. Other inputs are passed as they are. */
  inputs: (number | { value: unknown } | { reference: number } | { boolean: number })[];
}

/** The tables that extend a fingerprint, as `F` in the generated code. */
export interface HashTables {
  slices: Int32Array;
  runs: Int32Array;
  runStarts: Int32Array;
}

/** How a value of the state is stored. */
export type RuleShape = { kind: "word" } | { kind: "boolean" } | ArrayShape;

export interface ArrayShape {
  kind: "array";
  item: RuleShape | undefined;
  fields: RuleShape[];
  /** Set if the value can be `MISSING`. */
  isOptional?: boolean;
  /** Set if the value can also be a number or a boolean. */
  isMixed?: boolean;
  /** How many items the value of a state always has, if it's a function. */
  length?: number;
}

export interface RuleCode {
  /** The operations, then the positions of the registers and references that each recursive call saves. */
  code: number[];
  /** The same operations, where some do the work of the ones after them. */
  fused: number[];
}

export interface RuleProgram extends RuleCode {
  source: string;
  /** The number of operations. */
  size: number;
  /** Compiles the rule again, for a rule that runs often. */
  getFasterCode: () => RuleCode;
  registers: number[];
  references: (Plain | undefined)[];
  tables: (Int32Array | Uint8Array)[];
  calls: RuleCall[];
  emits: number[];
  stateWidth: number;
  /** The places of the variables that the rule reads, in all its states. */
  readInputs: number[];
  /** The level, when the rule reads it, and the register that holds it during a run. */
  level: { value: number } | undefined;
  levelRegister: number;
  pools: RecPool[];
  hasFrames: boolean;
  hashTables: HashTables | undefined;
}

/** A recursive operator that rules call, declared after the operators that it calls. */
export interface RuleOperator {
  name: string;
  code: string;
}

export interface RuleScope {
  operators?: RuleOperator[];
  /** Objects that the rule reads by name, such as its constants. */
  constants: Record<string, unknown>;
  /** Names that hold a state. The words of the first start at register 0. */
  states: string[];
  shapes: RuleShape[];
  hashTables?: HashTables;
  /** Set if `emit` takes a whole state, and not the words of one. */
  isStateEmitted?: boolean;
  /** The shapes of an emitted state, if they aren't those of the states that the rule reads. */
  emittedShapes?: RuleShape[];
  /** A name that holds a list of values. Its place comes after the states. */
  list?: string;
  /** Set if the list holds states. */
  isListOfStates?: boolean;
  /** A name that holds a number. Its place comes after the states. */
  word?: string;
  /** Set if the rule returns a number, and not whether a predicate holds. */
  isWordReturned?: boolean;
  /** Set if states are rows of words, and not an item for each variable. */
  packed?: PackedStates;
}

type Value =
  | { kind: "constant"; value: unknown }
  | { kind: "register"; register: number; isBoolean: boolean; isVariable: boolean }
  | { kind: "unsigned"; register: number }
  | { kind: "field"; register: number; shift: number; mask: number }
  | { kind: "biased"; field: Value & { kind: "field" }; low: number }
  | {
      kind: "array";
      register: number;
      shape: ArrayShape;
      isVariable: boolean;
      /** Set if the value is part of a state, which nothing changes. */
      isStored?: boolean;
    }
  | {
      kind: "packed";
      layout: PackedLayout;
      register: number;
      shift: number;
      isAlone: boolean;
      /** Set for a copy that the rule changes in place. */
      owner?: OwnedPlace;
    }
  | Draft
  | { kind: "joined"; lists: Draft }
  | { kind: "hashed"; register: number; shape: ArrayShape }
  | RecordWords
  | { kind: "expanded"; pool: RecPool; words: RecordWords }
  | { kind: "record"; pool: RecPool; id: number; isVariable: boolean }
  | { kind: "ids"; pool: RecPool; table: number; count: number }
  | { kind: "state"; start: number }
  | { kind: "tuple"; items: Value[] }
  | { kind: "function"; definition: RuleExpression & { kind: "function" }; scopes: Scope[] };

interface RecordWords {
  kind: "records";
  registers: number[];
}

interface Draft {
  kind: "draft";
  node: object;
  /** Undefined for an item that is still the one of the source. */
  items: (Value | undefined)[];
  source: (Value & { kind: "packed" }) | undefined;
  /** The branch that made the array, which alone can change it. */
  path: object;
  /** Set once an operation has made the array. */
  isFrozen: boolean;
}

interface PackedPlace {
  layout: PackedLayout;
  register: number;
}

interface OwnedPlace extends PackedPlace {
  node: object;
  /** The copy that holds this one, which changes with it. */
  parent: { owner: OwnedPlace | Draft; index: Value; path: object } | undefined;
  /** How often the code adds an item, and the loops around the code that made the list. */
  added: number;
  repeated: number;
}

interface GrownList {
  layout: PackedLayout;
  /** Whether nothing has shown yet which layout its users want. */
  isGuess: boolean;
}

interface ItemTables {
  words: number[];
  shifts: Int32Array;
  masks: Int32Array[];
}

interface PaddedTable {
  low: number;
  size: number;
  places: Int32Array;
}

interface Holder {
  node: object;
  shape: ArrayShape | undefined;
  isBoolean: boolean | undefined;
  packed: PackedPlace | undefined;
}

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
  packed: PackedPlace | undefined;
  /** Set if the register holds the number of a record in this pool. */
  pool: RecPool | undefined;
  /** The items of an array that a lazy variable keeps in registers. */
  kept: Value[] | undefined;
  isLazy: boolean;
  /** The register that tells if `??=` has computed the value, or -1 if only one place needs it. */
  flag: number;
}

interface Label {
  position: number;
  jumps: number[];
}

interface Fact {
  key: string;
  value: number;
  previous: Fact | undefined;
  depth: number;
}

const MAXIMUM_FACTS = 256;
const MAXIMUM_KNOWN_ITEMS = 64;
const MAXIMUM_CHOSEN_ITEMS = 8;
const MAXIMUM_TABLE_BITS = 10;
const MAXIMUM_NUMBERS = 32;
const MAXIMUM_COMPARED = 4;
const MAXIMUM_POSITIONS = 1024;
const GROWN_HIGH = 31;
const GROWN_ITEMS = 5;

const getSharedFact = (left: Fact | undefined, right: Fact | undefined): Fact | undefined => {
  let first = left;
  let second = right;
  while (first !== second) {
    if (first === undefined || second === undefined) return undefined;
    if (first.depth >= second.depth) first = first.previous;
    else second = second.previous;
  }
  return first;
};

interface Exit {
  node: object;
  pass: Label;
  fail: Label;
  end: Label;
  /** -1 if the function is a condition, which jumps instead of returning a value. */
  register: number;
  reference: number;
  shape: ArrayShape | undefined;
  isBoolean: boolean | undefined;
  packed: PackedPlace | undefined;
  /** A function that the function returns, or an array that is its only result. */
  returned?: Value;
  /** The range of the numbers that the function returns. */
  range?: Range;
}

interface Recursion {
  parameters: RecursionParameter[];
  result: RuleShape | undefined;
  /** Whether no call has shown that result yet. */
  isGuess: boolean;
  /** How many of `RESULT_GUESSES` were wrong. */
  wrongGuesses: number;
}

interface RecursionParameter {
  name: string;
  /** What the calls so far gave to the parameter, if that was an array. */
  shape: ArrayShape | undefined;
}

interface Subroutine {
  definition: object;
  scopes: Scope[];
  /** The number of inlined calls around it. */
  depth: number;
  entry: Label;
  frame: number;
  parameters: Variable[];
  exit: Exit;
  /** The shape of the result that the calls inside it expect. */
  expected: RuleShape | undefined;
}

interface Loop {
  exit: Label;
  next: Label;
}

const MAXIMUM_CODE = 1 << 18;
const MAXIMUM_WORK = 1 << 19;
const MAXIMUM_TURNS = [64, 8, 3, 0, 0, 0];
const SHORT_TURN_OPERATIONS = [0, 0, 0, 24, 12, 0];
const MAXIMUM_SHORT_TURNS = 3;
const UNROLLED_CODE = 1 << 17;
const MAXIMUM_RESTARTS = 400;
const UNKNOWN_ARRAY: ArrayShape = { kind: "array", item: undefined, fields: [] };
const RESULT_GUESSES: RuleShape[] = [{ kind: "word" }, { kind: "boolean" }, UNKNOWN_ARRAY];
const BOOLEAN_OPERATORS = new Set(["===", "!==", "<", ">", "<=", ">=", "&&", "||"]);
const MAXIMUM_CALL_DEPTH = 64;
const MAXIMUM_INLINE_TURNS = 2;
const MAXIMUM_CONSTANT_TURNS = 16;
const MAXIMUM_CONSTANT_STEPS = 1 << 18;
const CONSTANT_TABLES = new Set(["K", "D", "R", "RI", "B", "S", "L"]);

const PURE_HELPERS = new Set([
  "countShared",
  "countKept",
  "packPick",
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
  "getTestRow",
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
  "isIn",
  "selectionCount",
  "subsetMask",
  "nextSelection",
  "position",
  "index",
  "getSequenceLength",
  "isSubsetOfInterval",
  "compareMixed",
  "sameClashing",
  "compareClashing",
  "compareOption",
  "compareStrMasks",
  "countFunctions",
  "maximumSetSize",
]);
const LIST_ITEMS = new Map<string, RuleShape>([
  ["strBits", { kind: "word" }],
  ["bitIds", { kind: "word" }],
  ["subsetMasks", { kind: "word" }],
  ["subsetStrMasks", { kind: "word" }],
  ["elements", MIXED],
  ["expand", MIXED],
  ["subtract", MIXED],
  ["pack", { kind: "word" }],
  ["withRecord", { kind: "word" }],
  ["withoutRecord", { kind: "word" }],
  ["withRecords", { kind: "word" }],
  ["withoutRecords", { kind: "word" }],
  ["functionsOn", MIXED],
  ["sequences", MIXED],
]);
const POOL_LISTS = new Set(["expand", "copyIds", "selectIds"]);
const ARRAY_HELPERS = new Set(["append", "tail", "setAt"]);
const CONSTANT_HELPERS = new Set([...PURE_HELPERS, ...ARRAY_HELPERS]);
const RECORD_HELPERS = new Set([
  "has",
  "lookup",
  "bit",
  "bit2",
  "bit3",
  "has2",
  "has3",
  "maskOf",
  "maskOf2",
  "maskOf3",
  "rankMask",
  "getFirstId",
  "getField",
  "selectIds",
  "compareMasks",
  "hasRecord",
  "countGroups",
  "countMaskGroups",
]);
const FIXED_TABLES = new Set(["sequenceKeys", "fast2", "fast3", "testTables", "EMPTY"]);
const MAXIMUM_SHAPE_DEPTH = 8;
const THROWING_HELPERS = new Set(["deopt", "fnWide"]);
const ESCAPE = {
  escape: () => {
    throw ESCAPED;
  },
};
const BOOLEAN_HELPERS = new Set([
  "has",
  "has2",
  "has3",
  "isInInterval",
  "packGetBool",
  "allPackedInMask",
  "allInMask",
  "isIn",
  "isSubsetOfInterval",
  "sameClashing",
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
  ["modulo", Operation.Modulo],
  ["divide", Operation.Divide],
]);
const COMPARISONS = new Set(["===", "!==", "<", "<=", ">", ">="]);
const PLAIN_OPERATORS = new Set([...COMPARISONS, "|", "&", "^", "<<", ">>", ">>>"]);

const isPlain = (expression: RuleExpression): boolean => {
  switch (expression.kind) {
    case "constant":
    case "name":
      return true;
    case "binary":
      return (
        PLAIN_OPERATORS.has(expression.operator) &&
        isPlain(expression.left) &&
        isPlain(expression.right)
      );
    case "index":
      return isPlain(expression.object) && isPlain(expression.index);
    case "call":
      return (
        expression.callee.kind === "member" &&
        expression.callee.property === "sameScalars" &&
        expression.inputs.every(isPlain)
      );
    default:
      return false;
  }
};

const getJoinedTests = (expression: RuleExpression): RuleExpression[] | undefined => {
  const tests: RuleExpression[] = [];
  let rest = expression;
  while (rest.kind === "binary" && rest.operator === "&") {
    const test = rest.right;
    const isTest =
      test.kind === "call" || (test.kind === "binary" && COMPARISONS.has(test.operator));
    if (!isTest || !isPlain(test)) return undefined;
    tests.push(test);
    rest = rest.left;
  }
  const isJoined = tests.length > 0 && rest.kind === "constant" && rest.value === 1;
  return isJoined ? tests.reverse() : undefined;
};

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

const isUnknownShape = (shape: ArrayShape) =>
  shape.item === undefined && shape.fields.length === 0 && shape.isMixed !== true;

const isMissing = (value: Value) => value.kind === "constant" && value.value === undefined;

const isSameShape = (
  left: RuleShape | undefined,
  right: RuleShape | undefined,
  depth = 0,
): boolean => {
  if (left === right) return true;
  if (left === undefined || right === undefined || depth > MAXIMUM_SHAPE_DEPTH) return false;
  if (left.kind !== "array" || right.kind !== "array") return left.kind === right.kind;
  return (
    left.isMixed === right.isMixed &&
    isSameShape(left.item, right.item, depth + 1) &&
    left.fields.length === right.fields.length &&
    left.fields.every((field, index) => isSameShape(field, right.fields[index], depth + 1))
  );
};

const joinItems = (left: RuleShape, right: RuleShape, depth: number): RuleShape => {
  if (isSameShape(left, right)) return left;
  return left.kind === "array" && right.kind === "array" ? joinShapes(left, right, depth) : MIXED;
};

const joinShapes = (left: ArrayShape | undefined, right: ArrayShape, depth = 0): ArrayShape => {
  if (left === undefined || isUnknownShape(left)) return right;
  if (isUnknownShape(right) || isSameShape(left, right)) return left;
  if (left.isMixed === true || right.isMixed === true || depth > MAXIMUM_SHAPE_DEPTH) return MIXED;
  const isTuple = left.fields.length === right.fields.length && left.fields.length > 0;
  if (isTuple) {
    const fields = left.fields.map((field, index) =>
      joinItems(field, right.fields[index], depth + 1),
    );
    return { kind: "array", item: undefined, fields };
  }
  const items = [left, right].flatMap((shape) =>
    shape.item === undefined ? shape.fields : [shape.item],
  );
  const item = items.reduce((joined, next) => joinItems(joined, next, depth + 1));
  return { kind: "array", item, fields: [] };
};

const getItemOf = (shape: ArrayShape): RuleShape | undefined =>
  shape.item ??
  (shape.fields.length === 0
    ? undefined
    : shape.fields.reduce((joined, field) => joinItems(joined, field, 0)));

const getListShape = (shape: ArrayShape): ArrayShape =>
  shape.fields.length === 0 ? shape : { kind: "array", item: getItemOf(shape), fields: [] };

const joinLists = (left: ArrayShape, right: ArrayShape) => getListShape(joinShapes(left, right));

const getConstantShape = (value: unknown): RuleShape => {
  if (isWord(value)) return { kind: "word" };
  if (typeof value === "boolean") return { kind: "boolean" };
  if (!Array.isArray(value)) return MIXED;
  const fields = value.map(getConstantShape);
  const isList = fields.every((field) => isSameShape(field, fields[0]));
  return isList
    ? { kind: "array", item: fields[0], fields: [] }
    : { kind: "array", item: undefined, fields };
};

const getStored = (value: Value): Value =>
  value.kind === "array" ? { ...value, isStored: true } : value;

const isWide = (value: unknown) => typeof value === "number" && !isWord(value);

const getLayoutShape = (layout: PackedLayout): RuleShape => {
  switch (layout.kind) {
    case LayoutKind.Number:
      return layout.others.length > 0 ? MIXED : { kind: "word" };
    case LayoutKind.Boolean:
      return { kind: "boolean" };
    case LayoutKind.List:
      return { kind: "array", item: getLayoutShape(layout.items[0]), fields: [] };
    case LayoutKind.Tagged:
      return { kind: "array", item: undefined, fields: layout.items.map(getLayoutShape) };
  }
  const fields = layout.items.map(getLayoutShape);
  return { kind: "array", item: undefined, fields, length: fields.length };
};

class WordParts {
  readonly kept: Map<number, number>;
  readonly added: number[];
  constant: number;

  constructor() {
    this.kept = new Map();
    this.added = [];
    this.constant = 0;
  }
}

const areNumberLists = (...layouts: PackedLayout[]) =>
  layouts.every(
    (layout) =>
      layout.kind === LayoutKind.List &&
      isNumberLayout(layout.items[0]) &&
      layout.bits <= PACKED_BITS,
  );

type RuleNode = RuleExpression | RuleStatement;
type RuleFunction = RuleExpression & { kind: "function" };

const someNode = (nodes: RuleNode[], test: (node: RuleNode) => boolean): boolean => {
  for (let index = 0; index < nodes.length; index++) if (test(nodes[index])) return true;
  return false;
};

const someChild = (node: RuleNode, test: (child: RuleNode) => boolean): boolean => {
  const isFound = (child: RuleNode | undefined) => child !== undefined && test(child);
  switch (node.kind) {
    case "unary":
      return test(node.operand);
    case "binary":
      return test(node.left) || test(node.right);
    case "conditional":
      return test(node.test) || test(node.pass) || test(node.fail);
    case "assign":
      return test(node.target) || test(node.value);
    case "member":
      return test(node.object);
    case "index":
      return test(node.object) || test(node.index);
    case "call":
      return test(node.callee) || someNode(node.inputs, test);
    case "array":
      return someNode(node.items, test);
    case "function":
    case "block":
      return someNode(node.body, test);
    case "declare":
      return node.declarations.some((declaration) => isFound(declaration.value));
    case "if":
      return test(node.test) || test(node.pass) || isFound(node.fail);
    case "for":
      return isFound(node.start) || isFound(node.test) || isFound(node.step) || test(node.body);
    case "switch":
      return (
        test(node.value) ||
        node.cases.some((item) => isFound(item.value) || someNode(item.body, test))
      );
    case "return":
      return isFound(node.value);
    case "labeled":
      return test(node.body);
    case "evaluate":
      return test(node.expression);
    default:
      return false;
  }
};

const getAssigned = (...nodes: (RuleNode | undefined)[]) => {
  const names = new Set<string>();
  const visit = (node: RuleNode): boolean => {
    if (node.kind === "assign" && node.target.kind === "name" && node.operator !== "??") {
      names.add(node.target.name);
    }
    return someChild(node, visit);
  };
  for (const node of nodes) if (node !== undefined) visit(node);
  return names;
};

const isOnlyIndexed = (nodes: RuleNode[], name: string): boolean => {
  const isOther = (node: RuleNode): boolean => {
    if (node.kind === "name") return node.name === name;
    if (node.kind === "index" && node.object.kind === "name" && node.index.kind === "constant") {
      return false;
    }
    if (node.kind === "member" && node.object.kind === "name" && node.property === "length") {
      return false;
    }
    return someChild(node, isOther);
  };
  return !someNode(nodes, isOther);
};

const hasName = (root: RuleNode, name: string): boolean => {
  const isNamed = (node: RuleNode): boolean =>
    node.kind === "name" ? node.name === name : someChild(node, isNamed);
  return isNamed(root);
};

const getReturned = (definition: RuleFunction): RuleFunction => {
  const last = definition.body.at(-1);
  return last?.kind === "return" && last.value?.kind === "function" ? last.value : definition;
};

const getSelfCallers = (statements: RuleStatement[]) => {
  const callers: RuleFunction[] = [];
  const add = (name: string, value: RuleExpression | undefined) => {
    if (value?.kind !== "function") return;
    const definition = getReturned(value);
    if (definition.body.some((statement) => hasName(statement, name))) callers.push(definition);
  };
  const visit = (node: RuleNode): boolean => {
    if (node.kind === "assign" && node.target.kind === "name") add(node.target.name, node.value);
    if (node.kind === "declare") {
      for (const declaration of node.declarations) add(declaration.name, declaration.value);
    }
    return someChild(node, visit);
  };
  someNode(statements, visit);
  return callers;
};

const isConstant = (node: RuleExpression | undefined, value: number) =>
  node?.kind === "constant" && node.value === value;

const getNotZero = (node: RuleExpression | undefined) =>
  node?.kind === "binary" && node.operator === "!==" && isConstant(node.right, 0)
    ? node.left
    : undefined;

const isStep = (node: RuleExpression, name: string, operator: string) =>
  node.kind === "assign" &&
  node.target.kind === "name" &&
  node.target.name === name &&
  node.operator === operator &&
  isConstant(node.value, 1);

const getBitLoop = (statement: RuleStatement & { kind: "for" }) => {
  const tested = getNotZero(statement.test);
  const step = statement.step;
  const only = statement.body;
  const inner = only.kind === "block" && only.body.length === 1 ? only.body[0] : only;
  if (tested?.kind !== "name" || inner.kind !== "if" || inner.fail !== undefined) return undefined;
  if (step?.kind !== "binary" || step.operator !== "," || step.right.kind !== "binary") {
    return undefined;
  }
  const bits = tested.name;
  const count = step.right.left;
  if (count.kind !== "assign" || count.target.kind !== "name") return undefined;
  const position = count.target.name;
  const bit = getNotZero(inner.test);
  const isTested =
    bit?.kind === "binary" &&
    bit.operator === "&" &&
    bit.left.kind === "name" &&
    bit.left.name === bits &&
    isConstant(bit.right, 1);
  const declarations = statement.start?.kind === "declare" ? statement.start.declarations : [];
  const isCounted =
    declarations.some((item) => item.name === bits) &&
    declarations.some((item) => item.name === position && isConstant(item.value, 0));
  const isStepped = isStep(step.left, bits, ">>>") && isStep(count, position, "+");
  const isOwn = !hasName(inner.pass, bits) && !getAssigned(inner.pass).has(position);
  return isTested && isCounted && isStepped && isOwn
    ? { bits, position, body: inner.pass }
    : undefined;
};

interface Range {
  low: number;
  high: number;
}

const getSteppedRange = (statement: RuleStatement & { kind: "for" }) => {
  const start = statement.start?.kind === "declare" ? statement.start.declarations : [];
  const test = statement.test;
  if (start.length !== 1 || test?.kind !== "binary" || statement.step === undefined) {
    return undefined;
  }
  const name = start[0].name;
  const first = start[0].value;
  const last = test.right;
  const step = statement.step;
  const counted = step.kind === "binary" && step.operator === "-" ? step.left : step;
  const isCounted =
    isStep(counted, name, "+") &&
    test.left.kind === "name" &&
    test.left.name === name &&
    (test.operator === "<=" || test.operator === "<") &&
    !getAssigned(statement.body).has(name);
  if (!isCounted || first?.kind !== "constant" || last.kind !== "constant") return undefined;
  if (!isWord(first.value) || !isWord(last.value)) return undefined;
  const high = test.operator === "<" ? last.value - 1 : last.value;
  return { name, range: { low: first.value, high } };
};

const compareRange = (operator: string, range: Range, value: number) => {
  const isBelow = range.high < value;
  const isAbove = range.low > value;
  switch (operator) {
    case "===":
      return isBelow || isAbove ? false : undefined;
    case "!==":
      return isBelow || isAbove ? true : undefined;
    case "<":
      return isBelow ? true : range.low >= value ? false : undefined;
    case "<=":
      return range.high <= value ? true : isAbove ? false : undefined;
    case ">":
      return isAbove ? true : range.high <= value ? false : undefined;
    case ">=":
      return range.low >= value ? true : isBelow ? false : undefined;
  }
  return undefined;
};

const areFieldsWords = (set: RuleShape | undefined) => {
  const record = set?.kind === "array" ? set.item : undefined;
  return (
    record?.kind === "array" &&
    record.item === undefined &&
    record.fields.length > 0 &&
    record.fields.every((field) => field.kind === "word")
  );
};

const createBitTables = (count: number) =>
  Array.from({ length: count }, (_table, word) =>
    Int32Array.from({ length: 32 * count }, (_bits, id) =>
      id >>> 5 === word ? 1 << (id & 31) : 0,
    ),
  );

const BIT_TABLES = [2, 4].map(createBitTables);

const getBitTables = (count: number) =>
  BIT_TABLES.find((tables) => tables.length === count) ?? createBitTables(count);

const getRecordWords = (pool: RecPool, value: unknown, count: number): Int32Array | undefined => {
  if (!Array.isArray(value)) return undefined;
  const words = new Int32Array(count);
  for (const record of value) {
    const id = Array.isArray(record) ? pool.lookup(record) : -1;
    if (id === -1) return undefined;
    words[id >>> 5] |= 1 << (id & 31);
  }
  return words;
};

const hasLoopExit = (statement: RuleStatement | undefined): boolean => {
  switch (statement?.kind) {
    case "break":
      return statement.label === undefined;
    case "continue":
      return true;
    case "labeled":
      return hasLoopExit(statement.body);
    case "block":
      return statement.body.some(hasLoopExit);
    case "if":
      return hasLoopExit(statement.pass) || hasLoopExit(statement.fail);
  }
  return false;
};

class Restart extends Error {}

class LargeRule extends Error {}

const startLists = (code: number[]) => {
  const started = code.slice();
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    if (code[offset] !== Operation.Move) continue;
    const isCopied = code[offset + OP_STRIDE] === Operation.MoveArray;
    const length = offset + (isCopied ? 2 : 1) * OP_STRIDE;
    const jump = length + OP_STRIDE;
    if (code[length] !== Operation.Length || code[jump] !== Operation.JumpAtLeast) continue;
    if (isCopied && code[length + 2] !== code[offset + OP_STRIDE + 1]) continue;
    const index = code[offset + 1];
    const count = code[length + 1];
    if (code[jump + 1] !== index || code[jump + 2] !== count || index === count) continue;
    started[offset] = isCopied ? Operation.StartListCopy : Operation.StartList;
  }
  return started;
};

const getLoadPair = (code: number[], offset: number) => {
  const next = offset + OP_STRIDE;
  if (code[next] !== Operation.LoadMixed || code[next + 2] !== code[offset + 1]) return;
  if (code[next + 1] === code[offset + 1]) return;
  const isTested = code[next + OP_STRIDE] === Operation.JumpDifferentArray;
  return isTested ? Operation.JumpDifferentItem : Operation.LoadMixedPair;
};

const getBitChange = (code: number[], offset: number) => {
  const next = offset + OP_STRIDE;
  const jump = next + OP_STRIDE;
  const bit = code[offset + 1];
  if (code[next + 3] !== bit || code[next + 2] === bit) return;
  if (code[next] === Operation.BitOr) return Operation.AddBit;
  if (code[next] !== Operation.BitXor) return;
  const isTested =
    code[jump] === Operation.JumpNotEqual &&
    code[jump + 1] === code[next + 1] &&
    code[jump + 2] !== code[next + 1];
  return isTested ? Operation.FlipBitAndJump : Operation.FlipBit;
};

const getRangeTest = (code: number[], offset: number) => {
  const next = offset + OP_STRIDE;
  const isRange =
    code[offset] === Operation.JumpLess &&
    code[next] === Operation.JumpLess &&
    code[next + 2] === code[offset + 1];
  return isRange ? Operation.JumpOutside : undefined;
};

const getTestedRead = (code: number[], offset: number) => {
  const next = offset + OP_STRIDE;
  if (code[next + 1] !== code[offset + 1]) return;
  if (getRangeTest(code, next) === undefined) return;
  return code[offset] === Operation.Field ? Operation.JumpFieldOutside : Operation.JumpItemOutside;
};

const isFieldRead = (code: number[], offset: number) => {
  const test = offset + OP_STRIDE;
  const load = test + OP_STRIDE;
  const place = code[offset + 1];
  if (code[test] !== Operation.JumpLess || code[load] !== Operation.LoadTagged) return false;
  if (code[test + 1] !== place || code[test + 2] === place || code[offset + 3] === place) {
    return false;
  }
  for (let field = 2; field < 5; field++) {
    if (code[load + field] !== code[offset + field]) return false;
  }
  return true;
};

const isItemCopy = (code: number[], offset: number) => {
  const copy = offset + OP_STRIDE;
  const store = copy + OP_STRIDE;
  const item = code[offset + 1];
  const list = code[offset + 2];
  return (
    code[copy] === Operation.CopyArray &&
    code[store] === Operation.StoreItem &&
    code[copy + 2] === item &&
    code[store + 1] === list &&
    code[store + 2] === code[offset + 3] &&
    code[store + 3] === code[copy + 1] &&
    code[store + 4] === ItemKind.Array &&
    item !== list &&
    code[copy + 1] !== list
  );
};

const countPushed = (code: number[], offset: number) => {
  const array = code[offset + 1];
  let next = offset + OP_STRIDE;
  while (code[next] === Operation.PushItem && code[next + 1] === array) {
    if (code[next + 3] === ItemKind.Array && code[next + 2] === array) break;
    next += OP_STRIDE;
  }
  return (next - offset) / OP_STRIDE - 1;
};

const isLengthTest = (code: number[], offset: number) => {
  const test = offset + OP_STRIDE;
  const length = code[offset + 1];
  return (
    code[test] === Operation.JumpLess && code[test + 2] === length && code[test + 1] !== length
  );
};

const joinOperations = (code: number[]) => {
  const joined = startLists(code);
  for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
    let operation: number | undefined;
    if (code[offset] === Operation.LoadMixed) operation = getLoadPair(code, offset);
    if (code[offset] === Operation.ShiftLeft) operation = getBitChange(code, offset);
    if (code[offset] === Operation.JumpLess) operation = getRangeTest(code, offset);
    if (code[offset] === Operation.Field || code[offset] === Operation.LoadItem) {
      operation = getTestedRead(code, offset);
    }
    if (code[offset] === Operation.LoadTableItem && isFieldRead(code, offset)) {
      operation = Operation.LoadField;
    }
    if (code[offset] === Operation.LoadArray && isItemCopy(code, offset)) {
      operation = Operation.CopyItem;
    }
    if (code[offset] === Operation.Length && isLengthTest(code, offset)) {
      operation = Operation.JumpShorter;
    }
    if (code[offset] === Operation.NewArray) {
      joined[offset + 2] = countPushed(code, offset);
      if (joined[offset + 2] > 0) operation = Operation.MakeArray;
    }
    if (operation !== undefined) joined[offset] = operation;
  }
  return joined;
};

const show = (value: Value): string => value.kind === 'draft' ? 'draft[' + value.items.map((item) => item === undefined ? '-' : show(item)).join(',') + ']' : value.kind === 'packed' ? 'packed' + value.layout.kind + 'b' + value.layout.bits : value.kind === 'constant' ? JSON.stringify(value.value) : value.kind;
class RuleCompiler {
  readonly scope: RuleScope;
  readonly statements: RuleStatement[];
  readonly dynamic: Set<object>;
  readonly boxed: Set<object>;
  readonly solid: Set<object>;
  readonly unpacked: Set<object>;
  readonly grown: Map<object, GrownList>;
  readonly padded: Map<Int32Array, PaddedTable>;
  readonly itemTables: Map<PackedLayout, ItemTables>;
  readonly multiple: Set<object>;
  readonly layouts: Map<object, PackedLayout>;
  mutable: Set<number>;
  chosen: Value[];
  contents: Map<number, number>;
  origins: Map<number, object>;
  repeated: number;
  path: object;
  code: number[];
  registers: number[];
  references: (Plain | undefined)[];
  words: Map<number, number>;
  constants: Map<number, number>;
  tables: (Int32Array | Uint8Array)[];
  calls: RuleCall[];
  emits: number[];
  pools: RecPool[];
  scopes: Scope[];
  outputs: (Value | undefined)[];
  constantReferences: Map<unknown, number>;
  fixedReferences: Set<number>;
  readonly inputs: number;
  assigned: Variable[];
  exits: Exit[];
  loops: Loop[];
  frames: number[];
  subroutines: Subroutine[];
  calling: (RuleExpression & { kind: "function" })[];
  recursive: Map<object, Recursion>;
  labels: { name: string; end: Label }[];
  unchecked: Set<number>;
  trusted: Set<number>;
  moves: Map<number, number[]>;
  isIncomplete: boolean;
  isReachable: boolean;
  placed: number;
  named: Set<number>;
  namedReferences: Set<number>;
  work: number;
  unrolling: number;
  evaluation: ConstantScope;
  level: { value: number } | undefined;
  levelRegister: number;
  ranges: Map<number, Range>;
  readonly width: number;
  escaped: Label;
  missing: Label;
  fact: Fact | undefined;
  jumpFacts: Map<number, Fact | undefined>;
  stable: Set<number>;
  versions: Map<string, number>;
  version: number;
  joinedVersion: number;

  constructor(scope: RuleScope, statements: RuleStatement[]) {
    this.scope = scope;
    this.statements = statements;
    this.dynamic = new Set();
    this.boxed = new Set();
    this.solid = new Set();
    this.unpacked = new Set();
    this.grown = new Map();
    this.padded = new Map();
    this.itemTables = new Map();
    this.multiple = new Set();
    this.layouts = new Map();
    this.mutable = new Set();
    this.chosen = [];
    this.repeated = 0;
    this.origins = new Map();
    this.contents = new Map();
    this.path = this;
    this.recursive = new Map();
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
    this.fixedReferences = new Set();
    this.assigned = [];
    this.exits = [];
    this.loops = [];
    this.frames = [];
    this.subroutines = [];
    this.calling = [];
    this.labels = [];
    this.unchecked = new Set();
    this.trusted = new Set();
    this.moves = new Map();
    this.isIncomplete = false;
    this.isReachable = true;
    this.placed = -1;
    this.named = new Set();
    this.namedReferences = new Set();
    this.ranges = new Map();
    this.work = 0;
    this.unrolling = 0;
    this.evaluation = { helpers: Object(scope.constants.H), names: CONSTANT_HELPERS, steps: 0 };
    this.level = undefined;
    this.levelRegister = -1;
    this.width = scope.packed?.plan.width ?? scope.shapes.length;
    this.inputs = this.width * scope.states.length + (scope.word === undefined ? 0 : 1);
    this.escaped = this.createLabel();
    this.missing = this.createLabel();
    this.fact = undefined;
    this.jumpFacts = new Map();
    this.stable = new Set();
    this.versions = new Map();
    this.version = 0;
    this.joinedVersion = 0;
  }

  compile(): Omit<RuleProgram, "source"> {
    for (let restart = 0; restart < MAXIMUM_RESTARTS; restart++) {
      try {
        this.start();
        this.compileStatements(this.statements);
        this.add(Operation.Return, this.getWord(1));
        this.addThrow(this.escaped, ESCAPE, "escape");
        this.addThrow(this.missing, Object(this.scope.constants.H), "deopt");
        if (this.isIncomplete) continue;
        const registers = this.getRegisters();
        const inputs = this.inputs;
        const fused = this.fuse(simplifyJumps(reuseLoads(this.code, registers, inputs)));
        const code = testLoopsLast(fused.slice(), registers);
        const getFasterCode = () => {
          const counted = countFromZero(fused, registers, this.constants);
          const paths = specializePaths(counted, this.constants, registers, inputs);
          const copied = mergeCopies(testLoopsLast(paths, registers), registers);
          const faster = this.saveFrames(copied, registers);
          return { code: faster, fused: fuseOperations(faster, copied, registers, this.calls) };
        };
        const plain = this.saveFrames(code, registers);
        return {
          code: plain,
          fused: plain,
          size: code.length / OP_STRIDE,
          getFasterCode,
          registers: this.registers,
          references: this.references,
          tables: this.tables,
          calls: this.calls,
          emits: this.emits,
          stateWidth: this.width,
          readInputs: this.getReadInputs(code),
          level: this.level,
          levelRegister: this.levelRegister,
          pools: this.pools,
          hasFrames: this.frames.length > 0,
          hashTables: this.scope.hashTables,
        };
      } catch (error) {
        if (error instanceof LargeRule) {
          this.unrolling++;
          this.work = 0;
          continue;
        }
        const isRetried = this.isIncomplete && error instanceof UnsupportedRule;
        if (!(error instanceof Restart) && !isRetried) throw error;
      }
    }
    throw new UnsupportedRule("restarts");
  }

  start() {
    this.evaluation.steps = MAXIMUM_CONSTANT_STEPS;
    const width = this.width;
    this.escaped = this.createLabel();
    this.missing = this.createLabel();
    this.fact = undefined;
    this.mutable = new Set();
    this.chosen = [];
    this.repeated = 0;
    this.origins = new Map();
    this.contents = new Map();
    this.path = this;
    this.jumpFacts = new Map();
    this.stable = new Set();
    this.versions = new Map();
    this.version = 0;
    this.joinedVersion = 0;
    this.code = [];
    this.registers = [];
    this.references = [];
    for (let word = 0; word < this.inputs; word++) {
      this.registers.push(0);
      this.references.push(undefined);
    }
    this.level = undefined;
    this.levelRegister = -1;
    this.ranges = new Map();
    this.words = new Map();
    this.constants = new Map();
    this.tables = [];
    this.calls = [];
    this.emits = [];
    this.pools = [];
    this.outputs = [];
    this.constantReferences = new Map();
    this.fixedReferences = new Set();
    this.assigned = [];
    this.exits = [];
    this.loops = [];
    this.frames = [];
    this.subroutines = [];
    this.calling = [];
    this.labels = [];
    this.unchecked = new Set();
    this.trusted = new Set();
    this.moves = new Map();
    this.isIncomplete = false;
    this.isReachable = true;
    this.placed = -1;
    this.named = new Set();
    this.namedReferences = new Set();
    const names: Scope = new Map();
    for (const [name, value] of Object.entries(this.scope.constants)) {
      names.set(name, this.createVariable(this.scope, { kind: "constant", value }));
    }
    for (const [position, name] of this.scope.states.entries()) {
      names.set(name, this.createVariable(this.scope, { kind: "state", start: position * width }));
    }
    if (this.scope.word !== undefined) {
      const register = this.inputs - 1;
      names.set(
        this.scope.word,
        this.createVariable(this.scope, {
          kind: "register",
          register,
          isBoolean: false,
          isVariable: false,
        }),
      );
    }
    if (this.scope.list !== undefined) {
      const state: RuleShape = { kind: "array", item: undefined, fields: this.scope.shapes };
      const item = this.scope.isListOfStates === true ? state : MIXED;
      const list = this.createArray({ kind: "array", item, fields: [] });
      names.set(this.scope.list, this.createVariable(this.scope, list));
    }
    this.scopes = [names, new Map([["t", this.declare(this.statements)]])];
  }

  addDynamic(node: object) {
    if (this.dynamic.has(node) && !this.isIncomplete) throw new UnsupportedRule("path");
    this.dynamic.add(node);
    this.isIncomplete = true;
  }

  makeDynamic(variable: Variable) { console.error('WHYARR DYN', (new Error().stack ?? '').split('\n').slice(2, 6).join(' ').replace(/\S*src./g, ''));
    this.addDynamic(variable.node);
    const value = variable.value;
    const isStale = variable.isStale;
    variable.register = this.getNamedRegister();
    variable.reference = this.getNamedReference();
    variable.value = undefined;
    variable.isStale = false;
    if (this.boxed.has(variable.node)) variable.shape = MIXED;
    else if (isStale && value?.kind === "record") variable.pool = value.pool;
    else if (isStale && value !== undefined && this.isArray(value)) {
      variable.shape = this.getArray(value).shape;
    }
    if (value !== undefined && !isStale) this.write(variable, value);
  }

  restartBoxed(node: object): never {
    if (this.isIncomplete) throw new Restart();
    const routine = this.subroutines.at(-1);
    const isGuessed = routine !== undefined && routine.expected !== undefined;
    if (isGuessed && this.recursive.get(routine.definition)?.isGuess === true) {
      throw new UnsupportedRule("guessed result");
    }
    if (this.boxed.has(node)) throw new UnsupportedRule("mixed values");
    this.boxed.add(node);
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
      packed: undefined,
      pool: undefined,
      kept: undefined,
      isLazy: false,
      flag: -1,
    };
  }

  declare(node: object): Variable {
    const variable = this.createVariable(node, undefined);
    if (this.dynamic.has(node)) {
      variable.register = this.getNamedRegister();
      variable.reference = this.getNamedReference();
      if (this.boxed.has(node)) variable.shape = MIXED;
    }
    return variable;
  }

  getRegister() {
    this.registers.push(0);
    return this.registers.length - 1;
  }

  getNamedRegister() {
    const register = this.getRegister();
    this.named.add(register);
    return register;
  }

  getReference() {
    return this.references.push(undefined) - 1;
  }

  getNamedReference() {
    const reference = this.getReference();
    this.namedReferences.add(reference);
    return reference;
  }

  addThrow(label: Label, target: object, method: string) {
    if (label.jumps.length === 0) return;
    this.isReachable = false;
    this.place(label);
    this.add(Operation.Call, 0, this.calls.length);
    this.calls.push({ target, method, inputs: [] });
    this.isReachable = false;
  }

  own(value: Value) {
    if (value.kind === "register" || value.kind === "unsigned") this.named.add(value.register);
    else if (value.kind === "ids") this.named.add(value.count);
    else if (value.kind === "array") this.namedReferences.add(value.register);
    else if (value.kind === "field") this.named.add(value.register);
    else if (value.kind === "biased") this.named.add(value.field.register);
    else if (value.kind === "packed") this.named.add(value.register);
    else if (value.kind === "record") this.named.add(value.id);
    else if (value.kind === "records" || value.kind === "expanded") {
      const words = value.kind === "records" ? value : value.words;
      for (const register of words.registers) this.named.add(register);
    } else if (value.kind === "draft") {
      for (const item of value.items) if (item !== undefined) this.own(item);
    }
  }

  getLastOf(register: number) { for (let o = this.code.length - 6; o >= 0; o -= 6) if (this.code[o + 1] === register && this.code[o] > 20) return this.code.slice(o, o + 6).join(','); return 'none'; }
  settle(value: Value): Value {
    if ((value.kind === "register" || value.kind === "array") && value.isVariable) {
      return this.copy(value);
    }
    if (value.kind === "record" && value.isVariable) {
      const id = this.getInteger(this.compute(Operation.Move, value.id));
      return { ...value, id, isVariable: false };
    }
    const field = value.kind === "biased" ? value.field : value;
    if (field.kind === "field" && this.mutable.has(field.register)) {
      const register = this.getInteger(value);
      return { kind: "register", register, isBoolean: false, isVariable: false };
    }
    if (value.kind !== "packed" || !this.mutable.has(value.register)) return value;
    const place = this.createPlace(value.layout);
    this.moveToPlace(place, value);
    return this.getPlaced(place);
  }

  createPlace(layout: PackedLayout): PackedPlace {
    const count = Math.max(1, getWordCount(layout.bits));
    const registers = Array.from({ length: count }, () => this.getNamedRegister());
    for (const [word, register] of registers.entries()) {
      this.contents.set(register, getUsedBits(layout, word));
    }
    return { layout, register: registers[0] };
  }

  getPlaced(place: PackedPlace): Value & { kind: "packed" } {
    return { kind: "packed", ...place, shift: 0, isAlone: true };
  }

  moveToPlace(place: PackedPlace, value: Value) {
    const layout = place.layout;
    const count = getWordCount(layout.bits);
    const parts = Array.from({ length: count }, () => new WordParts());
    this.addPacked(parts, layout, value, 0);
    if (!this.isReachable) return;
    const sources = parts.map((part) => this.joinParts(part));
    const isMoved = (source: number, word: number) =>
      source >= place.register &&
      source < place.register + count &&
      source !== place.register + word;
    const safe = sources.map((source, word) =>
      count > 1 && isMoved(source, word)
        ? this.getInteger(this.compute(Operation.Move, source))
        : source,
    );
    for (const [word, source] of safe.entries()) {
      if (source !== place.register + word) this.move(place.register + word, source);
    }
  }

  holdRecord(variable: Variable, value: Value): boolean {
    if (value.kind !== "record" || this.boxed.has(variable.node)) return false;
    if (variable.shape !== undefined || variable.isBoolean !== undefined) return false;
    if (variable.pool !== undefined && variable.pool !== value.pool) return false;
    variable.pool = value.pool;
    this.move(variable.register, value.id);
    return true;
  }

  holdPacked(holder: Holder, value: Value): boolean {
    if (this.scope.packed === undefined || !this.isArray(value)) return false;
    if (holder.isBoolean !== undefined || this.boxed.has(holder.node)) return false;
    if (holder.packed === undefined) {
      const known = this.layouts.get(holder.node);
      const own =
        value.kind === "packed"
          ? value.layout
          : value.kind === "draft"
            ? value.source?.layout
            : undefined;
      const layout = known ?? own;
      if (layout === undefined) return false;
      if (holder.shape !== undefined) {
        if (known !== undefined) return false;
        this.layouts.set(holder.node, layout);
        throw new Restart();
      }
      holder.packed = this.createPlace(layout);
    }
    const held = holder.packed.layout;
    const isOther = value.kind === "packed" && value.layout !== held;
    if (isOther && !this.layouts.has(holder.node)) {
      const capacity = Math.max(held.capacity, value.layout.capacity);
      const joined = joinNumberLists(held, value.layout, capacity);
      if (joined !== undefined) {
        this.layouts.set(holder.node, joined);
        throw new Restart();
      }
    }
    this.moveToPlace(holder.packed, value);
    return true;
  }

  createDraft(
    node: object,
    items: (Value | undefined)[],
    source?: Value & { kind: "packed" },
  ): Draft {
    return { kind: "draft", node, items, source, path: this.path, isFrozen: false };
  }

  getDraftItem(draft: Draft, index: number): Value {
    const item = draft.items[index];
    if (item !== undefined) return item;
    const position: Value = { kind: "constant", value: index };
    const stored = draft.source && this.getPackedItem(draft.source, position);
    return stored ?? { kind: "constant", value: undefined };
  }

  keepItem(value: Value): Value {
    const kept = this.settle(value);
    this.own(kept);
    return kept;
  }

  changeDraft(draft: Draft, change: () => void) {
    if (draft.isFrozen || draft.path !== this.path) {
      if (this.solid.has(draft.node)) throw new UnsupportedRule("changed array");
      console.error('WHYARR SOLID', show(draft), draft.isFrozen, draft.path === this.path, (new Error().stack ?? '').split('\n').slice(2, 12).join(' ').replace(/\S*src./g, ''));
      this.solid.add(draft.node);
      throw new Restart();
    }
    change();
  }

  storeInDraft(draft: Draft, index: Value, value: Value): Value {
    const position = index.kind === "constant" ? Number(index.value) : -1;
    const isInside = Number.isInteger(position) && position >= 0 && position < draft.items.length;
    if (!isInside) draft.isFrozen = true;
    const kept = this.keepItem(value);
    this.changeDraft(draft, () => {
      draft.items[position] = kept;
    });
    const inner = value.kind === "packed" ? value.owner : undefined;
    if (inner === undefined) return kept;
    if (inner.parent !== undefined) this.useArray(inner);
    inner.parent = { owner: draft, index, path: this.path };
    return value;
  }

  copyOwned(source: Value & { kind: "packed" }, node: object): Value {
    return this.createOwned(source.layout, node, source);
  }

  createOwned(layout: PackedLayout, node: object, value: Value): Value {
    const repeated = this.repeated;
    const place = this.createPlace(layout);
    const owner: OwnedPlace = { ...place, node, parent: undefined, added: 0, repeated };
    this.moveToPlace(owner, value);
    const count = Math.max(1, getWordCount(layout.bits));
    for (let word = 0; word < count; word++) this.mutable.add(owner.register + word);
    return { ...this.getPlaced(owner), owner };
  }

  growInPlace(owner: OwnedPlace, value: Value) {
    const grown = this.grown.get(owner.node);
    const isOther = grown === undefined || this.isArray(value) || this.isBoolean(value);
    if (isOther || owner.parent !== undefined) this.useArray(owner);
    owner.added++;
    const range = this.getValueRange(value);
    const isLost =
      grown.isGuess &&
      (range === undefined ||
        range.low < 0 ||
        range.high > GROWN_HIGH ||
        owner.added > GROWN_ITEMS ||
        this.repeated !== owner.repeated);
    if (isLost) console.error('WHYARR LOST', show(value), JSON.stringify(value), JSON.stringify(range), owner.added);
    if (isLost) this.useArray(owner);
    this.moveToPlace(owner, this.appendPacked(this.getPlaced(owner), value));
  }

  fitGrown(value: Value, layout: PackedLayout) {
    if (value.kind !== "packed" || value.layout === layout) return;
    if (layout.kind !== LayoutKind.List || !isNumberLayout(layout.items[0])) return;
    if (layout.bits > PACKED_BITS) return;
    for (const grown of this.grown.values()) {
      if (!grown.isGuess || grown.layout !== value.layout) continue;
      grown.layout = layout;
      grown.isGuess = false; console.error('WHYARR GROWN fit');
      throw new Restart();
    }
  }

  useArray(owner: OwnedPlace): never {
    console.error('WHYARR GROWN useArray', owner.layout.kind, owner.added, owner.repeated, this.repeated, (new Error().stack ?? '').split('\n').slice(2, 5).join(' ').replace(/\S*src./g, ''));
    if (this.unpacked.has(owner.node)) throw new UnsupportedRule("changed copy");
    this.unpacked.add(owner.node);
    throw new Restart();
  }

  storeInPlace(owner: OwnedPlace, index: Value, value: Value): Value {
    if (owner.layout.kind === LayoutKind.List) this.useArray(owner);
    const inner = value.kind === "packed" ? value.owner : undefined;
    const kept = this.keepItem(value);
    if (kept.kind === "draft") kept.isFrozen = true;
    const place = index.kind === "constant" ? index : this.settle(index);
    this.changePlace(owner, place, kept);
    if (inner === undefined) return kept;
    if (inner.parent !== undefined) this.useArray(inner);
    inner.parent = { owner, index: place, path: this.path };
    return value;
  }

  changePlace(owner: OwnedPlace, index: Value, value: Value) {
    const items = owner.layout.items;
    const store = (position: number) => {
      const changed = items.map((_item, place) => (place === position ? value : undefined));
      this.moveToPlace(owner, this.createDraft(owner.node, changed, this.getPlaced(owner)));
    };
    if (index.kind === "constant") {
      const position = Number(index.value);
      if (items[position] === undefined) this.useArray(owner);
      store(position);
    } else if (getEvenItem(owner.layout) !== undefined) {
      this.moveToPlace(owner, this.replacePacked(this.getPlaced(owner), index, value));
    } else if (items.length > MAXIMUM_CHOSEN_ITEMS) this.useArray(owner);
    else this.choose(this.getNumber(index), [...items.keys()], store);
    const parent = owner.parent;
    if (parent === undefined || !this.isReachable) return;
    if (parent.path !== this.path) this.useArray(owner);
    const changed = this.settle(this.getPlaced(owner));
    if ("items" in parent.owner) this.storeInDraft(parent.owner, parent.index, changed);
    else this.changePlace(parent.owner, parent.index, changed);
  }

  choose(register: number, places: number[], run: (place: number) => void) {
    const end = this.createLabel();
    for (const [turn, place] of places.entries()) {
      const next = this.createLabel();
      const isLast = turn === places.length - 1;
      if (!isLast) this.addJump(next, Operation.JumpNotEqual, register, this.getWord(place));
      this.branch(() => {
        run(place);
        this.addJump(end, Operation.Jump);
      });
      if (!isLast) this.place(next);
    }
    this.place(end);
  }

  chooseItem(
    object: Value & { kind: "packed" },
    index: Value,
    places: number[],
  ): Value | undefined {
    const layout = object.layout;
    const item = layout.items[places[0]];
    const isWordItem = item?.kind === LayoutKind.Number || item?.kind === LayoutKind.Boolean;
    const isSame = (place: number) =>
      layout.items[place] === item ||
      (isWordItem &&
        layout.items[place]?.kind === item.kind &&
        layout.items[place].others.length === 0 &&
        item.others.length === 0);
    if (item === undefined || places.length > MAXIMUM_CHOSEN_ITEMS) return undefined;
    if (layout.kind === LayoutKind.List || !places.every(isSame)) return undefined;
    const position = this.getNumber(index);
    const count = Math.max(1, getWordCount(layout.bits));
    const versions = Array.from({ length: count }, (_word, word) =>
      this.getVersion("word", object.register + word),
    );
    const parts = [object.shift, places.join(), this.getVersion("word", position), ...versions];
    const key = `item ${parts.join(" ")}`;
    const known = this.findFact(key);
    if (known !== undefined) return this.chosen[known];
    const result = this.chooseValue(position, places, (chosen) => {
      const value = this.getPackedItem(object, { kind: "constant", value: chosen });
      if (value === undefined) throw new UnsupportedRule("chosen item");
      return value;
    });
    if (result === undefined) return undefined;
    if (this.isReachable) this.addFact(key, this.chosen.push(result) - 1);
    return result;
  }

  chooseValue(
    position: number,
    places: number[],
    getChoice: (place: number) => Value,
  ): Value | undefined {
    const choices = places.map(getChoice);
    const first = choices[0];
    const layout = first.kind === "packed" ? first.layout : undefined;
    const isBoolean = this.isBoolean(first);
    const isSame = (value: Value) =>
      layout === undefined
        ? !this.isArray(value) && this.isBoolean(value) === isBoolean
        : value.kind === "packed" && value.layout === layout;
    if (!choices.every(isSame)) return undefined;
    const place = layout === undefined ? undefined : this.createPlace(layout);
    const register = place?.register ?? this.getNamedRegister();
    this.choose(position, places, (chosen) => {
      const value = choices[places.indexOf(chosen)];
      if (place === undefined) this.move(register, this.getInteger(value));
      else this.moveToPlace(place, value);
    });
    if (place !== undefined) return this.getPlaced(place);
    let range: Range | undefined;
    for (const choice of choices) range = this.joinRange(range, choice);
    this.setRange(register, range);
    return { kind: "register", register, isBoolean, isVariable: false };
  }

  getListedPlaces(index: RuleExpression): number[] | undefined {
    if (index.kind !== "index") return undefined;
    const isTable = index.object.kind === "index" && index.object.object.kind === "name";
    const table = isTable ? this.getValue(index.object) : undefined;
    if (table?.kind !== "constant" || !(table.value instanceof Int32Array)) return undefined;
    if (table.value.length > MAXIMUM_KNOWN_ITEMS) return undefined;
    return [...new Set(table.value)].filter((place) => place >= 0);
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
    if (this.code.length > UNROLLED_CODE && this.unrolling < MAXIMUM_TURNS.length - 1) {
      console.error('WHYARR LARGE', this.unrolling); throw new LargeRule();
    }
    if (this.code.length > MAXIMUM_CODE || ++this.work > MAXIMUM_WORK) {
      throw new UnsupportedRule("size");
    }
    this.code.push(operation, first, second, third, fourth, fifth);
    if (!isJump(operation)) this.addVersion(`word ${first}`);
    if (operation === Operation.Move) this.addMove(first, second);
    const isUnchecked =
      operation === Operation.Load ||
      operation === Operation.LoadOrCall ||
      (operation === Operation.Move && this.unchecked.has(second));
    if (isUnchecked) this.addUnchecked(first);
    return this.code.length - OP_STRIDE;
  }

  addJump(label: Label, operation: number, first = 0, second = 0, third = 0, fourth = 0) {
    const offset = this.add(operation, first, second, third, fourth, label.position);
    if (offset !== -1 && label.position === -1) label.jumps.push(offset);
    this.jumpFacts.set(offset, this.fact);
    if (operation === Operation.Jump) this.isReachable = false;
  }

  createLabel(): Label {
    return { position: -1, jumps: [] };
  }

  addVersion(name: string) {
    if (this.scope.packed !== undefined) this.versions.set(name, ++this.version);
  }

  getVersion(kind: string, register: number) {
    const name = `${kind} ${register}`;
    if (kind === "word" && (register < this.inputs || this.constants.has(register))) return name;
    if (kind === "word" && this.stable.has(register)) return name;
    return `${name} v${Math.max(this.versions.get(name) ?? 0, this.joinedVersion)}`;
  }

  addFact(key: string, value: number) {
    const depth = this.fact === undefined ? 0 : this.fact.depth + 1;
    this.fact = { key, value, previous: this.fact, depth };
  }

  findFact(key: string) {
    let fact = this.fact;
    for (let step = 0; fact !== undefined && step < MAXIMUM_FACTS; step++) {
      if (fact.key === key) return fact.value;
      fact = fact.previous;
    }
    return undefined;
  }

  joinFacts(label: Label) {
    if (label.jumps.length === 0) return;
    const isJoin = this.isReachable || label.jumps.length > 1;
    if (isJoin) this.joinedVersion = ++this.version;
    let fact = this.isReachable ? this.fact : this.jumpFacts.get(label.jumps[0]);
    for (const jump of label.jumps) fact = getSharedFact(fact, this.jumpFacts.get(jump));
    this.fact = fact;
  }

  forgetFacts() {
    this.joinedVersion = ++this.version;
    this.fact = undefined;
  }

  computeKnown(operation: number, first: number, second: number, third = 0): Value {
    const other = operation === Operation.Field ? String(second) : this.getVersion("word", second);
    // oxlint-disable-next-line tla-ts/no-joined-keys -- the parts are numbers, and the table holds one function
    const key = `${operation} ${this.getVersion("word", first)} ${other} ${third}`;
    const known = this.findFact(key);
    if (known !== undefined) {
      return { kind: "register", register: known, isBoolean: false, isVariable: false };
    }
    const value = this.compute(operation, first, second, third);
    if (value.kind === "register" && this.isReachable) {
      this.named.add(value.register);
      this.stable.add(value.register);
      this.addFact(key, value.register);
    }
    return value;
  }

  addKnownJump(label: Label, operation: number, first: number, second: number) {
    const versions = `${this.getVersion("word", first)} ${this.getVersion("word", second)}`;
    const key = `not ${operation} ${versions}`;
    if (this.findFact(key) !== undefined) return;
    const range = operation === Operation.JumpNotBelow ? this.ranges.get(first) : undefined;
    const bound = this.constants.get(second) ?? -1;
    if (range !== undefined && range.low >= 0 && range.high < bound) return;
    this.addJump(label, operation, first, second);
    this.addFact(key, 1);
  }

  place(label: Label) {
    this.joinFacts(label);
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

  move(target: number, source: number) {
    const last = this.code.length - OP_STRIDE;
    const isResult =
      this.isReachable &&
      last >= 0 &&
      this.placed !== last + OP_STRIDE &&
      WORD_RESULTS[this.code[last]] === 1 &&
      this.code[last + 1] === source &&
      !this.named.has(source);
    if (!isResult) {
      this.add(Operation.Move, target, source);
      return;
    }
    this.code[last + 1] = target;
    this.addVersion(`word ${target}`);
    if (this.unchecked.has(source)) this.addUnchecked(target);
  }

  moveArray(target: number, source: number) {
    const last = this.code.length - OP_STRIDE;
    const isResult =
      this.isReachable &&
      last >= 0 &&
      this.placed !== last + OP_STRIDE &&
      ARRAY_RESULTS[this.code[last]] === 1 &&
      this.code[last + 1] === source &&
      !this.namedReferences.has(source);
    if (isResult) this.code[last + 1] = target;
    else this.add(Operation.MoveArray, target, source);
    if (this.scope.packed === undefined) return;
    this.addVersion(`array ${target}`);
    const known = this.getConstantOf(source);
    if (known !== undefined) this.addFact(this.getVersion("array", target), known);
  }

  getConstantOf(reference: number) {
    if (this.fixedReferences.has(reference)) return reference;
    return this.findFact(this.getVersion("array", reference));
  }

  addUnchecked(register: number) {
    if (this.unchecked.has(register)) return;
    if (this.trusted.has(register)) throw new UnsupportedRule("late missing value");
    this.unchecked.add(register);
    for (const target of this.moves.get(register) ?? []) this.addUnchecked(target);
  }

  addMove(target: number, source: number) {
    const targets = this.moves.get(source);
    if (targets === undefined) this.moves.set(source, [target]);
    else targets.push(target);
  }

  compute(operation: number, first: number, second = 0, third = 0, fourth = 0): Value {
    const register = this.getRegister();
    this.add(operation, register, first, second, third, fourth);
    return { kind: "register", register, isBoolean: false, isVariable: false };
  }

  computeBoolean(operation: number, first: number, second: number): Value {
    const register = this.getRegister();
    this.add(operation, register, first, second);
    return { kind: "register", register, isBoolean: true, isVariable: false };
  }

  getWordValue(value: Value): Value {
    if (value.kind === "register" && !value.isBoolean) return value;
    return this.compute(Operation.Move, this.getNumber(value));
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
    if (variable.packed !== undefined) return this.getPlaced(variable.packed);
    if (variable.pool !== undefined) {
      return { kind: "record", pool: variable.pool, id: variable.register, isVariable: true };
    }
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
    if (variable.isStale) {
      this.makeDynamic(variable);
      return this.read(name);
    }
    return variable.value ?? { kind: "constant", value: undefined };
  }

  write(variable: Variable, value: Value) {
    if (variable.register === -1) {
      this.own(value);
      const isOwner = value.kind === "packed" && value.owner !== undefined;
      variable.value = isOwner ? value : this.settle(value);
      variable.isStale = false;
      this.assigned.push(variable);
      return;
    }
    if (this.holdPacked(variable, value)) {
      const place = variable.packed;
      const count = place === undefined ? 0 : Math.max(1, getWordCount(place.layout.bits));
      for (let word = 0; word < count; word++) this.mutable.add((place?.register ?? 0) + word);
      return;
    }
    if (variable.packed !== undefined) this.restartBoxed(variable.node);
    if (this.holdRecord(variable, value)) return;
    if (variable.pool !== undefined) this.restartBoxed(variable.node);
    if (variable.shape?.isMixed === true) {
      this.moveArray(variable.reference, this.getBoxed(value));
      return;
    }
    if (this.isArray(value)) {
      if (variable.isBoolean !== undefined) this.restartBoxed(variable.node);
      const array = this.getArray(value);
      const shape = joinShapes(variable.shape, array.shape);
      const isChanged =
        variable.shape !== undefined &&
        !isUnknownShape(variable.shape) &&
        !isSameShape(shape, variable.shape);
      if (isChanged) this.restartBoxed(variable.node);
      variable.shape = shape;
      this.origins.set(variable.reference, variable.node);
      this.moveArray(variable.reference, array.register);
      return;
    }
    if (variable.shape !== undefined) this.restartBoxed(variable.node);
    const isBoolean = this.isBoolean(value);
    if (variable.isBoolean !== undefined && variable.isBoolean !== isBoolean) {
      this.restartBoxed(variable.node);
    }
    variable.isBoolean = isBoolean;
    this.move(variable.register, this.getInteger(value));
  }

  isArray(value: Value) {
    return (
      value.kind === "array" ||
      value.kind === "packed" ||
      value.kind === "draft" ||
      value.kind === "joined" ||
      value.kind === "hashed" ||
      value.kind === "records" ||
      value.kind === "expanded" ||
      value.kind === "record" ||
      value.kind === "ids" ||
      (value.kind === "constant" && (Array.isArray(value.value) || isWide(value.value)))
    );
  }

  hasOthers(value: Value): value is Value & { kind: "packed" } {
    return value.kind === "packed" && value.layout.others.length > 0;
  }

  decodeNumber(value: Value & { kind: "packed" }, failure: Label): Value {
    const layout = value.layout;
    const count = this.getWord(getNumberCount(layout));
    const code = this.getPackedField(value, 0, layout.bits);
    if (code.kind !== "field") return code;
    const word = this.computeKnown(Operation.Field, code.register, code.shift, code.mask);
    this.addKnownJump(failure, Operation.JumpNotBelow, this.getNumber(word), count);
    if (layout.low === 0) return code;
    return { kind: "biased", field: code, low: layout.low };
  }

  isMixed(value: Value) {
    if (this.hasOthers(value)) return true;
    return value.kind === "array" ? value.shape.isMixed === true : this.isWideConstant(value);
  }

  isWideConstant(value: Value) {
    return value.kind === "constant" && isWide(value.value);
  }

  getBoxed(value: Value): number {
    if (this.isArray(value)) return this.getArray(value).register;
    if (value.kind === "constant" && isScalar(value.value)) {
      return this.getConstantReference(value.value);
    }
    const reference = this.getReference();
    this.add(Operation.Box, reference, this.getInteger(value), this.getItemKind(value));
    return reference;
  }

  getConstantReference(value: Plain) {
    const known = this.constantReferences.get(value);
    if (known !== undefined) return known;
    const reference = this.references.push(value) - 1;
    this.constantReferences.set(value, reference);
    this.fixedReferences.add(reference);
    return reference;
  }

  getArray(value: Value): Value & { kind: "array" } {
    if (value.kind === "array") return value;
    if (value.kind === "joined") {
      const joined = this.callCompiled(FLAT, [value.lists]);
      if (joined.kind !== "array") throw new UnsupportedRule("joined lists");
      return joined;
    }
    if (value.kind === "packed") return this.unpack(value);
    if (value.kind === "draft") {
      const items = value.items.map((_item, index) => this.getDraftItem(value, index));
      console.error('WHYARR FROZE', show(value), (new Error().stack ?? '').split('\n').slice(2, 8).join(' ').replace(/\S*src./g, ''));
      value.isFrozen = true;
      return this.makeArray(items);
    }
    if (value.kind === "hashed") {
      const array = this.createArray(value.shape);
      this.add(Operation.CallArray, array.register, this.calls.length);
      const inputs = [value.register, value.register + 1];
      this.calls.push({ target: this.getPacked().values, method: "get", inputs });
      return { ...array, isStored: true };
    }
    if (value.kind === "records") {
      const words = value.registers.map((register): Value => ({
        kind: "register",
        register,
        isBoolean: false,
        isVariable: false,
      }));
      return this.makeArray(words);
    }
    if (value.kind === "expanded") {
      const list = this.createArray({ kind: "array", item: MIXED, fields: [] });
      const inputs = [{ reference: this.getArray(value.words).register }];
      this.add(Operation.CallArray, list.register, this.calls.length);
      this.calls.push({ target: value.pool, method: "expand", inputs });
      return list;
    }
    if (value.kind === "record") {
      const record = this.createArray(MIXED);
      const records = this.getConstantReference(value.pool.records);
      this.add(Operation.LoadMixed, record.register, records, value.id);
      return record;
    }
    if (value.kind === "ids") {
      const ids = this.createArray({ kind: "array", item: { kind: "word" }, fields: [] });
      this.add(Operation.CallArray, ids.register, this.calls.length);
      const inputs = [{ value: this.tables[value.table] }, value.count];
      this.calls.push({ target: value.pool, method: "copyIds", inputs });
      return ids;
    }
    if (value.kind !== "constant") throw new UnsupportedRule(`array ${value.kind}`);
    const constant = value.value;
    if (!Array.isArray(constant) && typeof constant !== "number") {
      throw new UnsupportedRule("constant array");
    }
    const shape = getConstantShape(constant);
    if (shape.kind !== "array") throw new UnsupportedRule("constant array");
    const register = this.getConstantReference(constant);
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
    if (value.kind === "packed") return getLayoutShape(value.layout);
    if (value.kind === "hashed") return value.shape;
    if (value.kind === "draft") {
      const fields = value.items.map((_item, index) =>
        this.getItemShape(this.getDraftItem(value, index)),
      );
      return { kind: "array", item: undefined, fields };
    }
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
    const range = this.ranges.get(value.register);
    if (range !== undefined) this.ranges.set(register, range);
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
      case "array":
        if (value.shape.isMixed !== true) break;
        return this.getInteger(this.compute(Operation.Unbox, value.register));
      case "packed":
        if (!this.hasOthers(value)) break;
        return this.getInteger(this.decodeNumber(value, this.missing));
      case "field": {
        const field = this.compute(Operation.Field, value.register, value.shift, value.mask);
        const register = this.getInteger(field);
        if (field.kind === "register") this.keepRange(register, value);
        return register;
      }
      case "biased": {
        const low = this.getWord(value.low);
        const sum = this.compute(Operation.Add, this.getInteger(value.field), low);
        const register = this.getInteger(sum);
        if (sum.kind === "register") this.keepRange(register, value);
        return register;
      }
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
    const path = this.path;
    this.assigned = [];
    this.outputs = [];
    this.path = {};
    run();
    this.path = path;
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
          if (declaration.lazy?.isShared === true) {
            variable.flag = this.getRegister();
            variable.register = this.getNamedRegister();
            variable.reference = this.getNamedReference();
            this.add(Operation.Move, variable.flag, this.getWord(0));
          }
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
      case "labeled": {
        const end = this.createLabel();
        this.labels.push({ name: statement.label, end });
        this.branch(() => this.compileStatement(statement.body));
        this.labels.pop();
        this.place(end);
        return;
      }
      case "break":
      case "continue": {
        if (statement.kind === "break" && statement.label !== undefined) {
          const name = statement.label;
          const target = this.labels.findLast((label) => label.name === name);
          if (target === undefined) throw new UnsupportedRule("label");
          this.addJump(target.end, Operation.Jump);
          return;
        }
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
    const start = this.code.length;
    for (let turn = 0; ; turn++) {
      const shortCode = SHORT_TURN_OPERATIONS[this.unrolling] * OP_STRIDE;
      const isShort =
        turn > 0 && turn <= MAXIMUM_SHORT_TURNS && this.code.length - start <= turn * shortCode;
      if (turn > MAXIMUM_TURNS[this.unrolling] && !isShort) {
        this.addDynamic(statement);
        this.compileLoop(statement);
        return;
      }
      if (statement.test !== undefined) {
        const test = this.getTest(statement.test);
        if (!test.isKnown) {
          this.addDynamic(statement);
          this.place(test.pass);
          this.compileLoop(statement);
          return;
        }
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

  compileBitLoop(bits: Variable, position: Variable, body: RuleStatement) {
    const exit = this.createLabel();
    const next = this.createLabel();
    const start = this.createLabel();
    const last = this.code.length - OP_STRIDE;
    const isZeroed =
      this.placed !== this.code.length &&
      this.code[last] === Operation.Move &&
      this.code[last + 1] === position.register;
    if (isZeroed) this.code.length = last;
    this.place(start);
    this.joinedVersion = ++this.version;
    this.repeated++;
    this.branch(() => {
      this.addTarget(exit, this.add(Operation.NextBit, position.register, bits.register));
      this.loops.push({ exit, next });
      this.compileStatement(body);
      this.loops.pop();
      this.place(next);
      this.addJump(start, Operation.Jump);
    });
    this.repeated--;
    this.place(exit);
  }

  compileLoop(statement: RuleStatement & { kind: "for" }) {
    for (const name of getAssigned(statement.test, statement.step, statement.body)) {
      const variable = this.scopes.findLast((scope) => scope.has(name))?.get(name);
      if (variable !== undefined && variable.register === -1) this.makeDynamic(variable);
    }
    const bitLoop = getBitLoop(statement);
    if (bitLoop !== undefined) {
      const bits = this.find(bitLoop.bits);
      const position = this.find(bitLoop.position);
      if (bits.isBoolean === false && position.isBoolean === false) {
        this.compileBitLoop(bits, position, bitLoop.body);
        return;
      }
    }
    const exit = this.createLabel();
    const next = this.createLabel();
    const start = this.createLabel();
    const stepped = getSteppedRange(statement);
    const counter = stepped === undefined ? -1 : this.find(stepped.name).register;
    this.place(start);
    this.joinedVersion = ++this.version;
    this.repeated++;
    this.branch(() => {
      if (statement.test !== undefined) {
        const test = this.getTest(statement.test);
        this.place(test.pass);
        exit.jumps.push(...test.fail.jumps);
      }
      this.loops.push({ exit, next });
      if (stepped !== undefined && counter !== -1) this.ranges.set(counter, stepped.range);
      this.compileStatement(statement.body);
      this.ranges.delete(counter);
      this.loops.pop();
      this.place(next);
      if (statement.step !== undefined) this.evaluate(statement.step);
      this.addJump(start, Operation.Jump);
    });
    this.repeated--;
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
    if (exit === undefined && this.scope.isWordReturned === true) {
      this.add(Operation.Return, this.getNumber(this.getValue(value)));
      this.isReachable = false;
      return;
    }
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
    if (!this.isReachable) return;
    const isFirst =
      exit.returned === undefined &&
      exit.shape === undefined &&
      exit.isBoolean === undefined &&
      exit.packed === undefined;
    if (result.kind === "draft" && isFirst && !this.multiple.has(exit.node)) {
      exit.returned = result;
      this.addJump(exit.end, Operation.Jump);
      return;
    }
    if (exit.returned?.kind === "draft") {
      this.multiple.add(exit.node);
      throw new Restart();
    }
    if (this.holdPacked(exit, result)) {
      this.addJump(exit.end, Operation.Jump);
      return;
    }
    if (exit.packed !== undefined) this.restartBoxed(exit.node);
    if (result.kind === "function") {
      const isOther = exit.returned !== undefined || exit.shape !== undefined;
      if (isOther || exit.isBoolean !== undefined) throw new UnsupportedRule("returned function");
      exit.returned = result;
      this.addJump(exit.end, Operation.Jump);
      return;
    }
    if (exit.returned !== undefined) throw new UnsupportedRule("returned function");
    if (exit.shape?.isMixed === true) {
      this.moveArray(exit.reference, this.getBoxed(result));
      this.addJump(exit.end, Operation.Jump);
      return;
    }
    if (this.isArray(result)) {
      if (exit.isBoolean !== undefined) this.restartBoxed(exit.node);
      const array = this.getArray(result);
      exit.shape = joinShapes(exit.shape, array.shape);
      this.moveArray(exit.reference, array.register);
      this.addJump(exit.end, Operation.Jump);
      return;
    }
    const isBoolean = this.isBoolean(result);
    const isOther = exit.isBoolean !== undefined && exit.isBoolean !== isBoolean;
    if (isOther || exit.shape !== undefined) this.restartBoxed(exit.node);
    exit.isBoolean = isBoolean;
    exit.range = this.joinRange(exit.range, result);
    this.move(exit.register, this.getInteger(result));
    this.addJump(exit.end, Operation.Jump);
  }

  evaluate(expression: RuleExpression) {
    if (expression.kind === "binary" && expression.operator === ",") {
      this.evaluate(expression.left);
      this.evaluate(expression.right);
      return;
    }
    if (expression.kind === "binary" && expression.right === ONE) {
      this.evaluate(expression.left);
      return;
    }
    if (expression.kind === "conditional") {
      const evaluate = (inner: RuleExpression): RuleStatement => ({
        kind: "evaluate",
        expression: inner,
      });
      this.compileStatement({
        kind: "if",
        test: expression.test,
        pass: evaluate(expression.pass),
        fail: evaluate(expression.fail),
      });
      return;
    }
    this.getValue(expression);
  }

  addRecursive(definition: RuleExpression & { kind: "function" }) {
    const parameters = definition.parameters.map((name) => ({ name, shape: undefined }));
    this.recursive.set(definition, {
      parameters,
      result: undefined,
      isGuess: true,
      wrongGuesses: 0,
    });
  }

  findRoutine(value: Value & { kind: "function" }) {
    const routine = this.subroutines.findLast((item) => item.definition === value.definition);
    if (routine === undefined) return undefined;
    const isSame =
      routine.scopes.length === value.scopes.length &&
      routine.scopes.every((scope, index) => scope === value.scopes[index]);
    if (isSame) return routine;
    const inlined = this.calling
      .slice(routine.depth)
      .filter((definition) => !this.recursive.has(definition));
    if (inlined.length === 0) throw new UnsupportedRule("recursive closure");
    for (const definition of inlined) this.addRecursive(definition);
    throw new Restart();
  }

  getOutside(scopes: Scope[]): Outside {
    const read = (name: string) => {
      const variable = scopes.findLast((scope) => scope.has(name))?.get(name);
      if (variable === undefined || variable.register !== -1 || variable.isStale) return undefined;
      const value = variable.value;
      if (value?.kind === "function") {
        return { value: new ClosedFunction(value.definition, this.getOutside(value.scopes)) };
      }
      if (value?.kind !== "constant" || value.value === undefined) return undefined;
      const known = value.value;
      const isFixed = isScalar(known) || Array.isArray(known) || known instanceof PlainFunction;
      if (variable.node === this.scope ? !isFixed && !CONSTANT_TABLES.has(name) : !isFixed) {
        return undefined;
      }
      return { value: known };
    };
    return { read };
  }

  getKnown(expression: RuleExpression): Value | undefined {
    const value = evaluateConstant(expression, this.getOutside(this.scopes), this.evaluation);
    return value === undefined ? undefined : { kind: "constant", value };
  }

  isUnrolled(inputs: RuleExpression[], turns: number) {
    return (
      this.unrolling === 0 &&
      turns <= MAXIMUM_CONSTANT_TURNS &&
      this.exits.length < MAXIMUM_CALL_DEPTH / 2 &&
      inputs.every((input) => this.getKnown(input) !== undefined)
    );
  }

  callFunction(value: Value & { kind: "function" }, inputs: RuleExpression[], exit: Exit) {
    const definition = value.definition;
    const turns = this.calling.filter((caller) => caller === definition).length;
    if (turns > MAXIMUM_INLINE_TURNS && !this.isUnrolled(inputs, turns)) {
      this.addRecursive(definition);
      for (const caller of getSelfCallers(this.statements)) {
        if (!this.recursive.has(caller)) this.addRecursive(caller);
      }
      throw new Restart();
    }
    if (this.exits.length > MAXIMUM_CALL_DEPTH) throw new UnsupportedRule("call depth");
    const names: Scope = new Map();
    for (const [position, name] of value.definition.parameters.entries()) {
      const variable = this.createVariable(value.definition, undefined);
      if (position < inputs.length) {
        const input = inputs[position];
        const isTuple = input.kind === "array" && isOnlyIndexed(value.definition.body, name);
        this.write(variable, isTuple ? this.getTuple(input.items) : this.getValue(input));
      }
      names.set(name, variable);
    }
    const scopes = this.scopes;
    const loops = this.loops;
    this.scopes = [...value.scopes, names, new Map()];
    this.loops = [];
    this.exits.push(exit);
    this.calling.push(definition);
    this.branch(() => this.compileStatements(definition.body));
    this.calling.pop();
    if (this.isReachable) {
      const hasResult =
        exit.isBoolean !== undefined || exit.shape !== undefined || exit.packed !== undefined;
      if (exit.register !== -1 && (hasResult || exit.returned?.kind === "draft")) {
        throw new UnsupportedRule("missing return");
      }
      this.addJump(exit.end, Operation.Jump);
    }
    this.exits.pop();
    this.scopes = scopes;
    this.loops = loops;
  }

  callRecursive(
    value: Value & { kind: "function" },
    inputs: RuleExpression[],
    node: object,
  ): Value {
    const definition = value.definition;
    const values = inputs.map((input) => this.getInput(this.getValue(input)));
    if (!this.isReachable) return { kind: "constant", value: undefined };
    if (values.length !== definition.parameters.length) throw new UnsupportedRule("inputs");
    const known = this.findRoutine(value);
    if (known !== undefined) {
      const isBoolean = known.exit.isBoolean;
      const found: RuleShape | undefined =
        known.exit.shape ??
        (isBoolean === undefined ? undefined : { kind: isBoolean ? "boolean" : "word" });
      const recursion = this.recursive.get(definition);
      known.expected ??= found ??
        recursion?.result ??
        (recursion?.wrongGuesses === 0 ? this.guessReturned(definition.body) : undefined) ?? {
          kind: "word",
        };
      const returned = this.enter(known, values);
      this.addJump(known.entry, Operation.Jump);
      this.place(returned);
      this.forgetFacts();
      return this.copyResult(known, known.expected);
    }
    const outside = this.scopes;
    this.scopes = value.scopes;
    for (const name of getAssigned(...definition.body)) {
      const variable = this.scopes.findLast((scope) => scope.has(name))?.get(name);
      if (variable !== undefined && variable.register === -1) this.makeDynamic(variable);
    }
    const nodes = this.recursive.get(definition)?.parameters ?? [];
    const exit: Exit = {
      node,
      pass: this.createLabel(),
      fail: this.createLabel(),
      end: this.createLabel(),
      register: this.getRegister(),
      reference: this.getNamedReference(),
      shape: this.boxed.has(node) ? MIXED : undefined,
      isBoolean: undefined,
      packed: undefined,
    };
    const frame = this.frames.length;
    this.frames.push(this.registers.length, 0, this.references.length, 0);
    const parameters = nodes.map((parameter, index) => {
      const variable = this.createVariable(parameter, undefined);
      variable.register = this.getNamedRegister();
      variable.reference = this.getNamedReference();
      const given = this.boxed.has(parameter) ? MIXED : this.getItemShape(values[index]);
      const shape = given.kind === "array" ? joinShapes(parameter.shape, given) : given;
      if (shape.kind === "array") variable.shape = shape;
      else variable.isBoolean = shape.kind === "boolean";
      return variable;
    });
    const entry = this.createLabel();
    const routine: Subroutine = {
      definition,
      scopes: value.scopes,
      depth: this.calling.length,
      entry,
      frame,
      parameters,
      exit,
      expected: undefined,
    };
    const returned = this.enter(routine, values);
    this.place(entry);
    this.forgetFacts();
    const loops = this.loops;
    this.scopes = [
      ...value.scopes,
      new Map(definition.parameters.map((name, index) => [name, parameters[index]])),
      new Map(),
    ];
    this.loops = [];
    this.exits.push(exit);
    this.subroutines.push(routine);
    this.compileRecursion(routine, definition.body);
    if (this.isReachable) throw new UnsupportedRule("missing return");
    this.subroutines.pop();
    this.exits.pop();
    this.loops = loops;
    this.scopes = outside;
    this.place(exit.end);
    this.add(Operation.RestoreFrame, frame);
    this.isReachable = false;
    this.frames[frame + 1] = this.registers.length;
    this.frames[frame + 3] = this.references.length;
    this.place(returned);
    this.forgetFacts();
    const result: RuleShape = exit.shape ?? {
      kind: exit.isBoolean === true ? "boolean" : "word",
    };
    if (exit.returned !== undefined || exit.packed !== undefined) {
      throw new UnsupportedRule("returned value");
    }
    this.checkResult(routine, result);
    return this.copyResult(routine, result);
  }

  getReadInputs(code: number[]) {
    const end = this.width * this.scope.states.length;
    const isRead = new Uint8Array(end);
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      for (const position of this.getMentions(code, offset)) {
        if (position >= 0 && position < end) isRead[position] = 1;
      }
    }
    const inputs: number[] = [];
    for (let position = 0; position < end; position++) {
      if (isRead[position] === 1) inputs.push(position);
    }
    return inputs;
  }

  getMentions(code: number[], offset: number) {
    const mentioned = code.slice(offset + 1, offset + OP_STRIDE);
    const operation = code[offset];
    const first = code[offset + 1];
    const width = this.width;
    if (operation === Operation.Emit) mentioned.push(...this.emits.slice(first, first + width));
    if (operation === Operation.EmitState) {
      mentioned.push(...this.emits.slice(first, first + 2 * width));
    }
    if (operation === Operation.HashTerms) mentioned.push(...this.tables[code[offset + 4]]);
    if (operation === Operation.SelectIds) {
      for (let word = 1; word < code[offset + 4]; word++) mentioned.push(code[offset + 2] + word);
    }
    const isCall = operation === Operation.Call || operation === Operation.CallArray;
    if (isCall || operation === Operation.LoadOrCall) {
      for (const input of this.calls[code[offset + (isCall ? 2 : 4)]].inputs) {
        if (typeof input === "number") mentioned.push(input);
        else if ("reference" in input) mentioned.push(input.reference);
        else if ("boolean" in input) mentioned.push(input.boolean);
      }
    }
    return mentioned;
  }

  getRegisters(): RuleRegisters {
    const words = this.registers.length;
    const size = words + this.references.length;
    const constants = new Uint8Array(size);
    for (const constant of this.constants.keys()) constants[constant] = 1;
    for (const constant of this.constantReferences.values()) constants[words + constant] = 1;
    const positions = this.scope.constants.D;
    const pools = this.scope.constants.RP;
    const columns = new Set<unknown>();
    for (const pool of Array.isArray(pools) ? pools : []) {
      if (!(pool instanceof RecPool)) continue;
      for (const column of pool.columns) columns.add(column.values);
      columns.add(pool.keys);
      for (const table of getBitTables(pool.words)) columns.add(table);
    }
    return {
      words,
      size,
      constants,
      frames: this.frames,
      fixedTables: Uint8Array.from(this.tables, (table) =>
        columns.has(table) || (Array.isArray(positions) && positions.includes(table)) ? 1 : 0,
      ),
      throwingCalls: Uint8Array.from(this.calls, (call) =>
        call.target === ESCAPE ||
        (call.target === this.scope.constants.H && THROWING_HELPERS.has(call.method))
          ? 1
          : 0,
      ),
      sharedCalls: Uint8Array.from(this.calls, (call) =>
        call.target instanceof RecPool && POOL_LISTS.has(call.method) ? 1 : 0,
      ),
      getHiddenReads: (code, offset) => this.getHiddenReads(code, offset),
    };
  }

  getCall(code: number[], offset: number) {
    switch (code[offset]) {
      case Operation.Call:
      case Operation.CallArray:
        return this.calls[code[offset + 2]];
      case Operation.LoadOrCall:
        return this.calls[code[offset + 4]];
      case Operation.HasItem:
      case Operation.HasItems:
      case Operation.WithoutItem:
      case Operation.WithItem:
        return this.calls[code[offset + 5]];
    }
    return undefined;
  }

  getHiddenReads(code: number[], offset: number) {
    const operation = code[offset];
    const first = code[offset + 1];
    const width = this.width;
    const words = this.registers.length;
    const used: number[] = [];
    if (operation === Operation.Emit) used.push(...this.emits.slice(first, first + width));
    if (operation === Operation.EmitState) {
      for (let entry = first; entry < first + 2 * width; entry += 2) {
        const isArray = this.emits[entry + 1] === ItemKind.Array;
        used.push(this.emits[entry] + (isArray ? words : 0));
      }
    }
    if (operation === Operation.HashTerms) used.push(...this.tables[code[offset + 4]]);
    if (operation === Operation.SelectIds) {
      for (let word = 1; word < code[offset + 4]; word++) used.push(code[offset + 2] + word);
    }
    for (const input of this.getCall(code, offset)?.inputs ?? []) {
      if (typeof input === "number") used.push(input);
      else if ("boolean" in input) used.push(input.boolean);
      else if ("reference" in input) used.push(words + input.reference);
    }
    return used;
  }

  countUses(code: number[]) {
    const uses = new Int32Array(this.registers.length);
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      for (const register of this.getHiddenReads(code, offset)) uses[register]++;
      for (let field = 1; field < 5; field++) {
        const kind = getOperandKind(code, offset, field);
        const isArray = kind === OperandKind.Array || kind === OperandKind.ArrayResult;
        if (kind !== OperandKind.Number && !isArray) uses[code[offset + field]]++;
      }
    }
    return uses;
  }

  fuse(code: number[]) {
    const uses = this.countUses(code);
    const isTarget = new Uint8Array(code.length + OP_STRIDE);
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      if (hasTarget(code[offset])) isTarget[code[offset + 5]] = 1;
    }
    const result: number[] = [];
    const positions = new Int32Array(code.length + OP_STRIDE);
    let barrier = 0;
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      if (isTarget[offset] === 1) barrier = result.length;
      positions[offset] = result.length;
      const next = code.slice(offset, offset + OP_STRIDE);
      if (next[0] === Operation.HashWord) this.joinTag(result, next, barrier);
      for (;;) {
        const last = result.length - OP_STRIDE;
        const passed = result[last + 1];
        if (last < barrier || uses[passed] !== 2 || this.named.has(passed)) break;
        const joined = this.join(result.slice(last), next);
        if (joined === undefined) break;
        result.length = last;
        next.splice(0, OP_STRIDE, ...joined);
      }
      result.push(...next);
    }
    positions[code.length] = result.length;
    for (let offset = 0; offset < result.length; offset += OP_STRIDE) {
      if (hasTarget(result[offset])) result[offset + 5] = positions[result[offset + 5]];
    }
    return result;
  }

  joinTag(code: number[], next: number[], barrier: number) {
    const high = next[1];
    const low = next[2];
    let offset = code.length - OP_STRIDE;
    while (offset >= barrier && WORD_RESULTS[code[offset]] === 1) {
      for (let field = 1; field < OP_STRIDE; field++) {
        if (code[offset + field] === high || code[offset + field] === low) return;
      }
      offset -= OP_STRIDE;
    }
    if (offset < barrier || code[offset] !== Operation.HashByte) return;
    const tag = this.constants.get(code[offset + 3]);
    if (tag === undefined || code[offset + 1] !== high || code[offset + 2] !== low) return;
    code.splice(offset, OP_STRIDE);
    next.splice(0, OP_STRIDE, Operation.HashTagged, high, low, tag, next[3], 0);
  }

  join(last: number[], next: number[]): number[] | undefined {
    const passed = last[1];
    const operation = last[0];
    const isItem = operation === Operation.LoadItem || operation === Operation.LoadItemNear;
    switch (next[0]) {
      case Operation.LoadItem: {
        const added = this.constants.get(last[3]);
        const isAdded = operation === Operation.Add;
        if (next[3] !== passed || added === undefined || Math.abs(added) > 64) return undefined;
        if (!isAdded && operation !== Operation.Subtract) return undefined;
        return [Operation.LoadItemNear, next[1], next[2], last[2], isAdded ? added : -added, 0];
      }
      case Operation.JumpEqual:
      case Operation.JumpNotEqual: {
        if (!isItem || (next[1] !== passed && next[2] !== passed)) return undefined;
        const other = next[1] === passed ? next[2] : next[1];
        const isEqual = next[0] === Operation.JumpEqual;
        const jump = isEqual ? Operation.JumpItemEqual : Operation.JumpItemNotEqual;
        return [jump, last[2], last[3], last[4], other, next[5]];
      }
      case Operation.HashScalar: {
        const isTripled = operation === Operation.Multiply && this.constants.get(last[3]) === 3;
        if (!isTripled || next[4] !== passed) return undefined;
        return [Operation.HashItem, next[1], next[2], next[3], last[2], 0];
      }
      case Operation.Load:
        if (operation !== Operation.LoadItem || next[3] !== passed) return undefined;
        return [Operation.LoadTableItem, next[1], last[2], last[3], next[2], 0];
      case Operation.LoadMixed: {
        const isSame = operation === Operation.LoadTableItem && next[2] === last[2];
        if (!isSame || next[3] !== passed) return undefined;
        return [Operation.LoadTagged, next[1], last[2], last[3], last[4], 0];
      }
    }
    return undefined;
  }

  getFrameLiveness(code: number[], registers: RuleRegisters) {
    const words = registers.words;
    const tracked = new Uint8Array(registers.size);
    for (let frame = 0; frame < this.frames.length; frame += 4) {
      tracked.fill(1, this.frames[frame], this.frames[frame + 1]);
      tracked.fill(1, words + this.frames[frame + 2], words + this.frames[frame + 3]);
    }
    for (let item = 0; item < tracked.length; item++) {
      if (registers.constants[item] === 1) tracked[item] = 0;
    }
    return new Liveness(code, tracked, getEffects(code, registers));
  }

  saveFrames(code: number[], registers: RuleRegisters) {
    const joined = joinOperations(code);
    if (this.frames.length === 0) return joined;
    const live = this.getFrameLiveness(code, registers);
    const words = registers.words;
    for (let offset = 0; offset < code.length; offset += OP_STRIDE) {
      const isCall = code[offset] === Operation.SaveFrame;
      if (!isCall && code[offset] !== Operation.RestoreFrame) continue;
      joined[offset + 2] = words;
      if (!isCall) continue;
      const [firstWord, lastWord, firstReference, lastReference] = this.frames.slice(
        code[offset + 1],
      );
      const returned = code[offset + 5] / OP_STRIDE;
      const saved: number[] = [];
      const arrays: number[] = [];
      for (let word = firstWord; word < lastWord; word++) {
        if (live.has(returned, word)) saved.push(word);
      }
      for (let item = firstReference; item < lastReference; item++) {
        if (live.has(returned, words + item)) arrays.push(item);
      }
      joined[offset + 1] = joined.length;
      joined.push(saved.length, arrays.length, ...saved, ...arrays);
    }
    return joined;
  }

  guessReturned(body: RuleStatement[]): RuleShape | undefined {
    const last = body.at(-1);
    return last?.kind === "return" && last.value !== undefined ? this.guess(last.value) : undefined;
  }

  guess(expression: RuleExpression): RuleShape | undefined {
    switch (expression.kind) {
      case "constant":
        return { kind: typeof expression.value === "boolean" ? "boolean" : "word" };
      case "array":
        return UNKNOWN_ARRAY;
      case "conditional":
        return this.guess(expression.pass) ?? this.guess(expression.fail);
      case "binary":
        return { kind: BOOLEAN_OPERATORS.has(expression.operator) ? "boolean" : "word" };
      case "name": {
        const variable = this.scopes
          .findLast((scope) => scope.has(expression.name))
          ?.get(expression.name);
        if (variable?.shape !== undefined) return variable.shape;
        if (variable?.isBoolean === true) return { kind: "boolean" };
        const value = variable?.value;
        return value === undefined || value.kind === "function"
          ? undefined
          : this.getItemShape(value);
      }
      case "call": {
        const callee = expression.callee;
        if (callee.kind === "function") return this.guessReturned(callee.body);
        if (callee.kind !== "name") return undefined;
        const variable = this.scopes.findLast((scope) => scope.has(callee.name))?.get(callee.name);
        const target = variable?.value?.kind === "constant" ? variable.value.value : undefined;
        if (!(target instanceof PlainFunction)) return undefined;
        if (target.result === "boolean") return { kind: "boolean" };
        if (target.result !== "first" && target.result !== "joined") return undefined;
        return this.guess(expression.inputs[0]) ?? UNKNOWN_ARRAY;
      }
    }
    return undefined;
  }

  compileRecursion(routine: Subroutine, body: RuleStatement[]) {
    try {
      this.branch(() => this.compileStatements(body));
    } catch (error) {
      const recursion = this.recursive.get(routine.definition);
      const isGuessed = routine.expected !== undefined && recursion?.isGuess === true;
      if (!(error instanceof UnsupportedRule) || !isGuessed || recursion === undefined) throw error;
      const wrong = routine.expected?.kind;
      do {
        recursion.result = RESULT_GUESSES[recursion.wrongGuesses++];
      } while (recursion.result?.kind === wrong && recursion.wrongGuesses < RESULT_GUESSES.length);
      recursion.isGuess = recursion.wrongGuesses < RESULT_GUESSES.length;
      throw new Restart();
    }
  }

  checkResult(routine: Subroutine, result: RuleShape) {
    if (routine.expected === undefined || isSameShape(routine.expected, result)) return;
    const recursion = this.recursive.get(routine.definition);
    if (recursion === undefined) throw new UnsupportedRule("recursion");
    const known = recursion.isGuess ? undefined : recursion.result;
    recursion.isGuess = false;
    const isGrown = known?.kind === "array" && result.kind === "array";
    if (known !== undefined && !isGrown) this.restartBoxed(routine.exit.node);
    recursion.result = isGrown ? joinShapes(known, result) : result;
    if (known !== undefined && isSameShape(known, recursion.result)) {
      this.restartBoxed(routine.exit.node);
    }
    throw new Restart();
  }

  getInput(value: Value): Value {
    if (value.kind === "constant" && value.value !== undefined) return value;
    if (value.kind === "unsigned") return this.getSigned(value);
    if (value.kind === "field") {
      const register = this.getInteger(value);
      return { kind: "register", register, isBoolean: false, isVariable: false };
    }
    if (value.kind !== "register" && value.kind !== "array") throw new UnsupportedRule("input");
    return value.isVariable ? this.copy(value) : value;
  }

  enter(routine: Subroutine, values: Value[]) {
    const returned = this.createLabel();
    const inputs = values.map((value, index) => {
      const variable = routine.parameters[index];
      if (variable.shape?.isMixed === true) return this.getBoxed(value);
      const shape = this.getItemShape(value);
      const isExpected =
        variable.shape === undefined
          ? shape.kind === (variable.isBoolean === true ? "boolean" : "word")
          : shape.kind === "array" &&
            isSameShape(joinShapes(variable.shape, shape), variable.shape);
      const parameter = this.recursive.get(routine.definition)?.parameters[index];
      if (!isExpected && variable.shape !== undefined && shape.kind === "array" && parameter) {
        parameter.shape = joinShapes(variable.shape, shape);
        throw new Restart();
      }
      if (!isExpected) this.restartBoxed(variable.node);
      return variable.shape === undefined ? this.getInteger(value) : this.getArray(value).register;
    });
    this.addTarget(returned, this.add(Operation.SaveFrame, routine.frame));
    for (const [index, variable] of routine.parameters.entries()) {
      if (variable.shape === undefined) {
        this.add(Operation.Move, variable.register, inputs[index]);
      } else {
        this.moveArray(variable.reference, inputs[index]);
      }
    }
    return returned;
  }

  addTarget(label: Label, offset: number) {
    if (offset !== -1) label.jumps.push(offset);
  }

  copyResult(routine: Subroutine, shape: RuleShape): Value {
    const isArray = shape.kind === "array";
    const register = isArray ? routine.exit.reference : routine.exit.register;
    const result = this.getShaped(shape, register);
    return result.kind === "register" || result.kind === "array" ? this.copy(result) : result;
  }

  getTuple(expressions: RuleExpression[]): Value {
    const items = expressions.map((expression) => {
      const value = this.getValue(expression);
      this.own(value);
      const isCopied = (value.kind === "register" || value.kind === "array") && value.isVariable;
      return isCopied ? this.copy(value) : value;
    });
    return { kind: "tuple", items };
  }

  isEmit(expression: RuleExpression) {
    return (
      expression.kind === "name" &&
      expression.name === "emit" &&
      !this.scopes.some((scope) => scope.has("emit"))
    );
  }

  getCallee(expression: RuleExpression) {
    if (expression.kind !== "call") return undefined;
    const isLazy = expression.callee.kind === "assign" && expression.callee.operator === "??";
    if (expression.callee.kind !== "function" && expression.callee.kind !== "name" && !isLazy)
      return undefined;
    if (this.isEmit(expression.callee)) return undefined;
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
        const start = this.code.length;
        if (operator === "&&") this.addCondition(left, rest, fail);
        else this.addCondition(left, pass, rest);
        this.place(rest);
        const isAlwaysRun = this.isReachable && this.code.length === start;
        if (isAlwaysRun) this.addCondition(right, pass, fail);
        else if (this.isReachable) this.branch(() => this.addCondition(right, pass, fail));
        return;
      }
      if (COMPARISONS.has(operator)) {
        this.addComparison(operator, left, right, pass, fail);
        return;
      }
    }
    if (
      expression.kind === "assign" &&
      expression.operator === "??" &&
      expression.target.kind === "name" &&
      this.find(expression.target.name).flag === -1
    ) {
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
    if (this.addEveryItem(expression, pass, fail)) return;
    const callee = this.getCallee(expression);
    const isInlined = callee !== undefined && !this.recursive.has(callee.definition);
    if (isInlined && expression.kind === "call") {
      const end = this.createLabel();
      this.callFunction(callee, expression.inputs, {
        node: expression,
        pass,
        fail,
        end,
        register: -1,
        reference: -1,
        shape: undefined,
        isBoolean: undefined,
        packed: undefined,
      });
      return;
    }
    const value = this.getValue(expression);
    if (!this.isReachable) return;
    if (value.kind === "constant") {
      this.addJump(value.value ? pass : fail, Operation.Jump);
      return;
    }
    if (value.kind === "array" && this.isMixed(value)) {
      const truth = this.getInteger(this.compute(Operation.Truth, value.register));
      this.addJump(fail, Operation.JumpEqual, truth, this.getWord(0));
    } else if (value.kind === "field") {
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
    const isEquality = operator === "===" || operator === "!==";
    const tests =
      isEquality && right.kind === "constant" && right.value === 1
        ? getJoinedTests(left)
        : undefined;
    if (tests !== undefined) {
      const joined = tests.reduceRight((rest, test) => ({
        kind: "binary",
        operator: "&&",
        left: test,
        right: rest,
      }));
      if (operator === "===") this.addCondition(joined, pass, fail);
      else this.addCondition(joined, fail, pass);
      return;
    }
    if (isEquality && right.kind === "constant" && right.value === 0) {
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
    if (left.kind === "register" && right.kind === "constant" && typeof right.value === "number") {
      const range = this.ranges.get(left.register);
      const isYes = range && compareRange(operator, range, right.value);
      if (isYes !== undefined) {
        this.addJump(isYes ? pass : fail, Operation.Jump);
        return;
      }
    }
    if (left.kind === "array" && left.shape.isOptional === true && isMissing(right)) {
      this.addWordComparison(operator, left, { kind: "constant", value: MISSING }, pass, fail);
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
    if (this.comparePacked(operator, left, right, pass, fail)) return;
    if (left.kind === "biased" && right.kind === "constant") {
      const bound = Number(right.value) - left.low;
      if (typeof right.value === "number" && isWord(bound)) {
        this.addFieldComparison(operator, left.field, bound, pass, fail);
        return;
      }
    }
    const isOther = (value: Value, other: Value) =>
      this.isWideConstant(value) && !this.isMixed(other) && !this.isArray(other);
    const isEquality = operator === "===" || operator === "!==";
    if (isEquality && (isOther(left, right) || isOther(right, left))) {
      this.addJump(operator === "===" ? fail : pass, Operation.Jump);
      return;
    }
    const areMixed = this.isMixed(left) || this.isMixed(right);
    if (areMixed || (this.isArray(left) && this.isArray(right))) {
      const first = this.getBoxed(left);
      const second = this.getBoxed(right);
      if (operator !== "===" && operator !== "!==") {
        if (!areMixed) throw new UnsupportedRule("array order");
        const isSwapped = operator === ">" || operator === "<=";
        const isLess = operator === "<" || operator === ">";
        const [lower, higher] = isSwapped ? [second, first] : [first, second];
        const operation = isLess ? Operation.JumpMixedAtLeast : Operation.JumpMixedLess;
        this.addJump(fail, operation, lower, higher);
        this.addJump(pass, Operation.Jump);
        return;
      }
      const [target, other] = operator === "===" ? [pass, fail] : [fail, pass];
      this.addJump(other, Operation.JumpDifferentArray, first, second);
      this.addJump(target, Operation.Jump);
      return;
    }
    const isDifferent =
      this.isArray(left) !== this.isArray(right) || this.isBoolean(left) !== this.isBoolean(right);
    if (isDifferent) {
      if (operator !== "===" && operator !== "!==") throw new UnsupportedRule("mixed types");
      this.addJump(operator === "===" ? fail : pass, Operation.Jump);
      return;
    }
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
        if (last === -1 || this.code.length !== last + OP_STRIDE) {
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

  addFieldComparison(
    operator: string,
    field: Value & { kind: "field" },
    bound: number,
    pass: Label,
    fail: Label,
  ) {
    const isEquality = operator === "===" || operator === "!==";
    if (isEquality && (bound < 0 || bound > field.mask)) {
      this.addJump(operator === "===" ? fail : pass, Operation.Jump);
      return;
    }
    this.addWordComparison(operator, field, { kind: "constant", value: bound }, pass, fail);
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
    if (operator === "-" && (this.isMixed(left) || this.isMixed(right))) {
      return this.compute(Operation.MixedSubtract, this.getBoxed(left), this.getBoxed(right));
    }
    if (left.kind === "array" && this.isMixed(left)) {
      return this.combine(operator, this.compute(Operation.UnboxOperand, left.register), right);
    }
    if (right.kind === "array" && this.isMixed(right)) {
      return this.combine(operator, left, this.compute(Operation.UnboxOperand, right.register));
    }
    if (this.isBoolean(left)) return this.combine(operator, this.getCount(left), right);
    if (this.isBoolean(right)) return this.combine(operator, left, this.getCount(right));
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
      if (this.scope.packed !== undefined && right.kind === "constant") {
        return this.computeKnown(operation, this.getNumber(left), this.getNumber(right));
      }
      return this.compute(operation, this.getNumber(left), this.getNumber(right));
    }
    return this.compute(operation, this.getBits(left), this.getBits(right));
  }

  getCount(value: Value): Value {
    if (value.kind === "constant") return { kind: "constant", value: Number(value.value) };
    return value.kind === "register" ? { ...value, isBoolean: false } : value;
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
        return this.getNewArray(expression.items, expression);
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
          const length = object.isStored === true ? object.shape.length : undefined;
          if (length !== undefined) return { kind: "constant", value: length };
          return this.compute(Operation.Length, object.register);
        }
        if (object.kind === "packed" && expression.property === "length") {
          return this.getPackedLength(object);
        }
        if (object.kind === "tuple" && expression.property === "length") {
          return { kind: "constant", value: object.items.length };
        }
        if (object.kind === "draft" && expression.property === "length") {
          return { kind: "constant", value: object.items.length };
        }
        if (object.kind === "hashed" && expression.property === "length") {
          return this.compute(Operation.Length, this.getArray(object).register);
        }
        if (object.kind === "records" && expression.property === "length") {
          return { kind: "constant", value: object.registers.length };
        }
        const isLoaded = object.kind === "expanded" || object.kind === "record";
        if (isLoaded && expression.property === "length") {
          return this.compute(Operation.Length, this.getArray(object).register);
        }
        if (object.kind === "ids" && expression.property === "length") {
          return {
            kind: "register",
            register: object.count,
            isBoolean: false,
            isVariable: false,
          };
        }
        if (object.kind !== "constant") throw new UnsupportedRule(expression.property);
        if (object.value instanceof RuleLevel && expression.property === "value") {
          if (this.level === undefined) {
            this.level = object.value.level;
            this.levelRegister = this.getRegister();
          }
          return {
            kind: "register",
            register: this.levelRegister,
            isBoolean: false,
            isVariable: false,
          };
        }
        const isFixed = Array.isArray(object.value) || ArrayBuffer.isView(object.value);
        if (
          !FIXED_TABLES.has(expression.property) &&
          !(isFixed && expression.property === "length")
        ) {
          console.error('WHYARR MEMBER', show(object), expression.property); throw new UnsupportedRule(expression.property);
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

  getNewArray(expressions: RuleExpression[], node: object): Value {
    const grown = this.grown.get(node);
    if (grown !== undefined && !this.unpacked.has(node)) {
      return this.createOwned(grown.layout, node, { kind: "constant", value: [] });
    }
    if (this.scope.packed !== undefined && !this.solid.has(node)) {
      return this.createDraft(
        node,
        expressions.map((item) => this.keepItem(this.getValue(item))),
      );
    }
    return this.makeArray(
      expressions.map((item) => this.getOperand(item, { kind: "array", items: expressions })),
    );
  }

  makeArray(values: Value[]): Value & { kind: "array" } {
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
    const reference = this.getNamedReference();
    const node = paths[paths.length - 1][1];
    let shape: ArrayShape | undefined = this.boxed.has(node) ? MIXED : undefined;
    let isBoolean: boolean | undefined;
    let packed: PackedPlace | undefined;
    let range: Range | undefined;
    for (const [label, expression] of paths) {
      this.place(label);
      this.branch(() => {
        if (!this.isReachable) return;
        const value = this.getValue(expression);
        if (!this.isReachable) return;
        const holder: Holder = { node, shape, isBoolean, packed };
        const isHeld = this.holdPacked(holder, value);
        packed = holder.packed;
        if (isHeld) {
          this.addJump(end, Operation.Jump);
          return;
        }
        if (packed !== undefined) this.restartBoxed(node);
        if (shape?.isMixed === true) {
          this.moveArray(reference, this.getBoxed(value));
          this.addJump(end, Operation.Jump);
          return;
        }
        if (this.isArray(value)) {
          const array = this.getArray(value);
          if (isBoolean !== undefined) this.restartBoxed(node);
          shape = joinShapes(shape, array.shape);
          this.moveArray(reference, array.register);
          this.addJump(end, Operation.Jump);
          return;
        }
        const isOther = isBoolean !== undefined && isBoolean !== this.isBoolean(value);
        if (isOther || shape !== undefined) this.restartBoxed(node);
        isBoolean = this.isBoolean(value);
        range = this.joinRange(range, value);
        this.move(register, this.getInteger(value));
        this.addJump(end, Operation.Jump);
      });
    }
    this.place(end);
    if (packed !== undefined) return this.getPlaced(packed);
    if (shape !== undefined) {
      this.origins.set(reference, node);
      return { kind: "array", register: reference, shape, isVariable: false };
    }
    this.setRange(register, range);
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
      const isItem =
        this.getLast(Operation.LoadItem, first) !== -1 ||
        this.getLast(Operation.LoadBoolean, first) !== -1;
      const isPresent = first.kind === "field" || first.kind === "biased" || this.isArray(first);
      if (isPresent || first.kind === "unsigned" || isItem) return first;
      const load = this.getLast(Operation.Load, first);
      if (load === -1) {
        const isChecked = first.kind === "register" && !this.unchecked.has(first.register);
        if (isChecked) {
          this.trusted.add(first.register);
          return first;
        }
        throw new UnsupportedRule("checked value");
      }
      this.code[load] = Operation.LoadChecked;
      if (first.kind === "register") this.unchecked.delete(first.register);
      return first;
    }
    if (operator === "&&" || operator === "||") {
      const first = this.getValue(left);
      if (first.kind === "constant") {
        return Boolean(first.value) === (operator === "&&") ? this.getValue(right) : first;
      }
      if (this.isArray(first)) throw new UnsupportedRule("array operand");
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

  getLazy(variable: Variable, expression: RuleExpression): Value {
    if (variable.value !== undefined && !variable.isStale) return variable.value;
    const known = this.boxed.has(variable.node) ? undefined : this.getKnown(expression);
    if (known !== undefined) {
      variable.value = known;
      variable.isLazy = true;
      return known;
    }
    const computed = this.createLabel();
    let kept: Value | undefined;
    this.addJump(computed, Operation.JumpNotEqual, variable.flag, this.getWord(0));
    this.branch(() => {
      const value = this.getValue(expression);
      if (!this.isReachable) return;
      kept = this.keep(variable, value);
      this.add(Operation.Move, variable.flag, this.getWord(1));
    });
    this.place(computed);
    if (kept === undefined) {
      this.isReachable = false;
      return { kind: "constant", value: undefined };
    }
    variable.value = kept;
    variable.isLazy = true;
    if (kept.kind !== "constant" && kept.kind !== "function") {
      variable.isStale = false;
      this.assigned.push(variable);
    }
    return kept;
  }

  keep(variable: Variable, value: Value): Value {
    const isBoxed = this.boxed.has(variable.node);
    if (value.kind === "function" || (value.kind === "constant" && !isBoxed)) return value;
    const items = isBoxed || value.kind !== "draft" ? undefined : this.keepItems(variable, value);
    if (items !== undefined) return items;
    if (this.holdPacked(variable, value) && variable.packed !== undefined) {
      return this.getPlaced(variable.packed);
    }
    if (isBoxed || this.isArray(value)) {
      const array = isBoxed ? this.getBoxed(value) : this.getArray(value).register;
      const stored = isBoxed ? MIXED : this.getArray(value).shape;
      const shape = joinShapes(variable.shape, stored);
      const isChanged = variable.shape !== undefined && !isSameShape(shape, variable.shape);
      if (isChanged || variable.isBoolean !== undefined) this.restartBoxed(variable.node);
      variable.shape = shape;
      this.origins.set(variable.reference, variable.node);
      this.moveArray(variable.reference, array);
      return { kind: "array", register: variable.reference, shape, isVariable: true };
    }
    const word = value.kind === "unsigned" ? this.getSigned(value) : value;
    const isBoolean = this.isBoolean(word);
    const isOther = variable.isBoolean !== undefined && variable.isBoolean !== isBoolean;
    if (isOther || variable.shape !== undefined) this.restartBoxed(variable.node);
    variable.isBoolean = isBoolean;
    this.move(variable.register, this.getInteger(word));
    this.keepRange(variable.register, word);
    return { kind: "register", register: variable.register, isBoolean, isVariable: true };
  }

  keepRange(register: number, value: Value) {
    this.setRange(register, this.getValueRange(value));
  }

  setRange(register: number, range: Range | undefined) {
    if (range !== undefined && isWord(range.low) && isWord(range.high)) {
      this.ranges.set(register, range);
    }
  }

  joinRange(known: Range | undefined, value: Value): Range {
    const range = this.getValueRange(value) ?? { low: -Infinity, high: Infinity };
    return {
      low: Math.min(known?.low ?? Infinity, range.low),
      high: Math.max(known?.high ?? -Infinity, range.high),
    };
  }

  keepItems(variable: Variable, draft: Draft): Value | undefined {
    const values = draft.items.map((_item, index) => this.getDraftItem(draft, index));
    const isScalarItem = (value: Value) =>
      !this.isArray(value) && value.kind !== "function" && value.kind !== "unsigned";
    if (draft.source !== undefined || !values.every(isScalarItem)) return undefined;
    variable.kept ??= values.map((value): Value =>
      value.kind === "constant"
        ? value
        : {
            kind: "register",
            register: this.getNamedRegister(),
            isBoolean: this.isBoolean(value),
            isVariable: false,
          },
    );
    if (variable.kept.length !== values.length) throw new UnsupportedRule("lazy array");
    for (const [index, value] of values.entries()) {
      const kept = variable.kept[index];
      if (kept.kind === "constant") {
        const isSame = value.kind === "constant" && value.value === kept.value;
        if (!isSame) throw new UnsupportedRule("lazy item");
        continue;
      }
      this.move(this.getInteger(kept), this.getInteger(value));
      this.keepRange(this.getInteger(kept), value);
    }
    const array = this.createDraft(draft.node, variable.kept.slice());
    array.isFrozen = true;
    return array;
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
      if (table.kind === "draft") {
        if (operator !== "") throw new UnsupportedRule("item assignment");
        return this.storeInDraft(table, index, this.getValue(expression.value));
      }
      if (table.kind === "packed" && table.owner !== undefined) {
        if (operator !== "") throw new UnsupportedRule("item assignment");
        return this.storeInPlace(table.owner, index, this.getValue(expression.value));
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
    if (operator === "??" && variable.flag !== -1) return this.getLazy(variable, expression.value);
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
    if (isUnknownShape(array.shape)) array.shape.item = this.getItemShape(value);
    const known = field ?? array.shape.item;
    const item = known === undefined ? value : this.fit(known, value);
    this.add(
      Operation.StoreItem,
      array.register,
      this.getNumber(index),
      this.getItemRegister(item),
      this.getItemKind(item),
    );
    return value;
  }

  fit(shape: RuleShape | undefined, value: Value): Value {
    if (shape === undefined) throw new UnsupportedRule("unknown item");
    if (shape.kind === "array") {
      if (shape.isMixed === true) return value;
      if (!this.isArray(value)) throw new UnsupportedRule("stored array");
      return value;
    }
    if (shape.kind === "word" && this.isMixed(value)) {
      return this.compute(Operation.Unbox, this.getArray(value).register);
    }
    if (this.isArray(value) || this.isBoolean(value) !== (shape.kind === "boolean")) {
      throw new UnsupportedRule("stored item");
    }
    return value;
  }

  getRankTables(pool: RecPool) {
    const tables = [pool.rankTable0, pool.rankTable1, pool.rankTable2, pool.rankTable3, pool.order];
    const known = this.tables.findIndex((_table, start) =>
      tables.every((table, index) => this.tables[start + index] === table),
    );
    return known === -1 ? this.tables.push(...tables) - tables.length : known;
  }

  getTable(table: Int32Array | Uint8Array) {
    const known = this.tables.indexOf(table);
    return known === -1 ? this.tables.push(table) - 1 : known;
  }

  getShaped(shape: RuleShape, register: number): Value {
    return shape.kind === "array"
      ? { kind: "array", register, shape, isVariable: false }
      : { kind: "register", register, isBoolean: shape.kind === "boolean", isVariable: false };
  }

  loadItem(object: Value & { kind: "array" }, index: Value, known: RuleShape | undefined): Value {
    const position = this.getNumber(index);
    const shape = known ?? MIXED;
    if (shape.kind !== "array") {
      const register = this.getRegister();
      const load = shape.kind === "boolean" ? Operation.LoadBoolean : Operation.LoadItem;
      this.add(load, register, object.register, position);
      return this.getShaped(shape, register);
    }
    const item = this.createArray(shape);
    const operation = shape.isMixed === true ? Operation.LoadMixed : Operation.LoadArray;
    this.add(operation, item.register, object.register, position);
    return item;
  }

  getRecord(object: RuleExpression, index: RuleExpression): Value | undefined {
    if (object.kind !== "member" || object.property !== "records") return undefined;
    const pool = this.getValue(object.object);
    if (pool.kind !== "constant" || !(pool.value instanceof RecPool)) return undefined;
    if (this.scope.packed !== undefined && areFieldsWords(pool.value.shape)) {
      const number = this.getValue(index);
      const isVariable = number.kind === "register" && number.isVariable;
      return { kind: "record", pool: pool.value, id: this.getNumber(number), isVariable };
    }
    const record = this.createArray(MIXED);
    const records = this.getConstantReference(pool.value.records);
    this.add(Operation.LoadMixed, record.register, records, this.getNumber(this.getValue(index)));
    return record;
  }

  getArrayItem(object: Value & { kind: "array" }, index: Value): Value {
    const fields = object.shape.fields;
    const shape =
      index.kind === "constant" ? (fields[Number(index.value)] ?? object.shape.item) : undefined;
    const item = this.loadItem(object, index, shape ?? object.shape.item);
    return object.isStored === true ? getStored(item) : item;
  }

  getItem(expression: RuleExpression & { kind: "index" }): Value {
    const record = this.getRecord(expression.object, expression.index);
    if (record !== undefined) return record;
    const object = this.getValue(expression.object);
    const index = this.getValue(expression.index);
    if (object.kind === "ids") {
      return this.compute(Operation.Load, object.table, this.getNumber(index));
    }
    if (object.kind === "tuple") {
      const item = index.kind === "constant" ? object.items[Number(index.value)] : undefined;
      return item ?? { kind: "constant", value: undefined };
    }
    if (object.kind === "state") {
      if (index.kind !== "constant" || typeof index.value !== "number") {
        throw new UnsupportedRule("state index");
      }
      const shape = this.scope.shapes[index.value];
      const row = this.scope.packed?.plan.variables[index.value];
      if (row !== undefined) {
        const register = object.start + row.start;
        if (row.layout !== undefined) {
          if (row.layout.items.length === 0) return this.readPart(row.layout, register, 0);
          return { kind: "packed", layout: row.layout, register, shift: 0, isAlone: true };
        }
        if (row.kind === RowKind.Records) {
          const registers = Array.from({ length: row.width }, (_word, word) => register + word);
          return { kind: "records", registers };
        }
        if (shape.kind === "array") return { kind: "hashed", register, shape };
        return this.getShaped(shape, register);
      }
      return getStored(this.getShaped(shape, object.start + index.value));
    }
    if (object.kind === "record" && index.kind === "constant") {
      const column = object.pool.getColumn([Number(index.value)], 0);
      const table = this.getTable(object.pool.columns[column].values);
      return this.compute(Operation.Load, table, object.id);
    }
    if (object.kind === "record") {
      const start = this.compute(Operation.Multiply, object.id, this.getWord(object.pool.maxLen));
      const place = this.compute(Operation.Add, this.getInteger(start), this.getNumber(index));
      return this.compute(Operation.Load, this.getTable(object.pool.keys), this.getNumber(place));
    }
    if (object.kind === "records" && index.kind === "constant") {
      const register = object.registers[Number(index.value)];
      if (register === undefined) throw new UnsupportedRule("word of a set");
      return { kind: "register", register, isBoolean: false, isVariable: false };
    }
    if (object.kind === "packed") {
      const places = index.kind === "constant" ? undefined : this.getListedPlaces(expression.index);
      const known: Value = places?.length === 1 ? { kind: "constant", value: places[0] } : index;
      const item =
        this.getPackedItem(object, known) ?? (places && this.chooseItem(object, index, places));
      if (item !== undefined) return item;
    }
    if (object.kind === "draft" && index.kind === "constant") {
      return this.getDraftItem(object, Number(index.value));
    }
    if (object.kind === "draft") {
      const count = object.items.length;
      if (count > 0 && count <= MAXIMUM_CHOSEN_ITEMS) {
        const position = this.getNumber(index);
        this.addKnownJump(this.missing, Operation.JumpNotBelow, position, this.getWord(count));
        const item = this.chooseValue(position, [...object.items.keys()], (chosen) =>
          this.getDraftItem(object, chosen),
        );
        if (item !== undefined) return item;
      }
    }
    const isMade =
      object.kind === "packed" ||
      object.kind === "draft" ||
      object.kind === "hashed" ||
      object.kind === "records" ||
      object.kind === "expanded";
    if (object.kind === "array" || isMade) {
      return this.getArrayItem(this.getArray(object), index);
    }
    if (object.kind !== "constant") console.error("WHYARR NOINDEX", this.isReachable, JSON.stringify(expression).slice(0, 700), show(object), show(index), JSON.stringify(object).slice(0, 300));
    if (object.kind !== "constant") throw new UnsupportedRule("index");
    if (object.value instanceof Uint8Array) {
      const bytes = object.value;
      if (index.kind === "constant") return { kind: "constant", value: bytes[Number(index.value)] };
      return this.compute(Operation.Load, this.getTable(bytes), this.getNumber(index));
    }
    if (object.value instanceof Int32Array) {
      const table = expression.object;
      const isFixed =
        table.kind === "index" && table.object.kind === "name" && table.object.name === "D";
      if (isFixed && index.kind === "constant") {
        return { kind: "constant", value: object.value[Number(index.value)] };
      }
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
    if (callee.kind !== "member") {
      const known = this.getKnown(expression);
      if (known !== undefined) return known;
    }
    if (this.isEmit(callee) && this.scope.isStateEmitted === true) {
      this.emitState(inputs);
      return { kind: "constant", value: undefined };
    }
    if (this.isEmit(callee)) {
      const registers = inputs
        .slice(0, this.scope.shapes.length)
        .map((input) => this.getInteger(this.getValue(input)));
      this.add(Operation.Emit, this.emits.length, registers.length);
      this.emits.push(...registers);
      return { kind: "constant", value: undefined };
    }
    const compiled =
      callee.kind !== "name"
        ? undefined
        : callee.name === "Array"
          ? NEW_ARRAY
          : this.scope.constants[callee.name];
    if (compiled instanceof PlainFunction) {
      return this.callCompiled(
        compiled,
        inputs.map((input) => this.getValue(input)),
      );
    }
    const definition = this.getCallee(expression);
    if (definition !== undefined && this.recursive.has(definition.definition)) {
      return this.callRecursive(definition, inputs, expression);
    }
    if (definition !== undefined) return this.callInline(definition, inputs, expression);
    if (callee.kind !== "member") throw new UnsupportedRule("callee");
    if (callee.object.kind === "name" && callee.object.name === "F") {
      return this.extendHash(callee.property, inputs);
    }
    const target = this.getValue(callee.object);
    const known = this.callKnownArray(target, callee.property, expression);
    if (known !== undefined) return known;
    const isList =
      target.kind === "array" ||
      target.kind === "packed" ||
      target.kind === "draft" ||
      target.kind === "records" ||
      target.kind === "expanded" ||
      target.kind === "record" ||
      target.kind === "hashed";
    if (isList || (target.kind === "constant" && Array.isArray(target.value))) {
      if (target.kind === "constant" && callee.property === "push") {
        throw new UnsupportedRule("push to a constant");
      }
      return this.callArray(this.getArray(target), callee.property, inputs);
    }
    if (target.kind !== "constant") throw new UnsupportedRule(callee.property);
    if (target.value === Math) {
      if (callee.property !== "clz32") throw new UnsupportedRule(callee.property);
      return this.compute(Operation.CountLeadingZeros, this.getBits(this.getValue(inputs[0])));
    }
    return this.callHelper(Object(target.value), callee.property, inputs);
  }

  callInline(
    definition: Value & { kind: "function" },
    inputs: RuleExpression[],
    node: object,
  ): Value {
    const register = this.getRegister();
    const end = this.createLabel();
    const reference = this.getNamedReference();
    const exit: Exit = {
      node,
      pass: end,
      fail: end,
      end,
      register,
      reference,
      shape: this.boxed.has(node) ? MIXED : undefined,
      isBoolean: undefined,
      packed: undefined,
    };
    this.callFunction(definition, inputs, exit);
    this.place(end);
    if (exit.returned !== undefined) return exit.returned;
    if (exit.packed !== undefined) return this.getPlaced(exit.packed);
    if (exit.shape !== undefined) {
      this.origins.set(reference, node);
      return { kind: "array", register: reference, shape: exit.shape, isVariable: false };
    }
    this.setRange(register, exit.range);
    return { kind: "register", register, isBoolean: exit.isBoolean ?? false, isVariable: false };
  }

  nameValues<Result>(values: Value[], run: (names: RuleExpression[]) => Result): Result {
    const names = values.map((_value, index) => `item ${index}`);
    const variables = values.map((value) => this.createVariable(this.scope, value));
    this.scopes.push(new Map(names.map((name, index) => [name, variables[index]])));
    const result = run(names.map((name) => ({ kind: "name", name })));
    this.scopes.pop();
    return result;
  }

  countItems(array: Value): number | undefined {
    if (array.kind === "draft") return array.items.length;
    if (array.kind === "constant" && Array.isArray(array.value)) return array.value.length;
    if (array.kind !== "packed") return undefined;
    const layout = array.layout;
    if (layout.kind === LayoutKind.Tagged) return undefined;
    return layout.kind === LayoutKind.List ? layout.capacity : layout.items.length;
  }

  getItemAt(array: Value, index: number): Value | undefined {
    if (array.kind === "draft") return this.getDraftItem(array, index);
    if (array.kind === "packed") {
      return this.getPackedItem(array, { kind: "constant", value: index });
    }
    if (array.kind !== "constant" || !Array.isArray(array.value)) return undefined;
    const item: unknown = array.value[index];
    return { kind: "constant", value: item };
  }

  getArrayFunction(array: Value, expression: RuleExpression & { kind: "call" }) {
    const count = this.countItems(array);
    if (this.scope.packed === undefined || count === undefined || count > MAXIMUM_KNOWN_ITEMS) {
      return undefined;
    }
    const callback = expression.inputs.length === 1 && this.getValue(expression.inputs[0]);
    if (callback === false || callback.kind !== "function") return undefined;
    return this.recursive.has(callback.definition) ? undefined : { callback, count };
  }

  callKnownArray(
    target: Value,
    method: string,
    expression: RuleExpression & { kind: "call" },
  ): Value | undefined {
    if (this.scope.packed === undefined) return undefined;
    const isList = target.kind === "packed" && target.layout.kind === LayoutKind.List;
    const isCopied = method === "slice" && expression.inputs.length === 0;
    if (isCopied && !this.solid.has(expression)) {
      if (target.kind === "draft") {
        return this.createDraft(expression, target.items.slice(), target.source);
      }
      if (target.kind !== "packed" || target.layout.kind !== LayoutKind.Fixed) return undefined;
      const items = target.layout.items.map((): Value | undefined => undefined);
      const source = this.settle(target);
      return source.kind === "packed" ? this.createDraft(expression, items, source) : undefined;
    }
    const isFixed = target.kind === "packed" && target.layout.kind === LayoutKind.Fixed;
    if (isCopied && isFixed && !this.unpacked.has(expression)) {
      return this.copyOwned(target, expression);
    }
    if (method === "flat" && target.kind === "draft" && expression.inputs.length === 0) {
      const areLists = target.items.every((_item, index) =>
        this.hasNumbers(this.getDraftItem(target, index)),
      );
      if (areLists) return { kind: "joined", lists: target };
    }
    if (method === "concat" && expression.inputs.length === 1 && this.isArray(target)) {
      if (target.kind === "array") return undefined;
      return this.callCompiled(CONCAT, [target, this.getValue(expression.inputs[0])]);
    }
    if (method === "push" && target.kind === "packed" && target.owner !== undefined) {
      this.growInPlace(target.owner, this.getValue(expression.inputs[0]));
      return { kind: "constant", value: undefined };
    }
    if (method === "push" && target.kind === "draft" && expression.inputs.length === 1) {
      const value = this.keepItem(this.getValue(expression.inputs[0]));
      const isOther = target.isFrozen || target.path !== this.path;
      const isNumber = !this.isArray(value) && !this.isBoolean(value);
      const isFirst = !this.grown.has(target.node) && !this.solid.has(target.node);
      const layout =
        isOther && isNumber && isFirst && target.items.length === 0
          ? createNumberList(0, GROWN_HIGH, GROWN_ITEMS)
          : undefined;
      if (layout !== undefined) {
        console.error('WHYARR GROWN guess'); this.grown.set(target.node, { layout, isGuess: true });
        throw new Restart();
      }
      this.changeDraft(target, () => {
        target.items.push(value);
      });
      return { kind: "constant", value: undefined };
    }
    if (method === "every" || method === "some") {
      return this.getArrayFunction(target, expression) && this.getTruth(expression);
    }
    if (method !== "map" || isList) return undefined;
    const known = this.getArrayFunction(target, expression);
    if (known === undefined) return undefined;
    const items: Value[] = [];
    for (let index = 0; index < known.count && this.isReachable; index++) {
      const item = this.getItemAt(target, index);
      if (item === undefined) return undefined;
      const position: Value = { kind: "constant", value: index };
      const result = this.nameValues([item, position], (names) =>
        this.callInline(known.callback, names, expression),
      );
      items.push(this.keepItem(result));
    }
    return this.createDraft(expression, items);
  }

  addEveryItem(expression: RuleExpression, pass: Label, fail: Label): boolean {
    if (this.scope.packed === undefined || expression.kind !== "call") return false;
    const callee = expression.callee;
    if (callee.kind !== "member") return false;
    const isEvery = callee.property === "every";
    if (!isEvery && callee.property !== "some") return false;
    const target = this.getValue(callee.object);
    const known = this.getArrayFunction(target, expression);
    if (known === undefined) return false;
    const done = isEvery ? pass : fail;
    this.branch(() => {
      for (let index = 0; index < known.count && this.isReachable; index++) {
        if (target.kind === "packed" && target.layout.kind === LayoutKind.List) {
          const length = this.getNumber(this.getPackedLength(target));
          this.addKnownJump(done, Operation.JumpNotBelow, this.getWord(index), length);
        }
        const item = this.getItemAt(target, index);
        if (item === undefined) throw new UnsupportedRule("item");
        const rest = this.createLabel();
        const position: Value = { kind: "constant", value: index };
        this.nameValues([item, position], (names) => {
          this.callFunction(known.callback, names, {
            node: expression,
            pass: isEvery ? rest : pass,
            fail: isEvery ? fail : rest,
            end: rest,
            register: -1,
            reference: -1,
            shape: undefined,
            isBoolean: undefined,
            packed: undefined,
          });
        });
        this.place(rest);
      }
    });
    this.addJump(done, Operation.Jump);
    return true;
  }

  compareRecords(values: Value[]): Value | undefined {
    const [left, right] = values[0].kind === "expanded" ? values : [values[1], values[0]];
    if (left.kind !== "expanded") return undefined;
    const others =
      right.kind === "constant"
        ? getRecordWords(left.pool, right.value, left.words.registers.length)
        : undefined;
    const registers =
      right.kind === "expanded"
        ? right.words.registers
        : others && Array.from(others, (word) => this.getWord(word));
    if (registers === undefined) return undefined;
    const differences = registers.map((register, word) =>
      this.getInteger(this.compute(Operation.BitXor, left.words.registers[word], register)),
    );
    const difference = differences.reduce((first, second) =>
      this.getInteger(this.compute(Operation.BitOr, first, second)),
    );
    return this.testZero(difference, true);
  }

  compareWords(values: Value[]): Value | undefined {
    const [left, right] = values[0].kind === "packed" ? values : [values[1], values[0]];
    if (left.kind !== "packed") return undefined;
    const layout = left.layout;
    if (right.kind === "packed") {
      this.fitGrown(left, right.layout);
      this.fitGrown(right, layout);
    }
    const others = right.kind === "constant" ? tryPackConstant(layout, right.value) : undefined;
    if (right.kind === "constant" && others === undefined)
      return { kind: "constant", value: false };
    if (right.kind !== "constant" && (right.kind !== "packed" || right.layout !== layout)) {
      return undefined;
    }
    const count = getWordCount(layout.bits);
    const getWordAt = (value: Value & { kind: "packed" }, word: number) =>
      count === 1 ? this.getPackedWord(value) : value.register + word;
    const differences = Array.from({ length: count }, (_word, word) => {
      const other =
        right.kind === "packed" ? getWordAt(right, word) : this.getWord(others?.[word] ?? 0);
      return this.getInteger(this.compute(Operation.BitXor, getWordAt(left, word), other));
    });
    if (differences.length === 0) return { kind: "constant", value: true };
    const difference = differences.reduce((first, second) =>
      this.getInteger(this.compute(Operation.BitOr, first, second)),
    );
    return this.testZero(difference, true);
  }

  testZero(word: number, isZero: boolean): Value {
    const register = this.getRegister();
    const done = this.createLabel();
    const other = isZero ? Operation.JumpNotEqual : Operation.JumpEqual;
    this.add(Operation.Move, register, this.getWord(0));
    this.addJump(done, other, word, this.getWord(0));
    this.add(Operation.Move, register, this.getWord(1));
    this.place(done);
    return { kind: "register", register, isBoolean: true, isVariable: false };
  }

  callNumbers(compiled: PlainFunction, values: Value[]): Value | undefined {
    if (this.scope.packed === undefined) return undefined;
    if (compiled.isNumberSort) return this.sortNumbers(values[0]);
    if (compiled === CONCAT) return this.joinLists(values[0], values[1]);
    if (compiled === SUB_SEQ) return this.cutList(values[0], values[1], values[2]);
    const list = values[0];
    const isFound =
      compiled.shortSetUse === "member" &&
      list.kind === "packed" &&
      list.layout.kind === LayoutKind.List &&
      isNumberLayout(list.layout.items[0]) &&
      list.layout.capacity <= MAXIMUM_CHOSEN_ITEMS &&
      !this.isArray(values[1]);
    if (!isFound) return undefined;
    const number = this.keepItem(values[1]);
    return this.testItems(list, false, (found, pass, fail) =>
      this.addWordComparison("===", found, number, pass, fail),
    );
  }

  testItems(
    list: Value & { kind: "packed" | "draft" },
    isEvery: boolean,
    test: (item: Value, pass: Label, fail: Label) => void,
  ): Value {
    const register = this.getNamedRegister();
    const stop = this.createLabel();
    const end = this.createLabel();
    const done = this.createLabel();
    this.branch(() => {
      for (let index = 0; index < (this.countItems(list) ?? 0) && this.isReachable; index++) {
        this.addLengthTest(list, index, end);
        const item = this.getItemAt(list, index);
        if (item === undefined) throw new UnsupportedRule("missing item");
        const next = this.createLabel();
        if (isEvery) test(item, next, stop);
        else test(item, stop, next);
        this.place(next);
      }
    });
    this.place(end);
    this.move(register, this.getWord(isEvery ? 1 : 0));
    this.addJump(done, Operation.Jump);
    this.place(stop);
    this.move(register, this.getWord(isEvery ? 0 : 1));
    this.place(done);
    return { kind: "register", register, isBoolean: true, isVariable: false };
  }

  addLengthTest(list: Value, index: number, end: Label) {
    if (list.kind !== "packed" || list.layout.kind !== LayoutKind.List) return;
    const length = this.getNumber(this.getPackedLength(list));
    this.addKnownJump(end, Operation.JumpNotBelow, this.getWord(index), length);
  }

  getValueRange(value: Value): Range | undefined {
    if (value.kind === "constant") {
      const number = Number(value.value);
      return typeof value.value === "number" ? { low: number, high: number } : undefined;
    }
    if (value.kind === "register") return this.ranges.get(value.register);
    const field = value.kind === "biased" ? value.field : value;
    if (field.kind !== "field" || field.mask < 0) return undefined;
    const low = value.kind === "biased" ? value.low : 0;
    return { low, high: low + field.mask };
  }

  hasNumbers(value: Value): value is Value & { kind: "packed" | "draft" | "joined" } {
    if (value.kind === "joined") return true;
    if (value.kind === "draft") {
      return value.items.every((_item, index) => {
        const item = this.getDraftItem(value, index);
        return !this.isArray(item) && this.getValueRange(item) !== undefined;
      });
    }
    return (
      value.kind === "packed" &&
      value.layout.kind === LayoutKind.List &&
      value.layout.bits <= PACKED_BITS &&
      value.layout.capacity <= MAXIMUM_CHOSEN_ITEMS &&
      isNumberLayout(value.layout.items[0])
    );
  }

  getNumberLists(value: Value): (Value & { kind: "packed" | "draft" })[] {
    if (value.kind === "joined") {
      return value.lists.items.flatMap((_item, index) =>
        this.getNumberLists(this.getDraftItem(value.lists, index)),
      );
    }
    return value.kind === "packed" || value.kind === "draft" ? [value] : [];
  }

  sortNumbers(value: Value): Value | undefined {
    if (!this.hasNumbers(value)) { if (value.kind === 'draft') console.error('WHYARR DRAFT', JSON.stringify(value.items).slice(0, 300), value.items.map((i) => i && i.kind === 'register' ? this.getLastOf(i.register) : '').join(' ; ')); return undefined; }
    const lists = this.getNumberLists(value);
    let low = Infinity;
    let high = -Infinity;
    let count = 0;
    for (const list of lists) {
      const isList = list.kind === "packed";
      count += this.countItems(list) ?? 0;
      const item = isList ? list.layout.items[0] : undefined;
      const ranges = isList
        ? [{ low: item?.low ?? 0, high: (item?.low ?? 0) + 2 ** (item?.bits ?? 0) - 1 }]
        : list.items.map((_item, index) => this.getValueRange(this.getDraftItem(list, index)));
      for (const range of ranges) {
        low = Math.min(low, range?.low ?? -Infinity);
        high = Math.max(high, range?.high ?? Infinity);
      }
    }
    if (count === 0) return { kind: "constant", value: [] };
    const layout = createNumberList(low, high, Math.min(count, high - low + 1));
    if (layout === undefined) return undefined;
    if (high - low >= MAXIMUM_NUMBERS) {
      const isKnownCount = lists.every((list) => list.kind === "draft");
      return isKnownCount && count <= MAXIMUM_COMPARED ? this.sortFew(lists, layout) : undefined;
    }
    const mask = this.getNamedRegister();
    this.move(mask, this.getWord(0));
    for (const list of lists) {
      const end = this.createLabel();
      this.branch(() => {
        for (let index = 0; index < (this.countItems(list) ?? 0) && this.isReachable; index++) {
          this.addLengthTest(list, index, end);
          const item = this.getItemAt(list, index);
          if (item === undefined) throw new UnsupportedRule("missing item");
          const place = this.combine("-", item, { kind: "constant", value: low });
          const bit = this.compute(Operation.ShiftLeft, this.getWord(1), this.getNumber(place));
          const added = this.compute(Operation.BitOr, mask, this.getInteger(bit));
          this.move(mask, this.getInteger(added));
        }
      });
      this.place(end);
    }
    const register = this.listBits(mask, layout, high - low + 1);
    return { kind: "packed", layout, register, shift: 0, isAlone: true };
  }

  sortFew(lists: Value[], layout: PackedLayout): Value {
    const low: Value = { kind: "constant", value: layout.items[0].low };
    const run = (operation: number, first: number, second: number) =>
      this.getInteger(this.compute(operation, first, second));
    const signBit = this.getWord(31);
    const sorted = lists.flatMap((list) =>
      list.kind !== "draft"
        ? []
        : list.items.map((_item, index) =>
            this.getNumber(this.combine("-", this.getDraftItem(list, index), low)),
          ),
    );
    for (let first = 0; first < sorted.length; first++) {
      for (let second = first + 1; second < sorted.length; second++) {
        const distance = run(Operation.Subtract, sorted[second], sorted[first]);
        const isSwapped = run(Operation.ShiftRight, distance, signBit);
        const moved = run(Operation.BitAnd, distance, isSwapped);
        sorted[first] = run(Operation.Add, sorted[first], moved);
        sorted[second] = run(Operation.Subtract, sorted[second], moved);
      }
    }
    let start = this.getWord(layout.lengthBits);
    const bits = this.getWord(layout.items[0].bits);
    let list = run(Operation.BitOr, run(Operation.ShiftLeft, sorted[0], start), this.getWord(1));
    for (let index = 1; index < sorted.length; index++) {
      const changed = run(Operation.BitXor, sorted[index], sorted[index - 1]);
      const isNew = run(
        Operation.ShiftRight,
        run(Operation.Subtract, this.getWord(0), changed),
        signBit,
      );
      start = run(Operation.Add, start, run(Operation.BitAnd, bits, isNew));
      list = run(Operation.Subtract, list, isNew);
      list = run(Operation.BitOr, list, run(Operation.ShiftLeft, sorted[index], start));
    }
    return this.createWord(layout, list);
  }

  listBits(mask: number, layout: PackedLayout, size: number): number {
    const bits = layout.items[0].bits;
    const register = this.getNamedRegister();
    if (size <= MAXIMUM_TABLE_BITS) {
      const table = new Int32Array(1 << size);
      for (let set = 1; set < table.length; set++) {
        let count = 0;
        let word = 0;
        for (let place = 0; place < size; place++) {
          if (((set >>> place) & 1) === 0 || count === layout.capacity) continue;
          word |= place << (layout.lengthBits + count * bits);
          count++;
        }
        table[set] = word | count;
      }
      this.add(Operation.Load, register, this.getTable(table), mask);
      return register;
    }
    const rest = this.getNamedRegister();
    const position = this.getNamedRegister();
    const start = this.getNamedRegister();
    const loop = this.createLabel();
    const end = this.createLabel();
    this.move(rest, mask);
    this.move(register, this.getWord(0));
    this.move(start, this.getWord(layout.lengthBits));
    this.place(loop);
    this.joinedVersion = ++this.version;
    this.branch(() => {
      this.addTarget(end, this.add(Operation.NextBit, position, rest));
      this.addVersion(`word ${rest}`);
      const placed = this.getInteger(this.compute(Operation.ShiftLeft, position, start));
      const longer = this.getInteger(this.compute(Operation.Add, register, this.getWord(1)));
      this.move(register, this.getInteger(this.compute(Operation.BitOr, longer, placed)));
      this.move(start, this.getInteger(this.compute(Operation.Add, start, this.getWord(bits))));
      this.addJump(loop, Operation.Jump);
    });
    this.place(end);
    return register;
  }

  callCompiled(compiled: PlainFunction, given: Value[]): Value {
    const known =
      compiled === SAME ? (this.compareRecords(given) ?? this.compareWords(given)) : undefined;
    if (known !== undefined) return known;
    const found = this.callNumbers(compiled, given);
    if (found === undefined) console.error('WHYARR numbers', compiled.isNumberSort, compiled.shortSetUse, given.map(show).join(' | '));
    if (found !== undefined) return found;
    if (given.some((value) => value.kind === 'packed' || value.kind === 'draft')) console.error('WHYARR compiled', String(compiled.name), compiled === SAME, given.map((value) => value.kind + (value.kind === 'packed' ? JSON.stringify(value.layout).slice(0, 90) : '') + (value.kind === 'array' ? JSON.stringify(value.shape).slice(0,100) : '') + (value.kind === 'constant' ? JSON.stringify(value.value) : '')).join(' | '));
    const values = given.map((value) => (this.isArray(value) ? this.getArray(value) : value));
    const inputs = values.map((value) => {
      if (this.isArray(value)) return { reference: this.getArray(value).register };
      const register = this.getInteger(value);
      return this.isBoolean(value) ? { boolean: register } : register;
    });
    const isOptional = values.some(
      (value) => this.isArray(value) && this.getArray(value).shape.isOptional === true,
    );
    if (compiled === CONCAT && isOptional) {
      throw new UnsupportedRule("missing input");
    }
    const shape = this.getResultShape(compiled, values);
    if (shape.kind === "array" && compiled === ADVANCE_ITEMS) {
      const array = this.createArray(shape);
      const [digits, items, picked] = values.map((value) => this.getArray(value).register);
      this.add(Operation.AdvanceItems, array.register, digits, items, picked);
      return array;
    }
    if (shape.kind === "array" && (compiled === ADVANCE || compiled === PICK)) {
      const array = this.createArray(shape);
      const source = this.getArray(values[0]).register;
      if (compiled === PICK) {
        const digits = this.getArray(values[1]).register;
        this.add(Operation.PickItems, array.register, source, digits);
      } else {
        this.add(Operation.AdvanceDigits, array.register, source, this.getInteger(values[1]));
      }
      return array;
    }
    if (compiled === SAME && this.isArray(values[0]) && this.isArray(values[1])) {
      const left = this.getArray(values[0]).register;
      return this.computeBoolean(Operation.Same, left, this.getArray(values[1]).register);
    }
    const call = this.calls.push({ target: compiled, method: "run", inputs }) - 1;
    if (compiled.shortSetUse !== undefined && !isOptional) {
      return this.useShortSet(compiled.shortSetUse, values, call, shape);
    }
    if (shape.kind === "array") {
      const array = this.createArray(shape);
      this.add(Operation.CallArray, array.register, call);
      return array;
    }
    const register = this.getRegister();
    if (compiled.isEmptyPassed === undefined || isOptional) {
      this.add(Operation.Call, register, call);
      return this.getShaped(shape, register);
    }
    const result = this.getNumber({ kind: "constant", value: compiled.isEmptyPassed ? 1 : 0 });
    const zero = this.getNumber({ kind: "constant", value: 0 });
    const length = this.compute(Operation.Length, this.getArray(values[0]).register);
    const done = this.createLabel();
    this.add(Operation.Move, register, result);
    this.addJump(done, Operation.JumpEqual, this.getNumber(length), zero);
    this.add(Operation.Call, register, call);
    this.place(done);
    return this.getShaped(shape, register);
  }

  useShortSet(use: ShortSetUse, values: Value[], call: number, shape: RuleShape): Value {
    const items = this.getArray(values[0]).register;
    if (use === "subset") {
      const register = this.getRegister();
      this.add(Operation.HasItems, register, items, this.getArray(values[1]).register, 0, call);
      return this.getShaped(shape, register);
    }
    const kind = this.getItemKind(values[1]);
    const item = this.getItemRegister(values[1]);
    if (shape.kind === "array") {
      const array = this.createArray(shape);
      const operation = use === "exclude" ? Operation.WithoutItem : Operation.WithItem;
      this.add(operation, array.register, items, item, kind, call);
      return array;
    }
    const register = this.getRegister();
    this.add(Operation.HasItem, register, items, item, kind, call);
    return this.getShaped(shape, register);
  }

  getResultShape(compiled: PlainFunction, values: Value[]): RuleShape {
    switch (compiled.result) {
      case "boolean":
        return { kind: "boolean" };
      case "number":
        return { kind: "word" };
      case "words":
        return { kind: "array", item: { kind: "word" }, fields: [] };
      case "positions":
        return { kind: "array", item: { kind: "word" }, fields: [], isOptional: true };
      case "unknown":
        return { kind: "array", item: undefined, fields: [] };
      case "first":
        return getListShape(this.getArray(values[0]).shape);
      case "mixed":
        return MIXED;
      case "joined":
        return joinLists(this.getArray(values[0]).shape, this.getArray(values[1]).shape);
      case "pair":
        return { kind: "array", item: this.getItemShape(values[0]), fields: [] };
      case "value": {
        const items = this.getArray(values[0]).shape.fields[1];
        return (items?.kind === "array" ? items.item : undefined) ?? MIXED;
      }
      case "flat": {
        const items = getItemOf(this.getArray(values[0]).shape);
        return items?.kind === "array" ? joinLists(items, items) : MIXED;
      }
    }
  }

  emitState(inputs: RuleExpression[]) {
    const isWhole = inputs[0].kind === "name" && inputs[0].name === "S0";
    const outputs = isWhole
      ? this.outputs
      : (inputs[0].kind === "array" ? inputs[0].items : inputs.slice(0, -1)).map((input) =>
          this.getOperand(input, { kind: "array", items: inputs }),
        );
    if (this.scope.packed !== undefined) {
      this.emitRow(this.scope.packed, outputs);
      return;
    }
    const shapes = this.scope.emittedShapes ?? this.scope.shapes;
    const entries = shapes.map((shape, index) => {
      const value = outputs[index];
      if (value === undefined) throw new UnsupportedRule("missing output");
      if (value.kind === "constant" && value.value === undefined) {
        throw new UnsupportedRule("undefined output");
      }
      const kind = this.getItemKind(value);
      const isExpected =
        this.isMixed(value) ||
        (shape.kind === "array"
          ? kind === ItemKind.Array || shape.isMixed === true
          : kind === (shape.kind === "boolean" ? ItemKind.Boolean : ItemKind.Number));
      if (!isExpected) throw new UnsupportedRule("output kind");
      return [this.getItemRegister(value), kind];
    });
    const unchanged =
      inputs.length === 1
        ? this.getWord(0)
        : this.getInteger(this.getTruth(inputs[inputs.length - 1]));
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
      if (array.shape.fields.length > 0) throw new UnsupportedRule("push to a tuple");
      if (isUnknownShape(array.shape)) array.shape.item = this.getItemShape(value);
      this.push(array, array.shape.isMixed === true ? value : this.fit(array.shape.item, value));
      return { kind: "constant", value: undefined };
    }
    if (method === "concat" && expressions.length === 1) {
      return this.callCompiled(CONCAT, [array, this.getValue(expressions[0])]);
    }
    if (method === "flat" && expressions.length === 0) return this.callCompiled(FLAT, [array]);
    throw new UnsupportedRule(method);
  }

  callArrayHelper(method: string, values: Value[]): Value | undefined {
    if (method !== "append" && method !== "tail" && method !== "setAt") return undefined;
    const list = values[0];
    if (list.kind === "packed" && list.layout.kind === LayoutKind.List) {
      if (method === "setAt") return this.replacePacked(list, values[1], values[2]);
      return method === "tail" ? this.dropFirst(list) : this.appendPacked(list, values[1]);
    }
    const isReplacedInPlace =
      method === "setAt" &&
      values[1].kind !== "constant" &&
      list.kind === "packed" &&
      getEvenItem(list.layout) !== undefined;
    if (isReplacedInPlace) return this.replacePacked(list, values[1], values[2]);
    const isChosen =
      method === "setAt" &&
      values[1].kind !== "constant" &&
      list.kind === "packed" &&
      list.layout.kind === LayoutKind.Fixed &&
      list.layout.items.length <= MAXIMUM_CHOSEN_ITEMS;
    if (isChosen) return this.replaceChosen(list, values[1], values[2]);
    if (list.kind === "draft") {
      const replaced = method === "setAt" && this.replaceAt(list, values[1], values[2]);
      if (replaced) return replaced;
      const items = list.items.map((_item, index) => this.getDraftItem(list, index));
      if (method === "append") {
        return this.createDraft(list.node, [...items, this.keepItem(values[1])]);
      }
      if (method === "tail" && items.length > 0) return this.createDraft(list.node, items.slice(1));
    }
    if (list.kind === "packed" || list.kind === "draft") {
      const position = values[1]?.kind === "constant" ? Number(values[1].value) : -1;
      const count = this.countItems(list) ?? 0;
      if (method === "setAt" && position >= 0 && position < count) {
        const source = list.kind === "packed" ? list : list.source;
        const items: (Value | undefined)[] =
          list.kind === "packed" ? list.layout.items.map(() => undefined) : list.items.slice();
        items[position] = this.keepItem(values[2]);
        return this.createDraft(list, items, source);
      }
    }
    const source = this.getArray(values[0]);
    if (method === "tail") {
      const rest = this.createArray(getListShape(source.shape));
      this.add(Operation.TailArray, rest.register, source.register);
      return rest;
    }
    const replaced = values[values.length - 1];
    const index = values[1];
    const fieldIndex =
      method === "setAt" && index.kind === "constant"
        ? Number(index.value)
        : source.shape.fields.length;
    const field = source.shape.fields[fieldIndex];
    const known = field ?? getItemOf(source.shape);
    const value =
      known?.kind === "word" && this.isMixed(replaced) ? this.fit(known, replaced) : replaced;
    const stored = this.getItemShape(value);
    const joined = known === undefined ? stored : joinItems(known, stored, 0);
    const shape: ArrayShape =
      source.shape.isMixed === true
        ? MIXED
        : field === undefined
          ? { kind: "array", item: joined, fields: [] }
          : {
              kind: "array",
              item: undefined,
              fields: source.shape.fields.with(fieldIndex, joined),
            };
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

  getPacked(): PackedStates {
    const packed = this.scope.packed;
    if (packed === undefined) throw new UnsupportedRule("packed state");
    return packed;
  }

  getPackedField(value: Value & { kind: "packed" }, start: number, bits: number): Value {
    if (bits === 0) return { kind: "constant", value: 0 };
    const mask = 2 ** bits - 1;
    return { kind: "field", register: value.register, shift: value.shift + start, mask };
  }

  getPackedLength(value: Value & { kind: "packed" }): Value {
    const layout = value.layout;
    if (layout.kind === LayoutKind.Fixed) return { kind: "constant", value: layout.items.length };
    if (layout.kind === LayoutKind.Tagged) {
      const tag = this.getPackedItem(value, { kind: "constant", value: 0 });
      if (tag === undefined) throw new UnsupportedRule("tag");
      const lengths = this.getTable(Int32Array.from(layout.lengths));
      return this.compute(Operation.Load, lengths, this.getNumber(tag));
    }
    const field = this.getPackedField(value, 0, layout.lengthBits);
    if (field.kind !== "field") return field;
    return this.computeKnown(Operation.Field, field.register, field.shift, field.mask);
  }

  getPackedWord(value: Value & { kind: "packed" }): number {
    if (value.isAlone) return value.register;
    return this.getInteger(this.getPackedField(value, 0, value.layout.bits));
  }

  readPart(layout: PackedLayout, register: number, shift: number): Value {
    if (layout.bits === 0 && layout.others.length > 0) {
      return { kind: "constant", value: layout.others[0] };
    }
    if (!isNumberLayout(layout) && layout.kind !== LayoutKind.Boolean) {
      return { kind: "packed", layout, register, shift, isAlone: false };
    }
    if (layout.bits === 0) return { kind: "constant", value: layout.low };
    const mask = 2 ** layout.bits - 1;
    const field: Value & { kind: "field" } = { kind: "field", register, shift, mask };
    if (layout.kind === LayoutKind.Boolean) {
      return {
        kind: "register",
        register: this.getInteger(field),
        isBoolean: true,
        isVariable: false,
      };
    }
    if (layout.low === 0) return field;
    return { kind: "biased", field, low: layout.low };
  }

  getPackedItem(object: Value & { kind: "packed" }, index: Value): Value | undefined {
    const layout = object.layout;
    const register = object.register;
    const shift = object.shift;
    const isList = layout.kind === LayoutKind.List;
    const known = index.kind === "constant" ? Number(index.value) : undefined;
    if (!isList && known !== undefined) {
      const item = layout.items[known];
      if (item === undefined) return undefined;
      const start = shift + layout.starts[known];
      return this.readPart(item, register + (start >>> 5), start & 31);
    }
    const item = getEvenItem(layout);
    if (item === undefined) {
      if (layout.kind !== LayoutKind.Fixed || known !== undefined) return undefined;
      if (layout.items.length > MAXIMUM_CHOSEN_ITEMS) return undefined;
      const size = this.getWord(layout.items.length);
      this.addKnownJump(this.missing, Operation.JumpNotBelow, this.getNumber(index), size);
      return this.chooseItem(object, index, [...layout.items.keys()]);
    }
    const position = this.getNumber(index);
    const length = this.getNumber(this.getPackedLength(object));
    this.addKnownJump(this.missing, Operation.JumpNotBelow, position, length);
    if (layout.capacity === 0 && isList) {
      this.isReachable = false;
      return { kind: "constant", value: 0 };
    }
    const first = shift + layout.lengthBits;
    if (known !== undefined) {
      if (known >= (isList ? layout.capacity : layout.items.length)) {
        return { kind: "constant", value: 0 };
      }
      const from = shift + layout.starts[known];
      return this.readPart(item, register + (from >>> 5), from & 31);
    }
    if (item.bits === 0) return this.readPart(item, register, first);
    const mask = 2 ** item.bits - 1;
    const isLong = layout.bits > PACKED_BITS;
    const distance: Value = { kind: "constant", value: item.bits };
    const word = isLong
      ? this.readListed(object, position, mask)
      : this.computeKnown(
          Operation.FieldAt,
          register,
          this.getNumber(
            this.combine("+", this.combine("*", index, distance), {
              kind: "constant",
              value: first,
            }),
          ),
          mask,
        );
    if (word.kind !== "register") throw new UnsupportedRule("packed item");
    if (item.kind === LayoutKind.Boolean) return { ...word, isBoolean: true };
    if (isNumberLayout(item)) {
      const number = this.combine("+", word, { kind: "constant", value: item.low });
      const range = { low: item.low, high: item.low + mask };
      if (number.kind === "register") this.ranges.set(number.register, range);
      return number;
    }
    return { kind: "packed", layout: item, register: word.register, shift: 0, isAlone: true };
  }

  getItemTables(layout: PackedLayout): ItemTables {
    const known = this.itemTables.get(layout);
    if (known !== undefined) return known;
    const words = [...new Set(layout.starts.map((start) => start >>> 5))];
    const tables = {
      words,
      shifts: Int32Array.from(layout.starts, (start) => start & 31),
      masks: words.map((word) =>
        Int32Array.from(layout.starts, (start) => (start >>> 5 === word ? -1 : 0)),
      ),
    };
    this.itemTables.set(layout, tables);
    return tables;
  }

  loadKnown(table: Int32Array, position: number): number {
    return this.getInteger(this.computeKnown(Operation.Load, this.getTable(table), position));
  }

  readListed(list: Value & { kind: "packed" }, position: number, mask: number): Value {
    const tables = this.getItemTables(list.layout);
    const run = (operation: number, first: number, second: number) =>
      this.getInteger(this.computeKnown(operation, first, second));
    const last = list.register + tables.words[tables.words.length - 1];
    let word = last;
    for (const [turn, place] of tables.words.slice(0, -1).entries()) {
      const changed = run(Operation.BitXor, list.register + place, last);
      const chosen = this.loadKnown(tables.masks[turn], position);
      word = run(Operation.BitXor, word, run(Operation.BitAnd, changed, chosen));
    }
    const shift = this.loadKnown(tables.shifts, position);
    return this.computeKnown(Operation.FieldAt, word, shift, mask);
  }

  changeListed(
    list: Value & { kind: "packed" },
    position: number,
    added: number,
    isAppended: boolean,
  ): Value {
    const layout = list.layout;
    const mask = 2 ** layout.items[0].bits - 1;
    const run = (operation: number, first: number, second: number) =>
      this.getInteger(this.compute(operation, first, second));
    const sources = Array.from({ length: getWordCount(layout.bits) }, (_word, word) =>
      isAppended && word === 0
        ? run(Operation.Add, list.register, this.getWord(1))
        : list.register + word,
    );
    if (mask !== 0) {
      const tables = this.getItemTables(layout);
      const old = isAppended ? undefined : this.getInteger(this.readListed(list, position, mask));
      const changed = old === undefined ? added : run(Operation.BitXor, old, added);
      const shift = this.loadKnown(tables.shifts, position);
      const moved = run(Operation.ShiftLeft, changed, shift);
      for (const [turn, word] of tables.words.entries()) {
        const isOnly = tables.words.length === 1;
        const placed = isOnly
          ? moved
          : run(Operation.BitAnd, moved, this.loadKnown(tables.masks[turn], position));
        sources[word] = run(Operation.BitXor, sources[word], placed);
      }
    }
    const place = this.createPlace(layout);
    for (const [word, source] of sources.entries()) this.move(place.register + word, source);
    return this.getPlaced(place);
  }

  dropListed(list: Value & { kind: "packed" }, length: number): Value {
    const layout = list.layout;
    const bits = layout.items[0].bits;
    const place = this.createPlace(layout);
    const shorter = this.compute(Operation.Subtract, length, this.getWord(1));
    const words: Value[] = Array.from({ length: getWordCount(layout.bits) }, (_word, word) =>
      word === 0 ? shorter : { kind: "constant", value: 0 },
    );
    const mask = 2 ** bits - 1;
    for (let slot = 1; slot < layout.capacity && bits > 0; slot++) {
      const from = layout.starts[slot];
      const target = layout.starts[slot - 1];
      let last = slot;
      const isNext = (next: number) =>
        next < layout.capacity &&
        layout.starts[next] >>> 5 === from >>> 5 &&
        layout.starts[next - 1] >>> 5 === target >>> 5;
      while (isNext(last + 1)) last++;
      const size = (last - slot + 1) * bits;
      const field: Value = {
        kind: "field",
        register: list.register + (from >>> 5),
        shift: from & 31,
        mask: size === bits ? mask : 2 ** size - 1,
      };
      const word = target >>> 5;
      words[word] = this.combine("|", words[word], this.shiftLeft(field, target & 31));
      slot = last;
    }
    for (const [word, value] of words.entries()) {
      this.move(place.register + word, this.getInteger(value));
    }
    return this.getPlaced(place);
  }

  unpack(value: Value & { kind: "packed" }): Value & { kind: "array" } {
    const count = getWordCount(value.layout.bits);
    const words = new Int32Array(Math.max(1, count));
    const table = this.getTable(words);
    for (let word = 0; word < count; word++) {
      const register = count === 1 ? this.getPackedWord(value) : value.register + word;
      this.add(Operation.Store, table, this.getWord(word), register);
    }
    const shape = getLayoutShape(value.layout);
    if (shape.kind !== "array") throw new UnsupportedRule("packed array");
    const array = this.createArray(shape);
    this.add(Operation.CallArray, array.register, this.calls.length);
    this.calls.push({ target: new PackedReader(value.layout, words), method: "read", inputs: [] });
    return array;
  }

  appendPacked(list: Value & { kind: "packed" }, value: Value): Value {
    const layout = list.layout;
    const item = layout.items[0];
    const length = this.getPackedLength(list);
    if (layout.capacity === 0) return this.escape(list);
    this.addKnownJump(
      this.escaped,
      Operation.JumpAtLeast,
      this.getNumber(length),
      this.getWord(layout.capacity),
    );
    const isLong = layout.bits > PACKED_BITS;
    const longer = isLong
      ? length
      : this.computeKnown(Operation.Add, this.getPackedWord(list), this.getWord(1));
    const parts = [new WordParts()];
    this.addPacked(parts, item, value, 0);
    if (!this.isReachable) return list;
    const added = this.joinParts(parts[0]);
    if (isLong) return this.changeListed(list, this.getNumber(length), added, true);
    const start = this.combine(
      "+",
      this.combine("*", length, { kind: "constant", value: item.bits }),
      { kind: "constant", value: layout.lengthBits },
    );
    const placed = this.compute(Operation.ShiftLeft, added, this.getNumber(start));
    const word = this.compute(Operation.BitOr, this.getInteger(longer), this.getInteger(placed));
    return { kind: "packed", layout, register: this.getInteger(word), shift: 0, isAlone: true };
  }

  replacePacked(list: Value & { kind: "packed" }, index: Value, value: Value): Value {
    const layout = list.layout;
    const item = layout.items[0];
    const length = this.getNumber(this.getPackedLength(list));
    this.addKnownJump(this.missing, Operation.JumpNotBelow, this.getNumber(index), length);
    const capacity = layout.kind === LayoutKind.List ? layout.capacity : layout.items.length;
    const isOutside = index.kind === "constant" && Number(index.value) >= capacity;
    if (capacity === 0 || isOutside) {
      this.isReachable = false;
      return list;
    }
    const parts = [new WordParts()];
    this.addPacked(parts, item, value, 0);
    if (!this.isReachable) return list;
    if (layout.bits > PACKED_BITS) {
      const added = this.joinParts(parts[0]);
      return this.changeListed(list, this.getNumber(index), added, false);
    }
    const word = this.getPackedWord(list);
    const start = this.combine(
      "+",
      this.combine("*", index, { kind: "constant", value: item.bits }),
      { kind: "constant", value: layout.lengthBits },
    );
    if (item.bits === 0) return list;
    const added = this.joinParts(parts[0]);
    const place = this.getNumber(start);
    const replaced = this.getInteger(
      this.compute(Operation.FieldAt, word, place, 2 ** item.bits - 1),
    );
    const changed = this.getInteger(this.compute(Operation.BitXor, replaced, added));
    const moved = this.getInteger(this.compute(Operation.ShiftLeft, changed, place));
    const register = this.getInteger(this.compute(Operation.BitXor, word, moved));
    return { kind: "packed", layout, register, shift: 0, isAlone: true };
  }

  replaceChosen(list: Value & { kind: "packed" }, index: Value, value: Value): Value {
    const items = list.layout.items;
    const position = this.getNumber(index);
    const size = this.getWord(items.length);
    this.addKnownJump(this.missing, Operation.JumpNotBelow, position, size);
    const source = this.settle(list);
    if (source.kind !== "packed") throw new UnsupportedRule("copied list");
    const kept = this.keepItem(value);
    const place = this.createPlace(list.layout);
    this.choose(position, [...items.keys()], (chosen) => {
      const changed = items.map((_item, other) => (other === chosen ? kept : undefined));
      this.moveToPlace(place, this.createDraft(list, changed, source));
    });
    return this.getPlaced(place);
  }

  convertList(list: Value & { kind: "packed" }, layout: PackedLayout): Value {
    const source = list.layout;
    const from = source.items[0];
    const item = layout.items[0];
    const length = this.getPackedLength(list);
    if (source.capacity > layout.capacity) {
      const most = this.getWord(layout.capacity);
      this.addJump(this.escaped, Operation.JumpLess, most, this.getNumber(length));
    }
    if (from.low === item.low && from.bits === item.bits) {
      const payload = this.getPackedField(list, source.lengthBits, source.capacity * from.bits);
      return this.combine("|", length, this.shiftLeft(payload, layout.lengthBits));
    }
    const register = this.getNamedRegister();
    const end = this.createLabel();
    this.move(register, this.getNumber(length));
    this.branch(() => {
      const count = Math.min(source.capacity, layout.capacity);
      for (let index = 0; index < count && this.isReachable; index++) {
        this.addLengthTest(list, index, end);
        const start = source.lengthBits + index * from.bits + list.shift;
        const number = this.readPart(from, list.register, start);
        const packed = this.getPackedNumber(item, number);
        if (!this.isReachable) break;
        const placed = this.shiftLeft(packed, layout.lengthBits + index * item.bits);
        const word = this.compute(Operation.BitOr, register, this.getInteger(placed));
        this.move(register, this.getInteger(word));
      }
      this.addJump(end, Operation.Jump);
    });
    this.place(end);
    return { kind: "register", register, isBoolean: false, isVariable: false };
  }

  getNumberList(value: Value): (Value & { kind: "packed" }) | undefined {
    if (value.kind === "packed") return areNumberLists(value.layout) ? value : undefined;
    const numbers: unknown = value.kind === "constant" ? value.value : undefined;
    const isList = Array.isArray(numbers) && numbers.every((number) => isWord(number));
    if (!isList && (value.kind !== "draft" || !this.hasNumbers(value))) return undefined;
    let range: Range | undefined;
    const count = this.countItems(value) ?? 0;
    for (let index = 0; index < count; index++) {
      const item = this.getItemAt(value, index);
      if (item !== undefined) range = this.joinRange(range, item);
    }
    const layout = createNumberList(range?.low ?? 0, range?.high ?? 0, count);
    if (layout === undefined) return undefined;
    const place = this.createPlace(layout);
    this.moveToPlace(place, value);
    return this.getPlaced(place);
  }

  joinLists(first: Value, second: Value): Value | undefined {
    const left = this.getNumberList(first);
    const right = left && this.getNumberList(second);
    if (left === undefined || right === undefined) return undefined;
    if (left.layout.capacity === 0) return right;
    if (right.layout.capacity === 0) return left;
    const size = left.layout.capacity + right.layout.capacity;
    let capacity = size;
    let layout = joinNumberLists(left.layout, right.layout, capacity);
    const least = Math.max(left.layout.capacity, right.layout.capacity);
    while (layout === undefined && capacity > least) {
      layout = joinNumberLists(left.layout, right.layout, --capacity);
    }
    if (layout === undefined) return undefined;
    const word = this.getInteger(this.convertList(left, layout));
    const added = this.getInteger(this.convertList(right, layout));
    const length = this.getNumber(this.getPackedLength(left));
    const more = this.getNumber(this.getPackedLength(right));
    if (capacity < size) {
      const total = this.compute(Operation.Add, length, more);
      const most = this.getWord(capacity);
      this.addJump(this.escaped, Operation.JumpLess, most, this.getInteger(total));
    }
    const bits: Value = { kind: "constant", value: layout.items[0].bits };
    const used: Value = { kind: "register", register: length, isBoolean: false, isVariable: false };
    const start = this.combine("+", this.combine("*", used, bits), {
      kind: "constant",
      value: layout.lengthBits,
    });
    const payload = this.compute(
      Operation.ShiftRightUnsigned,
      added,
      this.getWord(layout.lengthBits),
    );
    const placed = this.compute(
      Operation.ShiftLeft,
      this.getInteger(payload),
      this.getNumber(start),
    );
    const longer = this.compute(Operation.Add, word, more);
    const joined = this.compute(Operation.BitOr, this.getInteger(longer), this.getInteger(placed));
    return this.createWord(layout, this.getInteger(joined));
  }

  createWord(layout: PackedLayout, register: number): Value {
    return { kind: "packed", layout, register, shift: 0, isAlone: true };
  }

  cutList(list: Value, first: Value, last: Value): Value | undefined {
    const isList = list.kind === "packed" && list.layout.kind === LayoutKind.List;
    if (!isList || list.layout.bits > PACKED_BITS) return undefined;
    if (this.isArray(first) || this.isArray(last)) return undefined;
    const layout = list.layout;
    const bits: Value = { kind: "constant", value: layout.items[0].bits };
    const register = this.getNamedRegister();
    const empty = this.createLabel();
    const end = this.createLabel();
    const start = this.keepItem(first);
    const stop = this.keepItem(last);
    const length = this.getNumber(this.getPackedLength(list));
    const firstPlace = this.getNumber(start);
    const lastPlace = this.getNumber(stop);
    this.addJump(empty, Operation.JumpLess, lastPlace, firstPlace);
    this.branch(() => {
      if (start.kind !== "constant" || Number(start.value) < 1) {
        this.addJump(this.missing, Operation.JumpLess, firstPlace, this.getWord(1));
      }
      this.addJump(this.missing, Operation.JumpLess, length, lastPlace);
      const one: Value = { kind: "constant", value: 1 };
      const count = this.keepItem(this.combine("-", stop, this.combine("-", start, one)));
      const from = this.combine("*", this.combine("-", start, one), bits);
      const payload = this.getPackedField(
        list,
        layout.lengthBits,
        layout.capacity * layout.items[0].bits,
      );
      const shifted =
        payload.kind === "constant"
          ? payload
          : this.compute(
              Operation.ShiftRightUnsigned,
              this.getInteger(payload),
              this.getNumber(from),
            );
      const size = this.getNumber(this.combine("*", count, bits));
      const above = this.compute(Operation.ShiftLeft, this.getWord(1), size);
      const mask = this.compute(Operation.Subtract, this.getInteger(above), this.getWord(1));
      const kept = this.compute(Operation.BitAnd, this.getInteger(shifted), this.getInteger(mask));
      const placed = this.shiftLeft(kept, layout.lengthBits);
      const word = this.combine("|", count, placed);
      this.move(register, this.getInteger(word));
      this.addJump(end, Operation.Jump);
    });
    this.place(empty);
    this.move(register, this.getWord(0));
    this.place(end);
    return this.createWord(layout, register);
  }

  findPacked(set: Value, value: Value): Value | undefined {
    const buckets: unknown = set.kind === "constant" ? set.value : undefined;
    if (!(buckets instanceof Map) || value.kind !== "packed") return undefined;
    const layout = value.layout;
    if (layout.bits === 0 || layout.bits > MAXIMUM_TABLE_BITS) return undefined;
    const table = new Int32Array(1 << layout.bits);
    for (const bucket of buckets.values()) {
      if (!Array.isArray(bucket)) return undefined;
      for (const item of bucket) {
        const words = tryPackConstant(layout, item);
        if (words !== undefined) table[words[0]] = 1;
      }
    }
    const register = this.getRegister();
    this.add(Operation.Load, register, this.getTable(table), this.getPackedWord(value));
    return { kind: "register", register, isBoolean: true, isVariable: false };
  }

  replaceAt(draft: Draft, index: Value, value: Value): Value | undefined {
    const count = draft.items.length;
    if (index.kind === "constant" || count === 0 || count > MAXIMUM_CHOSEN_ITEMS) return undefined;
    const items = draft.items.map((_item, place) => this.getDraftItem(draft, place));
    const isBoolean = this.isBoolean(value);
    const areScalar = [value, ...items].every(
      (item) => !this.isArray(item) && this.isBoolean(item) === isBoolean,
    );
    if (!areScalar) return undefined;
    const position = this.getNumber(index);
    this.addKnownJump(this.missing, Operation.JumpNotBelow, position, this.getWord(count));
    const replaced = this.getInteger(value);
    const changed = items.map((item): Value & { kind: "register" } => {
      const register = this.getNamedRegister();
      this.move(register, this.getInteger(item));
      this.setRange(register, this.joinRange(this.joinRange(undefined, item), value));
      return { kind: "register", register, isBoolean, isVariable: false };
    });
    this.choose(position, [...changed.keys()], (chosen) =>
      this.move(changed[chosen].register, replaced),
    );
    return this.createDraft(draft.node, changed);
  }

  dropFirst(list: Value & { kind: "packed" }): Value {
    const layout = list.layout;
    const item = layout.items[0];
    const length = this.getNumber(this.getPackedLength(list));
    this.addJump(this.missing, Operation.JumpEqual, length, this.getWord(0));
    if (layout.capacity === 0) {
      this.isReachable = false;
      return list;
    }
    if (layout.bits > PACKED_BITS) return this.dropListed(list, length);
    const restBits = (layout.capacity - 1) * item.bits;
    const rest = this.getPackedField(list, layout.lengthBits + item.bits, restBits);
    const moved = this.shiftLeft(rest, layout.lengthBits);
    const shorter = this.compute(Operation.Subtract, length, this.getWord(1));
    const word = this.combine("|", shorter, moved);
    return { kind: "packed", layout, register: this.getInteger(word), shift: 0, isAlone: true };
  }

  escape(value: Value): Value {
    this.addJump(this.escaped, Operation.Jump);
    return value;
  }

  shiftLeft(value: Value, bits: number): Value {
    if (bits === 0) return value;
    if (value.kind === "constant") return { kind: "constant", value: Number(value.value) << bits };
    return this.compute(Operation.ShiftLeft, this.getInteger(value), this.getWord(bits));
  }

  addPart(parts: WordParts, value: Value, bit: number) {
    if (value.kind === "constant") parts.constant |= Number(value.value) << bit;
    else if (value.kind === "field" && value.shift === bit) {
      const kept = parts.kept.get(value.register) ?? 0;
      parts.kept.set(value.register, kept | (value.mask << bit));
    } else parts.added.push(this.getInteger(this.shiftLeft(value, bit)));
  }

  getPackedNumber(layout: PackedLayout, value: Value): Value {
    const low = layout.low;
    const bits = layout.bits;
    const count = getNumberCount(layout);
    const isBoolean = layout.kind === LayoutKind.Boolean;
    if (this.hasOthers(value)) {
      return this.getPackedNumber(layout, this.decodeNumber(value, this.escaped));
    }
    if (this.isArray(value) && !this.isMixed(value)) throw new UnsupportedRule("packed number");
    if (!this.isMixed(value) && this.isBoolean(value) !== isBoolean) {
      throw new UnsupportedRule("packed kind");
    }
    if (isBoolean) return { ...value };
    if (value.kind === "constant") {
      const words = tryPackConstant(layout, value.value);
      return words ? { kind: "constant", value: words[0] ?? 0 } : this.escape(value);
    }
    if (value.kind === "biased" && value.low === low && value.field.mask < count) {
      return value.field;
    }
    const isShort = value.kind === "field" && value.mask >= 0 && value.mask < count;
    if (isShort && low === 0) return value;
    const range = this.getValueRange(value);
    const high = low + count - 1;
    const word = this.getNumber(value);
    if (range === undefined || range.low < low) {
      this.addJump(this.escaped, Operation.JumpLess, word, this.getWord(low));
    }
    if (range === undefined || range.high > high) {
      this.addJump(this.escaped, Operation.JumpLess, this.getWord(high), word);
    }
    if (bits === 0) return { kind: "constant", value: 0 };
    const register: Value = {
      kind: "register",
      register: word,
      isBoolean: false,
      isVariable: true,
    };
    return this.combine("-", register, { kind: "constant", value: low });
  }

  addPacked(parts: WordParts[], layout: PackedLayout, given: Value, bit: number) {
    if (!this.isReachable) return;
    const known = given.kind === "array" ? this.getConstantOf(given.register) : undefined;
    const value: Value =
      known === undefined ? given : { kind: "constant", value: this.references[known] };
    this.fitGrown(value, layout);
    const word = bit >>> 5;
    const isPacked = value.kind === "packed";
    if (isPacked && value.layout === layout) {
      const count = getWordCount(layout.bits);
      for (let index = 0; index < count; index++) {
        const mask = getUsedBits(layout, index);
        if (count > 1 || value.isAlone) this.contents.set(value.register + index, mask);
        const part: Value = {
          kind: "field",
          register: value.register + index,
          shift: value.shift,
          mask: count === 1 ? 2 ** layout.bits - 1 : mask,
        };
        this.addPart(parts[word + index], part, bit & 31);
      }
      return;
    }
    const isCopied = this.hasOthers(value) && layout.others.length > 0;
    if (isCopied || (value.kind === "array" && this.isMixed(value))) {
      this.addWritten(parts, layout, value, bit);
      return;
    }
    if (layout.kind === LayoutKind.Number || layout.kind === LayoutKind.Boolean) {
      const number = this.getPackedNumber(layout, value);
      if (this.isReachable && layout.bits > 0) this.addPart(parts[word], number, bit & 31);
      return;
    }
    if (value.kind === "constant") {
      const words = tryPackConstant(layout, value.value);
      if (words === undefined) this.escape(value);
      else {
        for (let index = 0; index < words.length; index++) {
          this.addPart(parts[word + index], { kind: "constant", value: words[index] }, bit & 31);
        }
      }
      return;
    }
    const isFixed = layout.kind === LayoutKind.Fixed;
    const origin = value.kind === "array" ? this.origins.get(value.register) : undefined;
    if (origin !== undefined && !this.layouts.has(origin) && !this.boxed.has(origin)) {
      this.layouts.set(origin, layout);
      throw new Restart();
    }
    if (layout.kind === LayoutKind.Tagged) {
      if (!this.addTagged(parts, layout, value, bit)) this.addWritten(parts, layout, value, bit);
      return;
    }
    if (isPacked && areNumberLists(value.layout, layout)) {
      this.addPart(parts[word], this.convertList(value, layout), bit & 31);
      return;
    }
    if (value.kind === "draft") {
      this.addDraft(parts, layout, value, bit);
      return;
    }
    const isSplit = value.kind === "tuple" || (isPacked && value.layout.kind === LayoutKind.Fixed);
    if (isSplit && isFixed) {
      for (let index = 0; index < layout.items.length; index++) {
        const position: Value = { kind: "constant", value: index };
        const item =
          value.kind === "tuple" ? value.items[index] : this.getPackedItem(value, position);
        if (item === undefined) throw new UnsupportedRule("packed length");
        this.addPacked(parts, layout.items[index], item, bit + layout.starts[index]);
      }
      return;
    }
    this.addWritten(parts, layout, value, bit);
  }

  addTagged(parts: WordParts[], layout: PackedLayout, value: Value, bit: number): boolean {
    if (value.kind !== "draft" && value.kind !== "tuple") return false;
    const count = value.items.length;
    const getPart = (index: number) =>
      value.kind === "draft" ? this.getDraftItem(value, index) : value.items[index];
    const tag = count > 0 ? getPart(0) : undefined;
    if (tag?.kind !== "constant" || layout.lengths[Number(tag.value)] !== count) return false;
    for (let index = 0; index < count && this.isReachable; index++) {
      this.addPacked(parts, layout.items[index], getPart(index), bit + layout.starts[index]);
    }
    return true;
  }

  addWritten(parts: WordParts[], layout: PackedLayout, value: Value, bit: number) {
    const word = bit >>> 5;
    console.error('WHYARR written', show(value));
    const array = this.getArray(value);
    const writer = new PackedWriter(layout);
    const first = this.compute(Operation.Call, this.calls.length);
    this.calls.push({ target: writer, method: "write", inputs: [{ reference: array.register }] });
    const count = getWordCount(layout.bits);
    if (count > 0) this.addPart(parts[word], first, bit & 31);
    for (let index = 1; index < count; index++) {
      const table = this.getTable(writer.words);
      this.addPart(
        parts[word + index],
        this.compute(Operation.Load, table, this.getWord(index)),
        bit & 31,
      );
    }
  }

  addDraft(parts: WordParts[], layout: PackedLayout, draft: Draft, bit: number) {
    const count = draft.items.length;
    if (layout.kind === LayoutKind.List) {
      if (count > layout.capacity) {
        this.escape(draft);
        return;
      }
      const length: Value = { kind: "constant", value: count };
      if (layout.lengthBits > 0) this.addPart(parts[bit >>> 5], length, bit & 31);
    } else if (count !== layout.items.length) throw new UnsupportedRule("packed length");
    for (let index = 0; index < count && this.isReachable; index++) {
      const isList = layout.kind === LayoutKind.List;
      const item = layout.items[isList ? 0 : index];
      const start = layout.starts[index];
      const source = draft.source;
      const isUnchanged = draft.items[index] === undefined && source?.layout === layout;
      const from = (source?.shift ?? 0) + start;
      const given: Value = !isUnchanged
        ? this.getDraftItem(draft, index)
        : {
            kind: "packed",
            layout: item,
            register: (source?.register ?? 0) + (from >>> 5),
            shift: from & 31,
            isAlone: false,
          };
      this.addPacked(parts, item, given, bit + start);
    }
  }

  joinParts(parts: WordParts): number {
    const added = parts.added.slice();
    for (const [register, mask] of parts.kept) {
      const others = (this.contents.get(register) ?? -1) & ~mask;
      const isWhole = others === 0 && added.length === 0 && parts.kept.size === 1;
      if (isWhole && parts.constant === 0) return register;
      added.push(this.getInteger(this.compute(Operation.BitAnd, register, this.getWord(mask))));
    }
    if (parts.constant !== 0 || added.length === 0) added.push(this.getWord(parts.constant));
    return added.reduce((left, right) =>
      this.getInteger(this.compute(Operation.BitOr, left, right)),
    );
  }

  emitRow(states: PackedStates, outputs: (Value | undefined)[]) {
    const width = states.plan.width;
    const variables = states.plan.variables;
    const registers = Array.from({ length: width }, () => this.getWord(0));
    for (const [index, variable] of variables.entries()) {
      const value = outputs[index];
      if (value === undefined || isMissing(value)) throw new UnsupportedRule("missing output");
      if (!this.isReachable) return;
      if (variable.layout !== undefined) {
        const layout = variable.layout;
        const count = getWordCount(layout.bits);
        const parts = Array.from({ length: count }, () => new WordParts());
        this.addPacked(parts, layout, value, 0);
        if (!this.isReachable) return;
        for (let word = 0; word < count; word++) {
          registers[variable.start + word] = this.joinParts(parts[word]);
        }
      } else if (variable.kind === RowKind.Records) {
        if (value.kind === "expanded" || !this.isArray(value)) {
          throw new UnsupportedRule("set of records");
        }
        for (let word = 0; word < variable.width; word++) {
          const item =
            value.kind === "records"
              ? value.registers[word]
              : this.compute(Operation.LoadItem, this.getArray(value).register, this.getWord(word));
          registers[variable.start + word] =
            typeof item === "number" ? item : this.getInteger(item);
        }
      } else if (variable.kind === RowKind.Hashed) {
        if (value.kind === "hashed") {
          registers[variable.start] = value.register;
          registers[variable.start + 1] = value.register + 1;
          continue;
        }
        const inputs = [{ reference: this.getArray(value).register }];
        const low = this.compute(Operation.Call, this.calls.length);
        this.calls.push({ target: states.values, method: "add", inputs });
        const table = this.getTable(states.values.words);
        registers[variable.start] = this.getInteger(low);
        registers[variable.start + 1] = this.getInteger(
          this.compute(Operation.Load, table, this.getWord(1)),
        );
      } else {
        const isBoolean = variable.kind === RowKind.Boolean;
        if (this.isBoolean(value) !== isBoolean) throw new UnsupportedRule("output kind");
        registers[variable.start] = this.getInteger(value);
      }
    }
    this.add(Operation.Emit, this.emits.length, width);
    this.emits.push(...registers);
  }

  comparePacked(operator: string, left: Value, right: Value, pass: Label, fail: Label): boolean {
    const isPacked =
      left.kind === "packed" ||
      right.kind === "packed" ||
      left.kind === "draft" ||
      right.kind === "draft" ||
      left.kind === "hashed" ||
      right.kind === "hashed" ||
      left.kind === "records" ||
      right.kind === "records";
    if (!isPacked || (operator !== "===" && operator !== "!==")) return false;
    const [same, other] = operator === "===" ? [pass, fail] : [fail, pass];
    const pairs: [number, number][] = [];
    const isAlike =
      left.kind === "packed" && right.kind === "packed" && left.layout === right.layout;
    if (!isAlike && (this.hasOthers(left) || this.hasOthers(right))) {
      const coded = this.hasOthers(left) ? left : right;
      const wanted = this.hasOthers(left) ? right : left;
      const isUnknown = wanted.kind !== "constant" && this.isArray(wanted);
      if (!this.hasOthers(coded) || isUnknown) return false;
      if (this.isBoolean(wanted)) {
        this.addJump(other, Operation.Jump);
        return true;
      }
      if (wanted.kind !== "constant") {
        this.addWordComparison("===", this.decodeNumber(coded, other), wanted, same, other);
        return true;
      }
      const words = tryPackConstant(coded.layout, wanted.value);
      if (words !== undefined) {
        const word = this.getWord(words[0]);
        this.addJump(same, Operation.JumpEqual, this.getPackedWord(coded), word);
      }
      this.addJump(other, Operation.Jump);
      return true;
    }
    if (left.kind === "packed" && right.kind === "packed" && left.layout === right.layout) {
      const count = getWordCount(left.layout.bits);
      if (count === 1) pairs.push([this.getPackedWord(left), this.getPackedWord(right)]);
      else {
        for (let word = 0; word < count; word++) {
          pairs.push([left.register + word, right.register + word]);
        }
      }
    } else if (left.kind === "hashed" && right.kind === "hashed") {
      for (let word = 0; word < 2; word++)
        pairs.push([left.register + word, right.register + word]);
    } else if (left.kind === "records" && right.kind === "records") {
      for (const [word, register] of left.registers.entries()) {
        pairs.push([register, right.registers[word]]);
      }
    } else {
      this.addJump(other, Operation.Jump);
      return true;
    }
    for (const [first, second] of pairs) {
      this.addJump(other, Operation.JumpNotEqual, first, second);
    }
    this.addJump(same, Operation.Jump);
    return true;
  }

  getPinned(name: string) {
    const variable = this.find(name);
    if (variable.register === -1) this.makeDynamic(variable);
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
    const compiled = isHelpers ? ARRAY_FUNCTIONS.get(method) : undefined;
    if (compiled !== undefined) {
      return this.callCompiled(
        compiled,
        expressions.map((input) => this.getValue(input)),
      );
    }
    const listed = LIST_ITEMS.get(method);
    if (
      listed === undefined &&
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
    if (isHelpers && (method === "countShared" || method === "countKept")) {
      const isRow = (value: Value) => value.kind === "packed" || value.kind === "draft";
      if (values.some(isRow)) return { kind: "constant", value: 0 };
      const left = this.getArray(values[0]).register;
      const right = this.getArray(values[1]).register;
      return this.compute(Operation.CountShared, left, right, method === "countKept" ? 1 : 0);
    }
    if (isHelpers && method === "int") return this.getWordValue(values[0]);
    if (isHelpers && method === "getTestRow") {
      if (!this.isMixed(values[0])) {
        return this.compute(Operation.Add, this.getNumber(values[0]), this.getWord(TEST_ROW_START));
      }
      return this.compute(Operation.GetTestRow, this.getArray(values[0]).register);
    }
    if (isHelpers && method === "count") {
      return this.compute(Operation.CountBits, this.getNumber(values[0]));
    }
    if (isHelpers && method === "has") {
      const first = this.getNumber(values[0]);
      return this.computeBoolean(Operation.HasBit, first, this.getNumber(values[1]));
    }
    if (target instanceof RecPool && values[0]?.kind === "records") {
      const result = this.callRecords(target, method, values[0], values.slice(1));
      if (result !== undefined) return result;
    }
    if (target instanceof RecPool && method === "getField") {
      return this.loadField(target, values[0], values[1]);
    }
    if (target instanceof RecPool && method === "selectIds") {
      return this.selectIds(target, values[0], values[1]);
    }
    if (target instanceof RecPool && method === "getFirstId") {
      return this.compute(Operation.FirstId, this.getNumber(values[0]), this.getRankTables(target));
    }
    const range = values.length > 0 ? this.getValueRange(values[0]) : undefined;
    const isBit = isHelpers && method === "bit" && range !== undefined;
    if (isBit && range.low >= 0 && range.high < MASK_BITS) {
      return this.compute(Operation.ShiftLeft, this.getWord(1), this.getNumber(values[0]));
    }
    if (isHelpers && method === "index" && this.scope.packed !== undefined) {
      const found = this.findPosition(values[0], values[1]);
      if (found !== undefined) return found;
    }
    if (isHelpers && method === "isIn" && this.scope.packed !== undefined) {
      const found = this.findPacked(values[0], values[1]);
      if (found !== undefined) return found;
    }
    const list = values[0];
    const isTested =
      isHelpers &&
      method === "allInMask" &&
      (list.kind === "draft" || (list.kind === "packed" && list.layout.kind !== LayoutKind.Tagged));
    if (isTested && (this.countItems(list) ?? Infinity) <= MAXIMUM_CHOSEN_ITEMS) {
      const mask = this.getNumber(values[1]);
      return this.testItems(list, true, (item, pass, fail) => {
        const bit = this.compute(Operation.HasBit, mask, this.getNumber(item));
        this.addJump(fail, Operation.JumpEqual, this.getInteger(bit), this.getWord(0));
        this.addJump(pass, Operation.Jump);
      });
    }
    const word = isHelpers ? this.callWordHelper(method, values) : undefined;
    if (word !== undefined) return word;
    if (values.some((value) => value.kind === 'packed' || value.kind === 'draft')) console.error('WHYARR helper', method, values.map((value) => value.kind + (value.kind === 'packed' ? JSON.stringify(value.layout).slice(0, 90) : '') + (value.kind === 'constant' ? JSON.stringify(value.value) : '')).join(' | '));
    const inputs = values.map((value) =>
      value.kind === "array" ||
      value.kind === "packed" ||
      value.kind === "draft" ||
      value.kind === "joined" ||
      value.kind === "records" ||
      value.kind === "expanded" ||
      value.kind === "record" ||
      value.kind === "hashed"
        ? { reference: this.getArray(value).register }
        : value.kind === "constant" && (this.isBoolean(value) || !isWord(value.value))
          ? { value: value.value }
          : this.isBoolean(value)
            ? { boolean: this.getInteger(value) }
            : this.getInteger(value),
    );
    if (listed !== undefined) {
      const isExpanded = method === "expand" || method === "subtract";
      const shape = isExpanded && target instanceof RecPool ? target.shape : undefined;
      const result = this.createArray(
        shape?.kind === "array" ? shape : { kind: "array", item: listed, fields: [] },
      );
      this.add(Operation.CallArray, result.register, this.calls.length);
      this.calls.push({ target, method, inputs });
      return result;
    }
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

  findPosition(positions: Value, value: Value): Value | undefined {
    const range = this.getValueRange(value);
    const table = positions.kind === "constant" ? positions.value : undefined;
    if (range === undefined || !(table instanceof Int32Array) || range.low < 0 || range.high > 1023) console.error('WHYARR NORANGE', table instanceof Int32Array, JSON.stringify(range),  show(value), value.kind === 'register' ? value.isVariable + this.getLastOf(value.register) + ' moved ' + [...this.moves].filter(([, t]) => t.includes(value.register)).map(([f]) => this.getLastOf(f) + ':' + JSON.stringify(this.ranges.get(f))) : '');
    if (!(table instanceof Int32Array) || range === undefined) return undefined;
    const known = this.padded.get(table);
    const low = Math.min(known?.low ?? 0, range.low);
    const size = Math.max(table.length, known?.size ?? 0, range.high + 1);
    if (size - low > MAXIMUM_POSITIONS) return undefined;
    let padded = known;
    if (padded === undefined || low < padded.low || size > padded.size) {
      const places = new Int32Array(size - low).fill(-1);
      places.set(table, -low);
      padded = { low, size, places };
      this.padded.set(table, padded);
    }
    const word = this.getNumber(value);
    const place = low === 0 ? word : this.computeKnown(Operation.Add, word, this.getWord(-low));
    const found = this.computeKnown(
      Operation.LoadChecked,
      this.getTable(padded.places),
      typeof place === "number" ? place : this.getNumber(place),
    );
    if (found.kind !== "register") return undefined;
    const places = padded.places;
    this.ranges.set(found.register, { low: Math.min(...places), high: Math.max(...places) });
    return found;
  }

  callRecords(pool: RecPool, method: string, set: RecordWords, inputs: Value[]): Value | undefined {
    const change = (operation: number, others: number[]): Value => ({
      kind: "records",
      registers: set.registers.map((register, word) =>
        this.getInteger(this.compute(operation, register, others[word])),
      ),
    });
    const call = (name: string, reference: number) => {
      const id = this.getRegister();
      this.add(Operation.Call, id, this.calls.length);
      this.calls.push({ target: pool, method: name, inputs: [{ reference }] });
      return id;
    };
    const getBits = (id: number) =>
      getBitTables(set.registers.length).map((table) =>
        this.getInteger(this.compute(Operation.Load, this.getTable(table), id)),
      );
    const clear = (others: number[]) =>
      change(
        Operation.BitAnd,
        others.map((other) => this.getInteger(this.compute(Operation.BitNot, other))),
      );
    const getId = (name: string, record: Value) =>
      record.kind === "record" && record.pool === pool
        ? record.id
        : call(name, this.getArray(record).register);
    switch (method) {
      case "expand":
        return { kind: "expanded", pool, words: set };
      case "withRecord":
        return change(Operation.BitOr, getBits(getId("getId", inputs[0])));
      case "withoutRecord":
        return clear(getBits(getId("lookup", inputs[0])));
      case "hasRecord": {
        const id = getId("lookup", inputs[0]);
        const shared = getBits(id).map((bits, word) =>
          this.getInteger(this.compute(Operation.BitAnd, set.registers[word], bits)),
        );
        const any = shared.reduce((first, second) =>
          this.getInteger(this.compute(Operation.BitOr, first, second)),
        );
        return this.testZero(any, false);
      }
      case "withRecords":
      case "withoutRecords": {
        const isAdded = method === "withRecords";
        const list = this.createArray({ kind: "array", item: { kind: "word" }, fields: [] });
        const reference = this.getArray(inputs[0]).register;
        this.add(Operation.CallArray, list.register, this.calls.length);
        const name = isAdded ? "pack" : "packKnown";
        this.calls.push({ target: pool, method: name, inputs: [{ reference }] });
        const others = set.registers.map((_register, word) =>
          this.getInteger(this.compute(Operation.LoadItem, list.register, this.getWord(word))),
        );
        return isAdded ? change(Operation.BitOr, others) : clear(others);
      }
      case "selectIds": {
        const filter = inputs[0];
        if (filter.kind !== "constant" || this.subroutines.length > 0) return undefined;
        const ids = new Int32Array(32 * set.registers.length);
        const start = this.tables.length;
        const words = pool.filters[Number(filter.value)].words;
        this.tables.push(ids, words, pool.ranks);
        const first = this.getRegisterRun(set.registers);
        const count = this.compute(Operation.SelectIds, first, start, set.registers.length);
        return { kind: "ids", pool, table: start, count: this.getInteger(count) };
      }
    }
    return undefined;
  }

  getRegisterRun(registers: number[]): number {
    if (registers.every((register, index) => register === registers[0] + index))
      return registers[0];
    const run = registers.map(() => this.getNamedRegister());
    for (const [index, register] of registers.entries()) this.move(run[index], register);
    return run[0];
  }

  selectIds(pool: RecPool, set: Value, filter: Value): Value {
    if (filter.kind !== "constant") throw new UnsupportedRule("filter");
    const reference = this.getArray(set).register;
    if (this.subroutines.length > 0) {
      const list = this.createArray({ kind: "array", item: { kind: "word" }, fields: [] });
      this.add(Operation.CallArray, list.register, this.calls.length);
      const inputs = [{ reference }, { value: filter.value }];
      this.calls.push({ target: pool, method: "selectIds", inputs });
      return list;
    }
    const ids = new Int32Array(pool.lens.length);
    const count = this.getRegister();
    this.add(Operation.Call, count, this.calls.length);
    const inputs = [{ reference }, { value: filter.value }, { value: ids }];
    this.calls.push({ target: pool, method: "writeIds", inputs });
    return { kind: "ids", pool, table: this.getTable(ids), count };
  }

  loadField(pool: RecPool, column: Value, id: Value): Value {
    if (column.kind !== "constant") throw new UnsupportedRule("column");
    const table = this.getTable(pool.columns[Number(column.value)].values);
    let missing = this.calls.findIndex(
      (call) => call.target === HELPERS && call.method === "deopt",
    );
    if (missing === -1) {
      missing = this.calls.push({ target: HELPERS, method: "deopt", inputs: [] }) - 1;
    }
    return this.compute(Operation.LoadOrCall, table, this.getNumber(id), missing, MISSING_FIELD);
  }

  callWordHelper(method: string, values: Value[]): Value | undefined {
    const first = values[0];
    const second = values[1];
    if (method === "rankMask") {
      if (first.kind !== "constant" || !(first.value instanceof Int32Array)) return undefined;
      return this.compute(Operation.RankMask, this.getTable(first.value), this.getNumber(second));
    }
    if (method === "subsetMask") {
      if (first.kind !== "array") return undefined;
      return this.compute(Operation.SubsetMask, first.register, this.getNumber(second));
    }
    const isBoolean = method === "packSetBool";
    if (!isBoolean && method !== "packSet") return undefined;
    const limits = values.slice(3).map((value) => (value.kind === "constant" ? value.value : -1));
    const length = Number(limits[0]);
    const bits = isBoolean ? 1 : Number(limits[1]);
    if (length < 1 || bits < 1 || length * bits > MASK_BITS) return undefined;
    if (!isBoolean && limits[2] !== (1 << bits) - 1) return undefined;
    const packed = this.getNumber(first);
    const index = this.getNumber(second);
    return isBoolean
      ? this.compute(Operation.PackSetBool, packed, index, this.getInteger(values[2]), length)
      : this.compute(
          Operation.PackSet,
          packed,
          index,
          this.getNumber(values[2]),
          length | (bits << 8),
        );
  }

  callNow(target: object, method: string, values: Value[]): Value | undefined {
    const inputs = values.map((value) => (value.kind === "constant" ? value.value : undefined));
    try {
      const helper: (...values: unknown[]) => unknown = Reflect.get(target, method);
      const value = helper(...inputs);
      return isScalar(value) ? { kind: "constant", value } : undefined;
    } catch {
      // HACK: the search raises the error again when it gets to this call
      return undefined;
    }
  }
}

const addOperators = (source: string, operators: RuleOperator[]) => {
  let code = source;
  for (let index = operators.length - 1; index >= 0; index--) {
    const operator = operators[index];
    if (code.includes(`${operator.name}(`)) code = `${operator.code} ${code}`;
  }
  return code;
};

export const compileRule = (source: string, scope: RuleScope): RuleProgram => {
  const statements = parseRule(addOperators(toRule(source), scope.operators ?? []));
  return { source, ...new RuleCompiler(scope, statements).compile() };
};
