import { ScriptTarget, SyntaxKind } from "tsrs/ast";
import type { CompilerOptions, ResolvedModule } from "tsrs/proto";
import { JsxEmit, ModuleDetectionKind, ModuleKind, ModuleResolutionKind } from "tsrs/sync";
import { getParentDirectory, isRootDirectory, joinPath } from "../paths";
import type { SourceFile, SyntaxNode } from "./nodes";
import { getHostPaths, getRemotePath, getRemotePaths, getRootedPath } from "./remote-paths";
import type { FileHost, Session } from "./session";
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

export const getFileHost = (host: ResolutionHost): FileHost => ({
  readFile: (path) => host.readFile(path),
  fileExists: (path) => host.fileExists(path),
  directoryExists: host.directoryExists,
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

export class ModuleResolutionCache {
  private readonly session: Session;
  private readonly options: GivenOptions;
  private readonly found: Map<string, ResolvedNames>;
  private readonly redirected: Map<GivenOptions, ModuleResolutionCache>;
  private resolver: number | undefined;

  constructor(session: Session, options: GivenOptions) {
    this.session = session;
    this.options = options;
    this.found = new Map();
    this.redirected = new Map();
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
    const answer = this.session.runWithHost(getFileHost(host), () =>
      this.session.ask("resolveModuleName", {
        resolver,
        moduleName,
        containingDirectory: getRemotePath(directory),
        resolutionMode: mode ?? ModuleKind.None,
      }),
    );
    const resolved = { resolvedModule: getHostPaths(answer).resolvedModule ?? undefined };
    this.found.set(key, resolved);
    return resolved;
  }

  getPackageJsonInfoCache() {
    return undefined;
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

const isNodeResolution = (options: GivenOptions) => {
  const kind = getResolutionKind(options);
  return kind >= ModuleResolutionKind.Node16 && kind <= ModuleResolutionKind.NodeNext;
};

const readPackageType = (fileName: string, host: ResolutionHost): unknown => {
  for (let path = fileName; !isRootDirectory(path);) {
    path = getParentDirectory(path);
    const manifest = `${path.replace(/\/$/, "")}/package.json`;
    const text = host.fileExists(manifest) ? host.readFile(manifest) : undefined;
    if (text === undefined) continue;
    try {
      return JSON.parse(text)?.type;
    } catch {
      return undefined;
    }
  }
  return undefined;
};

export const getImpliedNodeFormatForFile = (
  fileName: string,
  _cache: unknown,
  host: ResolutionHost,
  options: GivenOptions,
) => {
  if (/\.m[jt]s$/.test(fileName)) return ModuleKind.ESNext;
  if (/\.c[jt]s$/.test(fileName)) return ModuleKind.CommonJS;
  if (!isNodeResolution(options) && !fileName.includes("/node_modules/")) return undefined;
  if (!/\.[jt]sx?$/.test(fileName)) return undefined;
  return readPackageType(fileName, host) === "module" ? ModuleKind.ESNext : ModuleKind.CommonJS;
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
