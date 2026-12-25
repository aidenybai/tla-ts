import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";

export interface Corpus {
  name: string;
  repository: string;
  commit: string;
  paths: string[];
}

export interface CorpusModel {
  id: string;
  directory: string;
  specPath: string;
  configPath: string;
}

export const CONFORMANCE_DIRECTORY = join(import.meta.dirname, "../tests/conformance");

export const CORPORA_DIRECTORY = join(CONFORMANCE_DIRECTORY, ".corpora");

export const EXPECTED_PATH = join(CONFORMANCE_DIRECTORY, "expected.json");

export const TLC_SEED = 4n;

export const MAIN_THREAD_STACK_MB = 1.15;

export const getCorpora = (): Corpus[] =>
  JSON.parse(readFileSync(join(CONFORMANCE_DIRECTORY, "corpora.json"), "utf8"));

export const listFiles = (directory: string): string[] =>
  readdirSync(directory)
    .sort()
    .flatMap((entry) => {
      const path = join(directory, entry);
      return statSync(path).isDirectory() ? listFiles(path) : [path];
    });

export const TEST262_DIRECTORY = join(CORPORA_DIRECTORY, "test262", "test");

export const listTest262Files = (prefixes: readonly string[] = []) =>
  (prefixes.length === 0
    ? listFiles(TEST262_DIRECTORY)
    : [
        ...new Set(
          prefixes.flatMap((prefix) => {
            const directory = join(TEST262_DIRECTORY, dirname(prefix));
            return existsSync(directory)
              ? readdirSync(directory)
                  .filter((entry) => entry.startsWith(basename(prefix)))
                  .flatMap((entry) => {
                    const path = join(directory, entry);
                    return statSync(path).isDirectory() ? listFiles(path) : [path];
                  })
              : [];
          }),
        ),
      ]
  ).filter((path) => path.endsWith(".js") && !path.includes("_FIXTURE"));

export interface CorpusModule {
  id: string;
  path: string;
}

const findCorpusFiles = (isIncluded: (path: string) => boolean): CorpusModule[] =>
  getCorpora().flatMap((corpus) => {
    const root = join(CORPORA_DIRECTORY, corpus.name);
    if (!existsSync(root)) return [];
    return corpus.paths
      .flatMap((path) => listFiles(join(root, path)))
      .filter(isIncluded)
      .sort()
      .map((path) => ({ id: `${corpus.name}/${relative(root, path)}`, path }));
  });

interface ManifestModel {
  path: string;
  runtime: string;
  mode: string;
}

interface Manifest {
  modules: { path: string; models: ManifestModel[] }[];
}

const EXAMPLES_DIRECTORY = join(CORPORA_DIRECTORY, "examples");

export const findManifestModel = (configPath: string) => {
  const manifestPath = join(dirname(configPath), "manifest.json");
  if (!existsSync(manifestPath)) return undefined;
  const manifest: Manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  return manifest.modules
    .flatMap((module) =>
      module.models.map((model) => ({ specPath: join(EXAMPLES_DIRECTORY, module.path), model })),
    )
    .find((entry) => entry.model.path === relative(EXAMPLES_DIRECTORY, configPath));
};

export const findModels = (): CorpusModel[] =>
  findCorpusFiles((path) => path.endsWith(".cfg"))
    .map((config) => ({
      id: config.id,
      directory: dirname(config.path),
      specPath: findManifestModel(config.path)?.specPath ?? config.path.replace(/\.cfg$/, ".tla"),
      configPath: config.path,
    }))
    .filter((model) => existsSync(model.specPath));

export const findModules = () => findCorpusFiles((path) => path.endsWith(".tla"));

const STANDARD_MODULES = new Set([
  "Bags",
  "FiniteSets",
  "Integers",
  "Json",
  "Naturals",
  "Randomization",
  "RealTime",
  "Reals",
  "Sequences",
  "TLC",
  "TLCExt",
  "Toolbox",
]);

export const getLibraryModules = () =>
  new Map(
    ["tlapm/library", "community/modules"]
      .flatMap((library) => listFiles(join(CORPORA_DIRECTORY, library)))
      .filter((path) => path.endsWith(".tla") && !STANDARD_MODULES.has(basename(path, ".tla")))
      .map((path): [string, string] => [basename(path, ".tla"), path])
      .reverse(),
  );

export const LIBRARY_PATH = join(CONFORMANCE_DIRECTORY, ".library");

export const linkLibraryModules = () => {
  rmSync(LIBRARY_PATH, { recursive: true, force: true });
  mkdirSync(LIBRARY_PATH);
  for (const [name, path] of getLibraryModules())
    symlinkSync(path, join(LIBRARY_PATH, `${name}.tla`));
};

