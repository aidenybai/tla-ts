import { ScriptTarget } from "tsrs/ast";
import type {
  CompilerOptions,
  ProjectReference,
  ResolvedModule,
  StaticModuleResolution,
} from "tsrs/proto";
import { ModuleDetectionKind } from "tsrs/sync";
import { TlaTypeScriptError } from "../errors";
import { getParentDirectory, getSlashPath } from "../paths";
import { Checker, type CheckerProgram, type ProgramParams } from "./checker";
import { createDiagnostic, type Diagnostic } from "./diagnostics";
import { type ParentNode, SourceFile, SyntaxNode } from "./nodes";
import {
  BUNDLED_SCHEME,
  getHostPath,
  getRemoteName,
  getRemotePath,
  getScriptPath,
} from "./remote-paths";
import {
  getEmitScriptTarget,
  getImpliedNodeFormatForFile,
  getInteropText,
  getRemoteOptions,
  getSetExternalModuleIndicator,
  getUsageMode,
  type GivenOptions,
  isNodeResolution,
  ModuleResolutionCache,
  type ProjectRedirect,
  type ResolutionHost,
} from "./resolution";
import { type FileHost, ON_DISK, RESOLVE_QUESTION, type Session, type TextMethod } from "./session";
import { getTreeId, getTreeLease, SyntaxTree } from "./tree";
import { hideSurrogates } from "./wtf8";

export interface CompilerHost extends ResolutionHost {
  getSourceFile: (name: string, options: CreateSourceFileOptions) => SourceFile | undefined;
  getDefaultLibLocation?: () => string;
  getCurrentDirectory?: () => string;
  resolveModuleNameLiterals?: (
    literals: readonly SyntaxNode[],
    fileName: string,
    redirect: ProjectRedirect | undefined,
    options: GivenOptions,
    file: SourceFile,
  ) => readonly { resolvedModule?: ResolvedModule }[];
}

export interface CreateProgramOptions {
  rootNames: readonly string[];
  options: GivenOptions;
  host?: CompilerHost;
  projectReferences?: readonly ProjectReference[];
  referencedOptions?: ReadonlyMap<string, GivenOptions>;
}

export interface CreateSourceFileOptions {
  languageVersion: number;
  impliedNodeFormat?: number;
  setExternalModuleIndicator?: (file: SourceFile, tree: SyntaxTree) => boolean;
}

const SCRIPT_EXTENSION = /\.[cm]?[jt]sx?$/;

const AWAIT = /\bawait\b/;

const createFileProgram = (
  session: Session,
  file: SourceFile,
  moduleDetection?: ModuleDetectionKind,
): Program => {
  const source = file.text.isWellFormed()
    ? file
    : createSourceFile(session, file.fileName, hideSurrogates(file.text), file.languageVersion);
  return createProgram(session, {
    rootNames: [file.fileName],
    options: {
      noLib: true,
      noResolve: true,
      types: [],
      allowJs: true,
      target: ScriptTarget.ESNext,
      moduleDetection,
    },
    host: {
      getSourceFile: (name) => (name === file.fileName ? source : undefined),
      readFile: () => undefined,
      fileExists: (name) => name === file.fileName,
      directoryExists: () => false,
    },
  });
};

export const createSourceFile = (
  session: Session,
  fileName: string,
  text: string,
  given: number | CreateSourceFileOptions,
  scriptKind?: number,
) =>
  new SourceFile({
    fileName,
    text,
    impliedNodeFormat: typeof given === "number" ? undefined : given.impliedNodeFormat,
    languageVersion: typeof given === "number" ? given : given.languageVersion,
    readTree: (file) => {
      const bytes = session.askBytes("createSourceFile", {
        fileName: fileName === "" ? "unnamed.ts" : fileName,
        sourceText: hideSurrogates(text),
        options: scriptKind === undefined ? {} : { scriptKind },
      });
      if (bytes === undefined) throw new TlaTypeScriptError(`tsrs parsed no ${fileName}`);
      session.ask("releaseSourceFile", { lease: Number(getTreeLease(bytes)) });
      const tree = new SyntaxTree(file, bytes);
      const isForced =
        typeof given !== "number" &&
        tree.getExternalModuleIndicator() === undefined &&
        given.setExternalModuleIndicator?.(file, tree) === true;
      return isForced && AWAIT.test(text)
        ? createFileProgram(session, file, ModuleDetectionKind.Force).readFileTree(file)
        : tree;
    },
    readErrors: (file) =>
      createFileProgram(session, file)
        .getSyntacticDiagnostics(file)
        .map((diagnostic) => ({ ...diagnostic, file })),
  });

