import ts from "@typescript/typescript6";
import { PROOF_HELPER_CODE } from "../../contracts/helper-code";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isLocalsTypeNode } from "../spec/locals";
import { getTags } from "../spec/tags";
import {
  getOutermostCast,
  getWrittenTarget,
  isInFunction,
  isInWrittenTarget,
  isPrimitiveType,
} from "./read-state";

const REFUSED_NAMES: ReadonlySet<string> = new Set([
  "Function",
  "Proxy",
  "__defineGetter__",
  "__proto__",
  "apply",
  "arguments",
  "bind",
  "call",
  "constructor",
  "create",
  "defineProperties",
  "defineProperty",
  "eval",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "getPrototypeOf",
  "globalThis",
  "prototype",
  "setPrototypeOf",
]);

const REFUSED_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.AsyncKeyword,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.StaticKeyword,
  ts.SyntaxKind.ThisKeyword,
  ts.SyntaxKind.YieldExpression,
]);

const isLanguageNode = (node: ts.Node) =>
  /(?:^|\/)lib\.(?:es|decorators)[\w.]*d\.ts$/.test(node.getSourceFile().fileName);

const isOutsideImport = (node: ts.Node) =>
  ts.isImportDeclaration(node) &&
  !(ts.isStringLiteral(node.moduleSpecifier) && /^(?:\.|tla$)/.test(node.moduleSpecifier.text));

const isHelper = (node: ts.Node) =>
  ts.isFunctionDeclaration(node) && PROOF_HELPER_CODE.includes(node.getText());

const isFunctionLiteral = (node: ts.Node) =>
  ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node);

const isObjectLiteral = (node: ts.Node) =>
  ts.isObjectLiteralExpression(node) ||
  ts.isArrayLiteralExpression(node) ||
  ts.isRegularExpressionLiteral(node);

const getValue = (declaration: ts.Declaration) =>
  ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined
    ? skipCasts(declaration.initializer)
    : declaration;

/** Whether a call can't change an object that its caller passes in: the code only reads it, runs none of its own code as it does, and keeps no object from one call to the next. */
export const isClosedToCallers = (
  checker: ts.TypeChecker,
  files: readonly ts.SourceFile[],
): boolean => {
  const isPrimitive = (node: ts.Node) => isPrimitiveType(checker.getTypeAtLocation(node));

  const isOnlyRead = (reference: ts.Node): boolean => {
    if (isPrimitive(reference)) return !isInWrittenTarget(reference);
    const used = getOutermostCast(reference);
    return (
      ts.isPropertyAccessExpression(used.parent) &&
      used.parent.expression === used &&
      isOnlyRead(used.parent)
    );
  };

  const isReadOnly = (
    declaration: ts.ParameterDeclaration | ts.VariableDeclaration,
    scopes: readonly ts.Node[],
  ) => {
    const name = declaration.name;
    if (!ts.isIdentifier(name)) return false;
    const isKept = (node: ts.Node): boolean =>
      isLocalsTypeNode(node) ||
      isHelper(node) ||
      (ts.isIdentifier(node) &&
      node !== name &&
      node.text === name.text &&
      getValueSymbol(checker, node)?.valueDeclaration === declaration
        ? isPrimitive(name) || isOnlyRead(node)
        : ts.forEachChild(node, (inner) => !isKept(inner)) !== true);
    return scopes.every(isKept);
  };

  const isClosedDeclaration = (declaration: ts.Declaration) => {
    if (isHelper(declaration) || isPrimitive(declaration) || getTags(declaration).has("contract")) {
      return true;
    }
    const value = getValue(declaration);
    return (
      ts.isInterfaceDeclaration(value) ||
      ts.isTypeAliasDeclaration(value) ||
      (isFunctionLiteral(value) &&
        value.parameters.every((parameter) => isReadOnly(parameter, [value])))
    );
  };

  const isClosedExport = (exported: ts.Symbol) => {
    const isAlias = (exported.flags & ts.SymbolFlags.Alias) !== 0;
    const symbol = isAlias ? checker.getAliasedSymbol(exported) : exported;
    return symbol.declarations?.every(isClosedDeclaration) === true;
  };

  const isNewObject = (node: ts.Node) => {
    const value = skipCasts(node);
    if (isObjectLiteral(value)) return true;
    const declaration = ts.isIdentifier(value)
      ? getValueSymbol(checker, value)?.valueDeclaration
      : undefined;
    return (
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
      isObjectLiteral(getValue(declaration))
    );
  };

  const isWriteToNewObject = (target: ts.Node) =>
    (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) &&
    isNewObject(target.expression);

  const isWriterOfNewObject = (writer: ts.Node) =>
    ts.isPropertyAccessExpression(writer) &&
    (writer.name.text === "assign" || writer.name.text === "set") &&
    ts.isCallExpression(writer.parent) &&
    writer.parent.expression === writer &&
    writer.parent.arguments.slice(0, 1).some(isNewObject);

  const isKnownKey = (key: ts.Expression) =>
    ts.isStringLiteralLike(key) ||
    (checker.getTypeAtLocation(key).flags &
      (ts.TypeFlags.NumberLike | ts.TypeFlags.ESSymbolLike)) !==
      0;

  const isClosedName = (node: ts.Identifier | ts.StringLiteralLike) => {
    if (REFUSED_NAMES.has(node.text)) return false;
    if (node.text === "Reflect" || node.text === "assign") return isWriterOfNewObject(node.parent);
    if (!ts.isIdentifier(node)) return true;
    const declared = getValueSymbol(checker, node)?.declarations ?? [];
    return declared.every((one) => !one.getSourceFile().isDeclarationFile || isLanguageNode(one));
  };

  const isClosedNode = (node: ts.Node) => {
    if (REFUSED_KINDS.has(node.kind) || isOutsideImport(node)) return false;
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return isClosedName(node);
    if (ts.isElementAccessExpression(node)) return isKnownKey(node.argumentExpression);
    if (ts.isComputedPropertyName(node)) return isKnownKey(node.expression);
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      return ts.isVariableDeclarationList(node.initializer);
    }
    return (
      !ts.isVariableDeclaration(node) ||
      isInFunction(node) ||
      isPrimitive(node) ||
      isFunctionLiteral(getValue(node)) ||
      isReadOnly(node, files)
    );
  };

  const isClosedCode = (node: ts.Node): boolean => {
    if (isLocalsTypeNode(node) || isHelper(node)) return true;
    const target = getWrittenTarget(node);
    return (
      (target === undefined || ts.isIdentifier(target) || isWriteToNewObject(target)) &&
      isClosedNode(node) &&
      ts.forEachChild(node, (inner) => !isClosedCode(inner)) !== true
    );
  };

  return files.every((file) => {
    const module = checker.getSymbolAtLocation(file);
    return (
      module !== undefined &&
      checker.getExportsOfModule(module).every(isClosedExport) &&
      isClosedCode(file)
    );
  });
};
