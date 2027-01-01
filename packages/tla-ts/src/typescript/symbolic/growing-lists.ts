import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import type { MemberAccess } from "./builtin-uses";
import { getOutermostCast, isConst, isPropertyName } from "./read-state";
import { getKey, isMemberAccess } from "./skipped-writes";
import { isPushed } from "./written-only";

const KEEPING_METHODS = new Set([
  "at",
  "concat",
  "copyWithin",
  "entries",
  "every",
  "fill",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flat",
  "flatMap",
  "forEach",
  "includes",
  "indexOf",
  "join",
  "keys",
  "lastIndexOf",
  "map",
  "push",
  "reduce",
  "reduceRight",
  "reverse",
  "slice",
  "some",
  "sort",
  "toReversed",
  "toSorted",
  "toSpliced",
  "toString",
  "unshift",
  "values",
  "with",
]);

const PUSHING_METHODS = new Set(["push", "unshift"]);

const LIST_RETURNING = new Set(["copyWithin", "fill", "reverse", "sort"]);

const CALLBACK_PARAMETERS = new Map([
  ["every", 2],
  ["filter", 2],
  ["find", 2],
  ["findIndex", 2],
  ["findLast", 2],
  ["findLastIndex", 2],
  ["flatMap", 2],
  ["forEach", 2],
  ["map", 2],
  ["reduce", 3],
  ["reduceRight", 3],
  ["some", 2],
]);

interface IndirectPush {
  pusher: ts.Expression;
  list: ts.Expression;
  added: readonly ts.Expression[];
}

interface Push {
  list: ts.Identifier;
  added: readonly ts.Expression[];
}

const isNaming = (node: ts.Node, name: string): boolean =>
  (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) ||
  ts.forEachChild(node, (child) => isNaming(child, name)) === true;

const isPushMethod = (node: ts.Expression) =>
  isMemberAccess(node) && PUSHING_METHODS.has(getKey(node) ?? "");

const isPlainLiteral = (node: ts.Expression) => {
  const list = skipCasts(node);
  return ts.isArrayLiteralExpression(list) && !list.elements.some(ts.isSpreadElement);
};

const getListParts = (node: ts.Expression | undefined): readonly ts.Expression[] => {
  const list = node && skipCasts(node);
  return list !== undefined && ts.isArrayLiteralExpression(list) ? list.elements : [];
};

const findIndirectPush = (node: ts.Node): IndirectPush | undefined => {
  const method = ts.isCallExpression(node) ? skipCasts(node.expression) : undefined;
  if (!ts.isCallExpression(node) || method === undefined || !isMemberAccess(method)) {
    return undefined;
  }
  const key = getKey(method);
  const isReflected = key === "apply" && method.expression.getText() === "Reflect";
  const given = isReflected ? node.arguments.slice(1) : node.arguments;
  if ((key !== "call" && key !== "apply") || given.length === 0) return undefined;
  const pusher = isReflected ? node.arguments[0] : method.expression;
  if (!isPushMethod(skipCasts(pusher))) return undefined;
  return {
    pusher,
    list: given[0],
    added: key === "call" ? given.slice(1) : getListParts(given[1]),
  };
};

const isPushOfArrays = (pusher: ts.Expression, list: ts.Identifier) => {
  const method = skipCasts(pusher);
  if (!isMemberAccess(method)) return false;
  const owner = skipCasts(method.expression);
  return (
    ts.isArrayLiteralExpression(owner) ||
    owner.getText() === "Array.prototype" ||
    (ts.isIdentifier(owner) && owner.text === list.text)
  );
};

const findPush = (node: ts.Node): Push | undefined => {
  const indirect = findIndirectPush(node);
  if (indirect !== undefined) {
    const list = skipCasts(indirect.list);
    return ts.isIdentifier(list) && isPushOfArrays(indirect.pusher, list)
      ? { list, added: indirect.added }
      : undefined;
  }
  const isSetting =
    ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken;
  const access = isSetting ? node.left : ts.isCallExpression(node) ? node.expression : undefined;
  if (access === undefined || !isMemberAccess(access)) return undefined;
  const list = skipCasts(access.expression);
  if (!ts.isIdentifier(list)) return undefined;
  if (ts.isCallExpression(node)) {
    return PUSHING_METHODS.has(getKey(access) ?? "") ? { list, added: node.arguments } : undefined;
  }
  const isAtEnd =
    isSetting &&
    ts.isElementAccessExpression(access) &&
    access.argumentExpression.getText() === `${list.text}.length`;
  return isAtEnd ? { list, added: [node.right] } : undefined;
};

