import ts from "@typescript/typescript6";
import { PairSet } from "../pair-map";
import type { CompileOptions } from "../compile";
import { TlaTypeScriptError } from "../errors";
import {
  createJavaScriptFile,
  getDeclaredFormat,
  resolveImport,
  resolveModule,
  resolveRequire,
} from "./common-js";
import { isJavaScriptFile } from "./context";
import { CORE_PRELUDE, OMITTED_MEMBERS } from "./core-prelude";
import { hasNonErasableSyntax } from "./spec/strip-types";
import { LOWERED_TAG_PREFIX } from "../contracts/lowered-tags";
import { mayReadJsDoc } from "./spec/tags";
import { createSingleFileReadDirectory, getHostSystem, type ProgramSystem } from "./system";

const {
  isArrowFunction,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isBreakOrContinueStatement,
  isCallExpression,
  isCallSignatureDeclaration,
  isClassDeclaration,
  isClassLike,
  isConditionalExpression,
  isDecorator,
  isEnumDeclaration,
  isExportAssignment,
  isExportDeclaration,
  isExportSpecifier,
  isExternalModuleReference,
  isForInStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportDeclaration,
  isImportEqualsDeclaration,
  isImportSpecifier,
  isImportTypeNode,
  isInterfaceDeclaration,
  isIntersectionTypeNode,
  isJsxAttribute,
  isJsxElement,
  isJsxFragment,
  isJsxSelfClosingElement,
  isLabeledStatement,
  isLiteralTypeNode,
  isMetaProperty,
  isMethodDeclaration,
  isMethodSignature,
  isModuleDeclaration,
  isNamedExports,
  isNamedImports,
  isNamespaceExport,
  isNamespaceImport,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNumericLiteral,
  isParameter,
  isParenthesizedExpression,
  isParenthesizedTypeNode,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isPropertyDeclaration,
  isPropertySignature,
  isQualifiedName,
  isReturnStatement,
  isSetAccessorDeclaration,
  isShorthandPropertyAssignment,
  isStringLiteral,
  isTypeAliasDeclaration,
  isTypeLiteralNode,
  isTypeParameterDeclaration,
  isTypeOperatorNode,
  isTypeReferenceNode,
  isUnionTypeNode,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
} = ts;

const SK = ts.SyntaxKind;
const NF = ts.NodeFlags;
const forEachChild = ts.forEachChild;

const COMPILER_OPTIONS: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  moduleDetection: ts.ModuleDetectionKind.Force,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
  skipLibCheck: true,
  lib: ["lib.esnext.d.ts"],
  types: [],
};

const JAVASCRIPT_EXTENSIONS = new Set<string>([
  ts.Extension.Js,
  ts.Extension.Jsx,
  ts.Extension.Mjs,
  ts.Extension.Cjs,
]);

const DECLARATION_EXTENSIONS = new Set<string>([
  ts.Extension.Dts,
  ts.Extension.Dmts,
  ts.Extension.Dcts,
]);

interface SourceRedirectingHost {
  useSourceOfProjectReferenceRedirect: () => boolean;
}

const isTypeImport = (literal: ts.StringLiteralLike) => {
  const parent = literal.parent;
  const clause = isImportDeclaration(parent) ? parent.importClause : undefined;
  const bindings = clause?.namedBindings;
  return (
    (isLiteralTypeNode(parent) && isImportTypeNode(parent.parent)) ||
    (isExportDeclaration(parent) && parent.isTypeOnly) ||
    (clause !== undefined &&
      (clause.isTypeOnly ||
        (clause.name === undefined &&
          bindings !== undefined &&
          isNamedImports(bindings) &&
          bindings.elements.length > 0 &&
          bindings.elements.every((element) => element.isTypeOnly))))
  );
};

const JSON_DECLARATIONS = {
  path: "/tla-ts/json.d.ts",
  text: 'declare module "*.json" { const value: any; export = value; }',
};

const FULL_LIBRARY_TEXT = new RegExp(
  `@ts-(?:ignore|expect-error|nocheck)\\b|\\b(?:${OMITTED_MEMBERS.join("|")})\\b`,
);

const FAST_PRELUDE_DISQUALIFIER =
  /\/\/\/\s*<reference\b|\bimport\b|\bexport\b[^;\n]*\bfrom\b|\bdeclare\s+(?:global|module)\b/;

const CORE_PRELUDE_GLOBALS = new Set([
  "Object",
  "Boolean",
  "Number",
  "String",
  "Symbol",
  "Array",
  "Map",
  "Set",
  "Error",
  "Math",
  "JSON",
  "console",
  "undefined",
  "NaN",
  "Infinity",
  "isNaN",
  "isFinite",
  "parseInt",
  "parseFloat",
  "arguments",
  "Promise",
]);

const CORE_PRELUDE_TYPES = new Set([
  "Object",
  "ObjectConstructor",
  "Function",
  "Boolean",
  "BooleanConstructor",
  "Number",
  "NumberConstructor",
  "String",
  "StringConstructor",
  "RegExp",
  "RegExpExecArray",
  "Symbol",
  "SymbolConstructor",
  "BigInt",
  "IArguments",
  "ArrayLike",
  "IteratorYieldResult",
  "IteratorReturnResult",
  "IteratorResult",
  "Iterator",
  "Iterable",
  "IterableIterator",
  "Array",
  "ReadonlyArray",
  "ArrayConstructor",
  "Map",
  "ReadonlyMap",
  "MapConstructor",
  "Set",
  "ReadonlySet",
  "SetConstructor",
  "Promise",
  "PromiseLike",
  "Error",
  "ErrorConstructor",
  "Math",
  "JSON",
  "Console",
  "PropertyKey",
  "Partial",
  "Required",
  "Readonly",
  "Pick",
  "Record",
  "Exclude",
  "Extract",
  "Omit",
  "NonNullable",
  "Parameters",
  "ReturnType",
  "Awaited",
]);

const CORE_PRELUDE_MEMBERS = new Set([
  "keys",
  "values",
  "entries",
  "fromEntries",
  "assign",
  "is",
  "freeze",
  "hasOwn",
  "toString",
  "toFixed",
  "isFinite",
  "isInteger",
  "isNaN",
  "MAX_SAFE_INTEGER",
  "MIN_SAFE_INTEGER",
  "MAX_VALUE",
  "MIN_VALUE",
  "POSITIVE_INFINITY",
  "NEGATIVE_INFINITY",
  "NaN",
  "length",
  "charAt",
  "charCodeAt",
  "slice",
  "substring",
  "indexOf",
  "lastIndexOf",
  "includes",
  "startsWith",
  "endsWith",
  "split",
  "trim",
  "toLowerCase",
  "toUpperCase",
  "replace",
  "replaceAll",
  "repeat",
  "padStart",
  "padEnd",
  "fromCharCode",
  "test",
  "exec",
  "index",
  "input",
  "description",
  "iterator",
  "done",
  "value",
  "next",
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "concat",
  "join",
  "reverse",
  "sort",
  "every",
  "some",
  "forEach",
  "map",
  "filter",
  "reduce",
  "find",
  "findIndex",
  "flatMap",
  "fill",
  "at",
  "isArray",
  "from",
  "size",
  "clear",
  "delete",
  "get",
  "has",
  "set",
  "add",
  "then",
  "name",
  "message",
  "stack",
  "abs",
  "ceil",
  "clz32",
  "floor",
  "imul",
  "max",
  "min",
  "pow",
  "round",
  "sign",
  "sqrt",
  "trunc",
  "parse",
  "stringify",
  "log",
  "error",
  "warn",
]);

