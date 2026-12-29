import ts from "@typescript/typescript6";
import { getValueSymbol, isAssignment, isUpdate } from "../../contracts/subject";
import { isPrimitiveType } from "../proof-domains";
import { isLibraryNode } from "./class-members";

export const HELPER_PREFIX = "$tla";

const OPAQUE_NAMES = new Set(["Function", "Object", "Reflect", "apply", "bind", "call", "eval"]);

export const getWrittenTarget = (node: ts.Node) => {
  if (ts.isDeleteExpression(node)) return node.expression;
  if (isUpdate(node)) return node.operand;
  return isAssignment(node) ? node.left : undefined;
};

const isHelper = (node: ts.Node) =>
  (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) &&
  node.name !== undefined &&
  ts.isIdentifier(node.name) &&
  node.name.text.startsWith(HELPER_PREFIX);

const isPackageImport = (node: ts.Node) =>
  (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
  node.moduleSpecifier !== undefined &&
  ts.isStringLiteral(node.moduleSpecifier) &&
  node.moduleSpecifier.text !== "tla" &&
  !node.moduleSpecifier.text.startsWith(".");

const isReturningConstructor = (node: ts.Node) =>
  ts.isReturnStatement(node) &&
  node.expression !== undefined &&
  ts.findAncestor(node, ts.isFunctionLike)?.kind === ts.SyntaxKind.Constructor;

/** Whether a library call picks the `this` of the function that it takes. */
const isSettingThis = (checker: ts.TypeChecker, node: ts.Node) => {
  if (!ts.isCallExpression(node)) return false;
  const isSpread = node.arguments.some(ts.isSpreadElement);
  if (node.arguments.length < 2 && !isSpread) return false;
  const declaration = checker.getResolvedSignature(node)?.getDeclaration();
  if (declaration === undefined) return true;
  return (
    isLibraryNode(declaration) &&
    (isSpread ||
      declaration.parameters.slice(0, node.arguments.length).some(
        (parameter) =>
          parameter.name.getText() === "thisArg" ||
          checker
            .getNonNullableType(checker.getTypeAtLocation(parameter))
            .getCallSignatures()
            .some((signature) =>
              signature
                .getDeclaration()
                .parameters.some((inner) => inner.name.getText() === "this"),
            ),
      ))
  );
};

const isPlainObject = (checker: ts.TypeChecker, node: ts.Expression) =>
  ts.isObjectLiteralExpression(node) &&
  node.properties.every(
    (property) =>
      ts.isPropertyAssignment(property) &&
      ts.isIdentifier(property.name) &&
      property.name.text !== "__proto__" &&
      isPrimitiveType(checker.getTypeAtLocation(property.initializer)),
  );

const isWrittenInPattern = (node: ts.Node): boolean => {
  const parent = node.parent;
  if (getWrittenTarget(parent) === node) return true;
  if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
    return parent.initializer === node;
  }
  return (
    (ts.isArrayLiteralExpression(parent) ||
      ts.isObjectLiteralExpression(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isSpreadElement(parent) ||
      ts.isSpreadAssignment(parent) ||
      ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isNonNullExpression(parent)) &&
    isWrittenInPattern(parent)
  );
};

/** Whether this name is only the object of a read of one field, as in `limits.max`. */
const isFieldRead = (node: ts.Identifier) => {
  const use =
    ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node;
  const access = use.parent;
  return (
    ts.isPropertyAccessExpression(access) &&
    access.expression === use &&
    !(ts.isCallExpression(access.parent) && access.parent.expression === access) &&
    !isWrittenInPattern(access)
  );
};

const isDeclared = (node: ts.Identifier) =>
  (ts.isVariableDeclaration(node.parent) && node.parent.name === node) ||
  ts.isImportSpecifier(node.parent) ||
  ts.isExportSpecifier(node.parent);

/** Tells which const objects of plain values no code of the program can change. */
export const createConstants = (checker: ts.TypeChecker, files: readonly ts.SourceFile[]) => {
  const escaped = new Set<ts.Symbol>();
  const written = new Set<string>();
  let isReachedByName = false;
  let isOpaque = false;

  const visitName = (node: ts.Identifier) => {
    if (OPAQUE_NAMES.has(node.text)) isOpaque = true;
    if (isDeclared(node)) return;
    const symbol = getValueSymbol(checker, node);
    if (symbol === undefined) return;
    if (!isFieldRead(node)) escaped.add(symbol);
    if (
      symbol.declarations?.some(ts.isSourceFile) === true &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node) &&
      !ts.isNamespaceImport(node.parent)
    ) {
      isReachedByName = true;
    }
  };

  const visit = (node: ts.Node) => {
    if ((ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) || isHelper(node)) return;
    if (node.kind === ts.SyntaxKind.ImportKeyword) isReachedByName = true;
    if (isPackageImport(node) || isReturningConstructor(node) || isSettingThis(checker, node)) {
      isOpaque = true;
    }
    if (ts.isPropertyDeclaration(node)) written.add(node.name.getText());
    if (ts.isPropertyAccessExpression(node) && isWrittenInPattern(node)) {
      written.add(node.name.text);
    }
    if (ts.isElementAccessExpression(node) && isWrittenInPattern(node)) isOpaque = true;
    if (ts.isIdentifier(node)) visitName(node);
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);

  return {
    isFixed: (declaration: ts.Declaration) => {
      if (
        !ts.isVariableDeclaration(declaration) ||
        (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) === 0 ||
        declaration.initializer === undefined ||
        !isPlainObject(checker, declaration.initializer)
      ) {
        return false;
      }
      const symbol = checker.getSymbolAtLocation(declaration.name);
      if (symbol === undefined) return false;
      return (
        (!isReachedByName && !escaped.has(symbol)) ||
        (!isOpaque &&
          checker
            .getTypeAtLocation(declaration)
            .getProperties()
            .every((property) => !written.has(property.name)))
      );
    },
  };
};

export type Constants = ReturnType<typeof createConstants>;
