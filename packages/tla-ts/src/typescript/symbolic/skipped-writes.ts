import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import { getOutermostCast, isCalled, isDeclared, isPropertyName } from "./read-state";
import type { JsObject, ObjectClass } from "./values";

export const PURE_OBJECT_METHODS = new Set([
  "create",
  "entries",
  "fromEntries",
  "getOwnPropertyNames",
  "getOwnPropertySymbols",
  "groupBy",
  "hasOwn",
  "is",
  "isExtensible",
  "isFrozen",
  "isSealed",
  "keys",
  "values",
]);

const CHANGING_OBJECT_METHODS = new Set([
  "assign",
  "defineProperties",
  "defineProperty",
  "freeze",
  "preventExtensions",
  "seal",
]);

const CHANGING_METHODS = new Set([
  "add",
  "captureStackTrace",
  "clear",
  "compile",
  "copyWithin",
  "delete",
  "fill",
  "getOrInsert",
  "getOrInsertComputed",
  "pop",
  "push",
  "reverse",
  "set",
  "shift",
  "sort",
  "splice",
  "unshift",
]);

const DATE_SETTER = /^set(UTC)?(Date|FullYear|Hours|Milliseconds|Minutes|Month|Seconds|Time|Year)$/;

const CONSTANT_HOLDERS = new Map<string, object>([
  ["Math", Math],
  ["Number", Number],
  ["Symbol", Symbol],
]);

const FIXED_VALUES = new Set(["Infinity", "NaN", "undefined"]);

export const BUILTIN_METHODS = new Set(
  [Array, BigInt, Boolean, Date, Error, Function, Map, Number, Object, RegExp, Set, String, Symbol]
    .flatMap((type) => Object.entries(Object.getOwnPropertyDescriptors(type.prototype)))
    .flatMap((entry) => (typeof entry[1].value === "function" ? [entry[0]] : [])),
);

const STILL_CLASSES = new Set<ObjectClass>([
  "Array",
  "Date",
  "Error",
  "Function",
  "Map",
  "Object",
  "Set",
  "WeakMap",
  "WeakSet",
  "Wrapper",
]);

export const isMemberAccess = (
  node: ts.Node,
): node is ts.PropertyAccessExpression | ts.ElementAccessExpression =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

export const getKey = (node: ts.Node) => {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (!ts.isElementAccessExpression(node)) return undefined;
  const key = node.argumentExpression;
  return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : undefined;
};

type Name = ts.Identifier | ts.PrivateIdentifier | ts.StringLiteralLike;

const isName = (node: ts.Node): node is Name =>
  ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isStringLiteralLike(node);

/** Whether an object changes only where code writes into it or calls one of its methods. */
export const isStill = (object: JsObject) =>
  (object.pattern === undefined
    ? STILL_CLASSES.has(object.className)
    : !object.pattern.global &&
      !object.pattern.sticky &&
      [...object.properties.keys()].every((key) => key === "lastIndex")) &&
  object.typed === undefined &&
  object.proxy === undefined &&
  object.mapped === undefined &&
  object.host === undefined;

const isChangingName = (name: string) => CHANGING_METHODS.has(name) || DATE_SETTER.test(name);

interface MethodCall {
  method: ts.Expression;
  receiver?: ts.Expression;
  args: readonly ts.Expression[];
}

const listElements = (list: ts.Expression | undefined): readonly ts.Expression[] => {
  const literal = list && skipCasts(list);
  return literal !== undefined && ts.isArrayLiteralExpression(literal) ? literal.elements : [];
};

const listArguments = (given: readonly ts.Expression[]) =>
  given.flatMap((argument) => {
    const elements = ts.isSpreadElement(argument) ? listElements(argument.expression) : [];
    return elements.length > 0 ? elements : [argument];
  });

/** Reads a call, also one through `call`, `apply` or `Reflect.apply`, as a call of the method. */
export const readCall = (node: ts.Node): MethodCall | undefined => {
  if (!ts.isCallExpression(node)) return undefined;
  const method = skipCasts(node.expression);
  const args = listArguments(node.arguments);
  const spread = args.findIndex(ts.isSpreadElement);
  if (!ts.isPropertyAccessExpression(method) || spread === 0) return { method, args };
  const holder = skipCasts(method.expression);
  const isOfMethod = ts.isPropertyAccessExpression(holder);
  if (isOfMethod && method.name.text === "call") {
    return { method: holder, receiver: args.at(0), args: args.slice(1) };
  }
  if (isOfMethod && method.name.text === "apply") {
    return { method: holder, receiver: args.at(0), args: listArguments(listElements(args.at(1))) };
  }
  const isReflecting =
    ts.isIdentifier(holder) && holder.text === "Reflect" && method.name.text === "apply";
  return isReflecting && args.length > 0 && spread !== 1
    ? {
        method: skipCasts(args[0]),
        receiver: args.at(1),
        args: listArguments(listElements(args.at(2))),
      }
    : { method, args };
};