const FAST_IMPORT_DISQUALIFIER =
  /\/\/\/\s*<reference\b|\bexport\b[^;\n]*\bfrom\b|\bdeclare\s+(?:global|module)\b|\bimport\s*\(/;

const hasModifierKind = (node: ts.Node, kind: ts.SyntaxKind) => {
  if (!ts.canHaveModifiers(node)) return false;
  const modifiers = ts.getModifiers(node);
  if (modifiers === undefined) return false;
  for (let index = 0; index < modifiers.length; index++) {
    if (modifiers[index].kind === kind) return true;
  }
  return false;
};

const isExplicitlyTypedFunction = (
  node: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression,
) => node.type !== undefined && node.parameters.every((parameter) => parameter.type !== undefined);

const isSafeObjectPropsType = (node: ts.TypeNode): boolean => {
  if (isParenthesizedTypeNode(node)) return isSafeObjectPropsType(node.type);
  if (isTypeLiteralNode(node)) {
    return node.members.every((member) => !isCallSignatureDeclaration(member));
  }
  if (isUnionTypeNode(node) || isIntersectionTypeNode(node)) {
    return node.types.every(
      (member) =>
        member.kind === SK.UndefinedKeyword ||
        (isLiteralTypeNode(member) && member.literal.kind === SK.NullKeyword) ||
        isSafeObjectPropsType(member),
    );
  }
  return false;
};

const isJsxNode = (node: ts.Expression): boolean => {
  const inner = isParenthesizedExpression(node) ? node.expression : node;
  return (
    isJsxElement(inner) ||
    isJsxSelfClosingElement(inner) ||
    isJsxFragment(inner) ||
    (isConditionalExpression(inner) && (isJsxNode(inner.whenTrue) || isJsxNode(inner.whenFalse))) ||
    (isBinaryExpression(inner) &&
      (inner.operatorToken.kind === SK.AmpersandAmpersandToken ||
        inner.operatorToken.kind === SK.BarBarToken ||
        inner.operatorToken.kind === SK.QuestionQuestionToken) &&
      (isJsxNode(inner.left) || isJsxNode(inner.right)))
  );
};

const isSafeReactReturnExpression = (node: ts.Expression): boolean => {
  const inner = isParenthesizedExpression(node) ? node.expression : node;
  if (
    isJsxElement(inner) ||
    isJsxSelfClosingElement(inner) ||
    isJsxFragment(inner) ||
    inner.kind === SK.NullKeyword ||
    inner.kind === SK.TrueKeyword ||
    inner.kind === SK.FalseKeyword ||
    isStringLiteral(inner) ||
    isNoSubstitutionTemplateLiteral(inner) ||
    isNumericLiteral(inner) ||
    (isIdentifier(inner) && inner.text === "undefined")
  ) {
    return true;
  }
  if (isConditionalExpression(inner)) {
    return (
      isSafeReactReturnExpression(inner.whenTrue) && isSafeReactReturnExpression(inner.whenFalse)
    );
  }
  if (
    isBinaryExpression(inner) &&
    (inner.operatorToken.kind === SK.AmpersandAmpersandToken ||
      inner.operatorToken.kind === SK.BarBarToken ||
      inner.operatorToken.kind === SK.QuestionQuestionToken)
  ) {
    return (
      (inner.operatorToken.kind === SK.AmpersandAmpersandToken &&
        isSafeReactReturnExpression(inner.right)) ||
      (isSafeReactReturnExpression(inner.left) && isSafeReactReturnExpression(inner.right))
    );
  }
  return false;
};

const isUnambiguousJsxBody = (body: ts.ConciseBody): boolean => {
  if (!isBlock(body)) return isJsxNode(body) && isSafeReactReturnExpression(body);
  let hasJsx = false;
  let isSafe = true;
  const visit = (node: ts.Node): void => {
    if (!isSafe) return;
    if (isFunctionLike(node) || isClassLike(node)) return;
    if (isReturnStatement(node)) {
      const expression = node.expression;
      if (expression !== undefined) {
        if (!isSafeReactReturnExpression(expression)) {
          isSafe = false;
          return;
        }
        if (isJsxNode(expression)) hasJsx = true;
      }
      return;
    }
    if (node.kind <= SK.LastToken) return;
    forEachChild(node, visit);
  };
  for (const statement of body.statements) visit(statement);
  return isSafe && hasJsx;
};

const isSafeReactComponentFunction = (
  node: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression,
  isTsx: boolean,
): boolean => {
  if (!isTsx || node.type !== undefined) return false;
  if (hasModifierKind(node, SK.AsyncKeyword)) return false;
  if ("asteriskToken" in node && node.asteriskToken !== undefined) return false;
  if (node.parameters.length > 1) return false;
  if (node.parameters.length === 1) {
    const param = node.parameters[0];
    if (param.dotDotDotToken !== undefined || param.type === undefined) return false;
    if (!isSafeObjectPropsType(param.type)) return false;
  }
  return node.body !== undefined && isUnambiguousJsxBody(node.body);
};

const hasCountedMutation = (body: ts.ConciseBody): boolean => {
  let hasMutation = false;
  const visit = (node: ts.Node): void => {
    if (hasMutation || node.kind <= SK.LastToken) return;
    if (
      isForInStatement(node) ||
      ((isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
        (node.operator === SK.PlusPlusToken || node.operator === SK.MinusMinusToken)) ||
      (isBinaryExpression(node) &&
        (node.operatorToken.kind === SK.PlusEqualsToken ||
          node.operatorToken.kind === SK.MinusEqualsToken))
    ) {
      hasMutation = true;
      return;
    }
    forEachChild(node, visit);
  };
  visit(body);
  return hasMutation;
};

const isSymmetricTypeAlias = (statement: ts.TypeAliasDeclaration): boolean =>
  isUnionTypeNode(statement.type) &&
  statement.type.types.length > 0 &&
  statement.type.types.every(
    (member) => isLiteralTypeNode(member) && isStringLiteral(member.literal),
  );

const canUseCorePreludeWithImports = (sourceFile: ts.SourceFile): boolean => {
  if (sourceFile.typeReferenceDirectives.length > 0) return false;
  const isTsx = /\.[jt]sx$/.test(sourceFile.fileName);
  const importedNames = new Set<string>();
  const localDecls = new Set<string>();
  const exportedNames = new Set<string>();
  const exportedNodes: ts.Node[] = [];
  const relaxedExportedNodes: {
    names: string[];
    annotationNodes: ts.Node[];
    node: ts.Node;
    isComponent: boolean;
  }[] = [];
  const typeNodes: ts.Node[] = [];
  const explicitDecls: { names: string[]; annotationNodes: ts.Node[] }[] = [];
  const unannotatedDecls: { names: string[]; node: ts.Node }[] = [];
  let hasSymmetricCandidate = false;
  let hasComponentExport = false;

  for (const statement of sourceFile.statements) {
    if (isImportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier;
      const clause = statement.importClause;
      if (
        !isStringLiteral(specifier) ||
        /^\.\.?\//.test(specifier.text) ||
        specifier.text.endsWith(".json") ||
        clause === undefined ||
        clause.isTypeOnly
      ) {
        return false;
      }
      if (clause.name !== undefined) {
        if (CORE_PRELUDE_GLOBALS.has(clause.name.text)) return false;
        importedNames.add(clause.name.text);
      }
      const bindings = clause.namedBindings;
      if (bindings !== undefined) {
        if (isNamespaceImport(bindings)) {
          if (CORE_PRELUDE_GLOBALS.has(bindings.name.text)) return false;
          importedNames.add(bindings.name.text);
        } else {
          for (const element of bindings.elements) {
            if (element.isTypeOnly) return false;
            if (CORE_PRELUDE_GLOBALS.has(element.name.text)) return false;
            importedNames.add(element.name.text);
          }
        }
      }
      continue;
    }
    if (
      isImportEqualsDeclaration(statement) ||
      isExportAssignment(statement) ||
      isModuleDeclaration(statement) ||
      hasModifierKind(statement, SK.DefaultKeyword)
    ) {
      return false;
    }
    if (isExportDeclaration(statement)) {
      if (
        statement.isTypeOnly ||
        statement.moduleSpecifier !== undefined ||
        statement.exportClause === undefined ||
        !isNamedExports(statement.exportClause)
      ) {
        return false;
      }
      for (const element of statement.exportClause.elements) {
        if (element.isTypeOnly) return false;
        const target = (element.propertyName ?? element.name).text;
        if (importedNames.has(target)) return false;
        exportedNames.add(target);
      }
      continue;
    }
    const isExported = hasModifierKind(statement, SK.ExportKeyword);
    if (
      isTypeAliasDeclaration(statement) ||
      isInterfaceDeclaration(statement) ||
      isEnumDeclaration(statement)
    ) {
      if (isTypeAliasDeclaration(statement) && isSymmetricTypeAlias(statement)) {
        hasSymmetricCandidate = true;
      }
      localDecls.add(statement.name.text);
      typeNodes.push(statement);
      continue;
    }
    if (isFunctionDeclaration(statement)) {
      if (statement.name === undefined || statement.body === undefined) return false;
      const name = statement.name.text;
      localDecls.add(name);
      if (isExported) {
        if (/^use[A-Z0-9]/.test(name)) return false;
        exportedNames.add(name);
        if (
          isExplicitlyTypedFunction(statement) &&
          statement.parameters.length === 0 &&
          !hasCountedMutation(statement.body)
        ) {
          relaxedExportedNodes.push({
            names: [name],
            annotationNodes: statement.type === undefined ? [] : [statement.type],
            node: statement,
            isComponent: false,
          });
        } else if (isSafeReactComponentFunction(statement, isTsx)) {
          hasComponentExport = true;
          const param = statement.parameters[0];
          relaxedExportedNodes.push({
            names: [name],
            annotationNodes:
              param === undefined
                ? []
                : [
                    ...(param.type === undefined ? [] : [param.type]),
                    ...(param.initializer === undefined ? [] : [param.initializer]),
                  ],
            node: statement,
            isComponent: true,
          });
        } else {
          exportedNodes.push(statement);
        }
      } else if (isExplicitlyTypedFunction(statement)) {
        explicitDecls.push({
          names: [name],
          annotationNodes: [
            ...statement.parameters.flatMap((parameter) =>
              parameter.type === undefined ? [] : [parameter.type],
            ),
            ...(statement.type === undefined ? [] : [statement.type]),
          ],
        });
      } else {
        unannotatedDecls.push({ names: [name], node: statement });
      }
      continue;
    }
    if (isVariableStatement(statement)) {
      if (hasModifierKind(statement, SK.DeclareKeyword)) return false;
      for (const declaration of statement.declarationList.declarations) {
        if (!isIdentifier(declaration.name)) return false;
        const name = declaration.name.text;
        localDecls.add(name);
        if (isExported) {
          if (/^use[A-Z0-9]/.test(name)) return false;
          exportedNames.add(name);
          const init = declaration.initializer;
          if (
            declaration.type === undefined &&
            init !== undefined &&
            (isArrowFunction(init) || isFunctionExpression(init)) &&
            isExplicitlyTypedFunction(init) &&
            init.parameters.length === 0 &&
            !hasCountedMutation(init.body)
          ) {
            relaxedExportedNodes.push({
              names: [name],
              annotationNodes: init.type === undefined ? [] : [init.type],
              node: declaration,
              isComponent: false,
            });
          } else if (
            declaration.type === undefined &&
            init !== undefined &&
            (isArrowFunction(init) || isFunctionExpression(init)) &&
            isSafeReactComponentFunction(init, isTsx)
          ) {
            hasComponentExport = true;
            const param = init.parameters[0];
            relaxedExportedNodes.push({
              names: [name],
              annotationNodes:
                param === undefined
                  ? []
                  : [
                      ...(param.type === undefined ? [] : [param.type]),
                      ...(param.initializer === undefined ? [] : [param.initializer]),
                    ],
              node: declaration,
              isComponent: true,
            });
          } else {
            exportedNodes.push(declaration);
          }
        } else if (declaration.type !== undefined) {
          explicitDecls.push({ names: [name], annotationNodes: [declaration.type] });
        } else if (
          declaration.initializer !== undefined &&
          (isArrowFunction(declaration.initializer) ||
            isFunctionExpression(declaration.initializer)) &&
          isExplicitlyTypedFunction(declaration.initializer)
        ) {
          const initializerFunction = declaration.initializer;
          explicitDecls.push({
            names: [name],
            annotationNodes: [
              ...initializerFunction.parameters.flatMap((parameter) =>
                parameter.type === undefined ? [] : [parameter.type],
              ),
              ...(initializerFunction.type === undefined ? [] : [initializerFunction.type]),
            ],
          });
        } else {
          unannotatedDecls.push({ names: [name], node: declaration });
        }
      }
      continue;
    }
    if (isClassDeclaration(statement)) return false;
    unannotatedDecls.push({ names: [], node: statement });
  }

  if (exportedNames.size === 0 || (importedNames.size === 0 && !hasComponentExport)) return false;
  for (const name of exportedNames) {
    if (!localDecls.has(name)) return false;
  }

  const isNodeCovered = (rootNode: ts.Node, forbidden: ReadonlySet<string>): boolean => {
    const innerDecls = new Set<string>(localDecls);
    let isSupported = true;
    const collectInner = (node: ts.Node): void => {
      if (!isSupported) return;
      if (
        isJsxElement(node) ||
        isJsxSelfClosingElement(node) ||
        isJsxFragment(node) ||
        isDecorator(node) ||
        isMetaProperty(node) ||
        isImportTypeNode(node)
      ) {
        isSupported = false;
        return;
      }
      if (isFunctionLike(node) && "asteriskToken" in node && node.asteriskToken !== undefined) {
        isSupported = false;
        return;
      }
      if (isForOfStatement(node) && node.awaitModifier !== undefined) {
        isSupported = false;
        return;
      }
      if (isVariableDeclarationList(node) && (node.flags & NF.Using) !== 0) {
        isSupported = false;
        return;
      }
      if (
        isVariableDeclaration(node) ||
        isParameter(node) ||
        isBindingElement(node) ||
        isFunctionDeclaration(node) ||
        isFunctionExpression(node) ||
        isTypeParameterDeclaration(node) ||
        isPropertySignature(node) ||
        isPropertyAssignment(node) ||
        isShorthandPropertyAssignment(node) ||
        isMethodDeclaration(node) ||
        isMethodSignature(node)
      ) {
        if (node.name !== undefined && isIdentifier(node.name)) innerDecls.add(node.name.text);
      } else if (isLabeledStatement(node)) {
        innerDecls.add(node.label.text);
      }
      forEachChild(node, collectInner);
    };
    collectInner(rootNode);
    if (!isSupported) return false;
    let isCovered = true;
    const check = (node: ts.Node): void => {
      if (!isCovered) return;
      if (isTypeReferenceNode(node)) {
        const typeName = node.typeName;
        if (isQualifiedName(typeName)) {
          isCovered = false;
          return;
        }
        if (
          forbidden.has(typeName.text) ||
          (!innerDecls.has(typeName.text) && !CORE_PRELUDE_TYPES.has(typeName.text))
        ) {
          isCovered = false;
          return;
        }
      } else if (isPropertyAccessExpression(node)) {
        const propName = node.name.text;
        if (!innerDecls.has(propName) && !CORE_PRELUDE_MEMBERS.has(propName)) {
          isCovered = false;
          return;
        }
        check(node.expression);
        return;
      } else if (isIdentifier(node)) {
        const parent = node.parent;
        const isDeclOrLabel =
          (isPropertyAssignment(parent) && parent.name === node) ||
          (isPropertySignature(parent) && parent.name === node) ||
          (isPropertyDeclaration(parent) && parent.name === node) ||
          (isMethodDeclaration(parent) && parent.name === node) ||
          (isMethodSignature(parent) && parent.name === node) ||
          (isGetAccessorDeclaration(parent) && parent.name === node) ||
          (isSetAccessorDeclaration(parent) && parent.name === node) ||
          (isLabeledStatement(parent) && parent.label === node) ||
          (isBreakOrContinueStatement(parent) && parent.label === node) ||
          (isTypeReferenceNode(parent) && parent.typeName === node);
        if (!isDeclOrLabel) {
          if (
            forbidden.has(node.text) ||
            (!innerDecls.has(node.text) && !CORE_PRELUDE_GLOBALS.has(node.text))
          ) {
            isCovered = false;
            return;
          }
        }
      }
      forEachChild(node, check);
    };
    check(rootNode);
    return isCovered;
  };

  const forbidden = new Set<string>(importedNames);
  if (hasSymmetricCandidate) {
    for (const entry of relaxedExportedNodes) exportedNodes.push(entry.node);
  } else {
    for (const entry of relaxedExportedNodes) {
      if (entry.isComponent) {
        for (const name of entry.names) forbidden.add(name);
      }
      explicitDecls.push({ names: entry.names, annotationNodes: entry.annotationNodes });
    }
  }
  let isChanged = true;
  while (isChanged) {
    isChanged = false;
    for (const entry of unannotatedDecls) {
      if (entry.names.length > 0 && forbidden.has(entry.names[0])) continue;
      if (!isNodeCovered(entry.node, forbidden)) {
        if (entry.names.length === 0) return false;
        for (const name of entry.names) {
          if (exportedNames.has(name)) return false;
          if (!forbidden.has(name)) {
            forbidden.add(name);
            isChanged = true;
          }
        }
      }
    }
  }

  for (const node of typeNodes) {
    if (!isNodeCovered(node, forbidden)) return false;
  }
  for (const entry of explicitDecls) {
    for (const node of entry.annotationNodes) {
      if (!isNodeCovered(node, forbidden)) return false;
    }
  }
  for (const node of exportedNodes) {
    if (!isNodeCovered(node, forbidden)) return false;
  }
  for (const entry of unannotatedDecls) {
    if (entry.names.some((name) => exportedNames.has(name))) {
      if (!isNodeCovered(entry.node, forbidden)) return false;
    }
  }
  return true;
};

const isSimplePrimitiveTypeNode = (node: ts.TypeNode | undefined): boolean => {
  if (node === undefined) return false;
  switch (node.kind) {
    case SK.BooleanKeyword:
    case SK.NumberKeyword:
    case SK.StringKeyword:
    case SK.VoidKeyword:
    case SK.UndefinedKeyword:
    case SK.NullKeyword:
    case SK.NeverKeyword:
    case SK.BigIntKeyword:
      return true;
    case SK.LiteralType: {
      const lit = (node as ts.LiteralTypeNode).literal;
      return (
        lit.kind === SK.TrueKeyword ||
        lit.kind === SK.FalseKeyword ||
        lit.kind === SK.NullKeyword ||
        ts.isNumericLiteral(lit) ||
        ts.isStringLiteral(lit) ||
        (ts.isPrefixUnaryExpression(lit) &&
          (lit.operator === SK.MinusToken || lit.operator === SK.PlusToken) &&
          ts.isNumericLiteral(lit.operand))
      );
    }
    case SK.ParenthesizedType:
      return isSimplePrimitiveTypeNode((node as ts.ParenthesizedTypeNode).type);
    case SK.UnionType:
      return (node as ts.UnionTypeNode).types.every(isSimplePrimitiveTypeNode);
    case SK.TupleType:
      return (node as ts.TupleTypeNode).elements.every((el) =>
        ts.isNamedTupleMember(el)
          ? el.dotDotDotToken === undefined &&
            el.questionToken === undefined &&
            isSimplePrimitiveTypeNode(el.type)
          : !ts.isRestTypeNode(el) && !ts.isOptionalTypeNode(el) && isSimplePrimitiveTypeNode(el),
      );
    case SK.TypeLiteral:
      return (node as ts.TypeLiteralNode).members.every(
        (m) =>
          ts.isPropertySignature(m) &&
          m.questionToken === undefined &&
          (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name)) &&
          isSimplePrimitiveTypeNode(m.type),
      );
    default:
      return false;
  }
};

const hasValueReturnInBlock = (body: ts.Block): boolean => {
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found || node.kind <= SK.LastToken) return;
    if (isFunctionLike(node) || isClassLike(node)) return;
    if (isReturnStatement(node)) {
      if (node.expression !== undefined) found = true;
      return;
    }
    forEachChild(node, visit);
  };
  for (const stmt of body.statements) visit(stmt);
  return found;
};

