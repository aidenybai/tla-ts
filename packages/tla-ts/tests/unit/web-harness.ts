import { readFileSync } from "node:fs";
import { join } from "node:path";
import { check } from "../../src";
import { natives } from "../../src/js-tla-native";
import { foldNames } from "../../src/typescript/spec/library";

const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../../ecmascript");
const DEFINITION_RE = /^(?=(?:[A-Z]\w*(?:\([^=\n]*\))?|x \\o\w+ y) *==)/m;
const HEAD_RE = /^(?:x )?(\\o\w+|[A-Z]\w*)(\((?:[^()]|\([^()]*\))*\))?/;
const PARAMETER_RE = /\w+(\([^()]*\))?/g;

const readModule = (name: string) => readFileSync(join(ECMASCRIPT_DIRECTORY, name), "utf8");

const DEFINITIONS = new Map(
  ["Worker.tla", "DOM.tla", "JS.tla", "ESNumber.tla", "ESBigNat.tla"]
    .flatMap((name) => readModule(name).split(DEFINITION_RE))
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

const getDeclaration = (text: string) => {
  const head = HEAD_RE.exec(text);
  const parameters = head?.[2];
  return parameters?.includes("(_") === true || text.startsWith("x ")
    ? ""
    : `RECURSIVE ${head?.[1]}${parameters?.replaceAll(PARAMETER_RE, "_") ?? ""}\n`;
};

export const print = async (expressions: readonly string[], isNative: boolean) => {
  const definitions = getUsedDefinitions(expressions.join(" "));
  const library = `---- MODULE ESDom ----
EXTENDS Integers, Sequences, FiniteSets, TLC
CONSTANTS None, Empty, Absent
${definitions.map(getDeclaration).join("")}${definitions.join("\n")}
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
    natives: isNative ? natives : undefined,
    onPrint: (text) => printed.push(text),
  });
  if (result.status !== "success") throw new Error(result.status);
  return printed;
};

export const getSequence = (octets: Uint8Array) => `<<${octets.join(", ")}>>`;
