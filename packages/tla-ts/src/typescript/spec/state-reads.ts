import ts from "@typescript/typescript6";
import { hasModifier, skipCasts } from "../context";

interface TopLevelPart {
  readonly name: string | undefined;
  readonly reads: ReadonlySet<string>;
  readonly isCalling: boolean;
  readonly isLiteral: boolean;
}

export interface TopLevelReads {
  readonly isOpen: boolean;
  readonly parts: readonly TopLevelPart[];
}

const isCall = (node: ts.Node): boolean =>
  ts.isCallExpression(node) ||
  ts.isNewExpression(node) ||
  ts.isTaggedTemplateExpression(node) ||
  ts.isAwaitExpression(node) ||
  ts.isDecorator(node) ||
  ts.isJsxOpeningLikeElement(node) ||
  ts.isDeleteExpression(node) ||
  (ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment);

const isErased = (node: ts.Node): boolean =>
  (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) ||
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  ts.isTypeParameterDeclaration(node);

const isCallingAtLoad = (node: ts.Node): boolean => {
  if (isErased(node) || (ts.isFunctionLike(node) && !ts.isClassStaticBlockDeclaration(node))) {
    return false;
  }
  if (ts.isPropertyDeclaration(node) && !hasModifier(node, ts.SyntaxKind.StaticKeyword)) {
    return false;
  }
  return isCall(node) || (ts.forEachChild(node, isCallingAtLoad) ?? false);
};

const isLiteral = (written: ts.Expression): boolean => {
  const node = skipCasts(written);
  return (
    ts.isNumericLiteral(node) ||
    ts.isBigIntLiteral(node) ||
    ts.isStringLiteralLike(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken &&
      isLiteral(node.operand))
  );
};

const isLiteralConstant = (node: ts.Node): boolean =>
  ts.isVariableDeclaration(node) &&
  (node.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const &&
  node.initializer !== undefined &&
  isLiteral(node.initializer);

const isImporting = (file: ts.SourceFile, entry: ts.SourceFile, checker: ts.TypeChecker) =>
  file.statements.some((statement) => {
    const specifier =
      ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)
        ? statement.moduleSpecifier
        : undefined;
    return (
      specifier !== undefined &&
      checker.getSymbolAtLocation(specifier)?.valueDeclaration === entry
    );
  });

const CODE_NAMES = new Set(["Function", "constructor", "eval"]);

const isEvaluating = (node: ts.Node): boolean =>
  ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && CODE_NAMES.has(node.text)) ||
  (ts.forEachChild(node, isEvaluating) ?? false);

const getTopLevel = (node: ts.Node, file: ts.SourceFile): ts.Node | undefined =>
  ts.findAncestor(
    node,
    (outer) =>
      outer.parent === file ||
      (ts.isVariableDeclaration(outer) && outer.parent.parent.parent === file),
  );

export const getTopLevelName = (node: ts.Node, file: ts.SourceFile): string | undefined => {
  const found = getTopLevel(node, file);
  return found !== undefined &&
    (ts.isVariableDeclaration(found) ||
      ts.isFunctionDeclaration(found) ||
      ts.isClassDeclaration(found)) &&
    found.name !== undefined &&
    ts.isIdentifier(found.name)
    ? found.name.text
    : undefined;
};

export const readTopLevel = (
  file: ts.SourceFile,
  files: readonly ts.SourceFile[],
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
): TopLevelReads => {
  const names = new Set<string>();
  const parts = file.statements.flatMap((statement): ts.Node[] =>
    ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : [statement],
  );
  for (const part of parts) {
    const name = getTopLevelName(part, file);
    if (name !== undefined) names.add(name);
  }
  const isLocal = (node: ts.Identifier): boolean => {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : getSymbol(node);
    return (
      symbol?.declarations !== undefined &&
      symbol.declarations.every(
        (declaration) =>
          declaration.getSourceFile() !== file ||
          getTopLevelName(declaration, file) !== node.text ||
          (getTopLevel(declaration, file) !== declaration && !ts.isFunctionDeclaration(declaration)),
      )
    );
  };
  const readNames = (root: ts.Node): ReadonlySet<string> => {
    const reads = new Set<string>();
    const visit = (node: ts.Node) => {
      if (isErased(node)) return;
      if (ts.isIdentifier(node) && names.has(node.text) && !isLocal(node)) reads.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(root);
    return reads;
  };
  return {
    isOpen:
      isEvaluating(file) ||
      files.some((other) => !other.isDeclarationFile && isImporting(other, file, checker)),
    parts: parts.map((part) => ({
      name: getTopLevelName(part, file),
      reads: readNames(part),
      isCalling: isCallingAtLoad(part),
      isLiteral: isLiteralConstant(part),
    })),
  };
};

export const findStateReaders = (
  topLevel: TopLevelReads,
  state: ReadonlySet<string>,
): ReadonlySet<string> | undefined => {
  if (topLevel.isOpen) return undefined;
  const reading = new Set(state);
  for (const part of topLevel.parts) {
    if (part.isLiteral && part.name !== undefined) reading.delete(part.name);
  }
  const isReading = (part: TopLevelPart): boolean =>
    part.reads.values().some((name) => name !== part.name && reading.has(name));
  let count = 0;
  while (count !== reading.size) {
    count = reading.size;
    for (const part of topLevel.parts) {
      if (part.name !== undefined && isReading(part)) reading.add(part.name);
    }
  }
  return topLevel.parts.some((part) => (part.name === undefined || part.isCalling) && isReading(part))
    ? undefined
    : reading;
};
