import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isReference } from "./locals";

const KEYED_CALLS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["Object", new Set(["hasOwn"])],
  ["Reflect", new Set(["has", "get", "deleteProperty"])],
]);

const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

const EVERY_KEY = "globalThis[*]";
const IMPORTED_KEY = /^globalThis\[(\S+) (\S+)\]$/;

export interface ImportedKey {
  specifier: string;
  name: string;
}

export interface ModuleKey {
  module: string;
  name: string;
}

export interface GlobalUse {
  identifiers: ReadonlySet<string>;
  words: ReadonlySet<string>;
}

const isGlobalObjectName = (name: string) => name === "globalThis" || name === "global";

const isWrapper = (
  node: ts.Node,
): node is
  | ts.ParenthesizedExpression
  | ts.AsExpression
  | ts.TypeAssertion
  | ts.NonNullExpression
  | ts.SatisfiesExpression =>
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isTypeAssertionExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isSatisfiesExpression(node);

const getLiteral = (node: ts.Expression) => {
  const inner = skipCasts(node);
  return ts.isStringLiteralLike(inner) || ts.isNumericLiteral(inner) ? inner.text : undefined;
};

interface ConstantStringOptions {
  isExported: boolean;
}

export const getConstantString = (
  file: ts.SourceFile,
  name: string,
  options: ConstantStringOptions,
) => {
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if ((statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    if (
      options.isExported &&
      statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) !==
        true
    ) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== name) continue;
      return declaration.initializer === undefined
        ? undefined
        : getLiteral(declaration.initializer);
    }
  }
  return undefined;
};

const getDeclarations = (file: ts.SourceFile, name: string) => {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isIdentifier(node) &&
      node.text === name &&
      (ts.isVariableDeclaration(node.parent) ||
        ts.isBindingElement(node.parent) ||
        ts.isParameter(node.parent) ||
        ts.isFunctionDeclaration(node.parent) ||
        ts.isFunctionExpression(node.parent) ||
        ts.isClassLike(node.parent) ||
        ts.isImportClause(node.parent) ||
        ts.isNamespaceImport(node.parent) ||
        ts.isImportSpecifier(node.parent)) &&
      node.parent.name === node
    ) {
      found.push(node.parent);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
};

const getDeclarationScope = (declaration: ts.Node): ts.Node => {
  if (ts.isFunctionExpression(declaration) || ts.isClassExpression(declaration)) return declaration;
  let scope = declaration.parent;
  while (
    ts.isBindingElement(scope) ||
    ts.isObjectBindingPattern(scope) ||
    ts.isArrayBindingPattern(scope) ||
    ts.isParameter(scope) ||
    ts.isVariableDeclaration(scope) ||
    ts.isVariableDeclarationList(scope) ||
    ts.isVariableStatement(scope) ||
    ts.isImportClause(scope) ||
    ts.isNamedImports(scope) ||
    ts.isImportDeclaration(scope)
  ) {
    scope = scope.parent;
  }
  return scope;
};

export const isGlobalObject = (node: ts.Identifier) => {
  if (!isGlobalObjectName(node.text) || !isReference(node)) return false;
  const scopes = new Set(
    getDeclarations(node.getSourceFile(), node.text).map((declaration) =>
      getDeclarationScope(declaration),
    ),
  );
  if (scopes.size === 0) return true;
  for (let scope: ts.Node = node; scope !== undefined; scope = scope.parent) {
    if (scopes.has(scope)) return false;
  }
  return true;
};

const getImportedKey = (file: ts.SourceFile, local: string, member: string | undefined) => {
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    const specifier = statement.moduleSpecifier.text;
    const bindings = statement.importClause?.namedBindings;
    if (bindings === undefined) continue;
    if (ts.isNamespaceImport(bindings)) {
      if (bindings.name.text === local && member !== undefined) return { specifier, name: member };
      continue;
    }
    const found = bindings.elements.find((element) => element.name.text === local);
    if (found !== undefined && member === undefined) {
      return { specifier, name: (found.propertyName ?? found.name).text };
    }
  }
  return undefined;
};

