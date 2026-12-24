import ts from "@typescript/typescript6";
import { hasModifier } from "../context";
import { printCode } from "./code-tree";
import { getNumber } from "./code-store";
import { getPresent } from "../../get-present";
import { TlaInvariantError } from "../../errors";
import type { ProgramSystem } from "../system";
import { createNativeUnits, type FunctionNode } from "./native-units";
import { getUnitsOf } from "./units";

const {
  isArrayBindingPattern,
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isCaseBlock,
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
  isExpressionStatement,
  isForOfStatement,
  isForStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isIfStatement,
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
  isReturnStatement,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isSwitchStatement,
  isTemplateExpression,
  isThrowStatement,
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

const getIdentifierText = (node: ts.Node) => {
  if (!isIdentifier(node)) throw new TlaInvariantError("A name must be an identifier");
  return node.text;
};

const MUTATORS = new Set(["push", "pop", "shift", "unshift", "splice", "add", "delete", "set"]);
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

const getDifferences = (node: ts.Expression): ts.BinaryExpression[] | undefined => {
  if (isParenthesizedExpression(node)) return getDifferences(node.expression);
  if (!isBinaryExpression(node)) return undefined;
  if (node.operatorToken.kind === SK.MinusToken) return [node];
  if (node.operatorToken.kind !== SK.BarBarToken) return undefined;
  const left = getDifferences(node.left);
  const right = getDifferences(node.right);
  return left === undefined || right === undefined ? undefined : [...left, ...right];
};

const isReading = (node: ts.Node, name: string): boolean =>
  (isIdentifier(node) && node.text === name) ||
  (forEachChild(node, (child) => isReading(child, name)) ?? false);

const isSameButName = (left: ts.Node, right: ts.Node, name: string, other: string): boolean => {
  if (isIdentifier(left) && isIdentifier(right)) {
    return left.text === name ? right.text === other : left.text === right.text && left.text !== other;
  }
  if (isPropertyAccessExpression(left) && isPropertyAccessExpression(right)) {
    return (
      left.questionDotToken === undefined &&
      right.questionDotToken === undefined &&
      left.name.text === right.name.text &&
      isSameButName(left.expression, right.expression, name, other)
    );
  }
  return false;
};

const PRIMITIVE_METHODS = new Set([
  "every",
  "findIndex",
  "has",
  "includes",
  "indexOf",
  "join",
  "some",
]);

const READING_METHODS = new Set([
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

const MATH_FUNCTIONS = new Set(
  "abs acos acosh asin asinh atan atanh cbrt ceil clz32 cos cosh exp expm1 f16round floor fround log log2 log10 log1p round sign sin sinh sqrt tan tanh trunc".split(
    " ",
  ),
);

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
]);

const PLAIN_LIMIT = 2 ** 30;

const LOOP_LIMIT = 1000;

type PlainKind = "int" | "bool";

interface PlainValue {
  text: string;
  kind: PlainKind;
}

interface PlainFunction {
  node: FunctionNode;
  operator: string;
  arity: number;
  kind: PlainKind;
  isRecursive: boolean;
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
  movable?: string;
  isBorrowed?: boolean;
  exits?: Exits;
  fields?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  places?: ReadonlyMap<ts.Node, Place>;
  taken?: Taken;
  params?: ReadonlySet<string>;
  isStoring?: boolean;
}

interface Taken {
  call: ts.CallExpression;
  value: Value;
}

interface Place {
  m: string;
  root: string;
  keys: string[];
  isFound: boolean;
}

interface Value {
  text: string;
  isFresh: boolean;
  isCopy?: boolean;
  index?: string;
}

type Locals = ReadonlyMap<string, string>;

type Rest = (mName: string, wName: string, locals: Locals) => string | undefined;

interface Exits {
  onBreak: Rest;
  onContinue?: Rest;
}

interface Loop {
  body: ts.Statement;
  condition?: ts.Expression;
  increment?: ts.Expression;
  isBodyFirst?: boolean;
  element?: LoopElement;
}

interface LoopElement {
  declaration: ts.VariableDeclaration;
  list: string;
  place?: Pick<Place, "root" | "keys">;
}

interface Bound {
  lines: string[];
  names: string[];
  locals: Map<string, string>;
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

interface Compiled {
  operator: string;
  isPure: boolean;
  isFresh: boolean;
  isCopy: boolean;
}

interface NativeFunctions {
  definitions: string[];
  getOperator: (name: string) => string | undefined;
  getExpressionOperator: (node: ts.Expression, parameters: string[]) => string | undefined;
}

interface FunctionState {
  isPure: boolean;
  isFresh: boolean;
  isCopy: boolean;
  loops: string[];
}

interface PropertyPath {
  root: string;
  keys: string[];
}

interface PathRoot {
  root: string;
  depth: number;
}

export const getNativeFunctions = (
  file: ts.SourceFile,
  lowered: readonly string[],
  system: ProgramSystem,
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
  const compiling: { node: FunctionNode; operator: string; isRecursive: boolean }[] = [];
  let count = 0;
  const fresh = (prefix: string) => {
    count += 1;
    return `${prefix === "Native" ? prefix : `nv${prefix}`}${count}`;
  };
  const isStateName = (name: string, node: ts.Node) =>
    bindings.has(name) && units.getUnit(node).isEntry;
  const isBinding = (name: string, scope: Scope) =>
    !scope.locals.has(name) && isStateName(name, scope.body);
  const findFunction = (node: ts.Expression) => {
    const found = isIdentifier(node) ? units.findDeclaration(node, node.text) : undefined;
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
    const param = functionNode.parameters[index];
    if (param === undefined || !isIdentifier(param.name) || param.dotDotDotToken !== undefined) {
      return false;
    }
    if (param.initializer !== undefined || functionNode.body === undefined) return false;
    if (visiting.has(functionNode)) return true;
    const inner = new Set([...visiting, functionNode]);
    const name = param.name.text;
    let isReadOnly = true;
    const visit = (node: ts.Node, isNested: boolean) => {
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
        if (isNested || !isReadUse(node, inner)) isReadOnly = false;
      }
      forEachChild(node, (child) =>
        visit(
          child,
          isNested ||
            isArrowFunction(child) ||
            isFunctionExpression(child) ||
            isFunctionDeclaration(child),
        ),
      );
    };
    visit(functionNode.body, false);
    return isReadOnly;
  };
  const isNameOnly = (node: ts.Identifier) => {
    const parent = node.parent;
    return (
      (isPropertyAccessExpression(parent) && parent.name === node) ||
      (isPropertyAssignment(parent) && parent.name === node) ||
      (isMethodDeclaration(parent) && parent.name === node)
    );
  };
  const getFieldReads = (functionNode: FunctionNode, index: number): string[] | undefined => {
    const param = functionNode.parameters[index];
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
    const parent = node.parent;
    if (
      isParenthesizedExpression(parent) ||
      isAsExpression(parent) ||
      isNonNullExpression(parent) ||
      isSatisfiesExpression(parent)
    ) {
      return isReadUse(parent, visiting);
    }
    if (isPropertyAccessExpression(parent) && parent.expression === node) {
      const call = parent.parent;
      return isCallExpression(call) && call.expression === parent
        ? READING_METHODS.has(parent.name.text) && isReadUse(call, visiting)
        : isReadUse(parent, visiting);
    }
    if (isElementAccessExpression(parent)) {
      return parent.argumentExpression === node || isReadUse(parent, visiting);
    }
    if (isCallExpression(parent) && parent.expression !== node) {
      const callee = findFunction(parent.expression);
      return (
        callee !== undefined &&
        isReadOnlyParameter(callee, parent.arguments.indexOf(node), visiting)
      );
    }
    if (isBinaryExpression(parent)) {
      const kind = parent.operatorToken.kind;
      if (
        kind === SK.AmpersandAmpersandToken ||
        kind === SK.BarBarToken ||
        kind === SK.QuestionQuestionToken
      ) {
        return isReadUse(parent, visiting);
      }
      return READING_OPERATORS.has(kind);
    }
    if (isPrefixUnaryExpression(parent)) {
      return parent.operator !== SK.PlusPlusToken && parent.operator !== SK.MinusMinusToken;
    }
    if (isConditionalExpression(parent)) {
      return parent.condition === node || isReadUse(parent, visiting);
    }
    return (
      (isForOfStatement(parent) && parent.expression === node) ||
      isTypeOfExpression(parent) ||
      ((isIfStatement(parent) || isWhileStatement(parent) || isDoStatement(parent)) &&
        parent.expression === node)
    );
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

  const getInheritedNames = () => getConstant("LInheritedNames(ModelRun)");

  const readKey = (object: string, key: string) =>
    `LRead(${object}, ${key}, ${getInheritedNames()})`;

  const readName = (object: string, name: string) =>
    name === "length" || name === "size"
      ? `LGet(${object}, ${getUnitsOf(name)})`
      : readKey(object, getConstant(`Str(${getUnitsOf(name)})`));

  const bindName = (
    target: ts.BindingName,
    value: string,
    isHeld: boolean,
    scope: Scope,
  ): Bound | undefined => {
    if (isIdentifier(target)) {
      return { lines: [], names: [], locals: new Map([[target.text, value]]) };
    }
    if (target.elements.length === 0) return undefined;
    const bound: Bound = { lines: [], names: [], locals: new Map() };
    for (const [index, element] of target.elements.entries()) {
      if (isOmittedExpression(element)) continue;
      const property = isArrayBindingPattern(target)
        ? undefined
        : (element.propertyName ?? element.name);
      if (
        element.dotDotDotToken !== undefined ||
        (property !== undefined && !isIdentifier(property) && !isStringLiteral(property))
      ) {
        return undefined;
      }
      const read =
        property === undefined
          ? `LElement(${value}, ${index + 1})`
          : readName(value, property.text);
      const inner = { ...scope, locals: new Map([...scope.locals, ...bound.locals]) };
      const fallback =
        element.initializer === undefined
          ? undefined
          : compileArguments([element.initializer], inner, true)?.[0];
      if (element.initializer !== undefined && fallback === undefined) return undefined;
      const name = fresh("l");
      const given = isHeld || !isIdentifier(element.name) ? read : `LOwn(${read})`;
      const missing = fresh("c");
      bound.lines.push(
        `${name} == ${
          fallback === undefined
            ? given
            : `(LET ${missing} == ${given} IN IF ${missing}.type = "undefined" THEN ${fallback} ELSE ${missing})`
        }`,
      );
      bound.names.push(name);
      const nested = bindName(element.name, name, isHeld, inner);
      if (nested === undefined) return undefined;
      bound.lines.push(...nested.lines);
      bound.names.push(...nested.names);
      for (const [text, local] of nested.locals) bound.locals.set(text, local);
    }
    return bound;
  };

  const openBound = (bound: Bound, body: string) =>
    bound.lines.length === 0
      ? body
      : `(LET ${bound.lines.join("\n      ")}\n  IN IF ${bound.names.map((name) => `${name}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE\n  ${body})`;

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

  const getOwned = (value: Value, scope: Scope) =>
    value.isFresh || scope.isBorrowed === true
      ? value.text
      : `${value.isCopy === true ? "LCopied" : "LOwn"}(${value.text})`;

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
    const parent = node.parent;
    if (isParenthesizedExpression(parent) || isNonNullExpression(parent)) {
      return isMemberRead(parent);
    }
    if (isElementAccessExpression(parent)) return parent.expression === node;
    if (!isPropertyAccessExpression(parent)) return false;
    const call = parent.parent;
    return (
      !isCallExpression(call) ||
      call.expression !== parent ||
      PRIMITIVE_METHODS.has(parent.name.text) ||
      (READING_METHODS.has(parent.name.text) && isMemberRead(call))
    );
  };

  const isOnlyRead = (body: ts.Node, declaration: ts.Identifier) => {
    const isStored = (node: ts.Node): boolean =>
      (isIdentifier(node) &&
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
    isOwned: boolean,
  ): string[] | undefined => {
    const values = args.map((argument) => compileExpression(argument, scope));
    return values.some((value) => value === undefined)
      ? undefined
      : values.map((value) =>
          isOwned && value !== undefined ? getOwned(value, scope) : (value?.text ?? ""),
        );
  };

  const openCallback = (
    node: ts.Expression,
    scope: Scope,
    arity: number,
  ): OpenCallback | undefined => {
    if (
      !isArrowFunction(node) ||
      node.parameters.length > arity ||
      node.parameters.some(
        (parameter) =>
          parameter.initializer !== undefined || parameter.dotDotDotToken !== undefined,
      ) ||
      (ts.getModifiers(node) ?? []).length > 0
    ) {
      return undefined;
    }
    const params = Array.from({ length: arity }, () => fresh("p"));
    const bound: Bound = { lines: [], names: [], locals: new Map() };
    for (const [index, parameter] of node.parameters.entries()) {
      const given = bindName(parameter.name, params[index], true, {
        ...scope,
        locals: new Map([...scope.locals, ...bound.locals]),
      });
      if (given === undefined) return undefined;
      bound.lines.push(...given.lines);
      bound.names.push(...given.names);
      for (const [text, local] of given.locals) bound.locals.set(text, local);
    }
    const inner = {
      ...scope,
      locals: new Map([...scope.locals, ...bound.locals]),
      assignable: undefined,
      movable: undefined,
      exits: undefined,
      fresh: new Set<string>(),
      params: undefined,
    };
    return { params, inner, bound };
  };

  const compileCallback = (
    node: ts.Expression | undefined,
    scope: Scope,
    isOwned: boolean,
    arity = 2,
  ): Value | undefined => {
    if (node !== undefined && isIdentifier(node)) {
      const callee = getCallee(node, scope);
      const functionNode = getCalleeNode(node, scope);
      if (
        callee === undefined ||
        functionNode === undefined ||
        !callee.isPure ||
        functionNode.parameters.length > arity
      ) {
        return undefined;
      }
      const params = Array.from({ length: arity }, () => fresh("p"));
      const call = `LValue(${callee.operator}(${[scope.m, scope.w, ...params.slice(0, functionNode.parameters.length)].join(", ")}))`;
      return {
        text: `LAMBDA ${params.join(", ")} : ${isOwned ? getOwned({ ...callee, text: call }, scope) : call}`,
        isFresh: callee.isFresh,
      };
    }
    const callback = node === undefined ? undefined : openCallback(node, scope, arity);
    if (callback === undefined || node === undefined || !isArrowFunction(node)) return undefined;
    const state: FunctionState = { isPure: true, isFresh: true, isCopy: true, loops: [] };
    const body = isBlock(node.body)
      ? (() => {
          const text = compileStatements(
            node.body.statements,
            callback.inner,
            (mName, wName) => result(mName, wName, "Undefined"),
            state,
          );
          return text === undefined ? undefined : { text: `LValue(${text})`, isFresh: false };
        })()
      : compileExpression(node.body, callback.inner);
    return body === undefined || !state.isPure || state.loops.length > 0
      ? undefined
      : {
          text: `LAMBDA ${callback.params.join(", ")} : ${openBound(callback.bound, isOwned ? getOwned(body, scope) : body.text)}`,
          isFresh: body.isFresh,
        };
  };

  const isRealmGlobal = (name: string, scope: Scope) =>
    !scope.locals.has(name) && !units.getUnit(scope.body).declared.has(name);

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
            text: `${method === "values" ? "LValues" : "LKeys"}(${receiver.text})`,
            isFresh: false,
          };
    }
    if ((method !== "filter" && method !== "map") || node.arguments.length !== 1) return undefined;
    const iterator = compileIterator(node.expression.expression, scope);
    const callback = compileCallback(node.arguments[0], scope, method === "map");
    return iterator === undefined || callback === undefined
      ? undefined
      : {
          text: `${method === "map" ? "LMap" : "LFilter"}(${iterator.text}, ${callback.text})`,
          isFresh: false,
        };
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
    const calleeArgs = [...padded];
    const twinArgs: string[] = [];
    for (let index = 0; index < functionNode.parameters.length; index++) {
      const read = twin.fields[index];
      const argument = node.arguments[index];
      if (read === undefined) {
        twinArgs.push(padded[index]);
        continue;
      }
      if (argument === undefined || !isObjectLiteralExpression(argument)) return undefined;
      const locals = new Map<string, string>();
      let literal = "LEmptyObject";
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
        literal = `LPut(${literal}, ${getUnitsOf(key)}, ${local})`;
        locals.set(key, local);
      }
      const fields = read.map((field) => locals.get(field));
      if (fields.some((field) => field === undefined)) return undefined;
      calleeArgs[index] = literal;
      twinArgs.push(...fields.map((field) => field ?? ""));
    }
    return {
      text: `(${lets.join(" ")} IF ${bails.join(" \\/ ")} THEN LValue(${callee.operator}(${[scope.m, scope.w, ...calleeArgs].join(", ")})) ELSE LValue(${twin.operator}(${[scope.m, scope.w, ...twinArgs].join(", ")})))`,
      isFresh: callee.isFresh && twin.isFresh,
    };
  };

  const compileSortKeys = (
    receiver: string,
    comparator: ts.Expression | undefined,
    scope: Scope,
  ): string | undefined => {
    if (
      comparator === undefined ||
      !isArrowFunction(comparator) ||
      isBlock(comparator.body) ||
      comparator.parameters.length !== 2
    ) {
      return undefined;
    }
    const differences = getDifferences(comparator.body);
    const [first, second] = comparator.parameters.map((parameter) => parameter.name);
    if (differences === undefined || !isIdentifier(first) || !isIdentifier(second)) {
      return undefined;
    }
    const isAscending = differences.map((difference) => isReading(difference.left, first.text));
    const keys = differences.map((difference, index) =>
      isAscending[index] ? difference.left : difference.right,
    );
    if (
      differences.some(
        (difference, index) =>
          !isSameButName(
            keys[index],
            isAscending[index] ? difference.right : difference.left,
            first.text,
            second.text,
          ),
      )
    ) {
      return undefined;
    }
    const callback = openCallback(comparator, scope, 2);
    if (callback === undefined) return undefined;
    const position = fresh("k");
    const texts = keys.map((key) => compileExpression(key, callback.inner)?.text);
    return texts.some((text) => text === undefined)
      ? undefined
      : `LSortKeys(${receiver}, <<${isAscending.map((isUp) => (isUp ? "TRUE" : "FALSE")).join(", ")}>>, LAMBDA ${callback.params[0]}, ${position} : ${texts.length === 1 ? texts[0] : `CASE ${texts.map((text, index) => `${position} = ${index + 1} -> ${text}`).join(" [] ")}`})`;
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
        : `LConcatPart(${value.isFresh || scope.isBorrowed === true ? value.text : `LCopied(${value.text})`})`,
    );
    return {
      text: `LArray(${[`LArrayElems(${receiver})`, ...parts].join(" \\o ")})`,
      isFresh: true,
    };
  };

  const compileCall = (node: ts.CallExpression, scope: Scope): Value | undefined => {
    const callee = getCallee(node.expression, scope);
    if (callee !== undefined) {
      const functionNode = getCalleeNode(node.expression, scope);
      const values = node.arguments.map((argument, index) =>
        isObjectLiteralExpression(argument) &&
        functionNode !== undefined &&
        isReadOnlyParameter(functionNode, index)
          ? compileObjectLiteral(argument, scope, true)
          : compileBorrowed(argument, scope),
      );
      const args = values.some((value) => value === undefined)
        ? undefined
        : values.map((value) => value?.text ?? "");
      if (!callee.isPure || args === undefined || functionNode === undefined) return undefined;
      if (args.length > functionNode.parameters.length) return undefined;
      const padded = [
        ...args,
        ...functionNode.parameters.slice(args.length).map(() => "Undefined"),
      ];
      return (
        compileTwinCall(node, functionNode, callee, padded, scope) ?? {
          text: `LValue(${callee.operator}(${[scope.m, scope.w, ...padded].join(", ")}))`,
          isFresh: callee.isFresh,
          isCopy: callee.isCopy,
        }
      );
    }
    const source = node.arguments[0];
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
      const callback = compileCallback(node.arguments[1], scope, true);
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
      node.arguments.length >= 1
    ) {
      const args = compileArguments(node.arguments, scope, false);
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
          value && (isSpreadElement(argument) ? `LArrayElems(${value.text})` : `<<${value.text}>>`)
        );
      });
      return parts.length === 0 || parts.some((part) => part === undefined)
        ? undefined
        : {
            text: `LExtreme("${node.expression.name.text}", ${parts.join(" \\o ")})`,
            isFresh: true,
          };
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
            text: `${objectFunction.operator}(${object.text})`,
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
        const isKeeping = method === "filter" || method === "slice";
        const receiver =
          iterator ??
          (isKeeping
            ? compileSource(node.expression.expression, scope)
            : compileBorrowed(node.expression.expression, scope));
        if (receiver === undefined || (iterator !== undefined && method === "slice")) {
          return undefined;
        }
        if (method === "slice") {
          const args = compileArguments(node.arguments, scope, false);
          return args === undefined || args.length > 2
            ? undefined
            : {
                text: `LSlice(${receiver.text}, ${args[0] ?? "Undefined"}, ${args[1] ?? "Undefined"})`,
                isFresh: receiver.isFresh,
                isCopy: true,
              };
        }
        const callback =
          node.arguments.length === 1
            ? compileCallback(node.arguments[0], scope, method === "map")
            : undefined;
        return callback === undefined || iterating === undefined
          ? undefined
          : {
              text: `${iterating}(${receiver.text}, ${callback.text})`,
              isFresh: method === "map" || (isKeeping && receiver.isFresh),
              isCopy: isKeeping,
              index:
                method === "find" ? `LFindIndex(${receiver.text}, ${callback.text})` : undefined,
            };
      }
      if (method === "reduce") {
        const receiver =
          compileIterator(node.expression.expression, scope) ??
          compileBorrowed(node.expression.expression, scope);
        const callback = compileCallback(node.arguments[0], scope, false, 3);
        const start = node.arguments[1];
        if (receiver === undefined || callback === undefined || node.arguments.length > 2) {
          return undefined;
        }
        if (start === undefined) {
          return {
            text: `LReduceElements(${receiver.text}, ${callback.text})`,
            isFresh: false,
          };
        }
        const first = compileExpression(start, scope);
        return first === undefined
          ? undefined
          : {
              text: `LReduce(${receiver.text}, ${first.text}, ${callback.text})`,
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
      if (method === "sort") {
        const receiver = compileSource(node.expression.expression, scope);
        const order =
          node.arguments.length === 0 ? "string" : getComparatorOrder(node.arguments[0]);
        const comparator =
          order === undefined ? compileCallback(node.arguments[0], scope, false) : undefined;
        if (
          receiver === undefined ||
          !(receiver.isFresh || receiver.isCopy === true) ||
          (order === undefined && comparator === undefined) ||
          node.arguments.length > 1
        ) {
          return undefined;
        }
        return {
          text:
            comparator === undefined
              ? `LSort(${receiver.text}, "${order}")`
              : (compileSortKeys(receiver.text, node.arguments[0], scope) ??
                `LSortBy(${receiver.text}, ${comparator.text})`),
          isFresh: receiver.isFresh,
          isCopy: true,
        };
      }
      if (method === "with") {
        const receiver = compileExpression(node.expression.expression, scope);
        const args = compileArguments(node.arguments, scope, false);
        return receiver === undefined || args?.length !== 2
          ? undefined
          : { text: `LWith(${receiver.text}, ${args[0]}, ${args[1]})`, isFresh: true };
      }
      if (!METHODS.has(method) || MUTATORS.has(method)) return undefined;
      const receiver = compileBorrowed(node.expression.expression, scope);
      const args = compileArguments(node.arguments, scope, false);
      if (receiver === undefined || args === undefined) return undefined;
      return {
        text: `LMethod(${receiver.text}, "${method}", <<${args.join(", ")}>>).v`,
        isFresh: false,
      };
    }
    return undefined;
  };

  const getReplacedNames = (properties: readonly ts.ObjectLiteralElementLike[]) => {
    const names = properties.flatMap((property) =>
      (isPropertyAssignment(property) || isShorthandPropertyAssignment(property)) &&
      (isIdentifier(property.name) || isStringLiteral(property.name))
        ? [getUnitsOf(property.name.text)]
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
  ): Value | undefined => {
    const values = compileArguments(
      node.properties.flatMap((property) =>
        isPropertyAssignment(property)
          ? [property.initializer]
          : isShorthandPropertyAssignment(property)
            ? [property.name]
            : [],
      ),
      scope,
      true,
    );
    return values === undefined
      ? undefined
      : {
          text: `LLiteral(${getConstant(`<<${names.map(getUnitsOf).join(", ")}>>`)}, <<${values.join(", ")}>>)`,
          isFresh: true,
        };
  };

  const compileObjectLiteral = (
    node: ts.ObjectLiteralExpression,
    outer: Scope,
    isArgument: boolean,
    replaced?: readonly string[],
  ): Value | undefined => {
    const isBorrowed = isArgument || outer.isBorrowed === true;
    const scope = { ...outer, isBorrowed };
    const names = getPlainNames(node);
    if (names !== undefined) return compilePlainLiteral(node, names, scope);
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
            ? `LFields(${value.text})`
            : isBorrowed || value.isFresh
              ? `LSpreadShared(${text}, ${value.text})`
              : `LSpread(${text}, ${value.text}, ${getReplacedNames(node.properties.slice(node.properties.indexOf(property) + 1))})`;
        continue;
      }
      const name = property.name;
      const computed =
        name !== undefined && isComputedPropertyName(name)
          ? compileExpression(name.expression, scope)
          : undefined;
      const key =
        name !== undefined && (isIdentifier(name) || isStringLiteral(name)) ? name.text : undefined;
      if (
        (key === undefined && computed === undefined) ||
        (key !== undefined && (key === "__proto__" || isIndexKey(key)))
      ) {
        return undefined;
      }
      const put =
        key === undefined
          ? `LPutKey(${text}, ${computed?.text}, `
          : `LPut(${text}, ${getUnitsOf(key)}, `;
      const step =
        key !== undefined
          ? `.${key}`
          : name !== undefined && isComputedPropertyName(name)
            ? getComputedStep(name.expression)
            : undefined;
      const replacement =
        isReplacing && step !== undefined && isPropertyAssignment(property)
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
            : compileReplacement(element.expression, replaced, scope);
        if (source !== undefined) {
          isTaken = true;
          parts.push(`LElems(${source})`);
          continue;
        }
        const spread =
          compileIterator(element.expression, scope) ??
          compileExpression(element.expression, scope);
        if (spread === undefined) return undefined;
        parts.push(
          scope.isBorrowed === true || spread.isFresh
            ? `LElems(${spread.text})`
            : `LSpreadElems(${spread.text})`,
        );
      } else if (index === 0 || isSpreadElement(node.elements[index - 1])) {
        const end = node.elements.findIndex(
          (other, otherIndex) => otherIndex > index && isSpreadElement(other),
        );
        const owned = compileArguments(
          node.elements.slice(index, end === -1 ? undefined : end),
          scope,
          true,
        );
        if (owned === undefined) return undefined;
        parts.push(`<<${owned.join(", ")}>>`);
      }
    }
    return {
      text: `LArray(${parts.length === 0 ? "<<>>" : parts.join(" \\o ")})`,
      isFresh: true,
    };
  };

  const getComputedStep = (key: ts.Expression) =>
    isIdentifier(key) ? `[${key.text}` : undefined;

  const getStep = (node: ts.Expression) =>
    isPropertyAccessExpression(node) && node.questionDotToken === undefined
      ? `.${node.name.text}`
      : isElementAccessExpression(node) && node.questionDotToken === undefined
        ? getComputedStep(node.argumentExpression)
        : undefined;

  const isAtPath = (node: ts.Expression, path: readonly string[], scope: Scope): boolean => {
    if (isParenthesizedExpression(node) || isAsExpression(node) || isNonNullExpression(node)) {
      return isAtPath(node.expression, path, scope);
    }
    if (path.length === 1) {
      return (
        isIdentifier(node) &&
        node.text === path[0] &&
        (isBinding(node.text, scope) ||
          scope.movable === node.text ||
          getPlace(node, scope) !== undefined)
      );
    }
    return (
      (isPropertyAccessExpression(node) || isElementAccessExpression(node)) &&
      getStep(node) === path.at(-1) &&
      isAtPath(node.expression, path.slice(0, -1), scope)
    );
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
    return replacement ?? compileArguments([node], scope, true)?.[0];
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
      return compileObjectLiteral(node, scope, false, replaced)?.text;
    }
    if (isConditionalExpression(node)) {
      const condition = compileExpression(node.condition, scope);
      const whenTrue = compileStored(node.whenTrue, replaced, scope);
      const whenFalse = compileStored(node.whenFalse, replaced, scope);
      return condition === undefined || whenTrue === undefined || whenFalse === undefined
        ? undefined
        : chooseText(condition.text, whenTrue, whenFalse);
    }
    if (
      !isCallExpression(node) ||
      node.questionDotToken !== undefined ||
      !isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken !== undefined ||
      !isAtPath(node.expression.expression, replaced, scope)
    ) {
      return undefined;
    }
    const method = node.expression.name.text;
    if (method === "filter" || method === "slice") return compileCall(node, scope)?.text;
    const receiver = compileExpression(node.expression.expression, scope);
    if (receiver === undefined) return undefined;
    if (method === "concat") return compileConcat(receiver.text, node.arguments, scope)?.text;
    const callback = node.arguments[0];
    if (
      method !== "map" ||
      node.arguments.length !== 1 ||
      !isArrowFunction(callback) ||
      isBlock(callback.body)
    ) {
      return undefined;
    }
    const element = callback.parameters[0]?.name;
    const opened = openCallback(callback, scope, 2);
    if (element === undefined || !isIdentifier(element) || opened === undefined) return undefined;
    const body = compileStored(callback.body, [element.text], {
      ...opened.inner,
      movable: element.text,
    });
    return body === undefined
      ? undefined
      : `LMap(${receiver.text}, LAMBDA ${opened.params.join(", ")} : ${openBound(opened.bound, body)})`;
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
      return { text: getConstant(`Str(${getUnitsOf(node.text)})`), isFresh: true };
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
              (scope.isStoring === true && scope.params?.has(local) === true)) &&
            !isUsedLater(node, scope.body),
        };
      }
      if (isBinding(node.text, scope)) {
        return { text: `${scope.m}.${node.text}`, isFresh: false };
      }
      if (node.text === "undefined") {
        return isRealmGlobal("undefined", scope)
          ? { text: "Undefined", isFresh: true }
          : undefined;
      }
      const constant = units.findDeclaration(node, node.text);
      return constant === undefined || isFunctionLike(constant)
        ? undefined
        : compileExpression(constant, { ...scope, locals: new Map(), fields: undefined });
    }
    if (isPropertyAccessExpression(node)) {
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
      return key === undefined ? undefined : compileRead(node, (object) => readKey(object, key.text), scope);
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
            : [getConstant(`Str(${getUnitsOf(part)})`)]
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
        : { text: `LTypeOf(${operand.text})`, isFresh: false };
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
    if (isObjectLiteralExpression(node)) return compileObjectLiteral(node, scope, false);
    if (isArrayLiteralExpression(node)) return compileArrayLiteral(node, scope, undefined);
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
      return values === undefined ? undefined : { text: `LNewSet(${values.text})`, isFresh: true };
    }
    return undefined;
  };

  const getPath = (node: ts.Expression, scope: Scope): PropertyPath | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getPath(node.expression, scope);
    }
    if (isIdentifier(node)) {
      if (isBinding(node.text, scope)) return { root: node.text, keys: [] };
      const place = getPlace(node, scope);
      return place && { root: place.root, keys: getPlaceKeys(place, scope) };
    }
    if (
      isPropertyAccessExpression(node) &&
      node.questionDotToken === undefined &&
      isIdentifier(node.name)
    ) {
      const base = getPath(node.expression, scope);
      return base === undefined
        ? undefined
        : { root: base.root, keys: [...base.keys, `Str(${getUnitsOf(node.name.text)})`] };
    }
    if (isElementAccessExpression(node) && node.questionDotToken === undefined) {
      const base = getPath(node.expression, scope);
      const key = compileExpression(node.argumentExpression, scope);
      return base === undefined || key === undefined
        ? undefined
        : { root: base.root, keys: [...base.keys, key.text] };
    }
    return undefined;
  };

  const getFoundPath = (
    node: ts.Expression,
    index: string,
    scope: Scope,
  ): PropertyPath | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getFoundPath(node.expression, index, scope);
    }
    const list =
      isCallExpression(node) && isPropertyAccessExpression(node.expression)
        ? getPath(node.expression.expression, scope)
        : undefined;
    return list && { root: list.root, keys: [...list.keys, index] };
  };

  const getPlaceKeys = (place: Place, scope: Scope) =>
    place.keys.map((key) => getPresent(scope.locals.get(key), "a place's key"));

  const readPlace = (place: Place, scope: Scope) =>
    getPlaceKeys(place, scope).reduce(
      (container, key, index) =>
        `${place.isFound && index === place.keys.length - 1 ? "LFound" : "LIndex"}(${container}, ${key})`,
      `${scope.m}.${place.root}`,
    );

  const findBinder = (name: string, from: ts.Node, body: ts.Node): ts.Node | undefined => {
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
          : (isForOfStatement(node) || isForStatement(node)) &&
              node.initializer !== undefined &&
              isVariableDeclarationList(node.initializer)
            ? [node.initializer]
            : [];
      const found = isFunctionLike(node)
        ? node.parameters.find(isNamed)
        : lists.flatMap((list) => [...list.declarations]).find(isNamed);
      if (found !== undefined || node === body) return found;
    }
    return undefined;
  };

  const getPlace = (node: ts.Identifier, scope: Scope): Place | undefined => {
    if (scope.places === undefined || scope.places.size === 0) return undefined;
    const binder = findBinder(node.text, node, scope.body);
    return binder && scope.places.get(binder);
  };

  const getFate = (
    area: ts.Node,
    body: ts.Node,
    position: number,
    root: string,
    depth: number,
  ): "kept" | "written" | "moved" => {
    let isWritten = false;
    const isMoved = (node: ts.Node): boolean => {
      if (node.getStart() >= position) {
        if (isBinaryExpression(node) && isIdentifier(node.left) && node.left.text === root) {
          if (
            node.operatorToken.kind >= SK.FirstAssignment &&
            node.operatorToken.kind <= SK.LastAssignment
          ) {
            return true;
          }
        }
        const change = getChange(node, body);
        if (change === "any" || (change?.root === root && change.depth < depth)) return true;
        if (change?.root === root) isWritten = true;
      }
      return forEachChild(node, isMoved) ?? false;
    };
    return isMoved(area) ? "moved" : isWritten ? "written" : "kept";
  };

  const updatePath = (
    path: PropertyPath,
    scope: Scope,
    change: (value: string) => string,
    rest: (mName: string, result: string) => string | undefined,
  ): string | undefined => {
    const names = path.keys.map(() => fresh("k"));
    const containers = [`${scope.m}.${path.root}`, ...path.keys.map(() => fresh("o"))];
    const reads = path.keys.map(
      (key, index) =>
        `${names[index]} == ${key}\n  ${containers[index + 1]} == LIndex(${containers[index]}, ${names[index]})`,
    );
    const changed = fresh("r");
    const rebuilt = path.keys.reduceRight(
      (inner, _index, index) => `LAssign(${containers[index]}, ${names[index]}, ${inner})`,
      `${changed}.c`,
    );
    const updated = fresh("u");
    const mName = fresh("m");
    const next = rest(mName, `${changed}.v`);
    return next === undefined
      ? undefined
      : `LET ${[...reads, `${changed} == ${change(containers.at(-1) ?? "")}`, `${updated} == ${rebuilt}`].join("\n  ")}\n  IN IF ${updated}.type = "bail" THEN LBail ELSE\n  LET ${mName} == [${scope.m} EXCEPT !.${path.root} = ${updated}] IN\n  ${next}`;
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
      return isVariableDeclaration(binder) &&
        isIdentifier(binder.name) &&
        !isAssignedIn(body, node.text)
        ? getDeclaredRoot(binder, body)
        : undefined;
    }
    if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return undefined;
    const base = getPathRoot(node.expression, body);
    return base === undefined ? undefined : { root: base.root, depth: base.depth + 1 };
  };

  const getDeclaredRoot = (
    declaration: ts.VariableDeclaration,
    body: ts.Node,
  ): PathRoot | undefined => {
    const loop = declaration.parent.parent;
    if (isForOfStatement(loop)) {
      const list = getPathRoot(loop.expression, body);
      return list && { root: list.root, depth: list.depth + 1 };
    }
    return declaration.initializer && getValueRoot(declaration.initializer, body);
  };

  const getValueRoot = (node: ts.Expression, body: ts.Node): PathRoot | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getValueRoot(node.expression, body);
    }
    if (
      !isCallExpression(node) ||
      !isPropertyAccessExpression(node.expression) ||
      node.expression.name.text !== "find"
    ) {
      return getPathRoot(node, body);
    }
    const list = getPathRoot(node.expression.expression, body);
    return list && { root: list.root, depth: list.depth + 1 };
  };

  const getChange = (node: ts.Node, body: ts.Node): PathRoot | "any" | undefined => {
    if (
      isBinaryExpression(node) &&
      (node.operatorToken.kind === SK.EqualsToken || COMPOUND.has(node.operatorToken.kind))
    ) {
      if (isIdentifier(node.left)) return undefined;
      const target = getPathRoot(node.left, body);
      return target === undefined ? "any" : { root: target.root, depth: target.depth - 1 };
    }
    if (
      (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
      (node.operator === SK.PlusPlusToken || node.operator === SK.MinusMinusToken)
    ) {
      if (isIdentifier(node.operand)) return undefined;
      const target = getPathRoot(node.operand, body);
      return target === undefined ? "any" : { root: target.root, depth: target.depth - 1 };
    }
    if (isDeleteExpression(node)) return "any";
    if (!isCallExpression(node)) return undefined;
    if (isIdentifier(node.expression)) {
      const callee = findFunction(node.expression);
      return callee === undefined || compileFunction(callee)?.isPure === true ? undefined : "any";
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.name) &&
      MUTATORS.has(node.expression.name.text)
    ) {
      return getPathRoot(node.expression.expression, body) ?? "any";
    }
    return undefined;
  };

  const isChangedAfter = (
    area: ts.Node,
    body: ts.Node,
    position: number,
    root: string | undefined,
    depth: number,
  ) => {
    const isChanged = (node: ts.Node): boolean => {
      if (node.getStart() >= position) {
        const change = getChange(node, body);
        if (
          change === "any" ||
          (change !== undefined &&
            (root === undefined ||
              (change.root === root && change.depth >= depth)))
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
        if (isReturnStatement(child) || isThrowStatement(child)) return false;
      }
    }
    return false;
  };

  const isDeclaredOnce = (body: ts.Node, name: string) => {
    let innerCount = 0;
    const visit = (node: ts.Node): void => {
      if (
        (isVariableDeclaration(node) || isParameter(node) || isBindingElement(node)) &&
        isIdentifier(node.name) &&
        node.name.text === name
      ) {
        innerCount += 1;
      }
      forEachChild(node, visit);
    };
    visit(body);
    return innerCount === 1;
  };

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

  const result = (mName: string, wName: string, value: string) =>
    `[type |-> "ok", m |-> ${mName}, w |-> ${wName}, v |-> ${value}]`;

  const isAssignedIn = (body: ts.Node, name: string): boolean => {
    const isAssigned = (node: ts.Node): boolean => {
      const target =
        isBinaryExpression(node) &&
        (node.operatorToken.kind === SK.EqualsToken || COMPOUND.has(node.operatorToken.kind))
          ? node.left
          : isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)
            ? node.operand
            : undefined;
      return (
        (target !== undefined &&
          isIdentifier(target) &&
          target.text === name &&
          (isBinaryExpression(node) || isStepping(node))) ||
        (forEachChild(node, isAssigned) ?? false)
      );
    };
    return isAssigned(body);
  };

  const isStepping = (node: ts.Node) =>
    (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
    (node.operator === SK.PlusPlusToken || node.operator === SK.MinusMinusToken);

  const carryLocals = (scope: Scope, locals: Locals): Locals =>
    scope.assignable === undefined || scope.assignable.size === 0
      ? scope.locals
      : new Map(
          [...scope.locals].map(([name, value]) => [
            name,
            scope.assignable?.has(name) ? (locals.get(name) ?? value) : value,
          ]),
        );

  const getAssigned = (node: ts.Node, scope: Scope) =>
    [...(scope.assignable ?? [])].filter((name) => isAssignedIn(node, name));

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
    const places = new Map(scope.places);
    const lines: string[] = [];
    const names: string[] = [];
    for (const declaration of declarations) {
      const initializer = declaration.initializer;
      const inner = { ...scope, locals, places };
      const target = declaration.name;
      const isReading =
        !isLet &&
        isIdentifier(target) &&
        isDeclaredOnce(scope.body, target.text) &&
        isOnlyRead(scope.body, target) &&
        !isChangedAfter(scope.body, scope.body, declaration.getEnd(), undefined, 0);
      const value: Value | undefined =
        initializer === undefined
          ? { text: "Undefined", isFresh: true }
          : isReading
            ? compileBorrowed(initializer, inner)
            : compileExpression(initializer, inner);
      if (value === undefined) return undefined;
      const name = fresh("l");
      const assigned = getBoundNames(target).filter(
        (text) => isLet && isAssignedIn(scope.body, text),
      );
      const isAssigned = assigned.length > 0;
      if (isAssigned && (!isIdentifier(target) || !isDeclaredOnce(scope.body, target.text))) {
        return undefined;
      }
      const path =
        value.isFresh || isAssigned || initializer === undefined
          ? undefined
          : getPath(initializer, inner);
      const found =
        value.index === undefined || isAssigned || initializer === undefined
          ? undefined
          : getFoundPath(initializer, value.index, inner);
      const spot = path ?? found;
      if (
        spot !== undefined &&
        spot.keys.length > 0 &&
        isIdentifier(target) &&
        getFate(scope.body, scope.body, declaration.getEnd(), spot.root, spot.keys.length) === "written"
      ) {
        const keys = spot.keys.map((key, index) => {
          const keyName = fresh("k");
          lines.push(`${keyName} == ${key}`);
          names.push(keyName);
          const local = `${target.text}#${declaration.pos}#${index}`;
          locals.set(local, keyName);
          return local;
        });
        const place = { m: scope.m, root: spot.root, keys, isFound: found !== undefined };
        places.set(declaration, place);
        lines.push(`${name} == ${found === undefined ? value.text : readPlace(place, inner)}`);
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
          ));
      lines.push(
        `${name} == ${isHeld || !isIdentifier(target) ? value.text : getOwned(value, scope)}`,
      );
      if (isIdentifier(target) && isAssigned) assignable.add(target.text);
      else if (
        isIdentifier(target) &&
        (value.isFresh || (value.isCopy === true && !isHeld)) &&
        isDeclaredOnce(scope.body, target.text)
      ) {
        held.add(name);
      }
      const bound = bindName(target, name, isHeld, inner);
      if (bound === undefined) return undefined;
      lines.push(...bound.lines);
      names.push(name, ...bound.names);
      for (const [text, local] of bound.locals) {
        locals.set(text, local);
        if (
          value.isFresh &&
          isArrayBindingPattern(target) &&
          target.elements.every(
            (element) =>
              isOmittedExpression(element) ||
              (isIdentifier(element.name) && element.initializer === undefined),
          ) &&
          isDeclaredOnce(scope.body, text)
        ) {
          held.add(local);
        }
      }
    }
    const body = rest({ ...scope, locals, assignable, places, fresh: held });
    return body === undefined
      ? undefined
      : `LET ${lines.join("\n      ")}\n  IN IF ${names.map((name) => `${name}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE\n  ${body}`;
  };

  const compileLoop = (
    loop: Loop,
    node: ts.Statement,
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    const operator = fresh("Loop");
    const assigned = getAssigned(node, scope);
    const mName = fresh("m");
    const wName = fresh("w");
    const count = fresh("n");
    const list = loop.element === undefined ? undefined : fresh("e");
    const inner: Scope = {
      ...scope,
      m: mName,
      w: wName,
      fresh: new Set(),
      params: undefined,
      locals: new Map([...scope.locals.keys()].map((name) => [name, fresh("p")])),
      fields:
        scope.fields &&
        new Map(
          [...scope.fields].map(([name, fields]) => [
            name,
            new Map([...fields.keys()].map((field) => [field, fresh("p")])),
          ]),
        ),
    };
    const getArguments = (from: Scope, locals: Locals) => [
      ...(list === undefined ? [] : [from === scope ? (loop.element?.list ?? "") : list]),
      ...locals.values(),
      ...[...(from.fields?.values() ?? [])].flatMap((fields) => [...fields.values()]),
    ];
    const leave = leaveWith(operator, assigned);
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
    const taken =
      loop.element === undefined ? undefined : bindName(loop.element.declaration.name, element, true, inner);
    if (loop.element !== undefined && taken === undefined) return undefined;
    const place = loop.element?.place;
    const bodyScope: Scope = {
      ...inner,
      exits: { onBreak: leave, onContinue },
      locals:
        loop.element === undefined
          ? inner.locals
          : new Map([
              ...inner.locals,
              ...(taken?.locals ?? []),
              ...(place === undefined ? [] : [[operator, `IntV(${count})`] as const]),
            ]),
      places:
        loop.element === undefined || place === undefined
          ? inner.places
          : new Map([
              ...(inner.places ?? []),
              [
                loop.element.declaration,
                { m: "", root: place.root, keys: [...place.keys, operator], isFound: false },
              ],
            ]),
    };
    const compileOnce = () => compileStatements([loop.body], bodyScope, onContinue, state);
    const body = loop.isBodyFirst === true ? compileOnce() : test(inner, compileOnce);
    if (body === undefined) return undefined;
    const formals = [mName, wName, count, ...getArguments(inner, inner.locals)];
    state.loops.push(
      `RECURSIVE ${operator}(${formals.map(() => "_").join(", ")})`,
      `${operator}(${formals.join(", ")}) ==\n  ${
        list === undefined
          ? `IF ${count} = ${LOOP_LIMIT} THEN LBail ELSE\n  ${body}`
          : `IF ${count} = Len(${list}) THEN ${leave(mName, wName, inner.locals)} ELSE\n  LET ${element} == ${list}[${count} + 1] IN\n  ${taken === undefined ? body : openBound(taken, body)}`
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
    const declaration = node.initializer.declarations[0];
    const variable = declaration.name;
    const value =
      compileIterator(node.expression, scope) ?? compileExpression(node.expression, scope);
    if (
      (blockFlags !== NF.Let && blockFlags !== NF.Const) ||
      getBoundNames(variable).some((name) => isAssignedIn(node.statement, name)) ||
      value === undefined
    ) {
      return undefined;
    }
    const path = value.isFresh ? undefined : getPath(node.expression, scope);
    const isPlaced =
      path !== undefined &&
      isIdentifier(variable) &&
      getFate(
        node.statement,
        scope.body,
        node.statement.getStart(),
        path.root,
        path.keys.length + 1,
      ) === "written";
    if (
      !value.isFresh &&
      !isPlaced &&
      isChangedAfter(node, scope.body, node.getStart(), path?.root, 0)
    ) {
      return undefined;
    }
    const list = fresh("e");
    const keys = isPlaced ? path.keys.map((key) => [fresh("k"), key] as const) : [];
    const loop = compileLoop(
      {
        body: node.statement,
        element: {
          declaration,
          list,
          place: isPlaced ? { root: path.root, keys: keys.map(([name]) => name) } : undefined,
        },
      },
      node,
      { ...scope, locals: new Map([...scope.locals, ...keys.map(([name]) => [name, name] as const)]) },
      next,
      state,
    );
    const isLocal = isIdentifier(node.expression) && scope.locals.has(node.expression.text);
    const elements =
      value.isFresh || isLocal || path !== undefined ? "LIterated" : "LSpreadElems";
    return loop === undefined
      ? undefined
      : `LET ${[...keys.map(([name, key]) => `${name} == ${key}`), `${list} == ${elements}(${value.text})`].join("\n      ")} IN IF ${keys.map(([name]) => `${name}.type = "bail" \\/ `).join("")}Len(${list}) > ${LOOP_LIMIT} \\/ (Len(${list}) = 1 /\\ ${list}[1].type = "bail") THEN LBail ELSE\n  ${loop}`;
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
      const clause = clauses[index];
      if (clause === undefined) return leave(scope.m, scope.w, scope.locals);
      if (clause.statements.length === 0) return compileClause(index + 1);
      return index === clauses.length - 1 || clause.statements.some(isExiting)
        ? compileStatements(clause.statements, inner, leave, state)
        : undefined;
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

  const compileStatements = (
    statements: readonly ts.Statement[],
    scope: Scope,
    rest: Rest,
    state: FunctionState,
  ): string | undefined => {
    if (statements.length === 0) return rest(scope.m, scope.w, scope.locals);
    const statement = statements[0];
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
    const after = statements.slice(1);
    const next: Rest = (mName, wName, locals) =>
      compileStatements(
        after,
        { ...scope, m: mName, w: wName, locals: carryLocals(scope, locals) },
        rest,
        state,
      );
    if (isEmptyStatement(statement)) return next(scope.m, scope.w, scope.locals);
    if (isThrowStatement(statement)) return "LBail";
    if (isBreakStatement(statement) || isContinueStatement(statement)) {
      const exit = isBreakStatement(statement) ? scope.exits?.onBreak : scope.exits?.onContinue;
      return statement.label === undefined
        ? exit?.(scope.m, scope.w, scope.locals)
        : undefined;
    }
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
    if (isReturnStatement(statement)) {
      const value =
        statement.expression === undefined
          ? { text: "Undefined", isFresh: true }
          : compileExpression(statement.expression, scope);
      if (value === undefined) return undefined;
      if (!value.isFresh) state.isFresh = false;
      if (!value.isFresh && value.isCopy !== true) state.isCopy = false;
      const name = fresh("v");
      return `LET ${name} == ${value.text} IN IF ${name}.type = "bail" THEN LBail ELSE ${result(scope.m, scope.w, name)}`;
    }
    if (isBlock(statement)) {
      return compileStatements(statement.statements, scope, next, state);
    }
    if (isVariableStatement(statement)) {
      return compileDeclarations(statement.declarationList, scope, (inner) =>
        compileStatements(after, inner, rest, state),
      );
    }
    if (isIfStatement(statement)) {
      const condition = compileExpression(statement.expression, scope);
      if (condition === undefined) return undefined;
      const name = fresh("c");
      const isJoined =
        !isExiting(statement.thenStatement) ||
        (statement.elseStatement !== undefined && !isExiting(statement.elseStatement));
      const assigned = getAssigned(statement, scope);
      const branchRest = isJoined ? leaveWith("next", assigned) : next;
      const whenTrue = compileStatements([statement.thenStatement], scope, branchRest, state);
      const whenFalse =
        statement.elseStatement === undefined
          ? branchRest(scope.m, scope.w, scope.locals)
          : compileStatements([statement.elseStatement], scope, branchRest, state);
      if (whenTrue === undefined || whenFalse === undefined) return undefined;
      const choice = `LET ${name} == ${condition.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN\n  ${whenTrue}\n  ELSE\n  ${whenFalse}`;
      return isJoined ? continueFrom(choice, "next", assigned, scope, next) : choice;
    }
    if (isExpressionStatement(statement)) {
      return compileEffect(statement.expression, scope, next, state);
    }
    return undefined;
  };

  const compileMutation = (
    node: ts.CallExpression,
    scope: Scope,
    rest: (mName: string, result: string) => string | undefined,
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
    const values = node.arguments.map((argument) =>
      compileExpression(argument, { ...scope, isStoring: true }),
    );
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
      (object) =>
        `LMethod(${object}, "${isOwned ? `${method}Owned` : method}", <<${args.join(", ")}>>)`,
      rest,
    );
  };

  const isChangingCall = (node: ts.CallExpression, scope: Scope) =>
    isPropertyAccessExpression(node.expression)
      ? node.expression.questionDotToken === undefined &&
        TAKERS.has(node.expression.name.text)
      : getCallee(node.expression, scope)?.isPure === false;

  const getFirstCall = (node: ts.Expression, scope: Scope): ts.CallExpression | undefined => {
    if (
      isParenthesizedExpression(node) ||
      isNonNullExpression(node) ||
      isAsExpression(node) ||
      isSatisfiesExpression(node) ||
      isPropertyAccessExpression(node) ||
      isElementAccessExpression(node)
    ) {
      return getFirstCall(node.expression, scope);
    }
    if (isPrefixUnaryExpression(node)) return getFirstCall(node.operand, scope);
    if (isConditionalExpression(node)) return getFirstCall(node.condition, scope);
    if (isBinaryExpression(node)) {
      return getFirstCall(isNamedAssignment(node) ? node.right : node.left, scope);
    }
    if (!isCallExpression(node) || node.questionDotToken !== undefined) return undefined;
    if (isChangingCall(node, scope)) return node;
    return isPropertyAccessExpression(node.expression)
      ? getFirstCall(node.expression.expression, scope)
      : undefined;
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

  const compileTaken = (
    call: ts.CallExpression,
    scope: Scope,
    rest: (inner: Scope) => string | undefined,
    state: FunctionState,
  ): string | undefined => {
    state.isPure = false;
    const callee = getCallee(call.expression, scope);
    const functionNode = getCalleeNode(call.expression, scope);
    if (callee === undefined || functionNode === undefined) {
      return compileMutation(call, scope, (mName, result) =>
        rest({
          ...scope,
          m: mName,
          w: "TRUE",
          taken: { call, value: { text: result, isFresh: true } },
        }),
      );
    }
    const args = compileArguments(call.arguments, { ...scope, isStoring: true }, true);
    if (args === undefined || args.length > functionNode.parameters.length) return undefined;
    const padded = [...args, ...functionNode.parameters.slice(args.length).map(() => "Undefined")];
    const name = fresh("r");
    const body = rest({
      ...scope,
      m: `${name}.m`,
      w: `${name}.w`,
      taken: {
        call,
        value: { text: `${name}.v`, isFresh: callee.isFresh, isCopy: callee.isCopy },
      },
    });
    return body === undefined
      ? undefined
      : `LET ${name} == ${callee.operator}(${[scope.m, scope.w, ...padded].join(", ")}) IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
  };

  const compileEffect = (
    node: ts.Expression,
    scope: Scope,
    next: Rest,
    state: FunctionState,
  ): string | undefined => {
    const written = (mName: string) => {
      state.isPure = false;
      return next(mName, "TRUE", scope.locals);
    };
    const assignLocal = (local: string, text: string) => {
      const name = fresh("l");
      const body = next(scope.m, scope.w, new Map([...scope.locals, [local, name]]));
      return body === undefined
        ? undefined
        : `LET ${name} == ${text} IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
    };
    if (isParenthesizedExpression(node)) return compileEffect(node.expression, scope, next, state);
    if (isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const operator = COMPOUND.get(kind);
      if (kind !== SK.EqualsToken && operator === undefined) return undefined;
      const target = node.left;
      const isLocal = isIdentifier(target) && scope.assignable?.has(target.text) === true;
      const storing = { ...scope, isStoring: !isLocal };
      const value = compileExpression(node.right, storing);
      if (value === undefined) return undefined;
      const replaced = operator === undefined ? getNamedPath(target) : undefined;
      const owned =
        (replaced === undefined ? undefined : compileReplacement(node.right, replaced, storing)) ??
        getOwned(value, scope);
      if (isIdentifier(target)) {
        if (isLocal) {
          return assignLocal(
            target.text,
            operator === undefined
              ? getOwned(value, scope)
              : `LArith("${operator}", ${scope.locals.get(target.text)}, ${value.text})`,
          );
        }
        if (!isBinding(target.text, scope) || !mutable.has(target.text)) return undefined;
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
      const path =
        isPropertyAccessExpression(target) || isElementAccessExpression(target)
          ? getPath(target, scope)
          : undefined;
      if (path === undefined || path.keys.length === 0) return undefined;
      const container = { root: path.root, keys: path.keys.slice(0, -1) };
      const key = fresh("k");
      return updatePath(
        container,
        scope,
        (object) =>
          `LET ${key} == ${path.keys.at(-1)} IN [c |-> LAssign(${object}, ${key}, ${operator === undefined ? owned : `LArith("${operator}", LIndex(${object}, ${key}), ${value.text})`}), v |-> Undefined]`,
        (mName) => written(mName),
      );
    }
    if (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) {
      const delta =
        node.operator === SK.PlusPlusToken ? 1 : node.operator === SK.MinusMinusToken ? -1 : 0;
      if (delta === 0) return undefined;
      const target = node.operand;
      if (isIdentifier(target)) {
        if (scope.assignable?.has(target.text)) {
          return assignLocal(
            target.text,
            `LIncrement(${scope.locals.get(target.text)}, ${delta})`,
          );
        }
        if (!isBinding(target.text, scope) || !mutable.has(target.text)) return undefined;
        const name = fresh("v");
        const mName = fresh("m");
        const body = written(mName);
        return body === undefined
          ? undefined
          : `LET ${name} == LIncrement(${scope.m}.${target.text}, ${delta}) IN IF ${name}.type = "bail" THEN LBail ELSE\n  LET ${mName} == [${scope.m} EXCEPT !.${target.text} = ${name}] IN\n  ${body}`;
      }
      const path = getPath(target, scope);
      if (path === undefined || path.keys.length === 0) return undefined;
      const key = fresh("k");
      return updatePath(
        { root: path.root, keys: path.keys.slice(0, -1) },
        scope,
        (object) =>
          `LET ${key} == ${path.keys.at(-1)} IN [c |-> LAssign(${object}, ${key}, LIncrement(LIndex(${object}, ${key}), ${delta})), v |-> Undefined]`,
        (mName) => written(mName),
      );
    }
    if (isCallExpression(node) && node.questionDotToken === undefined) {
      const callee = getCallee(node.expression, scope);
      const functionNode = getCalleeNode(node.expression, scope);
      if (callee !== undefined && functionNode !== undefined) {
        const args = compileArguments(
          node.arguments,
          { ...scope, isStoring: !callee.isPure },
          !callee.isPure,
        );
        if (args === undefined || args.length > functionNode.parameters.length) return undefined;
        const padded = [
          ...args,
          ...functionNode.parameters.slice(args.length).map(() => "Undefined"),
        ];
        const name = fresh("r");
        if (!callee.isPure) state.isPure = false;
        const body = next(`${name}.m`, `${name}.w`, scope.locals);
        return body === undefined
          ? undefined
          : `LET ${name} == ${callee.operator}(${[scope.m, scope.w, ...padded].join(", ")}) IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
      }
      const changed = compileMutation(node, scope, (mName) => written(mName));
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

  const compilePlain = (
    node: ts.Expression,
    locals: ReadonlyMap<string, string>,
  ): PlainValue | undefined => {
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
      return local === undefined ? undefined : { text: local, kind: "int" };
    }
    if (isPrefixUnaryExpression(node)) {
      const operand = compilePlain(node.operand, locals);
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
      args.length !== plain.arity ||
      args.some((argument) => argument?.kind !== "int")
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
      return innermost;
    }
    if (plainCompiling.some((entry) => entry.node === functionNode)) return undefined;
    const body = functionNode.body;
    if (
      body === undefined ||
      functionNode.asteriskToken !== undefined ||
      (ts.getModifiers(functionNode) ?? []).length > 0 ||
      functionNode.parameters.some(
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
    const params = functionNode.parameters.map(() => fresh("pp"));
    const locals = new Map(
      functionNode.parameters.map((parameter, index) => [
        getIdentifierText(parameter.name),
        params[index],
      ]),
    );
    for (const kind of ["int", "bool"] as const) {
      const entry: PlainFunction = {
        node: functionNode,
        operator: fresh("Plain"),
        arity: params.length,
        kind,
        isRecursive: false,
      };
      plainCompiling.push(entry);
      const value = isBlock(body)
        ? compilePlainReturns(body.statements, locals)
        : compilePlain(body, locals);
      plainCompiling.pop();
      if (value === undefined && !entry.isRecursive) break;
      if (value === undefined || (entry.isRecursive && value.kind !== kind)) continue;
      entry.kind = value.kind;
      if (entry.isRecursive) {
        definitions.push(`RECURSIVE ${entry.operator}(${params.map(() => "_").join(", ")})`);
      }
      definitions.push(`${entry.operator}(${params.join(", ")}) ==\n  ${value.text}`);
      plainCompiled.set(functionNode, entry);
      return entry;
    }
    plainCompiled.set(functionNode, undefined);
    return undefined;
  };

  const compilePlainReturns = (
    statements: readonly ts.Statement[],
    locals: ReadonlyMap<string, string>,
  ): PlainValue | undefined => {
    const [first, ...rest] = statements;
    if (first === undefined) return undefined;
    if (isReturnStatement(first)) {
      return rest.length === 0 && first.expression !== undefined
        ? compilePlain(first.expression, locals)
        : undefined;
    }
    if (!isIfStatement(first)) return undefined;
    const condition = compilePlain(first.expression, locals);
    const branch = (statement: ts.Statement | undefined) =>
      statement === undefined
        ? compilePlainReturns(rest, locals)
        : compilePlainReturns(isBlock(statement) ? statement.statements : [statement], locals);
    const whenTrue = branch(first.thenStatement);
    const whenFalse =
      first.elseStatement === undefined ? branch(undefined) : branch(first.elseStatement);
    if (
      condition?.kind !== "bool" ||
      whenTrue === undefined ||
      whenTrue.kind !== whenFalse?.kind ||
      (first.elseStatement !== undefined && rest.length > 0)
    ) {
      return undefined;
    }
    const name = fresh("pc");
    return {
      text: `(LET ${name} == ${condition.text} IN IF ${name} = PlainBail THEN PlainBail ELSE IF ${name} = 1 THEN ${whenTrue.text} ELSE ${whenFalse.text})`,
      kind: whenTrue.kind,
    };
  };

  const compileBody = (functionNode: FunctionNode, scope: Scope, state: FunctionState) => {
    const body = functionNode.body;
    if (body === undefined) return undefined;
    if (isBlock(body)) {
      return compileStatements(
        body.statements,
        scope,
        (mName, wName) => result(mName, wName, "Undefined"),
        state,
      );
    }
    const call = getFirstCall(body, scope);
    return call === undefined || isNamedAssignment(body)
      ? compileValue(body, scope, state)
      : compileTaken(call, scope, (inner) => compileValue(body, inner, state), state);
  };

  const compileValue = (node: ts.Expression, scope: Scope, state: FunctionState) => {
    const value = compileExpression(node, scope);
    const vName = fresh("v");
    if (value?.isFresh !== true) state.isFresh = false;
    if (value?.isFresh !== true && value?.isCopy !== true) state.isCopy = false;
    return value === undefined
      ? undefined
      : `LET ${vName} == ${value.text} IN IF ${vName}.type = "bail" THEN LBail ELSE ${result(scope.m, scope.w, vName)}`;
  };

  const twins = new Map<FunctionNode, Twin | undefined>();
  const getTwin = (functionNode: FunctionNode): Twin | undefined => {
    if (twins.has(functionNode)) return twins.get(functionNode);
    twins.set(functionNode, undefined);
    const generic = compiled.get(functionNode);
    if (
      generic === undefined ||
      compiling.some((entry) => entry.node === functionNode)
    ) {
      return undefined;
    }
    const fields = functionNode.parameters.map((_parameter, index) =>
      getFieldReads(functionNode, index),
    );
    if (fields.every((read) => read === undefined)) return undefined;
    const formals = functionNode.parameters.map((_parameter, index) =>
      (fields[index] ?? [undefined]).map(() => fresh("p")),
    );
    const names = functionNode.parameters.map((parameter) => getIdentifierText(parameter.name));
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
    const state: FunctionState = { isPure: true, isFresh: true, isCopy: true, loops: [] };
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

  const compileFunction = (functionNode: FunctionNode): Compiled | undefined => {
    if (compiled.has(functionNode)) return compiled.get(functionNode);
    const innermost = compiling.at(-1);
    if (innermost?.node === functionNode) {
      innermost.isRecursive = true;
      return { operator: innermost.operator, isPure: true, isFresh: false, isCopy: false };
    }
    if (compiling.some((entry) => entry.node === functionNode)) return undefined;
    compiled.set(functionNode, undefined);
    if (
      functionNode.asteriskToken !== undefined ||
      hasModifier(functionNode, SK.AsyncKeyword)
    ) {
      return undefined;
    }
    const usesThis = (node: ts.Node): boolean =>
      node.kind === SK.ThisKeyword ||
      (isIdentifier(node) && node.text === "arguments") ||
      ((!isFunctionLike(node) || node === functionNode) && (forEachChild(node, usesThis) ?? false));
    if (
      functionNode.parameters.some(
        (parameter) =>
          !isIdentifier(parameter.name) ||
          parameter.initializer !== undefined ||
          parameter.dotDotDotToken !== undefined,
      ) ||
      usesThis(functionNode)
    ) {
      return undefined;
    }
    const params = functionNode.parameters.map(() => fresh("p"));
    const operator = fresh("Native");
    const entry = { node: functionNode, operator, isRecursive: false };
    compiled.delete(functionNode);
    compiling.push(entry);
    const scope: Scope = {
      m: "m",
      w: "w",
      body: functionNode,
      fresh: new Set(),
      locals: new Map(
        functionNode.parameters.map((parameter, index) => [
          getIdentifierText(parameter.name),
          params[index],
        ]),
      ),
      params: new Set(params),
    };
    const state: FunctionState = { isPure: true, isFresh: true, isCopy: true, loops: [] };
    const text = compileBody(functionNode, scope, state);
    compiling.pop();
    if (text === undefined || (entry.isRecursive && !state.isPure)) {
      compiled.set(functionNode, undefined);
      return undefined;
    }
    const formals = ["m", "w", ...params];
    const plain = params.length === 0 ? undefined : compilePlainFunction(functionNode);
    const plainValue = fresh("pv");
    const plainText =
      plain === undefined
        ? text
        : `LET ${plainValue} == IF ${params.map((param) => `${param}.type = "number" /\\ ${param}.value.k = "int"`).join(" /\\ ")} THEN ${plain.operator}(${params.map((param) => `${param}.value.i`).join(", ")}) ELSE PlainBail IN\n  IF ${plainValue} = PlainBail THEN ${text} ELSE ${result("m", "w", plain.kind === "int" ? `Num(NumIntNum(${plainValue}))` : `IF ${plainValue} = 1 THEN True ELSE False`)}`;
    if (entry.isRecursive)
      definitions.push(`RECURSIVE ${operator}(${formals.map(() => "_").join(", ")})`);
    definitions.push(...state.loops, `${operator}(${formals.join(", ")}) ==\n  ${plainText}`);
    const done = {
      operator,
      isPure: state.isPure,
      isFresh: state.isFresh && !entry.isRecursive,
      isCopy: state.isCopy && !entry.isRecursive,
    };
    compiled.set(functionNode, done);
    return done;
  };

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
      return functionNode === undefined ? undefined : compileFunction(functionNode)?.operator;
    },
    getExpressionOperator,
  };
};