export const LIBRARY_DIRECTORY = `${BUNDLED_SCHEME}///libs/`;

type Imports = Map<string, Map<string | undefined, ResolvedModule | undefined>>;

interface Folder {
  sources: SourceFile[];
  declarations: SourceFile[];
  imports: Imports;
  declaredImports: Imports;
}

const getImportKey = (moduleName: string, mode: number | undefined) =>
  `${mode ?? 0}\0${moduleName}`;

class ProgramFiles {
  readonly files: Map<string, SourceFile>;
  hasMixedFolder: boolean;
  private readonly getProgramPath: (remotePath: string) => string;
  private readonly session: Session;
  private readonly host: CompilerHost;
  private readonly options: GivenOptions;
  private readonly remoteOptions: CompilerOptions;
  private readonly roots: ReadonlyMap<string, string>;
  private readonly directory: string;
  private readonly referencedOptions: ReadonlyMap<string, GivenOptions> | undefined;
  private readonly folders: Map<string, Folder>;
  private readonly resolutions: ModuleResolutionCache;
  private readonly setExternalModuleIndicator: CreateSourceFileOptions["setExternalModuleIndicator"];

  constructor(
    session: Session,
    host: CompilerHost,
    options: GivenOptions,
    remoteOptions: CompilerOptions,
    roots: ReadonlyMap<string, string>,
    directory: string,
    referencedOptions: ReadonlyMap<string, GivenOptions> | undefined,
    getProgramPath: (remotePath: string) => string,
  ) {
    this.files = new Map();
    this.hasMixedFolder = false;
    this.getProgramPath = getProgramPath;
    this.session = session;
    this.host = host;
    this.options = options;
    this.remoteOptions = remoteOptions;
    this.roots = roots;
    this.directory = directory;
    this.referencedOptions = referencedOptions;
    this.folders = new Map();
    this.resolutions = new ModuleResolutionCache(session, options);
    this.setExternalModuleIndicator = getSetExternalModuleIndicator(options);
  }

  getHost(): FileHost {
    const directoryExists = this.host.directoryExists;
    const realpath = this.host.realpath;
    return {
      rootPaths: this.roots,
      readFile: (path) => this.readFile(path),
      fileExists: (path) => this.fileExists(path),
      directoryExists,
      realpath:
        realpath === undefined
          ? undefined
          : (path) => (this.roots.has(path) ? path : realpath(path)),
      getAccessibleEntries: undefined,
      resolveModule:
        this.host.resolveModuleNameLiterals === undefined
          ? undefined
          : (name, directory, mode, building) =>
              this.session.runInBuild(
                this.referencedOptions === undefined ? building : undefined,
                () => this.resolveModule(name, directory, mode),
              ),
    };
  }

