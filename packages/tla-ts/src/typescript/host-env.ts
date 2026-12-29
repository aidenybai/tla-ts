import { HOST_BUILTINS, isOwnThread } from "./spec/host-builtins";
import { foldNames } from "./spec/library";
import { getNodeProcess } from "./spec/node-library";
import { getUnitsOf } from "./spec/units";

export interface HostStream {
  isTTY: boolean;
  columns: number | undefined;
  rows: number | undefined;
}

export interface HostProcess {
  execPath: string;
  platform: string;
  arch: string;
  version: string;
  cwd: string;
  env: [string, string][];
  versions: [string, string][];
  stdin: HostStream;
  stdout: HostStream;
  stderr: HostStream;
  keys: string[];
}

export interface HostNavigator {
  userAgent: string;
  platform: string;
  language: string;
}

const getHostStream = (descriptor: number, stream: NodeJS.WriteStream): HostStream => {
  const isTTY = process.getBuiltinModule("node:tty").isatty(descriptor);
  return {
    isTTY,
    columns: isTTY ? stream.columns : undefined,
    rows: isTTY ? stream.rows : undefined,
  };
};

const getMainNames = (key: string) => {
  const data: unknown = process.getBuiltinModule("node:worker_threads").workerData;
  const list: unknown = Reflect.get(Object(data), key);
  return Array.isArray(list) ? list.map(String) : undefined;
};

// Bun gives a worker that shares the environment its names in another order than the main thread's.
const listEnvironmentNames = () => {
  const names = Object.keys(process.env);
  const places = new Map(getMainNames("mainEnvironmentNames")?.map((name, place) => [name, place]));
  return names.toSorted(
    (left, right) => (places.get(left) ?? names.length) - (places.get(right) ?? names.length),
  );
};

// A Node worker's process lacks some of the main thread's methods, such as _debugProcess.
const getProcessKeys = (keys: string[]) => {
  if (process.versions.bun !== undefined) return keys;
  return getMainNames("mainProcessKeys") ?? keys;
};

export const getProcessExports = (isCommonJsEntry: boolean) => {
  const node = getNodeProcess();
  return getProcessKeys(node.keys).filter((key) =>
    key === "mainModule" ? isCommonJsEntry : !node.hiddenKeys.includes(key),
  );
};

export const getLiveHostProcess = (): HostProcess => {
  const node = getNodeProcess();
  return {
    execPath: process.execPath,
    platform: process.platform,
    arch: process.arch,
    version: node.version,
    cwd: process.cwd(),
    env: listEnvironmentNames().flatMap((name): [string, string][] => {
      const value = process.env[name];
      return value === undefined ? [] : [[name, value]];
    }),
    versions: Object.entries(node.versions).flatMap((entry): [string, string][] =>
      entry[1] === undefined ? [] : [[entry[0], entry[1]]],
    ),
    stdin: {
      isTTY: process.getBuiltinModule("node:tty").isatty(0),
      columns: undefined,
      rows: undefined,
    },
    stdout: getHostStream(1, process.stdout),
    stderr: getHostStream(2, process.stderr),
    keys: getProcessKeys(node.keys),
  };
};

const NAVIGATOR_SYSTEMS = new Map([
  ["linux", { name: "Linux", ia32: "i686", x64: "x86_64" }],
  ["freebsd", { name: "FreeBSD", ia32: "i386", x64: "amd64" }],
  ["openbsd", { name: "OpenBSD", ia32: "i386", x64: "amd64" }],
  ["sunos", { name: "SunOS", ia32: "i86pc", x64: "x64" }],
]);

const getNavigatorPlatform = (arch: string, platform: string) => {
  if (platform === "darwin") return "MacIntel";
  if (platform === "win32") return "Win32";
  if (platform === "aix") return "AIX";
  const system = NAVIGATOR_SYSTEMS.get(platform);
  if (system === undefined) return `${platform[0].toUpperCase()}${platform.slice(1)} ${arch}`;
  return `${system.name} ${arch === "ia32" || arch === "x64" ? system[arch] : arch}`;
};

