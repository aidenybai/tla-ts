import { isBuiltin } from "node:module";
import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";
import { isInTarget } from "../same/top-level";
import { isLocalsTypeNode } from "../spec/locals";
import {
  getOutermostCast,
  getWrittenTarget,
  HELPER_PREFIX,
  isConst,
  isFunctionValue,
  isHelper,
  isObjectWrite,
  isPropertyName,
  isStatic,
} from "./read-state";

interface HeldObjectsOptions {
  files: readonly ts.SourceFile[];
  checker: ts.TypeChecker;
  isChannel: (declaration: ts.Declaration) => boolean;
}

const SHARED_NAMES = new Set(["arguments", "globalThis", "module", "require"]);

const getOwner = (node: ts.Node) => ts.findAncestor(node.parent, ts.isFunctionLike);

const isHelperCall = (node: ts.Node) =>
  ts.isCallExpression(node) &&
  ts.isIdentifier(node.expression) &&
  node.expression.text.startsWith(HELPER_PREFIX);

const isFunctionDeclared = (node: ts.Declaration) =>
  ts.isFunctionDeclaration(node) ||
  ts.isClassDeclaration(node) ||
  (ts.isVariableDeclaration(node) && isConst(node) && isFunctionValue(node.initializer));

const getReadEnd = (node: ts.Node): ts.Node => {
  const owner = getOutermostCast(node);
  const parent = owner.parent;
  return (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) &&
    parent.expression === owner
    ? getReadEnd(parent)
    : owner;
};

const isMade = (node: ts.Expression | undefined) => {
  const value = node && skipCasts(node);
  return (
    value !== undefined &&
    (ts.isObjectLiteralExpression(value) ||
      ts.isArrayLiteralExpression(value) ||
      ts.isNewExpression(value))
  );
};

const isUsedAsCode = (node: ts.Node) => {
  const owner = getOutermostCast(node);
  return (
    ts.isCallExpression(owner.parent) ||
    ts.isNewExpression(owner.parent) ||
    ts.isPropertyAssignment(owner.parent) ||
    ts.isShorthandPropertyAssignment(owner.parent)
  );
};

/** Whether an object that this program can change may outlive the call that makes it, or come from its caller. */
export const isHoldingObjects = (options: HeldObjectsOptions) => {
  const checker = options.checker;

  const isPrimitive = (node: ts.Node) => isPrimitiveType(checker.getTypeAtLocation(node));

  const isImportedFromNode = (node: ts.Node) =>
    checker.getSymbolAtLocation(node)?.declarations?.some((declaration) => {
      const source = ts.findAncestor(declaration, ts.isImportDeclaration)?.moduleSpecifier;
      return source !== undefined && ts.isStringLiteral(source) && isBuiltin(source.text);
    }) === true;

  const getDeclaration = (node: ts.Node) => getValueSymbol(checker, node)?.valueDeclaration;

  const isHeldByModule = (declaration: ts.VariableDeclaration) =>
    getOwner(declaration) === undefined &&
    !(
      isConst(declaration) &&
      ts.isIdentifier(declaration.name) &&
      (isFunctionDeclared(declaration) ||
        isPrimitive(declaration.name) ||
        options.isChannel(declaration))
    );

  const isWritingOwn = (node: ts.Node) => {
    const target = getWrittenTarget(node);
    if (target === undefined || !ts.isExpression(target)) return false;
    const written = skipCasts(target);
    if (!ts.isPropertyAccessExpression(written) && !ts.isElementAccessExpression(written)) {
      return false;
    }
    const root = skipCasts(written.expression);
    const declaration = ts.isIdentifier(root) ? getDeclaration(root) : undefined;
    return (
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      isConst(declaration) &&
      isMade(declaration.initializer) &&
      getOwner(declaration) === getOwner(node)
    );
  };

  const isNameHeld = (node: ts.Identifier) => {
    if (isPropertyName(node)) return false;
    if (SHARED_NAMES.has(node.text)) return true;
    if (isImportedFromNode(node)) return false;
    const symbol = getValueSymbol(checker, node);
    if (symbol === undefined) return isInTarget(node);
    const declaration = symbol.valueDeclaration;
    if (declaration === undefined) return symbol.name !== "undefined";
    if (declaration.getSourceFile().isDeclarationFile || declaration === node.parent) return false;
    if (isFunctionDeclared(declaration)) return !isUsedAsCode(node);
    const isValue = isPrimitive(node) && isPrimitive(getOutermostCast(node));
    const owner = getOwner(declaration);
    const parameter = ts.findAncestor(declaration, ts.isParameter);
    if (parameter !== undefined && getOwner(parameter.parent) === undefined && !isValue)
      return true;
    if (
      parameter === undefined &&
      !ts.isVariableDeclaration(declaration) &&
      !ts.isBindingElement(declaration)
    ) {
      return true;
    }
    if (owner === undefined || owner === getOwner(node)) return false;
    return isInTarget(node) || !(isValue || isPrimitive(getReadEnd(node)));
  };

  const isHeld = (node: ts.Node): boolean => {
    if (ts.isTypeNode(node) || isLocalsTypeNode(node) || isHelper(node) || isHelperCall(node)) {
      return false;
    }
    if (ts.isImportDeclaration(node)) {
      const name = ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : "";
      return !name.startsWith(".") && !isBuiltin(name);
    }
    if (ts.isIdentifier(node)) return isObjectWrite(node) || isNameHeld(node);
    return (
      node.kind === ts.SyntaxKind.ThisKeyword ||
      node.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isClassElement(node) && isStatic(node)) ||
      ts.isClassStaticBlockDeclaration(node) ||
      (ts.isAsExpression(node) && isPrimitive(node) && !isPrimitive(node.expression)) ||
      (ts.isVariableDeclaration(node) && isHeldByModule(node)) ||
      (isObjectWrite(node) && !isWritingOwn(node)) ||
      ts.forEachChild(node, isHeld) === true
    );
  };

  return options.files.some((file) => ts.forEachChild(file, isHeld) === true);
};