const hasDirectCountedMutation = (body: ts.ConciseBody): boolean => {
  let hasMutation = false;
  const visit = (node: ts.Node): void => {
    if (hasMutation || node.kind <= SK.LastToken) return;
    if (isFunctionLike(node) || isClassLike(node)) return;
    if (
      isForInStatement(node) ||
      ((isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
        (node.operator === SK.PlusPlusToken || node.operator === SK.MinusMinusToken)) ||
      (isBinaryExpression(node) &&
        (node.operatorToken.kind === SK.PlusEqualsToken ||
          node.operatorToken.kind === SK.MinusEqualsToken))
    ) {
      hasMutation = true;
      return;
    }
    forEachChild(node, visit);
  };
  if (isBlock(body)) {
    for (const stmt of body.statements) visit(stmt);
  } else {
    visit(body);
  }
  return hasMutation;
};

const canUseCorePreludeForPrimitiveExports = (sourceFile: ts.SourceFile): boolean => {
  if (sourceFile.typeReferenceDirectives.length > 0) return false;
  if (/\.[jt]sx$/.test(sourceFile.fileName)) return false;
  if (sourceFile.text.includes(`@${LOWERED_TAG_PREFIX}symmetric`)) return false;
  let exportedCount = 0;
  const isSafePrimitiveFunction = (
    fn: ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression,
  ): boolean => {
    if (fn.body === undefined) return false;
    if (hasModifierKind(fn, SK.AsyncKeyword)) return false;
    if ("asteriskToken" in fn && fn.asteriskToken !== undefined) return false;
    if (fn.typeParameters !== undefined && fn.typeParameters.length > 0) return false;
    for (let i = 0; i < fn.parameters.length; i++) {
      const p = fn.parameters[i];
      if (
        p.dotDotDotToken !== undefined ||
        p.questionToken !== undefined ||
        p.initializer !== undefined ||
        !isIdentifier(p.name) ||
        !isSimplePrimitiveTypeNode(p.type)
      ) {
        return false;
      }
    }
    if (fn.type !== undefined) {
      if (!isSimplePrimitiveTypeNode(fn.type)) return false;
    } else if (!isBlock(fn.body) || hasValueReturnInBlock(fn.body)) {
      return false;
    }
    if (hasDirectCountedMutation(fn.body)) return false;
    return true;
  };
  for (let i = 0; i < sourceFile.statements.length; i++) {
    const statement = sourceFile.statements[i];
    if (isImportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier;
      if (!isStringLiteral(specifier) || specifier.text.endsWith(".json")) return false;
      continue;
    }
    if (
      isImportEqualsDeclaration(statement) ||
      isExportAssignment(statement) ||
      isExportDeclaration(statement) ||
      isModuleDeclaration(statement) ||
      hasModifierKind(statement, SK.DefaultKeyword)
    ) {
      return false;
    }
    const isExported = hasModifierKind(statement, SK.ExportKeyword);
    if (!isExported) {
      if (isClassDeclaration(statement)) return false;
      continue;
    }
    if (hasModifierKind(statement, SK.DeclareKeyword)) return false;
    if (isFunctionDeclaration(statement)) {
      if (statement.name === undefined || /^use[A-Z0-9]/.test(statement.name.text)) return false;
      if (!isSafePrimitiveFunction(statement)) return false;
      exportedCount++;
      continue;
    }
    if (isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (
          !isIdentifier(decl.name) ||
          /^use[A-Z0-9]/.test(decl.name.text) ||
          decl.type !== undefined ||
          decl.initializer === undefined ||
          !(isArrowFunction(decl.initializer) || isFunctionExpression(decl.initializer)) ||
          !isSafePrimitiveFunction(decl.initializer)
        ) {
          return false;
        }
        exportedCount++;
      }
      continue;
    }
    if (
      isTypeAliasDeclaration(statement) ||
      isInterfaceDeclaration(statement) ||
      isEnumDeclaration(statement)
    ) {
      continue;
    }
    return false;
  }
  return exportedCount > 0;
};

const listsOnlyOwnKeys = (
  node: ts.Node,
  rootFile: ts.SourceFile,
  checker: ts.TypeChecker,
): boolean => {
  if (isTypeOperatorNode(node) && node.operator === SK.KeyOfKeyword) {
    const symbol = checker.getApparentType(checker.getTypeFromTypeNode(node.type)).symbol;
    if (symbol?.declarations === undefined) return false;
    for (const declaration of symbol.declarations) {
      if (declaration.getSourceFile() !== rootFile || isTypeParameterDeclaration(declaration)) {
        return false;
      }
    }
  }
  return forEachChild(node, (child) => !listsOnlyOwnKeys(child, rootFile, checker)) !== true;
};

const UNRESOLVED_IMPORT_ERRORS = new Set([2307, 2792, 7006, 7026, 7031]);

const UNRESOLVED_NODE_GLOBAL_ERRORS = new Set([2580, 2591]);

const COMPUTED_ASSIGNMENT =
  /\](?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/|\/\/.*[\n\r\u2028\u2029])*=(?![=>])/;

// HACK: TypeScript 6.0.3's checker throws on a function that a JavaScript script assigns to a computed member.
const canReadDiagnostics = (file: ts.SourceFile) =>
  !/\.[cm]?jsx?$/.test(file.fileName) ||
  ts.isExternalModule(file) ||
  !COMPUTED_ASSIGNMENT.test(file.text);

const NODE_GLOBALS = new Set(["Buffer", "module", "process", "require"]);

const isUsingMissingGlobal = (file: ts.SourceFile, isWithoutNodeTypes: boolean) => {
  const used = new Set<string>();
  const declared = new Set<string>();
  const visit = (node: ts.Node) => {
    if (isIdentifier(node)) {
      const parent = node.parent;
      if ("name" in parent && parent.name === node) declared.add(node.text);
      if (
        isPropertyAccessExpression(parent) ||
        isCallExpression(parent) ||
        isNewExpression(parent)
      ) {
        used.add(node.text);
      }
    }
    forEachChild(node, visit);
  };
  visit(file);
  return [...used].some(
    (name) =>
      !declared.has(name) &&
      !(isWithoutNodeTypes && NODE_GLOBALS.has(name)) &&
      !CORE_PRELUDE.text.includes(name),
  );
};

let lastFastProgram: { optionsKey: string; program: ts.Program } | undefined;

const tryCreateFastProgram = (
  root: string,
  rootText: string,
  options: ts.CompilerOptions,
  system: ProgramSystem,
): ts.Program | undefined => {
  if (options.noLib === true || FULL_LIBRARY_TEXT.test(rootText)) return undefined;
  const isSimpleCandidate = !/\.[jt]sx$/.test(root) && !FAST_PRELUDE_DISQUALIFIER.test(rootText);
  const isImportCandidate =
    !isSimpleCandidate && /\.[cm]?tsx?$/.test(root) && !FAST_IMPORT_DISQUALIFIER.test(rootText);
  if (!isSimpleCandidate && !isImportCandidate) return undefined;
  const fastOptions: ts.CompilerOptions = {
    ...options,
    noLib: true,
    noCheck: false,
    lib: undefined,
    types: [],
    jsx: ts.JsxEmit.Preserve,
    jsxImportSource: undefined,
  };
  const fastOptionsKey = JSON.stringify(fastOptions);
  const oldFast =
    lastFastProgram !== undefined && lastFastProgram.optionsKey === fastOptionsKey
      ? lastFastProgram.program
      : undefined;
  const reusedRoot = oldFast?.getSourceFile(root);
  const rootFile =
    reusedRoot !== undefined && reusedRoot.text === rootText
      ? reusedRoot
      : createFile(
          root,
          rootText,
          {
            languageVersion: ts.ScriptTarget.ESNext,
            jsDocParsingMode: ts.JSDocParsingMode.ParseAll,
          },
          system,
        );
  const isWithoutNodeTypes = isSimpleCandidate && options.types?.length === 0;
  if (
    !canReadDiagnostics(rootFile) ||
    isUsingMissingGlobal(rootFile, isWithoutNodeTypes) ||
    (isImportCandidate &&
      !canUseCorePreludeWithImports(rootFile) &&
      !canUseCorePreludeForPrimitiveExports(rootFile))
  ) {
    return undefined;
  }
  const preludeFile =
    oldFast?.getSourceFile(CORE_PRELUDE.path) ??
    ts.createSourceFile(CORE_PRELUDE.path, CORE_PRELUDE.text, LIBRARY_PARSE_OPTIONS, false);
  const fastHost: ts.CompilerHost = {
    getSourceFile: (fileName) => {
      if (fileName === root) return rootFile;
      if (fileName === CORE_PRELUDE.path) return preludeFile;
      return undefined;
    },
    getDefaultLibFileName: () => CORE_PRELUDE.path,
    getDefaultLibLocation: () => "",
    writeFile: () => undefined,
    getCurrentDirectory: () => "",
    getCanonicalFileName: (fileName) => fileName,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
    fileExists: (fileName) => fileName === root || fileName === CORE_PRELUDE.path,
    readFile: (fileName) =>
      fileName === root ? rootText : fileName === CORE_PRELUDE.path ? CORE_PRELUDE.text : undefined,
  };
  const program = ts.createProgram({
    rootNames: [root, CORE_PRELUDE.path],
    options: fastOptions,
    host: fastHost,
    oldProgram: oldFast,
  });
  lastFastProgram = { optionsKey: fastOptionsKey, program };
  const isCovered =
    program
      .getSemanticDiagnostics(rootFile)
      .every(
        (diagnostic) =>
          (isImportCandidate && UNRESOLVED_IMPORT_ERRORS.has(diagnostic.code)) ||
          (isWithoutNodeTypes && UNRESOLVED_NODE_GLOBAL_ERRORS.has(diagnostic.code)),
      ) && listsOnlyOwnKeys(rootFile, rootFile, program.getTypeChecker());
  return isCovered ? program : undefined;
};