  private readFile(path: string) {
    const name = this.getLibraryName(path) ?? this.roots.get(path) ?? path;
    if (name.startsWith(BUNDLED_SCHEME)) return ON_DISK;
    if (!SCRIPT_EXTENSION.test(path)) return this.host.readFile(name);
    const file = this.host.getSourceFile(name, {
      languageVersion: getEmitScriptTarget(this.options),
      impliedNodeFormat: getImpliedNodeFormatForFile(
        name,
        this.resolutions.getPackageJsonInfoCache(),
        this.host,
        this.options,
      ),
      setExternalModuleIndicator: this.setExternalModuleIndicator,
    });
    if (file === undefined) return undefined;
    if (!file.text.isWellFormed()) {
      throw new TlaTypeScriptError(
        `tla-ts can't check the types of ${name}, which has half of a surrogate pair`,
      );
    }
    if (!this.files.has(name)) {
      const directory = getParentDirectory(this.getProgramPath(getRemotePath(path)));
      const folder = this.folders.get(directory) ?? {
        sources: [],
        declarations: [],
        imports: new Map(),
        declaredImports: new Map(),
      };
      this.folders.set(directory, folder);
      const isShared = file.isDeclarationFile && this.referencedOptions === undefined;
      (isShared ? folder.declarations : folder.sources).push(file);
    }
    this.files.set(name, file);
    return file.text;
  }

  private fileExists(path: string) {
    const name = this.getLibraryName(path) ?? this.roots.get(path) ?? path;
    return name.startsWith(BUNDLED_SCHEME)
      ? ON_DISK
      : this.host.fileExists(name) || (this.roots.has(path) && this.readFile(path) !== undefined);
  }

  private getLibraryName(path: string) {
    return path.startsWith(LIBRARY_DIRECTORY) && this.host.getDefaultLibLocation?.() === ""
      ? path.slice(LIBRARY_DIRECTORY.length)
      : undefined;
  }

  // HACK: tsrs tells the folder of the file that names a module and not the file, so this asks tla for each file there.
  private resolveModule(
    moduleName: string,
    directory: string,
    mode: number | undefined,
  ): StaticModuleResolution {
    const key = getImportKey(moduleName, mode);
    const folder = this.folders.get(directory);
    const found = new Map(folder === undefined ? [] : this.findImport(folder, key, moduleName));
    this.hasMixedFolder ||= found.size > 1;
    const [resolved] =
      found.size === 0
        ? [
            this.resolutions.resolve(moduleName, getHostPath(directory), mode, this.host)
              .resolvedModule,
          ]
        : found.values();
    if (resolved === undefined) return {};
    const resolvedFileName = this.getProgramPath(
      getRemoteName(resolved.resolvedFileName, this.directory),
    );
    return {
      resolvedFileName,
      // HACK: tsrs loads no JavaScript from a package, and tells a package's file by its first path.
      originalPath:
        resolved.isExternalLibraryImport === true
          ? undefined
          : resolvedFileName.replaceAll("/node_modules/", "/"),
    };
  }

  private findImport(folder: Folder, key: string, moduleName: string) {
    for (const file of folder.sources.splice(0)) this.addImports(folder.imports, file);
    // HACK: a package has too many declaration files to resolve them all, so the first that names a module answers for its folder.
    for (let index = 0; index < folder.declarations.length; index++) {
      if (folder.declaredImports.has(key)) break;
      const file = folder.declarations[index];
      if (!file.text.includes(moduleName) && !file.text.includes("\\")) continue;
      folder.declarations.splice(index--, 1);
      this.addImports(folder.declaredImports, file);
    }
    return [...(folder.imports.get(key) ?? []), ...(folder.declaredImports.get(key) ?? [])];
  }

  private addImports(imports: Imports, file: SourceFile) {
    const literals = file.imports.filter((literal) => literal instanceof SyntaxNode);
    if (literals.length === 0) return;
    const fileName = getHostPath(getRemoteName(file.fileName, this.directory));
    const options = this.referencedOptions?.get(fileName);
    const answers = this.host.resolveModuleNameLiterals?.(
      literals,
      fileName,
      options === undefined ? undefined : { commandLine: { options } },
      options ?? this.options,
      file,
    );
    for (const [index, literal] of literals.entries()) {
      const mode = getUsageMode(literal, file.impliedNodeFormat, this.remoteOptions);
      const key = getImportKey(literal.text ?? "", mode);
      const found = imports.get(key) ?? new Map<string | undefined, ResolvedModule | undefined>();
      const resolved = answers?.[index]?.resolvedModule;
      found.set(resolved?.resolvedFileName, resolved);
      imports.set(key, found);
    }
  }
}

