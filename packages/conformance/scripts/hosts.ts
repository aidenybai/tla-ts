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
import {
  GENERATED_DIRECTORY,
  getBackendInput,
  getLongRange,
  type SuiteTest,
  type TestContext,
} from "./test-file";
import {
  getBackend,
  getBackendOracleCommand,
  getBackendVerdict,
  getEncodings,
  getTlapmArguments,
  isSmtScript,
  normalizeTlapmTranscript,
  TLAPM_BINARY,
} from "./tlapm";
import { normalizeFile, normalizeTranscript } from "./transcript";
import { getValueFileText } from "./value-file";
import { MissingCommandError } from "./errors";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");

export const TLC_JAR = join(PACKAGE_DIRECTORY, ".oracles/tla2tools.jar");

export const TLC_ARCHIVE = join(PACKAGE_DIRECTORY, ".oracles/tla2tools.jsa");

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

const TLC = [
  "java",
  ...TLC_JAVA_OPTIONS,
  `-XX:SharedArchiveFile=${TLC_ARCHIVE}`,
  // A JVM that can't use the archive warns on stdout, where TLC's transcript goes.
  "-Xlog:cds*=off",
  "-cp",
  TLC_JAR,
  "tlc2.TLC",
];

const TLA_TS_CLI = join(PACKAGE_DIRECTORY, "../tla-ts/dist/cli.js");

const TLA_TS_OPTIONS = ["--stack-size=8000", "--max-old-space-size=2048"];
const TLA_TS = ["node", ...TLA_TS_OPTIONS, TLA_TS_CLI];
const TLA_TS_TLAPM = [...TLA_TS, "tlapm"];
const TLA_TS_BACKEND = ["node", join(PACKAGE_DIRECTORY, ".scripts/tla-ts-backend.js")];

const SETUP_COMMANDS = new Map([
  [TLC_JAR, "pnpm --filter @tla-ts/conformance fetch-tlc"],
  [TLAPM_BINARY, "pnpm --filter @tla-ts/conformance fetch-tlapm"],
  [TLA_TS_CLI, "pnpm --filter tla build"],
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
  backend?: string[] | "oracle";
}

export const HOSTS = new Map<string, Host>([
  ["tlc", { tlc: TLC }],
  ["tlapm", { tlapm: [TLAPM_BINARY], backend: "oracle" }],
  [
    "tla-ts",
    {
      tlc: TLA_TS,
      tlapm: TLA_TS_TLAPM,
      backend: TLA_TS_BACKEND,
    },
  ],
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
  const host = namedHost ?? { tlc: command, tlapm: command, backend: command };
  const missing = [host.tlc, host.tlapm, host.backend]
    .flatMap((hostCommand) => (Array.isArray(hostCommand) ? hostCommand : []))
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

const createPool = (script: string, execArgv: string[]): WorkerPool => {
  const children = new Set<ChildProcess>();
  const idle = new Set<ChildProcess>();
  const start = () => {
    const child = fork(script, {
      execArgv,
      stdio: ["ignore", "inherit", "inherit", "ipc"],
      detached: true,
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

export const createWorkers = (directory: string) => {
  const cli = createPool(join(directory, "cli-worker.js"), TLA_TS_OPTIONS);
  const backend = createPool(join(directory, "tla-ts-backend.js"), []);
  return { cli, backend, close: () => Promise.all([cli.close(), backend.close()]) };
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
    workers: command === TLA_TS && shouldReuseWorker ? options.workers?.cli : undefined,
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
    workers: command === TLA_TS_TLAPM ? options.workers?.cli : undefined,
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

const runBackend = async (
  command: string[] | "oracle",
  test: SuiteTest,
  directory: string,
  options: RunOptions,
) => {
  const backend = getBackend(test.path);
  writeFileSync(join(directory, test.fileName), getBackendInput(test));
  const result = await spawnRun({
    command:
      command === "oracle"
        ? getBackendOracleCommand(backend, join(directory, test.fileName))
        : [...command, backend, test.fileName],
    directory,
    limits: options,
    workers: command === TLA_TS_BACKEND ? options.workers?.backend : undefined,
  });
  return {
    exit: result.exceeded ? CRASH_EXIT : command === "oracle" ? 0 : result.exit,
    exceeded: result.exceeded,
    transcript:
      command !== "oracle"
        ? result.stdout.trimEnd()
        : isSmtScript(test.path)
          ? `${result.stdout}${result.stderr}`.trimEnd()
          : getBackendVerdict(backend, `${result.stdout}${result.stderr}`, result.exit),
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
    return test.kind === "backend" || command === "oracle"
      ? await runBackend(command, test, directory, options)
      : test.kind === "tlc"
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
