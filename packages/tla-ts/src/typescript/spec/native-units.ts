import ts from "@typescript/typescript6";
import { hasModifier } from "../context";
import { getAssignedTarget } from "../early-errors";
import { parseFile } from "../program";
import type { ProgramSystem } from "../system";
import { getWritten, getWrittenRoots } from "./frame";
import { isFreezing } from "./lowered";
import { createModuleResolver } from "./resolve";

export type FunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

type Definition = ts.Expression | FunctionNode | ts.ClassDeclaration;

export interface NativeUnit {
  functions: ReadonlyMap<string, FunctionNode>;
  constants: ReadonlyMap<string, ts.Expression>;
  classes: ReadonlyMap<string, ts.ClassDeclaration>;
  declared: ReadonlySet<string>;
  topLevel: ReadonlySet<string>;
  innerScopes: ReadonlyMap<string, readonly ts.Node[]>;
  isEntry: boolean;
}

interface ImportedName {
  specifier: ts.StringLiteralLike;
  name: string;
}

interface UnitFile {
  unit: NativeUnit;
  source: ts.SourceFile;
  names: ReadonlySet<string>;
  functionNames: ReadonlySet<string>;
  imports: ReadonlyMap<string, ImportedName>;
  exports: ReadonlyMap<string, string>;
  forwarded: ReadonlyMap<string, ImportedName>;
  stars: readonly ts.StringLiteralLike[];
}

export const isPrimitive = (node: ts.Expression): boolean =>
  ts.isStringLiteral(node) ||
  ts.isNoSubstitutionTemplateLiteral(node) ||
  ts.isNumericLiteral(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword ||
  ((ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) &&
    isPrimitive(node.expression)) ||
  (ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(node.operand));

const isFrozen = (node: ts.Expression): boolean => {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
    return isFrozen(node.expression);
  if (isPrimitive(node)) return true;
  if (!isFreezing(node)) return false;
  const value = node.arguments.at(0);
  return value !== undefined && ts.isArrayLiteralExpression(value)
    ? value.elements.every(isFrozen)
    : value !== undefined &&
        ts.isObjectLiteralExpression(value) &&
        value.properties.every(
          (property) =>
            ts.isPropertyAssignment(property) &&
            !ts.isComputedPropertyName(property.name) &&
            isFrozen(property.initializer),
        );
};

const getScopeNode = (declaration: ts.NamedDeclaration): ts.Node | undefined => {
  if (ts.isFunctionExpression(declaration) || ts.isClassExpression(declaration)) return declaration;
  const isBlockScoped =
    ts.isCatchClause(declaration.parent) ||
    (!ts.isParameter(declaration) &&
      !ts.isBindingElement(declaration) &&
      !ts.isVariableDeclaration(declaration)) ||
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.BlockScoped) !== 0;
  return ts.findAncestor(
    declaration.parent,
    (node) =>
      ts.isFunctionLike(node) ||
      ts.isSourceFile(node) ||
      (isBlockScoped &&
        (ts.isBlock(node) ||
          ts.isCaseBlock(node) ||
          ts.isCatchClause(node) ||
          ts.isIterationStatement(node, false))),
  );
};

const isNamingItself = (node: ts.Node): node is ts.FunctionExpression =>
  ts.isFunctionExpression(node) &&
  !(
    ts.isVariableDeclaration(node.parent) &&
    ts.isIdentifier(node.parent.name) &&
    node.parent.name.text === node.name?.text
  );

const getFileNames = (file: ts.SourceFile) => {
  const declared = new Set<string>();
  const innerScopes = new Map<string, ts.Node[]>();
  const topLevel = new Set<string>();
  const written = new Set<string>();
  const addWritten = (node: ts.Node) => {
    if (ts.isIdentifier(node)) written.add(node.text);
    ts.forEachChild(node, addWritten);
  };
  const visit = (node: ts.Node, isTopLevel: boolean) => {
    const target = getAssignedTarget(node);
    if (target !== undefined) addWritten(target);
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isModuleDeclaration(node) ||
        ts.isImportEqualsDeclaration(node) ||
        ts.isImportClause(node) ||
        ts.isNamespaceImport(node) ||
        ts.isImportSpecifier(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name)
    ) {
      declared.add(node.name.text);
      if (isTopLevel) topLevel.add(node.name.text);
    }
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node) ||
        ts.isFunctionDeclaration(node) ||
        isNamingItself(node) ||
        ts.isClassLike(node) ||
        ts.isEnumDeclaration(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name)
    ) {
      const scopeNode = getScopeNode(node);
      if (scopeNode !== undefined && !ts.isSourceFile(scopeNode)) {
        innerScopes.set(node.name.text, [...(innerScopes.get(node.name.text) ?? []), scopeNode]);
      }
    }
    const isOuter = isTopLevel && !ts.isFunctionLike(node);
    ts.forEachChild(node, (child) => visit(child, isOuter));
  };
  visit(file, true);
  return { declared, innerScopes, topLevel, written };
};

