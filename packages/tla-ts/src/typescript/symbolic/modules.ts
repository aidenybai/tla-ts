import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { isNodeModule } from "../common-js";
import { getBoundNames, hasModifier } from "../context";
import { parseFile } from "../program";
import { parseCommonJs } from "../spec/cjs-lexer";
import { createModuleResolver, getModuleFormat } from "../spec/resolve";
import type { ProgramSystem } from "../system";
import type { Realm } from "./builtins";
import { listNothing, type Heap } from "./heap";
import type { createInterpreter, Scope } from "./interpreter";
import { createDataProperty, JsObject, type Binding, type JsValue } from "./values";

const IS_REQUIRE = true;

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

interface ImportedName {
  local: ts.Identifier;
  specifier: string;
  target: ForwardedExport;
}

interface EcmaModule {
  kind: "module";
  file: ts.SourceFile;
  scope: Scope;
  exports: Map<string, LocalExport | ForwardedExport>;
  /** The modules whose exports this one gives too. */
  stars: Module[];
  isExecuted: boolean;
}

interface CommonJsModule {
  kind: "commonjs";
  path: string;
  /** The module object, whose exports property holds what the module gives. */
  object: JsObject;
  /** What an import binds of the module, which Node reads once the module has run. */
  bindings: Map<string, Binding>;
  isExecuted: boolean;
}

interface HostModule {
  kind: "host";
  object: JsObject;
}

type Module = EcmaModule | CommonJsModule | HostModule;

const getSpecifier = (statement: ts.Statement) => {
  const specifier =
    ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true
      ? statement.moduleSpecifier
      : ts.isExportDeclaration(statement) && !statement.isTypeOnly
        ? statement.moduleSpecifier
        : undefined;
  return specifier !== undefined && ts.isStringLiteral(specifier) ? specifier : undefined;
};

/** Creates the specifier of a require that a file runs. */
export const createRequireLiteral = (path: string, specifier: string) => {
  const statement = ts.createSourceFile(
    path,
    `require(${JSON.stringify(specifier)})`,
    ts.ScriptTarget.ESNext,
    true,
  ).statements[0];
  const call = ts.isExpressionStatement(statement) ? statement.expression : undefined;
  const literal = call !== undefined && ts.isCallExpression(call) ? call.arguments[0] : undefined;
  return getPresent(literal !== undefined && ts.isStringLiteral(literal) ? literal : undefined);
};

export type FileParser = (path: string, text: string) => ts.SourceFile;

/** Creates a parser that reads each file of the packages once, however often the program runs. */
export const createFileParser = (): FileParser => {
  const files = new Map<string, ts.SourceFile>();
  return (path, text) => {
    const known = files.get(path);
    if (known !== undefined) return known;
    const file = parseFile(path, text);
    files.set(path, file);
    return file;
  };
};

