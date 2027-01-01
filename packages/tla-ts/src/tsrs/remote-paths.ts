import type { CompilerOptions } from "tsrs/proto";
import { joinPath } from "../paths";

export const BUNDLED_SCHEME = "bundled:";

// HACK: tsrs refuses the path of a file on a Windows share, so it gets one under this folder instead.
const SHARE_DIRECTORY = "/tla-shares/";
// HACK: tsrs names only the folder of an import, so a folder's JavaScript moves here where its declarations name other files.
const SCRIPT_DIRECTORY = "/tla-scripts";
const JAVASCRIPT_EXTENSION = /\.[cm]?jsx?$/;
const ROOT_EXTENSION = /\.(?:[cm]?[jt]sx?|json)$/;
const ROOTED_PATH = /^(?:\/|[a-zA-Z]:\/)/;

export const getRootedPath = (directory: string, path: string) =>
  ROOTED_PATH.test(path) ? path : joinPath(directory, path);

export const isSharePath = (path: string) => path.startsWith("//");

export const getRemotePath = (path: string) =>
  isSharePath(path) ? `${SHARE_DIRECTORY}${path.slice(2)}` : path;

export const isScriptPath = (path: string) => path.startsWith(`${SCRIPT_DIRECTORY}/`);

export const getScriptPath = (path: string) => {
  if (!JAVASCRIPT_EXTENSION.test(path)) return path;
  return `${SCRIPT_DIRECTORY}${path.startsWith("/") ? "" : "/"}${path}`;
};

const getPathOfScript = (path: string) =>
  path.slice(SCRIPT_DIRECTORY.length).replace(/^\/(?=[a-zA-Z]:\/)/, "");

export const getHostPath = (path: string): string => {
  if (isScriptPath(path)) return getHostPath(getPathOfScript(path));
  return path.startsWith(SHARE_DIRECTORY) ? `//${path.slice(SHARE_DIRECTORY.length)}` : path;
};

export const getRemotePaths = (options: CompilerOptions): CompilerOptions =>
  JSON.parse(JSON.stringify(options).replaceAll('"//', `"${SHARE_DIRECTORY}`));

export const getHostPaths = <Value>(value: Value): Value =>
  JSON.parse(JSON.stringify(value).replaceAll(`"${SHARE_DIRECTORY}`, '"//'));

// HACK: tsrs takes only absolute names that end in a script's extension, unlike names such as `tla-ts:dom`.
export const getRemoteName = (name: string, directory: string) => {
  if (!ROOT_EXTENSION.test(name)) return `/tla-roots/${encodeURIComponent(name)}.js`;
  if (name.startsWith(BUNDLED_SCHEME)) return name;
  if (!ROOTED_PATH.test(name)) return getRootedPath(directory, name);
  return getRemotePath(name.includes("/.") ? joinPath(name, "") : name);
};
