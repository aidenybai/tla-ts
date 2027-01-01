import ts from "@typescript/typescript6";
import { findPackageDirectory, readPackage } from "../common-js";
import type { LiteralValue } from "../../literals";
import { isJavaScriptFile, skipCasts } from "../context";
import {
  findCallerProgram,
  followImports,
  isGlobalAugmentation,
  type Library,
  type ProgramText,
} from "../program";
import type { ProgramSystem } from "../system";

export interface CallSite {
  path: string;
  origin: string;
  args: LiteralValue[];
  isConditional: boolean;
}

interface CheckedProgram {
  sourceFile: ts.SourceFile;
  sourceFiles: readonly ts.SourceFile[];
  checker: ts.TypeChecker;
}

interface CallTarget {
  node: ts.Node;
  names: ReadonlySet<string>;
}

interface CallSearch {
  checked: CheckedProgram;
  source: string;
  path: string;
  targets: readonly CallTarget[];
  names: ReadonlySet<string>;
  library: Library | undefined;
  system: ProgramSystem;
}

interface ProjectFile extends ProgramText {
  isMentioningModule: boolean;
}

interface CallerProgram {
  checker: ts.TypeChecker;
  files: CallerFile[];
}

interface CallerFile {
  file: ts.SourceFile;
  calls: ts.CallExpression[];
  imported: Set<string>;
  assignments: ts.BinaryExpression[];
}

const CODE_EXTENSIONS = [".js", ".cjs", ".mjs", ".jsx", ".ts", ".cts", ".mts", ".tsx"];

const MIN_CALLERS = 200;
const SHORT_CIRCUITS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);
const EXPORTS_NAMES = new Set(["exports", "module"]);
const GLOBAL_NAMES = new Set(["global", "globalThis", "self", "window"]);
const SCOPE_TEXT = /\b(?:global|globalThis|module|namespace|self|window)\b/;

const getCalleeName = (call: ts.CallExpression) => {
  const callee = skipCasts(call.expression);
  return ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : undefined;
};

const isModuleValue = (node: ts.Expression): boolean => {
  const inner = skipCasts(node);
  return ts.isAwaitExpression(inner) || ts.isPropertyAccessExpression(inner)
    ? isModuleValue(inner.expression)
    : ts.isCallExpression(inner) &&
        (inner.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(inner.expression) && inner.expression.text === "require"));
};

const getCallerFile = (file: ts.SourceFile): CallerFile => {
  const calls: ts.CallExpression[] = [];
  const imported = new Set<string>();
  const assignments: ts.BinaryExpression[] = [];
  const isJavaScript = isJavaScriptFile(file.fileName);
  const bind = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) imported.add(name.text);
    else if (ts.isObjectBindingPattern(name))
      for (const element of name.elements)
        if (ts.isIdentifier(element.name)) imported.add(element.name.text);
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) calls.push(node);
    if (
      isJavaScript &&
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      !ts.isIdentifier(node.left) &&
      isMemberOf(node.left, GLOBAL_NAMES)
    )
      assignments.push(node);
    if (ts.isImportClause(node) && node.name !== undefined) imported.add(node.name.text);
    if (
      ts.isNamespaceImport(node) ||
      ts.isImportSpecifier(node) ||
      ts.isImportEqualsDeclaration(node)
    )
      imported.add(node.name.text);
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      isModuleValue(node.initializer)
    )
      bind(node.name);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { file, calls, imported, assignments };
};

const isCalling = (file: ts.SourceFile, names: ReadonlySet<string>, isDefaultExported: boolean) => {
  const callees = new Set(names);
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) calls.push(node);
    if (ts.isImportClause(node) && node.name !== undefined && isDefaultExported)
      callees.add(node.name.text);
    if (ts.isImportEqualsDeclaration(node)) callees.add(node.name.text);
    if (ts.isImportSpecifier(node) && names.has((node.propertyName ?? node.name).text))
      callees.add(node.name.text);
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer !== undefined &&
      isModuleValue(node.initializer)
    ) {
      if (ts.isIdentifier(node.name)) callees.add(node.name.text);
      else if (ts.isObjectBindingPattern(node.name))
        for (const element of node.name.elements) {
          const property = element.propertyName ?? element.name;
          if (
            ts.isIdentifier(element.name) &&
            (!(ts.isIdentifier(property) || ts.isStringLiteral(property)) ||
              names.has(property.text))
          )
            callees.add(element.name.text);
        }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return calls.some((call) => {
    const name = getCalleeName(call);
    return name !== undefined && callees.has(name);
  });
};