const isStored = (value: ts.Node, push: ts.Node): boolean => {
  let outer = getOutermostCast(value).parent;
  while (outer !== push) {
    const isPart =
      ts.isPropertyAssignment(outer) ||
      ts.isShorthandPropertyAssignment(outer) ||
      ts.isObjectLiteralExpression(outer) ||
      ts.isArrayLiteralExpression(outer);
    if (!isPart) return false;
    outer = getOutermostCast(outer).parent;
  }
  return true;
};

const getOutermostSum = (value: ts.Node): ts.Node => {
  let current = value;
  for (;;) {
    const inner = getOutermostCast(current);
    const outer = inner.parent;
    const isPart =
      ts.isTemplateSpan(outer) ||
      ts.isTemplateExpression(outer) ||
      (ts.isBinaryExpression(outer) && outer.operatorToken.kind === ts.SyntaxKind.PlusToken);
    if (!isPart) return inner;
    current = outer;
  }
};

const isLengthStored = (length: ts.Node, push: ts.Node) => {
  const sum = getOutermostSum(length);
  const outer = sum.parent;
  const isKey = ts.isElementAccessExpression(outer) && outer.argumentExpression === sum;
  return isStored(isKey ? outer : sum, push);
};

const isExit = (node: ts.Node) =>
  ts.isReturnStatement(node) || ts.isThrowStatement(node) || ts.isBreakOrContinueStatement(node);

const hasExitBefore = (node: ts.Node, end: number): boolean =>
  node.pos < end &&
  (isExit(node) ||
    (!(ts.isFunctionLike(node) && node.end < end) &&
      ts.forEachChild(node, (child) => hasExitBefore(child, end)) === true));

const isAboutParameters = (test: ts.Node, code: ts.SignatureDeclaration): boolean => {
  if (ts.isIdentifier(test)) {
    return code.parameters.some(
      (parameter) => ts.isIdentifier(parameter.name) && parameter.name.text === test.text,
    );
  }
  return ts.forEachChild(test, (child) => !isAboutParameters(child, code)) !== true;
};

const isAlwaysRun = (node: ts.Node, code: ts.SignatureDeclaration): boolean => {
  let current = node;
  for (;;) {
    const outer = current.parent;
    if (outer === code) return true;
    if (ts.isArrowFunction(outer)) {
      const call = outer.parent;
      const isVisiting =
        ts.isCallExpression(call) &&
        isMemberAccess(call.expression) &&
        CALLBACK_PARAMETERS.has(getKey(call.expression) ?? "") &&
        isPlainLiteral(call.expression.expression);
      if (!isVisiting) return false;
      current = call;
      continue;
    }
    const isRun =
      ts.isBlock(outer) ||
      ts.isExpressionStatement(outer) ||
      (ts.isTryStatement(outer) && outer.tryBlock === current) ||
      (ts.isForOfStatement(outer) && isPlainLiteral(outer.expression)) ||
      (ts.isIfStatement(outer) && isAboutParameters(outer.expression, code));
    if (!isRun) return false;
    current = outer;
  }
};

