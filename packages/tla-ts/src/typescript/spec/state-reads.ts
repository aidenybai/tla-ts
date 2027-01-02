import ts from "@typescript/typescript6";
import { hasModifier, skipCasts } from "../context";
import { isReference } from "./locals";

interface PartReads {
  readonly names: ReadonlySet<string>;
  readonly isInside: boolean;
}

interface TopLevelPart {
  readonly name: string | undefined;
  readonly node: ts.Node;
  readonly isImport: boolean;
}

export interface TopLevelReads {
  readonly parts: readonly TopLevelPart[];
  readonly functions: readonly string[];
  readonly isOpen: () => boolean;
  readonly readPart: (part: TopLevelPart) => PartReads;
  readonly readWritten: () => ReadonlySet<string>;
  readonly isAlone: boolean;
}

export interface ClosedParts {
  readonly held: readonly string[];
  readonly imported: readonly string[];
  readonly names: readonly string[];
  readonly functions: readonly string[];
  readonly script: readonly string[];
  readonly isAlone: boolean;
}

const SK_FIRST_ASSIGNMENT = ts.SyntaxKind.FirstAssignment;
const SK_LAST_ASSIGNMENT = ts.SyntaxKind.LastAssignment;
const SK_FIRST_TYPE_NODE = ts.SyntaxKind.FirstTypeNode;
const SK_LAST_TYPE_NODE = ts.SyntaxKind.LastTypeNode;
const SK_INTERFACE_DECLARATION = ts.SyntaxKind.InterfaceDeclaration;
const SK_TYPE_ALIAS_DECLARATION = ts.SyntaxKind.TypeAliasDeclaration;
const SK_TYPE_PARAMETER = ts.SyntaxKind.TypeParameter;
const SK_STATIC_KEYWORD = ts.SyntaxKind.StaticKeyword;
const SK_TRUE_KEYWORD = ts.SyntaxKind.TrueKeyword;
const SK_FALSE_KEYWORD = ts.SyntaxKind.FalseKeyword;
const SK_NULL_KEYWORD = ts.SyntaxKind.NullKeyword;
const SK_MINUS_TOKEN = ts.SyntaxKind.MinusToken;
const SK_ASYNC_KEYWORD = ts.SyntaxKind.AsyncKeyword;
const SK_IMPORT_KEYWORD = ts.SyntaxKind.ImportKeyword;
const SK_META_PROPERTY = ts.SyntaxKind.MetaProperty;
const SK_DECORATOR = ts.SyntaxKind.Decorator;
const SK_ENUM_DECLARATION = ts.SyntaxKind.EnumDeclaration;
const SK_REGULAR_EXPRESSION_LITERAL = ts.SyntaxKind.RegularExpressionLiteral;
const SK_TAGGED_TEMPLATE_EXPRESSION = ts.SyntaxKind.TaggedTemplateExpression;
const SK_YIELD_EXPRESSION = ts.SyntaxKind.YieldExpression;
const SK_JSX_OPENING_ELEMENT = ts.SyntaxKind.JsxOpeningElement;
const SK_JSX_SELF_CLOSING_ELEMENT = ts.SyntaxKind.JsxSelfClosingElement;
const SK_JSX_FRAGMENT = ts.SyntaxKind.JsxFragment;
const SK_IDENTIFIER = ts.SyntaxKind.Identifier;
const SK_BINARY_EXPRESSION = ts.SyntaxKind.BinaryExpression;
const SK_PREFIX_UNARY_EXPRESSION = ts.SyntaxKind.PrefixUnaryExpression;
const SK_POSTFIX_UNARY_EXPRESSION = ts.SyntaxKind.PostfixUnaryExpression;
const SK_FOR_IN_STATEMENT = ts.SyntaxKind.ForInStatement;
const SK_FOR_OF_STATEMENT = ts.SyntaxKind.ForOfStatement;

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

const isAssignment = (node: ts.BinaryExpression): boolean =>
  node.operatorToken.kind >= SK_FIRST_ASSIGNMENT && node.operatorToken.kind <= SK_LAST_ASSIGNMENT;

const isCall = (node: ts.Node): boolean =>
  ts.isCallExpression(node) ||
  ts.isNewExpression(node) ||
  ts.isTaggedTemplateExpression(node) ||
  ts.isAwaitExpression(node) ||
  ts.isDecorator(node) ||
  ts.isJsxOpeningLikeElement(node) ||
  ts.isDeleteExpression(node) ||
  (ts.isBinaryExpression(node) && isAssignment(node));

