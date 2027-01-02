import ts from "@typescript/typescript6";
import type { CompileOptions } from "../compile";
import {
  getLiveHostNavigator,
  getLiveHostProcess,
  type HostNavigator,
  type HostProcess,
} from "./host-env";
import { getNativePath, getSlashPath, joinPath } from "../paths";

const IS_CASE_SENSITIVE = true;

export type { HostProcess };

interface DirectoryEntries {
  files: string[];
  directories: string[];
}

// HACK: TypeScript's types leave out matchFiles, which its system's readDirectory runs.
const matchFiles: (
  path: string,
  extensions: readonly string[] | undefined,
  excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined,
  useCaseSensitiveFileNames: boolean,
  currentDirectory: string,
  depth: number | undefined,
  getFileSystemEntries: (path: string) => DirectoryEntries,
  realpath: (path: string) => string,
) => string[] = Reflect.get(ts, "matchFiles");

export const createSingleFileReadDirectory = (
  targetFile: string,
  system: ProgramSystem,
): ProgramSystem["readDirectory"] => {
  const normTarget = targetFile.replaceAll("\\", "/");
  const compareTarget = system.useCaseSensitiveFileNames ? normTarget : normTarget.toLowerCase();
  const emptyEntries: DirectoryEntries = { files: [], directories: [] };
  const getFileSystemEntries = (dirPath: string): DirectoryEntries => {
    const raw = dirPath.replaceAll("\\", "/");
    const norm = raw.length > 1 && raw.endsWith("/") ? raw.slice(0, -1) : raw;
    const compareDir = system.useCaseSensitiveFileNames ? norm : norm.toLowerCase();
    const prefix = compareDir === "/" ? "/" : `${compareDir}/`;
    if (!compareTarget.startsWith(prefix)) return emptyEntries;
    const rest = normTarget.slice(prefix.length);
    const slash = rest.indexOf("/");
    return slash === -1
      ? { files: [rest], directories: [] }
      : { files: [], directories: [rest.slice(0, slash)] };
  };
  return (rootDir, extensions, excludes, includes, depth) =>
    matchFiles(
      rootDir,
      extensions,
      excludes,
      includes,
      system.useCaseSensitiveFileNames,
      system.getCurrentDirectory(),
      depth,
      getFileSystemEntries,
      system.realpath,
    );
};

interface ParsedProject {
  project: ts.ParsedCommandLine;
  fileNames: ReadonlySet<string>;
}

export type LearnedLibrary =
  | "util"
  | "assert"
  | "assertErrors"
  | "comparisons"
  | "stream"
  | "timers"
  | "http"
  | "url"
  | "urlParse"
  | "encoding"
  | "crypto"
  | "zlib"
  | "brotliDecoder"
  | "brotliEncoder"
  | "process"
  | "asyncHooks";

interface GeneratedEntry {
  path: string;
  projectFile: string;
}

export interface ProgramSystem {
  // Whether the files are the host's own, which Node's resolution finds where Node runs.
  isHost: boolean;
  generatedEntry?: GeneratedEntry;
  readLibraries?: ReadonlyMap<LearnedLibrary, string>;
  useCaseSensitiveFileNames: boolean;
  fileExists: (path: string) => boolean;
  directoryExists: (path: string) => boolean;
  getDirectories: (path: string) => string[];
  readDirectory: (
    path: string,
    extensions?: readonly string[],
    excludes?: readonly string[],
    includes?: readonly string[],
    depth?: number,
  ) => string[];
  readFile: (path: string) => string | undefined;
  realpath: (path: string) => string;
  resolvePath: (path: string) => string;
  getNativePath: (path: string) => string;
  getCurrentDirectory: () => string;
  getEnvironmentVariable: (name: string) => string | undefined;
  // The process that Node gives a program it runs here, or undefined where no Node runs it.
  getProcess: () => HostProcess | undefined;
  // The navigator that Node gives a program it runs here, or undefined where no Node runs it.
  getNavigator: () => HostNavigator | undefined;
  projects: Map<string, ParsedProject>;
  parsedFiles: Map<string, ts.SourceFile>;
}

// Node loads a module by fs.realpathSync, which keeps the case and the short names of a Windows path that TypeScript's realpath replaces.
const getHostRealPath = (path: string) => {
  if (process.platform !== "win32") return ts.sys.realpath?.(path) ?? path;
  const fileSystem = process.getBuiltinModule("node:fs");
  return fileSystem.existsSync(path) ? getSlashPath(fileSystem.realpathSync(path)) : path;
};