const readKey = (node: ts.Expression): boolean | ImportedKey => {
  if (getLiteral(node) !== undefined) return true;
  const key = skipCasts(node);
  const isMember = ts.isPropertyAccessExpression(key) && ts.isIdentifier(key.expression);
  const local = isMember ? key.expression : key;
  if (!ts.isIdentifier(local)) return false;
  const file = key.getSourceFile();
  if (getDeclarations(file, local.text).length !== 1) return false;
  if (!isMember && getConstantString(file, local.text, { isExported: false }) !== undefined)
    return true;
  return getImportedKey(file, local.text, isMember ? key.name.text : undefined) ?? false;
};

const isKeyedPattern = (name: ts.BindingName) =>
  ts.isObjectBindingPattern(name) &&
  name.elements.every((element) => {
    if (element.dotDotDotToken !== undefined) return false;
    const key = element.propertyName ?? element.name;
    return (ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && !isGlobalObjectName(key.text);
  });

export const readGlobalObject = (
  expression: ts.Expression,
  isHostName: (name: string) => boolean,
): boolean | ImportedKey => {
  let current = expression;
  for (;;) {
    let node: ts.Node = current;
    while (isWrapper(node.parent)) node = node.parent;
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) {
      if (parent.expression !== node) return false;
      const name = ts.isPropertyAccessExpression(parent)
        ? parent.name.text
        : getLiteral(parent.argumentExpression);
      if (name !== undefined && isGlobalObjectName(name)) {
        current = parent;
        continue;
      }
      let member: ts.Node = parent;
      while (isWrapper(member.parent)) member = member.parent;
      const isCalled =
        (ts.isCallExpression(member.parent) && member.parent.expression === member) ||
        (ts.isTaggedTemplateExpression(member.parent) && member.parent.tag === member);
      if (isCalled) return name !== undefined && isHostName(name);
      return ts.isPropertyAccessExpression(parent) ? true : readKey(parent.argumentExpression);
    }
    if (ts.isBinaryExpression(parent)) {
      const operator = parent.operatorToken.kind;
      if (operator === ts.SyntaxKind.InKeyword)
        return parent.right === node && readKey(parent.left);
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return parent.left === node;
      return COMPARISONS.has(operator);
    }
    if (ts.isVariableDeclaration(parent)) return isKeyedPattern(parent.name);
    if (ts.isCallExpression(parent)) {
      const callee = parent.expression;
      return (
        parent.arguments[0] === node &&
        parent.arguments.length === 2 &&
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        KEYED_CALLS.get(callee.expression.text)?.has(callee.name.text) === true &&
        readKey(parent.arguments[1])
      );
    }
    return (
      ts.isTypeOfExpression(parent) ||
      ts.isExpressionStatement(parent) ||
      (ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken)
    );
  }
};

export const getGlobalKeyWord = (key: ModuleKey | undefined) =>
  key === undefined ? EVERY_KEY : `globalThis[${key.module} ${key.name}]`;

export const isReadingAnyGlobal = (use: GlobalUse, isConstantKey: (key: ModuleKey) => boolean) => {
  if (use.words.has(EVERY_KEY)) return true;
  if (!use.identifiers.has("globalThis") && !use.identifiers.has("global")) return false;
  for (const word of use.words) {
    const found = IMPORTED_KEY.exec(word);
    if (found !== null && !isConstantKey({ module: found[1], name: found[2] })) return true;
  }
  return false;
};

export const isNamingGlobal = (use: GlobalUse, name: string) =>
  use.identifiers.has(name) ||
  ((use.identifiers.has("globalThis") || use.identifiers.has("global")) && use.words.has(name));

export const getFileGlobalUse = (
  file: ts.SourceFile,
  isHostName: (name: string) => boolean,
): GlobalUse => {
  const identifiers = new Set<string>();
  const words = new Set<string>();
  const visit = (node: ts.Node, options: { isType: boolean }): void => {
    if (ts.isIdentifier(node)) {
      identifiers.add(node.text);
      words.add(node.text);
      if (!options.isType && isGlobalObject(node) && readGlobalObject(node, isHostName) !== true) {
        words.add(EVERY_KEY);
      }
    }
    if (!options.isType && ts.isStringLiteralLike(node)) words.add(node.text);
    ts.forEachChild(node, (child) =>
      visit(child, {
        isType:
          options.isType || (ts.isTypeNode(child) && !ts.isExpressionWithTypeArguments(child)),
      }),
    );
  };
  visit(file, { isType: false });
  return { identifiers, words };
};
