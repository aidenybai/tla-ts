import { ScriptTarget, SyntaxKind } from "tsrs/ast";
import type { CompilerOptions, ResolvedModule } from "tsrs/proto";
import { ModuleKind, ModuleResolutionKind } from "tsrs/sync";
import { getParentDirectory, isRootDirectory } from "../paths";
import type { SyntaxNode } from "./nodes";
import { getHostPaths, getRemotePath, getRemotePaths } from "./remote-paths";
import type { FileHost, Session } from "./session";

export interface ResolutionHost {
  readFile: (path: string) => string | undefined;
  fileExists: (path: string) => boolean;
  directoryExists?: (path: string) => boolean;
  realpath?: (path: string) => string;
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

// HACK: tsrs refuses an option that it doesn't know, and tla adds two of its own.
export const getRemoteOptions = (options: CompilerOptions): CompilerOptions => {
  const {
    configFilePath: _configFilePath,
    ignoreDeprecations: _ignoreDeprecations,
    ...known
  }: CompilerOptions & { ignoreDeprecations?: string } = options;
  return getRemotePaths(known);
};

export class ModuleResolutionCache {
  private readonly session: Session;
  private readonly options: CompilerOptions;
  private readonly found: Map<string, ResolvedNames>;
  private resolver: number | undefined;

  constructor(session: Session, options: CompilerOptions) {
    this.session = session;
    this.options = options;
    this.found = new Map();
    this.resolver = undefined;
  }

  resolve(moduleName: string, directory: string, mode: number | undefined, host: ResolutionHost) {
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

const getResolutionKind = (options: CompilerOptions) => {
  if (options.moduleResolution !== undefined) return options.moduleResolution;
  const module = options.module ?? ModuleKind.ESNext;
  return module < ModuleKind.Node16 || module > ModuleKind.NodeNext
    ? ModuleResolutionKind.Bundler
    : module === ModuleKind.NodeNext
      ? ModuleResolutionKind.NodeNext
      : ModuleResolutionKind.Node16;
};

const isNodeResolution = (options: CompilerOptions) => {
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
  options: CompilerOptions,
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
  options: CompilerOptions,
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

export const getEmitScriptTarget = (options: CompilerOptions) =>
  options.target ?? ScriptTarget.ES2025;

export const getDefaultLibFileName = (options: CompilerOptions) => {
  const target = getEmitScriptTarget(options);
  if (target === ScriptTarget.ES2015) return "lib.es6.d.ts";
  if (target < ScriptTarget.ES2015) return "lib.d.ts";
  return `lib.${ScriptTarget[target].toLowerCase()}.full.d.ts`;
};