const readUnitFile = (file: ts.SourceFile, isEntry: boolean): UnitFile => {
  const fileNames = getFileNames(file);
  const functions = new Map<string, FunctionNode>();
  const constants = new Map<string, ts.Expression>();
  const classes = new Map<string, ts.ClassDeclaration>();
  const imports = new Map<string, ImportedName>();
  const exports = new Map<string, string>();
  const forwarded = new Map<string, ImportedName>();
  const stars: ts.StringLiteralLike[] = [];
  const names = new Set<string>();
  const functionNames = new Set<string>();
  for (const statement of file.statements) {
    const isExported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    if (ts.isImportDeclaration(statement) && ts.isStringLiteralLike(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (clause === undefined || clause.isTypeOnly) continue;
      const named = clause.namedBindings;
      if (named === undefined || !ts.isNamedImports(named)) continue;
      for (const element of named.elements) {
        imports.set(element.name.text, {
          specifier: statement.moduleSpecifier,
          name: (element.propertyName ?? element.name).text,
        });
      }
    }
    if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      const specifier = statement.moduleSpecifier;
      if (specifier !== undefined && !ts.isStringLiteralLike(specifier)) continue;
      if (statement.exportClause === undefined && specifier !== undefined) stars.push(specifier);
      if (statement.exportClause === undefined || !ts.isNamedExports(statement.exportClause)) {
        continue;
      }
      for (const element of statement.exportClause.elements) {
        const name = (element.propertyName ?? element.name).text;
        if (specifier === undefined) exports.set(element.name.text, name);
        else forwarded.set(element.name.text, { specifier, name });
      }
    }
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      if (statement.body === undefined) continue;
      names.add(statement.name.text);
      functionNames.add(statement.name.text);
      if (isEntry || !fileNames.written.has(statement.name.text)) {
        functions.set(statement.name.text, statement);
      }
      if (isExported && !hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
        exports.set(statement.name.text, statement.name.text);
      }
    }
    if (ts.isClassDeclaration(statement) && statement.name !== undefined) {
      names.add(statement.name.text);
      classes.set(statement.name.text, statement);
      if (isExported && !hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) {
        exports.set(statement.name.text, statement.name.text);
      }
    }
    if (
      ts.isExportAssignment(statement) &&
      (ts.isArrowFunction(statement.expression) || ts.isFunctionExpression(statement.expression))
    ) {
      functions.set("*default*", statement.expression);
    }
    if (!ts.isVariableStatement(statement)) continue;
    const isConst =
      (statement.declarationList.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue;
      const name = declaration.name.text;
      const initializer = declaration.initializer;
      names.add(name);
      if (isExported) exports.set(name, name);
      if (initializer === undefined || !(isConst || isEntry)) continue;
      if (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) {
        if (initializer.name === undefined || initializer.name.text === name) {
          functions.set(name, initializer);
        }
      } else if (isConst && (ts.isRegularExpressionLiteral(initializer) || isFrozen(initializer))) {
        constants.set(name, initializer);
      }
    }
  }
  return {
    unit: {
      functions,
      constants,
      classes,
      declared: fileNames.declared,
      topLevel: fileNames.topLevel,
      innerScopes: fileNames.innerScopes,
      isEntry,
    },
    source: file,
    names,
    functionNames,
    imports,
    exports,
    forwarded,
    stars,
  };
};

const isScript = (path: string) => /(?<!\.d)\.[cm]?[jt]s$/.test(path);

const getRuntimeSpecifier = (statement: ts.Statement) => {
  const specifier =
    (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true) ||
    (ts.isExportDeclaration(statement) && !statement.isTypeOnly)
      ? statement.moduleSpecifier
      : undefined;
  return specifier !== undefined && ts.isStringLiteralLike(specifier) ? specifier : undefined;
};

const isReference = (node: ts.Identifier) => {
  const parent = node.parent;
  return (
    ts.isShorthandPropertyAssignment(parent) ||
    (!ts.isImportSpecifier(parent) &&
      !ts.isExportSpecifier(parent) &&
      !("name" in parent && parent.name === node))
  );
};

