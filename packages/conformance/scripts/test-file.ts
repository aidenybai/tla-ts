import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { dump, load } from "js-yaml";
import { BACKEND_VERDICTS, getBackend, TLAPM_OUTCOME_EXITS } from "./tlapm";
import { SuiteFileError } from "./errors";

export const SUITE_DIRECTORY = join(import.meta.dirname, "../test");
export const GENERATED_DIRECTORY = join(SUITE_DIRECTORY, "tlc/generated/");

// V8 enumerates two of these billion-element ranges faster in a fresh process.
const LONG_RANGES = new Map([
  ["random_02309", { shouldStartFreshNode: true, shouldOptimizeJava: false }],
  ["random_04193", { shouldStartFreshNode: false, shouldOptimizeJava: true }],
  ["random_06973", { shouldStartFreshNode: true, shouldOptimizeJava: true }],
  ["random_07533", { shouldStartFreshNode: false, shouldOptimizeJava: true }],
  ["random_08023", { shouldStartFreshNode: false, shouldOptimizeJava: true }],
]);

export const OUTCOME_EXITS = {
  any: [0, 10, 11, 12, 13, 14, 75, 76, 77, 150, 151, 152, 153, 255],
  success: [0],
  "usage-error": [1],
  "assumption-violation": [10],
  deadlock: [11],
  "safety-violation": [12],
  "liveness-violation": [13],
  "assertion-failure": [14],
  "evaluation-failure": [10, 75, 76, 77, 255],
  "parse-error": [150],
  "config-error": [151],
  "state-space-too-large": [152],
  "system-error": [153],
  "tlc-error": [1, 255],
};

export type Outcome = keyof typeof OUTCOME_EXITS;

export interface TestMetadata {
  description: string;
  outcome: string;
  mode?: string;
  ref?: string;
  source?: string;
  features?: string[];
  flags?: string[];
  contexts?: string[];
  config?: string;
  args?: string[];
  includes?: string[];
  files?: string[];
  stack?: string;
  correct?: Record<string, Recording>;
}

export interface Recording {
  exit: number;
  transcript?: string;
  files?: Record<string, string | null>;
}

export interface SuiteTest {
  id: string;
  suite: string;
  kind: "tlc" | "tlapm" | "backend";
  path: string;
  fileName: string;
  moduleName: string;
  metadata: TestMetadata;
  source: string;
  recordings: Record<string, Recording> | undefined;
}

export interface TestContext {
  name: string;
  source: string;
  config: string;
}

const HEADER = /^\(\*---\n([\s\S]*?\n)---\*\)\n/;
const RECORDING = /\n\(\*--- recorded\n([\s\S]*?\n)---\*\)\n$/;
const MODULE_END = /^={4,}[ \t]*$/m;

const STATE = "conformance_state";

const getStateContext = (name: string, init: string, next: string, check: string) => ({
  name,
  appended: `VARIABLE ${STATE}\nInit == ${STATE} = ${init}\nNext == ${next}\nInv == ${check}`,
  config: "INIT Init\nNEXT Next\nINVARIANT Inv\n",
});

const EXPRESSION_CONTEXTS = [
  { name: "assume", appended: "ASSUME Test", config: "" },
  getStateContext("init", "Test", `UNCHANGED ${STATE}`, STATE),
  getStateContext("next", "TRUE", `${STATE}' = Test`, STATE),
  getStateContext("invariant", "TRUE", `UNCHANGED ${STATE}`, `${STATE} /\\ Test`),
  {
    name: "property",
    appended: `VARIABLE ${STATE}\nSpec == ${STATE} = TRUE /\\ [][UNCHANGED ${STATE}]_${STATE}\nProp == [](${STATE} /\\ Test)`,
    config: "SPECIFICATION Spec\nPROPERTY Prop\n",
  },
];

const appendToModule = (source: string, text: string) => {
  const end = [...source.matchAll(new RegExp(MODULE_END, "gm"))].at(-1)?.index;
  if (end === undefined) throw new SuiteFileError("The test has no module end line");
  return `${source.slice(0, end)}${text}\n${source.slice(end)}`;
};

const isTestMetadata = (metadata: unknown): metadata is TestMetadata =>
  typeof metadata === "object" &&
  metadata !== null &&
  "description" in metadata &&
  "outcome" in metadata;

const isRecordings = (recordings: unknown): recordings is Record<string, Recording> =>
  typeof recordings === "object" &&
  recordings !== null &&
  Object.values(recordings).every(
    (recording) => typeof recording === "object" && recording !== null && "exit" in recording,
  );

const readMetadata = (text: string) => {
  const metadata = load(text);
  if (!isTestMetadata(metadata))
    throw new SuiteFileError("The test's header has no description or outcome");
  return metadata;
};

const readRecordings = (text: string) => {
  const recordings = load(text);
  if (!isRecordings(recordings)) throw new SuiteFileError("A recording of the test has no exit");
  return recordings;
};