/** Lists the names of the lists that a function pushes to whatever the state holds. */
export const listPushed = (code: ts.Node, isFixed: (name: string) => boolean) => {
  const names: string[] = [];
  if (!ts.isFunctionLike(code)) return names;
  const aliases = new Map<string, string>();

  const isCertain = (push: ts.Node, pushed: Push) => {
    const name = aliases.get(pushed.list.text) ?? pushed.list.text;
    const end = ts.findAncestor(push, ts.isTryStatement) === undefined ? push.end : code.end;
    const isUnaffected = (part: ts.Node): boolean => {
      if (part.pos >= end) return !ts.isFunctionDeclaration(part);
      if (ts.isArrowFunction(part) && isStored(part, push)) return true;
      if (!ts.isIdentifier(part) || isPropertyName(part)) {
        return ts.forEachChild(part, (child) => !isUnaffected(child)) !== true;
      }
      if (part.text !== name && aliases.get(part.text) !== name) {
        return isStored(part, push) || isFixed(part.text);
      }
      const user = getOutermostCast(part).parent;
      return (
        part === pushed.list ||
        ts.isVariableDeclaration(user) ||
        (isMemberAccess(user) &&
          (PUSHING_METHODS.has(getKey(user) ?? "") ||
            (getKey(user) === "length" && isLengthStored(user, push))))
      );
    };
    return (
      pushed.added.some((value) => !ts.isSpreadElement(value)) &&
      isAlwaysRun(push, code) &&
      !hasExitBefore(code, push.pos) &&
      isUnaffected(code)
    );
  };

  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const source = skipCasts(node.initializer);
      if (ts.isIdentifier(source)) {
        aliases.set(node.name.text, aliases.get(source.text) ?? source.text);
      }
    }
    const pushed = findPush(node);
    if (pushed !== undefined && isCertain(node, pushed)) {
      names.push(aliases.get(pushed.list.text) ?? pushed.list.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(code);
  return names;
};

const isPushedByMethod = (node: ts.Identifier) => {
  const list = getOutermostCast(node);
  const call = list.parent;
  return ts.isExpressionStatement(call.parent) && findIndirectPush(call)?.list === list;
};

const isPushedDirectly = (node: ts.Identifier) => isPushed(node) || isPushedByMethod(node);

const isAliasPushed = (node: ts.Identifier) => {
  const declaration = getOutermostCast(node).parent;
  if (!ts.isVariableDeclaration(declaration) || !isConst(declaration)) return false;
  const alias = declaration.name;
  if (!ts.isIdentifier(alias) || alias === node) return false;
  const isOnlyPushed = (part: ts.Node): boolean =>
    ts.isIdentifier(part) && part.text === alias.text && !isPropertyName(part)
      ? part === alias || isPushedDirectly(part)
      : ts.forEachChild(part, (child) => !isOnlyPushed(child)) !== true;
  return isOnlyPushed(node.getSourceFile());
};

const isPushedSomehow = (node: ts.Identifier) => isPushedDirectly(node) || isAliasPushed(node);

/** Lists the names of the lists that a function pushes to anywhere, also in the functions that it holds. */
export const listPushedAnywhere = (code: ts.Node) => {
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && isPushedSomehow(node)) names.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(code);
  return names;
};

/** Whether the code only pushes to the list that these names hold, so that nothing depends on what it holds. */
export const isOnlyPushedTo = (node: ts.Node, isList: (name: string) => boolean): boolean => {
  if (ts.isIdentifier(node) && !isPropertyName(node) && isList(node.text)) {
    return (
      (ts.isVariableDeclaration(node.parent) && node.parent.name === node) || isPushedSomehow(node)
    );
  }
  return ts.forEachChild(node, (child) => !isOnlyPushedTo(child, isList)) !== true;
};

const isBlindTo = (callback: ts.Expression | undefined, seen: number) =>
  callback !== undefined &&
  (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
  callback.parameters.length <= seen &&
  callback.parameters.every((parameter) => parameter.dotDotDotToken === undefined) &&
  !isNaming(callback, "arguments");

const isKeepingCall = (call: ts.CallExpression, key: string): boolean => {
  if (LIST_RETURNING.has(key)) return isKeeping(getOutermostCast(call));
  const seen = CALLBACK_PARAMETERS.get(key);
  return seen === undefined || isBlindTo(call.arguments[0], seen);
};

const isKeepingAccess = (access: MemberAccess): boolean => {
  const key = getKey(access);
  const value = getOutermostCast(access);
  if (key === "length") return !isInTarget(value);
  const user = value.parent;
  if (findIndirectPush(isMemberAccess(user) ? user.parent : user)?.pusher === value) return true;
  const call = ts.isCallExpression(user) && user.expression === value ? user : undefined;
  if (key === undefined || /^\d+$/.test(key)) return call === undefined;
  return call !== undefined && KEEPING_METHODS.has(key) && isKeepingCall(call, key);
};

const isKeeping = (value: ts.Node): boolean => {
  const parent = value.parent;
  return (
    ts.isExpressionStatement(parent) ||
    (ts.isForOfStatement(parent) && parent.expression === value) ||
    findIndirectPush(parent)?.list === value ||
    (isMemberAccess(parent) && parent.expression === value && isKeepingAccess(parent))
  );
};

/** Whether each name that the code uses, other than the names of fields, passes a test. */
export const isEachName = (node: ts.Node, isAllowed: (name: string) => boolean): boolean => {
  if (ts.isIdentifier(node)) return isPropertyName(node) || isAllowed(node.text);
  return ts.forEachChild(node, (child) => !isEachName(child, isAllowed)) !== true;
};

/** Whether no use of a list's name can make the list shorter, and no throw can keep it from growing. */
export const isNeverStopped = (node: ts.Node, name: string): boolean => {
  if (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) {
    const isDeclaring = ts.isVariableDeclaration(node.parent) && node.parent.name === node;
    return isDeclaring || isAliasPushed(node) || isKeeping(getOutermostCast(node));
  }
  return ts.forEachChild(node, (child) => !isNeverStopped(child, name)) !== true;
};