const isErased = (kind: ts.SyntaxKind): boolean =>
  (kind >= SK_FIRST_TYPE_NODE && kind <= SK_LAST_TYPE_NODE) ||
  kind === SK_INTERFACE_DECLARATION ||
  kind === SK_TYPE_ALIAS_DECLARATION ||
  kind === SK_TYPE_PARAMETER;

const isCallingAtLoad = (node: ts.Node): boolean => {
  if (isErased(node.kind) || (ts.isFunctionLike(node) && !ts.isClassStaticBlockDeclaration(node))) {
    return false;
  }
  if (ts.isPropertyDeclaration(node) && !hasModifier(node, SK_STATIC_KEYWORD)) {
    return false;
  }
  return isCall(node) || (ts.forEachChild(node, isCallingAtLoad) ?? false);
};

const isLiteral = (written: ts.Expression): boolean => {
  let node = skipCasts(written);
  while (ts.isPrefixUnaryExpression(node) && node.operator === SK_MINUS_TOKEN) {
    node = skipCasts(node.operand);
  }
  return (
    ts.isNumericLiteral(node) ||
    ts.isBigIntLiteral(node) ||
    ts.isStringLiteralLike(node) ||
    node.kind === SK_TRUE_KEYWORD ||
    node.kind === SK_FALSE_KEYWORD ||
    node.kind === SK_NULL_KEYWORD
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

const getImportedNames = (node: ts.Node): readonly ts.Identifier[] => {
  const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
  if (clause === undefined || clause.isTypeOnly) return [];
  const bindings = clause.namedBindings;
  return [
    ...(clause.name === undefined ? [] : [clause.name]),
    ...(bindings === undefined || ts.isNamespaceImport(bindings)
      ? []
      : bindings.elements.flatMap((element) => (element.isTypeOnly ? [] : [element.name]))),
  ];
};

const CODE_TEXT = /\beval\b|\bFunction\b|\bconstructor\b(?!\s*\()|\\[ux]/;

const CODE_NAMES = new Set(["Function", "constructor", "eval"]);

const isEvaluating = (node: ts.Node): boolean =>
  ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && CODE_NAMES.has(node.text)) ||
  (ts.forEachChild(node, isEvaluating) ?? false);

const isOutside = (node: ts.Node): boolean => {
  switch (node.kind) {
    case SK_ASYNC_KEYWORD:
    case SK_IMPORT_KEYWORD:
    case SK_META_PROPERTY:
    case SK_DECORATOR:
    case SK_ENUM_DECLARATION:
    case SK_REGULAR_EXPRESSION_LITERAL:
    case SK_TAGGED_TEMPLATE_EXPRESSION:
    case SK_YIELD_EXPRESSION:
    case SK_JSX_OPENING_ELEMENT:
    case SK_JSX_SELF_CLOSING_ELEMENT:
    case SK_JSX_FRAGMENT:
      return true;
    default:
      return ts.isPropertyAccessExpression(node) && node.name.text === "random";
  }
};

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
    switch (node.kind) {
      case SK_IDENTIFIER:
        return;
      case SK_BINARY_EXPRESSION:
        if (ts.isBinaryExpression(node) && isAssignment(node)) addNames(node.left);
        break;
      case SK_PREFIX_UNARY_EXPRESSION:
      case SK_POSTFIX_UNARY_EXPRESSION:
        if (
          (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
          ts.isIdentifier(skipCasts(node.operand))
        ) {
          addNames(node.operand);
        }
        break;
      case SK_FOR_IN_STATEMENT:
      case SK_FOR_OF_STATEMENT:
        if (ts.isForInStatement(node) || ts.isForOfStatement(node)) addNames(node.initializer);
        break;
      default:
        if (isErased(node.kind)) return;
    }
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

export const createTaken = <Held>(value: Held) => {
  let held: Held | undefined = value;
  return (): Held | undefined => {
    const taken = held;
    held = undefined;
    return taken;
  };
};

const isWithin = (node: ts.Node, root: ts.Node): boolean => {
  let outer: ts.Node | undefined = node;
  while (outer !== undefined && outer !== root) outer = outer.parent;
  return outer !== undefined;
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
  const imported = new Set(
    parts.flatMap((part) => getImportedNames(part).map((node) => node.text)),
  );
  const isImported = (node: ts.Identifier): boolean => {
    if (!imported.has(node.text)) return false;
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(node);
    return (
      symbol?.declarations?.some(
        (declaration) => ts.isImportSpecifier(declaration) || ts.isImportClause(declaration),
      ) === true
    );
  };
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
    for (const declaration of symbol?.declarations ?? []) {
      if (isWithin(declaration, root)) return true;
    }
    return !isNamingBinding(node);
  };
  const isBuiltIn = (node: ts.Identifier): boolean =>
    BUILT_INS.has(node.text) &&
    checker
      .getSymbolAtLocation(node)
      ?.declarations?.some((declaration) => declaration.getSourceFile() === file) !== true;
  const readNames = (root: ts.Node): PartReads => {
    const reads = new Set<string>();
    let isInside = true;
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        if (!isReference(node)) return;
        if (isImported(node) || (names.has(node.text) && !isLocal(node))) reads.add(node.text);
        else if (!isDeclaredIn(node, root) && !isBuiltIn(node)) isInside = false;
        return;
      }
      if (isErased(node.kind)) return;
      if (isOutside(node)) isInside = false;
      ts.forEachChild(node, visit);
    };
    visit(root);
    return { names: reads, isInside };
  };
  return {
    functions: file.statements.flatMap((statement) =>
      ts.isFunctionDeclaration(statement) && statement.name !== undefined
        ? [statement.name.text]
        : [],
    ),
    parts: parts.flatMap((part): TopLevelPart[] => [
      { name: getTopLevelName(part, file), node: part, isImport: false },
      ...getImportedNames(part).map((name) => ({ name: name.text, node: name, isImport: true })),
    ]),
    isOpen: () =>
      (CODE_TEXT.test(file.text) && isEvaluating(file)) ||
      files.some((other) => !other.isDeclarationFile && isImporting(other, file, checker)),
    readPart: (part) => readNames(part.node),
    readWritten: () => getWritten(file),
    isAlone: files.every((other) => other === file || other.isDeclarationFile),
  };
};

