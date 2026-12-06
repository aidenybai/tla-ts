import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { createJavaScriptFile, isJavaScriptFile, resolveModule } from "./common-js";
import { hasNonErasableSyntax } from "./spec/strip-types";
import { loadWithTsx } from "./spec/tsx";
import { getHostSystem, type ProgramSystem } from "./system";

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
  const clause = ts.isImportDeclaration(parent) ? parent.importClause : undefined;
  const bindings = clause?.namedBindings;
  return (
    (ts.isLiteralTypeNode(parent) && ts.isImportTypeNode(parent.parent)) ||
    (ts.isExportDeclaration(parent) && parent.isTypeOnly) ||
    (clause !== undefined &&
      (clause.isTypeOnly ||
        (clause.name === undefined &&
          bindings !== undefined &&
          ts.isNamedImports(bindings) &&
          bindings.elements.length > 0 &&
          bindings.elements.every((element) => element.isTypeOnly))))
  );
};

const JSON_DECLARATIONS = {
  path: "/tla-ts/json.d.ts",
  text: 'declare module "*.json" { const value: any; export = value; }',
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
    return text === undefined ? undefined : ts.createSourceFile(fileName, text, languageVersion);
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
  files: ReadonlyMap<string, ts.SourceFile>;
  texts: ReadonlyMap<string, string> | undefined;
}

const LIBRARY_ROOT = "/library.ts";

const parseLibrary = (
  host: ts.CompilerHost,
  texts: ReadonlyMap<string, string> | undefined,
): Library => {
  const program = ts.createProgram({
    rootNames: [LIBRARY_ROOT],
    options: COMPILER_OPTIONS,
    host: {
      ...host,
      jsDocParsingMode: ts.JSDocParsingMode.ParseForTypeInfo,
      getSourceFile: (fileName, languageVersion) =>
        fileName === LIBRARY_ROOT
          ? ts.createSourceFile(fileName, "", languageVersion)
          : host.getSourceFile(fileName, languageVersion),
      fileExists: (fileName) => fileName === LIBRARY_ROOT || host.fileExists(fileName),
    },
  });
  return {
    files: new Map(
      program
        .getSourceFiles()
        .filter((file) => file.fileName !== LIBRARY_ROOT)
        .map((file) => [file.fileName, file]),
    ),
    texts,
  };
};

export const createLibrary = (texts: ReadonlyMap<string, string>) =>
  parseLibrary(createLibraryHost(texts), texts);

let defaultLibrary: Library | undefined;
const getDefaultLibrary = () =>
  (defaultLibrary ??=
    ts.sys === undefined
      ? { files: new Map(), texts: undefined }
      : parseLibrary(ts.createCompilerHost(COMPILER_OPTIONS), undefined));

