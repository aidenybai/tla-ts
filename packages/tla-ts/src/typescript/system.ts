import ts from "@typescript/typescript6";
import { listProcessKeys } from "../worker";
import { joinPath } from "./common-js";
import type { getTsxRuntime } from "./spec/tsx";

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

interface HostStream {
  isTTY: boolean;
  columns: number | undefined;
  rows: number | undefined;
}

export interface HostProcess {
  execPath: string;
  platform: string;
  arch: string;
  version: string;
  cwd: string;
  env: [string, string][];
  versions: [string, string][];
  stdin: HostStream;
  stdout: HostStream;
  stderr: HostStream;
  keys: string[];
}

export type Runner = "node" | "tsx" | "bundler";

type ProgramRunner = "node" | ReturnType<typeof getTsxRuntime>;

interface HostNavigator {
  userAgent: string;
  platform: string;
  language: string;
}

export interface ParsedProject {
  project: ts.ParsedCommandLine;
  fileNames: ReadonlySet<string>;
}

export interface ProgramSystem {
  // Whether the files are the host's own, which Node's resolution finds where Node runs.
  isHost: boolean;
  /** The runner that loads the program's modules, which only the host's files may name tsx: bundler runs as tsx does in place of a bundler. */
  runner: ProgramRunner;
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
  getCurrentDirectory: () => string;
  getEnvironmentVariable: (name: string) => string | undefined;
  // The process that Node gives a program it runs here, or undefined where no Node runs it.
  getProcess: () => HostProcess | undefined;
  // The navigator that Node gives a program it runs here, or undefined where no Node runs it.
  getNavigator: () => HostNavigator | undefined;
  projects: Map<string, ParsedProject>;
}

const getHostStream = (descriptor: number, stream: NodeJS.WriteStream): HostStream => {
  const isTTY = process.getBuiltinModule("node:tty").isatty(descriptor);
  return {
    isTTY,
    columns: isTTY ? stream.columns : undefined,
    rows: isTTY ? stream.rows : undefined,
  };
};

// A Node worker's process lacks some of the main thread's methods, such as _debugProcess.
const getProcessKeys = () => {
  const mainKeys: unknown = Reflect.get(
    Object(process.getBuiltinModule("node:worker_threads").workerData),
    "mainProcessKeys",
  );
  return Array.isArray(mainKeys) ? mainKeys : listProcessKeys();
};

const getHostProcess = (): HostProcess => ({
  execPath: process.execPath,
  platform: process.platform,
  arch: process.arch,
  version: process.version,
  cwd: process.cwd(),
  env: Object.entries(process.env).flatMap((entry): [string, string][] =>
    entry[1] === undefined ? [] : [[entry[0], entry[1]]],
  ),
  versions: Object.entries(process.versions).flatMap((entry): [string, string][] =>
    entry[1] === undefined ? [] : [[entry[0], entry[1]]],
  ),
  stdin: {
    isTTY: process.getBuiltinModule("node:tty").isatty(0),
    columns: undefined,
    rows: undefined,
  },
  stdout: getHostStream(1, process.stdout),
  stderr: getHostStream(2, process.stderr),
  keys: getProcessKeys(),
});

export const getHostSystem = (runner: ProgramRunner = "node"): ProgramSystem => {
  const system = ts.sys;
  return {
    isHost: true,
    runner,
    useCaseSensitiveFileNames: system.useCaseSensitiveFileNames,
    fileExists: system.fileExists,
    directoryExists: system.directoryExists,
    getDirectories: system.getDirectories,
    readDirectory: system.readDirectory,
    readFile: (path) => system.readFile(path),
    realpath: (path) => system.realpath?.(path) ?? path,
    resolvePath: system.resolvePath,
    getCurrentDirectory: system.getCurrentDirectory,
    getEnvironmentVariable: (name) => process.env[name],
    getProcess: getHostProcess,
    getNavigator: () => ({
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      language: navigator.language,
    }),
    projects: new Map(),
  };
};

interface EntryFile {
  fileName: string;
  source: string;
}

export const createMemorySystem = (
  files: ReadonlyMap<string, string>,
  entry: EntryFile,
): ProgramSystem => {
  const texts = new Map(
    [...files, [entry.fileName, entry.source] as const].map((file) => [
      joinPath("/", file[0]),
      file[1],
    ]),
  );
  const entries = new Map([["/", { files: new Set<string>(), directories: new Set<string>() }]]);
  for (const path of texts.keys()) {
    const segments = path.split("/").slice(1);
    for (let index = 0; index < segments.length; index++) {
      const segment = segments[index];

      const directory = `/${segments.slice(0, index).join("/")}`;
      const parent = entries.get(directory) ?? { files: new Set(), directories: new Set() };
      entries.set(directory, parent);
      (index === segments.length - 1 ? parent.files : parent.directories).add(segment);
    }
  }
  const resolveFromRoot = (path: string) => joinPath("/", path);
  return {
    isHost: false,
    runner: "node",
    useCaseSensitiveFileNames: true,
    fileExists: (path) => texts.has(resolveFromRoot(path)),
    directoryExists: (path) => entries.has(resolveFromRoot(path)),
    getDirectories: (path) => [...(entries.get(resolveFromRoot(path))?.directories ?? [])],
    readDirectory: (path, extensions, excludes, includes, depth) =>
      matchFiles(
        path,
        extensions,
        excludes,
        includes,
        true,
        "/",
        depth,
        (directory) => {
          const found = entries.get(resolveFromRoot(directory));
          return { files: [...(found?.files ?? [])], directories: [...(found?.directories ?? [])] };
        },
        resolveFromRoot,
      ),
    readFile: (path) => texts.get(resolveFromRoot(path)),
    realpath: resolveFromRoot,
    resolvePath: resolveFromRoot,
    getCurrentDirectory: () => "/",
    getEnvironmentVariable: (name) => (name === "NODE_ENV" ? "production" : undefined),
    getProcess: () => undefined,
    getNavigator: () => undefined,
    projects: new Map(),
  };
};
