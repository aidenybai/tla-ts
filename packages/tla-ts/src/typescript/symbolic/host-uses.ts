import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isConst, isDeclared } from "./read-state";
import type { MemberAccess } from "./builtin-uses";
import { getKey, isMemberAccess } from "./skipped-writes";

/** What a value may be: the host's own, a timer of the host, one that holds nothing of the program, a function of the program, the host's own or one that a function of the program gave the host, or anything else. */
export type Origin = "host" | "timer" | "plain" | "function" | "either" | "unknown";

const TIMER_MAKERS = new Set(["setImmediate", "setInterval", "setTimeout"]);

const TIMER_METHODS = new Set(["close", "hasRef", "ref", "refresh", "unref"]);

/** Whether a value may be the host's own. */
export const isMaybeHost = (origin: Origin) =>
  origin === "host" || origin === "timer" || origin === "either";

/** Whether a value may be an object of the program. */
export const isMaybeOwn = (origin: Origin) => origin === "either" || origin === "unknown";

const isAsking = (node: ts.CallExpression | ts.NewExpression) =>
  ts.isCallExpression(node) && getKey(skipCasts(node.expression)) !== "getBuiltinModule";

const listGivenBack = (code: ts.FunctionLikeDeclaration) => {
  const given: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return;
    if ((ts.isReturnStatement(node) || ts.isYieldExpression(node)) && node.expression) {
      given.push(node.expression);
    }
    ts.forEachChild(node, visit);
  };
  if (code.body !== undefined) {
    if (!ts.isBlock(code.body)) given.push(code.body);
    visit(code.body);
  }
  return given;
};

const listDeclarations = (code: ts.Node, name: string) => {
  const declared: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === name && isDeclared(node)) declared.push(node.parent);
    ts.forEachChild(node, visit);
  };
  visit(code);
  return declared;
};