const getLiteral = (checker: ts.TypeChecker, node: ts.Expression): LiteralValue | undefined => {
  const inner = skipCasts(node);
  if (ts.isStringLiteralLike(inner)) return { kind: "primitive", value: inner.text };
  if (ts.isNumericLiteral(inner)) return { kind: "primitive", value: Number(inner.text) };
  if (
    ts.isPrefixUnaryExpression(inner) &&
    inner.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(inner.operand)
  )
    return { kind: "primitive", value: -Number(inner.operand.text) };
  if (inner.kind === ts.SyntaxKind.TrueKeyword) return { kind: "primitive", value: true };
  if (inner.kind === ts.SyntaxKind.FalseKeyword) return { kind: "primitive", value: false };
  if (inner.kind === ts.SyntaxKind.NullKeyword) return { kind: "primitive", value: null };
  if (ts.isIdentifier(inner))
    return inner.text === "undefined" &&
      (checker.getSymbolAtLocation(inner)?.declarations ?? []).length === 0
      ? { kind: "primitive", value: undefined }
      : undefined;
  if (ts.isArrayLiteralExpression(inner)) {
    const elements: LiteralValue[] = [];
    for (const element of inner.elements) {
      const value = ts.isSpreadElement(element) ? undefined : getLiteral(checker, element);
      if (value === undefined) return undefined;
      elements.push(value);
    }
    return { kind: "array", elements };
  }
  if (!ts.isObjectLiteralExpression(inner)) return undefined;
  const entries = new Map<string, LiteralValue>();
  for (const property of inner.properties) {
    const key =
      ts.isPropertyAssignment(property) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))
        ? property.name.text
        : undefined;
    const value =
      ts.isPropertyAssignment(property) &&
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

const canExit = (node: ts.Node): boolean =>
  ts.isReturnStatement(node) ||
  ts.isThrowStatement(node) ||
  (!ts.isFunctionLike(node) && (ts.forEachChild(node, canExit) ?? false));

const isBehindCondition = (node: ts.Node): boolean => {
  const parent = node.parent;
  if (ts.isFunctionLike(node) || ts.isSourceFile(node)) return false;
  return (
    (ts.isIfStatement(parent) && node !== parent.expression) ||
    (ts.isWhileStatement(parent) &&
      node !== parent.expression &&
      parent.expression.kind !== ts.SyntaxKind.TrueKeyword) ||
    (ts.isForStatement(parent) &&
      parent.condition !== undefined &&
      node !== parent.initializer &&
      node !== parent.condition) ||
    ((ts.isForInStatement(parent) || ts.isForOfStatement(parent)) && node === parent.statement) ||
    (ts.isConditionalExpression(parent) && node !== parent.condition) ||
    (ts.isBinaryExpression(parent) &&
      node === parent.right &&
      SHORT_CIRCUITS.has(parent.operatorToken.kind)) ||
    (ts.isOptionalChain(parent) && node !== parent.expression) ||
    ((ts.isParameter(parent) || ts.isBindingElement(parent)) && node === parent.initializer) ||
    ts.isDefaultClause(parent) ||
    (ts.isCaseClause(parent) && node !== parent.expression) ||
    ts.isCatchClause(parent) ||
    (ts.isBlock(parent) &&
      parent.statements.some((statement) => statement.end <= node.pos && canExit(statement))) ||
    isBehindCondition(parent)
  );
};

const getDeclaredValue = (declaration: ts.Declaration): ts.Node | undefined => {
  if (ts.isFunctionLike(declaration)) return declaration;
  if (ts.isVariableDeclaration(declaration))
    return declaration.initializer === undefined ? undefined : skipCasts(declaration.initializer);
  if (ts.isPropertyAssignment(declaration)) return skipCasts(declaration.initializer);
  if (ts.isExportAssignment(declaration)) return skipCasts(declaration.expression);
  if (ts.isBinaryExpression(declaration)) return skipCasts(declaration.right);
  return ts.isPropertyAccessExpression(declaration) &&
    ts.isBinaryExpression(declaration.parent) &&
    declaration.parent.left === declaration
    ? skipCasts(declaration.parent.right)
    : undefined;
};

