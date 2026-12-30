import ts from "@typescript/typescript6";
import { getWritten, getWrittenRoots } from "./frame";

const COPYING_METHODS = new Set(["concat", "filter", "map", "slice", "toReversed", "toSorted"]);
const COLLECTIONS = new Set(["Map", "Set"]);

export type Move = "whole" | "flat";

interface MoveOptions {
  getPath: (node: ts.Expression) => string[] | undefined;
  isStateName: (node: ts.Identifier) => boolean;
  isModuleConstant: (node: ts.Identifier) => boolean;
  isGlobal: (name: string) => boolean;
}

interface Placed {
  statement: ts.Statement;
  siblings: readonly ts.Statement[];
  index: number;
}

interface Part {
  path: string[];
  index: number;
  rest: "first" | "last" | "none";
}

const isMemberAccess = (
  node: ts.Node,
): node is ts.PropertyAccessExpression | ts.ElementAccessExpression =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

const skipParentheses = (node: ts.Expression): ts.Expression => {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current)
  )
    current = current.expression;
  return current;
};

const getSiblings = (statement: ts.Statement) => {
  const parent = statement.parent;
  return ts.isBlock(parent) || ts.isCaseOrDefaultClause(parent) ? parent.statements : undefined;
};

const placeStatement = (statement: ts.Statement): Placed | undefined => {
  const siblings = getSiblings(statement);
  return siblings && { statement, siblings, index: siblings.indexOf(statement) };
};

const findStatement = (node: ts.Node): Placed | undefined => {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (ts.isFunctionLike(parent) || ts.isClassLike(parent)) return undefined;
    if (ts.isExpressionStatement(parent)) return placeStatement(parent);
    if (ts.isStatement(parent)) return undefined;
    current = parent;
  }
};

const getStore = (statement: ts.Statement) => {
  const node = ts.isExpressionStatement(statement) ? statement.expression : undefined;
  return node !== undefined &&
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ? node
    : undefined;
};

const isStep = (node: ts.Expression | undefined, value: number): boolean => {
  let currentNode = node;
  let currentValue = value;
  for (;;) {
    if (currentNode === undefined) return false;
    if (
      ts.isPrefixUnaryExpression(currentNode) &&
      currentNode.operator === ts.SyntaxKind.MinusToken
    ) {
      currentNode = currentNode.operand;
      currentValue = -currentValue;
      continue;
    }
    return ts.isNumericLiteral(currentNode) && Number(currentNode.text) === currentValue;
  }
};

const isStartingWith = (path: readonly string[], prefix: readonly string[]) =>
  prefix.every((step, index) => path[index] === step);

const isNameOnly = (node: ts.Identifier) => {
  const parent = node.parent;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node)
  );
};