/** Finds the call that runs a method, also through `call`, `apply` or `Reflect.apply`. */
export const findCall = (method: ts.Node): ts.CallExpression | undefined => {
  const user = getOutermostCast(method).parent;
  const call = ts.isPropertyAccessExpression(user) ? getOutermostCast(user).parent : user;
  return ts.isCallExpression(call) && readCall(call)?.method === method ? call : undefined;
};

const getObjectMethod = (node: ts.Node) => {
  const method = readCall(node)?.method;
  return method !== undefined &&
    ts.isPropertyAccessExpression(method) &&
    ts.isIdentifier(method.expression) &&
    method.expression.text === "Object"
    ? method.name.text
    : undefined;
};

interface FieldChange {
  kind: "field";
  root: ts.Expression;
  key: string;
}

interface WholeChange {
  kind: "method" | "object";
  root: ts.Expression;
}

export type ObjectChange = FieldChange | WholeChange;

/** Whether an array may get more or fewer elements where code sets a field. */
export const isLengthened = (name: string) => name === "length" || /^\d+$/.test(name);

/** Gets the change that a node makes, without the changes of its parts. */
export const getChange = (node: ts.Node): ObjectChange | undefined => {
  if (isMemberAccess(node)) {
    const key = getKey(node);
    const root = skipCasts(node.expression);
    if (key === undefined) return undefined;
    if (isInTarget(node)) return { kind: "field", root, key };
    if (ts.isDeleteExpression(getOutermostCast(node).parent)) return { kind: "object", root };
    return isChangingName(key) && isCalled(node) ? { kind: "method", root } : undefined;
  }
  const target = readCall(node)?.args.at(0);
  return target !== undefined &&
    !ts.isSpreadElement(target) &&
    CHANGING_OBJECT_METHODS.has(getObjectMethod(node) ?? "")
    ? { kind: "object", root: skipCasts(target) }
    : undefined;
};

const PRIMITIVE_LITERALS = new Set([
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NullKeyword,
  ts.SyntaxKind.TrueKeyword,
]);

const CHOOSING_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

const CHOOSING_ASSIGNMENTS = new Set([
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

type NameTest = (name: ts.Identifier) => boolean;

const isPrimitiveValue = (expression: ts.Expression, isPrimitiveName: NameTest): boolean => {
  const node = skipCasts(expression);
  if (ts.isConditionalExpression(node)) {
    return (
      isPrimitiveValue(node.whenTrue, isPrimitiveName) &&
      isPrimitiveValue(node.whenFalse, isPrimitiveName)
    );
  }
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    if (kind === ts.SyntaxKind.CommaToken || CHOOSING_ASSIGNMENTS.has(kind)) {
      return isPrimitiveValue(node.right, isPrimitiveName);
    }
    return !CHOOSING_OPERATORS.has(kind)
      ? true
      : isPrimitiveValue(node.left, isPrimitiveName) &&
          isPrimitiveValue(node.right, isPrimitiveName);
  }
  return (
    (ts.isIdentifier(node) && isPrimitiveName(node)) ||
    (ts.isLiteralExpression(node) && !ts.isRegularExpressionLiteral(node)) ||
    PRIMITIVE_LITERALS.has(node.kind) ||
    ts.isTemplateExpression(node) ||
    ts.isPrefixUnaryExpression(node) ||
    ts.isPostfixUnaryExpression(node) ||
    ts.isTypeOfExpression(node) ||
    ts.isVoidExpression(node)
  );
};

/** Whether code only stores a primitive value where it sets a variable or a field. */
export const isStoringPrimitive = (target: ts.Node, isPrimitiveName: NameTest) => {
  const node = getOutermostCast(target).parent;
  if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) return true;
  return (
    ts.isBinaryExpression(node) &&
    !isInTarget(node) &&
    (!CHOOSING_ASSIGNMENTS.has(node.operatorToken.kind) ||
      isPrimitiveValue(node.right, isPrimitiveName))
  );
};

