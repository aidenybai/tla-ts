import ts from "@typescript/typescript6";
import {
  type BindingName,
  type CallExpression,
  type Declaration,
  type Expression,
  type Node,
  type SourceFile,
  SyntaxKind,
} from "typescript/ast";
import {
  isArrayLiteralExpression,
  isAsExpression,
  isAwaitExpression,
  isBinaryExpression,
  isCallExpression,
  isExportAssignment,
  isFunctionLike,
  isIdentifier,
  isImportClause,
  isImportEqualsDeclaration,
  isImportSpecifier,
  isNamespaceImport,
  isNonNullExpression,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isParenthesizedExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadElement,
  isStringLiteral,
  isStringLiteralLikeNode,
  isTypeAssertion,
  isVariableDeclaration,
} from "typescript/ast/is";
import { serverFS } from "typescript/fs";
import {
  API,
  type Checker,
  ModuleDetectionKind,
  ModuleKind,
  ModuleResolutionKind,
  ScriptTarget,
  type Symbol,
  SymbolFlags,
} from "typescript/sync";
import { findPackageDirectory, readPackage, resolveImport, resolveRequire } from "../common-js";
import { getProject, type Library } from "../program";
import type { ProgramSystem } from "../system";

interface PrimitiveLiteral {
  kind: "primitive";
  value: string | number | boolean | null | undefined;
}

interface ArrayLiteral {
  kind: "array";
  elements: LiteralValue[];
}

interface ObjectLiteral {
  kind: "object";
  entries: [string, LiteralValue][];
}

export type LiteralValue = PrimitiveLiteral | ArrayLiteral | ObjectLiteral;

export interface CallSite {
  origin: string;
  args: LiteralValue[];
}

interface CheckedProgram {
  sourceFile: ts.SourceFile;
  checker: ts.TypeChecker;
}

interface CallerFile {
  file: SourceFile;
  calls: CallExpression[];
  imported: Set<string>;
}

interface CallerCall {
  name: string;
  isImported: boolean;
  reached: Set<string>;
  site: CallSite | undefined;
}

const CODE_EXTENSIONS = [".js", ".cjs", ".mjs", ".jsx", ".ts", ".cts", ".mts", ".tsx"];

const COMPILER_OPTIONS = {
  strict: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  target: ScriptTarget.ESNext,
  module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.Bundler,
  moduleDetection: ModuleDetectionKind.Force,
  allowImportingTsExtensions: true,
  resolveJsonModule: true,
  skipLibCheck: true,
  lib: ["lib.esnext.d.ts"],
  types: [],
};

const skipCasts = (node: Expression): Expression =>
  isParenthesizedExpression(node) ||
  isNonNullExpression(node) ||
  isAsExpression(node) ||
  isSatisfiesExpression(node) ||
  isTypeAssertion(node)
    ? skipCasts(node.expression)
    : node;

const getSpanKey = (fileName: string, node: { pos: number; end: number }) =>
  `${fileName}\0${node.pos}\0${node.end}`;

const getCalleeName = (call: CallExpression) => {
  const callee = skipCasts(call.expression);
  return isIdentifier(callee)
    ? callee.text
    : isPropertyAccessExpression(callee)
      ? callee.name.text
      : undefined;
};

const isModuleValue = (node: Expression): boolean => {
  const inner = skipCasts(node);
  return isAwaitExpression(inner) || isPropertyAccessExpression(inner)
    ? isModuleValue(inner.expression)
    : isCallExpression(inner) &&
        (inner.expression.kind === SyntaxKind.ImportKeyword ||
          (isIdentifier(inner.expression) && inner.expression.text === "require"));
};

