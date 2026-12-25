import { type ChildProcess, fork, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join } from "node:path";
import { GENERATED_DIRECTORY, getLongRange, type SuiteTest, type TestContext } from "./test-file";
import { getEncodings, getTlapmArguments, normalizeTlapmTranscript, TLAPM_BINARY } from "./tlapm";
import { normalizeFile, normalizeTranscript } from "./transcript";
import { getValueFileText } from "./value-file";
import { MissingCommandError } from "./errors";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");

export const TLC_JAR = join(PACKAGE_DIRECTORY, ".oracles/tla2tools.jar");

export const TLC_ARCHIVE = join(PACKAGE_DIRECTORY, ".oracles/tla2tools.jsa");

export const TLC_ARGUMENTS = join(PACKAGE_DIRECTORY, ".oracles/tlc.args");

const JAVA_STARTUP_TIER = "-XX:TieredStopAtLevel=1";

export const TLC_JAVA_OPTIONS = [
  "-XX:+UseSerialGC",
  JAVA_STARTUP_TIER,
  "-XX:-UsePerfData",
  "-Xmx1g",
  "-Xss2m",
];

export const WORKERS = Number(
  process.env.CONFORMANCE_WORKERS ?? Math.min(4, availableParallelism()),
);

export const DETERMINISTIC_ARGUMENTS = [
  "-workers",
  "1",
  "-fp",
  "0",
  "-seed",
  "4",
  "-lncheck",
  "final",
  "-noGenerateSpecTE",
];

export const TLC_RUN_OPTIONS = [
  ...TLC_JAVA_OPTIONS,
  `-XX:SharedArchiveFile=${TLC_ARCHIVE}`,
  // A JVM that can't use the archive warns on stdout, where TLC's transcript goes.
  "-Xlog:cds*=off",
  "-cp",
  TLC_JAR,
];

const TLC = ["java", ...TLC_RUN_OPTIONS, "tlc2.TLC"];

const TLA_TS_CLI = join(PACKAGE_DIRECTORY, "../tla-ts/dist/cli.js");
const TLA_TS_BINARY = join(PACKAGE_DIRECTORY, "../tla-ts/dist-aot/tla");

const TLA_TS_RUNTIMES = {
  "tla-ts": ["bun"],
  "tla-ts-node": ["node", "--stack-size=8000", "--max-old-space-size=2048"],
};

// tla-ts looks for its provers next to the tlapm on the PATH.
const ENVIRONMENT = {
  ...process.env,
  PATH: [dirname(TLAPM_BINARY), process.env.PATH].join(delimiter),
};

const SETUP_COMMANDS = new Map([
  [TLC_JAR, "bun run --cwd packages/conformance fetch-tlc"],
  [TLAPM_BINARY, "bun run --cwd packages/conformance fetch-tlapm"],
  [TLA_TS_CLI, "bun run --cwd packages/tla-ts build"],
  [TLA_TS_BINARY, "bun run --cwd packages/tla-ts build:aot"],
]);

export class MissingHostFileError extends Error {
  constructor(path: string, command: string | undefined) {
    super(command ? `${path} doesn't exist. Run \`${command}\` first.` : `${path} doesn't exist.`);
    this.name = "MissingHostFileError";
  }
}

interface Host {
  tlc?: string[];
  tlapm?: string[];
}

export const HOSTS = new Map<string, Host>([
  ["tlc", { tlc: TLC }],
  ["tlapm", { tlapm: [TLAPM_BINARY] }],
  ...Object.entries(TLA_TS_RUNTIMES).map((entry): [string, Host] => [
    entry[0],
    { tlc: [...entry[1], TLA_TS_CLI], tlapm: [...entry[1], TLA_TS_CLI, "tlapm"] },
  ]),
  ["tla-ts-aot", { tlc: [TLA_TS_BINARY], tlapm: [TLA_TS_BINARY, "tlapm"] }],
]);

export class UnknownHostError extends Error {
  constructor(name: string) {
    super(
      `Unknown host "${name}": it names none of ${[...HOSTS.keys()].join(", ")} and no program on PATH.`,
    );
    this.name = "UnknownHostError";
  }
}

const QUOTED = /"([^"]*)"|'([^']*)'/g;
const ARGUMENT = /(?:"[^"]*"|'[^']*'|[^\s"'])+/g;

export const getHost = (name: string): Host => {
  const command = (name.match(ARGUMENT) ?? []).map((part) => part.replace(QUOTED, "$1$2"));
  const namedHost = HOSTS.get(name);
  const isProgramFound =
    command.length > 0 &&
    (isAbsolute(command[0]) ||
      (process.env.PATH ?? "")
        .split(delimiter)
        .some((directory) => existsSync(join(directory, command[0]))));
  if (!namedHost && !isProgramFound) throw new UnknownHostError(name);
  const host = namedHost ?? { tlc: command, tlapm: command };
  const missing = [host.tlc, host.tlapm]
    .flatMap((hostCommand) => hostCommand ?? [])
    .find((argument) => isAbsolute(argument) && !existsSync(argument));
  if (missing !== undefined) throw new MissingHostFileError(missing, SETUP_COMMANDS.get(missing));
  return host;
};