/** Whether a change of an object only stores primitive values, or moves what the object already holds. */
export const isChangingPrimitive = (
  node: ts.Node,
  change: ObjectChange,
  isPrimitiveName: NameTest,
) => {
  if (change.kind === "field") return isStoringPrimitive(node, isPrimitiveName);
  if (change.kind === "object") return false;
  const call = node.parent;
  return (
    ts.isCallExpression(call) &&
    call.arguments.every((argument) => isPrimitiveValue(argument, isPrimitiveName))
  );
};

/** Whether a call may set any field of an object. */
export const isAssigningAll = (node: ts.Node) => getObjectMethod(node) === "assign";

type TakenField = ts.BindingElement | ts.PropertyAssignment | ts.ShorthandPropertyAssignment;

export const isTakenField = (node: ts.Node): node is TakenField =>
  ts.isBindingElement(node)
    ? ts.isObjectBindingPattern(node.parent)
    : (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      isInTarget(node.parent);

export const getTakenName = (node: TakenField) => {
  const name = ts.isBindingElement(node) ? (node.propertyName ?? node.name) : node.name;
  return isName(name) || ts.isNumericLiteral(name) ? name.text : undefined;
};

/** Whether code takes a field of an object by a name that only a run knows. */
export const isTakingAnyField = (node: ts.Node) =>
  isTakenField(node)
    ? getTakenName(node) === undefined
    : ts.isElementAccessExpression(node) && getKey(node) === undefined;

/** Whether code takes a method that changes objects as a value, which it may call on any object. */
export const isHoldingChange = (node: ts.Node) => {
  if (isTakenField(node)) return isChangingName(getTakenName(node) ?? "");
  if (!isMemberAccess(node)) return false;
  const key = getKey(node);
  return key !== undefined && isChangingName(key) && !isCalled(node) && !isInTarget(node);
};

export const CALLING_METHODS = new Set(["apply", "bind", "call"]);

/** Whether a name in code only calls a function through a method such as `call`. */
export const isCallingMethod = (node: ts.Node) =>
  ts.isIdentifier(node) &&
  CALLING_METHODS.has(node.text) &&
  ts.isPropertyAccessExpression(node.parent) &&
  node.parent.name === node &&
  isCalled(node.parent);

const isUnusedReceiver = (node: ts.Identifier) => {
  const call = readCall(node.parent);
  return (
    call?.receiver === node &&
    ts.isPropertyAccessExpression(call.method) &&
    ["Object", "Reflect"].includes(call.method.expression.getText())
  );
};

/** Whether a name in code only calls a function of `Object` whose changes are known. */
export const isPureObjectCall = (node: ts.Identifier) => {
  const call = findCall(node.parent);
  return (
    isUnusedReceiver(node) ||
    (call !== undefined && PURE_OBJECT_METHODS.has(getObjectMethod(call) ?? ""))
  );
};

export const isKnownObjectCall = (node: ts.Identifier) => {
  const call = findCall(node.parent);
  return isPureObjectCall(node) || (call !== undefined && getChange(call) !== undefined);
};

const isConstantRead = (node: ts.Identifier) => {
  const parent = node.parent;
  const holder = CONSTANT_HOLDERS.get(node.text);
  const value =
    holder !== undefined && ts.isPropertyAccessExpression(parent) && parent.expression === node
      ? Object.getOwnPropertyDescriptor(holder, parent.name.text)?.value
      : undefined;
  return typeof value === "number" || typeof value === "symbol";
};

/** Whether code uses a global, such as `Math`, in another way than by a call. */
export const isHoldingGlobal = (node: ts.Identifier) => {
  const parent = node.parent;
  return !(
    FIXED_VALUES.has(node.text) ||
    isConstantRead(node) ||
    isCalled(node) ||
    ts.isTypeOfExpression(parent) ||
    (ts.isBinaryExpression(parent) &&
      parent.right === node &&
      parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword) ||
    (isMemberAccess(parent) && parent.expression === node && isCalled(parent))
  );
};

/** Whether code may take one of JavaScript's own methods as a value. */
export const isHoldingMethod = (node: ts.Node) => {
  if (isTakenField(node)) return BUILTIN_METHODS.has(getTakenName(node) ?? "");
  if (!isMemberAccess(node) || isCalled(node) || isInTarget(node)) return false;
  const key = getKey(node);
  return key === undefined || BUILTIN_METHODS.has(key);
};

/** Gets the name of a field that a node takes, sets or calls. */
export const getFieldName = (node: ts.Node) => {
  const parent = node.parent;
  if (!isName(node) && !ts.isNumericLiteral(node)) return undefined;
  const isField =
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) ||
    (isTakenField(parent) &&
      node === (ts.isBindingElement(parent) ? (parent.propertyName ?? parent.name) : parent.name));
  return isField ? node.text : undefined;
};