export const getDomDeclarations = (library: Library = getDefaultLibrary()) => {
  const host =
    library.texts !== undefined
      ? createLibraryHost(library.texts)
      : ts.sys === undefined
        ? undefined
        : ts.createCompilerHost(COMPILER_OPTIONS);
  const location = host?.getDefaultLibLocation?.() ?? "";
  const file = host?.getSourceFile(
    location === "" ? "lib.dom.d.ts" : `${location}/lib.dom.d.ts`,
    ts.ScriptTarget.ESNext,
  );
  if (file === undefined) {
    throw new TlaTypeScriptError(
      "tla-ts can't read the declaration file lib.dom.d.ts, which lists what its DOM model leaves out, as the host gives no text of it",
    );
  }
  return file;
};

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
  isValue: boolean,
  options: ts.CompilerOptions,
  host: ts.ModuleResolutionHost,
  redirectedReference: ts.ResolvedProjectReference | undefined,
  system: ProgramSystem,
): ts.ResolvedModuleWithFailedLookupLocations => {
  const resolved =
    isJavaScriptFile(containingFile) && isValue
      ? undefined
      : ts.resolveModuleName(
          literal.text,
          containingFile,
          options,
          host,
          undefined,
          redirectedReference,
        );
  const resolvedExtension = resolved?.resolvedModule?.extension;
  if (resolvedExtension === ts.Extension.Json) return { resolvedModule: undefined };
  if (
    resolved !== undefined &&
    (!isValue ||
      (resolvedExtension !== undefined && !JAVASCRIPT_EXTENSIONS.has(resolvedExtension)) ||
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

const getParsedRunProject = (configPath: string, system: ProgramSystem) => {
  if (!system.isHost || runProjects === undefined) return undefined;
  for (const run of runProjects.values()) {
    if (run.project?.options.configFilePath === configPath) return run.project;
  }
  return undefined;
};

const parseProject = (configPath: string, system: ProgramSystem) => {
  const project =
    getParsedRunProject(configPath, system) ??
    ts.getParsedCommandLineOfConfigFile(
      configPath,
      {},
      {
        ...system,
        onUnRecoverableConfigFileDiagnostic: (error) => {
          throw new TlaTypeScriptError(
            ts.flattenDiagnosticMessageText(error.messageText, "\n"),
            error.file,
            error.start,
          );
        },
      },
    );
  if (project === undefined) return undefined;
  const parsed = { project, fileNames: new Set(project.fileNames) };
  system.projects.set(configPath, parsed);
  return parsed;
};

const getProject = (path: string, system: ProgramSystem) => {
  if (!system.fileExists(path)) return undefined;
  const file = system.resolvePath(path).replaceAll("\\", "/");
  const configPath = ts.findConfigFile(file.slice(0, file.lastIndexOf("/")), system.fileExists);
  const parsed =
    configPath === undefined
      ? undefined
      : (system.projects.get(configPath) ?? parseProject(configPath, system));
  if (parsed === undefined || !parsed.fileNames.has(file)) return undefined;
  const project = parsed.project;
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

const getProjectOptions = (options: ts.CompilerOptions): ts.CompilerOptions => ({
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

export const getProjectCompilerOptions = (path: string, system: ProgramSystem) => {
  const run = system.isHost ? runProjects?.get(path) : undefined;
  const project = run === undefined ? getProject(path, system) : run.project;
  return project === undefined ? undefined : getProjectOptions(project.options);
};

/** The code file whose types the program of a check of entry reads for the values an import brings. */
export const getTypedFile = (
  literal: ts.StringLiteralLike,
  entry: string,
  system: ProgramSystem,
): string | undefined => {
  if (isTypeImport(literal)) return undefined;
  const module = resolveLiteral(
    literal,
    literal.getSourceFile().fileName,
    literal.getSourceFile(),
    true,
    getProjectCompilerOptions(entry, system) ?? COMPILER_OPTIONS,
    system,
    undefined,
    system,
  ).resolvedModule;
  return module === undefined || DECLARATION_EXTENSIONS.has(module.extension)
    ? undefined
    : module.resolvedFileName;
};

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

const NON_ERASABLE_WORDS =
  /\b(?:enum|namespace|module|public|private|protected|readonly|override)\b/;

const getModuleNodes = (statement: ts.Statement): ts.Node[] => {
  const clause = ts.isImportDeclaration(statement) ? statement.importClause : undefined;
  const bindings = clause?.namedBindings;
  const exported = ts.isExportDeclaration(statement) ? statement.exportClause : undefined;
  return [
    statement,
    ...(clause?.name === undefined ? [] : [clause.name]),
    ...(bindings === undefined
      ? []
      : ts.isNamespaceImport(bindings)
        ? [bindings]
        : bindings.elements),
    ...(exported !== undefined && ts.isNamedExports(exported) ? exported.elements : []),
  ];
};

const isStrippedModuleStatement = (statement: ts.Statement) =>
  (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true) ||
  (ts.isExportDeclaration(statement) && !statement.isTypeOnly) ||
  ts.isExportAssignment(statement);

const isTypeOnlySpecifier = (node: ts.Node) =>
  (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) && node.isTypeOnly;

const hasCrossFileExport = (path: string, text: string) => {
  const statements = parseFile(path, text).statements.filter(isStrippedModuleStatement);
  const imported = new Set(
    statements
      .filter(ts.isImportDeclaration)
      .flatMap(getModuleNodes)
      .flatMap((node) =>
        ts.isIdentifier(node)
          ? [node.text]
          : ts.isNamespaceImport(node) || (ts.isImportSpecifier(node) && !node.isTypeOnly)
            ? [node.name.text]
            : [],
      ),
  );
  return statements.some((statement) => {
    const isReexport = ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined;
    const clause = ts.isExportDeclaration(statement) ? statement.exportClause : undefined;
    return (
      (isReexport && (clause === undefined || ts.isNamespaceExport(clause))) ||
      (ts.isExportAssignment(statement) &&
        ts.isIdentifier(statement.expression) &&
        imported.has(statement.expression.text)) ||
      getModuleNodes(statement).some(
        (node) =>
          ts.isExportSpecifier(node) &&
          !node.isTypeOnly &&
          (isReexport || imported.has((node.propertyName ?? node.name).text)),
      )
    );
  });
};

const emitInProject = (path: string, options: ts.CompilerOptions, system: ProgramSystem) => {
  if (!system.isHost) {
    throw new TlaTypeScriptError(
      `tla-ts can't tell which exports of ${path} tsc keeps without the host's files, as its project sets neither isolatedModules nor verbatimModuleSyntax`,
    );
  }
  const program = ts.createProgram({
    rootNames: [path],
    options: {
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

const isElided = (path: string, text: string) => {
  const kept = new Set<string>();
  ts.transpileModule(text, {
    fileName: path,
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.Preserve },
    transformers: {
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
  return parseFile(path, text)
    .statements.filter(
      (statement) =>
        isStrippedModuleStatement(statement) &&
        !(
          ts.isExportDeclaration(statement) &&
          statement.moduleSpecifier === undefined &&
          statement.exportClause !== undefined &&
          ts.isNamedExports(statement.exportClause) &&
          statement.exportClause.elements.length === 0
        ),
    )
    .flatMap(getModuleNodes)
    .some((node) => !isTypeOnlySpecifier(node) && !kept.has(getKey(node)));
};

const compileTypeScript = (path: string, text: string, system: ProgramSystem) => {
  const options = getProject(path, system)?.options;
  if (options === undefined) return text;
  const isElidable =
    options.verbatimModuleSyntax !== true &&
    /\b(?:import|export)\b/.test(text) &&
    ts.getImpliedNodeFormatForFile(system.resolvePath(path), undefined, system, {
      module: ts.ModuleKind.NodeNext,
    }) !== ts.ModuleKind.CommonJS;
  if (!isElidable && options.erasableSyntaxOnly === true) return text;
  const isStrippable =
    !NON_ERASABLE_WORDS.test(text) || !hasNonErasableSyntax(parseFile(path, text));
  // tsc rejects such syntax in a project that allows only erasable syntax, and Node's stripping rejects it too.
  if (!isStrippable && options.erasableSyntaxOnly === true) return text;
  if (isStrippable && !isElidable) return text;
  if (
    options.isolatedModules !== true &&
    options.verbatimModuleSyntax !== true &&
    hasCrossFileExport(path, text)
  ) {
    return emitInProject(path, options, system);
  }
  return isStrippable && !isElided(path, text)
    ? text
    : emit(
        path,
        text,
        {
          target: ts.ScriptTarget.ESNext,
          module: ts.ModuleKind.Preserve,
          verbatimModuleSyntax: options.verbatimModuleSyntax,
          useDefineForClassFields: options.useDefineForClassFields,
          experimentalDecorators: options.experimentalDecorators,
        },
        system,
      );
};

export const isStrippedTypeScript = (path: string, system: ProgramSystem) =>
  system.runner === "node" && /\.[cm]?ts$/.test(path);

export const getCompiledText = (path: string, text: string, system = getHostSystem()) => {
  if (system.runner !== "node") return loadWithTsx(path, text, system).text;
  if (/\.[jt]sx$/.test(path)) {
    const options = getProject(path, system)?.options ?? { jsx: ts.JsxEmit.ReactJSX };
    if (options.jsx === ts.JsxEmit.Preserve || options.jsx === ts.JsxEmit.ReactNative) {
      throw new TlaTypeScriptError(
        `tla-ts can't run ${path}, whose tsconfig.json leaves its JSX for another tool to compile`,
      );
    }
    return emit(path, text, options, system);
  }
  return /\.[cm]?ts$/.test(path) && !/\.d\.(?:[^/]*\.)?[cm]?ts$/.test(path)
    ? compileTypeScript(path, text, system)
    : text;
};

let runFiles: Map<string, ts.SourceFile> | undefined;

let runPaths: readonly string[] | undefined;
let runProjects: Map<string, RunProject> | undefined;

interface RunProject {
  project: ts.ParsedCommandLine | undefined;
  roots: string[];
  program?: { program: ts.Program; augmented: ReadonlySet<string> };
}

export const shareParsedFiles = async <Result>(
  paths: readonly string[],
  run: () => Promise<Result>,
) => {
  if (runPaths !== undefined) return run();
  runFiles = new Map();
  runPaths = [...new Set(paths.map((path) => path.replaceAll("\\", "/")))];
  try {
    return await run();
  } finally {
    runFiles = undefined;
    runPaths = undefined;
    runProjects = undefined;
  }
};

const isAugmenting = (file: ts.SourceFile) =>
  (file.isDeclarationFile && !ts.isExternalModule(file)) ||
  file.referencedFiles.length > 0 ||
  file.typeReferenceDirectives.length > 0 ||
  file.libReferenceDirectives.length > 0 ||
  file.statements.some(
    (statement) =>
      ts.isNamespaceExportDeclaration(statement) ||
      (ts.isModuleDeclaration(statement) &&
        (ts.isStringLiteral(statement.name) ||
          (statement.flags & ts.NodeFlags.GlobalAugmentation) !== 0)),
  );

const getAugmentedRoots = (
  program: ts.Program,
  roots: readonly string[],
  imports: ReadonlyMap<ts.SourceFile, readonly string[]>,
) => {
  const getImported = (root: string) => {
    const reached = new Set<ts.SourceFile>();
    const visit = (file: ts.SourceFile | undefined) => {
      if (file === undefined || reached.has(file)) return;
      reached.add(file);
      for (const name of imports.get(file) ?? []) visit(program.getSourceFile(name));
    };
    visit(program.getSourceFile(root));
    return reached;
  };
  const imported = roots.map(getImported);
  const augmenting = new Set(imported.flatMap((files) => [...files].filter(isAugmenting)));
  return new Set(
    roots.filter((_root, index) => [...augmenting].some((file) => !imported[index].has(file))),
  );
};

const createRootsProgram = (
  roots: readonly string[],
  project: ts.ParsedCommandLine | undefined,
  library: Library,
  system: ProgramSystem,
  source?: { path: string; text: string },
) => {
  const libraries = library.texts;
  const options = project === undefined ? COMPILER_OPTIONS : getProjectOptions(project.options);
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
    ? libraryHost
    : {
        ...libraryHost,
        getSourceFile: (fileName, languageVersion) => {
          if (isLibraryFile(fileName)) return libraryHost.getSourceFile(fileName, languageVersion);
          const text = system.readFile(fileName);
          return text === undefined
            ? undefined
            : ts.createSourceFile(fileName, text, languageVersion);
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
  const rootNames = new Map(roots.map((root) => [system.resolvePath(root), root]));
  const getSourceFile = (
    fileName: string,
    languageVersion: ts.ScriptTarget | ts.CreateSourceFileOptions,
  ) => {
    if (fileName === JSON_DECLARATIONS.path) {
      return ts.createSourceFile(fileName, JSON_DECLARATIONS.text, languageVersion);
    }
    if (fileName === source?.path)
      return createFile(fileName, source.text, languageVersion, system);
    const declared = library.files.get(fileName);
    if (declared !== undefined || /\.d\.(?:[^/]*\.)?[cm]?ts$/.test(fileName)) {
      return declared ?? host.getSourceFile(fileName, languageVersion);
    }
    const text = host.readFile(fileName);
    return text === undefined ? undefined : createFile(fileName, text, languageVersion, system);
  };
  const optionsKey = JSON.stringify(options);
  const imports = new Map<ts.SourceFile, string[]>();
  const programHost: ts.CompilerHost & SourceRedirectingHost = {
    ...host,
    jsDocParsingMode: ts.JSDocParsingMode.ParseForTypeInfo,
    useSourceOfProjectReferenceRedirect: () => true,
    getSourceFile: (fileName, given) => {
      const languageVersion = roots.includes(fileName)
        ? {
            ...(typeof given === "object" ? given : { languageVersion: given }),
            jsDocParsingMode: ts.JSDocParsingMode.ParseAll,
          }
        : given;
      const key = `${optionsKey}\n${JSON.stringify(languageVersion)}\n${fileName}`;
      const shared = runFiles?.get(key);
      if (shared !== undefined && (fileName !== source?.path || shared.text === source.text)) {
        return shared;
      }
      const file = getSourceFile(fileName, languageVersion);
      if (file !== undefined) runFiles?.set(key, file);
      return file;
    },
    fileExists: (fileName) => fileName === source?.path || host.fileExists(fileName),
    readFile: (fileName) => (fileName === source?.path ? source.text : host.readFile(fileName)),
    resolveModuleNameLiterals:
      libraries === undefined || !system.isHost
        ? (
            literals,
            containingFile,
            redirectedReference,
            resolutionOptions,
            containingSourceFile,
          ) => {
            const resolved = literals.map((literal) => {
              const found = resolveLiteral(
                literal,
                containingFile,
                containingSourceFile,
                true,
                resolutionOptions,
                host,
                redirectedReference,
                system,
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
            imports.set(
              containingSourceFile,
              resolved.flatMap((found) => found.resolvedModule?.resolvedFileName ?? []),
            );
            return resolved;
          }
        : undefined,
  };
  const program = ts.createProgram({
    rootNames: [...roots, JSON_DECLARATIONS.path],
    options: { ...options, jsx: ts.JsxEmit.Preserve, jsxImportSource: undefined },
    projectReferences: project?.projectReferences,
    host: programHost,
  });
  return { program, imports };
};

const getRunProjects = (paths: readonly string[]) => {
  const system = getHostSystem();
  const projects = paths.map((path) => getProject(path, system));
  const groups = Map.groupBy(paths.keys(), (index) =>
    String(projects[index]?.options.configFilePath ?? ""),
  );
  return new Map(
    [...groups.values()].flatMap((indices) => {
      const project = {
        project: projects[indices[0]],
        roots: indices.map((index) => paths[index]),
      };
      return indices.map((index) => [paths[index], project] as const);
    }),
  );
};

export const getRunProgram = (path: string) => {
  if (runPaths === undefined || !runPaths.includes(path)) return undefined;
  runProjects ??= getRunProjects(runPaths);
  const project: RunProject | undefined = runProjects.get(path);
  if (project === undefined) return undefined;
  if (project.program === undefined) {
    const made = createRootsProgram(
      project.roots,
      project.project,
      getDefaultLibrary(),
      getHostSystem(),
    );
    project.program = {
      program: made.program,
      augmented: getAugmentedRoots(made.program, project.roots, made.imports),
    };
  }
  return project.program;
};

export const getRunSourceFile = (path: string, text: string) =>
  [...new Set(runProjects?.values())]
    .flatMap((project) => {
      const program = project.program?.program;
      const file = program?.getSourceFile(path);
      return program !== undefined && file?.fileName === path && file.text === text
        ? [{ file, errors: program.getSyntacticDiagnostics(file) }]
        : [];
    })
    .at(0);

export const parseFile = (path: string, text: string) =>
  getRunSourceFile(path, text)?.file ??
  ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);

export const createProgram = (
  source: string,
  path: string,
  library: Library = getDefaultLibrary(),
  system = getHostSystem(),
) => {
  const run = library === defaultLibrary && system.isHost ? getRunProgram(path) : undefined;
  const runFile = run?.program.getSourceFile(path);
  const isAugmented = run?.augmented.has(path) === true;
  const program =
    run !== undefined && !isAugmented && runFile?.fileName === path && runFile.text === source
      ? run.program
      : createRootsProgram(
          [path],
          library.texts === undefined || !system.isHost ? getProject(path, system) : undefined,
          library,
          system,
          { path, text: source },
        ).program;
  const checker = program.getTypeChecker();
  const sourceFile = program.getSourceFile(path);
  if (sourceFile === undefined) throw new TlaTypeScriptError(`Can't read ${path}`);
  return {
    sourceFile,
    checker,
    options: program.getCompilerOptions(),
    isAugmented,
  };
};

export const createCallerProgram = (
  source: string,
  path: string,
  callers: readonly string[],
  library: Library = getDefaultLibrary(),
  system = getHostSystem(),
) =>
  createRootsProgram(
    [path, ...callers],
    library.texts === undefined || !system.isHost ? getProject(path, system) : undefined,
    library,
    system,
    { path, text: source },
  ).program;
