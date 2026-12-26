import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { checkSequentially, type CheckOptions, type OutputLine } from "../../src/check";
import type { CliSettings } from "../../src/search";

const EFFECTS: Record<string, string> = {
  PrintT: 'PrintT(<<"hit", a, b>>)',
  Print: 'Print(<<"hit", a, b>>, TRUE)',
  TLCSet: "TLCSet(1, <<a, b>>)",
  "TLCSet exit": 'PrintT(<<"hit", a, b>>) /\\ TLCSet("exit", TRUE)',
  "TLCSet pause": 'TLCSet("pause", TRUE)',
  "TLCSet named": 'TLCSet("s:hits", <<a, b>>) /\\ PrintT(TLCGet("s:hits"))',
  "TLCSet property": 'TLCSet("-Dhits", <<a, b>>) /\\ PrintT(TLCGet("-Dhits"))',
  _Track: '_Track(a = 0, "zero") /\\ _Track(a = 3, "three")',
  _CheckName: '_Track(a = 3, "three") /\\ (_CheckName("three") \\/ TRUE)',
  _PrintCounts: '_Track(a = 3, "three") /\\ _PrintCounts',
  "EXCEPT of a missing field": "[[known |-> a] EXCEPT !.missing = b] = [known |-> a]",
  Assert: 'Assert(a = 0, <<"hit", a, b>>)',
  TLCGet: 'PrintT(<<TLCGet("distinct"), a, b>>)',
  RandomElement: "PrintT(<<RandomElement(1..9), a, b>>)",
  JavaTime: "PrintT(<<JavaTime > 0, a, b>>)",
  PickSuccessor: "PickSuccessor(a = 0)",
  JsonSerialize: 'JsonSerialize("out.json", <<a, b>>)',
  JsonDeserialize: 'PrintT(<<JsonDeserialize("in.json"), a, b>>)',
  ndJsonSerialize: 'ndJsonSerialize("out.ndjson", <<a, b>>)',
  ndJsonDeserialize: 'PrintT(<<ndJsonDeserialize("in.json"), a, b>>)',
  CSVWrite: 'CSVWrite("%1$s,%2$s", <<a, b>>, "out.csv")',
  CSVWriteRecord: 'CSVWriteRecord([a |-> a, b |-> b], ",", TRUE, "out.csv")',
  CSVRead: 'PrintT(<<CSVRead(<<"a", "b">>, ",", "in.csv"), a, b>>)',
  CSVRecords: 'PrintT(<<CSVRecords("in.csv"), a, b>>)',
  IOSerialize: 'IOSerialize(<<a, b>>, "out.bin", FALSE)',
  IODeserialize:
    'IOSerialize(<<a, b>>, "out.bin", FALSE) /\\ PrintT(IODeserialize("out.bin", FALSE))',
  Serialize:
    'Serialize(ToString(<<a, b>>), "out.txt", [format |-> "TXT", charset |-> "UTF-8", openOptions |-> <<"WRITE", "CREATE", "APPEND">>]).exitValue = 0',
  Deserialize:
    'PrintT(<<Deserialize("in.csv", [format |-> "TXT", charset |-> "UTF-8"]).stdout, a, b>>)',
  CBORSerialize: 'CBORSerialize("out.cbor", <<a, b>>)',
  CBORDeserialize: 'CBORSerialize("out.cbor", <<a, b>>) /\\ PrintT(CBORDeserialize("out.cbor"))',
};

const PLACES: Record<string, string> = {
  Init: "INIT ActInit\nNEXT Next",
  Next: "INIT Init\nNEXT ActNext",
  "the set a step draws from": "INIT Init\nNEXT ActBound",
  "an invariant": "INIT Init\nNEXT Next\nINVARIANT Watch",
  "an invariant of an initial state": "INIT Init\nNEXT Next\nINVARIANT WatchFirst",
  "a constraint": "INIT Init\nNEXT Next\nCONSTRAINT Watch",
  "an action constraint": "INIT Init\nNEXT Next\nACTION_CONSTRAINT Watch",
  "a property of the initial states": "SPECIFICATION Spec\nPROPERTY WatchStart",
  "a property of each step": "SPECIFICATION Spec\nPROPERTY WatchStep",
  "a liveness property": "SPECIFICATION Fair\nPROPERTY WatchLive",
  fairness: "SPECIFICATION ActFair\nPROPERTY Reach",
  VIEW: "INIT Init\nNEXT Next\nVIEW Seen",
  ALIAS: "INIT Init\nNEXT Next\nINVARIANT NeverLate\nALIAS Shown",
  POSTCONDITION: "INIT Init\nNEXT Next\nPOSTCONDITION After",
};

const INPUT_FILES: Record<string, string> = {
  "in.json": "[1,2]\n",
  "in.csv": "a,b\n1,2\n",
};

const getModuleName = (effect: string) => {
  if (effect.includes("Json")) return "Json";
  if (effect.startsWith("CSV")) return "CSV";
  if (/^(IO|Serialize|Deserialize)/.test(effect)) return "IOUtils";
  if (effect.startsWith("_")) return "_Possible";
  return effect.startsWith("CBOR") ? "CBOR" : "TLCExt";
};

