import { ScriptTarget, SyntaxKind } from "tsrs/ast";
import type { CompilerOptions, ResolvedModule } from "tsrs/proto";
import { JsxEmit, ModuleDetectionKind, ModuleKind, ModuleResolutionKind } from "tsrs/sync";
import { getParentDirectory, isRootDirectory, joinPath } from "../paths";
import type { SourceFile, SyntaxNode } from "./nodes";
import { getHostPaths, getRemotePath, getRemotePaths, getRootedPath } from "./remote-paths";
import { type FileHost, ON_DISK, type Session } from "./session";
import { directoryExists, fileExists, readFile } from "./system";
import type { SyntaxTree } from "./tree";

export interface ResolutionHost {
  readFile: (path: string) => string | undefined;
  fileExists: (path: string) => boolean;
  directoryExists?: (path: string) => boolean;
  realpath?: (path: string) => string;
}

export interface ProjectRedirect {
  commandLine: { options: GivenOptions };
}

interface ResolvedNames {
  resolvedModule: ResolvedModule | undefined;
}

const askDisk = (): typeof ON_DISK => ON_DISK;

export const getFileHost = (host: ResolutionHost): FileHost => ({
  readFile: host.readFile === readFile ? askDisk : (path) => host.readFile(path),
  fileExists: host.fileExists === fileExists ? askDisk : (path) => host.fileExists(path),
  directoryExists: host.directoryExists === directoryExists ? undefined : host.directoryExists,
  realpath: host.realpath,
  getAccessibleEntries: undefined,
  resolveModule: undefined,
});

interface HostOptions {
  configFilePath?: string;
  ignoreDeprecations?: string;
  baseUrl?: string;
  downlevelIteration?: boolean;
  esModuleInterop?: boolean;
  allowSyntheticDefaultImports?: boolean;
  alwaysStrict?: boolean;
}

export type GivenOptions = Omit<CompilerOptions, "configFilePath"> & HostOptions;

const getBasePaths = (baseUrl: string, paths: CompilerOptions["paths"]) => {
  const based: Record<string, string[]> = {};
  for (const [pattern, targets] of Object.entries({ "*": [], ...paths })) {
    based[pattern] = [
      ...targets.map((target) => getRootedPath(baseUrl, target)),
      joinPath(baseUrl, pattern),
    ];
  }
  return based;
};

// HACK: tsrs refuses an option that it doesn't know or that TypeScript 7 removed, so it gets one with the same effect.
export const getRemoteOptions = (options: GivenOptions): CompilerOptions => {
  const {
    configFilePath: _configFilePath,
    ignoreDeprecations: _ignoreDeprecations,
    downlevelIteration: _downlevelIteration,
    esModuleInterop: _esModuleInterop,
    allowSyntheticDefaultImports: _allowSyntheticDefaultImports,
    alwaysStrict: _alwaysStrict,
    baseUrl,
    ...known
  } = options;
  return getRemotePaths({
    ...known,
    ...(baseUrl === undefined ? {} : { paths: getBasePaths(baseUrl, options.paths) }),
    ...(options.moduleResolution === ModuleResolutionKind.Node10
      ? {
          moduleResolution: ModuleResolutionKind.Bundler,
          resolvePackageJsonExports: false,
          resolvePackageJsonImports: false,
        }
      : {}),
  });
};

// HACK: TypeScript 7 always writes CommonJS with esModuleInterop.
export const getInteropText = (text: string, options: GivenOptions) => {
  if (options.esModuleInterop !== false) return text;
  const plain = text
    .replace(/^var __(?:importDefault|importStar|setModuleDefault) = [^]*?^\}.*;\r?\n/gm, "")
    .replace(/\b__import(?:Default|Star)\((require\([^()]*\)|\w+)\)/g, "$1");
  return plain.includes("__createBinding(")
    ? plain
    : plain.replace(/^var __createBinding = [^]*?^\}\)\);\r?\n/m, "");
};

const RELATIVE_NAME = /^\.\.?(?:\/|$)/;

type PackageTypes = Map<string, unknown>;

export class ModuleResolutionCache {
  private readonly session: Session;
  private readonly options: GivenOptions;
  private readonly found: Map<string, ResolvedNames>;
  private readonly redirected: Map<GivenOptions, ModuleResolutionCache>;
  private readonly packageTypes: PackageTypes;
  private readonly packageTexts: Map<string, string | undefined>;
  private resolver: number | undefined;

  constructor(session: Session, options: GivenOptions) {
    this.session = session;
    this.options = options;
    this.found = new Map();
    this.redirected = new Map();
    this.packageTypes = new Map();
    this.packageTexts = new Map();
    this.resolver = undefined;
  }

  getRedirected(redirect: ProjectRedirect | undefined): ModuleResolutionCache {
    if (redirect === undefined) return this;
    const options = redirect.commandLine.options;
    const cache = this.redirected.get(options) ?? new ModuleResolutionCache(this.session, options);
    this.redirected.set(options, cache);
    return cache;
  }

  resolve(moduleName: string, directory: string, mode: number | undefined, host: ResolutionHost) {
    if (moduleName === "") return { resolvedModule: undefined };
    const key = `${directory}\0${moduleName}\0${mode}`;
    const known = this.found.get(key);
    if (known !== undefined) return known;
    const resolver = (this.resolver ??= this.session.ask("createModuleResolver", {
      compilerOptions: getRemoteOptions(this.options),
    }));
    const files = getFileHost(host);
    const answer = this.session.runWithHost(
      RELATIVE_NAME.test(moduleName)
        ? { ...files, readFile: (path) => this.readForRelativeName(path, host, files) }
        : files,
      () =>
        this.session.ask("resolveModuleName", {
          resolver,
          moduleName,
          containingDirectory: getRemotePath(directory),
          resolutionMode: mode ?? ModuleKind.None,
          inProgressSnapshot: this.session.building,
        }),
    );
    const resolved = { resolvedModule: getHostPaths(answer).resolvedModule ?? undefined };
    this.found.set(key, resolved);
    return resolved;
  }

