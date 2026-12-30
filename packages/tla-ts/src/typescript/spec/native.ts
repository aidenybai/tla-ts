import ts from "@typescript/typescript6";
import { getPassedParameters, getReturned, hasModifier } from "../context";
import { isProcessDeclared, isProcessExit } from "../common-js";
import { getAssignedTarget } from "../early-errors";
import { printCode } from "./code-tree";
import { getNumber } from "./code-store";
import { getPresent } from "../../get-present";
import type { ProgramSystem } from "../system";
import { isFreezing } from "./lowered";
import { isPlainMember } from "./lowered-instance";
import { createMoves } from "./native-moves";
import { createNativeUnits, isPrimitive, type FunctionNode } from "./native-units";
import { CHARACTERS, getUnitsOf, isTlaString } from "./units";

const {
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isClassLike,
  isCaseBlock,
  isCatchClause,
  isBreakStatement,
  isCallExpression,
  isComputedPropertyName,
  isConditionalExpression,
  isContinueStatement,
  isDefaultClause,
  isDeleteExpression,
  isDoStatement,
  isElementAccessExpression,
  isEmptyStatement,
  isExpression,
  isExpressionStatement,
  isForInStatement,
  isForOfStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isIfStatement,
  isIterationStatement,
  isLabeledStatement,
  isMethodDeclaration,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isNumericLiteral,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameter,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isReturnStatement,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isSwitchStatement,
  isTemplateExpression,
  isThrowStatement,
  isTryStatement,
  isTypeAssertionExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isWhileStatement,
} = ts;

const SK = ts.SyntaxKind;
const NF = ts.NodeFlags;
const forEachChild = ts.forEachChild;

const MUTATORS = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "reverse",
  "sort",
  "add",
  "delete",
  "set",
  "clear",
]);
const TAKERS = new Set(["push", "pop", "shift", "unshift", "splice", "delete"]);
const METHODS = new Set([...MUTATORS, "includes", "indexOf", "at", "join", "has", "get"]);

const getComparatorOrder = (node: ts.Expression) => {
  if (!isArrowFunction(node) || node.parameters.length !== 2) return undefined;
  const names = node.parameters.map((parameter) =>
    isIdentifier(parameter.name) &&
    parameter.initializer === undefined &&
    parameter.dotDotDotToken === undefined
      ? parameter.name.text
      : undefined,
  );
  const body = node.body;
  if (names.includes(undefined) || names[0] === names[1] || !isBinaryExpression(body)) {
    return undefined;
  }
  if (body.operatorToken.kind !== SK.MinusToken) return undefined;
  if (!isIdentifier(body.left) || !isIdentifier(body.right)) return undefined;
  const operands = [body.left.text, body.right.text].join(" ");
  return operands === `${names[0]} ${names[1]}`
    ? "ascending"
    : operands === `${names[1]} ${names[0]}`
      ? "descending"
      : undefined;
};

const TEXT_METHODS = new Set([
  "charAt",
  "charCodeAt",
  "endsWith",
  "padEnd",
  "padStart",
  "repeat",
  "startsWith",
  "substring",
  "toFixed",
  "toLowerCase",
  "toString",
  "toUpperCase",
  "trim",
  "trimEnd",
  "trimStart",
]);

const NUMBER_FUNCTIONS = new Set(["isFinite", "isNaN", "parseFloat", "parseInt"]);
const NUMBER_TESTS = new Set(["isFinite", "isInteger", "isNaN", "isSafeInteger"]);

const FINDERS = new Set(["find", "at", "get"]);

const PRIMITIVE_METHODS = new Set([
  "every",
  "findIndex",
  "has",
  "includes",
  "indexOf",
  "join",
  "some",
]);

const KEEPING_METHODS = new Set(["filter", "slice"]);
const ORDERING_METHODS = new Set(["reverse", "sort"]);
const ORDERED_COPIES = new Map([
  ["toReversed", "reverse"],
  ["toSorted", "sort"],
]);

const READING_METHODS = new Set([
  ...ORDERED_COPIES.keys(),
  "reduce",
  "concat",
  "every",
  "some",
  "map",
  "filter",
  "find",
  "findIndex",
  "slice",
  "includes",
  "indexOf",
  "at",
  "join",
  "has",
  "get",
  "with",
  "values",
  "keys",
]);

const READING_OPERATORS = new Set([
  SK.EqualsEqualsEqualsToken,
  SK.ExclamationEqualsEqualsToken,
  SK.EqualsEqualsToken,
  SK.ExclamationEqualsToken,
  SK.LessThanToken,
  SK.LessThanEqualsToken,
  SK.GreaterThanToken,
  SK.GreaterThanEqualsToken,
  SK.PlusToken,
  SK.MinusToken,
  SK.AsteriskToken,
  SK.SlashToken,
  SK.PercentToken,
  SK.AsteriskAsteriskToken,
]);

const CALLBACK_METHODS = new Map([
  ["every", "LEvery"],
  ["some", "LSome"],
  ["map", "LMap"],
  ["filter", "LFilter"],
  ["find", "LFind"],
  ["findIndex", "LFindIndex"],
]);

const SET_METHODS = new Set([
  "union",
  "intersection",
  "difference",
  "symmetricDifference",
  "isSubsetOf",
  "isSupersetOf",
  "isDisjointFrom",
]);
const SET_MAKERS = new Set(["union", "intersection", "difference", "symmetricDifference"]);

const OBJECT_FUNCTIONS = new Map([
  ["values", { operator: "LObjectValues", isFresh: false }],
  ["keys", { operator: "LObjectKeys", isFresh: true }],
  ["entries", { operator: "LObjectEntries", isFresh: false }],
]);

const GLOBAL_VALUES = new Map([
  ["undefined", "Undefined"],
  ["NaN", "Num(NaN)"],
  ["Infinity", "Num(PosInf)"],
]);

const CONVERSIONS = new Map([
  ["String", (value: string) => `LTemplate(<<${value}>>)`],
  ["Number", (value: string) => `LPlus(${value})`],
  ["Boolean", (value: string) => `LNot(LNot(${value}))`],
  ["structuredClone", (value: string) => `LClone(${value})`],
]);

const CONSOLE_WRITES = new Set(
  "log info debug warn error trace dirxml group groupCollapsed groupEnd clear".split(" "),
);

const MATH_FUNCTIONS = new Set(
  "abs acos acosh asin asinh atan atanh cbrt ceil clz32 cos cosh exp expm1 f16round floor fround log log2 log10 log1p round sign sin sinh sqrt tan tanh trunc".split(
    " ",
  ),
);

