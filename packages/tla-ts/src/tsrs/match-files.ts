import { getParentDirectory, getPathRoot, joinPath } from "../paths";

export interface DirectoryEntries {
  files: readonly string[];
  directories: readonly string[];
}

type PatternUse = "files" | "directories" | "exclude";

const RESERVED_CHARACTER = /[^\w\s/]/g;
const NO_PACKAGE_FOLDER = "(?!(?:node_modules|bower_components|jspm_packages)(?:/|$))";
const ANY_FOLDERS = `(?:/${NO_PACKAGE_FOLDER}[^/.][^/]*)*?`;

const SINGLE_ASTERISK: Record<PatternUse, string> = {
  files: "(?:[^./]|(?:\\.(?!min\\.js$))?)*",
  directories: "[^/]*",
  exclude: "[^/]*",
};
const DOUBLE_ASTERISK: Record<PatternUse, string> = {
  files: ANY_FOLDERS,
  directories: ANY_FOLDERS,
  exclude: "(?:/.+?)?",
};

const getSlashed = (path: string) => path.replaceAll("\\", "/");

const combinePaths = (directory: string, path: string) =>
  directory === "" || getPathRoot(path) !== undefined
    ? path
    : path === ""
      ? directory
      : `${directory.replace(/\/$/, "")}/${path}`;

const getComponentPattern = (component: string, use: PatternUse) => {
  const replaceCharacters = (text: string) =>
    text.replace(RESERVED_CHARACTER, (character) =>
      character === "*" ? SINGLE_ASTERISK[use] : character === "?" ? "[^/]" : `\\${character}`,
    );
  if (use === "exclude") return replaceCharacters(component);
  const start = component.startsWith("*")
    ? `(?:[^./]${SINGLE_ASTERISK[use]})?`
    : component.startsWith("?")
      ? "[^./]"
      : "";
  const pattern = start + replaceCharacters(start === "" ? component : component.slice(1));
  return pattern === component ? pattern : NO_PACKAGE_FOLDER + pattern;
};

const getPattern = (spec: string, directory: string, use: PatternUse) => {
  const name = getSlashed(spec);
  const absolute = getPathRoot(name) === undefined ? joinPath(directory, name) : joinPath(name, "");
  const root = getPathRoot(absolute) ?? "/";
  const rest = absolute.slice(root.length);
  const components = [root.slice(0, -1), ...(rest === "" ? [] : rest.split("/"))];
  const last = components[components.length - 1];
  if (use !== "exclude" && last === "**") return undefined;
  if (!/[.*?]/.test(last)) components.push("**", "*");
  let pattern = "";
  let optionalCount = 0;
  for (const [index, component] of components.entries()) {
    if (component === "**") {
      pattern += DOUBLE_ASTERISK[use];
      continue;
    }
    if (use === "directories") {
      pattern += "(?:";
      optionalCount++;
    }
    pattern += `${index === 0 ? "" : "/"}${getComponentPattern(component, use)}`;
  }
  return pattern + ")?".repeat(optionalCount);
};

const getPatterns = (
  specs: readonly string[] | undefined,
  directory: string,
  use: PatternUse,
): string[] =>
  (specs ?? []).flatMap((spec) => (spec === "" ? [] : (getPattern(spec, directory, use) ?? [])));

const getUnionPattern = (patterns: readonly string[], end: string, flags: string) =>
  patterns.length === 0
    ? undefined
    : new RegExp(`^(?:${patterns.map((pattern) => `(?:${pattern})`).join("|")})${end}`, flags);

const getIncludeBase = (path: string) => {
  const wildcard = path.search(/[*?]/);
  if (wildcard !== -1) return path.slice(0, path.lastIndexOf("/", wildcard));
  return path.slice(path.lastIndexOf("/") + 1).includes(".") ? getParentDirectory(path) : path;
};

const getWholePattern = (pattern: string, flags: string) => new RegExp(`^${pattern}$`, flags);

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

export const matchFiles = (
  givenPath: string,
  extensions: readonly string[] | undefined,
  excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined,
  isCaseSensitive: boolean,
  givenDirectory: string,
  mostDepth: number | undefined,
  getEntries: (path: string) => DirectoryEntries,
  realpath: (path: string) => string,
): string[] => {
  const path = getSlashed(givenPath);
  const directory = getSlashed(givenDirectory);
  const absolutePath = getPathRoot(path) === undefined ? joinPath(directory, path) : path;
  const flags = isCaseSensitive ? "" : "i";
  const toKey = (name: string) => (isCaseSensitive ? name : name.toLowerCase());
  const included = getPatterns(includes, absolutePath, "files").map((pattern) =>
    getWholePattern(pattern, flags),
  );
  const includedDirectory = getUnionPattern(
    getPatterns(includes, absolutePath, "directories"),
    "$",
    flags,
  );
  const excluded = getUnionPattern(
    getPatterns(excludes, absolutePath, "exclude"),
    "(?:$|/)",
    flags,
  );
  const results: string[][] = included.length === 0 ? [[]] : included.map(() => []);
  const visited = new Set<string>();

  const visitDirectory = (name: string, absoluteName: string, depth: number | undefined) => {
    const key = toKey(realpath(absoluteName));
    if (visited.has(key)) return;
    visited.add(key);
    const entries = getEntries(name);
    for (const file of entries.files.toSorted(compareText)) {
      const fileName = combinePaths(name, file);
      const absoluteFile = combinePaths(absoluteName, file);
      if (
        extensions !== undefined &&
        extensions.length > 0 &&
        !extensions.some((extension) => fileName.endsWith(extension))
      ) {
        continue;
      }
      if (excluded?.test(absoluteFile) === true) continue;
      const index =
        included.length === 0 ? 0 : included.findIndex((pattern) => pattern.test(absoluteFile));
      if (index !== -1) results[index].push(fileName);
    }
    if (depth === 1) return;
    for (const child of entries.directories.toSorted(compareText)) {
      const absoluteChild = combinePaths(absoluteName, child);
      if (
        includedDirectory?.test(absoluteChild) !== false &&
        excluded?.test(absoluteChild) !== true
      ) {
        visitDirectory(
          combinePaths(name, child),
          absoluteChild,
          depth === undefined ? undefined : depth - 1,
        );
      }
    }
  };

  const basePaths = [path];
  const includeBases = (includes ?? [])
    .map((include) =>
      getIncludeBase(
        getPathRoot(include) === undefined ? joinPath(path, include) : getSlashed(include),
      ),
    )
    .toSorted((left, right) => compareText(toKey(left), toKey(right)));
  for (const base of includeBases) {
    const isCovered = basePaths.some((known) =>
      `${toKey(base)}/`.startsWith(`${toKey(known).replace(/\/$/, "")}/`),
    );
    if (!isCovered) basePaths.push(base);
  }
  for (const base of basePaths) visitDirectory(base, combinePaths(directory, base), mostDepth);
  return results.flat();
};
