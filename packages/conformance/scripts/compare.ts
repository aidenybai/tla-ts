import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { MissingSpecError } from "./errors";
import { createWorkers, getHost, runPool, runTest, TLC_JAR, WORKERS } from "./hosts";
import type { HostResult } from "./hosts";
import type { SuiteTest, TestContext } from "./test-file";

const CACHE_DIRECTORY = join(import.meta.dirname, "../.oracles/transcripts");

const args = process.argv.slice(2);
const optionIndex = args.findIndex((argument) => argument.startsWith("-"));
const paths = (optionIndex === -1 ? args : args.slice(0, optionIndex)).map((path) =>
  resolve(process.env.INIT_CWD ?? "", path),
);
const tlcArguments = optionIndex === -1 ? [] : args.slice(optionIndex);

const getConfigPath = (path: string) => path.replace(/\.tla$/, ".cfg");

const specPaths = paths.flatMap((path) =>
  statSync(path).isDirectory()
    ? readdirSync(path)
        .filter((name) => name.endsWith(".tla") && existsSync(getConfigPath(join(path, name))))
        .toSorted()
        .map((name) => join(path, name))
    : [path],
);
if (specPaths.length === 0)
  throw new MissingSpecError("Name a .tla file, or a directory of .tla files with a .cfg each.");

const getModules = (path: string) => {
  const directory = dirname(path);
  const names = new Set([basename(path)]);
  for (const name of names) {
    for (const word of new Set(readFileSync(join(directory, name), "utf8").match(/\w+/g))) {
      if (existsSync(join(directory, `${word}.tla`))) names.add(`${word}.tla`);
    }
  }
  return [...names].slice(1).toSorted();
};

const jar = readFileSync(TLC_JAR);

const getCachePath = (test: SuiteTest, context: TestContext) => {
  const hash = createHash("sha256").update(jar);
  const texts = [
    JSON.stringify(test.metadata),
    test.fileName,
    context.config,
    context.source,
    ...(test.metadata.includes ?? []).map((name) =>
      readFileSync(join(dirname(test.path), name), "utf8"),
    ),
  ];
  for (const text of texts) hash.update(`${text.length}\0`).update(text);
  return join(CACHE_DIRECTORY, `${hash.digest("hex")}.json`);
};

const tlc = getHost("tlc");
const tlaTs = getHost("tla-ts");

const runTlc = async (test: SuiteTest, context: TestContext): Promise<HostResult> => {
  const cachePath = getCachePath(test, context);
  if (existsSync(cachePath)) return JSON.parse(readFileSync(cachePath, "utf8"));
  const result = await runTest(tlc, test, context);
  if (result.exit >= 0) writeFileSync(cachePath, JSON.stringify(result));
  return result;
};

const getDiff = (expected: HostResult, actual: HostResult) => {
  const directory = mkdtempSync(join(tmpdir(), "compare-"));
  try {
    for (const [name, result] of [
      ["tlc", expected],
      ["tla-ts", actual],
    ] as const)
      writeFileSync(join(directory, name), `exit ${result.exit}\n${result.transcript}\n`);
    return spawnSync("diff", ["-U1", "tlc", "tla-ts"], { cwd: directory, encoding: "utf8" }).stdout;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

mkdirSync(CACHE_DIRECTORY, { recursive: true });
const workers = createWorkers(import.meta.dirname);
const exits = new Map<number, number>();
const diffs = new Map<string, string>();
try {
  await runPool(specPaths, WORKERS, async (path) => {
    const source = readFileSync(path, "utf8");
    const test: SuiteTest = {
      id: path,
      suite: "tlc",
      kind: "tlc",
      path,
      fileName: basename(path),
      moduleName: basename(path, ".tla"),
      metadata: {
        description: "",
        outcome: "",
        args: tlcArguments,
        includes: getModules(path),
      },
      source,
      recordings: undefined,
    };
    const context = { name: "model", source, config: readFileSync(getConfigPath(path), "utf8") };
    const expected = await runTlc(test, context);
    const actual = await runTest(tlaTs, test, context, { workers });
    exits.set(expected.exit, (exits.get(expected.exit) ?? 0) + 1);
    const diff = getDiff(expected, actual);
    if (diff !== "") diffs.set(path, diff);
  });
} finally {
  await workers.close();
}

for (const path of specPaths) {
  const diff = diffs.get(path);
  if (diff !== undefined) console.log(`${path}\n${diff}`);
}
const exitCounts = [...exits].map((entry) => `${entry[1]} exit ${entry[0]}`).join(", ");
console.log(`${specPaths.length} specs, ${diffs.size} differ. TLC: ${exitCounts}.`);
process.exitCode = diffs.size === 0 ? 0 : 1;