export const createNativeUnits = (entry: ts.SourceFile, system: ProgramSystem) => {
  const entryFile = readUnitFile(entry, true);
  const files = new Map<string, UnitFile | undefined>();
  const units = new Map<ts.SourceFile, UnitFile>([[entry, entryFile]]);
  const resolveModule = entry.statements.every(
    (statement) => getRuntimeSpecifier(statement) === undefined,
  )
    ? undefined
    : createModuleResolver(entry.fileName, system);
  const readFile = (specifier: ts.StringLiteralLike) => {
    const path = resolveModule?.(specifier, false).file;
    if (path === undefined || !isScript(path)) return undefined;
    if (files.has(path)) return files.get(path);
    const text = system.readFile(path);
    if (text === undefined) return undefined;
    const source = parseFile(path, text);
    const file = readUnitFile(source, false);
    files.set(path, file);
    units.set(source, file);
    return file;
  };
  const findLocal = (file: UnitFile, name: string, visited: Set<string>) => {
    const node =
      file.unit.functions.get(name) ?? file.unit.constants.get(name) ?? file.unit.classes.get(name);
    if (node !== undefined) return node;
    const imported = file.imports.get(name);
    return imported === undefined ? undefined : findImported(imported, visited);
  };
  const findImported = (imported: ImportedName, visited: Set<string>): Definition | undefined => {
    const file = readFile(imported.specifier);
    if (file === undefined) return undefined;
    return findExport(file, imported.name, visited);
  };
  const findExport = (
    file: UnitFile,
    name: string,
    visited: Set<string>,
  ): Definition | undefined => {
    const key = `${[...units.values()].indexOf(file)} ${name}`;
    if (visited.has(key)) return undefined;
    visited.add(key);
    const local = file.exports.get(name);
    if (local !== undefined) return findLocal(file, local, visited);
    const forwarded = file.forwarded.get(name);
    if (forwarded !== undefined) return findImported(forwarded, visited);
    const found = new Set(
      file.stars.flatMap((specifier) => {
        const node = findImported({ specifier, name }, visited);
        return node === undefined ? [] : [node];
      }),
    );
    return found.size === 1 ? [...found][0] : undefined;
  };
  const getFile = (node: ts.Node) => units.get(node.getSourceFile()) ?? entryFile;
  const isChangingImport = () => {
    const pending: ts.Node[] = [entry];
    const reached = new Set(pending);
    let isChanging = false;
    const reach = (node: ts.Node | undefined) => {
      if (node === undefined || reached.has(node)) return;
      reached.add(node);
      pending.push(node);
    };
    const visit = (node: ts.Node, isLoading: boolean) => {
      const file = getFile(node);
      const target = getAssignedTarget(node) ?? getWritten(node);
      if (target !== undefined && file !== entryFile && !ts.isVariableDeclarationList(target)) {
        isChanging ||= getWrittenRoots(target).some(
          (root) =>
            ts.isIdentifier(root) && (isLoading ? file.functionNames : file.names).has(root.text),
        );
      }
      isChanging ||= ts.isIdentifier(node) && node.text === "eval" && file !== entryFile;
      if (ts.isIdentifier(node) && isReference(node)) reach(findLocal(file, node.text, new Set()));
      if (ts.isStatement(node)) {
        const specifier = getRuntimeSpecifier(node);
        const source = specifier && readFile(specifier)?.source;
        isChanging ||= source !== undefined && !ts.isExternalModule(source);
        reach(source);
      }
      ts.forEachChild(node, (child) => {
        const isUnreached =
          file !== entryFile && [...file.unit.functions.values()].some((inner) => inner === child);
        if (!isUnreached) visit(child, isLoading && !ts.isFunctionLike(child));
      });
    };
    for (const node of pending) visit(node, ts.isSourceFile(node));
    return isChanging;
  };
  const isStartLooping = () => {
    const pending: ts.Node[] = [entry];
    const reached = new Set(pending);
    const reach = (node: ts.Node | undefined) => {
      if (node === undefined || reached.has(node)) return;
      reached.add(node);
      pending.push(node);
    };
    const isLooping = (node: ts.Node): boolean => {
      if (ts.isIterationStatement(node, false)) return true;
      const file = getFile(node);
      if (ts.isIdentifier(node) && isReference(node)) reach(findLocal(file, node.text, new Set()));
      const specifier = ts.isStatement(node) ? getRuntimeSpecifier(node) : undefined;
      if (specifier !== undefined) reach(readFile(specifier)?.source);
      return (
        ts.forEachChild(
          node,
          (child) =>
            ![...file.unit.functions.values()].some((inner) => inner === child) && isLooping(child),
        ) ?? false
      );
    };
    for (const node of pending) if (isLooping(node)) return true;
    return false;
  };
  const isHidden = (node: ts.Identifier) =>
    (getFile(node).unit.innerScopes.get(node.text) ?? []).some(
      (scopeNode) => node.pos >= scopeNode.pos && node.end <= scopeNode.end,
    );
  const findDefinition = (node: ts.Identifier) =>
    isHidden(node) ? undefined : findLocal(getFile(node), node.text, new Set());
  return {
    getUnit: (node: ts.Node) => getFile(node).unit,
    isHidden,
    findDeclaration: (node: ts.Identifier) => {
      const found = findDefinition(node);
      return found !== undefined && ts.isClassDeclaration(found) ? undefined : found;
    },
    findClass: (node: ts.Identifier) => {
      const found = findDefinition(node);
      return found !== undefined && ts.isClassDeclaration(found) ? found : undefined;
    },
    isChangingImport,
    isStartLooping,
    findEntryFunction: (name: string) => entryFile.unit.functions.get(name),
  };
};
