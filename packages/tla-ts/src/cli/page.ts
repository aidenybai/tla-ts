import { extname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { TlaTypeScriptError } from "../errors";
import { fileSystem } from "../file-system";
import { BINARY_TYPES, MIME_TYPES } from "../typescript/spec/media-types";
import type { PageResource } from "../typescript/spec/page";
import type { WebProgramRuntime } from "../typescript/spec/web-program";
import { getCompiledText } from "../typescript/program";
import { isProgramPath } from "./shared";
import type { CompiledInput } from "./typescript";

const PAGE_ORIGIN = "http://localhost";
const ADDRESS_RE = /["'`]([^"'`\s<>]+)["'`]|\b(?:src|href)\s*=\s*([^"'`\s<>]+)|url\(([^"'`)]+)\)/g;

const readFile = (path: string) => {
  const extension = extname(path);
  const binaryType = BINARY_TYPES.get(extension);
  if (binaryType !== undefined) return { type: binaryType, source: fileSystem.readFileSync(path) };
  if (isProgramPath(path)) {
    return {
      type: "text/javascript",
      source: getCompiledText(path, fileSystem.readFileSync(path, "utf8")),
    };
  }
  const type = MIME_TYPES.get(extension);
  return type === undefined ? undefined : { type, source: fileSystem.readFileSync(path, "utf8") };
};

const getResources = (path: string, directory: string) => {
  const resources = new Map<string, PageResource>();
  const waiting = [path];
  for (let file = waiting.pop(); file !== undefined; file = waiting.pop()) {
    if (resources.has(file)) continue;
    const read = readFile(file);
    if (read === undefined) continue;
    const address = relative(directory, file).replaceAll("\\", "/");
    resources.set(file, { url: `${PAGE_ORIGIN}/${address}`, ...read });
    if (typeof read.source !== "string") continue;
    for (const match of read.source.matchAll(ADDRESS_RE)) {
      const url = URL.parse(match[1] ?? match[2] ?? match[3], pathToFileURL(file));
      if (url?.protocol !== "file:") continue;
      const named = fileURLToPath(url);
      const isInside = !relative(directory, named).startsWith("..");
      if (isInside && fileSystem.statSync(named, { throwIfNoEntry: false })?.isFile()) {
        waiting.push(named);
      }
    }
  }
  return resources;
};

const DEFAULT_CALLS = 2;

const getSteps = (calls: number, hasHover: boolean) => String.raw`VARIABLES page, act
PageCalls == ${calls}
PageCharacterOf == [u \in {CharacterUnits[c] : c \in DOMAIN CharacterUnits} |-> CHOOSE c \in DOMAIN CharacterUnits : CharacterUnits[c] = u]
RECURSIVE PageText(_)
PageText(units) == IF units = <<>> THEN "" ELSE (IF Head(units) \in DOMAIN PageCharacterOf THEN PageCharacterOf[Head(units)] ELSE "?") \o PageText(Tail(units))
PageNamed(given) == IF given.name = <<>> THEN given.kind ELSE given.kind \o " " \o PageText(given.name)
PageStart == LET r == RunProgram(TourStart(WebInitialState, ${hasHover ? "TRUE" : "FALSE"})) IN TourRest(r.s)
Init == page = PageStart /\ act = "open"
UserActs ==
  \E ready \in {TourActs(page)} : \E i \in DOMAIN ready.acts : \E next \in {TourDo(ready.s, ready.acts[i])} :
    TourStays(next, PageCalls) /\ page' = next /\ act' = PageNamed(TourActName(page, ready.acts[i]))
TaskRuns ==
  \E i \in TourTasks(page) : \E next \in {TourRun(page, i)} :
    TourStays(next, PageCalls) /\ page' = next /\ act' = PageNamed(TourTaskName(WebState(page).tasks[i]))
Next == UserActs \/ TaskRuns
NoUncaughtError == WebState(page).errors = <<>>
InvariantsHold == TourBroken(page) = <<>>
PageView == TourView(page, PageStart)
PageError(v) == LET told == DescribeResult(ThrowValue(page, v)) IN PageText(IF told.message = <<>> THEN told.name ELSE told.message)
PageShown ==
  LET broken == TourBroken(page)
      errors == WebState(page).errors
      values == TourValues(page)
  IN [act |-> act, html |-> PageText(TourMarkup(page))] @@ (IF values = <<>> THEN <<>> ELSE [values |-> [i \in DOMAIN values |-> PageText(values[i].name) \o " = " \o PageText(values[i].value)]]) @@ (IF broken = <<>> THEN <<>> ELSE [broken |-> [i \in DOMAIN broken |-> PageText(broken[i])]]) @@ (IF errors = <<>> THEN <<>> ELSE [errors |-> [i \in DOMAIN errors |-> PageError(errors[i])]])`;

const PAGE_CONFIG = `
VIEW PageView
ALIAS PageShown
INVARIANT NoUncaughtError
INVARIANT InvariantsHold
CHECK_DEADLOCK FALSE
`;

export const compilePageFile = (
  web: WebProgramRuntime,
  path: string,
  calls = DEFAULT_CALLS,
): CompiledInput => {
  if (!fileSystem.existsSync(path)) throw new TlaTypeScriptError(`Can't read ${path}`);
  const realPath = fileSystem.realpathSync(path);
  const directory = join(realPath, "..");
  const resources = getResources(realPath, directory);
  const markup = resources.get(realPath);
  if (typeof markup?.source !== "string") throw new TlaTypeScriptError(`Can't read ${path}`);
  resources.delete(realPath);
  const compiled = web.compilePage(
    {
      url: markup.url,
      type: markup.type,
      source: markup.source,
      resources: [...resources.values()],
    },
    getSteps(
      calls,
      [...resources.values(), markup].some((resource) => String(resource.source).includes("hover")),
    ),
    PAGE_CONFIG,
  );
  return {
    ...compiled,
    path,
    specPath: join(directory, `${compiled.name}.tla`),
    isScript: false,
    notes: [
      `tla-ts lets at most ${calls} ${calls === 1 ? "timer" : "timers"} of each function wait at once`,
    ],
  };
};