export const createMoves = (options: MoveOptions) => {
  const getStatePath = (node: ts.Expression) => {
    const path = options.getPath(node);
    let root = node;
    while (isMemberAccess(root)) root = root.expression;
    return path !== undefined &&
      path.every((step) => !step.startsWith("[")) &&
      ts.isIdentifier(root) &&
      options.isStateName(root)
      ? path
      : undefined;
  };

  const getMention = (node: ts.Identifier): ts.Expression => {
    let mention: ts.Expression = node;
    while (
      isMemberAccess(mention.parent) &&
      mention.parent.expression === mention &&
      options.getPath(mention.parent) !== undefined
    ) {
      mention = mention.parent;
    }
    return mention;
  };

  const getMentions = (node: ts.Node, path: readonly string[]): ts.Expression[] => {
    const found: ts.Expression[] = [];
    const visit = (inner: ts.Node): void => {
      if (ts.isIdentifier(inner) && inner.text === path[0] && !isNameOnly(inner)) {
        const mention = getMention(inner);
        const steps = options.getPath(mention) ?? [];
        const computed = steps.findIndex((step) => step.startsWith("["));
        const known = computed === -1 ? steps : steps.slice(0, computed);
        if (isStartingWith(known, path) || isStartingWith(path, known)) found.push(mention);
      }
      ts.forEachChild(inner, visit);
    };
    visit(node);
    return found;
  };

  const isChangingLocal = (node: ts.Node) => {
    const written = getWritten(node);
    return (
      written !== undefined &&
      !(ts.isBinaryExpression(node) && ts.isIdentifier(node.left)) &&
      getWrittenRoots(written).some((root) => !ts.isIdentifier(root) || !options.isStateName(root))
    );
  };

  const isAssigning = (node: ts.Node) =>
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "assign";

  const isCallingUnknown = (node: ts.Node) =>
    ts.isCallExpression(node) &&
    !ts.isPropertyAccessExpression(node.expression) &&
    !(ts.isIdentifier(node.expression) && options.isGlobal(node.expression.text));

  const isMakingCollection = (node: ts.Node) =>
    ts.isNewExpression(node) &&
    ts.isIdentifier(node.expression) &&
    COLLECTIONS.has(node.expression.text) &&
    options.isGlobal(node.expression.text);

  const isSettled = (node: ts.Node): boolean =>
    !(
      (ts.isIdentifier(node) &&
        !isNameOnly(node) &&
        (node.text === "process" || options.isModuleConstant(node))) ||
      ts.isAwaitExpression(node) ||
      ts.isYieldExpression(node) ||
      (ts.isNewExpression(node) && !isMakingCollection(node)) ||
      ts.isClassLike(node) ||
      isCallingUnknown(node) ||
      isAssigning(node) ||
      isChangingLocal(node)
    ) && !(ts.forEachChild(node, (child) => !isSettled(child)) ?? false);

  const isRunningOn = (statement: ts.Statement) =>
    (ts.isExpressionStatement(statement) || ts.isVariableStatement(statement)) &&
    isSettled(statement);

  const isCopied = (mention: ts.Expression, path: readonly string[]) => {
    const parent = mention.parent;
    const steps = options.getPath(mention) ?? [];
    if (steps.length === path.length) {
      return (
        ts.isSpreadAssignment(parent) ||
        (ts.isSpreadElement(parent) && ts.isArrayLiteralExpression(parent.parent))
      );
    }
    return steps.length > path.length &&
      ts.isCallExpression(parent) &&
      parent.expression === mention
      ? steps.length > path.length + 1 || COPYING_METHODS.has(steps[path.length].slice(1))
      : steps.length > path.length;
  };

  const findStore = (placed: Placed, from: number, path: readonly string[]) => {
    for (let index = from; index < placed.siblings.length; index += 1) {
      const store = getStore(placed.siblings[index]);
      const target = store && getStatePath(store.left);
      if (target !== undefined && target.length === path.length && isStartingWith(target, path)) {
        return { index, value: store?.right };
      }
    }
    return undefined;
  };

  const getStateMove = (node: ts.Expression, placed: Placed): Move | undefined => {
    const path = getStatePath(node);
    if (path === undefined || getMentions(placed.statement, path).length !== 1) return undefined;
    const store = findStore(placed, placed.index + 1, path);
    if (store?.value === undefined) return undefined;
    const between = placed.siblings.slice(placed.index + 1, store.index);
    if (
      !placed.siblings.slice(placed.index, store.index + 1).every(isRunningOn) ||
      between.some((statement) => getMentions(statement, path).length > 0)
    ) {
      return undefined;
    }
    const mentions = getMentions(store.value, path);
    if (mentions.length === 0) return "whole";
    return mentions.every((mention) => isCopied(mention, path)) ? "flat" : undefined;
  };

  const isLastIndex = (node: ts.Expression, path: readonly string[]) => {
    const length = ts.isBinaryExpression(node) ? skipParentheses(node.left) : undefined;
    const list =
      length !== undefined && ts.isPropertyAccessExpression(length)
        ? getStatePath(length.expression)
        : undefined;
    return (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.MinusToken &&
      isStep(node.right, 1) &&
      length !== undefined &&
      ts.isPropertyAccessExpression(length) &&
      length.name.text === "length" &&
      list?.length === path.length &&
      isStartingWith(list, path)
    );
  };

  const getPart = (node: ts.Identifier, placed: Placed): Part | undefined => {
    for (const [index, statement] of placed.siblings.slice(0, placed.index).entries()) {
      if (!ts.isVariableStatement(statement)) continue;
      const list = statement.declarationList;
      const declaration = list.declarations[0];
      if ((list.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const) continue;
      if (list.declarations.length !== 1 || declaration.initializer === undefined) continue;
      const source = skipParentheses(declaration.initializer);
      if (ts.isArrayBindingPattern(declaration.name)) {
        const position = declaration.name.elements.findIndex(
          (element) =>
            ts.isBindingElement(element) &&
            element.initializer === undefined &&
            ts.isIdentifier(element.name) &&
            element.name.text === node.text,
        );
        if (position === -1) continue;
        const path = getStatePath(source);
        return path && { path, index, rest: position === 0 ? "first" : "none" };
      }
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== node.text) continue;
      const whole = getStatePath(source);
      if (whole !== undefined) return { path: whole, index, rest: "none" };
      if (ts.isElementAccessExpression(source)) {
        const path = getStatePath(source.expression);
        const isFirst = isStep(source.argumentExpression, 0);
        return path && (isFirst || isLastIndex(source.argumentExpression, path))
          ? { path, index, rest: isFirst ? "first" : "last" }
          : undefined;
      }
      if (
        !ts.isCallExpression(source) ||
        !ts.isPropertyAccessExpression(source.expression) ||
        source.expression.name.text !== "at" ||
        source.arguments.length !== 1
      ) {
        return undefined;
      }
      const path = getStatePath(source.expression.expression);
      const isFirst = isStep(source.arguments[0], 0);
      return path && (isFirst || isStep(source.arguments[0], -1))
        ? { path, index, rest: isFirst ? "first" : "last" }
        : undefined;
    }
    return undefined;
  };

  const isRest = (value: ts.Expression, part: Part) => {
    const call = skipParentheses(value);
    if (!ts.isCallExpression(call) || !ts.isPropertyAccessExpression(call.expression)) return false;
    const path = getStatePath(call.expression.expression);
    return (
      call.expression.name.text === "slice" &&
      path !== undefined &&
      path.length === part.path.length &&
      isStartingWith(path, part.path) &&
      (part.rest === "first"
        ? call.arguments.length === 1 && isStep(call.arguments[0], 1)
        : part.rest === "last" &&
          call.arguments.length === 2 &&
          isStep(call.arguments[0], 0) &&
          isStep(call.arguments[1], -1))
    );
  };

  const getLocalMove = (node: ts.Identifier, placed: Placed): Move | undefined => {
    const part = getPart(node, placed);
    const store = part && findStore(placed, part.index + 1, part.path);
    if (part === undefined || store?.value === undefined) return undefined;
    const first = Math.min(placed.index, store.index);
    const last = Math.max(placed.index, store.index);
    const isApart = placed.siblings
      .slice(part.index + 1, last + 1)
      .every(
        (statement, offset) =>
          isSettled(statement) &&
          (part.index + 1 + offset >= store.index ||
            getMentions(statement, part.path).length === 0),
      );
    return isApart &&
      placed.siblings.slice(first, last + 1).every(isRunningOn) &&
      (getMentions(store.value, part.path).length === 0 || isRest(store.value, part))
      ? "whole"
      : undefined;
  };

  return (node: ts.Expression, isLocal: boolean): Move | undefined => {
    const placed = findStatement(node);
    if (placed === undefined) return undefined;
    return !isLocal
      ? getStateMove(node, placed)
      : ts.isIdentifier(node)
        ? getLocalMove(node, placed)
        : undefined;
  };
};
