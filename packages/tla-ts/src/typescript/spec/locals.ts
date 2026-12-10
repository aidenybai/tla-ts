import ts from "@typescript/typescript6";

export interface Locals {
  slots: ReadonlyMap<ts.Node, number>;
  constant: readonly boolean[];
  top: ReadonlyMap<string, number>;
}

const isNested = (node: ts.Node) => ts.isFunctionLike(node) || ts.isClassLike(node);

const isType = (node: ts.Node) => ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node);

export const isReference = (node: ts.Identifier) => {
  const parent = node.parent;
  return !(
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    ((ts.isLabeledStatement(parent) || ts.isBreakOrContinueStatement(parent)) &&
      parent.label === node) ||
    ts.isMetaProperty(parent) ||
    ((ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isBindingElement(parent)) &&
      parent.name === node)
  );
};

const getComputedName = (node: ts.ClassElement | ts.SignatureDeclaration) =>
  node.name !== undefined && ts.isComputedPropertyName(node.name) ? [node.name] : [];

export const getOuterParts = (node: ts.Node): readonly ts.Node[] | undefined => {
  if (ts.isClassLike(node)) {
    return [...(node.heritageClauses ?? []), ...node.members.flatMap(getComputedName)];
  }
  if (ts.isClassStaticBlockDeclaration(node)) return [];
  return (ts.isFunctionLike(node) && !ts.isArrowFunction(node)) || ts.isPropertyDeclaration(node)
    ? getComputedName(node)
    : undefined;
};

const getCaptured = (node: ts.Node, names = new Set<string>(), isInside = false): Set<string> => {
  if (ts.isIdentifier(node)) {
    if (isInside && isReference(node)) names.add(node.text);
  } else if (!isType(node)) {
    ts.forEachChild(node, (child) => {
      getCaptured(child, names, isInside || isNested(node));
    });
  }
  return names;
};

const isReaching = (node: ts.Node, isArgumentsBound: boolean): boolean => {
  if (isNested(node) || isType(node)) return false;
  if (
    ts.isWithStatement(node) ||
    ts.isObjectBindingPattern(node) ||
    ts.isArrayBindingPattern(node) ||
    (ts.isDeleteExpression(node) && ts.isIdentifier(node.expression)) ||
    (!isArgumentsBound &&
      ts.isIdentifier(node) &&
      node.text === "arguments" &&
      isReference(node)) ||
    (ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      (ts.isObjectLiteralExpression(node.left) || ts.isArrayLiteralExpression(node.left))) ||
    ((ts.isForInStatement(node) || ts.isForOfStatement(node)) &&
      (ts.isObjectLiteralExpression(node.initializer) ||
        ts.isArrayLiteralExpression(node.initializer) ||
        (ts.isVariableDeclarationList(node.initializer) &&
          node.initializer.declarations.length === 0))) ||
    ts.isEnumDeclaration(node) ||
    ts.isModuleDeclaration(node) ||
    (ts.isVariableDeclarationList(node) &&
      ((node.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Using ||
        (node.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.AwaitUsing))
  ) {
    return true;
  }
  return (
    ts.forEachChild(node, (child) => (isReaching(child, isArgumentsBound) ? true : undefined)) ??
    false
  );
};

interface Declared {
  names: string[];
  isConst: boolean;
}

export const getLocals = (
  node: ts.Node,
  parameters: readonly ts.ParameterDeclaration[],
  body: ts.ConciseBody,
  top: Declared[],
  getBlockDeclarations: (statements: readonly ts.Statement[]) => Declared[],
  kept: ReadonlySet<string> = new Set(),
): Locals | undefined => {
  const isArgumentsBound =
    ts.isArrowFunction(node) || top.some((declared) => declared.names.includes("arguments"));
  if (
    parameters.some((parameter) => isReaching(parameter, isArgumentsBound)) ||
    isReaching(body, isArgumentsBound)
  ) {
    return undefined;
  }
  const captured = getCaptured(body);
  for (const parameter of parameters) getCaptured(parameter, captured, true);
  for (const name of kept) captured.add(name);
  const slots = new Map<ts.Node, number>();
  const constant: boolean[] = [];
  const scopes: Map<string, number>[] = [];
  const declare = (declared: Declared[]) =>
    new Map(
      declared.flatMap((declaration) =>
        declaration.names.map((name) => {
          if (captured.has(name)) return [name, 0] as const;
          constant.push(declaration.isConst);
          return [name, constant.length] as const;
        }),
      ),
    );
  const resolve = (name: string) => scopes.findLast((scope) => scope.has(name))?.get(name) ?? 0;
  const inScope = (declared: Declared[], visit: () => void) => {
    scopes.push(declare(declared));
    visit();
    scopes.pop();
  };
  const visit = (child: ts.Node): void => {
    if (isType(child)) return;
    if (ts.isIdentifier(child)) {
      const slot = resolve(child.text);
      const parent = child.parent;
      const isDeclaration =
        (ts.isVariableDeclaration(parent) ||
          ts.isParameter(parent) ||
          ts.isFunctionDeclaration(parent) ||
          ts.isClassDeclaration(parent)) &&
        parent.name === child;
      if (slot !== 0 && (isDeclaration || isReference(child))) slots.set(child, slot);
      return;
    }
    if (isNested(child)) {
      if (ts.isFunctionDeclaration(child) && ts.isIfStatement(child.parent) && child.name) {
        const name = child.name;
        inScope(getBlockDeclarations([child]), () => visit(name));
        return;
      }
      if ((ts.isFunctionDeclaration(child) || ts.isClassDeclaration(child)) && child.name) {
        visit(child.name);
      }
      return;
    }
    if (ts.isBlock(child) || ts.isModuleBlock(child)) {
      inScope(getBlockDeclarations(child.statements), () => ts.forEachChild(child, visit));
      return;
    }
    if (ts.isCaseBlock(child)) {
      inScope(getBlockDeclarations(child.clauses.flatMap((clause) => [...clause.statements])), () =>
        ts.forEachChild(child, visit),
      );
      return;
    }
    if (
      (ts.isForStatement(child) || ts.isForInStatement(child) || ts.isForOfStatement(child)) &&
      child.initializer !== undefined &&
      ts.isVariableDeclarationList(child.initializer) &&
      (child.initializer.flags & ts.NodeFlags.BlockScoped) !== 0
    ) {
      const names = child.initializer.declarations.flatMap((declaration) =>
        ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
      );
      const isConst = (child.initializer.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
      inScope([{ names, isConst }], () => ts.forEachChild(child, visit));
      return;
    }
    if (ts.isCatchClause(child) && child.variableDeclaration !== undefined) {
      const name = child.variableDeclaration.name;
      inScope([{ names: ts.isIdentifier(name) ? [name.text] : [], isConst: false }], () =>
        ts.forEachChild(child, visit),
      );
      return;
    }
    ts.forEachChild(child, visit);
  };
  scopes.push(declare(top));
  for (const item of parameters) visit(item);
  if (ts.isBlock(body)) for (const item of body.statements) visit(item);
  else visit(body);
  return { slots, constant, top: scopes[0] };
};
