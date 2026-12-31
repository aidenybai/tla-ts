import { fileSystem } from "../file-system";
import { type DirectoryEntries, matchFiles } from "./match-files";

const NO_ENTRIES: DirectoryEntries = { files: [], directories: [] };

const readStatus = (path: string) => {
  try {
    return fileSystem.statSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
};

const readBytes = (path: string) => {
  try {
    return fileSystem.readFileSync(path);
  } catch {
    return undefined;
  }
};

export const readFile = (path: string) => {
  const bytes = readBytes(path);
  if (bytes === undefined) return undefined;
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return bytes
      .subarray(0, bytes.length & ~1)
      .swap16()
      .toString("utf16le", 2);
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString("utf16le", 2);
  const hasMark = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return bytes.toString("utf8", hasMark ? 3 : 0);
};

export const fileExists = (path: string) => readStatus(path)?.isFile() ?? false;

export const directoryExists = (path: string) => readStatus(path)?.isDirectory() ?? false;

const readEntries = (path: string) => {
  try {
    return fileSystem.readdirSync(path === "" ? "." : path, { withFileTypes: true });
  } catch {
    return undefined;
  }
};

const getEntries = (path: string): DirectoryEntries => {
  const entries = readEntries(path);
  if (entries === undefined) return NO_ENTRIES;
  const files: string[] = [];
  const directories: string[] = [];
  for (const entry of entries) {
    const status = entry.isSymbolicLink() ? readStatus(`${path}/${entry.name}`) : entry;
    if (status?.isFile() === true) files.push(entry.name);
    else if (status?.isDirectory() === true) directories.push(entry.name);
  }
  return { files: files.toSorted(), directories: directories.toSorted() };
};

const getRealPath = (path: string) => {
  try {
    return process.platform === "win32" && path.length >= 260
      ? fileSystem.realpathSync(path)
      : fileSystem.realpathSync.native(path);
  } catch {
    return path;
  }
};

const swapCase = (text: string) =>
  text.replace(/\w/g, (character) =>
    character === character.toUpperCase() ? character.toLowerCase() : character.toUpperCase(),
  );

const isCaseSensitive = () =>
  process.platform !== "win32" && readStatus(swapCase(import.meta.filename)) === undefined;

export const createSystem = () => {
  let hasCases: boolean | undefined;
  const hasCaseSensitiveNames = () => (hasCases ??= isCaseSensitive());
  return {
    get useCaseSensitiveFileNames() {
      return hasCaseSensitiveNames();
    },
    fileExists,
    directoryExists,
    getDirectories: (path: string) => [...getEntries(path).directories],
    readDirectory: (
      path: string,
      extensions?: readonly string[],
      excludes?: readonly string[],
      includes?: readonly string[],
      depth?: number,
    ) =>
      matchFiles(
        path,
        extensions,
        excludes,
        includes,
        hasCaseSensitiveNames(),
        process.cwd(),
        depth,
        getEntries,
        getRealPath,
      ),
    readFile,
    realpath: getRealPath,
    resolvePath: (path: string) => process.getBuiltinModule("node:path").resolve(path),
    getCurrentDirectory: () => process.cwd(),
  };
};