  getPackageJsonInfoCache() {
    return this.packageTypes;
  }

  private readForRelativeName(path: string, host: ResolutionHost, files: FileHost) {
    if (!path.endsWith("/package.json")) return files.readFile(path);
    if (!this.packageTexts.has(path)) {
      this.packageTexts.set(path, omitPackageEntries(host.readFile(path)));
    }
    return this.packageTexts.get(path);
  }
}

const getResolutionKind = (options: GivenOptions) => {
  if (options.moduleResolution !== undefined) return options.moduleResolution;
  const module = options.module ?? ModuleKind.ESNext;
  return module < ModuleKind.Node16 || module > ModuleKind.NodeNext
    ? ModuleResolutionKind.Bundler
    : module === ModuleKind.NodeNext
      ? ModuleResolutionKind.NodeNext
      : ModuleResolutionKind.Node16;
};

export const isNodeResolution = (options: GivenOptions) => {
  const kind = getResolutionKind(options);
  return kind >= ModuleResolutionKind.Node16 && kind <= ModuleResolutionKind.NodeNext;
};

const parsePackage = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// HACK: tsrs parses package.json again for each name, and a relative name never reads the entries that make it large.
const omitPackageEntries = (text: string | undefined) => {
  const manifest = text === undefined ? undefined : parsePackage(text);
  return manifest instanceof Object && !Array.isArray(manifest)
    ? JSON.stringify({ ...manifest, exports: undefined, imports: undefined })
    : text;
};

const readPackageType = (path: string, host: ResolutionHost, types: PackageTypes): unknown => {
  if (isRootDirectory(path)) return undefined;
  const directory = getParentDirectory(path);
  if (types.has(directory)) return types.get(directory);
  const manifest = `${directory.replace(/\/$/, "")}/package.json`;
  const text = host.fileExists(manifest) ? host.readFile(manifest) : undefined;
  const type =
    text === undefined
      ? readPackageType(directory, host, types)
      : Reflect.get(Object(parsePackage(text)), "type");
  types.set(directory, type);
  return type;
};

export const getImpliedNodeFormatForFile = (
  fileName: string,
  types: PackageTypes = new Map(),
  host: ResolutionHost,
  options: GivenOptions,
) => {
  if (/\.m[jt]s$/.test(fileName)) return ModuleKind.ESNext;
  if (/\.c[jt]s$/.test(fileName)) return ModuleKind.CommonJS;
  if (!isNodeResolution(options) && !fileName.includes("/node_modules/")) return undefined;
  if (!/\.[jt]sx?$/.test(fileName)) return undefined;
  return readPackageType(fileName, host, types) === "module"
    ? ModuleKind.ESNext
    : ModuleKind.CommonJS;
};

export const getUsageMode = (
  literal: SyntaxNode,
  impliedNodeFormat: number | undefined,
  options: GivenOptions,
) => {
  const parent = literal.parent;
  const isDynamicImport =
    parent?.kind === SyntaxKind.CallExpression &&
    parent.getFirstToken()?.kind === SyntaxKind.ImportKeyword;
  const isRequire =
    parent?.kind === SyntaxKind.ExternalModuleReference ||
    (parent?.kind === SyntaxKind.CallExpression && !isDynamicImport);
  if (getResolutionKind(options) === ModuleResolutionKind.Bundler) {
    return isRequire ? ModuleKind.CommonJS : ModuleKind.ESNext;
  }
  if (!isNodeResolution(options)) return undefined;
  if (isDynamicImport) return ModuleKind.ESNext;
  return isRequire || impliedNodeFormat !== ModuleKind.ESNext
    ? ModuleKind.CommonJS
    : ModuleKind.ESNext;
};

export const getEmitScriptTarget = (options: GivenOptions) => options.target ?? ScriptTarget.ES2025;

const MODULE_EXTENSION = /\.[cm][jt]s$/;

export const getSetExternalModuleIndicator = (options: GivenOptions) => {
  const module = options.module ?? ModuleKind.ESNext;
  const detection =
    options.moduleDetection ??
    (module >= ModuleKind.Node16 && module <= ModuleKind.NodeNext
      ? ModuleDetectionKind.Force
      : ModuleDetectionKind.Auto);
  const isJsxModule = options.jsx === JsxEmit.ReactJSX || options.jsx === JsxEmit.ReactJSXDev;
  return (file: SourceFile, tree: SyntaxTree) => {
    const isForced =
      !file.isDeclarationFile &&
      (detection === ModuleDetectionKind.Force ||
        (detection === ModuleDetectionKind.Auto &&
          (file.impliedNodeFormat === ModuleKind.ESNext ||
            MODULE_EXTENSION.test(file.fileName) ||
            (isJsxModule && tree.hasJsxTag()))));
    if (isForced) tree.forceModule();
    return isForced;
  };
};

export const getDefaultLibFileName = (options: GivenOptions) => {
  const target = getEmitScriptTarget(options);
  if (target === ScriptTarget.ES2015) return "lib.es6.d.ts";
  if (target < ScriptTarget.ES2015) return "lib.d.ts";
  return `lib.${ScriptTarget[target].toLowerCase()}.full.d.ts`;
};