const getAssignedName = (node: ts.Node) =>
  ts.isPropertyAccessExpression(node)
    ? node.name.text
    : ts.isIdentifier(node) || ts.isStringLiteralLike(node)
      ? node.text
      : undefined;

const isMemberOf = (node: ts.Expression, owners: ReadonlySet<string>): boolean =>
  ts.isIdentifier(node)
    ? owners.has(node.text)
    : (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      isMemberOf(node.expression, owners);

const getGlobalPath = (checker: ts.TypeChecker, node: ts.Expression): string | undefined => {
  if (ts.isIdentifier(node)) {
    const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
    return declarations.some((declaration) => !declaration.getSourceFile().isDeclarationFile)
      ? undefined
      : GLOBAL_NAMES.has(node.text)
        ? ""
        : `.${node.text}`;
  }
  const name = ts.isPropertyAccessExpression(node)
    ? node.name.text
    : ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : undefined;
  const owner =
    name !== undefined &&
    (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      ? getGlobalPath(checker, node.expression)
      : undefined;
  return owner === undefined ? undefined : `${owner}.${name}`;
};

const isRenaming = (
  file: ts.SourceFile,
  names: ReadonlySet<string>,
  bound: ReadonlySet<string>,
) => {
  const isRenamed = (original: ts.Node | undefined, renamed: ts.Node) => {
    const name = original === undefined ? undefined : getAssignedName(original);
    return name !== undefined && names.has(name) && name !== getAssignedName(renamed);
  };
  const isPassed = (value: ts.Expression | undefined, renamed: ts.Node, isMember: boolean) => {
    if (value === undefined) return false;
    const inner = skipCasts(value);
    return (
      (ts.isIdentifier(inner) ? bound.has(inner.text) : isMember || isModuleValue(inner)) &&
      isRenamed(inner, renamed)
    );
  };
  const visit = (node: ts.Node): boolean => {
    if (ts.isImportSpecifier(node) || ts.isExportSpecifier(node))
      return isRenamed(node.propertyName, node.name);
    if (
      (ts.isImportEqualsDeclaration(node) &&
        ts.isQualifiedName(node.moduleReference) &&
        isRenamed(node.moduleReference.right, node.name)) ||
      (ts.isVariableDeclaration(node) &&
        ts.isObjectBindingPattern(node.name) &&
        node.initializer !== undefined &&
        isModuleValue(node.initializer) &&
        node.name.elements.some((element) => isRenamed(element.propertyName, element.name))) ||
      (ts.isVariableDeclaration(node) && isPassed(node.initializer, node.name, false)) ||
      (ts.isPropertyAssignment(node) && isPassed(node.initializer, node.name, false)) ||
      (ts.isExportAssignment(node) && isPassed(node.expression, node, true)) ||
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        isPassed(node.right, node.left, isMemberOf(node.left, EXPORTS_NAMES)))
    )
      return true;
    return ts.forEachChild(node, visit) ?? false;
  };
  return visit(file);
};

const isExtendingScope = (file: ts.SourceFile) => {
  const visit = (node: ts.Node, isAugmentation: boolean): boolean => {
    if (
      ts.isNamespaceExportDeclaration(node) ||
      (isAugmentation && (ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node))) ||
      (ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        !ts.isIdentifier(node.left) &&
        isJavaScriptFile(file.fileName) &&
        isMemberOf(node.left, GLOBAL_NAMES))
    )
      return true;
    const isAugmenting =
      isAugmentation ||
      (ts.isModuleDeclaration(node) &&
        (ts.isStringLiteral(node.name) || isGlobalAugmentation(node)));
    return ts.forEachChild(node, (child) => visit(child, isAugmenting)) ?? false;
  };
  return visit(file, false);
};