// The extension of a file that Node loads as JavaScript or JSON.
const getExtension = (path: string) =>
  [
    ts.Extension.Js,
    ts.Extension.Mjs,
    ts.Extension.Cjs,
    ts.Extension.Json,
    ts.Extension.Ts,
    ts.Extension.Mts,
    ts.Extension.Cts,
  ].find((extension) => path.endsWith(extension));

const createLibraryHost = (libraries: ReadonlyMap<string, string>): ts.CompilerHost => ({
  getSourceFile: (fileName, languageVersion) => {
    const text = libraries.get(fileName);
    return text === undefined
      ? undefined
      : ts.createSourceFile(fileName, text, languageVersion, false);
  },
  getDefaultLibFileName: (options) => ts.getDefaultLibFileName(options),
  getDefaultLibLocation: () => "",
  writeFile: () => undefined,
  getCurrentDirectory: () => "",
  getCanonicalFileName: (fileName) => fileName,
  useCaseSensitiveFileNames: () => true,
  getNewLine: () => "\n",
  fileExists: (fileName) => libraries.has(fileName),
  readFile: (fileName) => libraries.get(fileName),
});

const getNamedLibraries = (
  options: ts.CompilerOptions,
  libraries: ReadonlyMap<string, string>,
): string[] => {
  const named = new Set<string>();
  const add = (fileName: string) => {
    if (named.has(fileName)) return;
    named.add(fileName);
    for (const match of (libraries.get(fileName) ?? "").matchAll(/<reference lib="([^"]+)"/g)) {
      add(`lib.${match[1]}.d.ts`);
    }
  };
  if (options.noLib !== true)
    for (const item of options.lib ?? [ts.getDefaultLibFileName(options)]) add(item);
  return [...named];
};

const checkLibraries = (options: ts.CompilerOptions, libraries: ReadonlyMap<string, string>) => {
  const missing = getNamedLibraries(options, libraries).find((name) => !libraries.has(name));
  if (missing !== undefined) {
    throw new TlaTypeScriptError(
      `tla-ts can't read the declaration file ${missing}, which the project's options name, as the host gives no text of it`,
    );
  }
};

export interface Library {
  files: Map<string, ts.SourceFile>;
  texts: ReadonlyMap<string, string> | undefined;
}

const isDeclarationPath = (path: string) => /\.d\.(?:[^/]*\.)?[cm]?ts$/.test(path);

const LIBRARY_PARSE_OPTIONS: ts.CreateSourceFileOptions = {
  languageVersion: ts.ScriptTarget.ESNext,
  jsDocParsingMode: ts.JSDocParsingMode.ParseNone,
};

export const createLibrary = (texts: ReadonlyMap<string, string>): Library => ({
  files: new Map(),
  texts,
});

export const getProgramLibrary = (options: CompileOptions) =>
  options.libraries === undefined ? undefined : createLibrary(options.libraries);

let defaultLibrary: Library | undefined;
const getDefaultLibrary = () => (defaultLibrary ??= { files: new Map(), texts: undefined });

export const getDomDeclarationText = (library: Library = getDefaultLibrary()) => {
  const host =
    library.texts !== undefined
      ? createLibraryHost(library.texts)
      : ts.sys === undefined
        ? undefined
        : ts.createCompilerHost(COMPILER_OPTIONS);
  const location = host?.getDefaultLibLocation?.() ?? "";
  const fileName = location === "" ? "lib.dom.d.ts" : `${location}/lib.dom.d.ts`;
  const known = library.files.get(fileName);
  if (known !== undefined) return known.text;
  const text = host?.readFile(fileName);
  if (text === undefined) {
    throw new TlaTypeScriptError(
      "tla-ts can't read the declaration file lib.dom.d.ts, which lists what its DOM model leaves out, as the host gives no text of it",
    );
  }
  return text;
};

interface WaitingFileOptions extends ts.CreateSourceFileOptions {
  /** Lets the patched TypeScript parse only the imports of a module until something reads its tree. */
  canWait: boolean;
}

const getWaitingOptions = (
  given: ts.ScriptTarget | ts.CreateSourceFileOptions,
): WaitingFileOptions => ({
  ...(typeof given === "object" ? given : { languageVersion: given }),
  canWait: true,
});

const createFile = (
  fileName: string,
  text: string,
  languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions,
  system: ProgramSystem,
) =>
  isJavaScriptFile(fileName)
    ? createJavaScriptFile(fileName, text, languageVersion, system)
    : ts.createSourceFile(fileName, text, languageVersion, true);

const resolveLiteral = (
  literal: ts.StringLiteralLike,
  containingFile: string,
  containingSourceFile: ts.SourceFile,
  options: ts.CompilerOptions,
  host: ts.ModuleResolutionHost,
  redirectedReference: ts.ResolvedProjectReference | undefined,
  system: ProgramSystem,
  cache?: ts.ModuleResolutionCache,
): ts.ResolvedModuleWithFailedLookupLocations => {
  const resolved = isJavaScriptFile(containingFile)
    ? undefined
    : ts.resolveModuleName(literal.text, containingFile, options, host, cache, redirectedReference);
  const resolvedExtension = resolved?.resolvedModule?.extension;
  if (resolvedExtension === ts.Extension.Json) return { resolvedModule: undefined };
  if (
    resolved !== undefined &&
    ((resolvedExtension !== undefined && !JAVASCRIPT_EXTENSIONS.has(resolvedExtension)) ||
      containingSourceFile.isDeclarationFile ||
      isTypeImport(literal))
  ) {
    return resolved;
  }
  const found = resolveModule(literal, containingFile, system);
  const extension = found === undefined ? undefined : getExtension(found);
  if (found === undefined || extension === undefined || extension === ts.Extension.Json) {
    return resolved ?? { resolvedModule: undefined };
  }
  return { resolvedModule: { resolvedFileName: found, extension, isExternalLibraryImport: false } };
};

const parseConfig = (
  configPath: string,
  readDirectory: ProgramSystem["readDirectory"],
  system: ProgramSystem,
) =>
  ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...system,
      readDirectory,
      onUnRecoverableConfigFileDiagnostic: (error) => {
        throw new TlaTypeScriptError(
          ts.flattenDiagnosticMessageText(error.messageText, "\n"),
          error.file,
          error.start,
        );
      },
    },
  );

const parseProject = (configPath: string, targetFile: string, system: ProgramSystem) => {
  const key = system.isHost ? `${configPath}\0${targetFile}` : configPath;
  const found = system.projects.get(key);
  if (found !== undefined) return found;
  const readDirectory = system.isHost
    ? createSingleFileReadDirectory(targetFile, system)
    : system.readDirectory;
  const project = parseConfig(configPath, readDirectory, system);
  if (project === undefined) return undefined;
  const parsed = { project, fileNames: new Set(project.fileNames) };
  system.projects.set(key, parsed);
  return parsed;
};

const parseProjectImports = (configPath: string, _file: string, system: ProgramSystem) => {
  const key = `${configPath}\0`;
  const found = system.projects.get(key);
  if (found !== undefined) return found;
  const project = parseConfig(configPath, system.readDirectory, system);
  if (project === undefined) return undefined;
  const options = { ...project.options, noLib: true, lib: undefined, types: [] };
  const host = ts.createCompilerHost(options);
  const resolutions = ts.createModuleResolutionCache(
    host.getCurrentDirectory(),
    host.getCanonicalFileName,
    options,
  );
  const program = ts.createProgram({
    rootNames: project.fileNames,
    options,
    projectReferences: project.projectReferences,
    host: {
      ...host,
      getModuleResolutionCache: () => resolutions,
      resolveModuleNameLiterals: (literals, containingFile, reference, fileOptions, sourceFile) =>
        literals.map((literal) => {
          const resolved = ts.resolveModuleName(
            literal.text,
            containingFile,
            fileOptions,
            host,
            resolutions,
            reference,
            ts.getModeForUsageLocation(sourceFile, literal, fileOptions),
          );
          return resolved.resolvedModule?.isExternalLibraryImport === true
            ? { resolvedModule: undefined }
            : resolved;
        }),
    },
  });
  const parsed = {
    project,
    fileNames: new Set(
      program
        .getSourceFiles()
        .filter((sourceFile) => !program.isSourceFileFromExternalLibrary(sourceFile))
        .map((sourceFile) => sourceFile.fileName),
    ),
  };
  system.projects.set(key, parsed);
  return parsed;
};

const findProject = (
  configPath: string,
  file: string,
  system: ProgramSystem,
  parse: typeof parseProject,
) => {
  const seen = new Set<string>();
  const pending = [[configPath]];
  for (let paths = pending.pop(); paths !== undefined; paths = pending.pop()) {
    const references: string[][] = [];
    for (const path of paths) {
      if (seen.has(path) || !system.fileExists(path)) continue;
      seen.add(path);
      const parsed = parse(path, file, system);
      if (parsed === undefined) continue;
      if (parsed.fileNames.has(file)) return parsed.project;
      references.push((parsed.project.projectReferences ?? []).map(ts.resolveProjectReferencePath));
    }
    pending.push(...references.reverse());
  }
  return undefined;
};

export const getProject = (path: string, system: ProgramSystem) => {
  const source = path === system.generatedEntry?.path ? system.generatedEntry.projectFile : path;
  if (!system.fileExists(source)) return undefined;
  const file = system.resolvePath(source).replaceAll("\\", "/");
  const configPath = ts.findConfigFile(file.slice(0, file.lastIndexOf("/")), system.fileExists);
  const project =
    configPath === undefined ? undefined : findProject(configPath, file, system, parseProject);
  if (project === undefined) return undefined;
  const error = ts.getConfigFileParsingDiagnostics(project)[0];
  if (error !== undefined) {
    throw new TlaTypeScriptError(
      ts.flattenDiagnosticMessageText(error.messageText, "\n"),
      error.file,
      error.start,
    );
  }
  return project;
};

const isAmbientVariable = (statement: ts.Statement, name: string) =>
  isVariableStatement(statement) &&
  statement.declarationList.declarations.some(
    (declaration) => isIdentifier(declaration.name) && declaration.name.text === name,
  );

const isDeclared = (statement: ts.Statement) =>
  ts.canHaveModifiers(statement) &&
  ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword) ===
    true;

const findAmbientVariable = (sourceFile: ts.SourceFile, name: string) =>
  sourceFile.statements
    .flatMap((statement): readonly ts.Statement[] =>
      isModuleDeclaration(statement) && (statement.flags & ts.NodeFlags.GlobalAugmentation) !== 0
        ? statement.body !== undefined && ts.isModuleBlock(statement.body)
          ? statement.body.statements
          : []
        : sourceFile.isDeclarationFile || isDeclared(statement)
          ? [statement]
          : [],
    )
    .find((statement) => isAmbientVariable(statement, name));

const getProjectFiles = (path: string, system: ProgramSystem) => {
  const configPath = getProject(path, system)?.options.configFilePath;
  if (typeof configPath !== "string") return [path];
  const project = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    { ...system, onUnRecoverableConfigFileDiagnostic: () => undefined },
  );
  return project?.fileNames ?? [path];
};

export const findAmbientDeclaration = (path: string, name: string) => {
  const system = getHostSystem();
  for (const fileName of getProjectFiles(path, system)) {
    const text = system.readFile(fileName);
    if (text?.includes("declare") !== true || !text.includes(name)) continue;
    const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.ESNext, false);
    const declared = findAmbientVariable(sourceFile, name);
    if (declared === undefined) continue;
    const line = sourceFile.getLineAndCharacterOfPosition(declared.getStart(sourceFile)).line + 1;
    return { path: fileName, line };
  }
  return undefined;
};

export const getProjectOptions = (options: ts.CompilerOptions): ts.CompilerOptions => ({
  ...options,
  strict: true,
  strictNullChecks: true,
  noImplicitAny: true,
  allowJs: true,
  checkJs: true,
  moduleDetection: ts.ModuleDetectionKind.Force,
  noEmit: true,
  composite: false,
  incremental: false,
  declaration: false,
  declarationMap: false,
  emitDeclarationOnly: false,
  isolatedDeclarations: false,
  // An option that TypeScript deprecates still works as it did, and Node reads none of them.
  ignoreDeprecations: "6.0",
});

