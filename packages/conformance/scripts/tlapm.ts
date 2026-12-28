import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");

export const TLAPM_DIRECTORY = join(PACKAGE_DIRECTORY, ".oracles/tlapm");
export const TLAPM_BINARY = join(TLAPM_DIRECTORY, "bin/tlapm");

export const TLAPM_BACKENDS = join(TLAPM_DIRECTORY, "lib/tlapm/backends/bin");

export const TLAPM_OUTCOME_EXITS = {
  any: [0, 3, 10, 11, 12],
  proved: [0],
  failed: [10],
  incomplete: [11],
  "empty-target": [12],
  rejected: [3],
};

const MODE_ARGUMENTS: Record<string, string[]> = {
  obligations: ["-N", "--printallobs"],
  proof: [],
  encoding: ["--debug", "tempfiles"],
};

export const getTlapmArguments = (mode: string, cacheDirectory: string) => [
  "--strict",
  "--toolbox",
  "0",
  "0",
  "--threads",
  "1",
  "--cache-dir",
  cacheDirectory,
  ...MODE_ARGUMENTS[mode],
];

const BACKEND_EXTENSIONS: Record<string, string> = {
  ".smt": "z3",
  ".smt2": "z3",
  ".znn": "zenon",
  ".thy": "isabelle",
  ".ls4": "ls4",
};

const getBackend = (path: string) => BACKEND_EXTENSIONS[extname(path)];

const TEMPORARY_NAME = /\btlapm_[0-9a-f]{6}\b/g;
const TIME_USED = /; time-used: [\d.]+ \(\d+%\)/g;
const BACKTRACE_LINE =
  /^(Raised at|Raised by primitive operation at|Called from|Re-raised at) .*\n/gm;
const ZENON_COMMAND = /(\(\* BEGIN ZENON INPUT\n);; .*\n/g;
const MISSING_EXECUTABLE = /(not found in this PATH:\n).*\n/g;
const SHELL_NOT_FOUND = /^sh: .*type: \S+: not found\n/gm;
const CONFIG_DUMP = /^version == ".*"\n((?!@!!).*\S.*\n)*/gm;

const parseToolboxMessage = (block: string) => {
  const fields = new Map<string, string>();
  let key = "";
  for (const line of block.split("\n")) {
    const field = /^@!!([a-z]+):(.*)$/.exec(line);
    if (field) {
      key = field[1];
      fields.set(key, field[2]);
      continue;
    }
    if (key) fields.set(key, `${fields.get(key)}\n${line}`);
  }
  for (const [innerKey, value] of fields) fields.set(innerKey, value.trimEnd());
  return fields;
};

const formatToolboxMessage = (fields: Map<string, string>) =>
  [...fields.entries()].map((entry) => `@${entry[0]}: ${entry[1]}`).join("\n");

export const normalizeTlapmTranscript = (output: string, directory: string) => {
  const text = output
    .replaceAll(`/private${directory}`, "")
    .replaceAll(directory, "")
    .replace(TEMPORARY_NAME, "tlapm_<id>")
    .replace(TIME_USED, "")
    .replace(SHELL_NOT_FOUND, "")
    .replace(BACKTRACE_LINE, "")
    .replace(CONFIG_DUMP, "")
    .replace(MISSING_EXECUTABLE, "$1<PATH>\n");
  const messages: Map<string, string>[] = [];
  const lines: string[] = [];
  const remainder = text.replace(/@!!BEGIN\n([\s\S]*?)@!!END\n?/g, (_match, block: string) => {
    messages.push(parseToolboxMessage(block));
    return "\u0000";
  });
  for (const line of remainder.split("\n")) {
    if (
      line.startsWith("\\* ") ||
      line.startsWith("(* created new") ||
      line.startsWith("(* fingerprints written")
    )
      continue;
    lines.push(line.replaceAll("\u0000", ""));
  }
  const obligations = new Map<number, Map<string, string>[]>();
  const others: Map<string, string>[] = [];
  for (const message of messages) {
    const id = message.get("id");
    if (message.get("type") !== "obligation" || id === undefined) {
      others.push(message);
      continue;
    }
    obligations.set(Number(id), [...(obligations.get(Number(id)) ?? []), message]);
  }
  const obligationText = [...obligations.entries()]
    .sort((left, right) => left[0] - right[0])
    .flatMap((entry) => {
      const first = entry[1][0];
      const last = entry[1].at(-1) ?? first;
      return first === last ? [first] : [first, last];
    })
    .map(formatToolboxMessage);
  const log = lines.filter((line) => line.trim() !== "").join("\n");
  return [...obligationText, ...others.map(formatToolboxMessage), ...(log ? [log] : [])].join(
    "\n\n",
  );
};

export const getTlapmStatuses = (transcript: string) =>
  transcript
    .split("\n")
    .filter((line) => /^@(status|prover|type|count): /.test(line))
    .join("\n");

export const getEncodings = (cacheDirectory: string, moduleName: string) => {
  const directory = join(cacheDirectory, `${moduleName}.tlaps`);
  const files = readdirSync(directory).filter((name) => getBackend(name) !== undefined);
  return files
    .map((name) => ({
      backend: getBackend(name),
      text: readFileSync(join(directory, name), "utf8")
        .replace(TEMPORARY_NAME, "tlapm_<id>")
        .replace(ZENON_COMMAND, "$1;; <zenon command>\n")
        .trimEnd(),
    }))
    .sort((left, right) =>
      left.backend === right.backend
        ? left.text.localeCompare(right.text)
        : left.backend.localeCompare(right.backend),
    )
    .map((encoding) => `--- ${encoding.backend}\n${encoding.text}`)
    .join("\n\n");
};