export const getSuiteCommand = (host: Host, test: SuiteTest) => host[test.kind];

export const CRASH_EXIT = -1;

export interface HostResult {
  exit: number;
  transcript: string;
  exceeded?: "time" | "memory";
  files?: Record<string, string | null>;
}

export interface Limits {
  milliseconds?: number;
  memoryBytes?: number;
}

const copyIncludes = (test: SuiteTest, directory: string) => {
  for (const include of test.metadata.includes ?? []) {
    const target = join(directory, include);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(join(dirname(test.path), include), target, { recursive: true });
  }
};

interface WorkerPool {
  take: () => ChildProcess;
  release: (child: ChildProcess) => void;
  close: () => Promise<void>;
}

interface RunOptions extends Limits {
  workers?: ReturnType<typeof createWorkers>;
}

interface Run {
  command: string[];
  directory: string;
  limits: Limits;
  workers?: WorkerPool;
}

const killGroup = (groupId: number | undefined) => {
  if (groupId === undefined) return;
  try {
    process.kill(-groupId, "SIGKILL");
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    if (code !== "ESRCH" && code !== "EPERM") throw error;
  }
};

const getGroupMemoryBytes = (groupId: number) =>
  spawnSync("ps", ["-Ao", "pgid=,rss="], { encoding: "utf8" })
    .stdout.split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((fields) => fields[0] === groupId)
    .reduce((total, fields) => total + fields[1] * 1024, 0);

const createPool = (script: string, runtime: string[]): WorkerPool => {
  const children = new Set<ChildProcess>();
  const idle = new Set<ChildProcess>();
  const start = () => {
    const child = fork(script, {
      execPath: runtime[0],
      execArgv: runtime.slice(1),
      stdio: ["ignore", "inherit", "inherit", "ipc"],
      detached: true,
      env: ENVIRONMENT,
    });
    children.add(child);
    child.once("exit", () => {
      children.delete(child);
      idle.delete(child);
      killGroup(child.pid);
    });
    return child;
  };
  return {
    take: () => {
      const child = idle.values().next().value ?? start();
      idle.delete(child);
      return child;
    },
    release: (child) => {
      idle.add(child);
    },
    close: async () => {
      await Promise.all(
        [...children].map(async (child) => {
          const exited = once(child, "exit");
          if (idle.has(child)) child.disconnect();
          else killGroup(child.pid);
          await exited;
        }),
      );
    },
  };
};

export const createWorkers = (
  directory: string,
  runtimeName: keyof typeof TLA_TS_RUNTIMES = "tla-ts",
) => {
  const cli = createPool(join(directory, "cli-worker.js"), TLA_TS_RUNTIMES[runtimeName]);
  return { cli, close: cli.close };
};

const spawnRun = (run: Run) =>
  new Promise<{ exit: number; stdout: string; stderr: string; exceeded?: "time" | "memory" }>(
    (resolve) => {
      const workers = run.workers;
      const child =
        workers?.take() ??
        spawn(run.command[0], run.command.slice(1), {
          cwd: run.directory,
          stdio: ["ignore", "pipe", "pipe"],
          detached: true,
          env: ENVIRONMENT,
        });
      const groupId = child.pid;
      let exceeded: "time" | "memory" | undefined;
      const stop = (reason: "time" | "memory") => {
        exceeded ??= reason;
        killGroup(groupId);
      };
      const timer = run.limits.milliseconds
        ? setTimeout(() => stop("time"), run.limits.milliseconds)
        : undefined;
      const memoryBytes = run.limits.memoryBytes;
      const poll = memoryBytes
        ? setInterval(() => {
            if (groupId && getGroupMemoryBytes(groupId) > memoryBytes) stop("memory");
          }, 1000)
        : undefined;
      const finish = (exit: number, stdout: string, stderr: string) => {
        clearTimeout(timer);
        clearInterval(poll);
        resolve({ exit, stdout, stderr, exceeded });
      };
      if (workers) {
        const onExit = () => finish(CRASH_EXIT, "", "");
        child.once("exit", onExit);
        child.once("message", (result: { exit: number; stdout: string; stderr: string }) => {
          child.off("exit", onExit);
          if (!exceeded) workers.release(child);
          finish(result.exit, result.stdout, result.stderr);
        });
        child.send({ directory: run.directory, command: run.command });
        return;
      }
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
      child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
      child.on("exit", () => killGroup(groupId));
      child.on("close", (exitCode, signal) => {
        finish(
          exitCode ?? (signal ? CRASH_EXIT : 0),
          Buffer.concat(stdout).toString("utf8"),
          Buffer.concat(stderr).toString("utf8"),
        );
      });
    },
  );