export const hasCheckedImport = (literal: ts.StringLiteralLike, entry: string, target: string) => {
  const program = runProjects?.get(entry.replaceAll("\\", "/"))?.program;
  if (program === undefined || program.getProjectReferences() !== undefined) return false;
  const file = literal.getSourceFile();
  if (
    program.getSourceFile(file.fileName) !== file ||
    isTypeImport(literal) ||
    program.getModeForUsageLocation(file, literal) !== ts.ModuleKind.ESNext
  ) {
    return false;
  }
  // HACK: TypeScript omits getResolvedModule from the public Program interface.
  const getResolvedModule: (
    source: ts.SourceFile,
    specifier: string,
    mode: ts.ResolutionMode,
  ) => ts.ResolvedModuleWithFailedLookupLocations | undefined = Reflect.get(
    program,
    "getResolvedModule",
  );
  const resolved = getResolvedModule(file, literal.text, ts.ModuleKind.ESNext)?.resolvedModule;
  return resolved?.extension === ts.Extension.Ts && resolved.resolvedFileName === target;
};

export const getTypedFile = (
  literal: ts.StringLiteralLike,
  entry: string,
  system: ProgramSystem,
): string | undefined => {
  if (isTypeImport(literal)) return undefined;
  const project = getProject(entry, system);
  const module = resolveLiteral(
    literal,
    literal.getSourceFile().fileName,
    literal.getSourceFile(),
    project === undefined ? COMPILER_OPTIONS : getProjectOptions(project.options),
    system,
    undefined,
    system,
  ).resolvedModule;
  return module === undefined || DECLARATION_EXTENSIONS.has(module.extension)
    ? undefined
    : module.resolvedFileName;
};

// HACK: transpileModule has no current directory, and TypeScript crashes when it looks there for package.json imports.
const NO_PACKAGE_IMPORTS = { resolvePackageJsonImports: false } satisfies ts.CompilerOptions;

const emit = (path: string, text: string, options: ts.CompilerOptions, system: ProgramSystem) => {
  const isNodeModule =
    options.module !== undefined &&
    options.module >= ts.ModuleKind.Node16 &&
    options.module <= ts.ModuleKind.NodeNext;
  // HACK: transpileModule reads no package.json, so it writes a Node16 ES module as CommonJS.
  const isModule =
    isNodeModule &&
    ts.getImpliedNodeFormatForFile(system.resolvePath(path), undefined, system, options) ===
      ts.ModuleKind.ESNext;
  const emitted = ts.transpileModule(text, {
    fileName: path,
    compilerOptions: {
      ...options,
      ...NO_PACKAGE_IMPORTS,
      noEmit: false,
      outDir: undefined,
      rootDir: undefined,
      outFile: undefined,
      declaration: false,
      emitDeclarationOnly: false,
      isolatedDeclarations: false,
      ignoreDeprecations: "6.0",
      ...(isModule
        ? { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler }
        : {}),
    },
    reportDiagnostics: true,
  });
  const error = emitted.diagnostics?.at(0);
  if (error !== undefined) {
    throw new TlaTypeScriptError(
      ts.flattenDiagnosticMessageText(error.messageText, "\n"),
      error.file,
      error.start,
    );
  }
  return emitted.outputText;
};

