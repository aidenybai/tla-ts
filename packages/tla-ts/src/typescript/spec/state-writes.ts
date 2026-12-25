import ts from "@typescript/typescript6";
import { getAnyFunction, skipCasts, type FunctionNode } from "../context";

type GetSymbol = (node: ts.Node) => ts.Symbol | undefined;

export type Written = ts.VariableDeclaration | ts.ParameterDeclaration;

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
  getWritten: (node: ts.Node) => ts.Expression | undefined,
) => {
  const writtenParameters = new Map<FunctionNode, ReadonlySet<ts.Node>>();

  const findOwners = (
    expression: ts.Expression,
    isInside: boolean,
    visited: Set<ts.Node>,
  ): Written[] => {
    const node = skipCasts(expression);
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      return findOwners(node.expression, true, visited);
    }
    if (ts.isConditionalExpression(node)) {
      return [
        ...findOwners(node.whenTrue, isInside, visited),
        ...findOwners(node.whenFalse, isInside, visited),
      ];
    }
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const isAssigned =
        kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
      return isAssigned || CHOOSING_OPERATORS.has(kind)
        ? [
            ...findOwners(node.left, isInside, visited),
            ...findOwners(node.right, isInside, visited),
          ]
        : [];
    }
    if (ts.isCallExpression(node)) {
      if (isObjectCall(node, ["assign", "freeze"])) {
        return node.arguments.slice(0, 1).flatMap((first) => findOwners(first, isInside, visited));
      }
      if (isObjectCall(node, ["entries", "values"])) {
        return isInside ? node.arguments.flatMap((first) => findOwners(first, true, visited)) : [];
      }
      if (!ts.isPropertyAccessExpression(node.expression)) return [];
      const method = node.expression.name.text;
      const receiver = node.expression.expression;
      if (ELEMENT_METHODS.has(method)) return findOwners(receiver, true, visited);
      return SAME_METHODS.has(method) || (isInside && COPYING_METHODS.has(method))
        ? findOwners(receiver, isInside, visited)
        : [];
    }
    if (!ts.isIdentifier(node)) return [];
    const declaration = getSymbol(node)?.valueDeclaration;
    return declaration === undefined ? [] : findDeclared(declaration, isInside, visited);
  };

  const findDeclared = (
    declaration: ts.Node,
    isInside: boolean,
    visited: Set<ts.Node>,
  ): Written[] => {
    if (ts.isBindingElement(declaration) && declaration.dotDotDotToken !== undefined && !isInside) {
      return [];
    }
    if (
      ts.isBindingElement(declaration) ||
      ts.isObjectBindingPattern(declaration) ||
      ts.isArrayBindingPattern(declaration)
    ) {
      return findDeclared(declaration.parent, true, visited);
    }
    if (visited.has(declaration)) return [];
    visited.add(declaration);
    if (ts.isParameter(declaration)) {
      const call = declaration.parent.parent;
      if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) {
        return [declaration];
      }
      const method = call.expression.name.text;
      const index = declaration.parent.parameters.indexOf(declaration);
      if (method === "reduce" && index === 0) {
        return call.arguments.slice(1).flatMap((start) => findOwners(start, isInside, visited));
      }
      return VISITING_METHODS.has(method) && index === (method === "reduce" ? 1 : 0)
        ? findOwners(call.expression.expression, true, visited)
        : [];
    }
    if (!ts.isVariableDeclaration(declaration)) return [];
    const list = declaration.parent;
    if (ts.isForOfStatement(list.parent)) return findOwners(list.parent.expression, true, visited);
    const isTopLevel = ts.isVariableStatement(list.parent) && ts.isSourceFile(list.parent.parent);
    return [
      ...(isTopLevel ? [declaration] : []),
      ...(declaration.initializer === undefined
        ? []
        : findOwners(declaration.initializer, isInside, visited)),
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
          const parameter = callee.parameters[index];
          return parameter !== undefined && parameters?.has(parameter) === true;
        });
  };

  const findWrites = (node: ts.Node): Written[] =>
    getChangedObjects(node).flatMap((object) => findOwners(object, false, new Set()));

  return findWrites;
};