const getCallerFile = (file: SourceFile): CallerFile => {
  const calls: CallExpression[] = [];
  const imported = new Set<string>();
  const bind = (name: BindingName) => {
    if (isIdentifier(name)) imported.add(name.text);
    else if (isObjectBindingPattern(name))
      for (const element of name.elements)
        if (element.name !== undefined && isIdentifier(element.name))
          imported.add(element.name.text);
  };
  const visit = (node: Node) => {
    if (isCallExpression(node)) calls.push(node);
    if (isImportClause(node) && node.name !== undefined) imported.add(node.name.text);
    if (isNamespaceImport(node) || isImportSpecifier(node) || isImportEqualsDeclaration(node))
      imported.add(node.name.text);
    if (
      isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      isModuleValue(node.initializer)
    )
      bind(node.name);
    node.forEachChild(visit);
  };
  visit(file);
  return { file, calls, imported };
};

const isCalling = (file: SourceFile, names: ReadonlySet<string>, isDefaultExported: boolean) => {
  const callees = new Set(names);
  const calls: CallExpression[] = [];
  const visit = (node: Node) => {
    if (isCallExpression(node)) calls.push(node);
    if (isImportClause(node) && node.name !== undefined && isDefaultExported)
      callees.add(node.name.text);
    if (isImportEqualsDeclaration(node)) callees.add(node.name.text);
    if (isImportSpecifier(node) && names.has((node.propertyName ?? node.name).text))
      callees.add(node.name.text);
    if (
      isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      isModuleValue(node.initializer)
    ) {
      if (isIdentifier(node.name)) callees.add(node.name.text);
      else if (isObjectBindingPattern(node.name))
        for (const element of node.name.elements) {
          const property = element.propertyName ?? element.name;
          if (
            property !== undefined &&
            element.name !== undefined &&
            isIdentifier(element.name) &&
            (!(isIdentifier(property) || isStringLiteral(property)) || names.has(property.text))
          )
            callees.add(element.name.text);
        }
    }
    node.forEachChild(visit);
  };
  visit(file);
  return calls.some((call) => {
    const name = getCalleeName(call);
    return name !== undefined && callees.has(name);
  });
};

const getLiteral = (checker: Checker, node: Expression): LiteralValue | undefined => {
  const inner = skipCasts(node);
  if (isStringLiteralLikeNode(inner)) return { kind: "primitive", value: inner.text };
  if (isNumericLiteral(inner)) return { kind: "primitive", value: Number(inner.text) };
  if (
    isPrefixUnaryExpression(inner) &&
    inner.operator === SyntaxKind.MinusToken &&
    isNumericLiteral(inner.operand)
  )
    return { kind: "primitive", value: -Number(inner.operand.text) };
  if (inner.kind === SyntaxKind.TrueKeyword) return { kind: "primitive", value: true };
  if (inner.kind === SyntaxKind.FalseKeyword) return { kind: "primitive", value: false };
  if (inner.kind === SyntaxKind.NullKeyword) return { kind: "primitive", value: null };
  if (isIdentifier(inner))
    return inner.text === "undefined" &&
      (checker.getSymbolAtLocation(inner)?.declarations ?? []).length === 0
      ? { kind: "primitive", value: undefined }
      : undefined;
  if (isArrayLiteralExpression(inner)) {
    const elements: LiteralValue[] = [];
    for (const element of inner.elements) {
      const value = isSpreadElement(element) ? undefined : getLiteral(checker, element);
      if (value === undefined) return undefined;
      elements.push(value);
    }
    return { kind: "array", elements };
  }
  if (!isObjectLiteralExpression(inner)) return undefined;
  const entries = new Map<string, LiteralValue>();
  for (const property of inner.properties) {
    const key =
      isPropertyAssignment(property) &&
      (isIdentifier(property.name) || isStringLiteralLikeNode(property.name))
        ? property.name.text
        : undefined;
    const value =
      isPropertyAssignment(property) &&
      key !== undefined &&
      key !== "__proto__" &&
      !/^(?:0|[1-9]\d*)$/.test(key)
        ? getLiteral(checker, property.initializer)
        : undefined;
    if (key === undefined || value === undefined) return undefined;
    entries.set(key, value);
  }
  return { kind: "object", entries: [...entries] };
};