const ERRORS = new Set([
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);

const ERROR_PROPERTIES = new Set(["name", "message"]);

const CLASS_NAMES = new Set(["new.target.name", "this.constructor.name"]);

const isErrorMember = (member: ts.ClassElement) =>
  isPlainMember(member) &&
  (ts.isConstructorDeclaration(member)
    ? member.body !== undefined
    : member.name !== undefined &&
      isIdentifier(member.name) &&
      (isPropertyDeclaration(member) ||
        (isMethodDeclaration(member) && !ERROR_PROPERTIES.has(member.name.text))));

const UNFAILING_ARGUMENT = /^(?:(?:LOwn|LCopied)\()?\w+(?:\.\w+)*\)?$/;

const ARITHMETIC = new Map([
  [SK.PlusToken, "+"],
  [SK.MinusToken, "-"],
  [SK.AsteriskToken, "*"],
  [SK.SlashToken, "/"],
  [SK.PercentToken, "%"],
  [SK.AsteriskAsteriskToken, "**"],
  [SK.AmpersandToken, "&"],
  [SK.BarToken, "|"],
  [SK.CaretToken, "^"],
  [SK.LessThanLessThanToken, "<<"],
  [SK.GreaterThanGreaterThanToken, ">>"],
  [SK.GreaterThanGreaterThanGreaterThanToken, ">>>"],
]);

const testFalsy = (text: string) => `LNot(${text})`;
const testNullish = (text: string) => `LIsNullish(${text})`;
const testUndefined = (text: string) => `LStrict(${text}, Undefined)`;

const skipWrappers = (node: ts.Expression): ts.Expression => {
  let current = node;
  while (
    isParenthesizedExpression(current) ||
    isAsExpression(current) ||
    isNonNullExpression(current) ||
    isSatisfiesExpression(current)
  )
    current = current.expression;
  return current;
};

const COMPOUND = new Map([
  [SK.PlusEqualsToken, "+"],
  [SK.MinusEqualsToken, "-"],
  [SK.AsteriskEqualsToken, "*"],
  [SK.SlashEqualsToken, "/"],
  [SK.PercentEqualsToken, "%"],
  [SK.AsteriskAsteriskEqualsToken, "**"],
  [SK.AmpersandEqualsToken, "&"],
  [SK.BarEqualsToken, "|"],
  [SK.CaretEqualsToken, "^"],
  [SK.LessThanLessThanEqualsToken, "<<"],
  [SK.GreaterThanGreaterThanEqualsToken, ">>"],
  [SK.GreaterThanGreaterThanGreaterThanEqualsToken, ">>>"],
]);

const LOGICAL = new Map([
  [SK.AmpersandAmpersandEqualsToken, (value: string) => value],
  [SK.BarBarEqualsToken, testFalsy],
  [SK.QuestionQuestionEqualsToken, testNullish],
]);

const isAssignment = (kind: ts.SyntaxKind) =>
  kind >= SK.FirstAssignment && kind <= SK.LastAssignment;

const RELATIONS = new Map([
  [SK.LessThanToken, "<"],
  [SK.GreaterThanToken, ">"],
  [SK.LessThanEqualsToken, "<="],
  [SK.GreaterThanEqualsToken, ">="],
]);

const PLAIN_OPERATORS = new Map<ts.SyntaxKind, { name: string; kind: PlainKind }>([
  [SK.PlusToken, { name: "PlainAdd", kind: "int" }],
  [SK.MinusToken, { name: "PlainSub", kind: "int" }],
  [SK.AsteriskToken, { name: "PlainMul", kind: "int" }],
  [SK.PercentToken, { name: "PlainMod", kind: "int" }],
  [SK.AsteriskAsteriskToken, { name: "PlainPow", kind: "int" }],
  [SK.LessThanToken, { name: "PlainLt", kind: "bool" }],
  [SK.LessThanEqualsToken, { name: "PlainLe", kind: "bool" }],
  [SK.GreaterThanToken, { name: "PlainGt", kind: "bool" }],
  [SK.GreaterThanEqualsToken, { name: "PlainGe", kind: "bool" }],
  [SK.AmpersandToken, { name: "PlainAnd", kind: "int" }],
  [SK.BarToken, { name: "PlainOr", kind: "int" }],
  [SK.CaretToken, { name: "PlainXor", kind: "int" }],
  [SK.LessThanLessThanToken, { name: "PlainShiftLeft", kind: "int" }],
  [SK.GreaterThanGreaterThanToken, { name: "PlainShiftRight", kind: "int" }],
  [SK.GreaterThanGreaterThanGreaterThanToken, { name: "PlainShiftRightZero", kind: "int" }],
]);

const PLAIN_COMPOUND = new Map([
  [SK.PlusEqualsToken, "PlainAdd"],
  [SK.MinusEqualsToken, "PlainSub"],
  [SK.AsteriskEqualsToken, "PlainMul"],
  [SK.PercentEqualsToken, "PlainMod"],
  [SK.AsteriskAsteriskEqualsToken, "PlainPow"],
  [SK.AmpersandEqualsToken, "PlainAnd"],
  [SK.BarEqualsToken, "PlainOr"],
  [SK.CaretEqualsToken, "PlainXor"],
  [SK.LessThanLessThanEqualsToken, "PlainShiftLeft"],
  [SK.GreaterThanGreaterThanEqualsToken, "PlainShiftRight"],
  [SK.GreaterThanGreaterThanGreaterThanEqualsToken, "PlainShiftRightZero"],
]);

const PLAIN_LIMIT = 2 ** 30;

const LOOP_LIMIT = 1000;
const PLAIN_LOOP_LIMIT = 100_000;
const PLAIN_STATEMENT_LIMIT = 1000;

const LOCAL_ROOT = "#";
const keepLocals = (locals: PlainLocals, outer: PlainLocals): PlainLocals =>
  new Map([...locals].filter((local) => outer.has(local[0])));
const getFlag = (name: string) => `${name}${LOCAL_ROOT}`;

type SteppingExpression = (ts.PrefixUnaryExpression | ts.PostfixUnaryExpression) & {
  operator: ts.SyntaxKind.PlusPlusToken | ts.SyntaxKind.MinusMinusToken;
};

type PlainKind = "int" | "bool" | "list" | "ints";

interface PlainValue {
  text: string;
  kind: PlainKind;
}

const isPlainScalar = (value: PlainValue | undefined) =>
  value?.kind === "int" || value?.kind === "bool";

interface PlainLocal extends PlainValue {
  isConst: boolean;
}

type PlainLocals = ReadonlyMap<string, PlainLocal>;

type PlainRest = (locals: PlainLocals) => PlainValue | undefined;

interface PlainExits {
  onBreak?: PlainRest;
  onContinue?: PlainRest;
}

interface PlainFunction {
  node: FunctionNode;
  operator: string;
  params: PlainKind[];
  kind: PlainKind;
  isRecursive: boolean;
  isKindUsed: boolean;
  statementCount: number;
  loops: { name: string; formals: string[]; body: string }[];
}

export const isIndexKey = (text: string) =>
  /^(?:0|[1-9][0-9]*)$/.test(text) && Number(text) < 2 ** 32 - 1;

interface Scope {
  m: string;
  w: string;
  locals: ReadonlyMap<string, string>;
  body: ts.Node;
  fresh: ReadonlySet<string>;
  assignable?: ReadonlySet<string>;
  owned?: ReadonlySet<string>;
  movable?: string;
  isBorrowed?: boolean;
  exits?: Exits;
  onThrow?: Throw;
  onEnd?: (mName: string, wName: string, locals: Locals) => string;
  isFinalized?: boolean;
  label?: string;
  labels?: ReadonlyMap<string, Rest>;
  fields?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  places?: ReadonlyMap<ts.Node, Place>;
  taken?: Taken;
  params?: ReadonlySet<string>;
  isStoring?: boolean;
  isInCallback?: boolean;
  borrowed?: ReadonlySet<string>;
  settled?: ts.Expression;
  isLocating?: boolean;
  isConstant?: boolean;
}

interface Taken {
  call: ts.Expression;
  value: Value;
}

interface ThrowingCall {
  call: ts.CallExpression;
  onThrow: Throw;
}

interface Place {
  m: string;
  root: string;
  keys: string[];
  isFound: boolean;
}

interface SharedEntry {
  entry: ts.Expression;
  initial: ts.Expression;
  test: (text: string) => string;
  between: readonly ts.Statement[];
  filled?: ts.Statement;
  store?: ts.Statement;
}

interface Value {
  text: string;
  isFresh: boolean;
  isCopy?: boolean;
  isFlat?: boolean;
  index?: string;
}

type Locals = ReadonlyMap<string, string>;

type Rest = (mName: string, wName: string, locals: Locals) => string | undefined;

type Throw = (mName: string, wName: string, locals: Locals, value: string) => string;

interface Exits {
  onBreak?: Rest;
  onContinue?: Rest;
  onReturn?: Rest;
}

interface Loop {
  body: ts.Statement | ts.Expression;
  condition?: ts.Expression;
  increment?: ts.Expression;
  isBodyFirst?: boolean;
  element?: LoopElement;
}

interface Branches {
  whenTrue: (rest: Rest) => string | undefined;
  whenFalse: (rest: Rest) => string | undefined;
  isJoined: boolean;
}

interface Walk {
  node: ts.Node;
  list: ts.Expression;
  binder: ts.VariableDeclaration | ts.ParameterDeclaration;
  variable: ts.BindingName;
  key?: ts.Identifier;
  body: ts.Statement | ts.Expression;
  kind: "elements" | "pairs" | "entries" | "visit";
  isObject?: boolean;
}

interface LoopElement {
  walk: Walk;
  list: string;
  isPaired: boolean;
  place?: Pick<Place, "root" | "keys">;
}

interface Bound {
  lines: string[];
  names: string[];
  locals: Map<string, string>;
  fresh: Set<string>;
}

interface OpenCallback {
  params: string[];
  inner: Scope;
  bound: Bound;
}

interface Twin {
  operator: string;
  fields: (string[] | undefined)[];
  isFresh: boolean;
}

interface Change extends PathRoot {
  isDeep: boolean;
}

interface Compiled {
  operator: string;
  isPlain: boolean;
  changes: number[];
  captures: string[];
  isStateless: boolean;
  isPure: boolean;
  isFresh: boolean;
  isCopy: boolean;
}

interface NativeFunctions {
  definitions: string[];
  getOperator: (name: string) => string | undefined;
  getStepOperator: (name: string) => string | undefined;
  getExpressionOperator: (node: ts.Expression, parameters: string[]) => string | undefined;
}

interface Thrower {
  operator: string;
  isThrowing: boolean;
  isEnding: boolean;
  isFresh: boolean;
  isCopy: boolean;
}

type ErrorClass = string | ts.ClassDeclaration;

interface CompiledError {
  checks: string[];
  text: string;
}

interface ErrorBuild {
  declaration: ts.ClassDeclaration;
  statements: ts.Statement[];
  scope: Scope;
}

interface FunctionState {
  isPure: boolean;
  isFresh: boolean;
  isCopy: boolean;
  loops: string[];
  changed: string[];
  movable?: string;
  isThrowing?: boolean;
  isEnding?: boolean;
  located?: Located;
}

interface PropertyPath {
  root: string;
  keys: string[];
  isFound?: boolean;
}

interface Located {
  paths: PropertyPath[];
  index: number;
}

interface Locator extends PropertyPath {
  operators: Map<number, string>;
}

interface PathRoot {
  root: string;
  depth: number;
}

interface NativeOptions {
  isLoopNative: boolean;
  held: ReadonlySet<string>;
}

export const getNativeFunctions = (
  file: ts.SourceFile,
  lowered: readonly string[],
  system: ProgramSystem,
  options: NativeOptions,
): NativeFunctions => {
  const units = createNativeUnits(file, system);
  const mutable = new Set<string>();
  for (const statement of file.statements) {
    if (isVariableStatement(statement) && (statement.declarationList.flags & NF.Let) !== 0) {
      for (const declaration of statement.declarationList.declarations) {
        if (isIdentifier(declaration.name)) mutable.add(declaration.name.text);
      }
    }
  }
  const bindings = new Set(lowered);
  const definitions: string[] = [];
  const compiled = new Map<FunctionNode, Compiled | undefined>();
  const errorNames = new Map<ts.ClassDeclaration, string>();
  const compiling: {
    node: FunctionNode;
    operator: string;
    captures: string[];
    isRecursive: boolean;
  }[] = [];
  let freshCount = 0;
  const fresh = (prefix: string) => {
    freshCount += 1;
    return `${prefix === "Native" ? prefix : `nv${prefix}`}${freshCount}`;
  };
  const isStateName = (name: string, node: ts.Node) =>
    bindings.has(name) && units.getUnit(node).isEntry;
  const isBinding = (node: ts.Identifier, scope: Scope) =>
    !scope.locals.has(node.text) && isStateName(node.text, scope.body) && !units.isHidden(node);
  const isHeldConstant = (node: ts.Identifier, scope: Scope) =>
    options.held.has(node.text) &&
    !scope.locals.has(node.text) &&
    units.getUnit(scope.body).isEntry &&
    !units.isHidden(node);
  const openHeld = (text: string) => (options.held.size === 0 ? text : `HeldOpen(${text})`);
  const getDeclarations = (area: ts.Node, name: string): ts.NamedDeclaration[] => {
    const found: ts.NamedDeclaration[] = [];
    const visit = (node: ts.Node): void => {
      if (
        (isVariableDeclaration(node) ||
          isParameter(node) ||
          isBindingElement(node) ||
          isFunctionDeclaration(node) ||
          isFunctionExpression(node) ||
          isClassLike(node)) &&
        node.name !== undefined &&
        isIdentifier(node.name) &&
        node.name.text === name
      ) {
        found.push(node);
      }
      forEachChild(node, visit);
    };
    visit(area);
    return found;
  };
  const getOuterFunction = (node: ts.Node) => {
    let outer: ts.Node | undefined;
    for (let inner: ts.Node | undefined = node; inner !== undefined; inner = inner.parent) {
      if (isFunctionLike(inner)) outer = inner;
    }
    return outer;
  };
  const isContained = (node: ts.Node, area: ts.Node) =>
    node.pos >= area.pos && node.end <= area.end;

  const isSelfContained = (functionNode: FunctionNode, outer: ts.Node) => {
    const topLevel = units.getUnit(functionNode).topLevel;
    const isHidden = (node: ts.Node): boolean =>
      (isIdentifier(node) &&
        topLevel.has(node.text) &&
        getDeclarations(outer, node.text).some(
          (declaration) => !isContained(declaration, functionNode),
        )) ||
      (forEachChild(node, isHidden) ?? false);
    return !isHidden(functionNode);
  };

  const isHoisted = (node: ts.Node, block: ts.Node) => {
    for (let inner = node; inner !== block; inner = inner.parent) {
      if (isFunctionDeclaration(inner)) return true;
    }
    return false;
  };

  const findLocalFunction = (node: ts.Identifier): FunctionNode | undefined => {
    const outer = getOuterFunction(node);
    if (outer === undefined || units.getUnit(node).topLevel.has(node.text)) return undefined;
    const found = getDeclarations(outer, node.text);
    const declaration = found[0];
    if (found.length !== 1 || isAssignedIn(outer, node.text)) return undefined;
    if (isFunctionDeclaration(declaration)) {
      return declaration !== outer &&
        isBlock(declaration.parent) &&
        isContained(node, declaration.parent) &&
        isSelfContained(declaration, outer)
        ? declaration
        : undefined;
    }
    if (!isVariableDeclaration(declaration)) return undefined;
    const initializer = declaration.initializer;
    const block = declaration.parent.parent.parent;
    return initializer !== undefined &&
      (isArrowFunction(initializer) ||
        (isFunctionExpression(initializer) && initializer.name === undefined)) &&
      (declaration.parent.flags & NF.BlockScoped) === NF.Const &&
      isBlock(block) &&
      isContained(node, block) &&
      node.pos >= declaration.pos &&
      !isHoisted(node, block) &&
      isSelfContained(initializer, outer)
      ? initializer
      : undefined;
  };

  const isMentioned = (node: ts.Node, name: string): boolean =>
    (isIdentifier(node) && node.text === name && !isNameOnly(node)) ||
    (forEachChild(node, (child) => isMentioned(child, name)) ?? false);

  const getCaptures = (functionNode: FunctionNode): string[] => {
    const outer = getOuterFunction(functionNode);
    if (outer === undefined || outer === functionNode || !isFunctionLike(outer)) return [];
    return outer.parameters.flatMap((parameter) => {
      const name = isIdentifier(parameter.name) ? parameter.name.text : undefined;
      return name !== undefined &&
        isMentioned(functionNode, name) &&
        isDeclaredOnce(outer, name) &&
        !isAssignedIn(outer, name) &&
        !hasOwnChange(outer, name)
        ? [name]
        : [];
    });
  };

  const getCaptured = (callee: Compiled, scope: Scope): string[] | undefined => {
    const captured = callee.captures.flatMap((name) => scope.locals.get(name) ?? []);
    return captured.length === callee.captures.length ? captured : undefined;
  };

  const findFunction = (node: ts.Expression) => {
    const found = isIdentifier(node)
      ? (units.findDeclaration(node) ?? findLocalFunction(node))
      : undefined;
    return found !== undefined &&
      (isFunctionDeclaration(found) || isArrowFunction(found) || isFunctionExpression(found))
      ? found
      : undefined;
  };
  const isReadOnlyParameter = (
    functionNode: FunctionNode,
    index: number,
    visiting = new Set<FunctionNode>(),
  ): boolean => {
    const param = getPassedParameters(functionNode)[index];
    if (param === undefined || !isIdentifier(param.name) || param.dotDotDotToken !== undefined) {
      return false;
    }
    if (functionNode.body === undefined || getPassedParameters(functionNode).some(isDefaulted))
      return false;
    if (visiting.has(functionNode)) return true;
    const inner = new Set([...visiting, functionNode]);
    const name = param.name.text;
    let isReadOnly = true;
    const visit = (node: ts.Node, flags: { isNested: boolean }) => {
      if (!isReadOnly) return;
      if (isIdentifier(node) && node.text === "arguments") isReadOnly = false;
      const declared =
        isVariableDeclaration(node) ||
        isParameter(node) ||
        isFunctionDeclaration(node) ||
        isBindingElement(node)
          ? node.name
          : undefined;
      const isRedeclared =
        declared !== undefined &&
        node !== param &&
        (!isIdentifier(declared) || declared.text === name);
      if (isRedeclared) isReadOnly = false;
      if (isIdentifier(node) && node.text === name && node !== param.name && !isNameOnly(node)) {
        if (flags.isNested || !isReadUse(node, inner)) isReadOnly = false;
      }
      forEachChild(node, (child) =>
        visit(child, {
          isNested:
            flags.isNested ||
            isArrowFunction(child) ||
            isFunctionExpression(child) ||
            isFunctionDeclaration(child),
        }),
      );
    };
    visit(functionNode.body, { isNested: false });
    return isReadOnly;
  };
  const isDefaulted = (parameter: ts.ParameterDeclaration) => parameter.initializer !== undefined;
  const getParameterName = (parameter: ts.ParameterDeclaration) =>
    isIdentifier(parameter.name) ? parameter.name.text : `{${parameter.pos}`;
  const isPattern = (parameter: ts.ParameterDeclaration) => !isIdentifier(parameter.name);
  const hasRest = (functionNode: FunctionNode) =>
    getPassedParameters(functionNode).at(-1)?.dotDotDotToken !== undefined;
  const isNameOnly = (node: ts.Identifier) => {
    const parent = node.parent;
    return (
      (isPropertyAccessExpression(parent) && parent.name === node) ||
      (isPropertyAssignment(parent) && parent.name === node) ||
      (isMethodDeclaration(parent) && parent.name === node)
    );
  };
  const getFieldReads = (functionNode: FunctionNode, index: number): string[] | undefined => {
    const param = getPassedParameters(functionNode)[index];
    if (param === undefined || !isIdentifier(param.name)) return undefined;
    const name = param.name.text;
    const fields: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        isPropertyAccessExpression(node) &&
        isIdentifier(node.expression) &&
        node.expression.text === name &&
        isIdentifier(node.name) &&
        !fields.includes(node.name.text)
      ) {
        fields.push(node.name.text);
      }
      forEachChild(node, visit);
    };
    if (functionNode.body !== undefined) visit(functionNode.body);
    return fields.length > 0 ? fields : undefined;
  };
  const isReadUse = (node: ts.Expression, visiting: Set<FunctionNode>): boolean => {
    let current = node;
    for (;;) {
      const parent = current.parent;
      if (
        isParenthesizedExpression(parent) ||
        isAsExpression(parent) ||
        isNonNullExpression(parent) ||
        isSatisfiesExpression(parent)
      ) {
        current = parent;
        continue;
      }
      if (isPropertyAccessExpression(parent) && parent.expression === current) {
        const call = parent.parent;
        if (isCallExpression(call) && call.expression === parent) {
          if (!READING_METHODS.has(parent.name.text)) return false;
          current = call;
          continue;
        }
        current = parent;
        continue;
      }
      if (isElementAccessExpression(parent)) {
        if (parent.argumentExpression === current) return true;
        current = parent;
        continue;
      }
      if (isCallExpression(parent) && parent.expression !== current) {
        const callee = findFunction(parent.expression);
        return (
          callee !== undefined &&
          isReadOnlyParameter(callee, parent.arguments.indexOf(current), visiting)
        );
      }
      if (isBinaryExpression(parent)) {
        const kind = parent.operatorToken.kind;
        if (
          kind === SK.AmpersandAmpersandToken ||
          kind === SK.BarBarToken ||
          kind === SK.QuestionQuestionToken
        ) {
          current = parent;
          continue;
        }
        return READING_OPERATORS.has(kind);
      }
      if (isPrefixUnaryExpression(parent)) {
        return parent.operator !== SK.PlusPlusToken && parent.operator !== SK.MinusMinusToken;
      }
      if (isConditionalExpression(parent)) {
        if (parent.condition === current) return true;
        current = parent;
        continue;
      }
      return (
        (isForOfStatement(parent) && parent.expression === current) ||
        isTypeOfExpression(parent) ||
        ((isIfStatement(parent) || isWhileStatement(parent) || isDoStatement(parent)) &&
          parent.expression === current)
      );
    }
  };
  const constants = new Map<string, string>();
  const getConstant = (text: string) => {
    const known = constants.get(text);
    if (known !== undefined) return known;
    const name = fresh("Constant");
    constants.set(text, name);
    definitions.push(`${name} == ${text}`);
    return name;
  };
  const isConstant = (text: string) => [...constants.values()].includes(text);

  const getUnitsText = (text: string) =>
    isTlaString(text)
      ? `StringUnits("${Array.from({ length: text.length }, (_value, index) => CHARACTERS.get(text.charCodeAt(index)) ?? "").join("")}")`
      : getUnitsOf(text);

  const getKey = (text: string) => getConstant(getUnitsText(text));

  const getPattern = (node: ts.Expression, scope: Scope) => {
    const literal =
      isIdentifier(node) && !scope.locals.has(node.text) ? units.findDeclaration(node) : node;
    if (literal === undefined || !ts.isRegularExpressionLiteral(literal)) return undefined;
    const end = literal.text.lastIndexOf("/");
    const flags = literal.text.slice(end + 1);
    return /[gvy]/.test(flags)
      ? undefined
      : getConstant(
          `LPattern(${getUnitsText(literal.text.slice(1, end))}, ${getUnitsText(flags)})`,
        );
  };

  const getInheritedNames = () => getConstant("LInheritedNames(ModelRun)");

  const readKey = (object: string, key: string) =>
    `LRead(${openHeld(object)}, ${key}, ${getInheritedNames()})`;

  const readName = (object: string, name: string) =>
    name === "length" || name === "size"
      ? `LGet(${openHeld(object)}, ${getKey(name)})`
      : readKey(object, getConstant(`Str(${getKey(name)})`));

  const bindName = (
    target: ts.BindingName,
    value: string,
    flags: { isHeld: boolean },
    scope: Scope,
  ): Bound | undefined => {
    if (isIdentifier(target)) {
      return { lines: [], names: [], locals: new Map([[target.text, value]]), fresh: new Set() };
    }
    if (target.elements.length === 0) return undefined;
    const bound: Bound = { lines: [], names: [], locals: new Map(), fresh: new Set() };
    for (const [index, element] of target.elements.entries()) {
      if (isOmittedExpression(element)) continue;
      const inner = { ...scope, locals: new Map([...scope.locals, ...bound.locals]) };
      if (element.dotDotDotToken !== undefined) {
        const rest = isIdentifier(element.name) ? bindRest(target, index, value, inner) : undefined;
        if (rest === undefined || !isIdentifier(element.name)) return undefined;
        const name = fresh("l");
        bound.lines.push(`${name} == ${rest}`);
        bound.names.push(name);
        bound.locals.set(element.name.text, name);
        bound.fresh.add(name);
        continue;
      }
      const property = isArrayBindingPattern(target)
        ? undefined
        : getPropertyKey(element.propertyName ?? element.name, inner);
      if (!isArrayBindingPattern(target) && property === undefined) return undefined;
      const read =
        property === undefined
          ? `LElement(${openHeld(value)}, ${index + 1})`
          : typeof property === "string"
            ? readName(value, property)
            : readKey(value, property.text);
      const fallback =
        element.initializer === undefined
          ? undefined
          : compileArguments([element.initializer], inner, { isOwned: true })?.[0];
      if (element.initializer !== undefined && fallback === undefined) return undefined;
      const name = fresh("l");
      const given = flags.isHeld || !isIdentifier(element.name) ? read : `LOwn(${read})`;
      const missing = fresh("c");
      bound.lines.push(
        `${name} == ${
          fallback === undefined
            ? given
            : `(LET ${missing} == ${given} IN IF ${missing}.type = "undefined" THEN ${fallback} ELSE ${missing})`
        }`,
      );
      bound.names.push(name);
      const nested = bindName(element.name, name, { isHeld: flags.isHeld }, inner);
      if (nested === undefined) return undefined;
      bound.lines.push(...nested.lines);
      bound.names.push(...nested.names);
      for (const [text, local] of nested.locals) bound.locals.set(text, local);
    }
    return bound;
  };

  const getPropertyKey = (name: ts.PropertyName | ts.BindingName, scope: Scope) =>
    isIdentifier(name) || isStringLiteral(name)
      ? name.text
      : isComputedPropertyName(name)
        ? compileExpression(name.expression, scope)
        : undefined;

  const bindRest = (
    target: ts.ObjectBindingPattern | ts.ArrayBindingPattern,
    index: number,
    value: string,
    scope: Scope,
  ): string | undefined => {
    if (isArrayBindingPattern(target)) {
      const rest = target.elements[index];
      const isMoved =
        !isOmittedExpression(rest) && isIdentifier(rest.name) && isRestMoved(rest.name, scope);
      return `${isMoved ? "LMovedElements" : "LRestElements"}(${openHeld(value)}, ${index + 1})`;
    }
    const keys = target.elements
      .slice(0, index)
      .map((element) => getPropertyKey(element.propertyName ?? element.name, scope));
    if (keys.includes(undefined)) return undefined;
    const texts = keys.map((key) =>
      typeof key === "string" ? getConstant(`Str(${getKey(key)})`) : (key?.text ?? ""),
    );
    return `LRestProperties(${openHeld(value)}, <<${texts.join(", ")}>>)`;
  };

  const openBound = (bound: Bound, body: string) =>
    bound.lines.length === 0
      ? body
      : `(LET ${bound.lines.join("\n      ")}\n  IN IF ${bound.names.map((name) => `${name}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE\n  ${body})`;

  const getBoundName = (target: ts.BindingName, name: string): ts.Identifier | undefined => {
    if (isIdentifier(target)) return target.text === name ? target : undefined;
    for (const element of target.elements) {
      const found = isOmittedExpression(element) ? undefined : getBoundName(element.name, name);
      if (found !== undefined) return found;
    }
    return undefined;
  };

  const getBoundNames = (target: ts.BindingName): string[] =>
    isIdentifier(target)
      ? [target.text]
      : target.elements.flatMap((element) =>
          isOmittedExpression(element) ? [] : getBoundNames(element.name),
        );

  const getCalleeNode = (node: ts.Expression, scope: Scope) =>
    isIdentifier(node) && !scope.locals.has(node.text) ? findFunction(node) : undefined;

  const getCallee = (node: ts.Expression, scope: Scope) => {
    const functionNode = getCalleeNode(node, scope);
    return functionNode === undefined ? undefined : compileFunction(functionNode);
  };

  const compileAnyFunction = (functionNode: FunctionNode) =>
    compileFunction(functionNode) ?? endings.get(functionNode);

  const getRunCallee = (node: ts.Expression, scope: Scope) => {
    const functionNode = getCalleeNode(node, scope);
    return functionNode === undefined
      ? undefined
      : scope.onEnd === undefined
        ? compileFunction(functionNode)
        : compileAnyFunction(functionNode);
  };

  const getOwned = (value: Value, scope: Scope) =>
    value.isFresh || scope.isBorrowed === true
      ? value.text
      : `${value.isFlat === true ? "LFlat" : value.isCopy === true ? "LCopied" : "LOwn"}(${value.text})`;

  const getMove = (node: ts.Expression, scope: Scope) => {
    const isLocal = isIdentifier(node) && scope.locals.has(node.text);
    if (isLocal && !isMovedOnce(node, scope.body)) return undefined;
    const findMove = createMoves({
      getPath: getNamedPath,
      isStateName: (name) => isBinding(name, scope),
      isModuleConstant: (name) => {
        const constant = units.findDeclaration(name);
        return (
          constant !== undefined && (isFunctionDeclaration(constant) || !isPrimitive(constant))
        );
      },
      isGlobal: (name) => isRealmGlobal(name, scope),
    });
    return findMove(node, isLocal);
  };

  const getMovedValue = (node: ts.Expression, value: Value, scope: Scope): Value => {
    if (value.isFresh || scope.isBorrowed === true || scope.taken !== undefined) return value;
    const move = getMove(node, scope);
    return move === "whole"
      ? { ...value, isFresh: true }
      : move === "flat"
        ? { ...value, isFlat: true }
        : value;
  };

  const isMovedOnce = (node: ts.Identifier, body: ts.Node) => {
    const declaration = getDeclarations(body, node.text).at(0)?.name;
    return (
      declaration !== undefined &&
      isIdentifier(declaration) &&
      isDeclaredOnce(body, node.text) &&
      isOnlyRead(body, declaration, (other) => other === node) &&
      !isContentChangedIn(body, body, node.text) &&
      !isAssignedIn(body, node.text)
    );
  };

  const isRestMoved = (rest: ts.Identifier, scope: Scope) => {
    const inner = { ...scope, locals: new Map([...scope.locals, [rest.text, rest.text]]) };
    const isMoved = (node: ts.Node): boolean =>
      (isIdentifier(node) && node.text === rest.text && getMove(node, inner) === "whole") ||
      (forEachChild(node, isMoved) ?? false);
    return isMoved(scope.body);
  };

  const compileBorrowed = (node: ts.Expression, scope: Scope): Value | undefined => {
    const value = compileExpression(node, { ...scope, isBorrowed: true });
    return (
      value && { text: value.text, isFresh: false, isCopy: value.isFresh || value.isCopy === true }
    );
  };

  const compileSource = (node: ts.Expression, scope: Scope): Value | undefined => {
    const value = compileExpression(node, scope);
    return value?.isFresh === true ? value : compileBorrowed(node, scope);
  };

  const isMemberRead = (node: ts.Expression): boolean => {
    let current = node;
    for (;;) {
      const parent = current.parent;
      if (isParenthesizedExpression(parent) || isNonNullExpression(parent)) {
        current = parent;
        continue;
      }
      if (isElementAccessExpression(parent)) return parent.expression === current;
      if (!isPropertyAccessExpression(parent)) return false;
      const call = parent.parent;
      if (
        !isCallExpression(call) ||
        call.expression !== parent ||
        PRIMITIVE_METHODS.has(parent.name.text)
      )
        return true;
      if (!READING_METHODS.has(parent.name.text)) return false;
      current = call;
    }
  };

  const isOnlyRead = (
    body: ts.Node,
    declaration: ts.Identifier,
    isIgnored = (_node: ts.Node) => false,
  ) => {
    const isStored = (node: ts.Node): boolean =>
      (isIdentifier(node) &&
        !isIgnored(node) &&
        node !== declaration &&
        node.text === declaration.text &&
        !isNameOnly(node) &&
        !isMemberRead(node) &&
        !isReadUse(node, new Set())) ||
      (forEachChild(node, isStored) ?? false);
    return !isStored(body);
  };

  const compileArguments = (
    args: readonly ts.Expression[],
    scope: Scope,
    flags: { isOwned: boolean },
  ): string[] | undefined => {
    const values = args.map((argument) => compileExpression(argument, scope));
    return values.some((value) => value === undefined)
      ? undefined
      : values.map((value, index) =>
          flags.isOwned && value !== undefined
            ? getOwned(getMovedValue(args[index], value, scope), scope)
            : (value?.text ?? ""),
        );
  };

  const isPlainCallback = (node: ts.ArrowFunction, arity: number) =>
    node.parameters.length <= arity &&
    node.parameters.every(
      (parameter) => parameter.initializer === undefined && parameter.dotDotDotToken === undefined,
    ) &&
    (ts.getModifiers(node) ?? []).length === 0;

  const openCallback = (
    node: ts.Expression,
    scope: Scope,
    arity: number,
  ): OpenCallback | undefined => {
    if (!isArrowFunction(node) || !isPlainCallback(node, arity)) return undefined;
    const params = Array.from({ length: arity }, () => fresh("p"));
    const bound: Bound = { lines: [], names: [], locals: new Map(), fresh: new Set() };
    for (const [index, parameter] of node.parameters.entries()) {
      const given = bindName(
        parameter.name,
        params[index],
        { isHeld: true },
        {
          ...scope,
          locals: new Map([...scope.locals, ...bound.locals]),
        },
      );
      if (given === undefined) return undefined;
      bound.lines.push(...given.lines);
      bound.names.push(...given.names);
      for (const [text, local] of given.locals) bound.locals.set(text, local);
    }
    const inner = {
      ...scope,
      locals: new Map([...scope.locals, ...bound.locals]),
      assignable: undefined,
      owned: undefined,
      movable: undefined,
      exits: undefined,
      onThrow: undefined,
      onEnd: undefined,
      labels: undefined,
      isInCallback: undefined,
      fresh: new Set<string>(),
      params: undefined,
    };
    return { params, inner, bound };
  };

  const compileCallback = (
    node: ts.Expression | undefined,
    scope: Scope,
    flags: { isOwned: boolean },
    arity = 2,
    accumulator?: string,
  ): Value | undefined => {
    if (node !== undefined && isIdentifier(node)) {
      const callee = getCallee(node, scope);
      const functionNode = getCalleeNode(node, scope);
      if (
        callee === undefined ||
        functionNode === undefined ||
        !callee.isPure ||
        hasRest(functionNode) ||
        getPassedParameters(functionNode).length > arity
      ) {
        return undefined;
      }
      const captured = getCaptured(callee, scope);
      if (captured === undefined) return undefined;
      const params = Array.from({ length: arity }, () => fresh("p"));
      const call = `LValue(${callee.operator}(${[scope.m, scope.w, ...params.slice(0, getPassedParameters(functionNode).length), ...captured].join(", ")}))`;
      return {
        text: `LAMBDA ${params.join(", ")} : ${flags.isOwned ? getOwned({ ...callee, text: call }, scope) : call}`,
        isFresh: callee.isFresh,
      };
    }
    const callback = node === undefined ? undefined : openCallback(node, scope, arity);
    if (callback === undefined || node === undefined || !isArrowFunction(node)) return undefined;
    const state: FunctionState = {
      isPure: true,
      isFresh: true,
      isCopy: true,
      loops: [],
      changed: [],
    };
    const held = accumulator === undefined ? undefined : new Set([accumulator]);
    const inner = { ...callback.inner, assignable: held, owned: held };
    const body = isBlock(node.body)
      ? (() => {
          const text = compileStatements(
            node.body.statements,
            inner,
            (mName, wName) => result(mName, wName, "Undefined"),
            state,
          );
          return text === undefined
            ? undefined
            : { text: `LValue(${text})`, isFresh: state.isFresh };
        })()
      : compileExpression(node.body, inner);
    return body === undefined || !state.isPure || state.loops.length > 0
      ? undefined
      : {
          text: `LAMBDA ${callback.params.join(", ")} : ${openBound(callback.bound, flags.isOwned ? getOwned(body, scope) : body.text)}`,
          isFresh: body.isFresh,
        };
  };

  const isRealmGlobal = (name: string, scope: Scope) =>
    !scope.locals.has(name) &&
    !units.getUnit(scope.body).declared.has(name) &&
    getDeclarations(getOuterFunction(scope.body) ?? scope.body, name).length === 0;

  const isConsoleWrite = (node: ts.Expression, scope: Scope): node is ts.CallExpression =>
    isCallExpression(node) &&
    node.questionDotToken === undefined &&
    isPropertyAccessExpression(node.expression) &&
    node.expression.questionDotToken === undefined &&
    isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "console" &&
    CONSOLE_WRITES.has(node.expression.name.text) &&
    isRealmGlobal("console", scope);

  const compileIterator = (node: ts.Expression, scope: Scope): Value | undefined => {
    if (
      !isCallExpression(node) ||
      node.questionDotToken !== undefined ||
      !isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken !== undefined ||
      !isIdentifier(node.expression.name)
    ) {
      return undefined;
    }
    const method = node.expression.name.text;
    if ((method === "values" || method === "keys") && node.arguments.length === 0) {
      const receiver = compileExpression(node.expression.expression, scope);
      return receiver === undefined
        ? undefined
        : {
            text: `${method === "values" ? "LValues" : "LKeys"}(${openHeld(receiver.text)})`,
            isFresh: false,
          };
    }
    if ((method !== "filter" && method !== "map") || node.arguments.length !== 1) return undefined;
    const iterator = compileIterator(node.expression.expression, scope);
    const callback = compileCallback(node.arguments[0], scope, { isOwned: method === "map" });
    return iterator === undefined || callback === undefined
      ? undefined
      : {
          text: `${method === "map" ? "LMap" : "LFilter"}(${iterator.text}, ${callback.text})`,
          isFresh: false,
        };
  };

  const passArguments = (
    args: readonly string[],
    call: (passed: readonly string[]) => string,
  ): string => {
    const lines: string[] = [];
    const bails: string[] = [];
    const passed = args.map((text) => {
      if (UNFAILING_ARGUMENT.test(text)) return text;
      const name = fresh("a");
      lines.push(`${name} == ${text}`);
      bails.push(`${name}.type = "bail"`);
      return name;
    });
    return lines.length === 0
      ? call(passed)
      : `(LET ${lines.join("\n      ")}\n  IN IF ${bails.join(" \\/ ")} THEN LBail ELSE ${call(passed)})`;
  };

  const compileTwinCall = (
    node: ts.CallExpression,
    functionNode: FunctionNode,
    callee: Compiled,
    padded: string[],
    scope: Scope,
  ): Value | undefined => {
    const twin = getTwin(functionNode);
    if (twin === undefined) return undefined;
    const lets: string[] = [];
    const bails: string[] = [];
    const twinArgs: string[] = [];
    for (let index = 0; index < getPassedParameters(functionNode).length; index++) {
      const read = twin.fields[index];
      const argument = node.arguments[index];
      if (read === undefined) {
        twinArgs.push(padded[index]);
        continue;
      }
      if (argument === undefined || !isObjectLiteralExpression(argument)) return undefined;
      const locals = new Map<string, string>();
      for (const property of argument.properties) {
        const isPlain =
          isPropertyAssignment(property) ||
          (isShorthandPropertyAssignment(property) &&
            property.objectAssignmentInitializer === undefined);
        const key =
          isPlain && (isIdentifier(property.name) || isStringLiteral(property.name))
            ? property.name.text
            : undefined;
        if (key === undefined || key === "__proto__" || isIndexKey(key)) return undefined;
        const value = isPropertyAssignment(property)
          ? compileExpression(property.initializer, scope)
          : isShorthandPropertyAssignment(property)
            ? compileExpression(property.name, scope)
            : undefined;
        if (value === undefined) return undefined;
        const local = fresh("f");
        lets.push(`LET ${local} == ${value.text} IN`);
        bails.push(`${local}.type = "bail"`);
        locals.set(key, local);
      }
      const fields = read.map((field) => locals.get(field));
      if (fields.some((field) => field === undefined)) return undefined;
      twinArgs.push(...fields.map((field) => field ?? ""));
    }
    return {
      text: `(${lets.join(" ")} IF ${bails.join(" \\/ ")} THEN LBail ELSE ${passArguments(twinArgs, (passed) => `LValue(${twin.operator}(${[scope.m, scope.w, ...passed].join(", ")}))`)})`,
      isFresh: callee.isFresh && twin.isFresh,
    };
  };

  const compileConcat = (
    receiver: string,
    args: readonly ts.Expression[],
    scope: Scope,
  ): Value | undefined => {
    const values = args.map((argument) => compileExpression(argument, scope));
    if (args.some(isSpreadElement) || values.some((value) => value === undefined)) return undefined;
    const parts = values.map((value) =>
      value === undefined
        ? ""
        : `LConcatPart(${openHeld(value.isFresh || scope.isBorrowed === true ? value.text : `LCopied(${value.text})`)})`,
    );
    return {
      text: `LArray(${[`LArrayElems(${openHeld(receiver)})`, ...parts].join(" \\o ")})`,
      isFresh: true,
    };
  };

  const getNumberFunction = (callee: ts.Expression, scope: Scope) => {
    if (isIdentifier(callee)) {
      return NUMBER_FUNCTIONS.has(callee.text) && isRealmGlobal(callee.text, scope)
        ? { operator: "LNumberFunction", name: callee.text }
        : undefined;
    }
    if (
      !isPropertyAccessExpression(callee) ||
      callee.questionDotToken !== undefined ||
      !isIdentifier(callee.expression) ||
      callee.expression.text !== "Number" ||
      !isRealmGlobal("Number", scope)
    ) {
      return undefined;
    }
    const name = callee.name.text;
    return NUMBER_TESTS.has(name)
      ? { operator: "LNumberTest", name }
      : NUMBER_FUNCTIONS.has(name)
        ? { operator: "LNumberFunction", name }
        : undefined;
  };

  const isObjectMethod = (node: ts.CallExpression, method: string, scope: Scope) =>
    node.questionDotToken === undefined &&
    isPropertyAccessExpression(node.expression) &&
    node.expression.questionDotToken === undefined &&
    isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "Object" &&
    node.expression.name.text === method &&
    isRealmGlobal("Object", scope);

  const compileAssigned = (
    target: string,
    sources: readonly ts.Expression[],
    scope: Scope,
  ): string | undefined => {
    let text = target;
    for (const source of sources) {
      const value = compileExpression(source, scope);
      if (value === undefined) return undefined;
      const isOwned = value.isFresh || scope.isBorrowed === true;
      text = `LAssigned(${text}, ${openHeld(value.text)}, ${isOwned ? "TRUE" : "FALSE"})`;
    }
    return text;
  };

  const compileOrdering = (
    method: string,
    args: readonly ts.Expression[],
    scope: Scope,
  ): ((list: string) => string) | undefined => {
    if (method === "reverse") {
      return args.length === 0 ? (list) => `LMethod(${list}, "reverse", <<>>).v` : undefined;
    }
    if (args.length > 1) return undefined;
    const order = args.length === 0 ? "string" : getComparatorOrder(args[0]);
    if (order !== undefined) return (list) => `LSort(${list}, "${order}")`;
    const comparator = compileCallback(args[0], scope, { isOwned: false });
    return comparator && ((list) => `LSortBy(${list}, ${comparator.text})`);
  };

  const compileCall = (node: ts.CallExpression, scope: Scope): Value | undefined => {
    const callee = getCallee(node.expression, scope);
    if (callee !== undefined) {
      const functionNode = getCalleeNode(node.expression, scope);
      const values = node.arguments.map((argument, index) =>
        isObjectLiteralExpression(argument) &&
        functionNode !== undefined &&
        isReadOnlyParameter(functionNode, index)
          ? compileObjectLiteral(argument, scope, { isArgument: true })
          : compileBorrowed(argument, scope),
      );
      const args = values.some((value) => value === undefined)
        ? undefined
        : values.map((value) => value?.text ?? "");
      if (!callee.isPure || args === undefined || functionNode === undefined) return undefined;
      const captured = getCaptured(callee, scope);
      const isRest = hasRest(functionNode);
      const count = getPassedParameters(functionNode).length - (isRest ? 1 : 0);
      if ((args.length > count && !isRest) || captured === undefined) return undefined;
      const padded = [
        ...args.slice(0, count),
        ...getPassedParameters(functionNode)
          .slice(args.length, count)
          .map(() => "Undefined"),
        ...(isRest ? [`LArray(<<${args.slice(count).join(", ")}>>)`] : []),
      ];
      return (
        compileTwinCall(node, functionNode, callee, padded, scope) ?? {
          text: passArguments(
            padded,
            (passed) =>
              `LValue(${callee.operator}(${[scope.m, scope.w, ...passed, ...captured].join(", ")}))`,
          ),
          isFresh: callee.isFresh,
          isCopy: callee.isCopy,
        }
      );
    }
    const source = node.arguments[0];
    if (
      source !== undefined &&
      isObjectMethod(node, "assign", scope) &&
      isObjectLiteralExpression(source)
    ) {
      const target = compileObjectLiteral(source, scope, { isArgument: false });
      const text = target && compileAssigned(target.text, node.arguments.slice(1), scope);
      return text === undefined ? undefined : { text, isFresh: true };
    }
    if (isObjectMethod(node, "hasOwn", scope) && node.arguments.length === 2) {
      const object = compileBorrowed(source, scope);
      const key = compileExpression(node.arguments[1], scope);
      return (
        object && key && { text: `LHasOwn(${openHeld(object.text)}, ${key.text})`, isFresh: true }
      );
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      node.expression.questionDotToken === undefined &&
      node.expression.name.text === "split" &&
      node.arguments.length === 1
    ) {
      const text = compileExpression(node.expression.expression, scope);
      const separator = compileExpression(source, scope);
      return (
        text && separator && { text: `LSplit(${text.text}, ${separator.text})`, isFresh: true }
      );
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "test" &&
      node.arguments.length === 1
    ) {
      const pattern = getPattern(node.expression.expression, scope);
      const text = pattern === undefined ? undefined : compileBorrowed(source, scope);
      return text && { text: `LTest(${pattern}, ${text.text})`, isFresh: true };
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Array" &&
      isRealmGlobal("Array", scope) &&
      node.expression.name.text === "from" &&
      node.arguments.length === 2 &&
      source !== undefined &&
      isObjectLiteralExpression(source) &&
      source.properties.length === 1 &&
      isPropertyAssignment(source.properties[0]) &&
      isIdentifier(source.properties[0].name) &&
      source.properties[0].name.text === "length"
    ) {
      const length = compileExpression(source.properties[0].initializer, scope);
      const callback = compileCallback(node.arguments[1], scope, { isOwned: true });
      return length === undefined || callback === undefined
        ? undefined
        : { text: `LFrom(${length.text}, ${callback.text})`, isFresh: true };
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Math" &&
      isRealmGlobal("Math", scope) &&
      MATH_FUNCTIONS.has(node.expression.name.text) &&
      node.arguments.length === 1
    ) {
      const args = compileArguments(node.arguments, scope, { isOwned: false });
      return args === undefined
        ? undefined
        : { text: `LMath("${node.expression.name.text}", ${args[0]})`, isFresh: false };
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Math" &&
      isRealmGlobal("Math", scope) &&
      (node.expression.name.text === "min" || node.expression.name.text === "max")
    ) {
      const parts = node.arguments.map((argument) => {
        const value = compileBorrowed(
          isSpreadElement(argument) ? argument.expression : argument,
          scope,
        );
        return (
          value &&
          (isSpreadElement(argument) ? `LArrayElems(${openHeld(value.text)})` : `<<${value.text}>>`)
        );
      });
      return parts.length === 0 || parts.some((part) => part === undefined)
        ? undefined
        : {
            text: `LExtreme("${node.expression.name.text}", ${parts.join(" \\o ")})`,
            isFresh: true,
          };
    }
    const convert =
      isIdentifier(node.expression) && isRealmGlobal(node.expression.text, scope)
        ? CONVERSIONS.get(node.expression.text)
        : undefined;
    if (convert !== undefined && node.arguments.length === 1) {
      if (options.held.size > 0 && convert === CONVERSIONS.get("structuredClone")) return undefined;
      const value = compileBorrowed(node.arguments[0], scope);
      return value && { text: convert(value.text), isFresh: true };
    }
    const numberFunction = getNumberFunction(node.expression, scope);
    if (numberFunction !== undefined) {
      const args = compileArguments(node.arguments, scope, { isOwned: false });
      return (
        args && {
          text: `${numberFunction.operator}(ModelRun, "${numberFunction.name}", <<${args.join(", ")}>>)`,
          isFresh: true,
        }
      );
    }
    const objectFunction =
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Object" &&
      isRealmGlobal("Object", scope)
        ? OBJECT_FUNCTIONS.get(node.expression.name.text)
        : undefined;
    if (objectFunction !== undefined && node.arguments.length === 1) {
      const object = compileBorrowed(node.arguments[0], scope);
      return object === undefined
        ? undefined
        : {
            text: `${objectFunction.operator}(${openHeld(object.text)})`,
            isFresh: objectFunction.isFresh,
            isCopy: true,
          };
    }
    if (isPropertyAccessExpression(node.expression) && isIdentifier(node.expression.name)) {
      const method = node.expression.name.text;
      if (SET_METHODS.has(method) && node.arguments.length === 1) {
        const receiver = compileExpression(node.expression.expression, scope);
        const other = compileExpression(node.arguments[0], scope);
        return receiver === undefined || other === undefined
          ? undefined
          : {
              text: `LSetMethod(${receiver.text}, "${method}", ${other.text})`,
              isFresh: SET_MAKERS.has(method),
            };
      }
      const iterating = CALLBACK_METHODS.get(method);
      if (iterating !== undefined || method === "slice") {
        const iterator = compileIterator(node.expression.expression, scope);
        if (iterator !== undefined && (method === "filter" || method === "map")) return undefined;
        const isKeeping = KEEPING_METHODS.has(method);
        const receiver =
          iterator ??
          (isKeeping
            ? compileSource(node.expression.expression, scope)
            : compileBorrowed(node.expression.expression, scope));
        if (receiver === undefined || (iterator !== undefined && method === "slice")) {
          return undefined;
        }
        if (method === "slice") {
          const args = compileArguments(node.arguments, scope, { isOwned: false });
          return args === undefined || args.length > 2
            ? undefined
            : {
                text: `LSlice(${openHeld(receiver.text)}, ${args[0] ?? "Undefined"}, ${args[1] ?? "Undefined"})`,
                isFresh: receiver.isFresh,
                isCopy: true,
              };
        }
        const callback =
          node.arguments.length === 1
            ? compileCallback(node.arguments[0], scope, { isOwned: method === "map" })
            : undefined;
        return callback === undefined || iterating === undefined
          ? undefined
          : {
              text: `${iterating}(${openHeld(receiver.text)}, ${callback.text})`,
              isFresh: method === "map" || (isKeeping && receiver.isFresh),
              isCopy: isKeeping,
              index:
                method === "find"
                  ? `LFindIndex(${openHeld(receiver.text)}, ${callback.text})`
                  : undefined,
            };
      }
      if (method === "reduce") {
        if (!options.isLoopNative) return undefined;
        const receiver =
          compileIterator(node.expression.expression, scope) ??
          compileBorrowed(node.expression.expression, scope);
        const start = node.arguments[1];
        const first = start && compileExpression(start, scope);
        const accumulator = first && getFilledAccumulator(node.arguments[0], first, scope);
        const callback = compileCallback(
          node.arguments[0],
          scope,
          { isOwned: false },
          3,
          accumulator,
        );
        if (receiver === undefined || callback === undefined || node.arguments.length > 2) {
          return undefined;
        }
        if (start === undefined) {
          return {
            text: `LReduceElements(${openHeld(receiver.text)}, ${callback.text})`,
            isFresh: false,
          };
        }
        return first === undefined
          ? undefined
          : {
              text: `LReduce(${openHeld(receiver.text)}, ${first.text}, ${callback.text})`,
              isFresh: first.isFresh && callback.isFresh,
            };
      }
      if (method === "concat") {
        const receiver = compileExpression(node.expression.expression, scope);
        return receiver === undefined
          ? undefined
          : compileConcat(
              receiver.isFresh || scope.isBorrowed === true
                ? receiver.text
                : `LCopied(${receiver.text})`,
              node.arguments,
              scope,
            );
      }
      const copied = ORDERED_COPIES.get(method);
      if (copied !== undefined || ORDERING_METHODS.has(method)) {
        const receiver = compileSource(node.expression.expression, scope);
        if (
          receiver === undefined ||
          (copied === undefined && !receiver.isFresh && receiver.isCopy !== true)
        ) {
          return undefined;
        }
        const order = compileOrdering(copied ?? method, node.arguments, scope);
        return (
          order && {
            text: order(copied === undefined ? receiver.text : openHeld(receiver.text)),
            isFresh: receiver.isFresh,
            isCopy: true,
          }
        );
      }
      if (method === "with") {
        const receiver = compileExpression(node.expression.expression, scope);
        const args = compileArguments(node.arguments, scope, { isOwned: false });
        return receiver === undefined || args?.length !== 2
          ? undefined
          : { text: `LWith(${openHeld(receiver.text)}, ${args[0]}, ${args[1]})`, isFresh: true };
      }
      if (method === "flatMap") {
        const receiver = compileBorrowed(node.expression.expression, scope);
        const callback =
          node.arguments.length === 1
            ? compileCallback(node.arguments[0], scope, { isOwned: true })
            : undefined;
        return receiver === undefined || callback === undefined || options.held.size > 0
          ? undefined
          : { text: `LFlatMap(${receiver.text}, ${callback.text})`, isFresh: true };
      }
      if (!TEXT_METHODS.has(method) && (!METHODS.has(method) || MUTATORS.has(method))) {
        return undefined;
      }
      const receiver = compileBorrowed(node.expression.expression, scope);
      const args = compileArguments(node.arguments, scope, { isOwned: false });
      if (receiver === undefined || args === undefined) return undefined;
      if (TEXT_METHODS.has(method)) {
        return {
          text: `LText(ModelRun, ${receiver.text}, "${method}", <<${args.join(", ")}>>)`,
          isFresh: true,
        };
      }
      return {
        text: `LMethod(${openHeld(receiver.text)}, "${method}", <<${args.join(", ")}>>).v`,
        isFresh: false,
        index:
          method === "at"
            ? `LAtIndex(${openHeld(receiver.text)}, ${args[0] ?? "Undefined"})`
            : method === "get"
              ? `LEntryKey(${args[0] ?? "Undefined"})`
              : undefined,
      };
    }
    return undefined;
  };

  const getReplacedNames = (properties: readonly ts.ObjectLiteralElementLike[]) => {
    const names = properties.flatMap((property) =>
      (isPropertyAssignment(property) || isShorthandPropertyAssignment(property)) &&
      (isIdentifier(property.name) || isStringLiteral(property.name))
        ? [getKey(property.name.text)]
        : [],
    );
    return names.length === 0 ? "{}" : getConstant(`{${names.join(", ")}}`);
  };

  const getPlainNames = (node: ts.ObjectLiteralExpression) => {
    const names = node.properties.flatMap((property) =>
      (isPropertyAssignment(property) ||
        (isShorthandPropertyAssignment(property) &&
          property.objectAssignmentInitializer === undefined)) &&
      (isIdentifier(property.name) || isStringLiteral(property.name)) &&
      property.name.text !== "__proto__" &&
      !isIndexKey(property.name.text)
        ? [property.name.text]
        : [],
    );
    return names.length > 0 && new Set(names).size === node.properties.length ? names : undefined;
  };

  const compilePlainLiteral = (
    node: ts.ObjectLiteralExpression,
    names: readonly string[],
    scope: Scope,
    replaced: readonly string[] | undefined,
  ): Value | undefined => {
    const values: string[] = [];
    for (const [index, property] of node.properties.entries()) {
      const moved =
        replaced !== undefined && isPropertyAssignment(property)
          ? compileReplacement(property.initializer, [...replaced, `.${names[index]}`], scope)
          : undefined;
      const value = isPropertyAssignment(property)
        ? property.initializer
        : isShorthandPropertyAssignment(property)
          ? property.name
          : undefined;
      const owned = moved ?? (value && compileArguments([value], scope, { isOwned: true })?.[0]);
      if (owned === undefined) return undefined;
      values.push(owned);
    }
    return names.length !== values.length
      ? undefined
      : {
          text: `LObject(${getConstant(`<<${names.map(getKey).join(", ")}>>`)}, <<${values.join(", ")}>>)`,
          isFresh: true,
        };
  };

  const compileObjectLiteral = (
    node: ts.ObjectLiteralExpression,
    outer: Scope,
    flags: { isArgument: boolean },
    replaced?: readonly string[],
  ): Value | undefined => {
    const isBorrowed = flags.isArgument || outer.isBorrowed === true;
    const scope = { ...outer, isBorrowed };
    const names = getPlainNames(node);
    if (names !== undefined) return compilePlainLiteral(node, names, scope, replaced);
    let text = "LEmptyObject";
    const [first] = node.properties;
    const isReplacing =
      replaced !== undefined &&
      first !== undefined &&
      isSpreadAssignment(first) &&
      isAtPath(first.expression, replaced, scope);
    for (const property of node.properties) {
      if (isSpreadAssignment(property)) {
        const value = compileExpression(property.expression, scope);
        if (value === undefined) return undefined;
        text =
          isReplacing && property === first
            ? `LSpreadOwned(LEmptyObject, ${openHeld(value.text)})`
            : isBorrowed || value.isFresh
              ? `LSpreadOwned(${text}, ${openHeld(value.text)})`
              : `LSpread(${text}, ${openHeld(value.text)}, ${getReplacedNames(node.properties.slice(node.properties.indexOf(property) + 1))})`;
        continue;
      }
      const name = property.name;
      const computed =
        name !== undefined && isComputedPropertyName(name)
          ? compileExpression(name.expression, scope)
          : undefined;
      const key =
        name !== undefined &&
        (isIdentifier(name) || isStringLiteral(name) || isNumericLiteral(name))
          ? name.text
          : undefined;
      if ((key === undefined && computed === undefined) || key === "__proto__") {
        return undefined;
      }
      const put =
        key === undefined
          ? `LPutKey(${text}, ${computed?.text}, `
          : `LPut(${text}, ${getKey(key)}, `;
      const step =
        key !== undefined
          ? `.${key}`
          : name !== undefined && isComputedPropertyName(name)
            ? getComputedStep(name.expression)
            : undefined;
      const replacement =
        replaced !== undefined && step !== undefined && isPropertyAssignment(property)
          ? compileReplacement(property.initializer, [...replaced, step], scope)
          : undefined;
      if (replacement !== undefined) {
        text = `${put}${replacement})`;
        continue;
      }
      const value = isPropertyAssignment(property)
        ? compileExpression(property.initializer, scope)
        : isShorthandPropertyAssignment(property) &&
            property.objectAssignmentInitializer === undefined
          ? compileExpression(property.name, scope)
          : undefined;
      if (value === undefined) return undefined;
      text = `${put}${getOwned(value, scope)})`;
    }
    return { text, isFresh: true };
  };

  const getEntriesReceiver = (node: ts.Expression) =>
    isCallExpression(node) &&
    node.questionDotToken === undefined &&
    node.arguments.length === 0 &&
    isPropertyAccessExpression(node.expression) &&
    node.expression.questionDotToken === undefined &&
    node.expression.name.text === "entries"
      ? node.expression.expression
      : undefined;

  const compileIterable = (node: ts.Expression, scope: Scope): Value | undefined => {
    const receiver = getEntriesReceiver(node);
    if (receiver === undefined) return compileIterator(node, scope) ?? compileSource(node, scope);
    const map = compileSource(receiver, scope);
    return map && { text: `LEntriesOf(${openHeld(map.text)})`, isFresh: map.isFresh };
  };

  const compileMoved = (
    node: ts.Expression,
    replaced: readonly string[],
    scope: Scope,
  ): string | undefined => {
    const receiver = getEntriesReceiver(node);
    if (receiver === undefined) return compileReplacement(node, replaced, scope);
    const map = compileReplacement(receiver, replaced, scope);
    return map === undefined ? undefined : `LEntriesOf(${openHeld(map)})`;
  };

  const getEntriesTaker = (node: ts.Expression, scope: Scope) =>
    isNewExpression(node) &&
    isIdentifier(node.expression) &&
    node.expression.text === "Map" &&
    isRealmGlobal("Map", scope) &&
    (node.arguments ?? []).length <= 1
      ? { operator: "LNewMap", source: node.arguments?.[0] }
      : isCallExpression(node) &&
          node.questionDotToken === undefined &&
          node.arguments.length === 1 &&
          isPropertyAccessExpression(node.expression) &&
          node.expression.questionDotToken === undefined &&
          isIdentifier(node.expression.expression) &&
          node.expression.expression.text === "Object" &&
          node.expression.name.text === "fromEntries" &&
          isRealmGlobal("Object", scope)
        ? { operator: "LFromEntries", source: node.arguments[0] }
        : undefined;

  const compileArrayLiteral = (
    node: ts.ArrayLiteralExpression,
    scope: Scope,
    replaced: readonly string[] | undefined,
  ): Value | undefined => {
    if (node.elements.some(isOmittedExpression)) return undefined;
    const parts: string[] = [];
    let isTaken = false;
    for (const [index, element] of node.elements.entries()) {
      if (isSpreadElement(element)) {
        const source =
          replaced === undefined || isTaken
            ? undefined
            : compileMoved(element.expression, replaced, scope);
        if (source !== undefined) {
          isTaken = true;
          parts.push(`LSpreadElemsOwned(${openHeld(source)})`);
          continue;
        }
        const spread = compileIterable(element.expression, scope);
        if (spread === undefined) return undefined;
        parts.push(
          scope.isBorrowed === true || spread.isFresh
            ? `LSpreadElemsOwned(${openHeld(spread.text)})`
            : `LSpreadElems(${openHeld(spread.text)})`,
        );
      } else if (index === 0 || isSpreadElement(node.elements[index - 1])) {
        const end = node.elements.findIndex(
          (other, otherIndex) => otherIndex > index && isSpreadElement(other),
        );
        const isTuple = index === 0 && end === -1;
        const items: string[] = [];
        for (const plain of node.elements.slice(index, end === -1 ? undefined : end)) {
          const moved: string | undefined =
            replaced === undefined || isTaken || !isTuple || !isMentioned(plain, replaced[0])
              ? undefined
              : compileReplacement(plain, replaced, scope);
          const owned = moved ?? compileArguments([plain], scope, { isOwned: true })?.[0];
          if (owned === undefined) return undefined;
          isTaken ||= moved !== undefined;
          items.push(owned);
        }
        parts.push(`<<${items.join(", ")}>>`);
      }
    }
    return {
      text: `LArray(${parts.length === 0 ? "<<>>" : parts.join(" \\o ")})`,
      isFresh: true,
    };
  };

  const getComputedStep = (key: ts.Expression) => (isIdentifier(key) ? `[${key.text}` : undefined);

  const getStep = (node: ts.Expression) =>
    isPropertyAccessExpression(node) && node.questionDotToken === undefined
      ? `.${node.name.text}`
      : isElementAccessExpression(node) && node.questionDotToken === undefined
        ? getComputedStep(node.argumentExpression)
        : undefined;

  const isAtPath = (node: ts.Expression, path: readonly string[], scope: Scope): boolean => {
    let currentNode = node;
    let currentPath = path;
    for (;;) {
      if (
        isParenthesizedExpression(currentNode) ||
        isAsExpression(currentNode) ||
        isNonNullExpression(currentNode)
      ) {
        currentNode = currentNode.expression;
        continue;
      }
      if (currentPath.length === 1) {
        return (
          isIdentifier(currentNode) &&
          currentNode.text === currentPath[0] &&
          (isBinding(currentNode, scope) ||
            scope.movable === currentNode.text ||
            isHolding(currentNode.text, scope) ||
            getPlace(currentNode, scope) !== undefined)
        );
      }
      if (
        !(
          (isPropertyAccessExpression(currentNode) || isElementAccessExpression(currentNode)) &&
          getStep(currentNode) === currentPath.at(-1)
        )
      )
        return false;
      currentNode = currentNode.expression;
      currentPath = currentPath.slice(0, -1);
    }
  };

  const getNamedPath = (node: ts.Expression): string[] | undefined => {
    if (isIdentifier(node)) return [node.text];
    if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return undefined;
    const step = getStep(node);
    const base = getNamedPath(node.expression);
    return base === undefined || step === undefined ? undefined : [...base, step];
  };

  const compileStored = (
    node: ts.Expression,
    replaced: readonly string[],
    scope: Scope,
  ): string | undefined => {
    const replacement = compileReplacement(node, replaced, scope);
    return replacement ?? compileArguments([node], scope, { isOwned: true })?.[0];
  };

  const compileReplacement = (
    node: ts.Expression,
    replaced: readonly string[],
    scope: Scope,
  ): string | undefined => {
    if (isParenthesizedExpression(node) || isAsExpression(node) || isNonNullExpression(node)) {
      return compileReplacement(node.expression, replaced, scope);
    }
    if (isAtPath(node, replaced, scope)) return compileExpression(node, scope)?.text;
    if (isArrayLiteralExpression(node)) return compileArrayLiteral(node, scope, replaced)?.text;
    if (isObjectLiteralExpression(node)) {
      return compileObjectLiteral(node, scope, { isArgument: false }, replaced)?.text;
    }
    const taker = getEntriesTaker(node, scope);
    if (taker !== undefined) {
      const entries = taker.source && compileMoved(taker.source, replaced, scope);
      return entries === undefined ? undefined : `${taker.operator}(${openHeld(entries)}, TRUE)`;
    }
    if (isConditionalExpression(node)) {
      const condition = compileExpression(node.condition, scope);
      const whenTrue = compileStored(node.whenTrue, replaced, scope);
      const whenFalse = compileStored(node.whenFalse, replaced, scope);
      return condition === undefined || whenTrue === undefined || whenFalse === undefined
        ? undefined
        : chooseText(condition.text, whenTrue, whenFalse);
    }
    if (!isCallExpression(node) || node.questionDotToken !== undefined) return undefined;
    const functionNode = getCalleeNode(node.expression, scope);
    if (functionNode !== undefined) return compileMovingCall(node, functionNode, replaced, scope);
    if (
      !isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken !== undefined
    ) {
      return undefined;
    }
    const method = node.expression.name.text;
    const source = node.expression.expression;
    if (
      method === "entries" &&
      isIdentifier(source) &&
      source.text === "Object" &&
      isRealmGlobal("Object", scope) &&
      node.arguments.length === 1
    ) {
      const object = compileReplacement(node.arguments[0], replaced, scope);
      return object === undefined ? undefined : `LObjectEntries(${openHeld(object)})`;
    }
    const isPlaced = isAtPath(source, replaced, scope);
    if (!isPlaced && !isCallExpression(source) && !isArrayLiteralExpression(source)) {
      return undefined;
    }
    const receiver = isPlaced
      ? compileExpression(source, scope)?.text
      : compileReplacement(source, replaced, scope);
    if (receiver === undefined) return undefined;
    if (isPlaced && (KEEPING_METHODS.has(method) || ORDERED_COPIES.has(method))) {
      return compileCall(node, scope)?.text;
    }
    if (KEEPING_METHODS.has(method) || ORDERED_COPIES.has(method) || ORDERING_METHODS.has(method)) {
      return isPlaced
        ? undefined
        : compileCall(node, {
            ...scope,
            taken: { call: source, value: { text: receiver, isFresh: true } },
          })?.text;
    }
    if (method === "concat") return compileConcat(receiver, node.arguments, scope)?.text;
    const callback = node.arguments[0];
    if (method !== "map" || node.arguments.length !== 1 || !isArrowFunction(callback)) {
      return undefined;
    }
    const binder = callback.parameters[0]?.name;
    const last =
      binder !== undefined && isArrayBindingPattern(binder) ? binder.elements.at(-1) : undefined;
    const element =
      last !== undefined &&
      isBindingElement(last) &&
      last.initializer === undefined &&
      last.dotDotDotToken === undefined
        ? last.name
        : binder;
    const opened = openCallback(callback, scope, 2);
    if (element === undefined || !isIdentifier(element) || opened === undefined) return undefined;
    const inner = { ...opened.inner, movable: element.text };
    const body = isBlock(callback.body)
      ? isDeclaredOnce(callback, element.text)
        ? compileMovingBlock(callback.body, inner, element.text)
        : undefined
      : compileStored(callback.body, [element.text], inner);
    return body === undefined
      ? undefined
      : `LMap(${openHeld(receiver)}, LAMBDA ${opened.params.join(", ")} : ${openBound(opened.bound, body)})`;
  };

  const compileMovingBlock = (body: ts.Block, scope: Scope, movable: string) => {
    const state: FunctionState = {
      isPure: true,
      isFresh: true,
      isCopy: true,
      loops: [],
      changed: [],
      movable,
    };
    const text = compileStatements(
      body.statements,
      scope,
      (mName, wName) => result(mName, wName, "Undefined"),
      state,
    );
    return text === undefined || !state.isPure || state.loops.length > 0
      ? undefined
      : `LValue(${text})`;
  };

  const compileMovingCall = (
    node: ts.CallExpression,
    functionNode: FunctionNode,
    replaced: readonly string[],
    scope: Scope,
  ): string | undefined => {
    const callee = compileFunction(functionNode);
    if (callee?.isPure !== true || callee.isPlain) return undefined;
    if (node.arguments.length > getPassedParameters(functionNode).length || hasRest(functionNode)) {
      return undefined;
    }
    const taker = node.arguments.findIndex((argument) => isMentioned(argument, replaced[0]));
    const moved =
      taker === -1 ? undefined : compileReplacement(node.arguments[taker], replaced, scope);
    if (moved === undefined) return undefined;
    const args: string[] = [];
    const given: boolean[] = [];
    for (const index of getPassedParameters(functionNode).keys()) {
      const argument = node.arguments[index];
      const value =
        index === taker
          ? { text: moved, isFresh: false }
          : argument === undefined
            ? { text: "Undefined", isFresh: false }
            : compileSource(argument, scope);
      if (value === undefined) return undefined;
      args.push(value.text);
      given.push(value.isFresh && argument !== undefined && isObjectLiteralExpression(argument));
    }
    const mover = getMover(functionNode, taker, given);
    if (mover === undefined) return undefined;
    return passArguments(
      args,
      (passed) => `LValue(${mover}(${[scope.m, scope.w, ...passed].join(", ")}))`,
    );
  };

  const chooseText = (condition: string, whenTrue: string, whenFalse: string) => {
    const name = fresh("c");
    return `(LET ${name} == ${condition} IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN ${whenTrue} ELSE ${whenFalse})`;
  };

  const compileRead = (
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    read: (object: string) => string,
    scope: Scope,
  ): Value | undefined => {
    const object = compileBorrowed(node.expression, scope);
    if (object === undefined) return undefined;
    if (node.questionDotToken === undefined) {
      return { text: read(object.text), isFresh: false };
    }
    const name = fresh("c");
    return {
      text: `(LET ${name} == ${object.text} IN IF ${name}.type \\in {"undefined", "null"} THEN Undefined ELSE ${read(name)})`,
      isFresh: false,
    };
  };

  const compileExpression = (node: ts.Expression, scope: Scope): Value | undefined => {
    if (scope.taken?.call === node) return scope.taken.value;
    if (
      isParenthesizedExpression(node) ||
      isAsExpression(node) ||
      isNonNullExpression(node) ||
      isSatisfiesExpression(node) ||
      isTypeAssertionExpression(node)
    ) {
      return compileExpression(node.expression, scope);
    }
    if (isNumericLiteral(node)) {
      return {
        text: getConstant(`Num(${printCode(getNumber(Number(node.text)))})`),
        isFresh: true,
      };
    }
    if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
      return { text: getConstant(`Str(${getKey(node.text)})`), isFresh: true };
    }
    if (node.kind === SK.TrueKeyword) return { text: "True", isFresh: true };
    if (node.kind === SK.FalseKeyword) return { text: "False", isFresh: true };
    if (node.kind === SK.NullKeyword) return { text: "Null", isFresh: true };
    if (isIdentifier(node)) {
      const local = scope.locals.get(node.text);
      if (local !== undefined) {
        const place = getPlace(node, scope);
        return {
          text: place === undefined || place.m === scope.m ? local : readPlace(place, scope),
          isFresh:
            (scope.fresh.has(local) ||
              scope.owned?.has(node.text) === true ||
              (scope.isStoring === true && scope.params?.has(local) === true)) &&
            !isUsedLater(node, scope.body),
        };
      }
      if (isBinding(node, scope)) {
        return { text: `${scope.m}.${node.text}`, isFresh: false };
      }
      if (isHeldConstant(node, scope)) {
        return {
          text: getConstant(`E(ModelBase, ModelEnv).b[${getKey(node.text)}].value`),
          isFresh: false,
        };
      }
      const global = GLOBAL_VALUES.get(node.text);
      if (global !== undefined) {
        return isRealmGlobal(node.text, scope) ? { text: global, isFresh: true } : undefined;
      }
      const constant = units.findDeclaration(node);
      if (constant === undefined || isFunctionLike(constant)) return undefined;
      const value = compileExpression(constant, {
        ...scope,
        locals: new Map(),
        fields: undefined,
        isConstant: true,
      });
      return value === undefined || isPrimitive(constant)
        ? value
        : { text: getConstant(value.text), isFresh: false };
    }
    if (
      isPropertyAccessExpression(node) &&
      node.name.text === "value" &&
      isCallExpression(node.expression) &&
      node.expression.arguments.length === 0 &&
      isPropertyAccessExpression(node.expression.expression) &&
      node.expression.expression.name.text === "next"
    ) {
      const iterator = compileIterator(node.expression.expression.expression, scope);
      return iterator && { text: `LElement(${iterator.text}, 1)`, isFresh: false };
    }
    if (isPropertyAccessExpression(node)) {
      const caught = getCaught(node.expression, scope);
      if (caught !== undefined) {
        return {
          text: ERROR_PROPERTIES.has(node.name.text)
            ? `(IF ${caught}.type = "error" THEN ${caught}.${node.name.text} ELSE LBail)`
            : `(IF ${caught}.type = "error" /\\ "f_${node.name.text}" \\in DOMAIN ${caught} THEN ${caught}.f_${node.name.text} ELSE LBail)`,
          isFresh: true,
        };
      }
      const field =
        isIdentifier(node.expression) &&
        node.questionDotToken === undefined &&
        !scope.locals.has(node.expression.text)
          ? scope.fields?.get(node.expression.text)?.get(node.name.text)
          : undefined;
      if (field !== undefined) return { text: field, isFresh: false };
      return isIdentifier(node.name)
        ? compileRead(node, (object) => readName(object, node.name.text), scope)
        : undefined;
    }
    if (isElementAccessExpression(node)) {
      const key = compileExpression(node.argumentExpression, scope);
      return key === undefined
        ? undefined
        : compileRead(node, (object) => readKey(object, key.text), scope);
    }
    if (isTemplateExpression(node)) {
      const parts = node.templateSpans.map((span) => compileExpression(span.expression, scope));
      if (parts.some((part) => part === undefined)) return undefined;
      const texts = [
        node.head.text,
        ...node.templateSpans.flatMap((span, index) => [parts[index], span.literal.text]),
      ].flatMap((part) =>
        typeof part === "string"
          ? part === ""
            ? []
            : [getConstant(`Str(${getKey(part)})`)]
          : [part?.text ?? ""],
      );
      return { text: `LTemplate(<<${texts.join(", ")}>>)`, isFresh: true };
    }
    if (isPrefixUnaryExpression(node)) {
      const operand = compileExpression(node.operand, scope);
      if (operand === undefined) return undefined;
      const operator = new Map([
        [SK.ExclamationToken, "LNot"],
        [SK.MinusToken, "LNegate"],
        [SK.PlusToken, "LPlus"],
        [SK.TildeToken, "LBitwiseNot"],
      ]).get(node.operator);
      return operator === undefined
        ? undefined
        : { text: `${operator}(${operand.text})`, isFresh: true };
    }
    if (isTypeOfExpression(node)) {
      const operand = compileBorrowed(node.expression, scope);
      return operand === undefined
        ? undefined
        : { text: `LTypeOf(${openHeld(operand.text)})`, isFresh: false };
    }
    if (isConditionalExpression(node)) {
      const condition = compileExpression(node.condition, scope);
      const whenTrue = compileExpression(node.whenTrue, scope);
      const whenFalse = compileExpression(node.whenFalse, scope);
      if (condition === undefined || whenTrue === undefined || whenFalse === undefined)
        return undefined;
      return {
        text: chooseText(condition.text, whenTrue.text, whenFalse.text),
        isFresh: whenTrue.isFresh && whenFalse.isFresh,
        isCopy:
          (whenTrue.isFresh || whenTrue.isCopy === true) &&
          (whenFalse.isFresh || whenFalse.isCopy === true),
      };
    }
    if (isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      if (kind === SK.InstanceOfKeyword) {
        const caught = getCaught(node.left, scope);
        const tested = caught === undefined ? undefined : getErrorClasses(node.right, scope)?.[0];
        return tested === undefined
          ? undefined
          : {
              text: `Bool(${caught}.type = "error" /\\ "${getErrorName(tested)}" \\in ${caught}.classes)`,
              isFresh: true,
            };
      }
      const left = compileExpression(node.left, scope);
      const right = compileExpression(node.right, scope);
      if (left === undefined || right === undefined) return undefined;
      const arithmetic = ARITHMETIC.get(kind);
      if (arithmetic !== undefined) {
        return { text: `LArith("${arithmetic}", ${left.text}, ${right.text})`, isFresh: true };
      }
      const relation = RELATIONS.get(kind);
      if (relation !== undefined) {
        return { text: `LRelation("${relation}", ${left.text}, ${right.text})`, isFresh: true };
      }
      const equality = new Map([
        [SK.EqualsEqualsEqualsToken, `LStrict(${left.text}, ${right.text})`],
        [SK.ExclamationEqualsEqualsToken, `LNot(LStrict(${left.text}, ${right.text}))`],
        [SK.EqualsEqualsToken, `LLoose(${left.text}, ${right.text})`],
        [SK.ExclamationEqualsToken, `LNot(LLoose(${left.text}, ${right.text}))`],
      ]).get(kind);
      if (equality !== undefined) return { text: equality, isFresh: true };
      if (kind === SK.InKeyword) {
        return {
          text: `LIn(${openHeld(right.text)}, ${left.text}, ${getInheritedNames()})`,
          isFresh: true,
        };
      }
      const name = fresh("c");
      const isFresh = left.isFresh && right.isFresh;
      if (kind === SK.AmpersandAmpersandToken || kind === SK.BarBarToken) {
        const isAnd = kind === SK.AmpersandAmpersandToken;
        return {
          text: `(LET ${name} == ${left.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF ${isAnd ? "" : "~"}LTruthy(${name}) THEN ${right.text} ELSE ${name})`,
          isFresh,
        };
      }
      if (kind === SK.QuestionQuestionToken) {
        return {
          text: `(LET ${name} == ${left.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF ${name}.type \\in {"undefined", "null"} THEN ${right.text} ELSE ${name})`,
          isFresh,
        };
      }
      return undefined;
    }
    if (isObjectLiteralExpression(node))
      return compileObjectLiteral(node, scope, { isArgument: false });
    if (scope.isConstant === true && isFreezing(node)) {
      return compileExpression(node.arguments[0], scope);
    }
    if (isArrayLiteralExpression(node)) return compileArrayLiteral(node, scope, undefined);
    const taker = getEntriesTaker(node, scope);
    if (taker !== undefined) {
      const entries =
        taker.source === undefined
          ? { text: "Undefined", isFresh: true }
          : compileIterable(taker.source, scope);
      return (
        entries && {
          text: `${taker.operator}(${openHeld(entries.text)}, ${entries.isFresh || scope.isBorrowed === true ? "TRUE" : "FALSE"})`,
          isFresh: true,
        }
      );
    }
    if (isCallExpression(node) && node.questionDotToken === undefined)
      return compileCall(node, scope);
    if (
      isNewExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === "Set" &&
      isRealmGlobal("Set", scope) &&
      (node.arguments ?? []).length <= 1
    ) {
      const source = node.arguments?.[0];
      const values =
        source === undefined
          ? { text: "Undefined", isFresh: true }
          : (compileIterator(source, scope) ?? compileExpression(source, scope));
      return values === undefined
        ? undefined
        : { text: `LNewSet(${openHeld(values.text)})`, isFresh: true };
    }
    return undefined;
  };

  const isHolding = (name: string, scope: Scope) =>
    scope.assignable?.has(name) === true && scope.borrowed?.has(name) !== true;

  const getPath = (node: ts.Expression, scope: Scope): PropertyPath | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getPath(node.expression, scope);
    }
    if (isBinaryExpression(node) && scope.settled === node) return getPath(node.left, scope);
    if (isIdentifier(node)) {
      if (isBinding(node, scope)) return { root: node.text, keys: [] };
      const place = getPlace(node, scope);
      if (place !== undefined) return { root: place.root, keys: getPlaceKeys(place, scope) };
      return isHolding(node.text, scope)
        ? { root: `${LOCAL_ROOT}${node.text}`, keys: [] }
        : undefined;
    }
    if (isCallExpression(node) && isIdentifier(node.expression)) return getCalledPath(node, scope);
    const container = getContainer(node);
    const base = container && getPath(container, scope);
    if (base === undefined) return undefined;
    if (isPropertyAccessExpression(node)) {
      return {
        root: base.root,
        keys: [...base.keys, getConstant(`Str(${getKey(node.name.text)})`)],
      };
    }
    const isFound = isCallExpression(node);
    const key = isFound
      ? compileExpression(node, scope)?.index
      : isElementAccessExpression(node)
        ? compileExpression(node.argumentExpression, scope)?.text
        : undefined;
    return key === undefined ? undefined : { root: base.root, keys: [...base.keys, key], isFound };
  };

  const getCalledPath = (node: ts.CallExpression, scope: Scope): PropertyPath | undefined => {
    const functionNode = getCalleeNode(node.expression, scope);
    if (
      functionNode === undefined ||
      node.arguments.length > getPassedParameters(functionNode).length
    ) {
      return undefined;
    }
    const locator = getLocator(functionNode);
    if (locator === undefined) return undefined;
    const args: string[] = [];
    for (const index of getPassedParameters(functionNode).keys()) {
      const argument = node.arguments[index];
      const value = argument && compileBorrowed(argument, scope);
      if (argument !== undefined && value === undefined) return undefined;
      args.push(value?.text ?? "Undefined");
    }
    const keys = locator.keys.map((key, index) => {
      const operator = locator.operators.get(index);
      return operator === undefined
        ? key
        : passArguments(
            args,
            (passed) => `LValue(${operator}(${[scope.m, scope.w, ...passed].join(", ")}))`,
          );
    });
    return { root: locator.root, keys, isFound: locator.isFound };
  };

  const getReturnedRoot = (functionNode: FunctionNode): PathRoot | undefined => {
    const returned = functionNode.body === undefined ? [] : getReturned(functionNode.body);
    const roots = returned
      .filter((node) => !isProcessExit(node))
      .map((node) => getPathRoot(node, functionNode));
    const first = roots.at(0);
    return first !== undefined &&
      first.depth > 0 &&
      !first.root.startsWith(LOCAL_ROOT) &&
      roots.every((root) => root?.root === first.root && root.depth === first.depth)
      ? first
      : undefined;
  };

  const getContainer = (node: ts.Expression): ts.Expression | undefined => {
    if (isPropertyAccessExpression(node) || isElementAccessExpression(node)) {
      return node.questionDotToken === undefined &&
        (isElementAccessExpression(node) || isIdentifier(node.name))
        ? node.expression
        : undefined;
    }
    return isCallExpression(node) &&
      node.questionDotToken === undefined &&
      isPropertyAccessExpression(node.expression) &&
      node.expression.questionDotToken === undefined &&
      FINDERS.has(node.expression.name.text)
      ? node.expression.expression
      : undefined;
  };

  const getRootText = (root: string, scope: Scope) =>
    root.startsWith(LOCAL_ROOT)
      ? getPresent(scope.locals.get(root.slice(LOCAL_ROOT.length)))
      : `${scope.m}.${root}`;

  const getPlaceKeys = (place: Place, scope: Scope) =>
    place.keys.map((key) => getPresent(scope.locals.get(key)));

  const readPlace = (place: Place, scope: Scope) =>
    getPlaceKeys(place, scope).reduce(
      (container, key, index) =>
        `${place.isFound && index === place.keys.length - 1 ? "LFound" : "LIndex"}(${openHeld(container)}, ${key})`,
      getRootText(place.root, scope),
    );

  const findBinder = (
    name: string,
    from: ts.Node,
    body: ts.Node,
  ): ts.VariableDeclaration | ts.ParameterDeclaration | undefined => {
    const isNamed = (node: ts.VariableDeclaration | ts.ParameterDeclaration) =>
      getBoundNames(node.name).includes(name);
    for (let node = from; node !== undefined; node = node.parent) {
      const lists = isBlock(node)
        ? node.statements.filter(isVariableStatement).map((statement) => statement.declarationList)
        : isCaseBlock(node)
          ? node.clauses.flatMap((clause) =>
              clause.statements
                .filter(isVariableStatement)
                .map((statement) => statement.declarationList),
            )
          : (isForOfStatement(node) || isForInStatement(node) || isForStatement(node)) &&
              node.initializer !== undefined &&
              isVariableDeclarationList(node.initializer)
            ? [node.initializer]
            : [];
      const found = isFunctionLike(node)
        ? node.parameters.find(isNamed)
        : lists.flatMap((list) => [...list.declarations]).find(isNamed);
      if (found !== undefined || node === body) return found;
      const caught = isCatchClause(node) ? node.variableDeclaration : undefined;
      if (caught !== undefined && isNamed(caught)) return caught;
    }
    return undefined;
  };

  const getCaught = (node: ts.Expression, scope: Scope): string | undefined => {
    let current = node;
    for (;;) {
      if (
        isParenthesizedExpression(current) ||
        isAsExpression(current) ||
        isNonNullExpression(current)
      ) {
        current = current.expression;
        continue;
      }
      return isIdentifier(current) && getCatchClause(current) !== undefined
        ? scope.locals.get(current.text)
        : undefined;
    }
  };

  const getCatchClause = (node: ts.Identifier) => {
    const outer = getOuterFunction(node);
    const binder = outer && findBinder(node.text, node, outer);
    return binder !== undefined && isCatchClause(binder.parent) ? binder.parent : undefined;
  };

  const isCallee = (node: ts.Expression): boolean => {
    let current = node;
    while (
      isParenthesizedExpression(current.parent) ||
      isAsExpression(current.parent) ||
      isNonNullExpression(current.parent)
    )
      current = current.parent;
    return isCallExpression(current.parent) && current.parent.expression === current;
  };

  const isCaughtUse = (node: ts.Expression): boolean => {
    let current = node;
    for (;;) {
      const parent = current.parent;
      if (
        isParenthesizedExpression(parent) ||
        isAsExpression(parent) ||
        isNonNullExpression(parent)
      ) {
        current = parent;
        continue;
      }
      return (
        isThrowStatement(parent) ||
        (isPropertyAccessExpression(parent) &&
          parent.questionDotToken === undefined &&
          isIdentifier(parent.name) &&
          /^\w+$/.test(parent.name.text) &&
          !isCallee(parent) &&
          getAssignedTarget(parent.parent) !== parent &&
          !isDeleteExpression(parent.parent)) ||
        (isBinaryExpression(parent) &&
          parent.left === current &&
          parent.operatorToken.kind === SK.InstanceOfKeyword)
      );
    }
  };

  const isTried = (node: ts.Node, body: ts.Node) => {
    for (let inner = node; inner !== body; inner = inner.parent) {
      if (isTryStatement(inner.parent) && inner !== inner.parent.finallyBlock) return true;
    }
    return false;
  };

  const getPlace = (node: ts.Identifier, scope: Scope): Place | undefined => {
    if (scope.places === undefined || scope.places.size === 0) return undefined;
    const binder = findBinder(node.text, node, scope.body);
    const name = binder && getBoundName(binder.name, node.text);
    return name && scope.places.get(name);
  };

  const isNameReadAfter = (
    change: ts.Node,
    declaration: ts.VariableDeclaration,
    name: string,
    body: ts.Node,
  ): boolean => {
    const isRead = (node: ts.Node): boolean =>
      (isIdentifier(node) && node.text === name && !isNameOnly(node)) ||
      (forEachChild(node, isRead) ?? false);
    const findOuter = (from: ts.Node, isOuter: (node: ts.Node) => boolean) => {
      let outer = from;
      while (outer !== body && !isOuter(outer)) outer = outer.parent;
      return outer;
    };
    const isRepeating = (node: ts.Node) =>
      isIterationStatement(node, false) || isFunctionLike(node);
    const getExit = (child: ts.Node): ts.Node | undefined => {
      if (isTried(child, body)) return undefined;
      if (isReturnStatement(child) || isThrowStatement(child)) {
        const outer = findOuter(child, isFunctionLike);
        return outer === body || !isArrowFunction(outer) ? body : outer.body;
      }
      if (isContinueStatement(child) && child.label === undefined) {
        const loop = findOuter(child, isRepeating);
        return isIterationStatement(loop, false) ? loop.statement : undefined;
      }
      return isBreakStatement(child) && child.label === undefined
        ? findOuter(child, (node) => isRepeating(node) || isSwitchStatement(node))
        : undefined;
    };
    let node = change;
    while (node !== body) {
      if (node.pos <= declaration.pos && declaration.end <= node.end) return false;
      const parent = node.parent;
      if (parent !== body && isRepeating(parent)) {
        const isDeclaredInside = parent.pos <= declaration.pos && declaration.end <= parent.end;
        if (isDeclaredInside) return false;
        if (isRead(parent)) return true;
        node = parent;
        continue;
      }
      const isSequence =
        isConditionalExpression(parent) ||
        (isBinaryExpression(parent) &&
          (parent.operatorToken.kind === SK.AmpersandAmpersandToken ||
            parent.operatorToken.kind === SK.BarBarToken ||
            parent.operatorToken.kind === SK.QuestionQuestionToken));
      const isExclusive =
        (isIfStatement(parent) && node === parent.thenStatement) ||
        (isConditionalExpression(parent) && node === parent.whenTrue);
      const isUnordered = isExpression(parent) && !isSequence;
      const others: ts.Node[] = [];
      forEachChild(parent, (child) => {
        if (isUnordered ? child !== node : child.pos >= node.end && !isExclusive)
          others.push(child);
      });
      let exit: ts.Node | undefined;
      for (const other of others) {
        if (isRead(other)) return true;
        exit = getExit(other);
        if (exit !== undefined) break;
      }
      node = exit ?? parent;
    }
    return false;
  };

  const getFate = (
    area: ts.Node,
    body: ts.Node,
    position: number,
    root: string,
    depth: number,
    declaration?: ts.VariableDeclaration,
    isIgnored = (_node: ts.Node) => false,
  ): "kept" | "written" | "moved" => {
    let isWritten = false;
    const isRead = (node: ts.Node) =>
      declaration === undefined ||
      !isIdentifier(declaration.name) ||
      isNameReadAfter(node, declaration, declaration.name.text, body);
    const isMoved = (node: ts.Node): boolean => {
      if (node.getStart() >= position && !isIgnored(node)) {
        if (
          isBinaryExpression(node) &&
          isIdentifier(node.left) &&
          node.left.text === root &&
          isAssignment(node.operatorToken.kind) &&
          isRead(node)
        ) {
          return true;
        }
        const changes = getChanges(node, body);
        if (changes === "any") {
          if (isRead(node)) return true;
        } else {
          for (const change of changes) {
            if (change.root !== root) continue;
            if (change.depth >= depth) isWritten = true;
            else if (isRead(node)) return true;
          }
        }
      }
      return forEachChild(node, isMoved) ?? false;
    };
    return isMoved(area) ? "moved" : isWritten ? "written" : "kept";
  };

  const updatePath = (
    path: PropertyPath,
    scope: Scope,
    state: FunctionState,
    change: (value: string) => string,
    rest: (changed: Scope, result: string) => string | undefined,
    getWrite: (result: string) => string = () => "TRUE",
  ): string | undefined => {
    const names = path.keys.map(() => fresh("k"));
    const containers = [getRootText(path.root, scope), ...path.keys.map(() => fresh("o"))];
    const reads = path.keys.map(
      (key, index) =>
        `${names[index]} == ${key}\n  ${containers[index + 1]} == LIndex(${openHeld(containers[index])}, ${names[index]})`,
    );
    const changed = fresh("r");
    const write = getWrite(changed);
    const addWrite = (before: string) =>
      write === "TRUE" || before === "TRUE" ? "TRUE" : `(${write} \\/ ${before})`;
    const rebuilt = path.keys.reduceRight(
      (inner, _index, index) => `LAssign(${containers[index]}, ${names[index]}, ${inner})`,
      `${changed}.c`,
    );
    const updated = fresh("u");
    const isLocal = path.root.startsWith(LOCAL_ROOT);
    const mName = isLocal ? scope.m : fresh("m");
    const local = path.root.slice(LOCAL_ROOT.length);
    const flag = isLocal ? scope.locals.get(getFlag(local)) : undefined;
    if (!isLocal) state.isPure = false;
    const next = rest(
      isLocal
        ? {
            ...scope,
            locals: new Map([
              ...scope.locals,
              [local, updated],
              ...(flag === undefined ? [] : [[getFlag(local), addWrite(flag)] as const]),
            ]),
          }
        : { ...scope, m: mName, w: addWrite(scope.w) },
      `${changed}.v`,
    );
    return next === undefined
      ? undefined
      : `LET ${[...reads, `${changed} == ${change(containers.at(-1) ?? "")}`, `${updated} == ${rebuilt}`].join("\n  ")}\n  IN IF ${updated}.type = "bail" THEN LBail ELSE\n  ${isLocal ? "" : `LET ${mName} == [${scope.m} EXCEPT !.${path.root} = ${updated}] IN\n  `}${next}`;
  };

  const getPathRoot = (node: ts.Expression, body: ts.Node): PathRoot | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getPathRoot(node.expression, body);
    }
    if (isIdentifier(node)) {
      const binder = findBinder(node.text, node, body);
      if (binder === undefined) {
        return isStateName(node.text, body) ? { root: node.text, depth: 0 } : undefined;
      }
      if (isVariableDeclaration(binder) && !isForOfStatement(binder.parent.parent)) {
        if (!isIdentifier(binder.name)) return undefined;
        const shared = getSharedEntry(binder);
        const initializer =
          shared?.entry ?? (isAssignedIn(body, node.text) ? undefined : binder.initializer);
        const root = initializer && getPathRoot(initializer, body);
        return root ?? { root: `${LOCAL_ROOT}${node.text}`, depth: 0 };
      }
      if (isParameter(binder) && binder.parent === body) {
        return isIdentifier(binder.name) && !isAssignedIn(body, node.text)
          ? { root: `${LOCAL_ROOT}${node.text}`, depth: 0 }
          : undefined;
      }
      if (isAccumulator(binder)) {
        return isAssignedIn(body, node.text)
          ? undefined
          : { root: `${LOCAL_ROOT}${node.text}`, depth: 0 };
      }
      const walk = isVariableDeclaration(binder)
        ? isForOfStatement(binder.parent.parent)
          ? getIteration(binder.parent.parent, binder)
          : undefined
        : getVisitedWalk(binder);
      if (
        walk === undefined ||
        !isIdentifier(walk.variable) ||
        walk.variable.text !== node.text ||
        isAssignedIn(body, node.text)
      ) {
        return undefined;
      }
      const list = getPathRoot(getFiltered(walk.list)?.list ?? walk.list, body);
      return list && { root: list.root, depth: list.depth + 1 };
    }
    if (isBinaryExpression(node) && isAssignment(node.operatorToken.kind)) {
      return getPathRoot(node.left, body);
    }
    if (isCallExpression(node) && isIdentifier(node.expression)) {
      const functionNode = findFunction(node.expression);
      return functionNode && getLocator(functionNode) && getReturnedRoot(functionNode);
    }
    const container = getContainer(node);
    const base = container && getPathRoot(container, body);
    return base && { root: base.root, depth: base.depth + 1 };
  };

  const getVisitedWalk = (parameter: ts.ParameterDeclaration): Walk | undefined => {
    const callback = parameter.parent;
    const walk = isCallExpression(callback.parent) ? getVisit(callback.parent) : undefined;
    return walk?.binder === parameter ? walk : undefined;
  };

  const getVisit = (node: ts.Expression): Walk | undefined => {
    if (
      !isCallExpression(node) ||
      node.questionDotToken !== undefined ||
      !isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken !== undefined ||
      node.expression.name.text !== "forEach" ||
      node.arguments.length !== 1
    ) {
      return undefined;
    }
    const callback = node.arguments[0];
    if (!isArrowFunction(callback) || !isPlainCallback(callback, 2)) return undefined;
    const [binder, key] = callback.parameters;
    if (binder === undefined || (key !== undefined && !isIdentifier(key.name))) return undefined;
    const list = node.expression.expression;
    const object = key === undefined ? getObjectList(list, binder.name) : undefined;
    return {
      node,
      list,
      binder,
      variable: binder.name,
      key: key && isIdentifier(key.name) ? key.name : undefined,
      body: callback.body,
      kind: "visit",
      ...object,
    };
  };

  const getPair = (pattern: ts.BindingName) => {
    if (!isArrayBindingPattern(pattern) || pattern.elements.length !== 2) return undefined;
    const [key, value] = pattern.elements;
    return !isOmittedExpression(value) &&
      isPlainElement(value) &&
      (isOmittedExpression(key) || (isPlainElement(key) && isIdentifier(key.name)))
      ? {
          variable: value.name,
          key: isOmittedExpression(key) || !isIdentifier(key.name) ? undefined : key.name,
        }
      : undefined;
  };

  const getObjectList = (node: ts.Expression, pattern: ts.BindingName) => {
    if (
      !isCallExpression(node) ||
      node.questionDotToken !== undefined ||
      node.arguments.length !== 1 ||
      !isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken !== undefined ||
      !isIdentifier(node.expression.expression) ||
      node.expression.expression.text !== "Object"
    ) {
      return undefined;
    }
    const method = node.expression.name.text;
    const pair = method === "entries" ? getPair(pattern) : undefined;
    return method === "values" || pair !== undefined
      ? { list: node.arguments[0], isObject: true, ...pair }
      : undefined;
  };

  const getIteration = (node: ts.ForOfStatement, binder: ts.VariableDeclaration): Walk => {
    const pattern = binder.name;
    const object = getObjectList(node.expression, pattern);
    if (object !== undefined) {
      return { node, binder, variable: pattern, body: node.statement, kind: "entries", ...object };
    }
    const list = getIterated(node.expression, "entries");
    const pair = getPair(pattern);
    if (pair !== undefined) {
      return {
        node,
        list: list ?? node.expression,
        binder,
        ...pair,
        body: node.statement,
        kind: list === undefined ? "pairs" : "entries",
      };
    }
    const values = getIterated(node.expression, "values");
    return {
      node,
      list: values ?? node.expression,
      binder,
      variable: pattern,
      body: node.statement,
      kind: values === undefined ? "elements" : "entries",
    };
  };

  const isPlainElement = (element: ts.BindingElement) =>
    element.initializer === undefined && element.dotDotDotToken === undefined;

  const getIterated = (node: ts.Expression, method: "entries" | "keys" | "values") =>
    isCallExpression(node) &&
    node.questionDotToken === undefined &&
    isPropertyAccessExpression(node.expression) &&
    node.expression.questionDotToken === undefined &&
    node.expression.name.text === method &&
    node.arguments.length === 0
      ? node.expression.expression
      : undefined;

  const getFiltered = (node: ts.Expression) => {
    if (
      !isCallExpression(node) ||
      node.questionDotToken !== undefined ||
      !isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken !== undefined ||
      node.expression.name.text !== "filter" ||
      node.arguments.length !== 1
    ) {
      return undefined;
    }
    return { list: node.expression.expression, callback: node.arguments[0] };
  };

  const isAssigning = (node: ts.CallExpression) =>
    isPropertyAccessExpression(node.expression) &&
    isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "Object" &&
    node.expression.name.text === "assign" &&
    node.arguments.length > 0 &&
    !isObjectLiteralExpression(node.arguments[0]);

  const getChanges = (node: ts.Node, body: ts.Node): readonly Change[] | "any" => {
    const target =
      isBinaryExpression(node) && isAssignment(node.operatorToken.kind)
        ? node.left
        : isStepping(node)
          ? node.operand
          : isDeleteExpression(node)
            ? node.expression
            : undefined;
    if (target !== undefined) {
      if (isIdentifier(target)) return [];
      const changed = getPathRoot(target, body);
      return changed === undefined
        ? "any"
        : [{ root: changed.root, depth: changed.depth - 1, isDeep: false }];
    }
    if (!isCallExpression(node)) return [];
    if (isIdentifier(node.expression)) {
      const functionNode = findFunction(node.expression);
      const callee = functionNode && compileAnyFunction(functionNode);
      if (functionNode === undefined || callee?.isPure === true) return [];
      if (callee?.isStateless !== true) return "any";
      const changes: Change[] = [];
      for (const index of callee.changes) {
        const argument = node.arguments[index];
        const changed = argument && getPathRoot(argument, body);
        if (changed === undefined) return "any";
        changes.push({ root: changed.root, depth: changed.depth, isDeep: true });
      }
      return changes;
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.name) &&
      (MUTATORS.has(node.expression.name.text) || isAssigning(node))
    ) {
      const container = isAssigning(node) ? node.arguments[0] : node.expression.expression;
      if (
        ORDERING_METHODS.has(node.expression.name.text) &&
        (isCallExpression(container) || isArrayLiteralExpression(container))
      ) {
        return [];
      }
      const changed = getPathRoot(container, body);
      return changed === undefined
        ? "any"
        : [{ root: changed.root, depth: changed.depth, isDeep: false }];
    }
    return [];
  };

  const isChangedAfter = (
    area: ts.Node,
    body: ts.Node,
    position: number,
    root: string | undefined,
    depth: number,
    isIgnored = (_node: ts.Node) => false,
  ) => {
    const isChanged = (node: ts.Node): boolean => {
      if (node.getStart() >= position && !isIgnored(node)) {
        const changes = getChanges(node, body);
        if (
          changes === "any" ||
          changes.some(
            (change) =>
              root === undefined ||
              (change.root === root && (change.isDeep || change.depth >= depth)),
          )
        ) {
          return true;
        }
      }
      return forEachChild(node, isChanged) ?? false;
    };
    return isChanged(area);
  };

  const isUsedLater = (local: ts.Identifier, body: ts.Node): boolean => {
    const isChanged = isChangedAfter(body, body, local.getEnd(), undefined, 0);
    const isUse = (node: ts.Node): boolean =>
      (isIdentifier(node) &&
        node.text === local.text &&
        (isChanged ||
          !isPropertyAccessExpression(node.parent) ||
          node.parent.expression !== node)) ||
      (forEachChild(node, isUse) ?? false);
    for (let node: ts.Node = local; node !== body; node = node.parent) {
      const parent = node.parent;
      if (
        isArrowFunction(parent) &&
        parent.parameters.some((parameter) => getBoundNames(parameter.name).includes(local.text))
      ) {
        return false;
      }
      if (
        (isIfStatement(parent) && node === parent.thenStatement) ||
        (isConditionalExpression(parent) && node === parent.whenTrue)
      ) {
        continue;
      }
      const later: ts.Node[] = [];
      forEachChild(parent, (child) => {
        if (child.pos >= node.end) later.push(child);
      });
      for (const child of later) {
        if (isUse(child)) return true;
        if ((isReturnStatement(child) || isThrowStatement(child)) && !isTried(child, body)) {
          return false;
        }
      }
    }
    return false;
  };

  const isAccumulator = (node: ts.Node): node is ts.ParameterDeclaration => {
    if (!isParameter(node) || !isArrowFunction(node.parent)) return false;
    const call = node.parent.parent;
    return (
      node.parent.parameters[0] === node &&
      isIdentifier(node.name) &&
      isCallExpression(call) &&
      call.arguments.length === 2 &&
      call.arguments[0] === node.parent &&
      isPropertyAccessExpression(call.expression) &&
      call.expression.name.text === "reduce"
    );
  };

  const getFilledAccumulator = (
    callback: ts.Expression,
    start: Value,
    scope: Scope,
  ): string | undefined => {
    const accumulator = isArrowFunction(callback) ? callback.parameters[0] : undefined;
    if (accumulator === undefined || !isAccumulator(accumulator) || !start.isFresh) {
      return undefined;
    }
    const name = accumulator.name.getText();
    return !isAssignedIn(callback, name) &&
      hasOwnChange(callback, name) &&
      isDeclaredOnce(callback, name) &&
      getDeclarations(scope.body, name).every(isAccumulator)
      ? name
      : undefined;
  };

  const isDeclaredOnce = (body: ts.Node, name: string) => getDeclarations(body, name).length === 1;

  const isExiting = (statement: ts.Statement): boolean =>
    isReturnStatement(statement) ||
    isThrowStatement(statement) ||
    isBreakStatement(statement) ||
    isContinueStatement(statement) ||
    (isBlock(statement) && statement.statements.some(isExiting)) ||
    (isIfStatement(statement) &&
      statement.elseStatement !== undefined &&
      isExiting(statement.thenStatement) &&
      isExiting(statement.elseStatement));

  const result = (
    mName: string,
    wName: string,
    value: string,
    changed: readonly string[] = [],
    locals: Locals = new Map(),
  ) =>
    `[type |-> "ok", m |-> ${mName}, w |-> ${wName}, v |-> ${value}${changed.length === 0 ? "" : `, o |-> <<${changed.map((name) => locals.get(name)).join(", ")}>>, u |-> <<${changed.map((name) => locals.get(getFlag(name))).join(", ")}>>`}]`;

  const isAssignedIn = (body: ts.Node, name: string): boolean => {
    const isAssigned = (node: ts.Node): boolean => {
      const target =
        isBinaryExpression(node) && isAssignment(node.operatorToken.kind)
          ? node.left
          : isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)
            ? node.operand
            : undefined;
      const targets =
        target !== undefined && isArrayLiteralExpression(target) ? target.elements : [target];
      return (
        (targets.some((part) => part !== undefined && isIdentifier(part) && part.text === name) &&
          (isBinaryExpression(node) || isStepping(node))) ||
        (forEachChild(node, isAssigned) ?? false)
      );
    };
    return isAssigned(body);
  };

  const isStepping = (node: ts.Node): node is SteppingExpression =>
    (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
    (node.operator === SK.PlusPlusToken || node.operator === SK.MinusMinusToken);

  const carryLocals = (scope: Scope, locals: Locals): Locals =>
    scope.assignable === undefined || scope.assignable.size === 0
      ? scope.locals
      : new Map(
          [...scope.locals].map((local) => [
            local[0],
            scope.assignable?.has(local[0]) ? (locals.get(local[0]) ?? local[1]) : local[1],
          ]),
        );

  const getAssigned = (node: ts.Node, scope: Scope) =>
    [...(scope.assignable ?? [])].filter(
      (name) =>
        isAssignedIn(node, name) ||
        isContentChangedIn(node, scope.body, name.replace(LOCAL_ROOT, "")),
    );

  const hasOwnChange = (body: ts.Node, name: string): boolean => {
    const isChanged = (node: ts.Node): boolean => {
      const changes = getChanges(node, body);
      return (
        (changes !== "any" && changes.some((change) => change.root === `${LOCAL_ROOT}${name}`)) ||
        (forEachChild(node, isChanged) ?? false)
      );
    };
    return isChanged(body);
  };

  const isContentChangedIn = (area: ts.Node, body: ts.Node, name: string): boolean => {
    const isChanged = (node: ts.Node): boolean => {
      const changes = getChanges(node, body);
      return (
        changes === "any" ||
        changes.some((change) => change.root === `${LOCAL_ROOT}${name}`) ||
        (forEachChild(node, isChanged) ?? false)
      );
    };
    return isChanged(area);
  };

  const leaveWith =
    (type: string, assigned: readonly string[]): Rest =>
    (mName, wName, locals) =>
      `[type |-> "${type}", m |-> ${mName}, w |-> ${wName}, v |-> Undefined${assigned.length === 0 ? "" : `, l |-> <<${assigned.map((name) => locals.get(name)).join(", ")}>>`}]`;

  const continueFrom = (
    text: string,
    type: string,
    assigned: readonly string[],
    scope: Scope,
    next: Rest,
  ): string | undefined => {
    const joined = fresh("j");
    const locals = new Map(scope.locals);
    for (const [index, name] of assigned.entries()) locals.set(name, `${joined}.l[${index + 1}]`);
    const tail = next(`${joined}.m`, `${joined}.w`, locals);
    return tail === undefined
      ? undefined
      : `LET ${joined} == ${text}\n  IN IF ${joined}.type # "${type}" THEN ${joined} ELSE\n  ${tail}`;
  };

  const getStores = (body: ts.Node, name: string) => {
    const stores: ts.BinaryExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (
        isBinaryExpression(node) &&
        node.operatorToken.kind === SK.EqualsToken &&
        isIdentifier(node.right) &&
        node.right.text === name
      ) {
        stores.push(node);
      }
      forEachChild(node, visit);
    };
    visit(body);
    return stores;
  };

  const isReturned = (node: ts.Node): boolean => {
    let current = node;
    for (;;) {
      if (isReturnStatement(current.parent)) return true;
      if (
        !(
          isParenthesizedExpression(current.parent) ||
          (isConditionalExpression(current.parent) && current.parent.condition !== current)
        )
      )
        return false;
      current = current.parent;
    }
  };

  const compileNext = (
    target: ts.Identifier,
    initializer: ts.Expression,
    scope: Scope,
  ): string | undefined => {
    if (
      !isDeclaredOnce(scope.body, target.text) ||
      isContentChangedIn(scope.body, scope.body, target.text)
    ) {
      return undefined;
    }
    if (scope.movable !== undefined) {
      return isOnlyRead(scope.body, target, isReturned)
        ? compileReplacement(initializer, [scope.movable], scope)
        : undefined;
    }
    const [store, ...others] = getStores(scope.body, target.text);
    const replaced = store && getNamedPath(store.left);
    return replaced === undefined ||
      others.length > 0 ||
      replaced.some((step) => step.startsWith("[")) ||
      scope.locals.has(replaced[0]) ||
      !isStateName(replaced[0], scope.body) ||
      !isOnlyRead(scope.body, target, (node) => node === store.right) ||
      isChangedAfter(
        scope.body,
        scope.body,
        initializer.getEnd(),
        replaced[0],
        0,
        (node) => node === store,
      )
      ? undefined
      : compileReplacement(initializer, replaced, scope);
  };

  const isUnreadAfter = (declaration: ts.VariableDeclaration, change: ts.Node, body: ts.Node) => {
    for (let node = change; !isContained(declaration, node); node = node.parent) {
      if (isFunctionLike(node) || isIterationStatement(node, false)) return false;
    }
    const names = getBoundNames(declaration.name);
    const isShadowed = (name: string, node: ts.Node): boolean => {
      let current = node;
      for (;;) {
        if (isContained(declaration, current)) return false;
        if (
          isFunctionLike(current) &&
          current.parameters.some((parameter) => getBoundNames(parameter.name).includes(name))
        )
          return true;
        current = current.parent;
      }
    };
    const isRead = (node: ts.Node): boolean =>
      (isIdentifier(node) &&
        node.pos >= change.end &&
        names.includes(node.text) &&
        !isNameOnly(node) &&
        !isShadowed(node.text, node.parent)) ||
      (forEachChild(node, isRead) ?? false);
    return !isRead(body);
  };

  const compileDeclarations = (
    list: ts.VariableDeclarationList,
    scope: Scope,
    rest: (inner: Scope) => string | undefined,
  ): string | undefined => {
    const declarations = list.declarations;
    const isLet = (list.flags & NF.BlockScoped) === NF.Let;
    if (
      (!isLet && (list.flags & NF.BlockScoped) !== NF.Const) ||
      declarations.some(
        (declaration) =>
          declaration.initializer === undefined && (!isLet || !isIdentifier(declaration.name)),
      )
    ) {
      return undefined;
    }
    const locals = new Map(scope.locals);
    const held = new Set(scope.fresh);
    const assignable = new Set(scope.assignable);
    const owned = new Set(scope.owned);
    const places = new Map(scope.places);
    const lines: string[] = [];
    const names: string[] = [];
    for (const declaration of declarations) {
      const initializer = declaration.initializer;
      const inner = { ...scope, locals, places };
      const target = declaration.name;
      if (isIdentifier(target) && findLocalFunction(target) !== undefined) continue;
      const isReading =
        !isLet &&
        isIdentifier(target) &&
        isDeclaredOnce(scope.body, target.text) &&
        isOnlyRead(scope.body, target) &&
        !isChangedAfter(scope.body, scope.body, declaration.getEnd(), undefined, 0);
      const moved =
        initializer === undefined || isLet || isReading || !isIdentifier(target)
          ? undefined
          : compileNext(target, initializer, inner);
      const value: Value | undefined =
        initializer === undefined || moved !== undefined
          ? { text: moved ?? "Undefined", isFresh: true }
          : ((isArrayBindingPattern(target) ? compileIterator(initializer, inner) : undefined) ??
            (isReading ? compileBorrowed : compileExpression)(initializer, inner));
      if (value === undefined) return undefined;
      const name = fresh("l");
      const assigned = getBoundNames(target).filter(
        (text) => isLet && isAssignedIn(scope.body, text),
      );
      const isContentChanged =
        isIdentifier(target) &&
        !isAssignedIn(scope.body, target.text) &&
        getPathRoot(target, scope.body)?.root === `${LOCAL_ROOT}${target.text}` &&
        hasOwnChange(scope.body, target.text);
      const isAssigned = assigned.length > 0 || isContentChanged;
      if (isAssigned && (!isIdentifier(target) || !isDeclaredOnce(scope.body, target.text))) {
        return undefined;
      }
      const path =
        value.isFresh || isAssigned || initializer === undefined
          ? undefined
          : getPath(initializer, inner);
      if (
        path !== undefined &&
        path.keys.length > 0 &&
        isIdentifier(target) &&
        (scope.isLocating === true ||
          getFate(
            scope.body,
            scope.body,
            declaration.getEnd(),
            path.root,
            path.keys.length,
            declaration,
          ) === "written")
      ) {
        const keys = path.keys.map((key, index) => {
          const local = `${target.text}#${declaration.pos}#${index}`;
          if (isConstant(key)) {
            locals.set(local, key);
            return local;
          }
          const keyName = fresh("k");
          lines.push(`${keyName} == ${key}`);
          names.push(keyName);
          locals.set(local, keyName);
          return local;
        });
        const isFound = path.isFound === true;
        const isLocal = path.root.startsWith(LOCAL_ROOT);
        const place = { m: isLocal ? "" : scope.m, root: path.root, keys, isFound };
        places.set(target, place);
        lines.push(`${name} == ${isFound ? readPlace(place, inner) : value.text}`);
        names.push(name);
        locals.set(target.text, name);
        continue;
      }
      const isHeld =
        value.isFresh ||
        isReading ||
        (initializer !== undefined &&
          !isAssigned &&
          value.isCopy !== true &&
          !isChangedAfter(
            scope.body,
            scope.body,
            declaration.getEnd(),
            path?.root,
            path?.keys.length ?? 0,
            (change) => isUnreadAfter(declaration, change, scope.body),
          ));
      lines.push(
        `${name} == ${isHeld || !isIdentifier(target) ? value.text : getOwned(value, scope)}`,
      );
      if (isIdentifier(target) && isAssigned) {
        assignable.add(target.text);
        owned.add(target.text);
      } else if (
        isIdentifier(target) &&
        (value.isFresh || (value.isCopy === true && !isHeld)) &&
        isDeclaredOnce(scope.body, target.text)
      ) {
        held.add(name);
      }
      const bound = bindName(target, name, { isHeld }, inner);
      if (bound === undefined) return undefined;
      lines.push(...bound.lines);
      names.push(name, ...bound.names);
      for (const [text, local] of bound.locals) {
        locals.set(text, local);
        if (
          (bound.fresh.has(local) ||
            (value.isFresh &&
              isArrayBindingPattern(target) &&
              target.elements.every(
                (element) =>
                  isOmittedExpression(element) ||
                  (isIdentifier(element.name) && element.initializer === undefined),
              ))) &&
          isDeclaredOnce(scope.body, text)
        ) {
          held.add(local);
        }
      }
    }
    const body = rest({ ...scope, locals, assignable, owned, places, fresh: held });
    return body === undefined || lines.length === 0
      ? body
      : `LET ${lines.join("\n      ")}\n  IN IF ${names.map((name) => `${name}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE\n  ${body}`;
  };

  const compileLoop = (
    loop: Loop,
    node: ts.Node,
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    if (!options.isLoopNative) return undefined;
    const operator = fresh("Loop");
    const assigned = getAssigned(node, scope);
    const mName = fresh("m");
    const wName = fresh("w");
    const count = fresh("n");
    const list = loop.element === undefined ? undefined : fresh("e");
    const leave = leaveWith(operator, assigned);
    const inner: Scope = {
      ...scope,
      label: undefined,
      labels:
        scope.label === undefined
          ? scope.labels
          : new Map([...(scope.labels ?? []), [scope.label, leave]]),
      m: mName,
      w: wName,
      fresh: new Set(),
      owned: new Set(),
      params: undefined,
      locals: new Map([...scope.locals.keys()].map((name) => [name, fresh("p")])),
      fields:
        scope.fields &&
        new Map(
          [...scope.fields].map((parameter) => [
            parameter[0],
            new Map([...parameter[1].keys()].map((field) => [field, fresh("p")])),
          ]),
        ),
    };
    const getArguments = (from: Scope, locals: Locals) => [
      ...(list === undefined ? [] : [from === scope ? (loop.element?.list ?? "") : list]),
      ...locals.values(),
      ...[...(from.fields?.values() ?? [])].flatMap((fields) => [...fields.values()]),
    ];
    const repeat: Rest = (nextM, nextW, locals) =>
      `${operator}(${[nextM, nextW, `${count} + 1`, ...getArguments(inner, carryLocals(inner, locals))].join(", ")})`;
    const test = (from: Scope, whenTrue: Rest): string | undefined => {
      if (loop.condition === undefined) return whenTrue(from.m, from.w, from.locals);
      const condition = compileExpression(loop.condition, from);
      const body = whenTrue(from.m, from.w, from.locals);
      const name = fresh("c");
      return condition === undefined || body === undefined
        ? undefined
        : `LET ${name} == ${condition.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN\n  ${body}\n  ELSE ${leave(from.m, from.w, from.locals)}`;
    };
    const onContinue: Rest = (nextM, nextW, locals) => {
      const from = { ...inner, m: nextM, w: nextW, locals: carryLocals(inner, locals) };
      if (loop.isBodyFirst === true) return test(from, repeat);
      return loop.increment === undefined
        ? repeat(nextM, nextW, from.locals)
        : compileEffect(loop.increment, from, repeat, state);
    };
    const element = fresh("l");
    const walk = loop.element?.walk;
    const taken =
      walk === undefined
        ? undefined
        : bindName(
            walk.variable,
            loop.element?.isPaired === true ? `${element}.elems[1]` : element,
            { isHeld: true },
            inner,
          );
    if (walk !== undefined && taken === undefined) return undefined;
    if (walk?.key !== undefined) taken?.locals.set(walk.key.text, `${element}.elems[2]`);
    const place = loop.element?.place;
    const isVisit = walk?.kind === "visit";
    const bodyScope: Scope = {
      ...inner,
      isInCallback: isVisit || inner.isInCallback,
      exits: isVisit ? { onReturn: onContinue } : { onBreak: leave, onContinue },
      locals: new Map([
        ...inner.locals,
        ...(taken?.locals ?? []),
        ...(place === undefined
          ? []
          : [
              [
                operator,
                loop.element?.isPaired === true ? `${element}.elems[3]` : `IntV(${count})`,
              ] as const,
            ]),
      ]),
      places:
        walk === undefined || place === undefined || !isIdentifier(walk.variable)
          ? inner.places
          : new Map([
              ...(inner.places ?? []),
              [
                walk.variable,
                { m: "", root: place.root, keys: [...place.keys, operator], isFound: false },
              ],
            ]),
    };
    const body = loop.body;
    const compileOnce = () =>
      isExpression(body)
        ? compileEffect(body, bodyScope, onContinue, state)
        : compileStatements([body], bodyScope, onContinue, state);
    const once = loop.isBodyFirst === true ? compileOnce() : test(inner, compileOnce);
    if (once === undefined) return undefined;
    const formals = [mName, wName, count, ...getArguments(inner, inner.locals)];
    state.loops.push(
      `RECURSIVE ${operator}(${formals.map(() => "_").join(", ")})`,
      `${operator}(${formals.join(", ")}) ==\n  ${
        list === undefined
          ? `IF ${count} = ${LOOP_LIMIT} THEN LBail ELSE\n  ${once}`
          : `IF ${count} = Len(${list}) THEN ${leave(mName, wName, inner.locals)} ELSE\n  LET ${element} == ${list}[${count} + 1] IN\n  ${taken === undefined ? once : openBound(taken, once)}`
      }`,
    );
    return continueFrom(
      `${operator}(${[scope.m, scope.w, "0", ...getArguments(scope, scope.locals)].join(", ")})`,
      operator,
      assigned,
      scope,
      next,
    );
  };

  const compileForOf = (
    node: ts.ForOfStatement,
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    if (node.awaitModifier !== undefined || !isVariableDeclarationList(node.initializer)) {
      return undefined;
    }
    const blockFlags = node.initializer.flags & NF.BlockScoped;
    return blockFlags === NF.Let || blockFlags === NF.Const
      ? compileWalk(getIteration(node, node.initializer.declarations[0]), scope, next, state)
      : undefined;
  };

  const compileForIn = (
    node: ts.ForInStatement,
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    if (!isVariableDeclarationList(node.initializer)) return undefined;
    const blockFlags = node.initializer.flags & NF.BlockScoped;
    const binder = node.initializer.declarations[0];
    const object = compileBorrowed(node.expression, scope);
    const isResized = (area: ts.Node): boolean =>
      isDeleteExpression(area) ||
      (isCallExpression(area) && getChanges(area, scope.body).length > 0) ||
      (forEachChild(area, isResized) ?? false);
    if (
      (blockFlags !== NF.Let && blockFlags !== NF.Const) ||
      !isIdentifier(binder.name) ||
      isAssignedIn(node.statement, binder.name.text) ||
      object === undefined ||
      isResized(node.statement)
    ) {
      return undefined;
    }
    const list = fresh("e");
    const loop = compileLoop(
      {
        body: node.statement,
        element: {
          walk: {
            node,
            list: node.expression,
            binder,
            variable: binder.name,
            body: node.statement,
            kind: "elements",
          },
          list,
          isPaired: false,
        },
      },
      node,
      scope,
      next,
      state,
    );
    return (
      loop &&
      `LET ${list} == LArrayElems(LObjectKeys(${openHeld(object.text)})) IN IF Len(${list}) > ${LOOP_LIMIT} \\/ (Len(${list}) = 1 /\\ ${list}[1].type = "bail") THEN LBail ELSE\n  ${loop}`
    );
  };

  const isOwnKey = (key: ts.Expression, walk: Walk, own: ts.BindingName | undefined) => {
    if (!isIdentifier(key) || own === undefined || !isIdentifier(own) || key.text !== own.text) {
      return false;
    }
    const binder = findBinder(key.text, key, walk.node);
    return binder === walk.binder || binder?.name === own;
  };

  const isSameList = (list: ts.Expression, visited: ts.Expression, body: ts.Node) => {
    const path = getNamedPath(list);
    const own = getNamedPath(visited);
    return (
      path !== undefined &&
      path.length === own?.length &&
      path.every((step, index) => step === own[index] && !step.startsWith("[")) &&
      getPathRoot(list, body)?.root === getPathRoot(visited, body)?.root
    );
  };

  const isOwnRemoval = (node: ts.Node, walk: Walk, body: ts.Node): boolean => {
    const own = walk.key ?? (walk.kind === "elements" ? walk.variable : undefined);
    return isDeleteExpression(node)
      ? walk.isObject === true &&
          isElementAccessExpression(node.expression) &&
          isSameList(node.expression.expression, walk.list, body) &&
          isOwnKey(node.expression.argumentExpression, walk, own)
      : walk.isObject !== true &&
          isCallExpression(node) &&
          node.arguments.length === 1 &&
          isPropertyAccessExpression(node.expression) &&
          node.expression.name.text === "delete" &&
          isSameList(node.expression.expression, walk.list, body) &&
          isOwnKey(node.arguments[0], walk, own);
  };

  const isOwnUpdate = (node: ts.Node, walk: Walk, body: ts.Node): boolean => {
    const keyed = getIterated(walk.list, "keys");
    return (
      walk.isObject !== true &&
      isCallExpression(node) &&
      node.arguments.length === 2 &&
      isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "set" &&
      isSameList(node.expression.expression, keyed ?? walk.list, body) &&
      isOwnKey(node.arguments[0], walk, keyed === undefined ? walk.key : walk.variable)
    );
  };

  const getListRoots = (node: ts.Expression, scope: Scope): string[] | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getListRoots(node.expression, scope);
    }
    if (isArrayLiteralExpression(node) && node.elements.length === 0) return [];
    const sides = isConditionalExpression(node)
      ? [node.whenTrue, node.whenFalse]
      : isBinaryExpression(node) &&
          (node.operatorToken.kind === SK.QuestionQuestionToken ||
            node.operatorToken.kind === SK.BarBarToken)
        ? [node.left, node.right]
        : undefined;
    if (sides === undefined) {
      const path = getPath(node, scope);
      return path && [path.root];
    }
    const [first, second] = sides.map((side) => getListRoots(side, scope));
    return first && second && [...first, ...second];
  };

  const compileWalk = (
    given: Walk,
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    if (given.isObject === true && !isRealmGlobal("Object", scope)) return undefined;
    const filtered = given.isObject === true ? undefined : getFiltered(given.list);
    const path = getPath(filtered?.list ?? given.list, scope);
    const isRemoval = (node: ts.Node) =>
      filtered === undefined && isOwnRemoval(node, given, scope.body);
    const isPlaced =
      path !== undefined &&
      isIdentifier(given.variable) &&
      getFate(
        given.body,
        scope.body,
        given.body.getStart(),
        path.root,
        path.keys.length + 1,
        undefined,
        isRemoval,
      ) === "written";
    const walk: Walk =
      given.kind === "pairs" && !isPlaced
        ? { ...given, variable: given.binder.name, key: undefined, kind: "elements" }
        : given;
    const names = [
      ...getBoundNames(walk.variable),
      ...(walk.key === undefined ? [] : [walk.key.text]),
    ];
    if (names.some((name) => isAssignedIn(walk.body, name))) return undefined;
    const source =
      compileIterator(walk.list, scope) ??
      (isPlaced && filtered !== undefined
        ? compileExpression(filtered.list, scope)
        : compileExpression(walk.list, scope));
    const roots = filtered === undefined ? getListRoots(walk.list, scope) : undefined;
    const hasRemoval = (node: ts.Node): boolean =>
      isRemoval(node) || (forEachChild(node, hasRemoval) ?? false);
    const isIgnored = hasRemoval(given.body)
      ? isRemoval
      : (node: ts.Node) => filtered === undefined && isOwnUpdate(node, given, scope.body);
    const isChanged = (root: string | undefined, depth: number) =>
      isChangedAfter(walk.node, scope.body, walk.node.getStart(), root, depth, isIgnored);
    if (
      source === undefined ||
      (!source.isFresh &&
        !isPlaced &&
        (walk.isObject === true
          ? isChanged(path?.root, path === undefined ? 0 : path.keys.length + 1)
          : roots === undefined
            ? isChanged(undefined, 0)
            : roots.some((root) => isChanged(root, 0))))
    ) {
      return undefined;
    }
    const isFilter = isPlaced && filtered !== undefined;
    const test = isFilter
      ? compileCallback(filtered.callback, scope, { isOwned: false })
      : undefined;
    if (isFilter && test === undefined) return undefined;
    const isPaired =
      walk.isObject === true ||
      isFilter ||
      walk.kind === "pairs" ||
      walk.kind === "entries" ||
      (walk.kind === "visit" && (isPlaced || walk.key !== undefined));
    const list = fresh("e");
    const keys = isPlaced ? path.keys.map((key) => ({ name: fresh("k"), key })) : [];
    const loop = compileLoop(
      {
        body: walk.body,
        element: {
          walk,
          list,
          isPaired,
          place: isPlaced ? { root: path.root, keys: keys.map((held) => held.name) } : undefined,
        },
      },
      walk.node,
      {
        ...scope,
        locals: new Map([...scope.locals, ...keys.map((held) => [held.name, held.name] as const)]),
      },
      next,
      state,
    );
    if (loop === undefined) return undefined;
    const isLocal = isIdentifier(walk.list) && scope.locals.has(walk.list.text);
    const elementsOf = openHeld(source.text);
    const elements = isPaired
      ? walk.isObject === true
        ? `LObjectVisited(${elementsOf})`
        : walk.kind === "pairs"
          ? `LMapEntries(${elementsOf})`
          : `LEntries(${elementsOf})`
      : walk.kind === "visit"
        ? `LVisited(${elementsOf})`
        : source.isFresh || isLocal || roots !== undefined
          ? `LSpreadElemsOwned(${elementsOf})`
          : `LSpreadElems(${elementsOf})`;
    const chosen = test === undefined ? elements : `LChosenEntries(${elements}, ${test.text})`;
    return `LET ${[...keys.map((held) => `${held.name} == ${held.key}`), `${list} == ${chosen}`].join("\n      ")} IN IF ${keys.map((held) => `${held.name}.type = "bail" \\/ `).join("")}Len(${list}) > ${LOOP_LIMIT} \\/ (Len(${list}) = 1 /\\ ${list}[1].type = "bail") THEN LBail ELSE\n  ${loop}`;
  };

  const compileSwitch = (
    node: ts.SwitchStatement,
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    const value = compileExpression(node.expression, scope);
    if (value === undefined) return undefined;
    const clauses = node.caseBlock.clauses;
    const type = fresh("Switch");
    const assigned = getAssigned(node, scope);
    const leave = leaveWith(type, assigned);
    const inner = { ...scope, exits: { ...scope.exits, onBreak: leave } };
    const compileClause = (index: number): string | undefined => {
      let current = index;
      for (;;) {
        const clause = clauses[current];
        if (clause === undefined) return leave(scope.m, scope.w, scope.locals);
        if (clause.statements.length === 0) {
          current = current + 1;
          continue;
        }
        return current === clauses.length - 1 || clause.statements.some(isExiting)
          ? compileStatements(clause.statements, inner, leave, state)
          : undefined;
      }
    };
    const defaultIndex = clauses.findIndex(isDefaultClause);
    const subject = fresh("v");
    let text = compileClause(defaultIndex === -1 ? clauses.length : defaultIndex);
    for (let index = clauses.length - 1; index >= 0; index -= 1) {
      const clause = clauses[index];
      if (isDefaultClause(clause)) continue;
      const test = compileExpression(clause.expression, scope);
      const body = compileClause(index);
      if (test === undefined || body === undefined || text === undefined) return undefined;
      const name = fresh("c");
      text = `LET ${name} == LStrict(${subject}, ${test.text}) IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN\n  ${body}\n  ELSE ${text}`;
    }
    return text === undefined
      ? undefined
      : continueFrom(
          `LET ${subject} == ${value.text} IN IF ${subject}.type = "bail" THEN LBail ELSE ${text}`,
          type,
          assigned,
          scope,
          next,
        );
  };

  const compileChoice = (
    node: ts.Node,
    condition: Value | undefined,
    branches: Branches,
    scope: Scope,
    next: Rest,
  ): string | undefined => {
    if (condition === undefined) return undefined;
    const name = fresh("c");
    const assigned = getAssigned(node, scope);
    const branchRest = branches.isJoined ? leaveWith("next", assigned) : next;
    const whenTrue = branches.whenTrue(branchRest);
    const whenFalse = branches.whenFalse(branchRest);
    if (whenTrue === undefined || whenFalse === undefined) return undefined;
    const choice = `LET ${name} == ${condition.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN\n  ${whenTrue}\n  ELSE\n  ${whenFalse}`;
    return branches.isJoined ? continueFrom(choice, "next", assigned, scope, next) : choice;
  };

  const getErrorClasses = (node: ts.Expression, scope: Scope): ErrorClass[] | undefined => {
    const classes: ts.ClassDeclaration[] = [];
    let base: ts.Expression | undefined = node;
    let baseScope = scope;
    while (base !== undefined && isIdentifier(base)) {
      const name: string = base.text;
      if (ERRORS.has(name) && isRealmGlobal(name, baseScope)) {
        return name === "Error" ? [...classes, name] : [...classes, name, "Error"];
      }
      const declaration: ts.ClassDeclaration | undefined = baseScope.locals.has(name)
        ? undefined
        : units.findEntryClass(base);
      if (
        declaration === undefined ||
        classes.includes(declaration) ||
        !declaration.members.every(isErrorMember)
      ) {
        return undefined;
      }
      classes.push(declaration);
      base = declaration.heritageClauses?.find((clause) => clause.token === SK.ExtendsKeyword)
        ?.types[0].expression;
      baseScope = getModuleScope(declaration, scope);
    }
    return undefined;
  };

  const getModuleScope = (body: ts.Node, scope: Scope): Scope => ({
    m: scope.m,
    w: scope.w,
    body,
    fresh: new Set(),
    locals: new Map(),
  });

  const getErrorName = (errorClass: ErrorClass) => {
    if (typeof errorClass === "string") return errorClass;
    const name = errorNames.get(errorClass) ?? fresh("Error");
    errorNames.set(errorClass, name);
    return name;
  };

  const compileError = (
    node: ts.NewExpression | ts.CallExpression,
    classes: ErrorClass[],
    scope: Scope,
  ): CompiledError | undefined => {
    const declarations = classes.filter((errorClass) => typeof errorClass !== "string");
    if (isCallExpression(node) && declarations.length > 0) return undefined;
    const checks: string[] = [];
    const add = (text: string) => {
      const name = fresh("v");
      checks.push(`LET ${name} == ${text} IN IF ~LIsPrimitive(${name}) THEN LBail ELSE`);
      return name;
    };
    const addValues = (values: readonly ts.Expression[], valueScope: Scope) => {
      const compiledValues = compileArguments(values, valueScope, { isOwned: false });
      return compiledValues?.map(add);
    };
    const builds: ErrorBuild[] = [];
    let args = addValues(node.arguments ?? [], scope);
    for (const declaration of declarations) {
      if (args === undefined) return undefined;
      const constructor = declaration.members.find(ts.isConstructorDeclaration);
      const inner = getModuleScope(constructor ?? declaration, scope);
      const locals = new Map<string, string>();
      for (const [index, parameter] of (constructor?.parameters ?? []).entries()) {
        if (!isIdentifier(parameter.name) || parameter.dotDotDotToken !== undefined) {
          return undefined;
        }
        const given: string = args.at(index) ?? "Undefined";
        const fallback =
          parameter.initializer && compileExpression(parameter.initializer, { ...inner, locals });
        if (parameter.initializer !== undefined && fallback === undefined) return undefined;
        locals.set(
          parameter.name.text,
          fallback === undefined
            ? given
            : add(`IF ${given}.type = "undefined" THEN ${fallback.text} ELSE ${given}`),
        );
      }
      const statements = constructor?.body?.statements ?? [];
      const first = statements.at(0);
      const innerScope = { ...inner, locals };
      if (constructor !== undefined) {
        const call = first && isExpressionStatement(first) ? first.expression : undefined;
        if (
          call === undefined ||
          !isCallExpression(call) ||
          call.expression.kind !== SK.SuperKeyword
        ) {
          return undefined;
        }
        args = addValues(call.arguments, innerScope);
      }
      builds.push({ declaration, statements: statements.slice(1), scope: innerScope });
    }
    if (args === undefined) return undefined;
    const empty = getConstant(`Str(${getKey("")})`);
    const given = args.at(0);
    const message =
      given === undefined
        ? empty
        : add(`IF ${given}.type = "undefined" THEN ${empty} ELSE ${given}`);
    if (given !== undefined) checks.push(`IF ${message}.type # "string" THEN LBail ELSE`);
    const builtIn = classes.find((errorClass) => typeof errorClass === "string") ?? "Error";
    const properties = new Map([
      ["name", getConstant(`Str(${getKey(builtIn)})`)],
      ["message", message],
    ]);
    const compileFieldValue = (value: ts.Expression, valueScope: Scope) =>
      CLASS_NAMES.has(value.getText())
        ? { text: `Str(${getKey(declarations.at(0)?.name?.text ?? "")})` }
        : compileExpression(value, valueScope);
    for (const build of builds.reverse()) {
      for (const member of build.declaration.members) {
        if (!isPropertyDeclaration(member) || !isIdentifier(member.name)) continue;
        const name = member.name.text;
        if (member.initializer === undefined) {
          if (properties.has(name)) return undefined;
          continue;
        }
        const value = compileFieldValue(member.initializer, getModuleScope(member, scope));
        if (value === undefined) return undefined;
        properties.set(name, add(value.text));
      }
      for (const statement of build.statements) {
        const assignment = isExpressionStatement(statement) ? statement.expression : undefined;
        if (
          assignment === undefined ||
          !isBinaryExpression(assignment) ||
          assignment.operatorToken.kind !== SK.EqualsToken ||
          !isPropertyAccessExpression(assignment.left) ||
          assignment.left.expression.kind !== SK.ThisKeyword ||
          !isIdentifier(assignment.left.name)
        ) {
          return undefined;
        }
        const value = compileFieldValue(assignment.right, build.scope);
        if (value === undefined) return undefined;
        properties.set(assignment.left.name.text, add(value.text));
      }
    }
    const names = [...properties.keys()];
    if (!names.every((name) => /^\w+$/.test(name))) return undefined;
    return {
      checks,
      text: `[type |-> "error", classes |-> {${classes.map((errorClass) => `"${getErrorName(errorClass)}"`).join(", ")}}, ${names.map((name) => `${ERROR_PROPERTIES.has(name) ? name : `f_${name}`} |-> ${properties.get(name)}`).join(", ")}]`,
    };
  };

  const compileThrow = (node: ts.Expression, scope: Scope): string => {
    const onThrow = scope.onThrow;
    if (onThrow === undefined) return "LBail";
    const caught = getCaught(node, scope);
    if (caught !== undefined) return onThrow(scope.m, scope.w, scope.locals, caught);
    if (isNewExpression(node) || isCallExpression(node)) {
      const classes = getErrorClasses(node.expression, scope);
      if (classes !== undefined) {
        const error = compileError(node, classes, scope);
        return error === undefined
          ? "LBail"
          : `${error.checks.join("\n  ")}\n  ${onThrow(scope.m, scope.w, scope.locals, error.text)}`;
      }
    }
    const thrown = fresh("v");
    const value = compileExpression(node, scope);
    return value === undefined
      ? "LBail"
      : `LET ${thrown} == ${value.text} IN IF ~LIsPrimitive(${thrown}) THEN LBail ELSE ${onThrow(scope.m, scope.w, scope.locals, thrown)}`;
  };

  const compileTry = (
    node: ts.TryStatement,
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    const clause = node.catchClause;
    const finalizer = node.finallyBlock;
    const binder = clause?.variableDeclaration?.name;
    const assigned = getAssigned(node, scope);
    const isMisused = (area: ts.Node): boolean =>
      (isIdentifier(area) &&
        !isNameOnly(area) &&
        getCatchClause(area) === clause &&
        !isCaughtUse(area)) ||
      (forEachChild(area, isMisused) ?? false);
    const isReturning = (area: ts.Node): boolean =>
      isReturnStatement(area) ||
      (!isFunctionLike(area) && (forEachChild(area, isReturning) ?? false));
    if (
      (binder !== undefined && (!isIdentifier(binder) || isMisused(clause?.block ?? node))) ||
      (finalizer !== undefined &&
        (state.changed.length > 0 ||
          isReturning(finalizer) ||
          assigned.some((name) => isMentioned(finalizer, name.replace(LOCAL_ROOT, "")))))
    ) {
      return undefined;
    }
    const type = fresh("Try");
    const thrown = `${type}Throw`;
    const leave = leaveWith(type, assigned);
    const onThrow: Throw = (mName, wName, locals, value) =>
      `[type |-> "${thrown}", m |-> ${mName}, w |-> ${wName}, v |-> ${value}, l |-> <<${assigned.map((name) => locals.get(name)).join(", ")}>>]`;
    const join = (joined: string) =>
      new Map([
        ...scope.locals,
        ...assigned.map((name, index) => [name, `${joined}.l[${index + 1}]`] as const),
      ]);
    const guarded: Scope =
      finalizer === undefined
        ? scope
        : { ...scope, exits: undefined, labels: undefined, onEnd: undefined, isFinalized: true };
    const from = (joined: string, base: Scope): Scope => ({
      ...base,
      m: `${joined}.m`,
      w: `${joined}.w`,
      locals: join(joined),
    });
    let text = compileStatements(node.tryBlock.statements, { ...guarded, onThrow }, leave, state);
    if (text === undefined) return undefined;
    if (clause !== undefined) {
      const caught = fresh("j");
      const inner = from(caught, guarded);
      const handler = compileStatements(
        clause.block.statements,
        {
          ...inner,
          onThrow: finalizer === undefined ? scope.onThrow : onThrow,
          locals:
            binder !== undefined && isIdentifier(binder)
              ? new Map([...inner.locals, [binder.text, `${caught}.v`]])
              : inner.locals,
        },
        leave,
        state,
      );
      if (handler === undefined) return undefined;
      text = `LET ${caught} == ${text}\n  IN IF ${caught}.type = "${thrown}" THEN\n  ${handler}\n  ELSE ${caught}`;
    }
    if (finalizer !== undefined) {
      const ended = fresh("j");
      const last = compileStatements(
        finalizer.statements,
        {
          ...from(ended, scope),
          locals: scope.locals,
          exits: undefined,
          labels: undefined,
          onThrow: undefined,
          onEnd: undefined,
        },
        (mName, wName) => `[${ended} EXCEPT !.m = ${mName}, !.w = ${wName}]`,
        state,
      );
      if (last === undefined) return undefined;
      const left = fresh("j");
      const rethrown =
        scope.onThrow?.(`${left}.m`, `${left}.w`, join(left), `${left}.v`) ?? "LBail";
      text = `LET ${left} == LET ${ended} == ${text}\n  IN IF ${ended}.type = "bail" THEN LBail ELSE\n  ${last}\n  IN IF ${left}.type = "${thrown}" THEN ${rethrown} ELSE ${left}`;
    }
    return continueFrom(text, type, assigned, scope, next);
  };

  const getStoredValue = (node: ts.Expression, entry: ts.Expression): ts.Expression | undefined => {
    let current = node;
    for (;;) {
      if (isParenthesizedExpression(current)) {
        current = current.expression;
        continue;
      }
      if (!isCallExpression(entry)) {
        return isBinaryExpression(current) &&
          current.operatorToken.kind === SK.EqualsToken &&
          current.left.getText() === entry.getText()
          ? skipWrappers(current.right)
          : undefined;
      }
      return isCallExpression(current) &&
        current.questionDotToken === undefined &&
        current.arguments.length === 2 &&
        isPropertyAccessExpression(current.expression) &&
        current.expression.questionDotToken === undefined &&
        current.expression.name.text === "set" &&
        isPropertyAccessExpression(entry.expression) &&
        current.expression.expression.getText() === entry.expression.expression.getText() &&
        current.arguments[0].getText() === entry.arguments[0].getText()
        ? skipWrappers(current.arguments[1])
        : undefined;
    }
  };

  const isEntryRead = (node: ts.Expression) =>
    (isPropertyAccessExpression(node) || isElementAccessExpression(node)
      ? node.questionDotToken === undefined
      : isCallExpression(node) &&
        node.arguments.length === 1 &&
        isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "get") && getContainer(node) !== undefined;

  const isNewContainer = (node: ts.Expression, name: string) =>
    (isArrayLiteralExpression(node) ||
      isObjectLiteralExpression(node) ||
      (isNewExpression(node) &&
        isIdentifier(node.expression) &&
        (node.expression.text === "Map" || node.expression.text === "Set"))) &&
    !isMentioned(node, name);

  const getMissingTest = (node: ts.Expression, name: string) => {
    if (
      isPrefixUnaryExpression(node) &&
      node.operator === SK.ExclamationToken &&
      isIdentifier(node.operand) &&
      node.operand.text === name
    ) {
      return testFalsy;
    }
    if (!isBinaryExpression(node) || !isIdentifier(node.left) || node.left.text !== name) {
      return undefined;
    }
    const isUndefined = isIdentifier(node.right) && node.right.text === "undefined";
    const isNull = node.right.kind === SK.NullKeyword;
    const kind = node.operatorToken.kind;
    if (kind === SK.EqualsEqualsToken && (isUndefined || isNull)) return testNullish;
    return kind === SK.EqualsEqualsEqualsToken && isUndefined ? testUndefined : undefined;
  };

  const getFilling = (
    statement: ts.Statement,
    name: string,
    entry: ts.Expression,
  ): ts.Expression | undefined => {
    const statements = isBlock(statement) ? statement.statements : [statement];
    const [first, second, ...others] = statements.map((inner) =>
      isExpressionStatement(inner) ? skipWrappers(inner.expression) : undefined,
    );
    if (first === undefined || others.length > 0) return undefined;
    const getAssignedValue = (node: ts.Expression | undefined) =>
      node !== undefined &&
      isBinaryExpression(node) &&
      node.operatorToken.kind === SK.EqualsToken &&
      isIdentifier(node.left) &&
      node.left.text === name
        ? skipWrappers(node.right)
        : undefined;
    const assigned = getAssignedValue(first);
    if (statements.length === 2) {
      const stored = second && getStoredValue(second, entry);
      return stored !== undefined && isIdentifier(stored) && stored.text === name
        ? assigned
        : undefined;
    }
    return assigned === undefined
      ? getAssignedValue(getStoredValue(first, entry))
      : getStoredValue(assigned, entry);
  };

  const isApart = (statements: readonly ts.Statement[], entry: ts.Expression): boolean => {
    const key = isCallExpression(entry)
      ? entry.arguments[0]
      : isElementAccessExpression(entry)
        ? entry.argumentExpression
        : undefined;
    const names = new Set<string>();
    const fields = new Set<string>();
    const readNames = (node: ts.Expression): boolean => {
      let current = node;
      for (;;) {
        if (isPropertyAccessExpression(current)) {
          fields.add(current.name.text);
          current = current.expression;
          continue;
        }
        if (isIdentifier(current)) names.add(current.text);
        return isIdentifier(current) || isStringLiteral(current) || isNumericLiteral(current);
      }
    };
    if (key !== undefined && !readNames(key)) return false;
    if (fields.has("length") || fields.has("size")) return false;
    const isRelated = (node: ts.Node, flags: { isInCallback: boolean }): boolean => {
      if (
        isThrowStatement(node) ||
        (!flags.isInCallback &&
          (isReturnStatement(node) || isBreakStatement(node) || isContinueStatement(node)))
      ) {
        return true;
      }
      if (fields.size > 0) {
        const target =
          getAssignedTarget(node) ?? (isDeleteExpression(node) ? node.expression : undefined);
        if (
          target !== undefined &&
          !isIdentifier(target) &&
          !(isPropertyAccessExpression(target) && !fields.has(target.name.text))
        ) {
          return true;
        }
        if (isCallExpression(node) && isAssigning(node)) return true;
      }
      return (
        forEachChild(node, (child) =>
          isRelated(child, { isInCallback: flags.isInCallback || isFunctionLike(node) }),
        ) ?? false
      );
    };
    return !statements.some(
      (statement) =>
        isRelated(statement, { isInCallback: false }) ||
        [...names].some((name) => isAssignedIn(statement, name)),
    );
  };

  const unshared = new Set<ts.VariableDeclaration>();
  const getSharedEntry = (declaration: ts.VariableDeclaration): SharedEntry | undefined => {
    if (unshared.has(declaration)) return undefined;
    const statement = declaration.parent.parent;
    const block = statement.parent;
    if (
      declaration.initializer === undefined ||
      !isIdentifier(declaration.name) ||
      !isVariableStatement(statement) ||
      statement.declarationList.declarations.length !== 1 ||
      !isBlock(block)
    ) {
      return undefined;
    }
    const name = declaration.name.text;
    const initializer = skipWrappers(declaration.initializer);
    const after = block.statements.slice(block.statements.indexOf(statement) + 1);
    if (isEntryRead(initializer)) {
      const filled = after[0];
      if (filled === undefined || !isIfStatement(filled) || filled.elseStatement !== undefined) {
        return undefined;
      }
      const test = getMissingTest(filled.expression, name);
      const initial = getFilling(filled.thenStatement, name, initializer);
      return test === undefined ||
        initial === undefined ||
        !isNewContainer(initial, name) ||
        after.slice(1).some((inner) => isAssignedIn(inner, name))
        ? undefined
        : { entry: initializer, initial, test, between: [], filled };
    }
    if (!isBinaryExpression(initializer) || isAssignedIn(block, name)) return undefined;
    const kind = initializer.operatorToken.kind;
    const isAssigned = kind === SK.QuestionQuestionEqualsToken || kind === SK.BarBarEqualsToken;
    if (!isAssigned && kind !== SK.QuestionQuestionToken && kind !== SK.BarBarToken) {
      return undefined;
    }
    const entry = skipWrappers(initializer.left);
    const initial = skipWrappers(initializer.right);
    if (!isEntryRead(entry) || !isNewContainer(initial, name)) return undefined;
    const test =
      kind === SK.QuestionQuestionEqualsToken || kind === SK.QuestionQuestionToken
        ? testNullish
        : testFalsy;
    if (isAssigned) return { entry, initial, test, between: [] };
    const index = after.findIndex((inner) => {
      const stored = isExpressionStatement(inner) && getStoredValue(inner.expression, entry);
      return stored && isIdentifier(stored) && stored.text === name;
    });
    const between = after.slice(0, Math.max(index, 0));
    return index < 0 || !isApart(between, entry)
      ? undefined
      : { entry, initial, test, between, store: after[index] };
  };

  const getSharedPath = (
    declaration: ts.VariableDeclaration,
    shared: SharedEntry,
    scope: Scope,
  ): PropertyPath | undefined => {
    const target = declaration.name;
    const path = getPath(shared.entry, scope);
    if (
      !isIdentifier(target) ||
      !isDeclaredOnce(scope.body, target.text) ||
      path === undefined ||
      path.keys.length === 0 ||
      compileExpression(shared.entry, scope) === undefined ||
      compileExpression(shared.initial, { ...scope, isStoring: true })?.isFresh !== true
    ) {
      return undefined;
    }
    const store = shared.store;
    const isReachingRoot = (node: ts.Node): boolean =>
      (isIdentifier(node) &&
        !isNameOnly(node) &&
        (node.text === path.root || findFunction(node) !== undefined)) ||
      (forEachChild(node, isReachingRoot) ?? false);
    const isSharingRoot = (node: ts.Node): boolean => {
      if (isIdentifier(node) && !isNameOnly(node) && node.text !== target.text) {
        const functionNode = findFunction(node);
        return functionNode === undefined
          ? getPathRoot(node, scope.body)?.root === path.root
          : compileFunction(functionNode)?.isStateless !== true ||
              functionNode.body === undefined ||
              isReachingRoot(functionNode.body);
      }
      return forEachChild(node, isSharingRoot) ?? false;
    };
    const isStoredTooEarly =
      store !== undefined &&
      (scope.onThrow !== undefined ||
        scope.locals.has(getFlag(path.root.replace(LOCAL_ROOT, ""))) ||
        shared.between.some(isSharingRoot));
    const fate = getFate(
      scope.body,
      scope.body,
      (shared.filled ?? declaration).getEnd(),
      path.root,
      path.keys.length,
      declaration,
      (node) => store !== undefined && isContained(node, store),
    );
    return isStoredTooEarly || fate === "moved" ? undefined : path;
  };

  const compileSharedEntry = (
    declaration: ts.VariableDeclaration,
    shared: SharedEntry,
    path: PropertyPath,
    scope: Scope,
    rest: (inner: Scope) => string | undefined,
    state: FunctionState,
  ): string | undefined => {
    const target = declaration.name;
    const entry = shared.entry;
    const current = compileExpression(entry, scope);
    const initial = compileExpression(shared.initial, { ...scope, isStoring: true });
    if (!isIdentifier(target) || current === undefined || initial === undefined) return undefined;
    const isLocal = path.root.startsWith(LOCAL_ROOT);
    const isWritten = shared.store !== undefined && !isLocal;
    const names = path.keys.map(() => fresh("k"));
    const locals = new Map(scope.locals);
    const keys = names.map((keyName, index) => {
      const local = `${target.text}#${declaration.pos}#${index}`;
      locals.set(local, keyName);
      return local;
    });
    const inner = { ...scope, locals };
    const key = getPresent(names.at(-1));
    const added = fresh("v");
    const keyNode = isCallExpression(entry) ? entry.arguments[0] : undefined;
    const keyValue = keyNode && compileExpression(keyNode, inner);
    const fill = (next: Rest) => {
      const body = updatePath(
        { root: path.root, keys: names.slice(0, -1) },
        inner,
        state,
        (object) =>
          keyValue === undefined
            ? `[c |-> LAssign(${object}, ${key}, ${added}), v |-> Undefined]`
            : `LMethod(${object}, "setOwned", <<${keyValue.text}, ${added}>>)`,
        (changed) => next(changed.m, changed.w, changed.locals),
      );
      return (
        body &&
        `LET ${added} == ${initial.text} IN IF ${added}.type = "bail" THEN LBail ELSE\n  ${body}`
      );
    };
    const body = compileChoice(
      scope.body,
      { text: shared.test(current.text), isFresh: true },
      {
        whenTrue: fill,
        whenFalse: (next) => next(inner.m, isWritten ? "TRUE" : inner.w, inner.locals),
        isJoined: true,
      },
      inner,
      (mName, wName, joined) => {
        const changed = { ...inner, m: mName, w: wName, locals: carryLocals(inner, joined) };
        const place = { m: isLocal ? "" : mName, root: path.root, keys, isFound: false };
        const name = fresh("l");
        const following = rest({
          ...changed,
          locals: new Map([...changed.locals, [target.text, name]]),
          places: new Map([...(scope.places ?? []), [target, place]]),
        });
        return (
          following &&
          `LET ${name} == ${readPlace(place, changed)} IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${following}`
        );
      },
    );
    return (
      body &&
      `LET ${names.map((keyName, index) => `${keyName} == ${path.keys[index]}`).join("\n      ")}\n  IN IF ${names.map((keyName) => `${keyName}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE\n  ${body}`
    );
  };

  const compileStatements = (
    statements: readonly ts.Statement[],
    scope: Scope,
    rest: Rest,
    state: FunctionState,
  ): string | undefined => {
    if (statements.length === 0) return rest(scope.m, scope.w, scope.locals);
    const statement = statements[0];
    const area = getStepArea(statement);
    const step = area && getFirstStep(area, scope);
    if (step !== undefined) {
      return compileFirstStep(
        step,
        scope,
        (inner) => compileStatements(statements, inner, rest, state),
        state,
      );
    }
    const head = getHead(statement);
    const call = head && getFirstCall(head, scope);
    if (call !== undefined && call !== scope.taken?.call) {
      return compileTaken(
        call,
        scope,
        (inner) => compileStatements(statements, inner, rest, state),
        state,
      );
    }
    const thrower = scope.taken === undefined ? getThrowingCall(statement, scope) : undefined;
    if (thrower !== undefined) {
      return compileTaken(
        thrower.call,
        { ...scope, onThrow: thrower.onThrow },
        (inner) => compileStatements(statements, { ...inner, onThrow: scope.onThrow }, rest, state),
        state,
      );
    }
    const after = statements.slice(1);
    const next: Rest = (mName, wName, locals) =>
      compileStatements(
        after,
        { ...scope, m: mName, w: wName, locals: carryLocals(scope, locals), taken: undefined },
        rest,
        state,
      );
    if (
      isEmptyStatement(statement) ||
      (isFunctionDeclaration(statement) &&
        statement.name !== undefined &&
        findLocalFunction(statement.name) !== undefined)
    ) {
      return next(scope.m, scope.w, scope.locals);
    }
    if (isThrowStatement(statement)) return compileThrow(statement.expression, scope);
    if (isTryStatement(statement)) return compileTry(statement, scope, next, state);
    if (isBreakStatement(statement) || isContinueStatement(statement)) {
      const exit =
        statement.label === undefined
          ? isBreakStatement(statement)
            ? scope.exits?.onBreak
            : scope.exits?.onContinue
          : isBreakStatement(statement)
            ? scope.labels?.get(statement.label.text)
            : undefined;
      return exit?.(scope.m, scope.w, scope.locals);
    }
    if (isLabeledStatement(statement)) {
      const body = statement.statement;
      return isIterationStatement(body, false)
        ? compileStatements([body], { ...scope, label: statement.label.text }, next, state)
        : undefined;
    }
    if (isForInStatement(statement)) return compileForIn(statement, scope, next, state);
    if (isForOfStatement(statement)) return compileForOf(statement, scope, next, state);
    if (isSwitchStatement(statement)) return compileSwitch(statement, scope, next, state);
    if (isWhileStatement(statement) || isDoStatement(statement)) {
      return compileLoop(
        {
          body: statement.statement,
          condition: statement.expression,
          isBodyFirst: isDoStatement(statement),
        },
        statement,
        scope,
        next,
        state,
      );
    }
    if (isForStatement(statement)) {
      const initializer = statement.initializer;
      const loop = {
        body: statement.statement,
        condition: statement.condition,
        increment: statement.incrementor,
      };
      const run = (inner: Scope) => compileLoop(loop, statement, inner, next, state);
      if (initializer === undefined) return run(scope);
      return isVariableDeclarationList(initializer)
        ? compileDeclarations(initializer, scope, run)
        : compileEffect(
            initializer,
            scope,
            (mName, wName, locals) => run({ ...scope, m: mName, w: wName, locals }),
            state,
          );
    }
    if (isReturnStatement(statement) && scope.isInCallback === true) {
      const onReturn = scope.exits?.onReturn;
      if (onReturn === undefined || statement.expression === undefined) {
        return onReturn?.(scope.m, scope.w, scope.locals);
      }
      return compileEffect(statement.expression, scope, onReturn, state);
    }
    if (
      isReturnStatement(statement) &&
      statement.expression !== undefined &&
      isProcessExit(statement.expression)
    ) {
      return compileEffect(statement.expression, scope, next, state);
    }
    if (isReturnStatement(statement)) {
      const value =
        statement.expression === undefined
          ? { text: "Undefined", isFresh: true }
          : compileReturned(statement.expression, scope, state);
      if (value === undefined) return undefined;
      if (!value.isFresh) state.isFresh = false;
      if (!value.isFresh && value.isCopy !== true) state.isCopy = false;
      const name = fresh("v");
      const returned = scope.isFinalized === true ? getOwned(value, scope) : value.text;
      return `LET ${name} == ${returned} IN IF ${name}.type = "bail" THEN LBail ELSE ${result(scope.m, scope.w, name, state.changed, scope.locals)}`;
    }
    if (isBlock(statement)) {
      return compileStatements(statement.statements, scope, next, state);
    }
    if (isVariableStatement(statement)) {
      const declaration = statement.declarationList.declarations[0];
      const shared = scope.taken === undefined ? getSharedEntry(declaration) : undefined;
      const path = shared && getSharedPath(declaration, shared, scope);
      if (shared !== undefined && path === undefined) unshared.add(declaration);
      if (shared !== undefined && path !== undefined) {
        return compileSharedEntry(
          declaration,
          shared,
          path,
          scope,
          (inner) =>
            compileStatements(
              after.filter((other) => other !== shared.filled && other !== shared.store),
              inner,
              rest,
              state,
            ),
          state,
        );
      }
      return compileDeclarations(statement.declarationList, scope, (inner) =>
        compileStatements(after, inner, rest, state),
      );
    }
    if (isIfStatement(statement)) {
      const compileBranch = (branch: ts.Statement | undefined) => (follow: Rest) =>
        branch === undefined
          ? follow(scope.m, scope.w, scope.locals)
          : compileStatements([branch], scope, follow, state);
      return compileChoice(
        statement,
        compileExpression(statement.expression, scope),
        {
          whenTrue: compileBranch(statement.thenStatement),
          whenFalse: compileBranch(statement.elseStatement),
          isJoined:
            !isExiting(statement.thenStatement) ||
            (statement.elseStatement !== undefined && !isExiting(statement.elseStatement)),
        },
        scope,
        next,
      );
    }
    if (isExpressionStatement(statement)) {
      return compileEffect(statement.expression, scope, next, state);
    }
    return undefined;
  };

  const compileMutation = (
    node: ts.CallExpression,
    scope: Scope,
    state: FunctionState,
    rest: (changed: Scope, result: string) => string | undefined,
  ): string | undefined => {
    if (
      !isPropertyAccessExpression(node.expression) ||
      !isIdentifier(node.expression.name) ||
      !MUTATORS.has(node.expression.name.text)
    ) {
      return undefined;
    }
    const method = node.expression.name.text;
    const path = getPath(node.expression.expression, scope);
    if (method === "sort") {
      const order = path && compileOrdering(method, node.arguments, scope);
      return (
        order && updatePath(path, scope, state, (object) => `LOrdered(${order(object)})`, rest)
      );
    }
    const values = node.arguments.map((argument) => {
      const value = compileExpression(argument, { ...scope, isStoring: true });
      return value && getMovedValue(argument, value, scope);
    });
    if (path === undefined) return undefined;
    const args: string[] = [];
    for (const value of values) {
      if (value === undefined) return undefined;
      args.push(getOwned(value, scope));
    }
    const isOwned =
      (method === "set" && values.length === 2 && values[1]?.isFresh === true) ||
      (method === "add" && values.length === 1 && values[0]?.isFresh === true);
    return updatePath(
      path,
      scope,
      state,
      (object) =>
        `LMethod(${object}, "${isOwned ? `${method}Owned` : method}", <<${args.join(", ")}>>)`,
      rest,
    );
  };

  const isChangingCall = (node: ts.CallExpression, scope: Scope) =>
    isPropertyAccessExpression(node.expression)
      ? node.expression.questionDotToken === undefined && TAKERS.has(node.expression.name.text)
      : getRunCallee(node.expression, scope)?.isPure === false ||
        getThrowingForm(node.expression, scope) !== undefined;

  const getFirstCall = (node: ts.Expression, scope: Scope): ts.CallExpression | undefined => {
    let current = node;
    for (;;) {
      if (
        isParenthesizedExpression(current) ||
        isNonNullExpression(current) ||
        isAsExpression(current) ||
        isSatisfiesExpression(current) ||
        isPropertyAccessExpression(current) ||
        isElementAccessExpression(current)
      ) {
        current = current.expression;
        continue;
      }
      if (isPrefixUnaryExpression(current)) {
        current = current.operand;
        continue;
      }
      if (isConditionalExpression(current)) {
        current = current.condition;
        continue;
      }
      if (isBinaryExpression(current)) {
        current = isNamedAssignment(current) ? current.right : current.left;
        continue;
      }
      if (!isCallExpression(current) || current.questionDotToken !== undefined) return undefined;
      if (isChangingCall(current, scope)) return current;
      if (!isPropertyAccessExpression(current.expression)) return undefined;
      current = current.expression.expression;
    }
  };

  const getThrowingCall = (statement: ts.Statement, scope: Scope): ThrowingCall | undefined => {
    const onThrow = scope.onThrow;
    const head = isExpressionStatement(statement) ? statement.expression : getHead(statement);
    if (onThrow === undefined || head === undefined) return undefined;
    const guards: string[] = [];
    const read = (node: ts.Expression, types: string): boolean => {
      const value = isIdentifier(node) ? compileExpression(node, scope) : undefined;
      if (value !== undefined) guards.push(`${value.text}.type \\in {${types}}`);
      return value !== undefined;
    };
    const findFirstThrowing = (node: ts.Expression): ts.CallExpression | "none" | undefined => {
      if (
        isParenthesizedExpression(node) ||
        isAsExpression(node) ||
        isNonNullExpression(node) ||
        isSatisfiesExpression(node) ||
        isPropertyAccessExpression(node) ||
        isElementAccessExpression(node)
      ) {
        const found = findFirstThrowing(node.expression);
        return found === "none" &&
          (isPropertyAccessExpression(node) || isElementAccessExpression(node))
          ? undefined
          : found;
      }
      if (isIdentifier(node) || ts.isLiteralExpression(node) || isArrowFunction(node))
        return "none";
      if (isPrefixUnaryExpression(node) && !isStepping(node))
        return findFirstThrowing(node.operand);
      if (isConditionalExpression(node)) return getCall(findFirstThrowing(node.condition));
      if (isBinaryExpression(node)) {
        const kind = node.operatorToken.kind;
        if (isAssignment(kind))
          return isIdentifier(node.left) ? findFirstThrowing(node.right) : undefined;
        const left = findFirstThrowing(node.left);
        return left !== "none" || !(ARITHMETIC.has(kind) || RELATIONS.has(kind))
          ? getCall(left)
          : findFirstThrowing(node.right);
      }
      if (isArrayLiteralExpression(node)) {
        return findIn(node.elements);
      }
      if (!isCallExpression(node) || node.questionDotToken !== undefined) return undefined;
      const callee = node.expression;
      const isMethod = isPropertyAccessExpression(callee) && callee.questionDotToken === undefined;
      const inner =
        isMethod && !read(callee.expression, '"larray", "lset", "lmap"')
          ? getCall(findFirstThrowing(callee.expression))
          : isMethod || isIdentifier(callee)
            ? findIn(node.arguments)
            : undefined;
      if (inner !== "none") return inner;
      return getCallee(callee, scope)?.isPure === true &&
        getThrowingForm(callee, scope) !== undefined
        ? node
        : undefined;
    };
    const getCall = (found: ts.CallExpression | "none" | undefined) =>
      found === "none" ? undefined : found;
    const findIn = (nodes: readonly ts.Expression[]) => {
      for (const node of nodes) {
        const found = isSpreadElement(node)
          ? read(node.expression, '"larray", "lset", "lmap"')
            ? "none"
            : getCall(findFirstThrowing(node.expression))
          : findFirstThrowing(node);
        if (found !== "none") return found;
      }
      return "none";
    };
    const call = getCall(findFirstThrowing(head));
    return call === undefined || call === head
      ? undefined
      : {
          call,
          onThrow: (mName, wName, locals, value) => {
            const text = onThrow(mName, wName, locals, value);
            return guards.length === 0
              ? text
              : `IF ${guards.join(" /\\ ")} THEN ${text} ELSE LBail`;
          },
        };
  };

  const isNamedAssignment = (node: ts.Expression) =>
    isBinaryExpression(node) &&
    node.operatorToken.kind === SK.EqualsToken &&
    isIdentifier(node.left);

  const getHead = (statement: ts.Statement): ts.Expression | undefined => {
    if (isVariableStatement(statement)) {
      return statement.declarationList.declarations[0].initializer;
    }
    if (
      isReturnStatement(statement) ||
      isIfStatement(statement) ||
      isSwitchStatement(statement) ||
      isForOfStatement(statement)
    ) {
      return statement.expression;
    }
    return isExpressionStatement(statement) && isNamedAssignment(statement.expression)
      ? statement.expression
      : undefined;
  };

  const isAlwaysRun = (node: ts.Node, area: ts.Node): boolean => {
    let current = node;
    for (;;) {
      if (current === area) return true;
      const parent = current.parent;
      const isSkippable =
        (isConditionalExpression(parent) && current !== parent.condition) ||
        (isBinaryExpression(parent) &&
          current === parent.right &&
          (LOGICAL.has(parent.operatorToken.kind) ||
            [SK.AmpersandAmpersandToken, SK.BarBarToken, SK.QuestionQuestionToken].includes(
              parent.operatorToken.kind,
            ))) ||
        ts.isOptionalChain(parent) ||
        isBindingElement(parent);
      if (isSkippable) return false;
      current = parent;
    }
  };

  const isSeparatePath = (node: ts.Expression, other: ts.Expression) => {
    const path = getNamedPath(node);
    const steps = getNamedPath(other);
    return (
      path !== undefined &&
      steps !== undefined &&
      steps.some(
        (step, index) =>
          index < path.length &&
          step !== path[index] &&
          !`${step}${path[index]}`.includes("[") &&
          steps.slice(0, index).every((earlier) => !earlier.startsWith("[")),
      )
    );
  };

  const getWholePath = (node: ts.Expression): ts.Expression => {
    let current = node;
    while (
      (isPropertyAccessExpression(current.parent) || isElementAccessExpression(current.parent)) &&
      current.parent.expression === current
    )
      current = current.parent;
    return current;
  };

  const isCalledAfter = (callee: ts.Expression, target: ts.Expression) =>
    isCallExpression(callee.parent) &&
    callee.parent.expression === callee &&
    callee.parent.end > target.pos;

  const isDisturbing = (node: ts.Node, target: ts.Expression): boolean => {
    if (node.pos >= target.parent.pos) return false;
    if (
      node.end <= target.parent.pos &&
      isIdentifier(node) &&
      !isNameOnly(node) &&
      ((findFunction(node) !== undefined && !isCalledAfter(node, target)) ||
        (node.text === getNamedPath(target)?.[0] && !isSeparatePath(target, getWholePath(node))))
    ) {
      return true;
    }
    return forEachChild(node, (child) => isDisturbing(child, target)) ?? false;
  };

  const getFirstStep = (area: ts.Node, scope: Scope) => {
    if (scope.taken !== undefined) return undefined;
    const find = (node: ts.Node): SteppingExpression | undefined =>
      isStepping(node)
        ? node
        : isFunctionLike(node) || isClassLike(node)
          ? undefined
          : forEachChild(node, find);
    const step = find(area);
    return step !== undefined && isAlwaysRun(step, area) && !isDisturbing(area, step.operand)
      ? step
      : undefined;
  };

  const getStepArea = (statement: ts.Statement): ts.Node | undefined =>
    isExpressionStatement(statement)
      ? isStepping(statement.expression)
        ? undefined
        : statement.expression
      : isVariableStatement(statement)
        ? statement.declarationList
        : getHead(statement);

  const compileFirstStep = (
    step: SteppingExpression,
    scope: Scope,
    rest: (inner: Scope) => string | undefined,
    state: FunctionState,
  ): string | undefined => {
    const before = compileExpression(step.operand, scope);
    if (before === undefined) return undefined;
    return compileEffect(
      step,
      scope,
      (mName, wName, locals) => {
        const changed = { ...scope, m: mName, w: wName, locals };
        const text = isPrefixUnaryExpression(step)
          ? compileExpression(step.operand, changed)?.text
          : `LPlus(${before.text})`;
        return text && rest({ ...changed, taken: { call: step, value: { text, isFresh: true } } });
      },
      state,
    );
  };

  const compileTaken = (
    call: ts.CallExpression,
    scope: Scope,
    rest: (inner: Scope) => string | undefined,
    state: FunctionState,
  ): string | undefined => {
    const callee = getRunCallee(call.expression, scope);
    const functionNode = getCalleeNode(call.expression, scope);
    if (callee === undefined || functionNode === undefined) {
      return compileMutation(call, scope, state, (changed, taken) =>
        rest({ ...changed, taken: { call, value: { text: taken, isFresh: true } } }),
      );
    }
    return compileInvocation(call, callee, functionNode, scope, state, (changed, value) =>
      rest({ ...changed, taken: { call, value } }),
    );
  };

  const compileStores = (
    targets: readonly ts.Expression[],
    sources: readonly ts.Expression[],
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    if (
      targets.length !== sources.length ||
      targets.some((target) => !isIdentifier(target) && getContainer(target) === undefined)
    ) {
      return undefined;
    }
    const isMoving = isPermuting(targets, sources);
    const lines: string[] = [];
    const names: string[] = [];
    for (const source of sources) {
      const value = isSpreadElement(source) ? undefined : compileExpression(source, scope);
      if (value === undefined) return undefined;
      const name = fresh("v");
      names.push(name);
      lines.push(`${name} == ${isMoving ? value.text : getOwned(value, scope)}`);
    }
    const storeFrom = (index: number, from: Scope): string | undefined => {
      const target = targets[index];
      if (target === undefined) return next(from.m, from.w, from.locals);
      const path = getPath(target, from);
      return path === undefined ||
        path.isFound === true ||
        (isIdentifier(target) && !isReassignable(target, scope))
        ? undefined
        : updatePath(
            { root: path.root, keys: path.keys.slice(0, -1) },
            from,
            state,
            (object) =>
              `[c |-> ${path.keys.length === 0 ? names[index] : `LAssign(${object}, ${path.keys.at(-1)}, ${names[index]})`}, v |-> Undefined]`,
            (changed) => storeFrom(index + 1, changed),
          );
    };
    const body = storeFrom(0, scope);
    return (
      body &&
      `LET ${lines.join("\n      ")}\n  IN IF ${names.map((name) => `${name}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE\n  ${body}`
    );
  };

  const getAssigning = (node: ts.Expression): ts.BinaryExpression | undefined => {
    let current = node;
    while (
      isParenthesizedExpression(current) ||
      isNonNullExpression(current) ||
      isPropertyAccessExpression(current) ||
      isElementAccessExpression(current)
    )
      current = current.expression;
    return isBinaryExpression(current) && LOGICAL.has(current.operatorToken.kind)
      ? current
      : undefined;
  };

  const getReceiver = (node: ts.Expression) =>
    isCallExpression(node) && node.questionDotToken === undefined
      ? isPropertyAccessExpression(node.expression)
        ? node.expression.expression
        : undefined
      : isBinaryExpression(node) && isAssignment(node.operatorToken.kind)
        ? node.left
        : isStepping(node)
          ? node.operand
          : isDeleteExpression(node)
            ? node.expression
            : undefined;

  const isReassignable = (target: ts.Identifier, scope: Scope) =>
    isBinding(target, scope)
      ? mutable.has(target.text)
      : scope.assignable?.has(target.text) === true && isAssignedIn(scope.body, target.text);

  const isPermuting = (targets: readonly ts.Expression[], sources: readonly ts.Expression[]) => {
    const getTexts = (nodes: readonly ts.Expression[]) =>
      nodes.map((node) => node.getText().replaceAll("!", "")).sort();
    const texts = getTexts(targets);
    const roots = new Set(targets.map((target) => getRootName(target)));
    const isReadingRoot = (node: ts.Node): boolean =>
      (isIdentifier(node) && roots.has(node.text)) || (forEachChild(node, isReadingRoot) ?? false);
    return (
      new Set(texts).size === texts.length &&
      getTexts(sources).every((text, index) => text === texts[index]) &&
      !targets.some((target) => getKeyNodes(target).some(isReadingRoot))
    );
  };

  const getRootName = (node: ts.Expression): string | undefined => {
    let current = node;
    for (;;) {
      if (isIdentifier(current)) return current.text;
      if (
        isPropertyAccessExpression(current) ||
        isElementAccessExpression(current) ||
        isNonNullExpression(current) ||
        isParenthesizedExpression(current)
      ) {
        current = current.expression;
        continue;
      }
      return undefined;
    }
  };

  const getKeyNodes = (node: ts.Expression): ts.Expression[] =>
    isElementAccessExpression(node)
      ? [node.argumentExpression, ...getKeyNodes(node.expression)]
      : isPropertyAccessExpression(node) ||
          isNonNullExpression(node) ||
          isParenthesizedExpression(node)
        ? getKeyNodes(node.expression)
        : [];

  const compileEffect = (
    node: ts.Expression,
    scope: Scope,
    next: Rest,
    state: FunctionState,
    flags: { isStored?: boolean } = {},
  ): string | undefined => {
    const written = (mName: string) => {
      state.isPure = false;
      return next(mName, "TRUE", scope.locals);
    };
    const carryOn = (changed: Scope) => next(changed.m, changed.w, changed.locals);
    const assignLocal = (local: string, text: string) => {
      const name = fresh("l");
      const body = next(scope.m, scope.w, new Map([...scope.locals, [local, name]]));
      return body === undefined
        ? undefined
        : `LET ${name} == ${text} IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
    };
    if (isParenthesizedExpression(node)) return compileEffect(node.expression, scope, next, state);
    if (isProcessExit(node) && !isProcessDeclared(node.getSourceFile())) {
      return scope.onEnd?.(scope.m, scope.w, scope.locals);
    }
    if (isConsoleWrite(node, scope)) {
      const args = node.arguments.map((argument) => compileBorrowed(argument, scope)?.text);
      const name = fresh("c");
      const body = next(scope.m, scope.w, scope.locals);
      return body === undefined || args.includes(undefined)
        ? undefined
        : `LET ${name} == LWrite(<<${args.join(", ")}>>) IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
    }
    const receiver = getReceiver(node);
    const assigning = receiver && getAssigning(receiver);
    if (assigning !== undefined && scope.settled !== assigning) {
      return compileEffect(
        assigning,
        scope,
        (mName, wName, locals) =>
          compileEffect(
            node,
            { ...scope, m: mName, w: wName, locals, settled: assigning },
            next,
            state,
          ),
        state,
      );
    }
    const isAnd =
      isBinaryExpression(node) && node.operatorToken.kind === SK.AmpersandAmpersandToken;
    if (
      isConditionalExpression(node) ||
      (isBinaryExpression(node) && (isAnd || node.operatorToken.kind === SK.BarBarToken))
    ) {
      const test = isConditionalExpression(node) ? node.condition : node.left;
      const call = getFirstCall(test, scope);
      if (call !== undefined && call !== scope.taken?.call) {
        return compileTaken(call, scope, (inner) => compileEffect(node, inner, next, state), state);
      }
      const compileBranch = (branch: ts.Expression) => (rest: Rest) =>
        compileEffect(branch, scope, rest, state);
      const skip = (rest: Rest) => rest(scope.m, scope.w, scope.locals);
      const branches = isConditionalExpression(node)
        ? { whenTrue: compileBranch(node.whenTrue), whenFalse: compileBranch(node.whenFalse) }
        : isAnd
          ? { whenTrue: compileBranch(node.right), whenFalse: skip }
          : { whenTrue: skip, whenFalse: compileBranch(node.right) };
      return compileChoice(
        node,
        compileExpression(test, scope),
        { ...branches, isJoined: true },
        scope,
        next,
      );
    }
    const visit = getVisit(node);
    if (visit !== undefined) return compileWalk(visit, scope, next, state);
    if (isCallExpression(node) && isObjectMethod(node, "assign", scope)) {
      const [target, ...sources] = node.arguments;
      const path = target && getPath(target, scope);
      const storing = { ...scope, isStoring: true };
      if (
        path === undefined ||
        sources.slice(1).some((source) => !isObjectLiteralExpression(source))
      ) {
        return undefined;
      }
      if (compileAssigned("", sources, storing) === undefined) return undefined;
      return updatePath(
        path,
        scope,
        state,
        (object) => `[c |-> ${compileAssigned(object, sources, storing)}, v |-> Undefined]`,
        carryOn,
      );
    }
    if (
      isBinaryExpression(node) &&
      node.operatorToken.kind === SK.EqualsToken &&
      isArrayLiteralExpression(node.left)
    ) {
      return isArrayLiteralExpression(node.right)
        ? compileStores(node.left.elements, node.right.elements, scope, next, state)
        : undefined;
    }
    if (isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const test = LOGICAL.get(kind);
      if (test !== undefined && flags.isStored !== true) {
        const current = compileExpression(node.left, scope);
        return (
          current &&
          compileChoice(
            node,
            { text: test(current.text), isFresh: true },
            {
              whenTrue: (rest) => compileEffect(node, scope, rest, state, { isStored: true }),
              whenFalse: (rest) => rest(scope.m, scope.w, scope.locals),
              isJoined: true,
            },
            scope,
            next,
          )
        );
      }
      const operator = COMPOUND.get(kind);
      if (kind !== SK.EqualsToken && operator === undefined && test === undefined) return undefined;
      const target = node.left;
      const isLocal = isIdentifier(target) && scope.assignable?.has(target.text) === true;
      const storing = { ...scope, isStoring: !isLocal };
      const value = compileExpression(node.right, storing);
      if (value === undefined) return undefined;
      const replaced = operator === undefined ? getNamedPath(target) : undefined;
      const owned =
        (replaced === undefined ? undefined : compileReplacement(node.right, replaced, storing)) ??
        getOwned(getMovedValue(node.right, value, scope), scope);
      if (isIdentifier(target)) {
        if (isLocal) {
          return assignLocal(
            target.text,
            operator === undefined
              ? owned
              : `LArith("${operator}", ${scope.locals.get(target.text)}, ${value.text})`,
          );
        }
        if (!isBinding(target, scope) || !mutable.has(target.text)) return undefined;
        const name = fresh("v");
        const mName = fresh("m");
        const assigned =
          operator === undefined
            ? owned
            : `LArith("${operator}", ${scope.m}.${target.text}, ${value.text})`;
        const body = written(mName);
        return body === undefined
          ? undefined
          : `LET ${name} == ${assigned} IN IF ${name}.type = "bail" THEN LBail ELSE\n  LET ${mName} == [${scope.m} EXCEPT !.${target.text} = ${name}] IN\n  ${body}`;
      }
      const place = skipWrappers(target);
      const path =
        isPropertyAccessExpression(place) || isElementAccessExpression(place)
          ? getPath(place, scope)
          : undefined;
      if (path === undefined || path.keys.length === 0 || path.isFound === true) return undefined;
      const container = { root: path.root, keys: path.keys.slice(0, -1) };
      const key = fresh("k");
      return updatePath(
        container,
        scope,
        state,
        (object) =>
          `LET ${key} == ${path.keys.at(-1)} IN [c |-> LAssign(${object}, ${key}, ${operator === undefined ? owned : `LArith("${operator}", LIndex(${object}, ${key}), ${value.text})`}), v |-> Undefined]`,
        carryOn,
      );
    }
    if (isDeleteExpression(node)) {
      const path = getPath(node.expression, scope);
      return path === undefined || path.keys.length === 0 || path.isFound === true
        ? undefined
        : updatePath(
            { root: path.root, keys: path.keys.slice(0, -1) },
            scope,
            state,
            (object) => `LDelete(${object}, ${path.keys.at(-1)})`,
            carryOn,
            (deleted) => `${deleted}.w`,
          );
    }
    if (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) {
      const delta =
        node.operator === SK.PlusPlusToken ? 1 : node.operator === SK.MinusMinusToken ? -1 : 0;
      if (delta === 0) return undefined;
      const target = node.operand;
      if (isIdentifier(target)) {
        if (scope.assignable?.has(target.text)) {
          return assignLocal(target.text, `LIncrement(${scope.locals.get(target.text)}, ${delta})`);
        }
        if (!isBinding(target, scope) || !mutable.has(target.text)) return undefined;
        const name = fresh("v");
        const mName = fresh("m");
        const body = written(mName);
        return body === undefined
          ? undefined
          : `LET ${name} == LIncrement(${scope.m}.${target.text}, ${delta}) IN IF ${name}.type = "bail" THEN LBail ELSE\n  LET ${mName} == [${scope.m} EXCEPT !.${target.text} = ${name}] IN\n  ${body}`;
      }
      const path = getPath(target, scope);
      if (path === undefined || path.keys.length === 0 || path.isFound === true) return undefined;
      const key = fresh("k");
      return updatePath(
        { root: path.root, keys: path.keys.slice(0, -1) },
        scope,
        state,
        (object) =>
          `LET ${key} == ${path.keys.at(-1)} IN [c |-> LAssign(${object}, ${key}, LIncrement(LIndex(${object}, ${key}), ${delta})), v |-> Undefined]`,
        carryOn,
      );
    }
    if (isCallExpression(node) && node.questionDotToken === undefined) {
      const callee = getRunCallee(node.expression, scope);
      const functionNode = getCalleeNode(node.expression, scope);
      if (callee !== undefined && functionNode !== undefined) {
        return compileInvocation(node, callee, functionNode, scope, state, carryOn);
      }
      const changed = compileMutation(node, scope, state, carryOn);
      if (changed !== undefined) return changed;
    }
    const value = compileExpression(node, scope);
    if (value === undefined) return undefined;
    const name = fresh("v");
    const body = next(scope.m, scope.w, scope.locals);
    return body === undefined
      ? undefined
      : `LET ${name} == ${value.text} IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
  };

  const plainCompiled = new Map<FunctionNode, PlainFunction | undefined>();
  const plainCompiling: PlainFunction[] = [];

  const readPlain = (list: PlainValue, index: string): PlainValue => ({
    text: `${list.kind === "list" ? "PlainElement" : "PlainEntry"}(${list.text}, ${index})`,
    kind: "int",
  });

  const isReadAsList = (node: ts.Node, name: string): boolean =>
    ((isElementAccessExpression(node) ||
      isForOfStatement(node) ||
      (isPropertyAccessExpression(node) && node.name.text === "length")) &&
      isIdentifier(node.expression) &&
      node.expression.text === name) ||
    (forEachChild(node, (child) => isReadAsList(child, name)) ?? false);

  const compilePlain = (node: ts.Expression, locals: PlainLocals): PlainValue | undefined => {
    if (
      isParenthesizedExpression(node) ||
      isAsExpression(node) ||
      isNonNullExpression(node) ||
      isSatisfiesExpression(node)
    ) {
      return compilePlain(node.expression, locals);
    }
    if (isNumericLiteral(node)) {
      const value = Number(node.text);
      return Number.isInteger(value) && value < PLAIN_LIMIT
        ? { text: String(value), kind: "int" }
        : undefined;
    }
    if (node.kind === SK.TrueKeyword) return { text: "1", kind: "bool" };
    if (node.kind === SK.FalseKeyword) return { text: "0", kind: "bool" };
    if (isIdentifier(node)) {
      const local = locals.get(node.text);
      if (local !== undefined) return local;
      const constant = units.findDeclaration(node);
      const value =
        constant === undefined || isFunctionLike(constant)
          ? undefined
          : compilePlain(constant, new Map());
      return value && (isPlainScalar(value) ? value : { ...value, text: getConstant(value.text) });
    }
    if (isFreezing(node)) return compilePlain(node.arguments[0], locals);
    if (isArrayLiteralExpression(node)) {
      const elements = node.elements.map((element) => compilePlain(element, locals));
      return elements.every((element) => element?.kind === "int")
        ? { text: `<<${elements.map((element) => element?.text).join(", ")}>>`, kind: "ints" }
        : undefined;
    }
    if (
      (isPropertyAccessExpression(node) || isElementAccessExpression(node)) &&
      node.questionDotToken === undefined
    ) {
      const list = compilePlain(node.expression, locals);
      if (list === undefined || isPlainScalar(list)) return undefined;
      if (isPropertyAccessExpression(node)) {
        return node.name.text === "length" ? { text: `Len(${list.text})`, kind: "int" } : undefined;
      }
      const index = compilePlain(node.argumentExpression, locals);
      return index?.kind === "int" ? readPlain(list, index.text) : undefined;
    }
    if (isPrefixUnaryExpression(node)) {
      const operand = compilePlain(node.operand, locals);
      if (node.operator === SK.TildeToken && operand?.kind === "int") {
        return { text: `PlainSub(-1, ${operand.text})`, kind: "int" };
      }
      if (node.operator === SK.MinusToken && operand?.kind === "int") {
        return { text: `PlainNeg(${operand.text})`, kind: "int" };
      }
      return node.operator === SK.ExclamationToken && operand?.kind === "bool"
        ? { text: `PlainNot(${operand.text})`, kind: "bool" }
        : undefined;
    }
    if (isConditionalExpression(node)) {
      const condition = compilePlain(node.condition, locals);
      const whenTrue = compilePlain(node.whenTrue, locals);
      const whenFalse = compilePlain(node.whenFalse, locals);
      if (
        condition?.kind !== "bool" ||
        whenTrue === undefined ||
        !isPlainScalar(whenTrue) ||
        whenTrue.kind !== whenFalse?.kind
      ) {
        return undefined;
      }
      const name = fresh("pc");
      return {
        text: `(LET ${name} == ${condition.text} IN IF ${name} = PlainBail THEN PlainBail ELSE IF ${name} = 1 THEN ${whenTrue.text} ELSE ${whenFalse.text})`,
        kind: whenTrue.kind,
      };
    }
    if (isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const left = compilePlain(node.left, locals);
      const right = compilePlain(node.right, locals);
      if (left === undefined || right === undefined) return undefined;
      const operator = PLAIN_OPERATORS.get(kind);
      if (operator !== undefined) {
        return left.kind === "int" && right.kind === "int"
          ? { text: `${operator.name}(${left.text}, ${right.text})`, kind: operator.kind }
          : undefined;
      }
      if (
        (kind === SK.EqualsEqualsEqualsToken || kind === SK.ExclamationEqualsEqualsToken) &&
        isPlainScalar(left) &&
        left.kind === right.kind
      ) {
        const equal = `PlainEqual(${left.text}, ${right.text})`;
        return {
          text: kind === SK.EqualsEqualsEqualsToken ? equal : `PlainNot(${equal})`,
          kind: "bool",
        };
      }
      if (
        (kind === SK.AmpersandAmpersandToken || kind === SK.BarBarToken) &&
        left.kind === "bool" &&
        right.kind === "bool"
      ) {
        const name = fresh("pc");
        const stop = kind === SK.AmpersandAmpersandToken ? 0 : 1;
        return {
          text: `(LET ${name} == ${left.text} IN IF ${name} = PlainBail \\/ ${name} = ${stop} THEN ${name} ELSE ${right.text})`,
          kind: "bool",
        };
      }
      return undefined;
    }
    if (!isCallExpression(node) || node.questionDotToken !== undefined) return undefined;
    const quotient = node.arguments[0];
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Math" &&
      !locals.has("Math") &&
      !units.getUnit(node).declared.has("Math") &&
      node.expression.name.text === "floor" &&
      node.arguments.length === 1 &&
      quotient !== undefined &&
      isBinaryExpression(quotient) &&
      quotient.operatorToken.kind === SK.SlashToken
    ) {
      const dividend = compilePlain(quotient.left, locals);
      const divisor = compilePlain(quotient.right, locals);
      return dividend?.kind === "int" && divisor?.kind === "int"
        ? { text: `PlainFloorDiv(${dividend.text}, ${divisor.text})`, kind: "int" }
        : undefined;
    }
    const callee =
      isIdentifier(node.expression) && !locals.has(node.expression.text)
        ? findFunction(node.expression)
        : undefined;
    if (callee === undefined) return undefined;
    const plain = compilePlainFunction(callee);
    const args = node.arguments.map((argument) => compilePlain(argument, locals));
    return plain === undefined ||
      args.length !== plain.params.length ||
      args.some((argument, index) => argument?.kind !== plain.params[index])
      ? undefined
      : {
          text: `${plain.operator}(${args.map((argument) => argument?.text).join(", ")})`,
          kind: plain.kind,
        };
  };

  const compilePlainFunction = (functionNode: FunctionNode): PlainFunction | undefined => {
    if (plainCompiled.has(functionNode)) return plainCompiled.get(functionNode);
    const innermost = plainCompiling.at(-1);
    if (innermost?.node === functionNode) {
      innermost.isRecursive = true;
      innermost.isKindUsed = true;
      return innermost;
    }
    if (plainCompiling.some((entry) => entry.node === functionNode)) return undefined;
    const body = functionNode.body;
    if (
      body === undefined ||
      functionNode.asteriskToken !== undefined ||
      (ts.getModifiers(functionNode) ?? []).length > 0 ||
      getPassedParameters(functionNode).some(
        (parameter) =>
          !isIdentifier(parameter.name) ||
          parameter.initializer !== undefined ||
          parameter.dotDotDotToken !== undefined ||
          parameter.questionToken !== undefined,
      )
    ) {
      plainCompiled.set(functionNode, undefined);
      return undefined;
    }
    const params = getPassedParameters(functionNode).map(() => fresh("pp"));
    const kinds = getPassedParameters(functionNode).map((parameter) =>
      isReadAsList(body, getParameterName(parameter)) ? "list" : "int",
    );
    const locals = new Map<string, PlainLocal>(
      getPassedParameters(functionNode).map((parameter, index) => [
        getParameterName(parameter),
        { text: params[index], kind: kinds[index], isConst: false },
      ]),
    );
    for (const kind of ["int", "bool"] as const) {
      const entry: PlainFunction = {
        node: functionNode,
        operator: fresh("Plain"),
        params: kinds,
        kind,
        isRecursive: false,
        isKindUsed: false,
        statementCount: 0,
        loops: [],
      };
      plainCompiling.push(entry);
      const value = isBlock(body)
        ? compilePlainStatements(body.statements, locals, {}, () => undefined)
        : compilePlain(body, locals);
      plainCompiling.pop();
      if (value === undefined && !entry.isKindUsed) break;
      if (!isPlainScalar(value) || value === undefined || (entry.isKindUsed && value.kind !== kind))
        continue;
      entry.kind = value.kind;
      if (entry.isRecursive) {
        definitions.push(`RECURSIVE ${entry.operator}(${params.map(() => "_").join(", ")})`);
      }
      definitions.push(
        ...entry.loops.map(
          (loop) => `RECURSIVE ${loop.name}(${loop.formals.map(() => "_").join(", ")})`,
        ),
        ...entry.loops.map((loop) => `${loop.name}(${loop.formals.join(", ")}) ==\n  ${loop.body}`),
      );
      definitions.push(`${entry.operator}(${params.join(", ")}) ==\n  ${value.text}`);
      plainCompiled.set(functionNode, entry);
      return entry;
    }
    plainCompiled.set(functionNode, undefined);
    return undefined;
  };

  const bindPlain = (
    value: PlainValue | undefined,
    rest: (text: string) => PlainValue | undefined,
  ): PlainValue | undefined => {
    if (value !== undefined && /^\w+$/.test(value.text)) return rest(value.text);
    const name = fresh("pl");
    const body = value && rest(name);
    return (
      body && {
        text: `(LET ${name} == ${value.text} IN ${isPlainScalar(value) ? `IF ${name} = PlainBail THEN PlainBail ELSE ` : ""}${body.text})`,
        kind: body.kind,
      }
    );
  };

  const choosePlain = (
    condition: PlainValue | undefined,
    whenTrue: () => PlainValue | undefined,
    whenFalse: () => PlainValue | undefined,
  ): PlainValue | undefined =>
    condition?.kind !== "bool"
      ? undefined
      : bindPlain(condition, (test) => {
          const taken = whenTrue();
          const other = taken && whenFalse();
          return taken === undefined || taken.kind !== other?.kind
            ? undefined
            : { text: `IF ${test} = 1 THEN ${taken.text} ELSE ${other.text}`, kind: taken.kind };
        });

  const compilePlainEffect = (
    node: ts.Expression,
    locals: PlainLocals,
    next: PlainRest,
  ): PlainValue | undefined => {
    if (isParenthesizedExpression(node)) return compilePlainEffect(node.expression, locals, next);
    if (isBinaryExpression(node) && node.operatorToken.kind === SK.CommaToken) {
      return compilePlainEffect(node.left, locals, (inner) =>
        compilePlainEffect(node.right, inner, next),
      );
    }
    const target = isBinaryExpression(node)
      ? node.left
      : isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)
        ? node.operand
        : undefined;
    const local = target && isIdentifier(target) ? locals.get(target.text) : undefined;
    if (target === undefined || !isIdentifier(target) || local === undefined || local.isConst) {
      return undefined;
    }
    const getStored = (): PlainValue | undefined => {
      if (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) {
        return isStepping(node) && local.kind === "int"
          ? {
              text: `${node.operator === SK.PlusPlusToken ? "PlainAdd" : "PlainSub"}(${local.text}, 1)`,
              kind: "int",
            }
          : undefined;
      }
      if (!isBinaryExpression(node)) return undefined;
      const value = compilePlain(node.right, locals);
      if (node.operatorToken.kind === SK.EqualsToken) return value;
      const operator = PLAIN_COMPOUND.get(node.operatorToken.kind);
      return operator !== undefined && value?.kind === "int" && local.kind === "int"
        ? { text: `${operator}(${local.text}, ${value.text})`, kind: "int" }
        : undefined;
    };
    const stored = getStored();
    return stored?.kind !== local.kind || !isPlainScalar(stored)
      ? undefined
      : bindPlain(stored, (text) => next(new Map(locals).set(target.text, { ...local, text })));
  };

  const compilePlainDeclarations = (
    list: ts.VariableDeclarationList,
    locals: PlainLocals,
    next: PlainRest,
  ): PlainValue | undefined => {
    const isConst = (list.flags & NF.BlockScoped) === NF.Const;
    if (!isConst && (list.flags & NF.BlockScoped) !== NF.Let) return undefined;
    return list.declarations.reduceRight<PlainRest>(
      (rest, declaration) => (inner) => {
        const name = declaration.name;
        if (!isIdentifier(name) || inner.has(name.text) || declaration.initializer === undefined) {
          return undefined;
        }
        const value = compilePlain(declaration.initializer, inner);
        return (
          value &&
          bindPlain(value, (text) =>
            rest(new Map(inner).set(name.text, { text, kind: value.kind, isConst })),
          )
        );
      },
      next,
    )(locals);
  };

  const isPlainStore = (statement: ts.Statement): boolean =>
    isExpressionStatement(statement) ||
    (isBlock(statement) && statement.statements.every(isPlainStore)) ||
    (isIfStatement(statement) &&
      isPlainStore(statement.thenStatement) &&
      (statement.elseStatement === undefined || isPlainStore(statement.elseStatement)));

  const compilePlainIf = (
    node: ts.IfStatement,
    locals: PlainLocals,
    exits: PlainExits,
    next: PlainRest,
  ): PlainValue | undefined => {
    const condition = compilePlain(node.expression, locals);
    const branch = (statement: ts.Statement | undefined, inner: PlainLocals, rest: PlainRest) =>
      compilePlainStatements(statement === undefined ? [] : [statement], inner, exits, rest);
    if (isPlainStore(node)) {
      if (condition?.kind !== "bool") return undefined;
      const stored = [...locals.keys()].filter((name) => isAssignedIn(node, name));
      return bindPlain(condition, (test) =>
        stored.reduceRight<PlainRest>(
          (rest, name) => (inner) => {
            const take = (statement: ts.Statement | undefined) =>
              branch(statement, locals, (last) => last.get(name));
            const taken = take(node.thenStatement);
            const other = take(node.elseStatement);
            const local = locals.get(name);
            return taken === undefined || other === undefined || local === undefined
              ? undefined
              : bindPlain(
                  {
                    text: `IF ${test} = 1 THEN ${taken.text} ELSE ${other.text}`,
                    kind: local.kind,
                  },
                  (text) => rest(new Map(inner).set(name, { ...local, text })),
                );
          },
          next,
        )(locals),
      );
    }
    return !isExiting(node.thenStatement) &&
      (node.elseStatement === undefined || !isExiting(node.elseStatement))
      ? undefined
      : choosePlain(
          condition,
          () => branch(node.thenStatement, locals, next),
          () => branch(node.elseStatement, locals, next),
        );
  };

  const compilePlainLoop = (
    node: ts.ForStatement | ts.WhileStatement | ts.DoStatement | ts.ForOfStatement,
    outer: PlainLocals,
    next: PlainRest,
  ): PlainValue | undefined => {
    const entry = plainCompiling.at(-1);
    if (entry === undefined || !options.isLoopNative) return undefined;
    entry.isKindUsed = true;
    const name = fresh("PlainLoop");
    const count = fresh("n");
    const counter = `${LOCAL_ROOT}${name}`;
    const formals = new Map<string, PlainLocal>([
      [counter, { text: count, kind: "int", isConst: true }],
      ...[...outer].map((local): [string, PlainLocal] => [
        local[0],
        { ...local[1], text: fresh("pp") },
      ]),
    ]);
    const repeat: PlainRest = (locals) => ({
      text: `${name}(${[`${locals.get(counter)?.text} + 1`, ...[...outer.keys()].map((local) => locals.get(local)?.text)].join(", ")})`,
      kind: entry.kind,
    });
    const test = isForStatement(node)
      ? node.condition
      : isForOfStatement(node)
        ? undefined
        : node.expression;
    const runElements = (loop: ts.ForOfStatement) => {
      const list = isIdentifier(loop.expression)
        ? compilePlain(loop.expression, formals)
        : undefined;
      const declared = isVariableDeclarationList(loop.initializer)
        ? loop.initializer.declarations.at(0)?.name
        : undefined;
      return list === undefined ||
        isPlainScalar(list) ||
        declared === undefined ||
        !isIdentifier(declared) ||
        formals.has(declared.text)
        ? undefined
        : choosePlain(
            { text: `PlainLt(${count}, Len(${list.text}))`, kind: "bool" },
            () =>
              bindPlain(readPlain(list, count), (text) =>
                runBody(new Map(formals).set(declared.text, { text, kind: "int", isConst: false })),
              ),
            () => next(formals),
          );
    };
    const runTest = (locals: PlainLocals, whenTrue: PlainRest) =>
      test === undefined
        ? whenTrue(locals)
        : choosePlain(
            compilePlain(test, locals),
            () => whenTrue(locals),
            () => next(locals),
          );
    const onContinue: PlainRest = (inner) => {
      const locals = keepLocals(inner, formals);
      return isDoStatement(node)
        ? runTest(locals, repeat)
        : isForStatement(node) && node.incrementor !== undefined
          ? compilePlainEffect(node.incrementor, locals, repeat)
          : repeat(locals);
    };
    const runBody: PlainRest = (locals) =>
      compilePlainStatements([node.statement], locals, { onBreak: next, onContinue }, onContinue);
    const body = isForOfStatement(node)
      ? runElements(node)
      : isDoStatement(node)
        ? runBody(formals)
        : runTest(formals, runBody);
    if (body === undefined) return undefined;
    entry.loops.push({
      name,
      formals: [...formals.values()].map((local) => local.text),
      body: `IF ${count} = ${PLAIN_LOOP_LIMIT} THEN PlainBail ELSE ${body.text}`,
    });
    return {
      text: `${name}(${["0", ...[...outer.values()].map((local) => local.text)].join(", ")})`,
      kind: body.kind,
    };
  };

  const compilePlainStatements = (
    statements: readonly ts.Statement[],
    locals: PlainLocals,
    exits: PlainExits,
    next: PlainRest,
  ): PlainValue | undefined => {
    const first = statements.at(0);
    if (first === undefined) return next(locals);
    const entry = plainCompiling.at(-1);
    if (entry === undefined || entry.statementCount === PLAIN_STATEMENT_LIMIT) return undefined;
    entry.statementCount += 1;
    const rest: PlainRest = (inner) =>
      compilePlainStatements(statements.slice(1), inner, exits, next);
    const leaveBlock: PlainRest = (inner) => rest(keepLocals(inner, locals));
    if (isReturnStatement(first)) return first.expression && compilePlain(first.expression, locals);
    if (isBreakStatement(first))
      return first.label === undefined ? exits.onBreak?.(locals) : undefined;
    if (isContinueStatement(first)) {
      return first.label === undefined ? exits.onContinue?.(locals) : undefined;
    }
    if (isEmptyStatement(first)) return rest(locals);
    if (isBlock(first)) return compilePlainStatements(first.statements, locals, exits, leaveBlock);
    if (isIfStatement(first)) return compilePlainIf(first, locals, exits, rest);
    if (isVariableStatement(first)) {
      return compilePlainDeclarations(first.declarationList, locals, rest);
    }
    if (isExpressionStatement(first)) return compilePlainEffect(first.expression, locals, rest);
    if (
      isWhileStatement(first) ||
      isDoStatement(first) ||
      (isForOfStatement(first) && first.awaitModifier === undefined)
    ) {
      return compilePlainLoop(first, locals, leaveBlock);
    }
    if (!isForStatement(first)) return undefined;
    const initializer = first.initializer;
    const runLoop: PlainRest = (inner) => compilePlainLoop(first, inner, leaveBlock);
    return initializer === undefined
      ? runLoop(locals)
      : isVariableDeclarationList(initializer)
        ? compilePlainDeclarations(initializer, locals, runLoop)
        : compilePlainEffect(initializer, locals, runLoop);
  };

  const compileBody = (functionNode: FunctionNode, scope: Scope, state: FunctionState) => {
    const body = functionNode.body;
    if (body === undefined) return undefined;
    if (isBlock(body)) {
      return compileStatements(
        body.statements,
        scope,
        (mName, wName, locals) => result(mName, wName, "Undefined", state.changed, locals),
        state,
      );
    }
    const step = getFirstStep(body, scope);
    if (step !== undefined) {
      return compileFirstStep(step, scope, (inner) => compileResult(body, inner, state), state);
    }
    return compileResult(body, scope, state);
  };

  const compileResult = (body: ts.Expression, scope: Scope, state: FunctionState) => {
    const call = getFirstCall(body, scope);
    return call === undefined || isNamedAssignment(body)
      ? compileValue(body, scope, state)
      : compileTaken(call, scope, (inner) => compileValue(body, inner, state), state);
  };

  const compileReturned = (
    node: ts.Expression,
    scope: Scope,
    state: FunctionState,
  ): Value | undefined => {
    if (state.located !== undefined) {
      const path = getPath(node, scope);
      if (path === undefined) return undefined;
      state.located.paths.push(path);
      return { text: path.keys[state.located.index], isFresh: true };
    }
    if (state.movable === undefined) return compileExpression(node, scope);
    const text = compileStored(node, [state.movable], scope);
    return text === undefined ? undefined : { text, isFresh: true };
  };

  const compileValue = (node: ts.Expression, scope: Scope, state: FunctionState) => {
    const value = compileReturned(node, scope, state);
    const vName = fresh("v");
    if (value?.isFresh !== true) state.isFresh = false;
    if (value?.isFresh !== true && value?.isCopy !== true) state.isCopy = false;
    return value === undefined
      ? undefined
      : `LET ${vName} == ${value.text} IN IF ${vName}.type = "bail" THEN LBail ELSE ${result(scope.m, scope.w, vName, state.changed, scope.locals)}`;
  };

  const movers = new Map<ts.ParameterDeclaration, Map<string, string | undefined>>();
  const getMover = (
    functionNode: FunctionNode,
    index: number,
    given: readonly boolean[],
  ): string | undefined => {
    const parameter = getPassedParameters(functionNode)[index];
    const suffix = [index, ...given.flatMap((isGiven, other) => (isGiven ? [other] : []))].join(
      "_",
    );
    const known = movers.get(parameter) ?? new Map<string, string | undefined>();
    movers.set(parameter, known);
    if (known.has(suffix)) return known.get(suffix);
    known.set(suffix, undefined);
    const generic = compiled.get(functionNode);
    const movable = getParameterName(parameter);
    if (
      generic?.isPure !== true ||
      isPattern(parameter) ||
      generic.captures.length > 0 ||
      !isDeclaredOnce(functionNode, movable) ||
      getPassedParameters(functionNode).some((other) =>
        isAssignedIn(functionNode, getParameterName(other)),
      )
    ) {
      return undefined;
    }
    const params = getPassedParameters(functionNode).map(() => fresh("p"));
    const opened = openParameters(functionNode, params, new Map());
    if (opened === undefined) return undefined;
    const state: FunctionState = {
      isPure: true,
      isFresh: true,
      isCopy: true,
      loops: [],
      changed: [],
      movable,
    };
    const text = compileBody(
      functionNode,
      {
        m: "m",
        w: "w",
        body: functionNode,
        fresh: new Set(
          getPassedParameters(functionNode).flatMap((other, position) =>
            given[position] ? (opened.locals.get(getParameterName(other)) ?? []) : [],
          ),
        ),
        movable,
        locals: opened.locals,
      },
      state,
    );
    if (text === undefined || !state.isPure) return undefined;
    const operator = `${generic.operator}Moves${suffix}`;
    definitions.push(
      ...state.loops,
      `${operator}(${["m", "w", ...params].join(", ")}) ==\n  ${openBound(opened, text)}`,
    );
    known.set(suffix, operator);
    return operator;
  };

  const endings = new Map<FunctionNode, Compiled>();
  const throwers = new Map<FunctionNode, Thrower | undefined>();
  const getThrower = (functionNode: FunctionNode): Thrower | undefined => {
    if (throwers.has(functionNode)) return throwers.get(functionNode);
    throwers.set(functionNode, undefined);
    const generic = compileAnyFunction(functionNode);
    if (generic === undefined) return undefined;
    const names = getPassedParameters(functionNode).map(getParameterName);
    const params = names.map(() => fresh("p"));
    const captured = new Map(generic.captures.map((name) => [name, fresh("p")]));
    const given = openParameters(functionNode, params, captured);
    if (given === undefined) return undefined;
    const assigned = names.filter((name) => isAssignedIn(functionNode, name));
    const changed = generic.changes.map((index) => names[index]);
    const leaveUnchanged = (
      type: "end" | "throw",
      mName: string,
      wName: string,
      locals: Locals,
      value: string,
    ) => {
      const flags = changed
        .map((name) => locals.get(getFlag(name)))
        .filter((flag) => flag !== "FALSE");
      return `${flags.length === 0 ? "" : `IF ${flags.join(" \\/ ")} THEN LBail ELSE `}[type |-> "${type}", m |-> ${mName}, w |-> ${wName}, v |-> ${value}]`;
    };
    const state: FunctionState = {
      isPure: true,
      isFresh: true,
      isCopy: true,
      loops: [],
      changed,
    };
    const text = compileBody(
      functionNode,
      {
        m: "m",
        w: "w",
        body: functionNode,
        fresh: new Set(),
        locals: new Map([
          ...given.locals,
          ...changed.map((name) => [getFlag(name), "FALSE"] as const),
        ]),
        assignable: new Set([...assigned, ...changed, ...changed.map(getFlag)]),
        borrowed: new Set(assigned),
        params: new Set(
          names.flatMap((name) => (changed.includes(name) ? [] : [given.locals.get(name) ?? ""])),
        ),
        onThrow: (mName, wName, locals, value) => {
          state.isThrowing = true;
          return leaveUnchanged("throw", mName, wName, locals, value);
        },
        onEnd: (mName, wName, locals) => {
          state.isEnding = true;
          return leaveUnchanged("end", mName, wName, locals, "Undefined");
        },
      },
      state,
    );
    const isThrowing = state.isThrowing === true;
    const isEnding = state.isEnding === true;
    if (text === undefined || (!isThrowing && !isEnding)) return undefined;
    const thrower = {
      operator: `${generic.operator}Throws`,
      isThrowing,
      isEnding,
      isFresh: generic.isFresh && state.isFresh,
      isCopy: generic.isCopy && state.isCopy,
    };
    definitions.push(
      ...state.loops,
      `${thrower.operator}(${["m", "w", ...params, ...captured.values()].join(", ")}) ==\n  ${openBound(given, text)}`,
    );
    throwers.set(functionNode, thrower);
    return thrower;
  };

  const getThrowingForm = (callee: ts.Expression, scope: Scope): Thrower | undefined => {
    const functionNode = getCalleeNode(callee, scope);
    return functionNode && (scope.onThrow !== undefined || endings.has(functionNode))
      ? getThrower(functionNode)
      : undefined;
  };

  const compileKey = (functionNode: FunctionNode, index: number, operator: string) => {
    const params = getPassedParameters(functionNode).map(() => fresh("p"));
    const given = openParameters(functionNode, params, new Map());
    if (given === undefined) return undefined;
    const located: Located = { paths: [], index };
    const state: FunctionState = {
      isPure: true,
      isFresh: true,
      isCopy: true,
      loops: [],
      changed: [],
      located,
    };
    const assigned = getPassedParameters(functionNode)
      .map(getParameterName)
      .filter((name) => isAssignedIn(functionNode, name));
    const text = compileBody(
      functionNode,
      {
        m: "m",
        w: "w",
        body: functionNode,
        fresh: new Set(),
        locals: given.locals,
        assignable: new Set(assigned),
        borrowed: new Set(assigned),
        onEnd: () => "LBail",
        isLocating: true,
      },
      state,
    );
    return text === undefined
      ? undefined
      : {
          paths: located.paths,
          definitions: [
            ...state.loops,
            `${operator}(${["m", "w", ...params].join(", ")}) ==\n  ${openBound(given, text)}`,
          ],
        };
  };

  const locators = new Map<FunctionNode, Locator | undefined>();
  const getLocator = (functionNode: FunctionNode): Locator | undefined => {
    if (locators.has(functionNode)) return locators.get(functionNode);
    if (compiling.some((entry) => entry.node === functionNode)) return undefined;
    locators.set(functionNode, undefined);
    const generic = compileAnyFunction(functionNode);
    const root = getReturnedRoot(functionNode);
    if (generic?.isPure !== true || hasRest(functionNode) || root === undefined) return undefined;
    const last = root.depth - 1;
    const compileAt = (index: number) =>
      compileKey(functionNode, index, `${generic.operator}At${index}`);
    const paths = compileAt(last)?.paths;
    if (paths === undefined) return undefined;
    const keys = paths[0].keys;
    const operators = new Map<number, string>();
    for (const [index, key] of keys.entries()) {
      if (index < last && isConstant(key) && paths.every((path) => path.keys[index] === key))
        continue;
      const compiledKey = compileAt(index);
      if (compiledKey === undefined) return undefined;
      definitions.push(...compiledKey.definitions);
      operators.set(index, `${generic.operator}At${index}`);
    }
    const isFound = paths.some((path) => path.isFound === true);
    const locator = { root: root.root, keys, isFound, operators };
    locators.set(functionNode, locator);
    return locator;
  };

  const twins = new Map<FunctionNode, Twin | undefined>();
  const getTwin = (functionNode: FunctionNode): Twin | undefined => {
    if (twins.has(functionNode)) return twins.get(functionNode);
    twins.set(functionNode, undefined);
    const generic = compiled.get(functionNode);
    if (generic === undefined || compiling.some((entry) => entry.node === functionNode)) {
      return undefined;
    }
    const fields = getPassedParameters(functionNode).map((_parameter, index) =>
      getFieldReads(functionNode, index),
    );
    if (
      fields.every((read) => read === undefined) ||
      getPassedParameters(functionNode).some(isDefaulted) ||
      getPassedParameters(functionNode).some(isPattern)
    ) {
      return undefined;
    }
    const formals = getPassedParameters(functionNode).map((_parameter, index) =>
      (fields[index] ?? [undefined]).map(() => fresh("p")),
    );
    const names = getPassedParameters(functionNode).map(getParameterName);
    const scope: Scope = {
      m: "m",
      w: "w",
      body: functionNode,
      fresh: new Set(),
      locals: new Map(
        names.flatMap((paramName, index) =>
          fields[index] === undefined ? [[paramName, formals[index][0]]] : [],
        ),
      ),
      fields: new Map(
        names.flatMap((paramName, index) => {
          const read = fields[index];
          return read === undefined
            ? []
            : [
                [
                  paramName,
                  new Map(read.map((field, position) => [field, formals[index][position]])),
                ],
              ];
        }),
      ),
    };
    const state: FunctionState = {
      isPure: true,
      isFresh: true,
      isCopy: true,
      loops: [],
      changed: [],
    };
    const text = compileBody(functionNode, scope, state);
    if (text === undefined || !state.isPure) return undefined;
    const operator = `${generic.operator}Fields`;
    definitions.push(
      ...state.loops,
      `${operator}(${["m", "w", ...formals.flat()].join(", ")}) ==\n  ${text}`,
    );
    const twin = { operator, fields, isFresh: state.isFresh };
    twins.set(functionNode, twin);
    return twin;
  };

  const isMentioning = (
    functionNode: FunctionNode,
    name: string,
    visited = new Set<FunctionNode>(),
  ): boolean => {
    if (visited.has(functionNode)) return false;
    visited.add(functionNode);
    const isMention = (node: ts.Node): boolean => {
      if (isIdentifier(node) && !isNameOnly(node)) {
        if (node.text === name) return true;
        const callee = findFunction(node);
        if (callee !== undefined && isMentioning(callee, name, visited)) return true;
      }
      return forEachChild(node, isMention) ?? false;
    };
    return isMention(functionNode);
  };

  const compileInvocation = (
    node: ts.CallExpression,
    callee: Compiled,
    functionNode: FunctionNode,
    scope: Scope,
    state: FunctionState,
    rest: (changed: Scope, value: Value) => string | undefined,
  ): string | undefined => {
    const captured = getCaptured(callee, scope);
    if (
      node.arguments.length > getPassedParameters(functionNode).length ||
      hasRest(functionNode) ||
      captured === undefined
    ) {
      return undefined;
    }
    const paths: { path: PropertyPath; index: number }[] = [];
    const args: string[] = [];
    for (const [index] of getPassedParameters(functionNode).entries()) {
      const argument = node.arguments[index];
      if (argument === undefined) {
        if (callee.changes.includes(index)) return undefined;
        args.push("Undefined");
        continue;
      }
      if (!callee.changes.includes(index)) {
        const given = compileArguments(
          [argument],
          { ...scope, isStoring: !callee.isPure },
          { isOwned: !callee.isPure },
        );
        if (given === undefined) return undefined;
        args.push(given[0]);
        continue;
      }
      const path = getPath(argument, scope);
      if (path === undefined) return undefined;
      if (!path.root.startsWith(LOCAL_ROOT) && isMentioning(functionNode, path.root)) {
        return undefined;
      }
      paths.push({ path, index });
      args.push(
        path.keys.reduce(
          (container, key) => `LIndex(${openHeld(container)}, ${key})`,
          getRootText(path.root, scope),
        ),
      );
    }
    if (!callee.isStateless) state.isPure = false;
    const thrower = getThrowingForm(node.expression, scope);
    if (thrower === undefined && endings.has(functionNode)) return undefined;
    const form = thrower ?? callee;
    const name = fresh("r");
    const writeFrom = (position: number, from: Scope): string | undefined => {
      const place = paths[position];
      return place === undefined
        ? rest(from, { text: `${name}.v`, isFresh: form.isFresh, isCopy: form.isCopy })
        : updatePath(
            place.path,
            from,
            state,
            () => `[c |-> ${name}.o[${callee.changes.indexOf(place.index) + 1}], v |-> Undefined]`,
            (changed) => writeFrom(position + 1, changed),
            () => `${name}.u[${callee.changes.indexOf(place.index) + 1}]`,
          );
    };
    const body = writeFrom(0, {
      ...scope,
      m: callee.isStateless ? scope.m : `${name}.m`,
      w: callee.isStateless ? scope.w : `${name}.w`,
    });
    const overlaps = paths.flatMap((first, position) =>
      paths
        .slice(position + 1)
        .filter((second) => second.path.root === first.path.root)
        .map(
          (second) =>
            `LIsWithin(<<${first.path.keys.join(", ")}>>, <<${second.path.keys.join(", ")}>>) \\/ `,
        ),
    );
    const thrown =
      thrower?.isThrowing === true
        ? `IF ${name}.type = "throw" THEN ${scope.onThrow?.(`${name}.m`, `${name}.w`, scope.locals, `${name}.v`) ?? "LBail"} ELSE\n  `
        : "";
    const ended =
      thrower?.isEnding === true
        ? `IF ${name}.type = "end" THEN ${scope.onEnd?.(`${name}.m`, `${name}.w`, scope.locals) ?? "LBail"} ELSE\n  `
        : "";
    return body === undefined
      ? undefined
      : passArguments(
          args,
          (passed) =>
            `LET ${name} == ${form.operator}(${[scope.m, scope.w, ...passed, ...captured].join(", ")}) IN IF ${overlaps.join("")}${name}.type = "bail" THEN LBail ELSE\n  ${thrown}${ended}${body}`,
        );
  };

  const openParameters = (
    functionNode: FunctionNode,
    params: readonly string[],
    captured: ReadonlyMap<string, string>,
  ): Bound | undefined => {
    const given: Bound = { lines: [], names: [], locals: new Map(captured), fresh: new Set() };
    for (const [index, parameter] of getPassedParameters(functionNode).entries()) {
      const name = getParameterName(parameter);
      if (parameter.initializer === undefined && isIdentifier(parameter.name)) {
        given.locals.set(name, params[index]);
        continue;
      }
      if (parameter.initializer === undefined) {
        const bound = bindName(
          parameter.name,
          params[index],
          { isHeld: true },
          {
            m: "m",
            w: "w",
            body: functionNode,
            fresh: new Set(),
            locals: given.locals,
          },
        );
        if (bound === undefined) return undefined;
        given.lines.push(...bound.lines);
        given.names.push(...bound.names);
        for (const [text, local] of bound.locals) given.locals.set(text, local);
        continue;
      }
      if (isPattern(parameter)) return undefined;
      const fallback = compileArguments(
        [parameter.initializer],
        { m: "m", w: "w", body: functionNode, fresh: new Set(), locals: given.locals },
        { isOwned: true },
      )?.[0];
      if (fallback === undefined) return undefined;
      const local = fresh("l");
      given.lines.push(
        `${local} == IF ${params[index]}.type = "undefined" THEN ${fallback} ELSE ${params[index]}`,
      );
      given.names.push(local);
      given.locals.set(name, local);
    }
    return given;
  };

  const compileFunction = (functionNode: FunctionNode): Compiled | undefined => {
    if (compiled.has(functionNode)) return compiled.get(functionNode);
    const innermost = compiling.at(-1);
    if (innermost?.node === functionNode) {
      innermost.isRecursive = true;
      return {
        operator: innermost.operator,
        isPlain: false,
        changes: [],
        captures: innermost.captures,
        isStateless: true,
        isPure: true,
        isFresh: false,
        isCopy: false,
      };
    }
    if (compiling.some((entry) => entry.node === functionNode)) return undefined;
    compiled.set(functionNode, undefined);
    if (functionNode.asteriskToken !== undefined || hasModifier(functionNode, SK.AsyncKeyword)) {
      return undefined;
    }
    const usesThis = (node: ts.Node): boolean =>
      node.kind === SK.ThisKeyword ||
      (isIdentifier(node) && node.text === "arguments") ||
      ((!isFunctionLike(node) || node === functionNode) && (forEachChild(node, usesThis) ?? false));
    if (usesThis(functionNode)) return undefined;
    const body = functionNode.body;
    if (body === undefined) return undefined;
    const names = getPassedParameters(functionNode).map(getParameterName);
    const taken = getPassedParameters(functionNode)
      .filter(isPattern)
      .flatMap((parameter) => getBoundNames(parameter.name));
    const params = names.map(() => fresh("p"));
    const operator = fresh("Native");
    const captures = getCaptures(functionNode);
    const captured = new Map(captures.map((name) => [name, fresh("p")]));
    const entry = { node: functionNode, operator, captures, isRecursive: false };
    compiled.delete(functionNode);
    compiling.push(entry);
    const isRepeated =
      new Set([...names, ...taken]).size !== names.length + taken.length ||
      taken.some((name) => isAssignedIn(body, name));
    const assigned = names.filter((name) => isAssignedIn(body, name));
    const changed = names.filter((name) => hasOwnChange(functionNode, name));
    const state: FunctionState = { isPure: true, isFresh: true, isCopy: true, loops: [], changed };
    const given = isRepeated ? undefined : openParameters(functionNode, params, captured);
    const bodyText =
      given === undefined ||
      [...assigned, ...changed].some((name) => !isDeclaredOnce(functionNode, name))
        ? undefined
        : compileBody(
            functionNode,
            {
              m: "m",
              w: "w",
              body: functionNode,
              fresh: new Set(),
              locals: new Map([
                ...given.locals,
                ...changed.map((name) => [getFlag(name), "FALSE"] as const),
              ]),
              assignable: new Set([...assigned, ...changed, ...changed.map(getFlag)]),
              borrowed: new Set(assigned),
              params: new Set(
                names.flatMap((name) =>
                  changed.includes(name) ? [] : [given.locals.get(name) ?? ""],
                ),
              ),
              onEnd: (mName, wName) => {
                state.isEnding = true;
                return `IF ${wName} THEN LBail ELSE ${result(mName, "TRUE", "Undefined")}`;
              },
            },
            state,
          );
    const text = given && bodyText && openBound(given, bodyText);
    compiling.pop();
    if (text === undefined || (entry.isRecursive && (!state.isPure || changed.length > 0))) {
      compiled.set(functionNode, undefined);
      return undefined;
    }
    const formals = ["m", "w", ...params, ...captured.values()];
    const plain = params.length === 0 ? undefined : compilePlainFunction(functionNode);
    const plainValue = fresh("pv");
    const plainText =
      plain === undefined
        ? text
        : `LET ${plainValue} == IF ${params.map((param, index) => (plain.params[index] === "list" ? `${param}.type = "larray"` : `${param}.type = "number" /\\ ${param}.value.k = "int"`)).join(" /\\ ")} THEN ${plain.operator}(${params.map((param, index) => (plain.params[index] === "list" ? `${param}.elems` : `${param}.value.i`)).join(", ")}) ELSE PlainBail IN\n  IF ${plainValue} = PlainBail THEN ${text} ELSE ${result("m", "w", plain.kind === "int" ? `Num(NumIntNum(${plainValue}))` : `IF ${plainValue} = 1 THEN True ELSE False`)}`;
    if (entry.isRecursive)
      definitions.push(`RECURSIVE ${operator}(${formals.map(() => "_").join(", ")})`);
    definitions.push(...state.loops, `${operator}(${formals.join(", ")}) ==\n  ${plainText}`);
    const done = {
      operator,
      isPlain: plain !== undefined,
      changes: changed.map((name) => names.indexOf(name)),
      captures,
      isStateless: state.isPure,
      isPure: state.isPure && changed.length === 0,
      isFresh: state.isFresh && !entry.isRecursive,
      isCopy: state.isCopy && !entry.isRecursive,
    };
    if (state.isEnding === true && !entry.isRecursive) endings.set(functionNode, done);
    compiled.set(functionNode, state.isEnding === true ? undefined : done);
    return compiled.get(functionNode);
  };

  const getCompiledOperator = (functionNode: FunctionNode, callee: Compiled | undefined) =>
    callee?.changes.length === 0 && !hasRest(functionNode) ? callee.operator : undefined;

  const getExpressionOperator = (node: ts.Expression, parameters: string[]) => {
    const params = parameters.map(() => fresh("p"));
    const scope: Scope = {
      m: "m",
      w: "w",
      body: node,
      fresh: new Set(),
      locals: new Map(parameters.map((parameter, index) => [parameter, params[index]])),
    };
    const value = compileExpression(node, scope);
    if (value === undefined) return undefined;
    const operator = fresh("Native");
    const vName = fresh("v");
    definitions.push(
      `${operator}(${["m", "w", ...params].join(", ")}) ==\n  LET ${vName} == ${value.text} IN IF ${vName}.type = "bail" THEN LBail ELSE ${result("m", "w", vName)}`,
    );
    return operator;
  };

  return {
    definitions,
    getOperator: (name) => {
      const functionNode = units.findEntryFunction(name);
      return functionNode && getCompiledOperator(functionNode, compileFunction(functionNode));
    },
    getStepOperator: (name) => {
      const functionNode = units.findEntryFunction(name);
      return functionNode && getCompiledOperator(functionNode, compileAnyFunction(functionNode));
    },
    getExpressionOperator,
  };
};
