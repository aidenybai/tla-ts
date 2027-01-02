import ts from "@typescript/typescript6";
import type { ProgramFile } from "./specialize";

const getMemberName = (node: ts.Node): string | undefined => {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (!ts.isIdentifier(node)) return undefined;
  const parent = node.parent;
  return (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    ts.isJsxAttribute(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isShorthandPropertyAssignment(parent) ||
    ts.isMethodDeclaration(parent) ||
    ts.isBindingElement(parent)
    ? node.text
    : undefined;
};

export const isOwnFile = (file: ts.SourceFile) =>
  !file.isDeclarationFile && !file.fileName.includes("/node_modules/");

export const findMemberNames = (nodes: readonly ts.Node[], names: readonly string[]): string[] => {
  const found = new Set<string>();
  const pending = [...nodes];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const name = getMemberName(node);
    if (name !== undefined && names.includes(name)) found.add(name);
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return [...found];
};

const isTested = (node: ts.Node): boolean => {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (ts.isParenthesizedExpression(parent)) {
      current = parent;
      continue;
    }
    if (ts.isPrefixUnaryExpression(parent))
      return parent.operator === ts.SyntaxKind.ExclamationToken;
    if (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent))
      return parent.expression === current;
    if (ts.isForStatement(parent) || ts.isConditionalExpression(parent))
      return parent.condition === current;
    if (!ts.isBinaryExpression(parent)) return ts.isTypeOfExpression(parent);
    const operator = parent.operatorToken.kind;
    if (
      operator === ts.SyntaxKind.AmpersandAmpersandToken ||
      operator === ts.SyntaxKind.BarBarToken
    ) {
      if (parent.left === current) return true;
      current = parent;
      continue;
    }
    return (
      (operator === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        operator === ts.SyntaxKind.ExclamationEqualsEqualsToken) &&
      ts.isNumericLiteral(parent.left === current ? parent.right : parent.left)
    );
  }
};

const isTestedIn = (scope: ts.Node, name: string): boolean =>
  ts.forEachChild(
    scope,
    (child) =>
      (ts.isIdentifier(child) && child.text === name && isTested(child)) || isTestedIn(child, name),
  ) ?? false;

const isReadAndTested = (node: ts.Node): boolean => {
  if (ts.isPropertyAccessExpression(node)) {
    if (isTested(node)) return true;
    const parent = node.parent;
    return (
      ts.isVariableDeclaration(parent) &&
      ts.isIdentifier(parent.name) &&
      isTestedIn(
        ts.findAncestor(parent, ts.isFunctionLike) ?? parent.getSourceFile(),
        parent.name.text,
      )
    );
  }
  return (
    ts.isBindingElement(node) &&
    ts.isIdentifier(node.name) &&
    isTestedIn(ts.findAncestor(node, ts.isFunctionLike) ?? node.getSourceFile(), node.name.text)
  );
};

const findTestedNames = (nodes: readonly ts.Node[], names: readonly string[]): string[] => {
  const found = new Set<string>();
  const pending = [...nodes];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    const member = ts.isPropertyAccessExpression(node)
      ? node.name
      : ts.isBindingElement(node)
        ? (node.propertyName ?? node.name)
        : undefined;
    if (
      member !== undefined &&
      ts.isIdentifier(member) &&
      names.includes(member.text) &&
      isReadAndTested(node)
    )
      found.add(member.text);
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return [...found];
};

export const getNamingPackage = (file: ProgramFile, names: readonly string[]) => {
  const name = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file.path)?.[1];
  const text = file.rawText ?? file.sourceFile.text;
  return name !== "react-dom" && names.some((member) => text.includes(member)) ? name : undefined;
};

export interface PackageNames {
  tested: string[];
  packages: ReadonlyMap<string, ReadonlySet<string>>;
}

const getUsedStatements = (file: ProgramFile) => {
  if (file.ensureSourceFile !== undefined) {
    file.sourceFile = file.ensureSourceFile();
    file.ensureSourceFile = undefined;
  }
  return file.prunedStatements ?? file.sourceFile.statements;
};

export const hasClickHandler = (files: readonly ProgramFile[]) =>
  files.some(
    (file) =>
      !file.path.startsWith("tla-ts:") &&
      !file.path.includes("/node_modules/react-dom/") &&
      /[cC]lick/.test(file.rawText ?? file.sourceFile.text) &&
      findMemberNames(getUsedStatements(file), ["click", "onClick", "onClickCapture"]).length > 0,
  );

export const findPackageNames = (
  files: readonly ProgramFile[],
  names: readonly string[],
): PackageNames => {
  const tested = new Set<string>();
  const packages = new Map<string, Set<string>>();
  for (const file of files) {
    const name = getNamingPackage(file, names);
    if (name === undefined) continue;
    const nodes = getUsedStatements(file);
    for (const member of findTestedNames(nodes, names)) tested.add(member);
    const members = findMemberNames(nodes, names);
    if (members.length > 0)
      packages.set(name, new Set([...(packages.get(name) ?? []), ...members]));
  }
  return { tested: [...tested], packages };
};