export const findStateReaders = (
  topLevel: TopLevelReads,
  state: ReadonlySet<string>,
): ReadonlySet<string> | undefined => {
  if (topLevel.isOpen()) return undefined;
  const reading = new Set(state);
  const parts = topLevel.parts
    .filter((part) => !part.isImport)
    .map((part) => ({
      name: part.name,
      names: topLevel.readPart(part).names,
      isCalling: isCallingAtLoad(part.node),
    }));
  for (const part of topLevel.parts) {
    if (part.name !== undefined && isLiteralConstant(part.node)) reading.delete(part.name);
  }
  const isReading = (part: (typeof parts)[number]): boolean =>
    part.names.values().some((name) => name !== part.name && reading.has(name));
  let count = 0;
  while (count !== reading.size) {
    count = reading.size;
    for (const part of parts) {
      if (part.name !== undefined && isReading(part)) reading.add(part.name);
    }
  }
  return parts.some((part) => (part.name === undefined || part.isCalling) && isReading(part))
    ? undefined
    : reading;
};

const findClosedParts = (
  topLevel: TopLevelReads,
  roots: readonly string[],
  written: ReadonlySet<string>,
): ClosedParts | undefined => {
  const reached = new Set(roots);
  const held: string[] = [];
  const imported: string[] = [];
  for (const name of reached) {
    if (written.has(name)) return undefined;
    const named = topLevel.parts.filter((part) => part.name === name);
    if (named.length !== 1) return undefined;
    const part = named[0];
    if (part.isImport) {
      imported.push(name);
      continue;
    }
    if (!isCode(part.node)) return undefined;
    const read = topLevel.readPart(part);
    if (!read.isInside) return undefined;
    if (!isLiteralConstant(part.node)) held.push(name);
    for (const readName of read.names) reached.add(readName);
  }
  return {
    held,
    imported,
    names: held.filter((name) => !topLevel.functions.includes(name)),
    functions: held.filter((name) => topLevel.functions.includes(name)),
    script: topLevel.functions,
    isAlone: topLevel.isAlone,
  };
};

export const findClosedChecks = (
  topLevel: TopLevelReads,
  roots: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, ClosedParts> => {
  const checks = new Map<string, ClosedParts>();
  if (roots.size === 0 || topLevel.isOpen()) return checks;
  const written = topLevel.readWritten();
  for (const [name, checkRoots] of roots) {
    const closed = findClosedParts(topLevel, checkRoots, written);
    if (closed !== undefined) checks.set(name, closed);
  }
  return checks;
};