const getDeclaredValue = (declaration: Declaration): Node | undefined => {
  if (isFunctionLike(declaration)) return declaration;
  if (isVariableDeclaration(declaration))
    return declaration.initializer === undefined ? undefined : skipCasts(declaration.initializer);
  if (isPropertyAssignment(declaration)) return skipCasts(declaration.initializer);
  if (isExportAssignment(declaration)) return skipCasts(declaration.expression);
  if (isBinaryExpression(declaration)) return skipCasts(declaration.right);
  return isPropertyAccessExpression(declaration) &&
    isBinaryExpression(declaration.parent) &&
    declaration.parent.left === declaration
    ? skipCasts(declaration.parent.right)
    : undefined;
};

export const createCallSiteFinder = (
  checked: CheckedProgram,
  source: string,
  path: string,
  names: ReadonlySet<string>,
  library: Library | undefined,
  system: ProgramSystem,
) => {
  const realPath = system.realpath(path);
  let found: CallerCall[] | undefined;
  const load = (): CallerCall[] => {
    const exports = checked.checker.getSymbolAtLocation(checked.sourceFile)?.exports;
    const isDefaultExported =
      exports === undefined ||
      exports.has(ts.InternalSymbolName.Default) ||
      exports.has(ts.InternalSymbolName.ExportEquals);
    const root = findPackageDirectory(system, path);
    const packageName = root === undefined ? undefined : readPackage(system, root)?.name;
    const base = path.slice(path.lastIndexOf("/") + 1).replace(/\.[cm]?[jt]sx?$/, "");
    const api = new API({
      cwd: system.getCurrentDirectory(),
      fs: {
        readFile: (fileName) => (fileName === path ? source : system.readFile(fileName)),
        fileExists: (fileName) => fileName === path || system.fileExists(fileName),
        directoryExists: system.directoryExists,
        realpath: system.realpath,
        getAccessibleEntries: serverFS.useOS,
        stat: serverFS.useOS,
        writeFile: serverFS.error,
        removeFile: serverFS.error,
      },
    });
    try {
      const callers = (
        root === undefined ? [] : system.readDirectory(root, CODE_EXTENSIONS, ["**/node_modules"])
      ).filter((caller) => {
        if (/\.d\.[^/]*$|\.test-d\.[cm]?tsx?$/.test(caller) || system.realpath(caller) === realPath)
          return false;
        const text = system.readFile(caller) ?? "";
        return (
          [...names].some((name) => text.includes(name)) &&
          (text.includes(base) ||
            (typeof packageName === "string" && text.includes(packageName))) &&
          isCalling(api.createSourceFile(caller, text).sourceFile, names, isDefaultExported)
        );
      });
      const project =
        library?.texts === undefined || !system.isHost ? getProject(path, system) : undefined;
      const configPath = project?.options.configFilePath;
      const compilerOptions =
        typeof configPath === "string"
          ? {
              ...api.parseConfigFile(configPath).options,
              strict: true,
              strictNullChecks: true,
              noImplicitAny: true,
              allowJs: true,
              checkJs: true,
              moduleDetection: ModuleDetectionKind.Force,
              noEmit: true,
              composite: false,
              incremental: false,
              declaration: false,
              declarationMap: false,
              emitDeclarationOnly: false,
              isolatedDeclarations: false,
            }
          : COMPILER_OPTIONS;
      const typeScriptResolver = api.createModuleResolver(compilerOptions);
      const moduleResolver = api.createModuleResolver(compilerOptions, {
        resolveModuleName: (moduleName, containingDirectory, resolutionMode) => {
          const resolved = (
            resolutionMode === ModuleKind.CommonJS ? resolveRequire : resolveImport
          )(system, moduleName, `${containingDirectory}/index.js`);
          const fileName =
            resolved !== undefined && /\.[cm]?jsx?$/.test(resolved)
              ? resolved
              : typeScriptResolver.resolveModuleName(
                  moduleName,
                  containingDirectory,
                  resolutionMode,
                ).resolvedModule?.resolvedFileName;
          return fileName === undefined ? undefined : { resolvedFileName: fileName };
        },
      });
      const program = api.createSnapshot({
        createPrograms: [
          { rootFiles: [path, ...callers], compilerOptions, options: { moduleResolver } },
        ],
      }).operation.createdPrograms[0];
      const checker = program.getProject().checker;
      const realRoot = root === undefined ? undefined : system.realpath(root);
      const fileNames =
        realRoot === undefined || callers.length === 0
          ? [path]
          : program.getSourceFileNames().filter((fileName) => {
              const realFile = system.realpath(fileName);
              return (
                !/\.d\.(?:[^/]*\.)?[cm]?ts$/.test(fileName) &&
                !/\.test-d\.[cm]?tsx?$/.test(fileName) &&
                !(
                  realFile.startsWith(`${realRoot}/`) ? realFile.slice(realRoot.length) : realFile
                ).includes("/node_modules/")
              );
            });
      const callerFiles = api
        .batch(...fileNames.map((fileName) => program.getSourceFile.gen(fileName)))
        .flatMap((file) => (file === undefined ? [] : [getCallerFile(file)]));
      const calls = callerFiles.flatMap((caller) =>
        caller.calls.flatMap((call) => {
          const name = getCalleeName(call);
          return name === undefined || (!names.has(name) && !caller.imported.has(name))
            ? []
            : [{ caller, call, name }];
        }),
      );
      const callees = checker.getSymbolAtLocation(
        calls.map((entry) => {
          const callee = skipCasts(entry.call.expression);
          return isPropertyAccessExpression(callee) ? callee.name : callee;
        }),
      );
      const reach = (symbol: Symbol | undefined, visited: Set<number>, reached: Set<string>) => {
        if (symbol === undefined || visited.has(symbol.id)) return;
        visited.add(symbol.id);
        const resolved =
          symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        for (const handle of resolved.declarations) {
          const declaration = handle.resolve();
          if (declaration === undefined) continue;
          if (isShorthandPropertyAssignment(declaration)) {
            reach(checker.getShorthandAssignmentValueSymbol(declaration), visited, reached);
            continue;
          }
          const value = getDeclaredValue(declaration);
          if (value === undefined) continue;
          if (isFunctionLike(value))
            reached.add(getSpanKey(system.realpath(value.getSourceFile().fileName), value));
          else if (isIdentifier(value)) reach(checker.getSymbolAtLocation(value), visited, reached);
        }
      };
      return calls.map((entry, index): CallerCall => {
        const reached = new Set<string>();
        reach(callees[index], new Set(), reached);
        const args: LiteralValue[] = [];
        for (const argument of entry.call.arguments) {
          const value = isSpreadElement(argument) ? undefined : getLiteral(checker, argument);
          if (value === undefined) break;
          args.push(value);
        }
        const fileName =
          system.realpath(entry.caller.file.fileName) === realPath
            ? path
            : entry.caller.file.fileName;
        return {
          name: entry.name,
          isImported: entry.caller.imported.has(entry.name),
          reached,
          site:
            args.length < entry.call.arguments.length
              ? undefined
              : {
                  origin: `${root !== undefined && fileName.startsWith(`${root}/`) ? fileName.slice(root.length + 1) : fileName}:${entry.caller.file.getLineAndCharacterOfPosition(entry.call.getStart()).line + 1}`,
                  args,
                },
        };
      });
    } finally {
      api.close();
    }
  };
  return (target: ts.Node, targetNames: ReadonlySet<string>): CallSite[] => {
    if (target.getSourceFile() !== checked.sourceFile) return [];
    const targetKey = getSpanKey(realPath, target);
    const sites: CallSite[] = [];
    for (const call of (found ??= load()))
      if (
        (targetNames.has(call.name) || call.isImported) &&
        call.reached.has(targetKey) &&
        call.site !== undefined
      )
        sites.push(call.site);
    return sites;
  };
};