const getEffectModule = (effect: string) =>
  `---- MODULE Effect ----
EXTENDS Naturals, Sequences, TLC, ${getModuleName(effect)}
Late(a, b) == a = 3 /\\ b = 2
Do(a, b) == ${EFFECTS[effect]}
ASSUME TLCSet(1, 0)
====
`;

const getEffectConfig = (place: string) =>
  `${PLACES[place]}${place === "POSTCONDITION" ? "" : "\nPOSTCONDITION Report"}\nCHECK_DEADLOCK FALSE\n`;

const FIXTURES = join(import.meta.dirname, "../fixtures");

interface Observation {
  counts: number[];
  lines: string[];
  files: Record<string, string>;
}

const RECORDED: Record<string, Record<string, Observation | "TLC fails">> = JSON.parse(
  readFileSync(join(FIXTURES, "effects/effects.json"), "utf8"),
);

const readModule = (name: string) =>
  ["effects", "cbor"]
    .map((directory) => join(FIXTURES, directory, `${name}.tla`))
    .filter((path) => existsSync(path))
    .map((path) => readFileSync(path, "utf8"))[0];

const observe = async (effect: string, place: string, isTyped: boolean) => {
  const encoder = new TextEncoder();
  const files = new Map<string, Uint8Array>(
    Object.entries(INPUT_FILES).map((entry) => [entry[0], encoder.encode(entry[1])]),
  );
  const printed: OutputLine[] = [];
  const options: CheckOptions & CliSettings = {
    source: readModule("EffectPlaces") ?? "",
    config: getEffectConfig(place),
    loadModule: (name) => (name === "Effect" ? getEffectModule(effect) : readModule(name)),
    overriddenModules: new Set(["Json", "CSV", "IOUtils", "CBOR"]),
    // TLC's default set bound, given explicitly, keeps the search on the interpreter.
    maxSetSize: isTyped ? undefined : 1_000_000,
    seed: 0n,
    onPrint: (line) => printed.push(line),
    readLine: () => "y",
    readFile: (path) => files.get(path),
    writeFile: (path, content) =>
      files.set(path, typeof content === "string" ? encoder.encode(content) : content),
    appendFile: (path, content) =>
      files.set(
        path,
        Buffer.concat([files.get(path) ?? new Uint8Array(), encoder.encode(content)]),
      ),
  };
  const result = await checkSequentially(options, 0, { now: () => 0 });
  const violation = result.violation;
  return {
    result,
    observation: {
      counts: [result.generatedStates, result.distinctStates],
      lines: [
        ...printed,
        ...(violation?.trace.flatMap((step) => step.aliasOutput ?? []) ?? []),
        ...(violation?.traceOutput ?? []),
        ...(violation?.postconditionOutput ?? []),
        ...(violation?.trailingOutput ?? []),
      ].filter((line) => typeof line === "string"),
      files: Object.fromEntries(
        [...files]
          .filter((entry) => entry[0].startsWith("out."))
          .map((entry) => [entry[0], Buffer.from(entry[1]).toString("base64")]),
      ),
    } satisfies Observation,
  };
};

describe("a search on the typed tier has the effects of one on the interpreter", () => {
  describe.each(Object.keys(EFFECTS))("%s", (effect) => {
    it.each(Object.entries(RECORDED[effect]))("in %s", async (place, recorded) => {
      const typed = await observe(effect, place, true);
      const interpreted = await observe(effect, place, false);
      expect(typed).toEqual(interpreted);
      if (recorded !== "TLC fails") expect(typed.observation).toEqual(recorded);
    });
  });
});

const PRINT_PLACES: Record<string, (shape: string) => string> = {
  invariant: (shape) => `NEXT Step\nINVARIANT ${shape}`,
  constraint: (shape) => `NEXT Step\nCONSTRAINT ${shape}`,
  "action-constraint": (shape) => `NEXT Step\nACTION_CONSTRAINT ${shape}`,
  property: (shape) => `NEXT Step\nPROPERTY Always${shape}`,
  next: (shape) => `NEXT Next${shape}`,
};

const PRINTED: Record<string, Record<string, string[]>> = JSON.parse(
  readFileSync(join(FIXTURES, "effects/shapes.json"), "utf8"),
);

describe("the typed tier evaluates each print that TLC does", () => {
  describe.each(Object.keys(PRINT_PLACES))("%s", (place) => {
    it.each(Object.entries(PRINTED[place]))("%s", async (shape, recorded) => {
      const printed: OutputLine[] = [];
      const result = await checkSequentially(
        {
          source: readModule("PrintShapes") ?? "",
          config: `INIT Init\n${PRINT_PLACES[place](shape)}\nCHECK_DEADLOCK FALSE\n`,
          onPrint: (line) => printed.push(line),
        },
        0,
        { now: () => 0 },
      );
      expect(result.status).toBe("success");
      expect(printed).toEqual(recorded);
    });
  });
});