const PROTOCOL_METHODS = new Set([
  ...Object.getOwnPropertyNames(Reflect),
  "next",
  "return",
  "then",
  "throw",
]);

const PROTOCOL_FIELDS = new Set([
  ...[Array, Error, Function, Map, RegExp, Set, String, Symbol].flatMap((type) =>
    Object.getOwnPropertyNames(type.prototype),
  ),
  "cause",
  "configurable",
  "done",
  "enumerable",
  "get",
  "groups",
  "index",
  "lastIndex",
  "raw",
  "set",
  "stack",
  "value",
  "writable",
]);

/** Whether JavaScript never calls a method of this name unless code names it. */
export const isOnlyNamed = (name: string) =>
  !BUILTIN_METHODS.has(name) && !PROTOCOL_METHODS.has(name) && !/^\d+$/.test(name);

/** Whether JavaScript never reads a field of this name, which it doesn't list, unless code names it. */
export const isOnlyReadByName = (name: string) => isOnlyNamed(name) && !PROTOCOL_FIELDS.has(name);

/** The name for what only runs where code makes an instance. */
export const NEW_NAME = "new";

/** Gets the name of a class member that only runs where code names it, or makes an instance. */
export const getMemberName = (node: ts.Node) => {
  if (!ts.isClassElement(node)) return undefined;
  if (ts.isConstructorDeclaration(node)) return NEW_NAME;
  if (node.name === undefined || !isName(node.name)) return undefined;
  const name = node.name.text;
  if (ts.isAccessor(node)) return isOnlyReadByName(name) ? name : undefined;
  if (ts.isMethodDeclaration(node)) return isOnlyNamed(name) ? name : undefined;
  if (!ts.isPropertyDeclaration(node)) return undefined;
  const value = node.initializer && skipCasts(node.initializer);
  const isMethod =
    value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
  return isMethod && isOnlyNamed(name) ? name : NEW_NAME;
};

const isReadingLocale = (name: string) => name.startsWith("toLocale") || name === "localeCompare";

const isMatcher = (node: Name) =>
  node.text === "exec" &&
  !(
    ts.isPropertyAccessExpression(node.parent) &&
    node.parent.name === node &&
    isCalled(node.parent)
  );

/** Whether code may take the values of an object without naming its fields. */
export const isListingAll = (node: ts.Node) =>
  (isName(node) && (node.text === "Intl" || isReadingLocale(node.text) || isMatcher(node))) ||
  ["entries", "values"].includes(getObjectMethod(node) ?? "") ||
  (ts.isCallExpression(node) &&
    getKey(node.expression) === "stringify" &&
    (node.arguments.some(ts.isSpreadElement) ||
      (node.arguments.length > 1 && node.arguments[1].kind !== ts.SyntaxKind.NullKeyword)));

export const isFreshValue = (
  given: ts.Expression,
  isGlobal: (name: ts.Identifier) => boolean,
): boolean => {
  let node = given;
  for (;;) {
    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) return true;
    if (ts.isNewExpression(node)) {
      return (
        ts.isIdentifier(node.expression) &&
        ["Array", "Date", "Map", "Set", "WeakMap", "WeakSet"].includes(node.expression.text) &&
        isGlobal(node.expression)
      );
    }
    const isAssigning =
      ts.isCallExpression(node) &&
      isAssigningAll(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      isGlobal(node.expression.expression);
    const change = isAssigning ? getChange(node) : undefined;
    if (change === undefined) return false;
    node = change.root;
  }
};

/** Whether a name in code stands for an object that the code itself makes each time. */
export const isFresh = (
  code: ts.Node,
  name: ts.Identifier,
  isGlobal: (name: ts.Identifier) => boolean,
) => {
  const declared: ts.Identifier[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === name.text && !isPropertyName(node)) {
      const parent = node.parent;
      if (isDeclared(node) || ts.isFunctionExpression(parent) || ts.isClassExpression(parent)) {
        declared.push(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(code);
  const declaration = declared[0]?.parent;
  if (declared.length !== 1 || !ts.isVariableDeclaration(declaration)) return false;
  const statement = declaration.parent.parent;
  return (
    ts.isVariableStatement(statement) &&
    ts.isBlock(statement.parent) &&
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
    ts.findAncestor(name, (outer) => outer === statement.parent) !== undefined &&
    declaration.initializer !== undefined &&
    isFreshValue(skipCasts(declaration.initializer), isGlobal)
  );
};
