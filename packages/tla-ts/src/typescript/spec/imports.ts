import ts from "@typescript/typescript6";
import { hasModifier } from "../context";
import { getCompiledText, parseFile } from "../program";
import type { ProgramSystem } from "../system";
import { createModuleResolver, getModuleFormat, resolveTypedModule } from "./resolve";

export type TopLevelDeclaration =
  | ts.FunctionDeclaration
  | ts.ClassDeclaration
  | ts.VariableDeclaration;

type ImportedName = ts.ImportClause | ts.NamespaceImport | ts.ImportSpecifier;

interface ModuleFile {
  names: Map<string, TopLevelDeclaration | ImportedName>;
  exports: Map<string, ts.Identifier | ts.ExportSpecifier>;
  assigned: Set<string>;
}

const getAssignedNames = (file: ts.SourceFile) => {
  const assigned = new Set<string>();
  const addNames = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) assigned.add(node.text);
    ts.forEachChild(node, addNames);
  };
  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      addNames(node.left);
    }
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      if (!ts.isVariableDeclarationList(node.initializer)) addNames(node.initializer);
    }
    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      addNames(node.operand);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return assigned;
};

const isImportedName = (node: TopLevelDeclaration | ImportedName): node is ImportedName =>
  ts.isImportClause(node) || ts.isNamespaceImport(node) || ts.isImportSpecifier(node);

const readModuleFile = (file: ts.SourceFile): ModuleFile => {
  const names: ModuleFile["names"] = new Map();
  const exports: ModuleFile["exports"] = new Map();
  for (const statement of file.statements) {
    const isExported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      names.set(statement.name.text, statement);
      if (isExported) {
        const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
        exports.set(isDefault ? "default" : statement.name.text, statement.name);
      }
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        names.set(declaration.name.text, declaration);
        if (isExported) exports.set(declaration.name.text, declaration.name);
      }
    }
    if (ts.isImportDeclaration(statement) && statement.importClause !== undefined) {
      const clause = statement.importClause;
      const named = clause.namedBindings;
      if (clause.name !== undefined) names.set(clause.name.text, clause);
      if (named !== undefined && ts.isNamespaceImport(named)) names.set(named.name.text, named);
      if (named !== undefined && ts.isNamedImports(named)) {
        for (const element of named.elements) names.set(element.name.text, element);
      }
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        exports.set(element.name.text, element);
      }
    }
  }
  return { names, exports, assigned: getAssignedNames(file) };
};

const getSpecifier = (node: ts.Node): ts.StringLiteral | undefined =>
  (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
  node.moduleSpecifier !== undefined
    ? ts.isStringLiteral(node.moduleSpecifier)
      ? node.moduleSpecifier
      : undefined
    : node.parent === undefined
      ? undefined
      : getSpecifier(node.parent);

export interface Imports {
  getDeclaration: (file: ts.SourceFile, name: string) => TopLevelDeclaration | undefined;
  getFunction: (
    file: ts.SourceFile,
    name: string,
  ) => ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | undefined;
  hasTopLevelName: (file: ts.SourceFile, name: string) => boolean;
}

export const createImports = (entry: ts.SourceFile, system: ProgramSystem): Imports => {
  const resolveModule = createModuleResolver(entry.fileName, system);
  const files = new Map([[system.realpath(system.resolvePath(entry.fileName)), entry]]);
  const modules = new Map<ts.SourceFile, ModuleFile>();
  const getModule = (file: ts.SourceFile) => {
    const module = modules.get(file) ?? readModuleFile(file);
    modules.set(file, module);
    return module;
  };
  const loadFile = (specifier: ts.StringLiteral) => {
    if (!/^\.\.?\//.test(specifier.text)) return undefined;
    const found = resolveTypedModule(resolveModule, specifier, false, entry.fileName, system);
    if (found === undefined || !/\.m?[jt]s$/.test(found)) return undefined;
    const path = system.realpath(system.resolvePath(found));
    const known = files.get(path);
    if (known !== undefined) return known;
    const text = system.readFile(path);
    if (text === undefined || getModuleFormat(path, text, system) !== "module") return undefined;
    const file = parseFile(path, getCompiledText(path, text, system));
    files.set(path, file);
    return file;
  };
  const getExported = (
    file: ts.SourceFile,
    name: string,
    visited: ReadonlySet<ts.Node>,
  ): TopLevelDeclaration | undefined => {
    const exported = getModule(file).exports.get(name);
    if (exported === undefined || visited.has(exported)) return undefined;
    const next = new Set([...visited, exported]);
    if (ts.isIdentifier(exported)) return getNamed(file, exported.text, next);
    const local = (exported.propertyName ?? exported.name).text;
    const specifier = getSpecifier(exported);
    if (specifier === undefined) return getNamed(file, local, next);
    const target = loadFile(specifier);
    return target === undefined ? undefined : getExported(target, local, next);
  };
  const getNamed = (
    file: ts.SourceFile,
    name: string,
    visited: ReadonlySet<ts.Node>,
  ): TopLevelDeclaration | undefined => {
    const declared = getModule(file).names.get(name);
    if (declared === undefined || !isImportedName(declared)) return declared;
    if (ts.isNamespaceImport(declared)) return undefined;
    const specifier = getSpecifier(declared);
    const target = specifier === undefined ? undefined : loadFile(specifier);
    return target === undefined
      ? undefined
      : getExported(
          target,
          ts.isImportClause(declared) ? "default" : (declared.propertyName ?? declared.name).text,
          visited,
        );
  };
  const getDeclaration = (file: ts.SourceFile, name: string) => getNamed(file, name, new Set());
  return {
    getDeclaration,
    getFunction: (file, name) => {
      const declaration = getDeclaration(file, name);
      if (
        declaration?.name === undefined ||
        getModule(declaration.getSourceFile()).assigned.has(declaration.name.getText())
      ) {
        return undefined;
      }
      if (ts.isFunctionDeclaration(declaration)) return declaration;
      const initializer = ts.isVariableDeclaration(declaration)
        ? declaration.initializer
        : undefined;
      return initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        ? initializer
        : undefined;
    },
    hasTopLevelName: (file, name) => getModule(file).names.has(name),
  };
};
