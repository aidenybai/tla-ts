import "#fixed-host";
import { filter, match, Minimatch, minimatch } from "minimatch";

type Path = "a.js" | "b/a.js" | "b/c/a.js" | ".b/a.js" | "b/.a.js" | "ab" | "b/" | "A.js";

type Pattern =
  | "*.js"
  | "**/*.js"
  | "b/**"
  | "b/**/a.js"
  | "?.js"
  | "[ab]*"
  | "[!a]/*"
  | "**/c/**"
  | "*/*"
  | "a*b"
  | "b/c/../a.js"
  | "b/?.js";

const isPartMatched = (part: string, pattern: string): boolean => {
  if (pattern === "") return part === "";
  const first = pattern[0];
  const rest = pattern.slice(1);
  if (first === "*") {
    return isPartMatched(part, rest) || (part !== "" && isPartMatched(part.slice(1), pattern));
  }
  if (part === "") return false;
  if (first === "[") {
    const end = pattern.indexOf("]");
    const isNegated = pattern[1] === "!";
    const members = pattern.slice(isNegated ? 2 : 1, end);
    return (
      members.includes(part[0]) !== isNegated &&
      isPartMatched(part.slice(1), pattern.slice(end + 1))
    );
  }
  return (first === "?" || first === part[0]) && isPartMatched(part.slice(1), rest);
};

const isMagic = (pattern: string) => /[*?[]/.test(pattern);

const isDotRefused = (part: string, pattern: string) =>
  part.startsWith(".") && !pattern.startsWith(".") && isMagic(pattern[0]);

const arePartsMatched = (parts: readonly string[], patterns: readonly string[]): boolean => {
  if (patterns.length === 0) return parts.length === 0 || (parts.length === 1 && parts[0] === "");
  const pattern = patterns[0];
  const rest = patterns.slice(1);
  if (pattern === "**") {
    if (rest.length === 0) return parts.every((part) => !part.startsWith("."));
    return (
      arePartsMatched(parts, rest) ||
      (parts.length > 0 && !parts[0].startsWith(".") && arePartsMatched(parts.slice(1), patterns))
    );
  }
  if (parts.length === 0) return false;
  const part = parts[0];
  if (isMagic(pattern) && (part === "" || isDotRefused(part, pattern))) return false;
  return isPartMatched(part, pattern) && arePartsMatched(parts.slice(1), rest);
};

const resolveParent = (parts: readonly string[]): readonly string[] => {
  const parent = parts.indexOf("..");
  if (parent === -1) return parts;
  return resolveParent([...parts.slice(0, parent - 1), ...parts.slice(parent + 1)]);
};

const predict = (path: string, pattern: string) =>
  arePartsMatched(path.split("/"), resolveParent(pattern.split("/")));

const PATTERNS: readonly Pattern[] = [
  "*.js",
  "**/*.js",
  "b/**",
  "b/**/a.js",
  "?.js",
  "[ab]*",
  "[!a]/*",
  "**/c/**",
  "*/*",
  "a*b",
  "b/c/../a.js",
  "b/?.js",
];

const PATHS: readonly Path[] = [
  "a.js",
  "b/a.js",
  "b/c/a.js",
  ".b/a.js",
  "b/.a.js",
  "ab",
  "b/",
  "A.js",
];

const getMatched = (path: Path) => PATTERNS.filter((pattern) => minimatch(path, pattern));

const areMatchesRight = (path: Path) => {
  const matched = getMatched(path);
  return PATTERNS.every(
    (pattern) =>
      matched.includes(pattern) === predict(path, pattern) &&
      (pattern.includes("..") ? [1, 2] : [0, 1, 2]).every(
        (optimizationLevel) =>
          minimatch(path, pattern, { optimizationLevel }) === matched.includes(pattern),
      ),
  );
};

const areWrappersRight = (path: Path) => {
  const matched = getMatched(path);
  return PATTERNS.every((pattern) => {
    const isMatched = matched.includes(pattern);
    return (
      filter(pattern)(path) === isMatched &&
      match([path], pattern).length === (isMatched ? 1 : 0) &&
      new Minimatch(pattern).match(path) === isMatched &&
      minimatch(path, `!${pattern}`) !== isMatched &&
      minimatch(path, `!!${pattern}`) === isMatched &&
      minimatch(path, `!${pattern}`, { flipNegate: true }) === isMatched &&
      minimatch(path, `{${pattern},none}`) === isMatched
    );
  });
};

const forgetPath = () => minimatch("x/y", "x/?");

let last: Path | "none" = "none";
let matchCount = 0;
let isMatchRight = PATHS.every(areMatchesRight);
let isWrapperRight = PATHS.every(areWrappersRight);
forgetPath();

export const matchAll = (path: Path) => {
  isMatchRight = areMatchesRight(path);
  isWrapperRight = areWrappersRight(path);
  matchCount = getMatched(path).length;
  last = path;
  forgetPath();
};

export const isMatchKept = () => isMatchRight;

export const isWrapperKept = () => isWrapperRight;

export const isEveryScriptMatched = () =>
  !(last === "a.js" || last === "b/a.js" || last === "b/c/a.js") || matchCount > 0;
