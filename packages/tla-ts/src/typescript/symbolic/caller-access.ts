import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isLocalsTypeNode } from "../spec/locals";
import { getTags } from "../spec/tags";
import { getOutermostCast, isHelper, isInWrittenTarget, isPrimitiveType } from "./read-state";

const CODE_NAMES: ReadonlySet<string> = new Set([
  "Function",
  "arguments",
  "constructor",
  "eval",
  "globalThis",
]);

/** Functions and modules of the host that run no code but what they're given. */
const HOST_NAMES: ReadonlySet<string> = new Set([
  "AbortController",
  "Buffer",
  "Headers",
  "TextDecoder",
  "TextEncoder",
  "URL",
  "URLSearchParams",
  "atob",
  "btoa",
  "crypto",
  "performance",
  "structuredClone",
]);

const HOST_MODULES: ReadonlySet<string> = new Set([
  "node:assert",
  "node:buffer",
  "node:crypto",
  "node:fs",
  "node:os",
  "node:path",
  "node:url",
  "node:util",
  "node:zlib",
]);

const isLanguageNode = (node: ts.Node) =>
  /(?:^|\/)lib\.(?:es|decorators)[\w.]*d\.ts$/.test(node.getSourceFile().fileName);

/** Whether no object or function of a caller can reach the program's code, which then can't change one or run one. */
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

  const isReadOnly = (parameter: ts.ParameterDeclaration) => {
    const name = parameter.name;
    if (!ts.isIdentifier(name)) return false;
    const isKept = (node: ts.Node): boolean =>
      isLocalsTypeNode(node) ||
      (ts.isIdentifier(node) &&
      node !== name &&
      node.text === name.text &&
      getValueSymbol(checker, node)?.valueDeclaration === parameter
        ? isPrimitive(name) || isOnlyRead(node)
        : ts.forEachChild(node, (inner) => !isKept(inner)) !== true);
    return isKept(parameter.parent);
  };

  const isClosedExport = (exported: ts.Symbol) => {
    const declaration = exported.valueDeclaration;
    if (declaration === undefined) return (exported.flags & ts.SymbolFlags.Value) === 0;
    if (isHelper(declaration) || isPrimitive(declaration) || getTags(declaration).has("contract")) {
      return true;
    }
    const value =
      ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined
        ? skipCasts(declaration.initializer)
        : declaration;
    return (
      (ts.isArrowFunction(value) ||
        ts.isFunctionExpression(value) ||
        ts.isFunctionDeclaration(value)) &&
      value.parameters.every(isReadOnly)
    );
  };

  const isImported = (node: ts.Identifier) =>
    ((checker.getSymbolAtLocation(node)?.flags ?? 0) & ts.SymbolFlags.Alias) !== 0;

  const isPlainCode = (node: ts.Node): boolean => {
    if (isLocalsTypeNode(node) || isHelper(node)) return true;
    if (ts.isImportDeclaration(node)) {
      const specifier = ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : "";
      return (
        /^(?:\.|tla$)/.test(specifier) || HOST_MODULES.has(specifier.replace(/^(?!node:)/, "node:"))
      );
    }
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && CODE_NAMES.has(node.text)) {
      return false;
    }
    if (
      ts.isIdentifier(node) &&
      !HOST_NAMES.has(node.text) &&
      !isImported(node) &&
      !ts.isPropertyAccessExpression(node.parent)
    ) {
      const declared = getValueSymbol(checker, node)?.declarations ?? [];
      if (
        declared.some((one) => one.getSourceFile().isDeclarationFile) &&
        !declared.some(isLanguageNode)
      ) {
        return false;
      }
    }
    return ts.forEachChild(node, (inner) => !isPlainCode(inner)) !== true;
  };

  return files.every((file) => {
    const module = checker.getSymbolAtLocation(file);
    return (
      module !== undefined &&
      checker.getExportsOfModule(module).every(isClosedExport) &&
      isPlainCode(file)
    );
  });
};