const isAlone = (given: CreateProgramOptions) =>
  given.rootNames.length === 1 &&
  given.host !== undefined &&
  given.host.resolveModuleNameLiterals === undefined &&
  given.options.noResolve === true &&
  given.options.noLib === true &&
  !isNodeResolution(given.options);

const loadProgram = (
  session: Session,
  given: CreateProgramOptions,
  getProgramPath: (remotePath: string) => string,
) => {
  const directory = getSlashPath(given.host?.getCurrentDirectory?.() || process.cwd());
  const names = given.rootNames.map((name) => getProgramPath(getRemoteName(name, directory)));
  const hasOneFile = isAlone(given);
  // HACK: tsrs looks for a package.json in each folder above a file, so a file that is checked alone gets a name at the root.
  const remoteNames = hasOneFile ? names.map((name) => name.slice(name.lastIndexOf("/"))) : names;
  const roots = new Map(
    given.rootNames.map((name, index) => [getHostPath(remoteNames[index]), name]),
  );
  const options = getRemoteOptions(given.options);
  const files =
    given.host === undefined
      ? undefined
      : new ProgramFiles(
          session,
          given.host,
          given.options,
          options,
          roots,
          directory,
          given.referencedOptions,
          getProgramPath,
        );
  const resolver =
    given.host?.resolveModuleNameLiterals === undefined
      ? undefined
      : session.ask("createModuleResolver", {
          compilerOptions: options,
          resolveModuleNameCallback: RESOLVE_QUESTION,
        });
  const answer = session.runWithHost(files?.getHost(), () =>
    session.ask("createSnapshot", {
      createPrograms: [
        {
          rootFiles: remoteNames,
          compilerOptions: options,
          options: {
            moduleResolver: hasOneFile ? session.getEmptyResolver() : resolver,
            projectReferences:
              given.projectReferences === undefined ? undefined : [...given.projectReferences],
          },
        },
      ],
    }),
  );
  if (resolver !== undefined) session.ask("releaseModuleResolver", { resolver });
  return { answer, files, getProgramPath, remoteNames, roots };
};

const loadSeparately = (session: Session, given: CreateProgramOptions) => {
  const mixed = loadProgram(session, given, (path) => path);
  if (mixed.files?.hasMixedFolder !== true) return mixed;
  const separate = loadProgram(session, given, getScriptPath);
  session.ask("release", { snapshot: mixed.answer.snapshot });
  if (separate.files?.hasMixedFolder === true) {
    throw new TlaTypeScriptError(
      "tla-ts can't check this program, where two files of a folder name different modules alike",
    );
  }
  return separate;
};

export class Program implements CheckerProgram {
  private readonly session: Session;
  private readonly snapshot: number;
  private readonly project: number;
  private readonly options: GivenOptions;
  private readonly references: readonly ProjectReference[] | undefined;
  private readonly rootNames: readonly string[];
  private readonly aliases: ReadonlyMap<string, string>;
  private readonly getProgramPath: (remotePath: string) => string;
  private readonly remoteNames: ReadonlyMap<string, string>;
  private readonly hostFiles: ReadonlyMap<string, SourceFile>;
  private readonly files: Map<string, SourceFile>;
  private readonly filesById: Map<string, SourceFile>;
  private readonly fileIds: Map<SourceFile, string>;
  private knownNames: Map<string, string> | undefined;
  private checker: Checker | undefined;