const readOutputFile = (directory: string, path: string) => {
  const file = join(directory, path);
  if (!existsSync(file)) return null;
  return path.endsWith(".bin")
    ? getValueFileText(readFileSync(file))
    : normalizeFile(readFileSync(file, "utf8"), directory);
};

const runTlc = async (
  command: string[],
  test: SuiteTest,
  context: TestContext,
  directory: string,
  options: RunOptions,
) => {
  const isExitOnly = test.metadata.flags?.includes("exit-only") ?? false;
  const configFile = `${test.moduleName}.cfg`;
  writeFileSync(join(directory, test.fileName), context.source);
  writeFileSync(join(directory, configFile), context.config);
  // Java TLC makes a tlc-<random> directory in java.io.tmpdir on every run and never removes it.
  const javaDirectory = join(directory, ".java");
  const isJava = basename(command[0]) === "java";
  if (isJava) mkdirSync(javaDirectory);
  const range = getLongRange(test);
  const shouldReuseWorker = test.path.startsWith(GENERATED_DIRECTORY)
    ? !range?.shouldStartFreshNode
    : test.metadata.contexts === undefined &&
      (context.name !== "model" || (test.metadata.stack === undefined && !isExitOnly));
  const result = await spawnRun({
    command: [
      command[0],
      ...(isJava ? [`-Djava.io.tmpdir=${javaDirectory}`] : []),
      ...command.slice(1).flatMap((argument) => {
        if (argument === "-Xss2m" && test.metadata.stack) return `-Xss${test.metadata.stack}`;
        if (argument !== JAVA_STARTUP_TIER || command !== TLC) return argument;
        return range?.shouldOptimizeJava
          ? "-XX:TieredStopAtLevel=4"
          : [argument, "-XX:CICompilerCount=1", "-XX:CompileThresholdScaling=2"];
      }),
      ...(isExitOnly ? [] : ["-tool"]),
      ...DETERMINISTIC_ARGUMENTS,
      "-metadir",
      join(directory, ".meta"),
      ...(test.metadata.args ?? []),
      ...(test.metadata.args?.includes("-config") ? [] : ["-config", configFile]),
      test.fileName,
    ],
    directory,
    limits: options,
    workers: command.includes(TLA_TS_CLI) && shouldReuseWorker ? options.workers?.cli : undefined,
  });
  const files = test.metadata.files;
  return {
    exit: result.exit,
    exceeded: result.exceeded,
    transcript: isExitOnly
      ? ""
      : normalizeTranscript(result.stdout, {
          directory,
          isStateSpaceRelevant: context.name === "model",
        }),
    ...(files
      ? {
          files: Object.fromEntries(files.map((path) => [path, readOutputFile(directory, path)])),
        }
      : {}),
  };
};

const runTlapm = async (
  command: string[],
  test: SuiteTest,
  directory: string,
  options: RunOptions,
) => {
  const cacheDirectory = join(directory, ".tlacache");
  const mode = test.metadata.mode ?? "proof";
  writeFileSync(join(directory, test.fileName), test.source);
  const result = await spawnRun({
    command: [
      ...command,
      ...getTlapmArguments(mode, cacheDirectory),
      ...(test.metadata.args ?? []),
      test.fileName,
    ],
    directory,
    limits: options,
    workers: command.includes(TLA_TS_CLI) ? options.workers?.cli : undefined,
  });
  const transcript = normalizeTlapmTranscript(`${result.stdout}\n${result.stderr}`, directory);
  const encodings =
    mode === "encoding" && existsSync(join(cacheDirectory, `${test.moduleName}.tlaps`))
      ? getEncodings(cacheDirectory, test.moduleName)
      : "";
  return {
    exit: result.exit,
    exceeded: result.exceeded,
    transcript: encodings ? `${transcript}\n\n${encodings}` : transcript,
  };
};

export const runTest = async (
  host: Host,
  test: SuiteTest,
  context: TestContext,
  options: RunOptions = {},
): Promise<HostResult> => {
  const command = getSuiteCommand(host, test);
  if (!command) throw new MissingCommandError(`The host has no command for ${test.id}`);
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "conformance-")));
  try {
    copyIncludes(test, directory);
    return test.kind === "tlc"
      ? await runTlc(command, test, context, directory, options)
      : await runTlapm(command, test, directory, options);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

export const createProgress = (interval: number) => {
  let nextCount = interval;
  return (count: number) => {
    if (count < nextCount) return false;
    nextCount = count - (count % interval) + interval;
    return true;
  };
};

export const runPool = async <Item>(
  items: Item[],
  concurrency: number,
  work: (item: Item) => Promise<void>,
) => {
  let nextIndex = 0;
  const runWorker = async () => {
    while (nextIndex < items.length) await work(items[nextIndex++]);
  };
  await Promise.all(Array.from({ length: concurrency }, runWorker));
};