export const parseTest = (path: string, text: string): SuiteTest | undefined => {
  const header = HEADER.exec(text);
  if (!header) return undefined;
  const recording = RECORDING.exec(text);
  const id = relative(SUITE_DIRECTORY, path).replace(/\.tla$/, "");
  const suite = id.split("/")[0];
  return {
    id,
    suite,
    kind: suite !== "tlapm" ? "tlc" : getBackend(path) ? "backend" : "tlapm",
    path,
    fileName: basename(path),
    moduleName: basename(path, extname(path)),
    metadata: readMetadata(header[1]),
    source: `${(recording ? text.slice(0, recording.index) : text).trimEnd()}\n`,
    recordings: recording ? readRecordings(recording[1]) : undefined,
  };
};

export const listFiles = (directory: string, isSorted = true): string[] => {
  const entries = readdirSync(directory);
  return (isSorted ? entries.sort() : entries).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? listFiles(path, isSorted) : [path];
  });
};

export const findTests = (filters: string[]) =>
  listFiles(SUITE_DIRECTORY)
    .filter(
      (path) =>
        filters.length === 0 ||
        filters.some((filter) => relative(dirname(SUITE_DIRECTORY), path).includes(filter)),
    )
    .flatMap((path) => parseTest(path, readFileSync(path, "utf8")) ?? []);

export const getBackendInput = (test: SuiteTest) => test.source.replace(HEADER, "");

export const isDeclaredOutcome = (test: SuiteTest, result: Recording) => {
  if (test.kind === "backend") {
    if (test.metadata.outcome === "any") return true;
    if (!BACKEND_VERDICTS.includes(test.metadata.outcome)) return undefined;
    return result.transcript?.split("\n")[0] === test.metadata.outcome;
  }
  const exits: Record<string, number[]> =
    test.suite === "tlapm" ? TLAPM_OUTCOME_EXITS : OUTCOME_EXITS;
  return exits[test.metadata.outcome]?.includes(result.exit);
};

export const getContexts = (test: SuiteTest): TestContext[] =>
  test.suite === "tlc" && test.metadata.flags?.includes("expression")
    ? EXPRESSION_CONTEXTS.filter(
        (context) => !test.metadata.contexts || test.metadata.contexts.includes(context.name),
      ).map((context) => ({
        name: context.name,
        source: appendToModule(test.source, context.appended),
        config: `${context.config}${test.metadata.config ?? ""}`,
      }))
    : [{ name: "model", source: test.source, config: test.metadata.config ?? "" }];

export const getLongRange = (test: SuiteTest) =>
  test.path.startsWith(GENERATED_DIRECTORY) ? LONG_RANGES.get(test.moduleName) : undefined;

export const getShard = (tests: SuiteTest[], shard: string | undefined) => {
  if (!shard) return tests;
  const [part, count] = shard.split("/").map(Number);
  const getPriority = (test: SuiteTest) => Number(getLongRange(test) !== undefined);
  return tests
    .toSorted((left, right) => getPriority(right) - getPriority(left))
    .filter((_test, index) => index % count === part);
};

const ALL_CONTEXTS = "all";

const formatYaml = (value: unknown) => dump(value, { lineWidth: -1, noRefs: true });

export const getRecording = (test: SuiteTest, context: string) =>
  test.recordings?.[context] ?? test.recordings?.[ALL_CONTEXTS];

export const getCorrection = (test: SuiteTest, context: string) =>
  test.metadata.correct?.[context] ?? test.metadata.correct?.[ALL_CONTEXTS];

export const keepCorrection = (
  existing: SuiteTest | undefined,
  metadata: TestMetadata,
  moduleText: string,
) =>
  existing?.metadata.correct && existing.source.endsWith(`---*)\n${moduleText}`)
    ? { ...metadata, correct: existing.metadata.correct }
    : metadata;

export const renderTest = (metadata: TestMetadata, moduleText: string) =>
  `(*---\n${formatYaml(metadata)}---*)\n${moduleText}`;

export const isSameFiles = (left: Recording, right: Recording) => {
  const leftFiles = Object.entries(left.files ?? {});
  const rightFiles = new Map(Object.entries(right.files ?? {}));
  return (
    leftFiles.length === rightFiles.size &&
    leftFiles.every((entry) => rightFiles.get(entry[0]) === entry[1])
  );
};

const isSameRecording = (left: Recording, right: Recording) =>
  left.exit === right.exit && left.transcript === right.transcript && isSameFiles(left, right);

export const writeRecordings = (test: SuiteTest, recordings: Record<string, Recording>) => {
  const entries = Object.values(recordings);
  const isUniform = entries.every((entry) => isSameRecording(entry, entries[0]));
  const stored = isUniform ? { [ALL_CONTEXTS]: entries[0] } : recordings;
  writeFileSync(test.path, `${test.source}\n(*--- recorded\n${formatYaml(stored)}---*)\n`);
};