const HOST_LANGUAGE =
  (isOwnThread() ? globalThis.navigator?.language : undefined) ??
  new HOST_BUILTINS.Intl.Collator().resolvedOptions().locale;

export const getLiveHostNavigator = (): HostNavigator =>
  isOwnThread()
    ? {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        language: HOST_LANGUAGE,
      }
    : {
        userAgent: `Node.js/${process.versions.node.split(".")[0]}`,
        platform: getNavigatorPlatform(process.arch, process.platform),
        language: HOST_LANGUAGE,
      };

export const getHostProcessKeyFromHost = (host: HostProcess | undefined, entry: string): string => {
  if (host === undefined) return "none";
  return JSON.stringify({
    execPath: host.execPath,
    entry,
    platform: host.platform,
    arch: host.arch,
    version: host.version,
    cwd: host.cwd,
    versions: host.versions,
    stdin: host.stdin,
    stdout: host.stdout,
    stderr: host.stderr,
    keys: host.keys,
  });
};

export interface HostEnvironment {
  names: readonly string[];
  isListed: boolean;
}

const NO_ENVIRONMENT: HostEnvironment = { names: [], isListed: false };

export const formatHostProcessDef = (
  host: HostProcess | undefined,
  entry: string,
  name = "HostProcess",
  environment: HostEnvironment = NO_ENVIRONMENT,
): string => {
  if (host === undefined) return `${name}(key) == IF key = "known" THEN FALSE ELSE Empty`;
  const getPairs = (pairs: readonly [string, string][]) =>
    `<<${pairs.map((pair) => `<<${getUnitsOf(pair[0])}, ${getUnitsOf(pair[1])}>>`).join(", ")}>>`;
  const getStream = (stream: HostProcess["stdout"]) =>
    `[isTTY |-> ${stream.isTTY ? "TRUE" : "FALSE"}, columns |-> ${stream.columns ?? -1}, rows |-> ${stream.rows ?? -1}]`;
  return `${name}(key) ==
  CASE key = "known" -> TRUE
    [] key = "execPath" -> ${getUnitsOf(host.execPath)}
    [] key = "entry" -> ${getUnitsOf(entry)}
    [] key = "platform" -> ${getUnitsOf(host.platform)}
    [] key = "arch" -> ${getUnitsOf(host.arch)}
    [] key = "version" -> ${getUnitsOf(host.version)}
    [] key = "cwd" -> ${getUnitsOf(host.cwd)}
    [] key = "versions" -> ${getPairs(host.versions)}
    [] key = "env" -> <<${environment.names
      .map((envName) => {
        const pair = host.env.find((item) => item[0] === envName);
        return pair === undefined
          ? `[name |-> ${getUnitsOf(envName)}, isSet |-> FALSE]`
          : `[name |-> ${getUnitsOf(envName)}, isSet |-> TRUE, value |-> ${getUnitsOf(pair[1])}]`;
      })
      .join(", ")}>>
    [] key = "envNames" -> ${environment.isListed ? `<<${host.env.map((pair) => getUnitsOf(pair[0])).join(", ")}>>` : "Empty"}
    [] key = "stdin" -> ${getStream(host.stdin)}
    [] key = "stdout" -> ${getStream(host.stdout)}
    [] key = "stderr" -> ${getStream(host.stderr)}
    [] key = "keys" -> {${host.keys.map(getUnitsOf).join(", ")}}`;
};

export const patchProgramHostProcess = (
  parts: readonly (string | number)[],
  host: HostProcess | undefined,
  entry: string,
): readonly (string | number)[] => {
  const liveHostProcess = foldNames(formatHostProcessDef(host, entry, "ProgramHostProcess"));
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (typeof part === "string" && part.startsWith("ProgramHostProcess(key) ==")) {
      if (part !== liveHostProcess) {
        const copy = parts.slice();
        copy[i] = liveHostProcess;
        return copy;
      }
      break;
    }
  }
  return parts;
};
