import ts from "@typescript/typescript6";
import {
  getAnyFunction,
  getPassedParameters,
  getReturned,
  skipCasts,
  type FunctionNode,
} from "../context";

export type GetSymbol = (node: ts.Node) => ts.Symbol | undefined;

export type Written = ts.VariableDeclaration | ts.ParameterDeclaration;

interface Call {
  callee: FunctionNode;
  node: ts.CallExpression;
  caller: Call | undefined;
}

interface Trail {
  visited: Set<ts.Node>;
  call: Call | undefined;
}

const ELEMENT_METHODS = new Set(["at", "find", "findLast", "get", "pop", "shift"]);
const SAME_METHODS = new Set(["add", "copyWithin", "fill", "reverse", "set", "sort"]);
const COPYING_METHODS = new Set([
  "concat",
  "entries",
  "filter",
  "slice",
  "splice",
  "toReversed",
  "toSorted",
  "values",
]);
const VISITING_METHODS = new Set([
  "every",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "flatMap",
  "forEach",
  "map",
  "reduce",
  "some",
]);
const CHOOSING_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

const MUTATING_METHODS = new Set([
  "push",
  "unshift",
  "pop",
  "shift",
  "add",
  "delete",
  "clear",
  "set",
  "getOrInsert",
  "getOrInsertComputed",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
  "splice",
]);

export const getRoot = (node: ts.Expression): ts.Expression => {
  let current = node;
  while (
    ts.isPropertyAccessExpression(current) ||
    ts.isElementAccessExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current)
  )
    current = current.expression;
  return current;
};

export const getWritten = (node: ts.Node) => {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  ) {
    return node.left;
  }
  if (
    (ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken)
  ) {
    return node.operand;
  }
  return ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    MUTATING_METHODS.has(node.expression.name.text) &&
    !ts.isArrayLiteralExpression(skipCasts(node.expression.expression))
    ? node.expression.expression
    : undefined;
};

export const getWrittenRoots = (target: ts.Expression): ts.Expression[] => {
  if (ts.isArrayLiteralExpression(target)) return target.elements.flatMap(getWrittenRoots);
  if (ts.isObjectLiteralExpression(target)) {
    return target.properties.flatMap((property) =>
      ts.isPropertyAssignment(property)
        ? getWrittenRoots(property.initializer)
        : ts.isShorthandPropertyAssignment(property)
          ? [property.name]
          : ts.isSpreadAssignment(property)
            ? getWrittenRoots(property.expression)
            : [],
    );
  }
  if (ts.isSpreadElement(target)) return getWrittenRoots(target.expression);
  return [getRoot(target)];
};

const findCall = (callee: ts.Node, call: Call | undefined): Call | undefined => {
  let current = call;
  for (;;) {
    if (current === undefined || current.callee === callee) return current;
    current = current.caller;
  }
};

const isObjectCall = (node: ts.CallExpression, names: readonly string[]) =>
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === "Object" &&
  names.includes(node.expression.name.text);

const getTargets = (target: ts.Expression): ts.Expression[] => {
  if (ts.isArrayLiteralExpression(target)) return target.elements.flatMap(getTargets);
  if (ts.isSpreadElement(target)) return getTargets(target.expression);
  if (ts.isObjectLiteralExpression(target)) {
    return target.properties.flatMap((property) =>
      ts.isPropertyAssignment(property)
        ? getTargets(property.initializer)
        : ts.isSpreadAssignment(property)
          ? getTargets(property.expression)
          : [],
    );
  }
  const inner = skipCasts(target);
  return ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)
    ? [inner.expression]
    : [];
};

