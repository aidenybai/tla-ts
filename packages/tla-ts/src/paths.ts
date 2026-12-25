const isWindows = globalThis.process?.platform === "win32";

const PATH_ROOT = /^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+\/|\/)/;

export const getSlashPath = (path: string) => (isWindows ? path.replaceAll("\\", "/") : path);

export const getNativePath = (path: string) => (isWindows ? path.replaceAll("/", "\\") : path);

// Node names a package.json on Windows by the path with a \\?\ prefix that it opens the file by.
export const getManifestPath = (path: string) =>
  isWindows ? process.getBuiltinModule("node:path").toNamespacedPath(path) : path;

// Node ends each line that it prints on Windows with \r\n.
export const splitNodeLines = (text: string) => text.split(isWindows ? "\r\n" : "\n");

export const getPathRoot = (path: string) => PATH_ROOT.exec(path)?.[0];

export const getParentDirectory = (path: string) =>
  path.slice(0, Math.max(path.lastIndexOf("/"), getPathRoot(path)?.length ?? 1));

export const isRootDirectory = (directory: string) => getParentDirectory(directory) === directory;

export const joinPath = (directory: string, relative: string) => {
  const root = getPathRoot(directory) ?? "/";
  const segments: string[] = [];
  const base = relative.startsWith("/") ? "" : directory.replace(PATH_ROOT, "");
  for (const segment of `${base}/${relative}`.split("/")) {
    if (segment === "..") segments.pop();
    else if (segment !== "" && segment !== ".") segments.push(segment);
  }
  return `${root}${segments.join("/")}`;
};

// The URL of a file's absolute path, as Node's pathToFileURL gives it, where Node runs.
export const pathToFileURL = (path: string) =>
  globalThis.process?.getBuiltinModule?.("node:url").pathToFileURL(path) ??
  new URL(path, "file:///");
