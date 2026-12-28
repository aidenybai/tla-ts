import { compile, match, parse, PathError, pathToRegexp, stringify } from "path-to-regexp";

const ROUTE = "/users/:id{/files/*path}";
const toPath = compile(ROUTE);
const matchRoute = match(ROUTE);
const route = pathToRegexp(ROUTE);
const either = pathToRegexp(["/a", "/b/:rest"], { end: false, sensitive: true });

let path = "/users/1";
let id = "1";
let file: string | undefined = undefined;
let isRejected = false;

export const visit = (nextId: "1" | "a b" | "x/y" | "é", nextFile: "a" | "b.c" | undefined) => {
  id = nextId;
  file = nextFile;
  path = toPath(nextFile === undefined ? { id: nextId } : { id: nextId, path: ["d", nextFile] });
};

export const parsePattern = (pattern: "/:id" | "/:" | "/{a" | "/*rest" | '/:"a b"') => {
  try {
    isRejected = stringify(parse(pattern)) !== pattern;
  } catch (error) {
    if (!(error instanceof PathError)) throw error;
    isRejected = true;
  }
  isRejected = isRejected !== (pattern === "/:" || pattern === "/{a");
};

export const doesMatchUndoCompile = () => {
  const found = matchRoute(path);
  if (found === false) return false;
  const rest = found.params.path;
  return (
    found.path === path &&
    found.params.id === id &&
    (file === undefined
      ? rest === undefined
      : Array.isArray(rest) && rest.join("/") === `d/${file}`)
  );
};

export const isPathMatched = () =>
  route.regexp.test(path) && route.keys.map((key) => key.name).join() === "id,path,id";

export const isOtherPathRejected = () =>
  matchRoute(`${path}/`) !== false &&
  matchRoute("/users") === false &&
  !either.regexp.test(path) &&
  either.regexp.test("/b/c/d");

export const isEveryPatternRead = () => !isRejected;
