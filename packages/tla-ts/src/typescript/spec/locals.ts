import ts from "@typescript/typescript6";

export interface Locals {
  slots: ReadonlyMap<ts.Node, number>;
  constant: readonly boolean[];
  top: ReadonlyMap<string, number>;
}

export interface FunctionLocalsInfo {
  hasBarrier: boolean;
  hasArguments: boolean;
  directNested: ts.Node[];
}

export interface FileLocalsAnalysis {
  refNames: readonly string[];
  captured: ReadonlyMap<ts.Node, readonly number[]>;
  bodies: ReadonlyMap<ts.Node, FunctionLocalsInfo>;
}

const isNested = (node: ts.Node) => ts.isFunctionLike(node) || ts.isClassLike(node);

export const isLocalsTypeNode = (node: ts.Node) =>
  ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node);

export const isLocalsBarrierNode = (node: ts.Node): boolean => {
  const kind = node.kind;
  if (
    kind === ts.SyntaxKind.WithStatement ||
    kind === ts.SyntaxKind.ObjectBindingPattern ||
    kind === ts.SyntaxKind.ArrayBindingPattern ||
    kind === ts.SyntaxKind.EnumDeclaration ||
    kind === ts.SyntaxKind.ModuleDeclaration
  ) {
    return true;
  }
  if (ts.isDeleteExpression(node)) {
    return ts.isIdentifier(node.expression);
  }
  if (ts.isBinaryExpression(node)) {
    return (
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      (node.left.kind === ts.SyntaxKind.ObjectLiteralExpression ||
        node.left.kind === ts.SyntaxKind.ArrayLiteralExpression)
    );
  }
  if (ts.isForInStatement(node) || ts.isForOfStatement(node)) {
    const initializer = node.initializer;
    return (
      initializer.kind === ts.SyntaxKind.ObjectLiteralExpression ||
      initializer.kind === ts.SyntaxKind.ArrayLiteralExpression ||
      (ts.isVariableDeclarationList(initializer) && initializer.declarations.length === 0)
    );
  }
  if (kind === ts.SyntaxKind.VariableDeclarationList) {
    const blockScoped = node.flags & ts.NodeFlags.BlockScoped;
    return blockScoped === ts.NodeFlags.Using || blockScoped === ts.NodeFlags.AwaitUsing;
  }
  return false;
};

export const isReference = (node: ts.Identifier) => {
  const parent = node.parent;
  const pKind = parent.kind;
  if (pKind === ts.SyntaxKind.PropertyAccessExpression) {
    return (parent as ts.PropertyAccessExpression).name !== node;
  }
  if (pKind === ts.SyntaxKind.PropertyAssignment) {
    return (parent as ts.PropertyAssignment).name !== node;
  }
  if (
    pKind === ts.SyntaxKind.VariableDeclaration ||
    pKind === ts.SyntaxKind.Parameter ||
    pKind === ts.SyntaxKind.FunctionDeclaration ||
    pKind === ts.SyntaxKind.ClassDeclaration ||
    pKind === ts.SyntaxKind.BindingElement
  ) {
    return (parent as ts.NamedDeclaration).name !== node;
  }
  if (
    pKind === ts.SyntaxKind.LabeledStatement ||
    pKind === ts.SyntaxKind.BreakStatement ||
    pKind === ts.SyntaxKind.ContinueStatement
  ) {
    return (parent as ts.LabeledStatement | ts.BreakOrContinueStatement).label !== node;
  }
  return pKind !== ts.SyntaxKind.MetaProperty;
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

const collectCaptured = (root: ts.Node, names: Set<string>): void => {
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      if (isReference(node)) names.add(node.text);
      return;
    }
    if (node.kind <= ts.SyntaxKind.LastToken || isLocalsTypeNode(node)) return;
    ts.forEachChild(node, visit);
  };
  visit(root);
};

