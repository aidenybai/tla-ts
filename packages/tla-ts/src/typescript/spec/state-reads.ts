import ts from "@typescript/typescript6";
import { hasModifier, skipCasts } from "../context";
import { isReference } from "./locals";

interface TopLevelPart {
  readonly name: string | undefined;
  readonly reads: ReadonlySet<string>;
  readonly isCalling: boolean;
  readonly isLiteral: boolean;
  readonly isClosed: boolean;
}

export interface TopLevelReads {
  readonly isOpen: boolean;
  readonly parts: readonly TopLevelPart[];
  readonly functions: readonly string[];
}

const BUILT_INS = new Set([
  "Array",
  "BigInt",
  "Boolean",
  "Error",
  "Infinity",
  "JSON",
  "Map",
  "Math",
  "NaN",
  "Number",
  "Object",
  "RangeError",
  "Set",
  "String",
  "Symbol",
  "SyntaxError",
  "TypeError",
  "WeakMap",
  "WeakSet",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
  "undefined",
]);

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
      specifier !== undefined && checker.getSymbolAtLocation(specifier)?.valueDeclaration === entry
    );
  });

const CODE_NAMES = new Set(["Function", "constructor", "eval"]);

const isEvaluating = (node: ts.Node): boolean =>
  ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && CODE_NAMES.has(node.text)) ||
  (ts.forEachChild(node, isEvaluating) ?? false);

const isOutside = (node: ts.Node): boolean =>
  node.kind === ts.SyntaxKind.AsyncKeyword ||
  node.kind === ts.SyntaxKind.ImportKeyword ||
  ts.isMetaProperty(node) ||
  ts.isDecorator(node) ||
  ts.isEnumDeclaration(node) ||
  ts.isRegularExpressionLiteral(node) ||
  ts.isTaggedTemplateExpression(node) ||
  ts.isYieldExpression(node) ||
  ts.isJsxOpeningLikeElement(node) ||
  ts.isJsxFragment(node) ||
  (ts.isPropertyAccessExpression(node) && node.name.text === "random");

const isNamingBinding = (node: ts.Identifier): boolean =>
  !(
    (ts.isMethodDeclaration(node.parent) ||
      ts.isPropertyDeclaration(node.parent) ||
      ts.isAccessor(node.parent)) &&
    node.parent.name === node
  );

const isCode = (part: ts.Node): boolean =>
  (ts.isFunctionDeclaration(part) && part.body !== undefined) ||
  ts.isClassDeclaration(part) ||
  isLiteralConstant(part) ||
  (ts.isVariableDeclaration(part) &&
    (part.parent.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const &&
    part.initializer !== undefined &&
    ts.isFunctionLike(skipCasts(part.initializer)));

const getWritten = (file: ts.SourceFile): ReadonlySet<string> => {
  const written = new Set<string>();
  const addNames = (node: ts.Node) => {
    if (ts.isIdentifier(node)) written.add(node.text);
    ts.forEachChild(node, addNames);
  };
  const visit = (node: ts.Node) => {
    if (ts.isBinaryExpression(node) && isCall(node)) addNames(node.left);
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      if (ts.isIdentifier(skipCasts(node.operand))) addNames(node.operand);
    }
    if (ts.isForInStatement(node) || ts.isForOfStatement(node)) addNames(node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return written;
};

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
          (getTopLevel(declaration, file) !== declaration &&
            !ts.isFunctionDeclaration(declaration)),
      )
    );
  };
  const isDeclaredIn = (node: ts.Identifier, root: ts.Node): boolean => {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : getSymbol(node);
    return (
      symbol?.declarations?.some(
        (declaration) => ts.findAncestor(declaration, (outer) => outer === root) !== undefined,
      ) === true || !isNamingBinding(node)
    );
  };
  const isBuiltIn = (node: ts.Identifier): boolean =>
    BUILT_INS.has(node.text) &&
    checker
      .getSymbolAtLocation(node)
      ?.declarations?.some((declaration) => declaration.getSourceFile() === file) !== true;
  const readNames = (root: ts.Node) => {
    const reads = new Set<string>();
    let isInside = true;
    const visit = (node: ts.Node) => {
      if (isErased(node)) return;
      if (isOutside(node)) isInside = false;
      if (ts.isIdentifier(node) && isReference(node)) {
        if (names.has(node.text) && !isLocal(node)) reads.add(node.text);
        else if (!isDeclaredIn(node, root) && !isBuiltIn(node)) isInside = false;
      }
      ts.forEachChild(node, visit);
    };
    visit(root);
    return { reads, isInside };
  };
  const written = getWritten(file);
  return {
    functions: file.statements.flatMap((statement) =>
      ts.isFunctionDeclaration(statement) && statement.name !== undefined
        ? [statement.name.text]
        : [],
    ),
    isOpen:
      isEvaluating(file) ||
      files.some((other) => !other.isDeclarationFile && isImporting(other, file, checker)),
    parts: parts.map((part) => {
      const name = getTopLevelName(part, file);
      const { reads, isInside } = readNames(part);
      return {
        name,
        reads,
        isCalling: isCallingAtLoad(part),
        isLiteral: isLiteralConstant(part),
        isClosed: name !== undefined && isInside && isCode(part) && !written.has(name),
      };
    }),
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
  return topLevel.parts.some(
    (part) => (part.name === undefined || part.isCalling) && isReading(part),
  )
    ? undefined
    : reading;
};

export const findClosedParts = (
  topLevel: TopLevelReads,
  roots: readonly string[],
): readonly string[] | undefined => {
  if (topLevel.isOpen) return undefined;
  const reached = new Set(roots);
  const held: string[] = [];
  for (const name of reached) {
    const named = topLevel.parts.filter((part) => part.name === name);
    if (named.length !== 1 || !named[0].isClosed) return undefined;
    if (!named[0].isLiteral) held.push(name);
    for (const read of named[0].reads) reached.add(read);
  }
  return held;
};