export const createStateWrites = (
  getSymbol: GetSymbol,
  isModuleBody: (node: ts.Node) => boolean,
) => {
  const writtenParameters = new Map<FunctionNode, ReadonlySet<ts.Node>>();

  const findOwners = (
    expression: ts.Expression,
    options: { isInside: boolean },
    trail: Trail,
  ): Written[] => {
    const node = skipCasts(expression);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      return findOwners(node.expression, { isInside: true }, trail);
    }
    if (ts.isAwaitExpression(node))
      return findOwners(node.expression, { isInside: options.isInside }, trail);
    if (ts.isConditionalExpression(node)) {
      return [
        ...findOwners(node.whenTrue, { isInside: options.isInside }, trail),
        ...findOwners(node.whenFalse, { isInside: options.isInside }, trail),
      ];
    }
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const isAssigned =
        kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
      return isAssigned || CHOOSING_OPERATORS.has(kind)
        ? [
            ...findOwners(node.left, { isInside: options.isInside }, trail),
            ...findOwners(node.right, { isInside: options.isInside }, trail),
          ]
        : [];
    }
    if (ts.isCallExpression(node)) {
      if (isObjectCall(node, ["assign", "freeze"])) {
        return node.arguments
          .slice(0, 1)
          .flatMap((first) => findOwners(first, { isInside: options.isInside }, trail));
      }
      if (isObjectCall(node, ["entries", "values"])) {
        return options.isInside
          ? node.arguments.flatMap((first) => findOwners(first, { isInside: true }, trail))
          : [];
      }
      const callee = ts.isIdentifier(node.expression)
        ? getAnyFunction(getSymbol(node.expression)?.valueDeclaration)
        : undefined;
      if (callee?.body !== undefined && !trail.visited.has(node)) {
        trail.visited.add(node);
        return getReturned(callee.body).flatMap((returned) =>
          findOwners(
            returned,
            { isInside: options.isInside },
            { ...trail, call: { callee, node, caller: trail.call } },
          ),
        );
      }
      if (!ts.isPropertyAccessExpression(node.expression)) return [];
      const method = node.expression.name.text;
      const receiver = node.expression.expression;
      if (ELEMENT_METHODS.has(method)) return findOwners(receiver, { isInside: true }, trail);
      return SAME_METHODS.has(method) || (options.isInside && COPYING_METHODS.has(method))
        ? findOwners(receiver, { isInside: options.isInside }, trail)
        : [];
    }
    if (!ts.isIdentifier(node)) return [];
    const declaration = getSymbol(node)?.valueDeclaration;
    return declaration === undefined ? [] : findDeclared(declaration, options.isInside, trail);
  };

  const findDeclared = (written: ts.Node, isWithin: boolean, trail: Trail): Written[] => {
    let declaration = written;
    let isInside = isWithin;
    while (
      ts.isBindingElement(declaration) ||
      ts.isObjectBindingPattern(declaration) ||
      ts.isArrayBindingPattern(declaration)
    ) {
      if (ts.isBindingElement(declaration) && declaration.dotDotDotToken !== undefined && !isInside)
        return [];
      declaration = declaration.parent;
      isInside = true;
    }
    const call = ts.isParameter(declaration) ? findCall(declaration.parent, trail.call) : undefined;
    if (call !== undefined && ts.isParameter(declaration)) {
      const argument = call.node.arguments[getPassedParameters(call.callee).indexOf(declaration)];
      return argument === undefined
        ? []
        : findOwners(argument, { isInside }, { ...trail, call: call.caller });
    }
    if (trail.visited.has(declaration)) return [];
    trail.visited.add(declaration);
    if (ts.isParameter(declaration)) {
      const visit = declaration.parent.parent;
      if (!ts.isCallExpression(visit) || !ts.isPropertyAccessExpression(visit.expression)) {
        return [declaration];
      }
      const method = visit.expression.name.text;
      const index = getPassedParameters(declaration.parent).indexOf(declaration);
      if (method === "reduce" && index === 0) {
        return visit.arguments.slice(1).flatMap((start) => findOwners(start, { isInside }, trail));
      }
      return VISITING_METHODS.has(method) && index === (method === "reduce" ? 1 : 0)
        ? findOwners(visit.expression.expression, { isInside: true }, trail)
        : [];
    }
    if (!ts.isVariableDeclaration(declaration)) return [];
    const list = declaration.parent;
    if (ts.isForOfStatement(list.parent))
      return findOwners(list.parent.expression, { isInside: true }, trail);
    const isTopLevel = ts.isVariableStatement(list.parent) && isModuleBody(list.parent.parent);
    return [
      ...(isTopLevel ? [declaration] : []),
      ...(declaration.initializer === undefined
        ? []
        : findOwners(declaration.initializer, { isInside }, trail)),
    ];
  };

  const getWrittenParameters = (functionNode: FunctionNode): ReadonlySet<ts.Node> => {
    const known = writtenParameters.get(functionNode);
    if (known !== undefined) return known;
    const found = new Set<ts.Node>();
    writtenParameters.set(functionNode, found);
    const visit = (node: ts.Node): void => {
      for (const owner of findWrites(node)) {
        if (owner.parent === functionNode) found.add(owner);
      }
      ts.forEachChild(node, visit);
    };
    if (functionNode.body !== undefined) visit(functionNode.body);
    return found;
  };

  const getChangedObjects = (node: ts.Node): readonly ts.Expression[] => {
    const written = getWritten(node);
    if (written !== undefined) return ts.isCallExpression(node) ? [written] : getTargets(written);
    if (ts.isDeleteExpression(node)) return getTargets(node.expression);
    if (!ts.isCallExpression(node)) return [];
    if (isObjectCall(node, ["assign"])) return node.arguments.slice(0, 1);
    if (!ts.isIdentifier(node.expression)) return [];
    const callee = getAnyFunction(getSymbol(node.expression)?.valueDeclaration);
    const parameters = callee && getWrittenParameters(callee);
    return callee === undefined || parameters?.size === 0
      ? []
      : node.arguments.filter((_argument, index) => {
          const parameter = getPassedParameters(callee)[index];
          return parameter !== undefined && parameters?.has(parameter) === true;
        });
  };

  const findWrites = (node: ts.Node): Written[] =>
    getChangedObjects(node).flatMap((object) =>
      findOwners(object, { isInside: false }, { visited: new Set(), call: undefined }),
    );

  return findWrites;
};