  constructor(session: Session, given: CreateProgramOptions) {
    const loaded = loadSeparately(session, given);
    const answer = loaded.answer;
    const id = answer.operation.createdPrograms?.[0];
    const project = answer.projects.find((innerProject) => innerProject.id === id);
    if (project === undefined) throw new TlaTypeScriptError("tsrs made no program");
    this.session = session;
    this.snapshot = answer.snapshot;
    this.project = project.handle;
    this.options = given.options;
    this.references = given.projectReferences;
    this.rootNames = given.rootNames;
    this.aliases = loaded.roots;
    this.getProgramPath = loaded.getProgramPath;
    this.remoteNames = new Map(
      given.rootNames.map((name, index) => [name, loaded.remoteNames[index]]),
    );
    this.hostFiles = loaded.files?.files ?? new Map();
    this.files = new Map();
    this.filesById = new Map();
    this.fileIds = new Map();
    this.knownNames = undefined;
    this.checker = undefined;
    session.releaseWith(this, answer.snapshot);
  }

  ask<Method extends TextMethod>(method: Method, params: ProgramParams<Method>) {
    return this.session.ask(method, { snapshot: this.snapshot, project: this.project, ...params });
  }

  getSourceFile(name: string): SourceFile | undefined {
    const known = this.files.get(name);
    if (known !== undefined) return known;
    const remote = this.getNames().get(
      this.getKey(this.remoteNames.get(name) ?? this.getProgramPath(getRemotePath(name))),
    );
    if (remote === undefined) return undefined;
    const hostName = this.getHostName(remote);
    const file =
      this.files.get(hostName) ?? this.hostFiles.get(hostName) ?? this.createProgramFile(remote);
    this.files.set(name, file);
    this.files.set(hostName, file);
    return file;
  }

  getSourceFiles() {
    return [...this.getNames().values()].flatMap(
      (remote) => this.getSourceFile(this.getHostName(remote)) ?? [],
    );
  }

  getTypeChecker() {
    return (this.checker ??= new Checker(this));
  }

  getNode(handle: string) {
    const [index, , id] = handle.split(".", 3);
    const file =
      this.filesById.get(id) ??
      this.getSourceFile(this.getHostName(handle.slice(handle.indexOf(id) + id.length + 1)));
    if (file === undefined) {
      throw new TlaTypeScriptError(`tsrs names a node of no file: ${handle}`);
    }
    this.getFileId(file);
    return file.tree.getNode(Number(index));
  }

  getHandle(node: ParentNode) {
    return `${node.index}.${this.getFileId(node.getSourceFile())}`;
  }

  readTypeNode(params: ProgramParams<"typeToTypeNode">) {
    const bytes = this.session.askBytes("typeToTypeNode", {
      snapshot: this.snapshot,
      project: this.project,
      ...params,
    });
    return bytes === undefined ? undefined : createSyntheticFile(bytes).tree.getRoot();
  }

  getSyntacticDiagnostics(file?: SourceFile) {
    return this.getDiagnostics("getSyntacticDiagnostics", this.getFileParams(file));
  }

  getSemanticDiagnostics(file?: SourceFile) {
    return this.getDiagnostics("getSemanticDiagnostics", this.getFileParams(file));
  }

  getGlobalDiagnostics() {
    return this.getDiagnostics("getGlobalDiagnostics", {});
  }

  getOptionsDiagnostics() {
    return this.getDiagnostics("getProgramDiagnostics", {});
  }

  getConfigFileParsingDiagnostics(): Diagnostic[] {
    return [];
  }

  getCompilerOptions() {
    return this.options;
  }

  getRootFileNames() {
    return this.rootNames;
  }

  getProjectReferences() {
    return this.references;
  }

  getModeForUsageLocation(file: SourceFile, usage: ParentNode) {
    const mode = this.ask("getModeForUsageLocation", {
      file: this.getRemoteName(file),
      usage: this.getHandle(usage),
    });
    return mode === 0 ? undefined : mode;
  }

  // HACK: TypeScript 6's programs are closures, and callers read this one off the program.
  readonly getResolvedModule = (file: SourceFile, moduleName: string, mode: number | undefined) => {
    if (moduleName === "") return undefined;
    const resolved = this.ask("getResolvedModule", {
      file: this.getRemoteName(file),
      moduleName,
      mode: mode ?? 0,
    });
    return resolved === null
      ? undefined
      : {
          resolvedModule: {
            ...resolved,
            resolvedFileName: this.getHostName(resolved.resolvedFileName),
          },
        };
  };