const NON_ERASABLE_TEXT =
  /\b(?:enum|namespace|module|public|private|protected|readonly|override)\b|(?:^|[!%&(*+,:;=>?[{|}-]|\b(?:return|yield|await|typeof|void|throw|case|in|of))\s*<(?![<=])/m;

const REQUIRE_TEXT = /\b(?:import\b[^;"'({]*|export\s*)=/;

const hasNonErasableText = (text: string) =>
  NON_ERASABLE_TEXT.test(text) || REQUIRE_TEXT.test(text);

const hasClassField = (node: ts.Node): boolean =>
  isPropertyDeclaration(node) || (forEachChild(node, hasClassField) ?? false);

const getModuleNodes = (statement: ts.Statement): ts.Node[] => {
  const clause = isImportDeclaration(statement) ? statement.importClause : undefined;
  const bindings = clause?.namedBindings;
  const exported = isExportDeclaration(statement) ? statement.exportClause : undefined;
  return [
    statement,
    ...(clause?.name === undefined ? [] : [clause.name]),
    ...(bindings === undefined ? [] : isNamespaceImport(bindings) ? [bindings] : bindings.elements),
    ...(exported !== undefined && isNamedExports(exported) ? exported.elements : []),
  ];
};

const isStrippedModuleStatement = (statement: ts.Statement) =>
  (isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true) ||
  (isExportDeclaration(statement) && !statement.isTypeOnly) ||
  isExportAssignment(statement);

const isTypeOnlySpecifier = (node: ts.Node) =>
  (isImportSpecifier(node) || isExportSpecifier(node)) && node.isTypeOnly;

const hasCrossFileExport = (sourceFile: ts.SourceFile) => {
  const statements = sourceFile.statements.filter(isStrippedModuleStatement);
  if (statements.length === 0) return false;
  const imported = new Set(
    statements
      .filter(isImportDeclaration)
      .flatMap(getModuleNodes)
      .flatMap((node) =>
        isIdentifier(node)
          ? [node.text]
          : isNamespaceImport(node) || (isImportSpecifier(node) && !node.isTypeOnly)
            ? [node.name.text]
            : [],
      ),
  );
  return statements.some((statement) => {
    const isReexport = isExportDeclaration(statement) && statement.moduleSpecifier !== undefined;
    const clause = isExportDeclaration(statement) ? statement.exportClause : undefined;
    return (
      (isReexport && (clause === undefined || isNamespaceExport(clause))) ||
      (isExportAssignment(statement) &&
        isIdentifier(statement.expression) &&
        imported.has(statement.expression.text)) ||
      getModuleNodes(statement).some(
        (node) =>
          isExportSpecifier(node) &&
          !node.isTypeOnly &&
          (isReexport || imported.has((node.propertyName ?? node.name).text)),
      )
    );
  });
};

const isStarOrTypeExport = (statement: ts.Statement) =>
  isExportDeclaration(statement) &&
  (statement.isTypeOnly ||
    statement.exportClause === undefined ||
    isNamespaceExport(statement.exportClause));

const findParsedFile = (fileName: string, system: ProgramSystem) => {
  const parsed = system.parsedFiles.get(fileName);
  if (parsed !== undefined || runProjects === undefined) return parsed;
  for (const run of runProjects.values()) {
    const file = run.program.getSourceFile(fileName);
    if (file !== undefined) return file;
  }
  return undefined;
};

const isParsedAlike = (
  parsed: ts.SourceFile,
  given: ts.ScriptTarget | ts.CreateSourceFileOptions,
) =>
  !isJavaScriptFile(parsed.fileName) &&
  Reflect.get(parsed, "externalModuleIndicator") !== true &&
  Reflect.get(parsed, "redirectInfo") === undefined &&
  (typeof given === "object"
    ? parsed.languageVersion === given.languageVersion &&
      parsed.impliedNodeFormat === given.impliedNodeFormat
    : parsed.languageVersion === given);

const emitInProject = (path: string, options: ts.CompilerOptions, system: ProgramSystem) => {
  if (!system.isHost) {
    throw new TlaTypeScriptError(
      `tla-ts can't tell which exports of ${path} tsc keeps without the host's files, as its project sets neither isolatedModules nor verbatimModuleSyntax`,
    );
  }
  const emitOptions: ts.CompilerOptions = {
    ...options,
    noEmit: false,
    noEmitOnError: false,
    outDir: undefined,
    outFile: undefined,
    rootDir: undefined,
    declaration: false,
    declarationMap: false,
    emitDeclarationOnly: false,
    sourceMap: false,
    inlineSourceMap: false,
    composite: false,
    incremental: false,
    preserveConstEnums: true,
    noCheck: true,
  };
  const host = ts.createCompilerHost(emitOptions);
  const program = ts.createProgram({
    rootNames: [path],
    options: emitOptions,
    host: {
      ...host,
      getSourceFile: (fileName, given, onError) => {
        const parsed = findParsedFile(fileName, system);
        return parsed !== undefined &&
          isParsedAlike(parsed, given) &&
          parsed.text === host.readFile(fileName)
          ? parsed
          : host.getSourceFile(
              fileName,
              isDeclarationPath(fileName) && typeof given === "object"
                ? { ...given, jsDocParsingMode: ts.JSDocParsingMode.ParseNone }
                : given,
              onError,
            );
      },
    },
  });
  const written: string[] = [];
  program.emit(program.getSourceFile(path), (name, text) => {
    if (/\.[cm]?js$/.test(name)) written.push(text);
  });
  const output = written.at(0);
  if (output === undefined)
    throw new TlaTypeScriptError(`tla-ts can't run ${path}, of which tsc emits nothing`);
  return output;
};

const getKey = (node: ts.Node) => `${node.kind}@${node.pos}`;

const isElided = (sourceFile: ts.SourceFile, path: string, text: string) => {
  const candidates = sourceFile.statements.filter(
    (statement) =>
      isStrippedModuleStatement(statement) &&
      !(
        isExportDeclaration(statement) &&
        statement.moduleSpecifier === undefined &&
        statement.exportClause !== undefined &&
        isNamedExports(statement.exportClause) &&
        statement.exportClause.elements.length === 0
      ),
  );
  if (candidates.length === 0) return false;
  const kept = new Set<string>();
  ts.transpileModule(text, {
    fileName: path,
    compilerOptions: {
      ...NO_PACKAGE_IMPORTS,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.Preserve,
    },
    transformers: {
      before: [
        () => (file) =>
          ts.factory.updateSourceFile(file, file.statements.filter(isStrippedModuleStatement)),
      ],
      after: [
        () => (file) => {
          for (const node of file.statements.flatMap(getModuleNodes)) {
            kept.add(getKey(ts.getOriginalNode(node)));
          }
          return file;
        },
      ],
    },
  });
  return candidates
    .flatMap(getModuleNodes)
    .some((node) => !isTypeOnlySpecifier(node) && !kept.has(getKey(node)));
};

const isWritingEsModules = (options: ts.CompilerOptions) => {
  const module =
    options.module ??
    ((options.target ?? ts.ScriptTarget.LatestStandard) >= ts.ScriptTarget.ES2015
      ? ts.ModuleKind.ESNext
      : ts.ModuleKind.CommonJS);
  return module >= ts.ModuleKind.ES2015 && module <= ts.ModuleKind.ESNext;
};

const hasRequireSyntax = (sourceFile: ts.SourceFile) =>
  sourceFile.statements.some(
    (statement) =>
      (isImportEqualsDeclaration(statement) &&
        !statement.isTypeOnly &&
        isExternalModuleReference(statement.moduleReference)) ||
      (isExportAssignment(statement) && statement.isExportEquals === true),
  );

export const isCompilable = (path: string, text: string, system: ProgramSystem) => {
  const sourceFile = parseFile(path, text);
  return (
    hasNonErasableSyntax(sourceFile) &&
    !(
      hasRequireSyntax(sourceFile) &&
      getDeclaredFormat(system, system.resolvePath(path)) === "module"
    )
  );
};

const DECORATOR_TEXT =
  /^(?!\s*(?:\/\/(?!.*\*\/)|\*(?!\/|.*(?:\*\/|[(,]\s*@))|\/\*(?:(?!\*\/).)*(?:\*\/\s*)?$))(?:.*[^'"`])?@/m;

const hasDecorator = (node: ts.Node): boolean =>
  isDecorator(node) || (ts.forEachChild(node, hasDecorator) ?? false);

const isRejectedByNode = (path: string, text: string) => {
  const isDecorated = /\bclass\b/.test(text) && DECORATOR_TEXT.test(text);
  if (!isDecorated && !hasNonErasableText(text)) return false;
  const parsed = parseFile(path, text);
  return hasNonErasableSyntax(parsed) || (isDecorated && hasDecorator(parsed));
};

const getImportingProject = (path: string, text: string, system: ProgramSystem) => {
  if (!system.isHost || !system.fileExists(path)) return undefined;
  const file = system.resolvePath(path).replaceAll("\\", "/");
  const configPath = ts.findConfigFile(file.slice(0, file.lastIndexOf("/")), system.fileExists);
  if (configPath === undefined || !isRejectedByNode(path, text)) return undefined;
  const project = findProject(configPath, file, system, parseProjectImports);
  if (project === undefined) return undefined;
  // oxlint-disable-next-line tla-ts/no-joined-keys -- getProject finds the entry by this text, and no path holds the separator
  system.projects.set(`${configPath}\0${file}`, { project, fileNames: new Set([file]) });
  return getProject(path, system);
};

export const getCompilingProject = (path: string, text: string, system: ProgramSystem) =>
  getProject(path, system) ?? getImportingProject(path, text, system);

const compileTypeScript = (path: string, text: string, system: ProgramSystem) => {
  const options = getCompilingProject(path, text, system)?.options;
  if (options === undefined) return text;
  const format = getDeclaredFormat(system, system.resolvePath(path));
  const isElidable =
    options.verbatimModuleSyntax !== true &&
    /\b(?:import|export)\b/.test(text) &&
    format !== "commonjs";
  let parsed: ts.SourceFile | undefined;
  const getParsed = () => (parsed ??= parseFile(path, text));
  const isDefiningFields =
    options.useDefineForClassFields ??
    (options.target ?? ts.ScriptTarget.LatestStandard) >= ts.ScriptTarget.ES2022;
  const hasAssignedField =
    !isDefiningFields && /\bclass\b/.test(text) && hasClassField(getParsed());
  const isDecorated =
    /\bclass\b/.test(text) && DECORATOR_TEXT.test(text) && hasDecorator(getParsed());
  const isCompiled = hasAssignedField || isDecorated;
  if (!isElidable && !isCompiled && options.erasableSyntaxOnly === true) return text;
  const isStrippable = !hasNonErasableText(text) || !hasNonErasableSyntax(getParsed());
  // tsc rejects such syntax in a project that allows only erasable syntax, and Node's stripping rejects it too.
  if (!isStrippable && options.erasableSyntaxOnly === true) return text;
  if (isStrippable && !isElidable && !isCompiled) return text;
  const isRequiring = !isStrippable && hasRequireSyntax(getParsed());
  if (isRequiring && format === "module") return text;
  const module = isRequiring
    ? ts.ModuleKind.CommonJS
    : isWritingEsModules(options)
      ? ts.ModuleKind.ESNext
      : ts.ModuleKind.Preserve;
  const isWritingMetadata =
    isDecorated &&
    options.experimentalDecorators === true &&
    options.emitDecoratorMetadata === true;
  if (
    options.isolatedModules !== true &&
    options.verbatimModuleSyntax !== true &&
    (isWritingMetadata || hasCrossFileExport(getParsed()))
  ) {
    return emitInProject(
      path,
      {
        ...options,
        ...(isRequiring || isWritingMetadata || format === undefined ? { module } : {}),
        ...(isWritingMetadata ? {} : { noLib: true, lib: undefined }),
        ...(getParsed().statements.every(isStarOrTypeExport) ? { noResolve: true, types: [] } : {}),
      },
      system,
    );
  }
  return isStrippable && !isCompiled && !isElided(getParsed(), path, text)
    ? text
    : emit(
        path,
        text,
        {
          target:
            isDecorated && options.target !== ts.ScriptTarget.ESNext
              ? ts.ScriptTarget.LatestStandard
              : ts.ScriptTarget.ESNext,
          module,
          esModuleInterop: options.esModuleInterop,
          verbatimModuleSyntax: options.verbatimModuleSyntax,
          useDefineForClassFields: isDefiningFields,
          experimentalDecorators: options.experimentalDecorators,
          emitDecoratorMetadata: options.emitDecoratorMetadata,
        },
        system,
      );
};

export const getCompiledText = (path: string, text: string, system = getHostSystem()) => {
  if (/\.[jt]sx$/.test(path)) {
    const options = getProject(path, system)?.options ?? { jsx: ts.JsxEmit.ReactJSX };
    if (options.jsx === ts.JsxEmit.Preserve || options.jsx === ts.JsxEmit.ReactNative) {
      throw new TlaTypeScriptError(
        `tla-ts can't run ${path}, whose tsconfig.json leaves its JSX for another tool to compile`,
      );
    }
    if (!REQUIRE_TEXT.test(text) || !hasRequireSyntax(parseFile(path, text))) {
      return emit(path, text, options, system);
    }
    if (getDeclaredFormat(system, system.resolvePath(path)) === "module") {
      throw new TlaTypeScriptError(
        `tla-ts can't run ${path}, an ES module with an import = or export =`,
      );
    }
    return emit(path, text, { ...options, module: ts.ModuleKind.CommonJS }, system);
  }
  return /\.[cm]?ts$/.test(path) && !isDeclarationPath(path)
    ? compileTypeScript(path, text, system)
    : text;
};

let runFiles: Map<string, ts.SourceFile> | undefined;

let runProjects: Map<string, RunProject> | undefined;

interface ReusableProgram {
  readonly optionsKey: string;
  readonly library: Library;
  readonly isHost: boolean;
  readonly program: ts.Program;
  readonly pkgJsons: ReadonlyMap<string, string | undefined>;
  readonly resolutionCache: ts.ModuleResolutionCache;
  readonly nodeModulesResolutions: ReadonlyMap<
    ts.SourceFile,
    readonly ts.ResolvedModuleWithFailedLookupLocations[]
  >;
}

let lastReusableProgram: ReusableProgram | undefined;
const sourceFileJsDocModes = new WeakMap<ts.SourceFile, ts.JSDocParsingMode>();

interface TypeLoading {
  /** Whether to load each package in the project's types, though the names in the files resolve without them. */
  isLoadingTypes?: boolean;
  /** Whether to load the files that the entry imports, though its own text checks without them. */
  isLoadingImports?: boolean;
}

interface RunProject extends TypeLoading {
  program: ts.Program;
}

export const shareParsedFiles = async <Result>(
  run: (releaseParsedFiles?: () => void) => Promise<Result>,
) => {
  if (runFiles !== undefined) {
    runProjects?.clear();
    return run();
  }
  const files = new Map<string, ts.SourceFile>();
  const projects = new Map<string, RunProject>();
  runFiles = files;
  runProjects = projects;
  try {
    return await run(() => {
      projects.clear();
      files.clear();
    });
  } finally {
    runFiles = undefined;
    runProjects = undefined;
  }
};

// HACK: TypeScript returns an alias without declarations for a type name that it can't resolve.
const isResolvedSymbol = (symbol: ts.Symbol | undefined) =>
  symbol !== undefined &&
  ((symbol.flags & ts.SymbolFlags.TypeAlias) === 0 || symbol.declarations !== undefined);

const getOwnJsDoc = (node: ts.Node) =>
  (node.flags & NF.JavaScriptFile) === 0
    ? []
    : ts.getJSDocCommentsAndTags(node).filter((comment) => comment.parent === node);

const isResolvedWithoutTypes = (program: ts.Program, rootFile: ts.SourceFile): boolean => {
  if (rootFile.typeReferenceDirectives.length > 0) return false;
  const checker = program.getTypeChecker();
  let isResolved = true;
  const visit = (node: ts.Node): void => {
    if (!isResolved) return;
    if (isMetaProperty(node)) {
      isResolved = false;
      return;
    }
    if (
      (isImportDeclaration(node) || isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      isStringLiteral(node.moduleSpecifier)
    ) {
      if (checker.getSymbolAtLocation(node.moduleSpecifier) === undefined) {
        isResolved = false;
        return;
      }
    } else if (isPropertyAccessExpression(node)) {
      if (checker.getSymbolAtLocation(node.name) === undefined) {
        isResolved = false;
        return;
      }
      visit(node.expression);
      return;
    } else if (isIdentifier(node)) {
      const parent = node.parent;
      const isSkipped =
        (isPropertyAssignment(parent) && parent.name === node) ||
        (isPropertySignature(parent) && parent.name === node) ||
        (isPropertyDeclaration(parent) && parent.name === node) ||
        (isMethodDeclaration(parent) && parent.name === node) ||
        (isMethodSignature(parent) && parent.name === node) ||
        (isGetAccessorDeclaration(parent) && parent.name === node) ||
        (isSetAccessorDeclaration(parent) && parent.name === node) ||
        (isLabeledStatement(parent) && parent.label === node) ||
        (isBreakOrContinueStatement(parent) && parent.label === node) ||
        (isJsxAttribute(parent) && parent.name === node) ||
        ("tagName" in parent && parent.tagName === node);
      if (!isSkipped && !isResolvedSymbol(checker.getSymbolAtLocation(node))) {
        isResolved = false;
        return;
      }
    }
    forEachChild(node, visit);
    for (const comment of getOwnJsDoc(node)) visit(comment);
  };
  visit(rootFile);
  return isResolved;
};

const getHiddenPart = (node: ts.Node): ts.Node | undefined =>
  (isVariableDeclaration(node) || isPropertyDeclaration(node) || isParameter(node)) &&
  node.type !== undefined
    ? node.initializer
    : isFunctionLike(node) && node.type !== undefined && "body" in node
      ? node.body
      : undefined;

const isMemberName = (node: ts.Identifier) => {
  const parent = node.parent;
  return (
    (isBindingElement(parent) && parent.propertyName === node) ||
    ("tagName" in parent && parent.tagName === node) ||
    ts.isNamedTupleMember(parent) ||
    isLabeledStatement(parent) ||
    isBreakOrContinueStatement(parent)
  );
};

const areImportsResolvedWithoutTypes = (program: ts.Program, rootFile: ts.SourceFile): boolean => {
  const checker = program.getTypeChecker();
  const reached = new Set<ts.Node>();
  const pending: ts.Node[] = [rootFile];
  const isReachResolved = (name: ts.Identifier) => {
    const parent = name.parent;
    const symbol = isShorthandPropertyAssignment(parent)
      ? checker.getShorthandAssignmentValueSymbol(parent)
      : checker.getSymbolAtLocation(name);
    if (symbol === undefined || !isResolvedSymbol(symbol)) return name.getSourceFile() === rootFile;
    const isAlias = (symbol.flags & ts.SymbolFlags.Alias) !== 0;
    const declarations = (isAlias ? checker.getAliasedSymbol(symbol) : symbol).declarations;
    for (const declaration of declarations ?? []) {
      const file = declaration.getSourceFile();
      if (
        file === rootFile ||
        file === declaration ||
        reached.has(declaration) ||
        program.isSourceFileDefaultLibrary(file)
      ) {
        continue;
      }
      reached.add(declaration);
      pending.push(declaration);
      if ((declaration.flags & NF.JavaScriptFile) !== 0) {
        pending.push(...ts.getJSDocCommentsAndTags(declaration));
      }
    }
    return !isAlias || declarations !== undefined;
  };
  const isUnresolved = (node: ts.Node): boolean => {
    const isEntry = node.getSourceFile() === rootFile;
    if (isIdentifier(node)) {
      const parent = node.parent;
      const isOwnName = "name" in parent && parent.name === node;
      return (
        (!isOwnName ||
          (isEntry && isPropertyAccessExpression(parent)) ||
          isShorthandPropertyAssignment(parent)) &&
        !isMemberName(node) &&
        !isReachResolved(node)
      );
    }
    if (ts.isConstTypeReference(node)) return false;
    const hiddenPart = isEntry ? undefined : getHiddenPart(node);
    return (
      forEachChild(node, (child) => child !== hiddenPart && isUnresolved(child)) === true ||
      getOwnJsDoc(node).some(isUnresolved)
    );
  };
  for (const node of pending) if (isUnresolved(node)) return false;
  return true;
};

const GLOBAL_SCOPE_TEXT = /\bglobalThis\b|\bimport\.meta\b|\bdeclare\s+global\b|<reference\s/;

const getLanguageLibrary = (options: ts.CompilerOptions) =>
  options.noLib === true || options.lib !== undefined
    ? undefined
    : ts
        .getDefaultLibFileName(options)
        .replace(/^lib\.d\.ts$/, "lib.es5.d.ts")
        .replace(/^lib\.es6\.d\.ts$/, "lib.es2015.d.ts")
        .replace(/\.full\.d\.ts$/, ".d.ts");

const isPropertyOrOwnName = (node: ts.Identifier) => {
  const parent = node.parent;
  return (
    ("name" in parent && parent.name === node && !isShorthandPropertyAssignment(parent)) ||
    (ts.isQualifiedName(parent) && parent.right === node) ||
    ((isImportSpecifier(parent) || isExportSpecifier(parent)) && parent.propertyName === node) ||
    isMemberName(node)
  );
};

const isModuleName = (node: ts.Node): node is ts.StringLiteralLike => {
  if (!ts.isStringLiteralLike(node)) return false;
  const parent = node.parent;
  return (
    isImportDeclaration(parent) ||
    isExportDeclaration(parent) ||
    isExternalModuleReference(parent) ||
    (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) ||
    (isCallExpression(parent) && parent.expression.kind === SK.ImportKeyword)
  );
};

const areTypesResolvedWithoutBrowser = (program: ts.Program, hasTypePackages: () => boolean) => {
  const checker = program.getTypeChecker();
  let hasUnresolvedValue = false;
  let isReadingValueType = false;
  const isUnresolvedName = (node: ts.Identifier) =>
    !isPropertyOrOwnName(node) &&
    !isResolvedSymbol(
      isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node),
    );
  const hasUnresolvedType = (node: ts.Node, place: { isInType: boolean }): boolean => {
    if (isModuleName(node)) {
      return checker.getSymbolAtLocation(node) === undefined && hasTypePackages();
    }
    if (isIdentifier(node)) {
      if (!isUnresolvedName(node)) return false;
      hasUnresolvedValue = true;
      return place.isInType;
    }
    if (ts.isConstTypeReference(node)) return false;
    isReadingValueType ||= ts.isTypeQueryNode(node) || ts.isConditionalTypeNode(node);
    const inner =
      !place.isInType && (ts.isTypeNode(node) || ts.isJSDoc(node)) ? { isInType: true } : place;
    const visit = (child: ts.Node) => hasUnresolvedType(child, inner);
    return forEachChild(node, visit) === true || getOwnJsDoc(node).some(visit);
  };
  const isEveryTypeResolved = program
    .getSourceFiles()
    .every(
      (file) =>
        program.isSourceFileDefaultLibrary(file) ||
        file.fileName === JSON_DECLARATIONS.path ||
        (ts.isExternalModule(file) &&
          !GLOBAL_SCOPE_TEXT.test(file.text) &&
          !hasUnresolvedType(file, { isInType: false })),
    );
  return isEveryTypeResolved && !(hasUnresolvedValue && isReadingValueType);
};

// Node reads the names of ES2015 and later, whatever the project's target.
const getNodeOptions = (given: ts.ScriptTarget | ts.CreateSourceFileOptions) => {
  const options = typeof given === "object" ? given : { languageVersion: given };
  return options.languageVersion < ts.ScriptTarget.ES2015
    ? { ...options, languageVersion: ts.ScriptTarget.ES2015 }
    : options;
};

const parseAllJsDoc = (given: ts.ScriptTarget | ts.CreateSourceFileOptions) => ({
  ...(typeof given === "object" ? given : { languageVersion: given }),
  jsDocParsingMode: ts.JSDocParsingMode.ParseAll,
});

// HACK: TypeScript's types leave out the functions that give its program the options of each file.
export const getTypeScriptFunction = (name: string) => {
  const found = Reflect.get(ts, name);
  if (typeof found !== "function") {
    throw new TlaTypeScriptError(`TypeScript ${ts.version} has no function ${name}`);
  }
  return found;
};

const getProgramOptions = (project: ts.ParsedCommandLine | undefined): ts.CompilerOptions => ({
  ...(project === undefined ? COMPILER_OPTIONS : getProjectOptions(project.options)),
  jsx: ts.JsxEmit.Preserve,
  jsxImportSource: undefined,
});

export interface ProgramText {
  path: string;
  text: string;
}

const createRootsProgram = (
  roots: readonly string[],
  project: ts.ParsedCommandLine | undefined,
  library: Library,
  system: ProgramSystem,
  source?: ProgramText,
  loading: TypeLoading = {},
) => {
  const libraries = library.texts;
  const options = project === undefined ? COMPILER_OPTIONS : getProjectOptions(project.options);
  if (
    libraries === undefined &&
    ts.sys !== undefined &&
    roots.length === 1 &&
    project?.projectReferences === undefined &&
    loading.isLoadingImports !== true
  ) {
    const root = roots[0];
    const rootText = root === source?.path ? source.text : system.readFile(root);
    if (
      rootText !== undefined &&
      (project !== undefined ||
        !system.isHost ||
        (/\.[cm]?ts$/.test(root) && !FAST_PRELUDE_DISQUALIFIER.test(rootText)))
    ) {
      const fast = tryCreateFastProgram(root, rootText, options, system);
      if (fast !== undefined) return fast;
    }
  }
  if (libraries === undefined && ts.sys === undefined) {
    throw new TlaTypeScriptError(
      "tla-ts can't read TypeScript's declaration files without a file system, so a host without one passes their texts",
    );
  }
  if (libraries !== undefined) checkLibraries(options, libraries);
  const libraryHost =
    libraries === undefined ? ts.createCompilerHost(options) : createLibraryHost(libraries);
  const isLibraryFile = (fileName: string) =>
    libraries === undefined
      ? fileName.startsWith(`${libraryHost.getDefaultLibLocation?.()}/`)
      : libraries.has(fileName);
  const host: ts.CompilerHost = system.isHost
    ? { ...libraryHost, readFile: system.readFile, realpath: system.realpath }
    : {
        ...libraryHost,
        getSourceFile: (fileName, languageVersion) => {
          if (isLibraryFile(fileName)) return libraryHost.getSourceFile(fileName, languageVersion);
          const text = system.readFile(fileName);
          return text === undefined
            ? undefined
            : ts.createSourceFile(fileName, text, languageVersion, false);
        },
        fileExists: (fileName) =>
          isLibraryFile(fileName) ? libraryHost.fileExists(fileName) : system.fileExists(fileName),
        readFile: (fileName) =>
          isLibraryFile(fileName) ? libraryHost.readFile(fileName) : system.readFile(fileName),
        directoryExists: system.directoryExists,
        getDirectories: system.getDirectories,
        realpath: system.realpath,
        getCurrentDirectory: system.getCurrentDirectory,
      };
  const optionsKey = JSON.stringify(options);
  const reusedEntry =
    !system.isHost &&
    project?.projectReferences === undefined &&
    lastReusableProgram !== undefined &&
    lastReusableProgram.optionsKey === optionsKey &&
    lastReusableProgram.library === library &&
    lastReusableProgram.isHost === system.isHost
      ? lastReusableProgram
      : undefined;
  const reusedOldProgram = reusedEntry?.program;
  let canReuseNodeModulesResolutions = false;
  if (reusedEntry !== undefined && reusedEntry.nodeModulesResolutions.size > 0) {
    canReuseNodeModulesResolutions = true;
    for (const [pkgPath, prevText] of reusedEntry.pkgJsons) {
      if (host.readFile(pkgPath) !== prevText) {
        canReuseNodeModulesResolutions = false;
        break;
      }
    }
  }
  const trackedPkgJsons = !system.isHost ? new Map<string, string | undefined>() : undefined;
  const trackedNodeModulesResolutions = !system.isHost
    ? new Map<ts.SourceFile, readonly ts.ResolvedModuleWithFailedLookupLocations[]>()
    : undefined;
  const trackedHost: ts.CompilerHost =
    trackedPkgJsons === undefined
      ? host
      : {
          ...host,
          readFile: (fileName) => {
            const content = host.readFile(fileName);
            if (fileName.endsWith("/package.json") && !trackedPkgJsons.has(fileName)) {
              trackedPkgJsons.set(fileName, content);
            }
            return content;
          },
        };
  const rootNames = new Map(roots.map((root) => [system.resolvePath(root), root]));
  const getExpectedJsDocMode = (languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions) =>
    typeof languageVersion === "object"
      ? (languageVersion.jsDocParsingMode ?? ts.JSDocParsingMode.ParseForTypeInfo)
      : ts.JSDocParsingMode.ParseForTypeInfo;
  const tryReuseOldFile = (
    fileName: string,
    text: string,
    languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions,
  ) => {
    if (isJavaScriptFile(fileName)) return undefined;
    const oldFile = system.parsedFiles.get(fileName) ?? reusedOldProgram?.getSourceFile(fileName);
    if (oldFile === undefined || oldFile.text !== text) return undefined;
    const targetVersion =
      typeof languageVersion === "object" ? languageVersion.languageVersion : languageVersion;
    const expectedJsDocMode = getExpectedJsDocMode(languageVersion);
    if (
      oldFile.languageVersion !== targetVersion ||
      (typeof languageVersion === "object" &&
        oldFile.impliedNodeFormat !== languageVersion.impliedNodeFormat) ||
      sourceFileJsDocModes.get(oldFile) !== expectedJsDocMode
    ) {
      return undefined;
    }
    return oldFile;
  };
  const rememberJsDocMode = (
    file: ts.SourceFile | undefined,
    languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions,
  ) => {
    if (file !== undefined) sourceFileJsDocModes.set(file, getExpectedJsDocMode(languageVersion));
    return file;
  };
  const readText = (fileName: string) =>
    fileName === JSON_DECLARATIONS.path
      ? JSON_DECLARATIONS.text
      : fileName === source?.path
        ? source.text
        : host.readFile(fileName);
  const getSourceFile = (
    fileName: string,
    languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions,
  ) => {
    if (fileName === JSON_DECLARATIONS.path) {
      const reused = tryReuseOldFile(fileName, JSON_DECLARATIONS.text, languageVersion);
      return (
        reused ??
        rememberJsDocMode(
          ts.createSourceFile(fileName, JSON_DECLARATIONS.text, languageVersion, false),
          languageVersion,
        )
      );
    }
    if (fileName === source?.path) {
      const mode = mayReadJsDoc(source.text) ? parseAllJsDoc(languageVersion) : languageVersion;
      const reused = tryReuseOldFile(fileName, source.text, mode);
      return reused ?? rememberJsDocMode(createFile(fileName, source.text, mode, system), mode);
    }
    const declared = library.files.get(fileName);
    if (declared !== undefined) return declared;
    if (isLibraryFile(fileName)) {
      const file = libraryHost.getSourceFile(fileName, LIBRARY_PARSE_OPTIONS);
      if (file !== undefined) library.files.set(fileName, file);
      return file;
    }
    if (isDeclarationPath(fileName)) {
      const text = host.readFile(fileName);
      if (text !== undefined) {
        const reused = tryReuseOldFile(fileName, text, LIBRARY_PARSE_OPTIONS);
        if (reused !== undefined) return reused;
      }
      return rememberJsDocMode(
        host.getSourceFile(fileName, LIBRARY_PARSE_OPTIONS),
        LIBRARY_PARSE_OPTIONS,
      );
    }
    const text = host.readFile(fileName);
    if (text === undefined) return undefined;
    const mode = mayReadJsDoc(text) ? parseAllJsDoc(languageVersion) : languageVersion;
    const reused = tryReuseOldFile(fileName, text, mode);
    return (
      reused ?? rememberJsDocMode(createFile(fileName, text, getWaitingOptions(mode), system), mode)
    );
  };
  const resolutionCache = ts.createModuleResolutionCache(
    system.getCurrentDirectory(),
    (fileName) => fileName,
    options,
    canReuseNodeModulesResolutions && reusedEntry !== undefined
      ? reusedEntry.resolutionCache.getPackageJsonInfoCache()
      : undefined,
  );
  const programHost: ts.CompilerHost & SourceRedirectingHost = {
    ...host,
    jsDocParsingMode: ts.JSDocParsingMode.ParseForTypeInfo,
    useSourceOfProjectReferenceRedirect: () => true,
    getSourceFile: (fileName, given) => {
      const nodeOptions = getNodeOptions(given);
      const languageVersion = fileName === roots[0] ? parseAllJsDoc(nodeOptions) : nodeOptions;
      if (runFiles !== undefined) {
        // oxlint-disable-next-line tla-ts/no-joined-keys -- JSON text holds no line break, so it ends at the separator
        const key = `${optionsKey}\n${JSON.stringify(languageVersion)}\n${fileName}`;
        const shared = runFiles.get(key);
        if (
          shared !== undefined &&
          (isLibraryFile(fileName) || shared.text === readText(fileName))
        ) {
          return shared;
        }
        const file = getSourceFile(fileName, languageVersion);
        if (file !== undefined) runFiles.set(key, file);
        return file;
      }
      const file = getSourceFile(fileName, languageVersion);
      if (file !== undefined && !isJavaScriptFile(fileName)) system.parsedFiles.set(fileName, file);
      return file;
    },
    getModuleResolutionCache: system.isHost ? () => resolutionCache : undefined,
    fileExists: (fileName) => fileName === source?.path || host.fileExists(fileName),
    readFile: (fileName) =>
      fileName === source?.path ? source.text : trackedHost.readFile(fileName),
    resolveModuleNameLiterals:
      libraries === undefined || !system.isHost
        ? (
            literals,
            containingFile,
            redirectedReference,
            resolutionOptions,
            containingSourceFile,
          ) => {
            if (
              canReuseNodeModulesResolutions &&
              containingFile.includes("/node_modules/") &&
              reusedEntry !== undefined
            ) {
              const cachedRes = reusedEntry.nodeModulesResolutions.get(containingSourceFile);
              if (cachedRes !== undefined && cachedRes.length === literals.length) {
                let valid = true;
                for (let i = 0; i < cachedRes.length; i++) {
                  const rm = cachedRes[i].resolvedModule;
                  if (rm !== undefined && !host.fileExists(rm.resolvedFileName)) {
                    valid = false;
                    break;
                  }
                }
                if (valid) {
                  trackedNodeModulesResolutions?.set(containingSourceFile, cachedRes);
                  return cachedRes as ts.ResolvedModuleWithFailedLookupLocations[];
                }
              }
            }
            const resolvedList = literals.map((literal) => {
              const found = resolveLiteral(
                literal,
                containingFile,
                containingSourceFile,
                resolutionOptions,
                trackedHost,
                redirectedReference,
                system,
                resolutionCache,
              );
              const module = found.resolvedModule;
              const root =
                module === undefined
                  ? undefined
                  : rootNames.get(system.resolvePath(module.resolvedFileName));
              return root === undefined || module === undefined
                ? found
                : { ...found, resolvedModule: { ...module, resolvedFileName: root } };
            });
            if (
              trackedNodeModulesResolutions !== undefined &&
              containingFile.includes("/node_modules/")
            ) {
              trackedNodeModulesResolutions.set(containingSourceFile, resolvedList);
            }
            return resolvedList;
          }
        : undefined,
  };
  const programOptions = getProgramOptions(project);
  let oldProgram: ts.Program | undefined = reusedOldProgram;
  const languageLibrary =
    roots[0] === system.generatedEntry?.path && loading.isLoadingTypes !== true
      ? getLanguageLibrary(programOptions)
      : undefined;
  if (languageLibrary !== undefined) {
    const withoutBrowser = ts.createProgram({
      rootNames: [...roots, JSON_DECLARATIONS.path],
      options: { ...programOptions, lib: [languageLibrary], types: [] },
      projectReferences: project?.projectReferences,
      host: programHost,
    });
    const hasTypePackages = () =>
      ts.getAutomaticTypeDirectiveNames(programOptions, programHost).length > 0;
    if (areTypesResolvedWithoutBrowser(withoutBrowser, hasTypePackages)) return withoutBrowser;
  }
  if (
    libraries === undefined &&
    roots.length === 1 &&
    loading.isLoadingTypes !== true &&
    (options.types === undefined || options.types.length > 0)
  ) {
    const withoutTypes = ts.createProgram({
      rootNames: [...roots, JSON_DECLARATIONS.path],
      options: { ...programOptions, types: [] },
      projectReferences: project?.projectReferences,
      host: programHost,
      oldProgram,
    });
    const rootFile = withoutTypes.getSourceFile(roots[0]);
    if (
      rootFile !== undefined &&
      (isResolvedWithoutTypes(withoutTypes, rootFile) ||
        (canReadDiagnostics(rootFile) &&
          withoutTypes.getSemanticDiagnostics(rootFile).length === 0)) &&
      areImportsResolvedWithoutTypes(withoutTypes, rootFile)
    ) {
      if (!system.isHost && project?.projectReferences === undefined) {
        const mergedPkgJsons = new Map<string, string | undefined>(
          canReuseNodeModulesResolutions && reusedEntry !== undefined
            ? reusedEntry.pkgJsons
            : undefined,
        );
        if (trackedPkgJsons !== undefined) {
          for (const [k, v] of trackedPkgJsons) mergedPkgJsons.set(k, v);
        }
        lastReusableProgram = {
          optionsKey,
          library,
          isHost: system.isHost,
          program: withoutTypes,
          pkgJsons: mergedPkgJsons,
          resolutionCache,
          nodeModulesResolutions: trackedNodeModulesResolutions ?? new Map(),
        };
      }
      return withoutTypes;
    }
    oldProgram = withoutTypes;
  }
  const created = ts.createProgram({
    rootNames: [...roots, JSON_DECLARATIONS.path],
    options: programOptions,
    projectReferences: project?.projectReferences,
    host: programHost,
    oldProgram,
  });
  if (!system.isHost && project?.projectReferences === undefined) {
    const mergedPkgJsons = new Map<string, string | undefined>(
      canReuseNodeModulesResolutions && reusedEntry !== undefined
        ? reusedEntry.pkgJsons
        : undefined,
    );
    if (trackedPkgJsons !== undefined) {
      for (const [k, v] of trackedPkgJsons) mergedPkgJsons.set(k, v);
    }
    lastReusableProgram = {
      optionsKey,
      library,
      isHost: system.isHost,
      program: created,
      pkgJsons: mergedPkgJsons,
      resolutionCache,
      nodeModulesResolutions: trackedNodeModulesResolutions ?? new Map(),
    };
  }
  return created;
};

export const getRunProgram = (
  fileName: string,
  loading: TypeLoading = {},
  system = getHostSystem(),
) => {
  if (runProjects === undefined) return undefined;
  const path = fileName.replaceAll("\\", "/");
  const run = runProjects.get(path);
  if (
    run !== undefined &&
    (loading.isLoadingTypes !== true || run.isLoadingTypes === true) &&
    (loading.isLoadingImports !== true || run.isLoadingImports === true)
  ) {
    return run.program;
  }
  const program = createRootsProgram(
    [path],
    getProject(path, system),
    getDefaultLibrary(),
    system,
    undefined,
    loading,
  );
  runProjects.clear();
  runProjects.set(path, { program, ...loading });
  return program;
};

export const getRunSourceFile = (path: string, text: string) => {
  if (runProjects !== undefined) {
    for (const project of runProjects.values()) {
      const file = project.program.getSourceFile(path);
      if (file?.fileName === path && file.text === text) {
        return { file, errors: project.program.getSyntacticDiagnostics(file) };
      }
    }
  }
  const reusable = lastReusableProgram?.program;
  if (reusable !== undefined) {
    const file = reusable.getSourceFile(path);
    if (file?.fileName === path && file.text === text) {
      return { file, errors: reusable.getSyntacticDiagnostics(file) };
    }
  }
  const fast = lastFastProgram?.program;
  if (fast !== undefined) {
    const file = fast.getSourceFile(path);
    if (file?.fileName === path && file.text === text) {
      return { file, errors: fast.getSyntacticDiagnostics(file) };
    }
  }
  return undefined;
};

export const parseFile = (path: string, text: string) =>
  getRunSourceFile(path, text)?.file ??
  ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);

export const createProgram = (
  source: string,
  path: string,
  library: Library = getDefaultLibrary(),
  system = getHostSystem(),
  loading: TypeLoading = {},
) => {
  const run =
    library === defaultLibrary && system.isHost ? getRunProgram(path, loading, system) : undefined;
  const runFile = run?.getSourceFile(path);
  const project = getCallerProject(path, library, system);
  const program =
    run !== undefined && runFile?.fileName === path && runFile.text === source
      ? run
      : createRootsProgram([path], project, library, system, { path, text: source }, loading);
  const checker = program.getTypeChecker();
  const sourceFile = program.getSourceFile(path);
  if (sourceFile === undefined) throw new TlaTypeScriptError(`Can't read ${path}`);
  return {
    sourceFile,
    sourceFiles: program.getSourceFiles().filter((file) => !file.isDeclarationFile),
    checker,
    options: program.getCompilerOptions(),
    hasNullChecks: (project?.options.strictNullChecks ?? project?.options.strict) !== false,
  };
};

const getCallerProject = (path: string, library: Library, system: ProgramSystem) =>
  library.texts === undefined || !system.isHost ? getProject(path, system) : undefined;

export const createCallerProgram = (source: string, path: string, callers: readonly string[]) => {
  const library = getDefaultLibrary();
  const system = getHostSystem();
  return createRootsProgram(
    [path, ...callers],
    getCallerProject(path, library, system),
    library,
    system,
    { path, text: source },
  );
};

const IMPORTED_NAME =
  /\b(from|import|require|module|path|types)(?:[\s(=]|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/[^\n]*\n)*(["'`])([^"'`\n]+)\2/g;

export interface ImportSearch {
  entry: string;
  files: readonly ProgramText[];
  library?: Library;
  system: ProgramSystem;
}

export const followImports = (given: ImportSearch) => {
  const system = given.system;
  const project = getCallerProject(given.entry, given.library ?? getDefaultLibrary(), system);
  if ((project?.projectReferences ?? []).length > 0) return undefined;
  const options = getProgramOptions(project);
  const resolutions = ts.createModuleResolutionCache(
    system.getCurrentDirectory(),
    (fileName) => fileName,
    options,
  );
  const files = new Map(given.files.map((file) => [system.realpath(file.path), file]));
  const imported = new Set<string>();
  const resolvedFromJavaScript = new PairSet<string, string>();
  const resolvedFromTypeScript = new PairSet<string, string>();
  for (const file of files.values()) {
    const isJavaScript = isJavaScriptFile(file.path);
    const resolved = isJavaScript ? resolvedFromJavaScript : resolvedFromTypeScript;
    const directory = file.path.slice(0, file.path.lastIndexOf("/"));
    for (const match of file.text.matchAll(IMPORTED_NAME)) {
      const name = match[1] === "path" && !/^[./]/.test(match[3]) ? `./${match[3]}` : match[3];
      if (resolved.has(directory, name)) continue;
      resolved.add(directory, name);
      const typed = isJavaScript
        ? undefined
        : ts.resolveModuleName(name, file.path, options, system, resolutions).resolvedModule;
      const targets =
        typed === undefined || JAVASCRIPT_EXTENSIONS.has(typed.extension)
          ? [
              typed?.resolvedFileName,
              resolveImport(system, name, file.path),
              resolveRequire(system, name, file.path),
            ]
          : [typed.resolvedFileName];
      for (const target of targets) {
        if (target === undefined || !/\.[cm]?[jt]sx?$/.test(target)) continue;
        const path = system.realpath(target);
        imported.add(path);
        if (!files.has(path)) files.set(path, { path, text: system.readFile(path) ?? "" });
      }
    }
  }
  return { files, imported };
};

export interface CallerSearch {
  entry: ProgramText;
  candidates: readonly ProgramText[];
  checkedFiles: readonly ts.SourceFile[];
  isCaller: (file: ts.SourceFile) => boolean;
  library?: Library;
  system: ProgramSystem;
}

export const findCallerProgram = (given: CallerSearch) => {
  const system = given.system;
  const library = given.library ?? getDefaultLibrary();
  const project = getCallerProject(given.entry.path, library, system);
  const options = getProgramOptions(project);
  const languageVersion: ts.ScriptTarget = getTypeScriptFunction("getEmitScriptTarget")(options);
  const setExternalModuleIndicator: (file: ts.SourceFile) => void = getTypeScriptFunction(
    "getSetExternalModuleIndicator",
  )(options);
  const formats = ts.createModuleResolutionCache(
    system.getCurrentDirectory(),
    (fileName) => fileName,
    options,
  );
  const checkedFiles = new Map(given.checkedFiles.map((file) => [file.fileName, file]));
  const callers = given.candidates.filter((candidate) => {
    const checkedFile = checkedFiles.get(candidate.path);
    if (checkedFile?.text === candidate.text) return given.isCaller(checkedFile);
    if (isJavaScriptFile(candidate.path)) {
      return given.isCaller(
        ts.createSourceFile(candidate.path, candidate.text, languageVersion, false),
      );
    }
    const jsDocParsingMode = mayReadJsDoc(candidate.text)
      ? ts.JSDocParsingMode.ParseAll
      : ts.JSDocParsingMode.ParseForTypeInfo;
    const file = ts.createSourceFile(
      candidate.path,
      candidate.text,
      getNodeOptions({
        languageVersion,
        impliedNodeFormat: ts.getImpliedNodeFormatForFile(
          candidate.path,
          formats.getPackageJsonInfoCache(),
          system,
          options,
        ),
        setExternalModuleIndicator,
        jsDocParsingMode,
      }),
      true,
    );
    sourceFileJsDocModes.set(file, jsDocParsingMode);
    if (!given.isCaller(file)) return false;
    system.parsedFiles.set(candidate.path, file);
    return true;
  });
  return callers.length === 0
    ? undefined
    : createRootsProgram(
        [given.entry.path, ...callers.map((caller) => caller.path)],
        project,
        library,
        system,
        given.entry,
      );
};
