import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { check } from "../../src";
import { natives } from "../../src/js-tla-native";
import { foldNames } from "../../src/typescript/spec/library";

const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../../ecmascript");
const SERVER_DIRECTORY = join(import.meta.dirname, "../conformance");
const DEFINITION_RE = /^(?=(?:[A-Z]\w*(?:\([^=\n]*\))?|x \\o\w+ y) *==)/m;
const HEAD_RE = /^(?:x )?(\\o\w+|[A-Z]\w*)(\((?:[^()]|\([^()]*\))*\))?/;
const PARAMETER_RE = /\w+(\([^()]*\))?/g;

const PROGRAM_WITHOUT_FILES = `
CharacterUnits == <<>>
HostFileLocation(file) == Empty
PositionFile(pos) == 0
TraceFrames(t, skipping) == Null
TraceTop(t) == <<>>
WalkFrames(s, t, e, pos, r) == r
ServerOrigin == N("http://web-platform.test:8000")
`;

const readModule = (name: string) => readFileSync(join(ECMASCRIPT_DIRECTORY, name), "utf8");
const SERVER_PROGRAMS = readdirSync(SERVER_DIRECTORY)
  .filter((name) => /^wpt-server.*\.tla$/.test(name))
  .map((name) => readFileSync(join(SERVER_DIRECTORY, name), "utf8"));

const DEFINITIONS = new Map(
  ["Worker.tla", "DOM.tla", "JS.tla", "ESNumber.tla", "ESBigNat.tla"]
    .map(readModule)
    .concat(PROGRAM_WITHOUT_FILES, SERVER_PROGRAMS)
    .flatMap((source) => source.split(DEFINITION_RE))
    .flatMap((text) => {
      const name = HEAD_RE.exec(text)?.[1];
      const body = text.replaceAll(/^(?:RECURSIVE|----|====|LOCAL|EXTENDS|\\\*|\(\*).*$/gm, "");
      return name === undefined || name === "N" ? [] : [[name, foldNames(body)] as const];
    })
    .toReversed(),
);

const getNames = (text: string) =>
  text
    .replaceAll(/"[^"]*"/g, "")
    .replaceAll(/\\\*.*$/gm, "")
    .match(/\b[A-Z]\w*|\\o(?:plus|minus|times|slash)\b/g) ?? [];

const getUsedDefinitions = (text: string, used = new Set<string>()): string[] =>
  getNames(text).flatMap((name) => {
    const definition = DEFINITIONS.get(name);
    if (definition === undefined || used.has(name)) return [];
    used.add(name);
    return [...getUsedDefinitions(definition, used), definition];
  });

const isDeclarable = (text: string) =>
  !text.startsWith("x ") && HEAD_RE.exec(text)?.[2]?.includes("(_") !== true;

const getDeclaration = (text: string) => {
  const head = HEAD_RE.exec(text);
  return `RECURSIVE ${head?.[1]}${head?.[2]?.replaceAll(PARAMETER_RE, "_") ?? ""}\n`;
};

interface PrintOptions {
  isNative: boolean;
}

export const print = async (expressions: readonly string[], options: PrintOptions) => {
  const used = getUsedDefinitions(expressions.join(" "));
  const declared = used.filter(isDeclarable);
  const definitions = [...used.filter((text) => !isDeclarable(text)), ...declared];
  const library = `---- MODULE ESDom ----
EXTENDS Integers, Sequences, FiniteSets, TLC
CONSTANTS None, Empty, Absent
${declared.map(getDeclaration).join("")}${definitions.join("\n")}
====`;
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE Expressions ----
EXTENDS ESDom
\\* TLC compares the fields of records in the order in which it first reads their names, and the modules read t before v.
FieldsInOrder == [t |-> 0, v |-> 0]
${foldNames(expressions.map((expression) => `ASSUME PrintT(${expression})`).join("\n"))}
====`,
    config: "CONSTANTS None = None Empty = Empty Absent = Absent",
    loadModule: (name) => (name === "ESDom" ? library : undefined),
    natives: options.isNative ? natives : undefined,
    onPrint: (text) => printed.push(text),
  });
  if (result.status !== "success") throw new Error(result.status);
  return printed;
};

export const getSequence = (octets: Uint8Array) => `<<${octets.join(", ")}>>`;
