import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getJsTlaRuntime } from "../../compile";
import { check } from "../../parallel";
import { getParentDirectory, joinPath } from "../../paths";
import { getHostSystem, type ProgramSystem } from "../system";

export interface ReplayedFunction {
  path: string;
  name: string;
}

export interface ReplayedCall {
  text: string;
  identities: string;
}

export interface Replay {
  left: ReplayedCall;
  right: ReplayedCall;
}

const ENTRY_NAME = "tla-ts-same.ts";
const LEFT_NAME = "tlaTsLeft";
const RIGHT_NAME = "tlaTsRight";

export const DESCRIBE_SOURCE = String.raw`
const quote = (text: string): string => {
  let quoted = "";
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    const character = text.charAt(index);
    quoted +=
      character === '"' || character === "\\"
        ? "\\" + character
        : unit >= 32 && unit < 127
          ? character
          : "\\u" + unit.toString(16).padStart(4, "0");
  }
  return '"' + quoted + '"';
};
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const getKeys = (value: Record<string, unknown>): string[] => (value instanceof Error ? [] : Object.keys(value));
const isName = (key: string): boolean => /^[A-Za-z_$][\w$]*$/.test(key);
const describe = (value: unknown): string => {
  if (typeof value === "string") return quote(value);
  if (Object.is(value, -0)) return "-0";
  if (!isObject(value)) return String(value);
  if (value instanceof Error) return value.name + "(" + quote(value.message) + ")";
  if (Array.isArray(value)) return "[" + value.map((element) => describe(element)).join(", ") + "]";
  const keys = getKeys(value);
  return keys.length === 0
    ? "{}"
    : "{ " + keys.map((key) => (isName(key) ? key : quote(key)) + ": " + describe(value[key])).join(", ") + " }";
};
const visitObjects = (value: unknown, path: string, visit: (value: object, path: string) => boolean): void => {
  if (!isObject(value) || !visit(value, path)) return;
  for (const key of getKeys(value)) {
    const step = Array.isArray(value) ? "[" + key + "]" : isName(key) ? "." + key : "[" + quote(key) + "]";
    visitObjects(value[key], path + step, visit);
  }
};
const identify = (result: unknown, given: readonly unknown[], names: readonly string[]): string => {
  const known = new Map<object, string>();
  given.forEach((argument, index) => {
    visitObjects(argument, "the argument " + names[index], (value, path) => {
      if (!known.has(value)) known.set(value, path);
      return true;
    });
  });
  const found: string[] = [];
  visitObjects(result, "the result", (value, path) => {
    const name = known.get(value);
    if (name === undefined) {
      known.set(value, path);
      return true;
    }
    found.push(path + " is " + name);
    return false;
  });
  return found.join(", ");
};
const observe = (call: (...given: never[]) => unknown, given: readonly unknown[], names: readonly string[]): string[] => {
  try {
    const result = Reflect.apply(call, undefined, given);
    return ["returns " + describe(result), identify(result, given, names)];
  } catch (error) {
    return ["throws " + describe(error), identify(error, given, names)];
  }
};`;

const getSpecifier = (directory: string, path: string) => {
  const from = directory.split("/");
  const into = path.split("/");
  const split = into.findIndex((segment, index) => segment !== from[index]);
  return [".", ...from.slice(split).map(() => ".."), ...into.slice(split)].join("/");
};

const createEntry = (
  left: ReplayedFunction,
  right: ReplayedFunction,
  directory: string,
  given: string,
  names: readonly string[],
) => `import { ${LEFT_NAME} } from ${JSON.stringify(getSpecifier(directory, left.path))};
import { ${RIGHT_NAME} } from ${JSON.stringify(getSpecifier(directory, right.path))};
${DESCRIBE_SOURCE}
const names = ${JSON.stringify(names)};
let [leftText, leftIdentities] = observe(${LEFT_NAME}, ${given}, names);
let [rightText, rightIdentities] = observe(${RIGHT_NAME}, ${given}, names);
export const forget = () => {
  leftText = leftIdentities = rightText = rightIdentities = "";
};
export const isForgotten = () => leftText === "" && rightText === "";
`;

const createOverlay = (texts: ReadonlyMap<string, string>): ProgramSystem => {
  const system = getHostSystem();
  return {
    ...system,
    isHost: false,
    fileExists: (path) => texts.has(path) || system.fileExists(path),
    readFile: (path) => texts.get(path) ?? system.readFile(path),
    projects: new Map(),
  };
};

export const replay = async (
  left: ReplayedFunction,
  right: ReplayedFunction,
  given: string,
  names: readonly string[],
): Promise<Replay> => {
  const directory = getParentDirectory(left.path);
  const entry = joinPath(directory, ENTRY_NAME);
  const source = createEntry(left, right, directory, given, names);
  const texts = new Map([[entry, source]]);
  for (const [replayed, exported] of [
    [left, LEFT_NAME],
    [right, RIGHT_NAME],
  ] as const) {
    const text = texts.get(replayed.path) ?? ts.sys.readFile(replayed.path);
    texts.set(replayed.path, `${text}\nexport { ${replayed.name} as ${exported} };\n`);
  }
  const { compileJsTla } = await import("../spec/api");
  const compiled = compileJsTla({ source, fileName: entry }, await getJsTlaRuntime(), {
    system: createOverlay(texts),
  });
  const result = await check(compiled);
  const state = result.violation?.trace.at(0)?.state;
  const read = (name: string) => {
    const value = state?.[name];
    if (typeof value === "string") return value;
    throw new TlaTypeScriptError(result.failure?.message ?? result.status);
  };
  return {
    left: { text: read("leftText"), identities: read("leftIdentities") },
    right: { text: read("rightText"), identities: read("rightIdentities") },
  };
};