const isLiteral = (node: ts.Node) =>
  ts.isLiteralExpression(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword ||
  ts.isOmittedExpression(node);

const isPrimitiveOperator = (kind: ts.SyntaxKind) =>
  (kind >= ts.SyntaxKind.LessThanToken && kind <= ts.SyntaxKind.ExclamationEqualsEqualsToken) ||
  (kind >= ts.SyntaxKind.PlusToken && kind <= ts.SyntaxKind.CaretToken) ||
  (kind >= ts.SyntaxKind.PlusEqualsToken &&
    kind <= ts.SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken) ||
  kind === ts.SyntaxKind.InKeyword ||
  kind === ts.SyntaxKind.InstanceOfKeyword;

/** Whether an expression gives a primitive whatever its operands are. */
export const isMakingPrimitive = (expression: ts.Expression): boolean => {
  const node = skipCasts(expression);
  if (ts.isConditionalExpression(node)) {
    return isMakingPrimitive(node.whenTrue) && isMakingPrimitive(node.whenFalse);
  }
  if (ts.isBinaryExpression(node)) return isPrimitiveOperator(node.operatorToken.kind);
  return (
    (isLiteral(node) && !ts.isRegularExpressionLiteral(node)) ||
    ts.isTemplateExpression(node) ||
    ts.isTypeOfExpression(node) ||
    ts.isVoidExpression(node) ||
    ts.isDeleteExpression(node) ||
    ts.isPrefixUnaryExpression(node) ||
    ts.isPostfixUnaryExpression(node)
  );
};

/** Gets where a value comes from, by the text of an expression in some code. */
export const getOrigin = (
  expression: ts.Expression,
  code: ts.Node,
  findOrigin: (name: ts.Identifier) => Origin | "skipped",
  isPrimitive: (node: ts.Expression) => boolean,
  isHostLending: boolean,
): Origin => {
  const followed = new Set<ts.Expression>();
  const join = (origins: readonly Origin[]) => {
    if (origins.includes("either")) return "either";
    if (origins.includes("unknown")) return origins.some(isMaybeHost) ? "either" : "unknown";
    return origins.includes("function") ? "function" : "plain";
  };
  const joinAll = (nodes: readonly ts.Expression[]) => join(nodes.map(getValueOrigin));

  const getLocalOrigin = (declarations: readonly ts.Node[], name: ts.Identifier) => {
    const declaration = declarations[0];
    if (
      declarations.length === 1 &&
      ts.isVariableDeclaration(declaration) &&
      isConst(declaration) &&
      declaration.initializer !== undefined
    ) {
      return getKeptOrigin(declaration.initializer);
    }
    return isPrimitive(name) ? "plain" : "unknown";
  };

  const getKeptOrigin = (initializer: ts.Expression): Origin => {
    const origin = followed.has(initializer) ? "unknown" : getValueOrigin(initializer);
    followed.add(initializer);
    return origin;
  };

  const getPartOrigin = (part: ts.ObjectLiteralElementLike) =>
    ts.isShorthandPropertyAssignment(part)
      ? getValueOrigin(part.name)
      : ts.isPropertyAssignment(part) && !ts.isComputedPropertyName(part.name)
        ? getValueOrigin(part.initializer)
        : "unknown";

  const isGivingNothing = (value: ts.Expression): boolean => {
    const node = skipCasts(value);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      return listGivenBack(node).every((given) => {
        const origin = getValueOrigin(given);
        return origin === "plain" || origin === "host";
      });
    }
    if (ts.isArrayLiteralExpression(node)) return node.elements.every(isGivingNothing);
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.every(
        (part) => ts.isPropertyAssignment(part) && isGivingNothing(part.initializer),
      );
    }
    const origin = getValueOrigin(node);
    return origin === "plain" || origin === "host";
  };

  const isTimerMaker = (callee: ts.Expression) => {
    const node = skipCasts(callee);
    return (
      ts.isIdentifier(node) &&
      TIMER_MAKERS.has(node.text) &&
      listDeclarations(node.getSourceFile(), node.text).length === 0
    );
  };

  const getMadeOrigin = (node: ts.CallExpression | ts.NewExpression): Origin => {
    const origin = getValueOrigin(node.expression);
    if (origin === "function" || isMaybeOwn(origin)) {
      return origin === "either" ? "either" : "unknown";
    }
    const given = node.arguments ?? [];
    const passed = joinAll([...given]);
    const isGivingBack = isHostLending && origin === "host" && isAsking(node);
    if (passed === "plain") return isGivingBack ? "either" : origin;
    if (origin === "plain") return passed === "either" ? "either" : "unknown";
    if (passed !== "function") return "either";
    if (isTimerMaker(node.expression)) return "timer";
    return !isGivingBack && given.every(isGivingNothing) ? origin : "either";
  };

  const getMemberOrigin = (node: MemberAccess): Origin => {
    const origin = getValueOrigin(node.expression);
    if (origin === "timer") return TIMER_METHODS.has(getKey(node) ?? "") ? "timer" : "either";
    return origin === "function" ? "unknown" : origin;
  };

  const getValueOrigin = (value: ts.Expression): Origin => {
    let node = skipCasts(value);
    while (
      ts.isAwaitExpression(node) ||
      ts.isVoidExpression(node) ||
      ts.isPrefixUnaryExpression(node)
    ) {
      if (isLiteral(node) || isPrimitive(node)) return "plain";
      node = skipCasts(ts.isPrefixUnaryExpression(node) ? node.operand : node.expression);
    }
    if (isLiteral(node)) return "plain";
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return "function";
    if (ts.isIdentifier(node)) {
      const declarations = listDeclarations(code, node.text);
      if (declarations.length > 0) return getLocalOrigin(declarations, node);
      const origin = findOrigin(node);
      return origin === "skipped"
        ? getLocalOrigin(listDeclarations(node.getSourceFile(), node.text), node)
        : origin;
    }
    if (isPrimitive(node)) return "plain";
    if (ts.isArrayLiteralExpression(node)) return joinAll(node.elements);
    if (ts.isObjectLiteralExpression(node)) {
      return join(node.properties.map(getPartOrigin));
    }
    if (isMemberAccess(node)) return getMemberOrigin(node);
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) return getMadeOrigin(node);
    if (ts.isBinaryExpression(node)) return joinAll([node.left, node.right]);
    if (ts.isConditionalExpression(node)) return joinAll([node.whenTrue, node.whenFalse]);
    return ts.isTemplateExpression(node)
      ? joinAll(node.templateSpans.map((span) => span.expression))
      : "unknown";
  };
  return getValueOrigin(expression);
};
