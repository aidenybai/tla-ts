import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isLocalsTypeNode } from "../spec/locals";
import { getOutermostCast, getWrittenTarget, isHelper, isPropertyName } from "./read-state";

const HARMLESS_MODULES = new Set([
  "assert",
  "async_hooks",
  "buffer",
  "crypto",
  "diagnostics_channel",
  "events",
  "os",
  "path",
  "perf_hooks",
  "querystring",
  "string_decoder",
  "url",
  "util",
  "zlib",
]);

const HOST_LOADERS = new Set([
  "_linkedBinding",
  "binding",
  "captureStackTrace",
  "dlopen",
  "mainModule",
  "module",
  "require",
]);

const PRIMITIVE_NAMES = new Set(["Infinity", "NaN", "undefined"]);

const getText = (name: ts.PropertyName) => (ts.isComputedPropertyName(name) ? "" : name.text);

const isTypeOnly = (node: ts.Node) =>
  isLocalsTypeNode(node) ||
  ts.isTypeParameterDeclaration(node) ||
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  ts.isImportDeclaration(node);

const isDeclaringOnly = (node: ts.Node) =>
  ts.canHaveModifiers(node) &&
  ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword) ===
    true;

const isOfProgram = (node: ts.Identifier, checker: ts.TypeChecker) => {
  const declaration = getValueSymbol(checker, node)?.valueDeclaration;
  return (
    declaration !== undefined &&
    !declaration.getSourceFile().isDeclarationFile &&
    ts.findAncestor(declaration, isDeclaringOnly) === undefined
  );
};

const isNamingOnly = (node: ts.Identifier) =>
  isPropertyName(node) ||
  ("name" in node.parent &&
    node.parent.name === node &&
    !ts.isShorthandPropertyAssignment(node.parent)) ||
  ts.isExportSpecifier(node.parent);

const isCallee = (node: ts.Node) =>
  (ts.isCallExpression(node.parent) || ts.isNewExpression(node.parent)) &&
  node.parent.expression === node;

const isOnlyRead = (node: ts.Node) => {
  const read = node.parent;
  return (
    isCallee(node) ||
    ts.isTypeOfExpression(read) ||
    ts.isExpressionWithTypeArguments(read) ||
    ts.isExpressionStatement(read) ||
    (ts.isBinaryExpression(read) &&
      read.right === node &&
      read.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword)
  );
};

const isMemberRead = (node: ts.Node) =>
  (ts.isPropertyAccessExpression(node.parent) || ts.isElementAccessExpression(node.parent)) &&
  node.parent.expression === node;

const isWritingThis = (node: ts.Node): boolean => {
  const target = getWrittenTarget(node);
  return (
    (target !== undefined &&
      ts.isPropertyAccessExpression(target) &&
      target.expression.kind === ts.SyntaxKind.ThisKeyword) ||
    (ts.isPropertyDeclaration(node) &&
      ts.isClassLike(node.parent) &&
      node.parent.heritageClauses !== undefined) ||
    ts.forEachChild(node, isWritingThis) === true
  );
};

const listWritingMethods = (file: ts.SourceFile) => {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isMethodDeclaration(node) && ts.isClassLike(node.parent) && isWritingThis(node)) {
      names.add(getText(node.name));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return names;
};

const isLoadingOther = (node: ts.CallExpression) => {
  const callee = skipCasts(node.expression);
  if (callee.kind === ts.SyntaxKind.ImportKeyword) return true;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "getBuiltinModule") {
    return false;
  }
  const name = node.arguments[0];
  return (
    name === undefined ||
    !ts.isStringLiteralLike(name) ||
    !HARMLESS_MODULES.has(name.text.replace(/^node:/, ""))
  );
};

/** Whether this code may hold one of JavaScript's own objects as a value, set a name of the global object or load a part of Node that runs text. */
export const isHoldingBuiltin = (file: ts.SourceFile, checker: ts.TypeChecker) => {
  const isSettingThis = isWritingThis(file);
  const writers = listWritingMethods(file);

  const isHeld = (node: ts.Expression): boolean => {
    const value = getOutermostCast(node);
    if (isOnlyRead(value)) return false;
    if (!isMemberRead(value)) return true;
    const member = getOutermostCast(value.parent);
    if (isOnlyRead(member) || isMemberRead(member)) return false;
    const type = checker.getTypeAtLocation(value.parent);
    return isSettingThis && (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Any)) !== 0;
  };

  const visit = (node: ts.Node): boolean => {
    if (isTypeOnly(node) || isHelper(node)) return false;
    if (ts.isCallExpression(node) && isLoadingOther(node)) return true;
    if (ts.isStringLiteralLike(node)) {
      return node.text === "getBuiltinModule" || writers.has(node.text);
    }
    if (!ts.isIdentifier(node)) return ts.forEachChild(node, visit) === true;
    if (HOST_LOADERS.has(node.text)) return true;
    if (writers.has(node.text) && !ts.isMethodDeclaration(node.parent)) {
      return !isCallee(getOutermostCast(node.parent));
    }
    if (node.text === "getBuiltinModule") return !isCallee(getOutermostCast(node.parent));
    return (
      !PRIMITIVE_NAMES.has(node.text) &&
      !isNamingOnly(node) &&
      node.text !== "arguments" &&
      isHeld(node) &&
      !isOfProgram(node, checker)
    );
  };
  return visit(file);
};