  isSourceFileFromExternalLibrary(file: SourceFile) {
    return this.getMetadata(file)?.isFromExternalLibrary ?? false;
  }

  isSourceFileDefaultLibrary(file: SourceFile) {
    return this.getMetadata(file)?.isDefaultLibrary ?? false;
  }

  emit(file: SourceFile, writeFile: (name: string, text: string) => void) {
    const output = this.ask("getJavaScriptEmit", { files: [this.getRemoteName(file)] });
    for (const written of output.outputFiles) {
      writeFile(written.fileName, getInteropText(written.text, this.options));
    }
    return { emitSkipped: output.emitSkipped, diagnostics: [] };
  }

  private getMetadata(file: SourceFile) {
    return this.ask("getSourceFileMetadata", { file: this.getRemoteName(file) });
  }

  private getDiagnostics(
    method:
      | "getSyntacticDiagnostics"
      | "getSemanticDiagnostics"
      | "getGlobalDiagnostics"
      | "getProgramDiagnostics",
    params: ProgramParams<typeof method>,
  ) {
    return (this.ask(method, params) ?? []).map((data) =>
      createDiagnostic(data, (name) => this.getSourceFile(this.getHostName(name))),
    );
  }

  private getFileParams(file: SourceFile | undefined) {
    return file === undefined ? {} : { files: [this.getRemoteName(file)] };
  }

  private getHostName(remote: string) {
    const path = getHostPath(remote);
    return this.aliases.get(path) ?? path;
  }

  private getRemoteName(file: SourceFile) {
    return this.remoteNames.get(file.fileName) ?? this.getProgramPath(getRemotePath(file.fileName));
  }

  private getKey(name: string) {
    return this.session.isCaseSensitive() ? name : name.toLowerCase();
  }

  private getNames() {
    return (this.knownNames ??= new Map(
      this.ask("getSourceFileNames", {}).map((name) => [this.getKey(name), name]),
    ));
  }

  private createProgramFile(remote: string): SourceFile {
    return new SourceFile({
      fileName: this.getHostName(remote),
      text: undefined,
      impliedNodeFormat: undefined,
      languageVersion: ScriptTarget.ESNext,
      readTree: (file) => new SyntaxTree(file, this.readTree(remote)),
      readErrors: (file) => this.getSyntacticDiagnostics(file),
    });
  }

  readFileTree(file: SourceFile) {
    return new SyntaxTree(file, this.readTree(this.getRemoteName(file)));
  }

  private readTree(remote: string) {
    const bytes = this.session.askBytes("getSourceFile", {
      snapshot: this.snapshot,
      project: this.project,
      file: remote,
    });
    if (bytes === undefined) throw new TlaTypeScriptError(`tsrs has no ${remote}`);
    return bytes;
  }

  private getFileId(file: SourceFile): string {
    const known = this.fileIds.get(file);
    if (known !== undefined) return known;
    const own = this.getSourceFile(file.fileName);
    if (own !== undefined && own !== file && own.text === file.text) {
      const id = this.getFileId(own);
      this.fileIds.set(file, id);
      return id;
    }
    const bytes = this.readTree(this.getRemoteName(file));
    file.adoptTree(new SyntaxTree(file, bytes));
    const id = `#${getTreeId(bytes)}`;
    this.fileIds.set(file, id);
    this.filesById.set(id, file);
    return id;
  }
}

const createSyntheticFile = (bytes: Uint8Array) =>
  new SourceFile({
    fileName: "",
    text: "",
    impliedNodeFormat: undefined,
    languageVersion: ScriptTarget.ESNext,
    readTree: (file) => new SyntaxTree(file, bytes),
    readErrors: () => [],
  });

export const createProgram = (session: Session, given: CreateProgramOptions) =>
  new Program(session, given);