const scanReachingAndNested = (
  root: ts.Node,
  isArgumentsBound: boolean,
  nestedNodes: ts.Node[],
): boolean => {
  const visit = (node: ts.Node): boolean | undefined => {
    const kind = node.kind;
    if (kind <= ts.SyntaxKind.LastToken) {
      if (
        !isArgumentsBound &&
        ts.isIdentifier(node) &&
        node.text === "arguments" &&
        isReference(node)
      ) {
        return true;
      }
      return undefined;
    }
    if (isNested(node)) {
      nestedNodes.push(node);
      return undefined;
    }
    if (isLocalsTypeNode(node)) return undefined;
    if (isLocalsBarrierNode(node)) return true;
    return ts.forEachChild(node, visit);
  };
  return visit(root) === true;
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
  precomputed?: FileLocalsAnalysis,
): Locals | undefined => {
  let isArgumentsBound = ts.isArrowFunction(node);
  if (!isArgumentsBound) {
    for (let index = 0; index < top.length; index++) {
      if (top[index].names.includes("arguments")) {
        isArgumentsBound = true;
        break;
      }
    }
  }
  const nestedNodes: ts.Node[] = [];
  let hasComplexParameter = false;
  for (let index = 0; index < parameters.length; index++) {
    const parameter = parameters[index];
    if (ts.isIdentifier(parameter.name) && parameter.initializer === undefined) continue;
    hasComplexParameter = true;
    if (scanReachingAndNested(parameter, isArgumentsBound, nestedNodes)) return undefined;
  }
  const bodyInfo = precomputed?.bodies.get(node);
  const captured = new Set<string>(kept);
  if (bodyInfo !== undefined) {
    if (bodyInfo.hasBarrier || (!isArgumentsBound && bodyInfo.hasArguments)) return undefined;
    const directNested = bodyInfo.directNested;
    const refNames = precomputed?.refNames;
    const precomputedCaptured = precomputed?.captured;
    for (let index = 0; index < directNested.length; index++) {
      const ids = precomputedCaptured?.get(directNested[index]);
      if (ids !== undefined && refNames !== undefined) {
        for (let refIndex = 0; refIndex < ids.length; refIndex++) {
          captured.add(refNames[ids[refIndex]]);
        }
      } else {
        collectCaptured(directNested[index], captured);
      }
    }
    for (let index = 0; index < nestedNodes.length; index++) {
      const ids = precomputedCaptured?.get(nestedNodes[index]);
      if (ids !== undefined && refNames !== undefined) {
        for (let refIndex = 0; refIndex < ids.length; refIndex++) {
          captured.add(refNames[ids[refIndex]]);
        }
      } else {
        collectCaptured(nestedNodes[index], captured);
      }
    }
  } else {
    if (scanReachingAndNested(body, isArgumentsBound, nestedNodes)) return undefined;
    for (let index = 0; index < nestedNodes.length; index++) {
      collectCaptured(nestedNodes[index], captured);
    }
  }
  if (hasComplexParameter) {
    for (let index = 0; index < parameters.length; index++) {
      const parameter = parameters[index];
      if (ts.isIdentifier(parameter.name) && parameter.initializer === undefined) continue;
      collectCaptured(parameter, captured);
    }
  }
  const slots = new Map<ts.Node, number>();
  const constant: boolean[] = [];
  const slotByName = new Map<string, number>();
  const savedNames: string[] = [];
  const savedSlots: number[] = [];
  const pushScope = (declared: Declared[]) => {
    const mark = savedNames.length;
    for (let index = 0; index < declared.length; index++) {
      const declaration = declared[index];
      const names = declaration.names;
      const isConst = declaration.isConst;
      for (let nameIndex = 0; nameIndex < names.length; nameIndex++) {
        const name = names[nameIndex];
        const previous = slotByName.get(name);
        savedNames.push(name);
        savedSlots.push(previous === undefined ? -1 : previous);
        if (captured.has(name)) {
          slotByName.set(name, 0);
        } else {
          constant.push(isConst);
          slotByName.set(name, constant.length);
        }
      }
    }
    return mark;
  };
  const popScope = (mark: number) => {
    for (let index = savedNames.length - 1; index >= mark; index--) {
      const previous = savedSlots[index];
      if (previous === -1) slotByName.delete(savedNames[index]);
      else slotByName.set(savedNames[index], previous);
    }
    savedNames.length = mark;
    savedSlots.length = mark;
  };
  const topScope = new Map<string, number>();
  for (let index = 0; index < top.length; index++) {
    const declaration = top[index];
    const names = declaration.names;
    const isConst = declaration.isConst;
    for (let nameIndex = 0; nameIndex < names.length; nameIndex++) {
      const name = names[nameIndex];
      let slot = 0;
      if (!captured.has(name)) {
        constant.push(isConst);
        slot = constant.length;
      }
      topScope.set(name, slot);
      slotByName.set(name, slot);
    }
  }
  const isJsFile = /\.[cm]?js$/.test(node.getSourceFile().fileName);
  const visit = (child: ts.Node): void => {
    const kind = child.kind;
    if (kind === ts.SyntaxKind.Identifier) {
      if (slotByName.size === 0) return;
      const idNode = child as ts.Identifier;
      const slot = slotByName.get(idNode.text);
      if (slot !== undefined && slot !== 0) {
        const parent = idNode.parent;
        const pKind = parent.kind;
        const isDeclaration =
          (pKind === ts.SyntaxKind.VariableDeclaration ||
            pKind === ts.SyntaxKind.Parameter ||
            pKind === ts.SyntaxKind.FunctionDeclaration ||
            pKind === ts.SyntaxKind.ClassDeclaration) &&
          (parent as ts.NamedDeclaration).name === idNode;
        if (isDeclaration || isReference(idNode)) slots.set(idNode, slot);
      }
      return;
    }
    if (kind <= ts.SyntaxKind.LastToken || (!isJsFile && isLocalsTypeNode(child))) return;
    if (
      kind === ts.SyntaxKind.FunctionDeclaration ||
      kind === ts.SyntaxKind.FunctionExpression ||
      kind === ts.SyntaxKind.ArrowFunction ||
      kind === ts.SyntaxKind.MethodDeclaration ||
      kind === ts.SyntaxKind.GetAccessor ||
      kind === ts.SyntaxKind.SetAccessor ||
      kind === ts.SyntaxKind.Constructor ||
      kind === ts.SyntaxKind.ClassDeclaration ||
      kind === ts.SyntaxKind.ClassExpression
    ) {
      if (
        kind === ts.SyntaxKind.FunctionDeclaration &&
        child.parent.kind === ts.SyntaxKind.IfStatement &&
        (child as ts.FunctionDeclaration).name
      ) {
        const decl = child as ts.FunctionDeclaration;
        const declared = getBlockDeclarations([decl]);
        const mark = pushScope(declared);
        visit(decl.name!);
        popScope(mark);
        return;
      }
      if (
        (kind === ts.SyntaxKind.FunctionDeclaration || kind === ts.SyntaxKind.ClassDeclaration) &&
        (child as ts.FunctionDeclaration | ts.ClassDeclaration).name
      ) {
        visit((child as ts.FunctionDeclaration | ts.ClassDeclaration).name!);
      }
      return;
    }
    if (kind === ts.SyntaxKind.Block || kind === ts.SyntaxKind.ModuleBlock) {
      const block = child as ts.Block | ts.ModuleBlock;
      const declared = getBlockDeclarations(block.statements);
      if (declared.length === 0) {
        ts.forEachChild(block, visit);
      } else {
        const mark = pushScope(declared);
        ts.forEachChild(block, visit);
        popScope(mark);
      }
      return;
    }
    if (kind === ts.SyntaxKind.CaseBlock) {
      const caseBlock = child as ts.CaseBlock;
      const statements: ts.Statement[] = [];
      for (let index = 0; index < caseBlock.clauses.length; index++) {
        const clauseStatements = caseBlock.clauses[index].statements;
        for (let stmtIndex = 0; stmtIndex < clauseStatements.length; stmtIndex++) {
          statements.push(clauseStatements[stmtIndex]);
        }
      }
      const declared = getBlockDeclarations(statements);
      if (declared.length === 0) {
        ts.forEachChild(caseBlock, visit);
      } else {
        const mark = pushScope(declared);
        ts.forEachChild(caseBlock, visit);
        popScope(mark);
      }
      return;
    }
    if (
      (kind === ts.SyntaxKind.ForStatement ||
        kind === ts.SyntaxKind.ForInStatement ||
        kind === ts.SyntaxKind.ForOfStatement) &&
      (child as ts.ForStatement | ts.ForInStatement | ts.ForOfStatement).initializer !==
        undefined &&
      (child as ts.ForStatement | ts.ForInStatement | ts.ForOfStatement).initializer!.kind ===
        ts.SyntaxKind.VariableDeclarationList
    ) {
      const init = (child as ts.ForStatement | ts.ForInStatement | ts.ForOfStatement)
        .initializer as ts.VariableDeclarationList;
      if ((init.flags & ts.NodeFlags.BlockScoped) !== 0) {
        const names: string[] = [];
        const declarations = init.declarations;
        for (let index = 0; index < declarations.length; index++) {
          const declName = declarations[index].name;
          if (ts.isIdentifier(declName)) names.push(declName.text);
        }
        if (names.length === 0) {
          ts.forEachChild(child, visit);
        } else {
          const isConst = (init.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
          const mark = pushScope([{ names, isConst }]);
          ts.forEachChild(child, visit);
          popScope(mark);
        }
        return;
      }
    }
    if (kind === ts.SyntaxKind.CatchClause) {
      const catchVar = (child as ts.CatchClause).variableDeclaration;
      if (catchVar !== undefined) {
        const catchName = catchVar.name;
        if (ts.isIdentifier(catchName)) {
          const mark = pushScope([{ names: [catchName.text], isConst: false }]);
          ts.forEachChild(child, visit);
          popScope(mark);
        } else {
          ts.forEachChild(child, visit);
        }
        return;
      }
    }
    ts.forEachChild(child, visit);
  };
  for (let index = 0; index < parameters.length; index++) visit(parameters[index]);
  if (ts.isBlock(body)) {
    const statements = body.statements;
    for (let index = 0; index < statements.length; index++) visit(statements[index]);
  } else {
    visit(body);
  }
  return { slots, constant, top: topScope };
};
