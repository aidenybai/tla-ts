import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { getBoundNames, hasModifier, isImportOrExport } from "../context";
import { parseFile } from "../program";
import { createModuleResolver } from "../spec/resolve";
import type { ProgramSystem } from "../system";
import type { Binding, Heap } from "./heap";
import type { createInterpreter, Scope } from "./interpreter";

const Kind = ts.SyntaxKind;

interface LocalExport {
  kind: "local";
  name: string;
}

interface ForwardedExport {
  kind: "forwarded";
  module: Module;
  /** The other module's name for the export, or undefined for the whole module. */
  name: string | undefined;
}

interface Module {
  file: ts.SourceFile;
  scope: Scope;
  exports: Map<string, LocalExport | ForwardedExport>;
  /** The modules whose exports this one gives too. */
  stars: Module[];
}

const getSpecifier = (statement: ts.Statement) => {
  const specifier =
    ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true
      ? statement.moduleSpecifier
      : ts.isExportDeclaration(statement) && !statement.isTypeOnly
        ? statement.moduleSpecifier
        : undefined;
  return specifier !== undefined && ts.isStringLiteral(specifier) ? specifier : undefined;
};

/** Runs a program's module and every module that it imports, and gives the entry's exports. */
export const runModules = (
  entry: ts.SourceFile,
  system: ProgramSystem,
  heap: Heap,
  interpreter: ReturnType<typeof createInterpreter>,
) => {
  const resolveModule = createModuleResolver(entry.fileName, system);
  const modules = new Map<string, Module>();
  const ordered: Module[] = [];

  const readFile = (path: string, literal: ts.StringLiteral) => {
    const text = system.readFile(path);
    if (text === undefined || /\.(?:json|node|wasm)$/.test(path)) {
      throw new TlaTypeScriptError(`tla-ts can't prove an import of ${literal.text}`, literal);
    }
    const file = parseFile(path, text);
    if (!file.statements.some(isImportOrExport)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove an import of ${literal.text}, which isn't an ES module`,
        literal,
      );
    }
    return file;
  };

  const getImported = (literal: ts.StringLiteral) => {
    const path = resolveModule(literal, false).file;
    if (path === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't load the module ${literal.text}`, literal);
    }
    return modules.get(path) ?? load(path, readFile(path, literal));
  };

  const load = (path: string, file: ts.SourceFile): Module => {
    const module: Module = {
      file,
      scope: interpreter.createModuleScope(),
      exports: new Map(),
      stars: [],
    };
    modules.set(path, module);
    interpreter.declareModule(file, module.scope);
    for (const statement of file.statements) {
      const specifier = getSpecifier(statement);
      if (specifier !== undefined) getImported(specifier);
    }
    ordered.push(module);
    return module;
  };

  const addExports = (module: Module) => {
    const addLocal = (name: string, local = name) =>
      module.exports.set(name, { kind: "local", name: local });
    for (const statement of module.file.statements) {
      if (ts.isExportAssignment(statement)) addLocal("default");
      else if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
        const specifier = getSpecifier(statement);
        const clause = statement.exportClause;
        const from = specifier === undefined ? undefined : getImported(specifier);
        if (clause === undefined) {
          if (from !== undefined) module.stars.push(from);
        } else if (ts.isNamespaceExport(clause)) {
          module.exports.set(clause.name.text, {
            kind: "forwarded",
            module: getPresent(from),
            name: undefined,
          });
        } else {
          for (const element of clause.elements) {
            if (element.isTypeOnly) continue;
            const name = (element.propertyName ?? element.name).text;
            if (from === undefined) addLocal(element.name.text, name);
            else module.exports.set(element.name.text, { kind: "forwarded", module: from, name });
          }
        }
      } else if (hasModifier(statement, Kind.ExportKeyword)) {
        const isDefault = hasModifier(statement, Kind.DefaultKeyword);
        if (ts.isVariableStatement(statement)) {
          for (const declaration of statement.declarationList.declarations) {
            for (const name of getBoundNames(declaration.name)) addLocal(name.text);
          }
        } else if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
          const name = statement.name?.text ?? "default";
          addLocal(isDefault ? "default" : name, name);
        }
      }
    }
  };

  const resolveExport = (
    module: Module,
    name: string,
    seen: ReadonlySet<Module> = new Set(),
  ): Binding | undefined => {
    if (seen.has(module)) return undefined;
    const found = module.exports.get(name);
    if (found?.kind === "local") return module.scope.bindings.get(found.name);
    if (found !== undefined) {
      return found.name === undefined
        ? createNamespaceBinding(found.module, name)
        : resolveExport(found.module, found.name, new Set([...seen, module]));
    }
    if (name === "default") return undefined;
    const starred = module.stars.flatMap(
      (star) => resolveExport(star, name, new Set([...seen, module])) ?? [],
    );
    return new Set(starred).size === 1 ? starred[0] : undefined;
  };

  const getExportNames = (module: Module, seen = new Set<Module>()): string[] => {
    if (seen.has(module)) return [];
    seen.add(module);
    return [
      ...module.exports.keys(),
      ...module.stars.flatMap((star) =>
        getExportNames(star, seen).filter((name) => name !== "default"),
      ),
    ];
  };

  const namespaceBindings = new Map<Module, Binding>();

  const createNamespaceBinding = (module: Module, name: string): Binding => {
    const known = namespaceBindings.get(module);
    if (known !== undefined) return known;
    const binding = heap.createBinding(name, true);
    namespaceBindings.set(module, binding);
    const namespace = heap.createObject("Object", null);
    for (const exported of [...new Set(getExportNames(module))].sort()) {
      const target = resolveExport(module, exported);
      if (target === undefined) continue;
      namespace.properties.set(exported, {
        kind: "accessor",
        get: heap.createFunction(exported, 0, () => interpreter.readBinding(target)),
        set: undefined,
        isEnumerable: true,
        isConfigurable: false,
      });
    }
    namespace.isExtensible = false;
    binding.value = namespace;
    binding.isInitialized = true;
    return binding;
  };

  const linkImports = (module: Module) => {
    for (const statement of module.file.statements) {
      if (!ts.isImportDeclaration(statement)) continue;
      const specifier = getSpecifier(statement);
      const clause = statement.importClause;
      if (specifier === undefined || clause === undefined) continue;
      const from = getImported(specifier);
      const link = (local: ts.Identifier, name: string) => {
        const target = resolveExport(from, name);
        if (target !== undefined) module.scope.bindings.set(local.text, target);
        else if (/\.[cm]?js$/.test(module.file.fileName)) {
          throw new TlaTypeScriptError(`${specifier.text} exports no ${name}`, local);
        }
      };
      if (clause.name !== undefined) link(clause.name, "default");
      const named = clause.namedBindings;
      if (named === undefined) continue;
      if (ts.isNamespaceImport(named)) {
        module.scope.bindings.set(named.name.text, createNamespaceBinding(from, named.name.text));
        continue;
      }
      for (const element of named.elements) {
        if (!element.isTypeOnly) {
          link(element.name, (element.propertyName ?? element.name).text);
        }
      }
    }
  };

  const main = load(entry.fileName, entry);
  for (const module of ordered) addExports(module);
  for (const module of ordered) linkImports(module);
  for (const module of ordered) interpreter.executeModule(module.file, module.scope);
  return new Map(
    [...new Set(getExportNames(main))].flatMap((name): [string, Binding][] => {
      const binding = resolveExport(main, name);
      return binding === undefined ? [] : [[name, binding]];
    }),
  );
};