export const findCallSites = (search: CallSearch): CallSite[][] => {
  const checked = search.checked;
  const path = search.path;
  const system = search.system;
  const targets = search.targets.filter(
    (target) => target.node.getSourceFile() === checked.sourceFile,
  );
  if (targets.length === 0) return search.targets.map(() => []);
  const realPath = system.realpath(path);
  const exports = checked.checker.getSymbolAtLocation(checked.sourceFile)?.exports;
  const isDefaultExported =
    exports === undefined ||
    exports.has(ts.InternalSymbolName.Default) ||
    exports.has(ts.InternalSymbolName.ExportEquals);
  const root = findPackageDirectory(system, path);
  const packageName = root === undefined ? undefined : readPackage(system, root)?.name;
  const base = path.slice(path.lastIndexOf("/") + 1).replace(/\.[cm]?[jt]sx?$/, "");
  const files = (
    root === undefined ? [] : system.readDirectory(root, CODE_EXTENSIONS, ["**/node_modules"])
  ).flatMap((caller): ProjectFile[] => {
    if (/\.d\.[^/]*$|\.test-d\.[cm]?tsx?$/.test(caller) || system.realpath(caller) === realPath)
      return [];
    const text = system.readFile(caller) ?? "";
    return [
      {
        path: caller,
        text,
        isMentioningModule:
          text.includes(base) || (typeof packageName === "string" && text.includes(packageName)),
      },
    ];
  });
  const realRoot = root === undefined ? undefined : system.realpath(root);
  const getPackagePath = (realFile: string) =>
    realRoot !== undefined && realFile.startsWith(`${realRoot}/`)
      ? realFile.slice(realRoot.length)
      : undefined;
  const isDependency = (realFile: string) =>
    (getPackagePath(realFile) ?? realFile).includes("/node_modules/");
  const load = (
    candidates: readonly ProjectFile[],
    isCaller: (file: ts.SourceFile) => boolean,
  ): CallerProgram => {
    const program =
      candidates.length === 0
        ? undefined
        : findCallerProgram({
            entry: { path, text: search.source },
            candidates,
            checkedFiles: checked.sourceFiles,
            isCaller,
            library: search.library,
            system,
          });
    if (root === undefined || program === undefined)
      return { checker: checked.checker, files: [getCallerFile(checked.sourceFile)] };
    return {
      checker: program.getTypeChecker(),
      files: program
        .getSourceFiles()
        .filter(
          (file) =>
            !file.isDeclarationFile &&
            !/\.test-d\.[cm]?tsx?$/.test(file.fileName) &&
            !isDependency(system.realpath(file.fileName)),
        )
        .map(getCallerFile),
    };
  };
  const findSites = (loaded: CallerProgram, target: CallTarget): CallSite[] => {
    const checker = loaded.checker;
    const isTarget = (node: ts.Node) =>
      node.pos === target.node.pos &&
      node.end === target.node.end &&
      node.kind === target.node.kind &&
      system.realpath(node.getSourceFile().fileName) === realPath;
    const reachesTarget = (symbol: ts.Symbol | undefined, visited: Set<ts.Symbol>): boolean => {
      if (symbol === undefined || visited.has(symbol)) return false;
      visited.add(symbol);
      const resolved =
        symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      return (resolved.declarations ?? []).some((declaration) => {
        if (ts.isShorthandPropertyAssignment(declaration))
          return reachesTarget(checker.getShorthandAssignmentValueSymbol(declaration), visited);
        const value = getDeclaredValue(declaration);
        return (
          value !== undefined &&
          (isTarget(value) ||
            (ts.isIdentifier(value) &&
              reachesTarget(checker.getSymbolAtLocation(value), visited)) ||
            (ts.isPropertyAccessExpression(value) &&
              isModuleValue(value) &&
              reachesTarget(checker.getSymbolAtLocation(value.name), visited)))
        );
      });
    };
    // HACK: TypeScript 7 no longer declares the names that JavaScript assigns to the global object.
    const reachesTargetGlobally = (callee: ts.Expression) => {
      const name = getGlobalPath(checker, callee);
      return (
        name !== undefined &&
        loaded.files.some((file) =>
          file.assignments.some((assignment) => {
            const value = skipCasts(assignment.right);
            return (
              getGlobalPath(checker, assignment.left) === name &&
              (isTarget(value) ||
                (ts.isIdentifier(value) &&
                  reachesTarget(checker.getSymbolAtLocation(value), new Set())))
            );
          }),
        )
      );
    };
    const sites: CallSite[] = [];
    for (const caller of loaded.files) {
      for (const call of caller.calls) {
        const name = getCalleeName(call);
        if (name === undefined || (!target.names.has(name) && !caller.imported.has(name))) continue;
        const args: LiteralValue[] = [];
        for (const argument of call.arguments) {
          const value = ts.isSpreadElement(argument) ? undefined : getLiteral(checker, argument);
          if (value === undefined) break;
          args.push(value);
        }
        if (args.length < call.arguments.length) continue;
        const callee = skipCasts(call.expression);
        const symbol = checker.getSymbolAtLocation(
          ts.isPropertyAccessExpression(callee) ? callee.name : callee,
        );
        const isReached =
          symbol === undefined ? reachesTargetGlobally(callee) : reachesTarget(symbol, new Set());
        if (!isReached) continue;
        const fileName = caller.file.fileName;
        sites.push({
          path: fileName,
          origin: `${root !== undefined && fileName.startsWith(`${root}/`) ? fileName.slice(root.length + 1) : fileName}:${caller.file.getLineAndCharacterOfPosition(call.getStart()).line + 1}`,
          args,
          isConditional: isBehindCondition(call),
        });
      }
    }
    return sites;
  };
  const findAll = (loaded: CallerProgram) =>
    search.targets.map((target) => (targets.includes(target) ? findSites(loaded, target) : []));
  const isMentioning = (file: ProgramText, names: ReadonlySet<string>) =>
    [...names].some((name) => file.text.includes(name));
  const callers = files.filter(
    (file) => file.isMentioningModule && isMentioning(file, search.names),
  );
  const findNarrowly = (): CallSite[][] | undefined => {
    const names = new Set(targets.flatMap((target) => [...target.names]));
    if (
      callers.length < MIN_CALLERS ||
      isDefaultExported ||
      names.size === search.names.size ||
      targets.some((target) => target.names.size === 0) ||
      isRenaming(checked.sourceFile, names, names)
    )
      return undefined;
    const listed = new Set(files.map((file) => system.realpath(file.path)));
    const reached = followImports({
      entry: path,
      files: callers,
      library: search.library,
      system,
    });
    const needsWholeSearch = (realFile: string, given: ProgramText) => {
      if (realFile === realPath) return false;
      const isNamed = isMentioning(given, names);
      const isOwnFile = !isDependency(realFile);
      const mayExtend = (isNamed || isOwnFile) && SCOPE_TEXT.test(given.text);
      const mayCall = isNamed && !listed.has(realFile);
      if (!mayExtend && !mayCall) return false;
      const file = ts.createSourceFile(given.path, given.text, ts.ScriptTarget.Latest);
      return (
        (mayExtend && isExtendingScope(file)) ||
        (mayCall &&
          (isRenaming(file, names, getCallerFile(file).imported) ||
            (isOwnFile && getPackagePath(realFile) === undefined && isCalling(file, names, false))))
      );
    };
    if (
      reached === undefined ||
      [...reached.files].some((entry) => needsWholeSearch(entry[0], entry[1]))
    )
      return undefined;
    const candidates = files.filter((file) => isMentioning(file, names));
    const mentioningModule = new Set(
      candidates.filter((file) => file.isMentioningModule).map((file) => file.path),
    );
    let isUnsure = false;
    const loaded = load(candidates, (file) => {
      if (isUnsure) return false;
      const isCaller = isCalling(file, names, false);
      isUnsure =
        isRenaming(file, names, getCallerFile(file).imported) ||
        (isCaller && !mentioningModule.has(file.fileName));
      return isCaller && !isUnsure;
    });
    if (isUnsure) return undefined;
    const found = findAll(loaded);
    const entryIndex = loaded.files.findIndex((caller) => caller.file.fileName === path);
    const isOrderKnown = found.every((sites) => {
      const paths = new Set(sites.map((site) => site.path));
      const later = loaded.files
        .slice(entryIndex + 1)
        .filter((caller) => paths.has(caller.file.fileName));
      return (
        later.length < 2 ||
        later.every(
          (caller) =>
            mentioningModule.has(caller.file.fileName) &&
            !reached.imported.has(system.realpath(caller.file.fileName)),
        )
      );
    });
    return isOrderKnown ? found : undefined;
  };
  return (
    findNarrowly() ??
    findAll(load(callers, (file) => isCalling(file, search.names, isDefaultExported)))
  );
};
