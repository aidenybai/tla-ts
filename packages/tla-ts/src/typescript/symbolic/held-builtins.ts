import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isLocalsTypeNode } from "../spec/locals";
import { getBase, isReturningOther } from "./known-effects";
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

const HARMLESS_PROCESS_READS = new Set([
  "arch",
  "cpuUsage",
  "cwd",
  "getBuiltinModule",
  "hrtime",
  "memoryUsage",
  "nextTick",
  "pid",
  "platform",
  "ppid",
  "uptime",
  "version",
]);

const HELD_KINDS = ts.TypeFlags.Object | ts.TypeFlags.Any | ts.TypeFlags.Unknown;

const PROCESS_TABLES = new Set(["env", "release", "versions"]);

const PRIMITIVE_NAMES = new Set(["Infinity", "NaN", "undefined"]);

const getText = (name: ts.PropertyName) => {
  if (!ts.isComputedPropertyName(name)) return name.text;
  const key = skipCasts(name.expression);
  if (ts.isPropertyAccessExpression(key)) return key.name.text;
  return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : "";
};

const isTypeOnly = (node: ts.Node) =>
  isLocalsTypeNode(node) ||
  ts.isTypeParameterDeclaration(node) ||
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node);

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
    ts.isPropertyDeclaration(node) ||
    (ts.isParameter(node) && ts.isParameterPropertyDeclaration(node, node.parent)) ||
    ts.forEachChild(node, isWritingThis) === true
  );
};

const getKeyText = (node: ts.PropertyAccessExpression | ts.ElementAccessExpression) =>
  ts.isPropertyAccessExpression(node)
    ? node.name.text
    : ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : undefined;

const getClass = (node: ts.Expression, checker: ts.TypeChecker) => {
  const declaration = getValueSymbol(checker, node)?.valueDeclaration;
  if (declaration === undefined || ts.isClassDeclaration(declaration)) return declaration;
  const value =
    ts.isVariableDeclaration(declaration) &&
    declaration.initializer !== undefined &&
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0
      ? skipCasts(declaration.initializer)
      : undefined;
  return value !== undefined && ts.isClassExpression(value) ? value : undefined;
};

const isAboveOther = (node: ts.ClassLikeDeclaration, checker: ts.TypeChecker) => {
  const seen = new Set<ts.Node>();
  for (let base = getBase(node); base !== undefined;) {
    if (ts.isIdentifier(base) && !isOfProgram(base, checker)) {
      return typeof Reflect.get(globalThis, base.text) !== "function";
    }
    const above = ts.isIdentifier(base) ? getClass(base, checker) : undefined;
    if (above === undefined || !ts.isClassLike(above) || seen.has(above)) return true;
    if (isReturningOther(above)) return true;
    seen.add(above);
    base = getBase(above);
  }
  return false;
};

const listWritingMethods = (files: readonly ts.SourceFile[]) => {
  const names = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isMethodDeclaration(node) && ts.isClassLike(node.parent) && isWritingThis(node)) {
      names.add(getText(node.name));
    }
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);
  return names;
};

const isName = (node: ts.Node) =>
  ts.isMemberName(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node);

const isTakingMember = (name: ts.Node) => {
  const key =
    ts.isPropertyAccessExpression(name.parent) &&
    ts.isIdentifier(name.parent.expression) &&
    name.parent.expression.text === "Symbol"
      ? name.parent
      : name;
  const holder = key.parent;
  if (ts.isComputedPropertyName(holder) || ts.isMethodDeclaration(holder)) return false;
  return !(
    (ts.isPropertyAccessExpression(holder) || ts.isElementAccessExpression(holder)) &&
    isCallee(getOutermostCast(holder))
  );
};

const isHarmlessModule = (name: ts.Expression | undefined) =>
  name !== undefined &&
  ts.isStringLiteralLike(name) &&
  HARMLESS_MODULES.has(name.text.replace(/^node:/, ""));

const isInherited = (key: string) => key in Function.prototype && key !== "name";

const isHarmlessMember = (
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  name: string,
  checker: ts.TypeChecker,
) => {
  const key = getKeyText(node);
  const member = getOutermostCast(node);
  if (key === undefined) return false;
  if (name === "process") {
    if (key === "getBuiltinModule") {
      return (
        isCallee(member) &&
        ts.isCallExpression(member.parent) &&
        isHarmlessModule(member.parent.arguments[0])
      );
    }
    return HARMLESS_PROCESS_READS.has(key) || (PROCESS_TABLES.has(key) && isMemberRead(member));
  }
  const host: unknown = Reflect.get(globalThis, name);
  const isKnown =
    host !== globalThis &&
    (typeof host === "function" || (typeof host === "object" && host !== null)) &&
    key in host &&
    !isInherited(key);
  if (!isKnown) return false;
  if (isOnlyRead(member) || isMemberRead(member)) return true;
  const type = checker.getTypeAtLocation(node);
  return type.getCallSignatures().length > 0 || (type.flags & HELD_KINDS) === 0;
};

/** Whether this program may change one of JavaScript's own objects without a sign that `isWritingBuiltins` knows. It accepts only the uses that can't. */
export const isReachingBuiltins = (files: readonly ts.SourceFile[], checker: ts.TypeChecker) => {
  const writers = listWritingMethods(files);

  const isImportingOther = (node: ts.ImportDeclaration | ts.ExportDeclaration) => {
    const specifier = node.moduleSpecifier;
    if (specifier === undefined || !ts.isStringLiteral(specifier) || specifier.text === "tla") {
      return false;
    }
    const source = checker.getSymbolAtLocation(specifier)?.valueDeclaration;
    return !specifier.text.startsWith(".") || source?.getSourceFile().isDeclarationFile !== false;
  };

  const isHeld = (node: ts.Identifier) => {
    const value = getOutermostCast(node);
    if (isOnlyRead(value)) return false;
    const read = value.parent;
    return !(
      (ts.isPropertyAccessExpression(read) || ts.isElementAccessExpression(read)) &&
      read.expression === value &&
      isHarmlessMember(read, node.text, checker)
    );
  };

  const visit = (node: ts.Node): boolean => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return isImportingOther(node);
    if (isTypeOnly(node) || isHelper(node)) return false;
    if (node.kind === ts.SyntaxKind.ImportKeyword) return true;
    if (ts.isClassLike(node) && node.members.some(isWritingThis) && isAboveOther(node, checker)) {
      return true;
    }
    if (isName(node) && writers.has(node.text) && isTakingMember(node)) return true;
    if (!ts.isIdentifier(node)) return ts.forEachChild(node, visit) === true;
    return (
      !PRIMITIVE_NAMES.has(node.text) &&
      !isNamingOnly(node) &&
      node.text !== "arguments" &&
      isHeld(node) &&
      !isOfProgram(node, checker)
    );
  };
  return files.some(visit);
};