export const getHostSystem = (): ProgramSystem => {
  const system = ts.sys;
  return {
    isHost: true,
    useCaseSensitiveFileNames: system.useCaseSensitiveFileNames,
    fileExists: system.fileExists,
    directoryExists: system.directoryExists,
    getDirectories: system.getDirectories,
    readDirectory: system.readDirectory,
    readFile: (path) => system.readFile(path),
    realpath: getHostRealPath,
    resolvePath: (path) => getSlashPath(system.resolvePath(path)),
    getNativePath,
    getCurrentDirectory: () => getSlashPath(system.getCurrentDirectory()),
    getEnvironmentVariable: (name) => process.env[name],
    getProcess: getLiveHostProcess,
    getNavigator: getLiveHostNavigator,
    projects: new Map(),
    parsedFiles: new Map(),
  };
};

interface EntryFile {
  fileName: string;
  source: string;
}

const resolveFromRoot = (path: string) => {
  const len = path.length;
  if (len === 0) return "/";
  const first = path.charCodeAt(0);
  if (first === 47) {
    if (len === 1) return "/";
    if (path.charCodeAt(len - 1) !== 47 && path.indexOf("//") === -1 && path.indexOf("/.") === -1) {
      return path;
    }
    return joinPath("/", path);
  }
  if (
    first !== 46 &&
    path.charCodeAt(len - 1) !== 47 &&
    path.indexOf("//") === -1 &&
    path.indexOf("/.") === -1
  ) {
    return `/${path}`;
  }
  return joinPath("/", path);
};

export const createMemorySystem = (
  files: ReadonlyMap<string, string>,
  entry: EntryFile,
): ProgramSystem => {
  const texts = new Map<string, string>();
  for (const [rawPath, source] of files) {
    texts.set(resolveFromRoot(getSlashPath(rawPath)), source);
  }
  texts.set(resolveFromRoot(entry.fileName), entry.source);
  let entries: Map<string, { files: Set<string>; directories: Set<string> }> | undefined;
  const getEntries = () => {
    if (entries !== undefined) return entries;
    const map = new Map<string, { files: Set<string>; directories: Set<string> }>([
      ["/", { files: new Set<string>(), directories: new Set<string>() }],
    ]);
    for (const path of texts.keys()) {
      const lastSlash = path.lastIndexOf("/");
      if (lastSlash < 0) continue;
      const baseName = path.slice(lastSlash + 1);
      const dir = lastSlash === 0 ? "/" : path.slice(0, lastSlash);
      let dirEntry = map.get(dir);
      if (dirEntry !== undefined) {
        dirEntry.files.add(baseName);
        continue;
      }
      dirEntry = { files: new Set([baseName]), directories: new Set() };
      map.set(dir, dirEntry);
      let childDir = dir;
      while (childDir.length > 1) {
        const slash = childDir.lastIndexOf("/");
        const segment = childDir.slice(slash + 1);
        const parentDir = slash === 0 ? "/" : childDir.slice(0, slash);
        const parentEntry = map.get(parentDir);
        if (parentEntry !== undefined) {
          parentEntry.directories.add(segment);
          break;
        }
        map.set(parentDir, { files: new Set(), directories: new Set([segment]) });
        childDir = parentDir;
      }
    }
    entries = map;
    return map;
  };
  return {
    isHost: false,
    useCaseSensitiveFileNames: true,
    fileExists: (path) => texts.has(resolveFromRoot(path)),
    directoryExists: (path) => getEntries().has(resolveFromRoot(path)),
    getDirectories: (path) => [...(getEntries().get(resolveFromRoot(path))?.directories ?? [])],
    readDirectory: (path, extensions, excludes, includes, depth) => {
      const map = getEntries();
      return matchFiles(
        path,
        extensions,
        excludes,
        includes,
        IS_CASE_SENSITIVE,
        "/",
        depth,
        (directory) => {
          const found = map.get(resolveFromRoot(directory));
          return { files: [...(found?.files ?? [])], directories: [...(found?.directories ?? [])] };
        },
        resolveFromRoot,
      );
    },
    readFile: (path) => texts.get(resolveFromRoot(path)),
    realpath: resolveFromRoot,
    resolvePath: resolveFromRoot,
    getNativePath: (path) => path,
    getCurrentDirectory: () => "/",
    getEnvironmentVariable: (name) => (name === "NODE_ENV" ? "production" : undefined),
    getProcess: () => undefined,
    getNavigator: () => undefined,
    projects: new Map(),
    parsedFiles: new Map(),
  };
};

export const getProgramSystem = (options: CompileOptions, fileName: string): ProgramSystem =>
  options.files === undefined && ts.sys !== undefined
    ? getHostSystem()
    : createMemorySystem(options.files ?? new Map(), { fileName, source: options.source });