/** Runs a program's module and every module that it imports, and gives the entry's exports and each module's scope. */
export const runModules = (
  entry: ts.SourceFile,
  sourceFiles: readonly ts.SourceFile[],
  system: ProgramSystem,
  heap: Heap,
  realm: Realm,
  interpreter: ReturnType<typeof createInterpreter>,
  parse: FileParser,
) => {
  const resolveModule = createModuleResolver(entry.fileName, system);
  const modules = new Map<string, Module>();
  let pending: EcmaModule[] = [];

  const readFile = (path: string, literal: ts.StringLiteral) => {
    const text = system.readFile(path);
    if (text === undefined || /\.(?:node|wasm)$/.test(path)) {
      throw new TlaTypeScriptError(`tla-ts can't prove an import of ${literal.text}`, literal);
    }
    return text;
  };

  const addHostModule = (literal: ts.StringLiteral): HostModule => {
    const object = realm.getHostModule(literal.text);
    if (object === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't load the module ${literal.text}`, literal);
    }
    return { kind: "host", object };
  };

  const getModule = (
    literal: ts.StringLiteral,
    options: { isRequire: boolean },
  ): Module | undefined => {
    if (isNodeModule(literal.text)) return addHostModule(literal);
    const resolved = resolveModule(literal, options.isRequire);
    const path = resolved.file;
    if (path === undefined) {
      if (options.isRequire && resolved.failure !== undefined) return undefined;
      throw new TlaTypeScriptError(`tla-ts can't load the module ${literal.text}`, literal);
    }
    const known = modules.get(path);
    if (known !== undefined) return known;
    const text = readFile(path, literal);
    return !path.endsWith(".json") && getModuleFormat(path, text, system) === "module"
      ? load(path, sourceFiles.find((file) => file.fileName === path) ?? parse(path, text))
      : addCommonJs(path);
  };

  const getImported = (literal: ts.StringLiteral) =>
    getPresent(getModule(literal, { isRequire: false }));

  const getCommonJsNames = (path: string, seen = new Set<string>()): string[] => {
    if (seen.has(path) || path.endsWith(".json")) return [];
    seen.add(path);
    const analysis = parseCommonJs(system.readFile(path) ?? "");
    return [
      ...analysis.exports,
      ...analysis.reexports.flatMap((specifier) => {
        const target = isNodeModule(specifier)
          ? undefined
          : resolveModule(createRequireLiteral(path, specifier), IS_REQUIRE).file;
        return target === undefined ? [] : getCommonJsNames(target, seen);
      }),
    ];
  };

  const addCommonJs = (path: string): CommonJsModule => {
    const names = new Set(["default", "module.exports", ...getCommonJsNames(path)]);
    const module: CommonJsModule = {
      kind: "commonjs",
      path,
      object: heap.createPlain([
        ["id", path],
        ["path", path.slice(0, path.lastIndexOf("/"))],
        ["exports", heap.createPlain()],
        ["filename", path],
        ["loaded", false],
        ["children", heap.createArray([])],
      ]),
      bindings: new Map([...names].map((name) => [name, heap.createBinding(name, "constant")])),
      isExecuted: false,
    };
    modules.set(path, module);
    return module;
  };

  const createRequire = (path: string) => {
    const require = heap.createFunction(
      "require",
      1,
      (_receiver, args) => {
        if (typeof args[0] !== "string") throw heap.refuse("a require of a computed name");
        const literal = createRequireLiteral(path, args[0]);
        const node = heap.node;
        const module = getModule(literal, { isRequire: true });
        if (module === undefined) {
          const missing = heap.createError("Error", `Cannot find module '${args[0]}'`);
          heap.set(missing.value, "code", "MODULE_NOT_FOUND");
          throw missing;
        }
        if (module.kind === "module") {
          linkPending();
          executeGraph(module, new Set());
        } else if (module.kind === "commonjs") executeCommonJs(module);
        heap.node = node;
        return getRequired(module);
      },
      () =>
        [...modules.values()].flatMap((module) =>
          module.kind === "commonjs" ? [module.object] : [],
        ),
    );
    for (const name of ["cache", "resolve", "extensions"]) {
      require.properties.set(name, {
        kind: "accessor",
        get: heap.createFunction(
          name,
          0,
          () => {
            throw heap.refuse(`a read of require.${name}`);
          },
          listNothing,
        ),
        set: undefined,
        isEnumerable: true,
        isConfigurable: true,
      });
    }
    require.properties.set("main", createDataProperty(undefined));
    return require;
  };

  const getRequired = (module: Module): JsValue => {
    if (module.kind === "host") return module.object;
    if (module.kind === "commonjs") return heap.get(module.object, "exports");
    const whole = resolveExport(module, "module.exports");
    if (whole !== undefined) return interpreter.readBinding(whole);
    const names = getExportNames(module);
    return names.includes("default") && !names.includes("__esModule")
      ? createNamespace(module, [["__esModule", true]])
      : heap.resolve(createNamespaceBinding(module).value);
  };

  const executeCommonJs = (module: CommonJsModule) => {
    if (module.isExecuted) return;
    module.isExecuted = true;
    const text = getPresent(system.readFile(module.path));
    if (module.path.endsWith(".json")) {
      heap.set(module.object, "exports", realm.fromHost(JSON.parse(text)));
    } else {
      const initial = heap.get(module.object, "exports");
      const require = createRequire(module.path);
      if (initial instanceof JsObject) {
        interpreter.executeCommonJs(parse(module.path, text), initial, [
          ["exports", initial],
          ["require", require],
          ["module", module.object],
          ["__filename", module.path],
          ["__dirname", module.path.slice(0, module.path.lastIndexOf("/"))],
        ]);
      }
    }
    heap.set(module.object, "loaded", true);
    const exports = heap.get(module.object, "exports");
    for (const [name, binding] of module.bindings) {
      binding.value =
        name === "default" || name === "module.exports"
          ? exports
          : exports instanceof JsObject && heap.getOwn(exports, name) !== undefined
            ? heap.get(exports, name)
            : undefined;
      binding.isInitialized = true;
    }
  };

  const load = (path: string, file: ts.SourceFile): EcmaModule => {
    const module: EcmaModule = {
      kind: "module",
      file,
      scope: interpreter.createModuleScope(),
      exports: new Map(),
      stars: [],
      isExecuted: false,
    };
    modules.set(path, module);
    pending.push(module);
    interpreter.declareModule(file, module.scope);
    for (const statement of file.statements) {
      const specifier = getSpecifier(statement);
      if (specifier !== undefined) getImported(specifier);
    }
    return module;
  };

  const getImportedNames = (module: EcmaModule) =>
    module.file.statements.flatMap((statement): ImportedName[] => {
      const specifier = getSpecifier(statement);
      const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
      if (specifier === undefined || clause === undefined) return [];
      const from = getImported(specifier);
      const createName = (local: ts.Identifier, name: string | undefined): ImportedName => ({
        local,
        specifier: specifier.text,
        target: { kind: "forwarded", module: from, name },
      });
      const named = clause.namedBindings;
      return [
        ...(clause.name === undefined ? [] : [createName(clause.name, "default")]),
        ...(named === undefined
          ? []
          : ts.isNamespaceImport(named)
            ? [createName(named.name, undefined)]
            : named.elements
                .filter((element) => !element.isTypeOnly)
                .map((element) =>
                  createName(element.name, (element.propertyName ?? element.name).text),
                )),
      ];
    });

  const addExports = (module: EcmaModule) => {
    const imported = new Map(
      getImportedNames(module).map((innerName) => [innerName.local.text, innerName.target]),
    );
    const addLocal = (name: string, local = name) =>
      module.exports.set(name, imported.get(local) ?? { kind: "local", name: local });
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

  const createValueBinding = (name: string, value: JsValue) => {
    const binding = heap.createBinding(name, "constant");
    binding.value = value;
    binding.isInitialized = true;
    return binding;
  };

  const resolveExport = (
    module: Module,
    name: string,
    seen: ReadonlySet<Module> = new Set(),
  ): Binding | undefined => {
    if (seen.has(module)) return undefined;
    if (module.kind === "commonjs") return module.bindings.get(name);
    if (module.kind === "host") {
      if (name === "default") return createValueBinding(name, module.object);
      return heap.getOwn(module.object, name) === undefined
        ? undefined
        : createValueBinding(name, heap.get(module.object, name));
    }
    const found = module.exports.get(name);
    if (found?.kind === "local") return module.scope.bindings.get(found.name);
    if (found !== undefined) return resolveForwarded(found, new Set([...seen, module]));
    if (name === "default") return undefined;
    const starred = module.stars.flatMap(
      (star) => resolveExport(star, name, new Set([...seen, module])) ?? [],
    );
    return new Set(starred).size === 1 ? starred[0] : undefined;
  };

  const resolveForwarded = (target: ForwardedExport, seen?: ReadonlySet<Module>) =>
    target.name === undefined
      ? createNamespaceBinding(target.module)
      : resolveExport(target.module, target.name, seen);

  const getExportNames = (module: Module, seen = new Set<Module>()): string[] => {
    if (seen.has(module)) return [];
    seen.add(module);
    if (module.kind === "commonjs") return [...module.bindings.keys()];
    if (module.kind === "host") return ["default", ...Object.keys(module.object.host ?? {})];
    return [
      ...module.exports.keys(),
      ...module.stars.flatMap((star) =>
        getExportNames(star, seen).filter(
          (name) => name !== "default" && !(star.kind === "commonjs" && name === "module.exports"),
        ),
      ),
    ];
  };

  const createNamespace = (module: Module, extras: readonly [string, JsValue][]) => {
    const namespace = heap.createObject("Object", null);
    const names = new Set([...getExportNames(module), ...extras.map((extra) => extra[0])]);
    const added = new Map(extras);
    for (const exported of [...names].sort()) {
      if (!added.has(exported) && resolveExport(module, exported) === undefined) continue;
      namespace.properties.set(exported, {
        kind: "accessor",
        get: heap.createFunction(
          exported,
          0,
          () => {
            if (added.has(exported)) return added.get(exported);
            const target = resolveExport(module, exported);
            return target === undefined ? undefined : interpreter.readBinding(target);
          },
          () => extras.map((extra) => extra[1]),
        ),
        set: undefined,
        isEnumerable: true,
        isConfigurable: false,
      });
    }
    heap.defineHidden(namespace, Symbol.toStringTag, "Module");
    namespace.isExtensible = false;
    return namespace;
  };

  const namespaceBindings = new Map<Module, Binding>();

  const createNamespaceBinding = (module: Module): Binding => {
    const known = namespaceBindings.get(module);
    if (known !== undefined) return known;
    const binding = createValueBinding("namespace", undefined);
    namespaceBindings.set(module, binding);
    binding.value = createNamespace(module, []);
    return binding;
  };

  const linkImports = (module: EcmaModule) => {
    for (const imported of getImportedNames(module)) {
      const binding = resolveForwarded(imported.target);
      if (binding !== undefined) module.scope.bindings.set(imported.local.text, binding);
      else if (/\.[cm]?js$/.test(module.file.fileName)) {
        throw new TlaTypeScriptError(
          `${imported.specifier} exports no ${imported.target.name}`,
          imported.local,
        );
      }
    }
  };

  const linkPending = () => {
    const added = pending;
    pending = [];
    for (const module of added) addExports(module);
    for (const module of added) linkImports(module);
  };

  const executeModule = (module: Module) => {
    if (module.kind === "commonjs") executeCommonJs(module);
    else if (module.kind === "module" && !module.isExecuted) {
      module.isExecuted = true;
      interpreter.executeModule(module.file, module.scope);
    }
  };

  const executeGraph = (module: Module, seen: Set<Module>) => {
    if (seen.has(module)) return;
    seen.add(module);
    if (module.kind === "module" && !module.isExecuted) {
      for (const statement of module.file.statements) {
        const specifier = getSpecifier(statement);
        if (specifier !== undefined) executeGraph(getImported(specifier), seen);
      }
    }
    executeModule(module);
  };

  const main = load(entry.fileName, entry);
  linkPending();
  executeGraph(main, new Set());
  const listExports = (module: Module, holders: readonly Module[]): [string, Binding][] =>
    [...new Set(getExportNames(module))].flatMap((name): [string, Binding][] => {
      const binding = resolveExport(module, name);
      if (binding === undefined) return [];
      const namespace = [...namespaceBindings].find((known) => known[1] === binding)?.[0];
      return namespace?.kind !== "module" || holders.includes(namespace)
        ? [[name, binding]]
        : listExports(namespace, [...holders, namespace]).map((held) => [
            `${name}.${held[0]}`,
            held[1],
          ]);
    });
  return {
    exports: new Map(listExports(main, [main])),
    scopes: new Map(
      [...modules.values()].flatMap((module): [ts.SourceFile, Scope][] =>
        module.kind === "module" ? [[module.file, module.scope]] : [],
      ),
    ),
  };
};