export const getOption = (name: string) =>
  process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;

export const getToolPath = (variable: string, tool: string) => {
  const path = process.env[variable];
  if (!path || !existsSync(path)) {
    console.error(`Set ${variable} to the path of ${tool}`);
    process.exit(1);
  }
  return path;
};

interface ProcessRun {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  /** Both streams, in the order their chunks arrived. */
  output: string;
  milliseconds: number;
}

interface ProcessOptions {
  directory?: string;
  isOutputKept?: boolean;
}

export const runProcess = (command: string, args: string[], options: ProcessOptions = {}) =>
  new Promise<ProcessRun>((resolve) => {
    const startedAt = performance.now();
    const output = options.isOutputKept === false ? "ignore" : "pipe";
    const child = spawn(command, args, { cwd: options.directory, stdio: ["pipe", output, output] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const chunks: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout.push(chunk);
      chunks.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr.push(chunk);
      chunks.push(chunk);
    });
    child.on("close", (exitCode) =>
      resolve({
        exitCode,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        output: Buffer.concat(chunks).toString("utf8"),
        milliseconds: performance.now() - startedAt,
      }),
    );
  });

interface TlcCommand {
  jarPath: string;
  maximumHeap: string;
  javaArgs?: string[];
  tlcArgs: string[];
  metadataDirectory: string;
  specArgs: string[];
}

export const getTlcArgs = (command: TlcCommand) => [
  "-XX:+UseParallelGC",
  `-Xmx${command.maximumHeap}`,
  // Java TLC makes a tlc-<random> directory in java.io.tmpdir on every run and never removes it.
  `-Djava.io.tmpdir=${command.metadataDirectory}`,
  ...(command.javaArgs ?? []),
  "-cp",
  command.jarPath,
  "tlc2.TLC",
  ...command.tlcArgs,
  "-noGenerateSpecTE",
  "-metadir",
  command.metadataDirectory,
  ...command.specArgs,
];

export const parseToolboxMessages = (output: string) =>
  output
    .split("@!!BEGIN\n")
    .slice(1)
    .map((block) => {
      const fields = new Map<string, string>();
      for (const field of block
        .slice(0, block.indexOf("@!!END"))
        .split("\n@!!")
        .map((innerField, index) => (index === 0 ? innerField.replace(/^@!!/, "") : innerField))) {
        const separator = field.indexOf(":");
        fields.set(field.slice(0, separator), field.slice(separator + 1));
      }
      return fields;
    });

export const runConcurrently = async <Item>(
  items: Item[],
  concurrency: number,
  work: (item: Item) => Promise<void>,
) => {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
    }),
  );
};

export const sortById = <Result extends { id: string }>(results: Result[]) =>
  results.sort((left, right) => (left.id < right.id ? -1 : 1));

export const writeResults = (path: string, results: unknown[]) =>
  writeFileSync(path, `${JSON.stringify(results, null, 2)}\n`);

export const writeLines = (path: string, results: unknown[]) =>
  writeFileSync(path, `[\n${results.map((result) => JSON.stringify(result)).join(",\n")}\n]\n`);

export const reportModuleResults = (path: string, results: { verdict: string }[]) => {
  writeResults(path, results);
  console.log("");
  for (const [verdict, group] of Map.groupBy(results, (result) => result.verdict))
    console.log(`${verdict}: ${group.length}`);
  console.log(`modules: ${results.length} (${basename(path)} has the details)`);
};

export const getMedian = (values: number[]) =>
  values.toSorted((left, right) => left - right)[Math.floor(values.length / 2)] ?? 0;

export const formatSeconds = (milliseconds: number, digits = 2) =>
  `${(milliseconds / 1000).toFixed(digits)} s`;

const CLI_PATH = join(import.meta.dirname, "../dist/cli.js");
const BINARY_PATH = join(import.meta.dirname, "../dist-aot/tla");
const BENCHMARK_COMMANDS = new Map([
  ["aot", [BINARY_PATH]],
  ["bun", ["bun", CLI_PATH]],
  ["node", ["node", "--max-old-space-size=6144", CLI_PATH]],
]);

export const getBenchmarkCommand = () => {
  const name = process.env.BENCHMARK_RUNTIME ?? "bun";
  const command = BENCHMARK_COMMANDS.get(name);
  if (command === undefined || !existsSync(name === "aot" ? BINARY_PATH : CLI_PATH)) {
    console.error(
      command === undefined
        ? `BENCHMARK_RUNTIME is "${name}", not one of ${[...BENCHMARK_COMMANDS.keys()].join(", ")}`
        : `Build the package first with bun run ${name === "aot" ? "build:aot" : "build"}`,
    );
    process.exit(1);
  }
  return command;
};
