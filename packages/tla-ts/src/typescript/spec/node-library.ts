import { TlaError } from "../../errors";
import { splitNodeLines } from "../../paths";
import { listProcessKeys } from "../../worker";
import type { ProgramSystem } from "../system";

export const LIBRARY_FILE = "js-tla-library.json";
export const PROCESS_FILE = "js-tla-process.json";

// Node's stream module and the files under it, in the order in which each needs the ones before it.
export const STREAM_SOURCE_IDS = [
  "internal/fixed_queue",
  "internal/events/abort_listener",
  "internal/streams/utils",
  "internal/streams/state",
  "internal/streams/destroy",
  "internal/streams/end-of-stream",
  "internal/streams/add-abort-signal",
  "internal/streams/legacy",
  "internal/streams/from",
  "internal/streams/writable",
  "internal/streams/readable",
  "internal/streams/duplex",
  "internal/streams/duplexify",
  "internal/streams/transform",
  "internal/streams/passthrough",
  "internal/streams/pipeline",
  "internal/streams/compose",
  "internal/streams/duplexpair",
  "internal/streams/operators",
  "stream/promises",
  "stream",
] as const;

export const CRYPTO_SOURCE_IDS = [
  "internal/streams/lazy_transform",
  "internal/crypto/hashnames",
  "internal/crypto/util",
  "internal/crypto/keys",
  "internal/crypto/hash",
  "crypto",
] as const;

export const URL_SOURCE_IDS = [
  "internal/constants",
  "internal/querystring",
  "querystring",
  "internal/url",
] as const;

export const ENCODING_SOURCE_IDS = ["internal/encoding/util", "internal/encoding"] as const;

export const ASSERT_SOURCE_IDS = [
  "internal/assert/assertion_error",
  "internal/assert/utils",
  "assert",
] as const;

// The files of Node's own library that a program's built-in modules run.
const SOURCE_IDS = [
  "path",
  "events",
  "internal/event_target",
  "internal/per_context/primordials",
  "internal/per_context/domexception",
  "diagnostics_channel",
  "buffer",
  "internal/buffer",
  "internal/tty",
  "internal/util",
  "internal/util/colors",
  "internal/util/debuglog",
  "internal/util/types",
  "internal/util/inspect",
  "util",
  "string_decoder",
  "internal/errors",
  "internal/validators",
  ...STREAM_SOURCE_IDS,
  ...CRYPTO_SOURCE_IDS,
  ...URL_SOURCE_IDS,
  ...ENCODING_SOURCE_IDS,
  ...ASSERT_SOURCE_IDS,
  "internal/util/comparisons",
  "url",
  "internal/http/common",
  "internal/http/outgoing",
  "_http_common",
  "_http_outgoing",
  "zlib",
  "timers/promises",
  "punycode",
] as const;

const EXPORTING_IDS = [
  "punycode",
  "path",
  "events",
  "diagnostics_channel",
  "buffer",
  "util",
  "fs",
  "fs/promises",
  "os",
  "perf_hooks",
  "worker_threads",
  "child_process",
  "net",
  "dns",
  "dns/promises",
  "http",
  "https",
  "module",
  "tty",
  "v8",
  "url",
  "zlib",
  "stream",
  "stream/promises",
  "crypto",
  "timers",
  "timers/promises",
  "async_hooks",
  "string_decoder",
  "path/posix",
  "path/win32",
  "util/types",
  "cluster",
  "dgram",
  "http2",
  "inspector",
  "readline",
  "readline/promises",
  "sea",
  "tls",
  "vm",
  "assert",
  "assert/strict",
  "querystring",
  "stream/consumers",
  "stream/web",
] as const;

export type NodeSourceId = (typeof SOURCE_IDS)[number];
export type NodeModuleId = (typeof EXPORTING_IDS)[number];

interface ExportProperty {
  isAccessor: boolean;
  /** Whether a program can write a value, or an accessor has a setter. */
  isWritable: boolean;
  isConfigurable: boolean;
}

export interface NodeExport {
  key: string;
  kind:
    | "global"
    | "self"
    | "submodule"
    | "alias"
    | "parent"
    | "class"
    | "function"
    | "array"
    | "object"
    | "value"
    | "other";
  isFunction: boolean;
  /** Whether instanceof walks the prototypes of what it tests, as for a function without its own test. */
  isWalked: boolean;
  /** The first key of the module that holds the same value. */
  firstKey: string;
  value: string;
  property: ExportProperty | undefined;
}

export interface HttpTables {
  methods: string[];
  statusCodes: Record<string, string | undefined>;
}

export interface HttpResponseMethods {
  names: string[];
  aliases: [string, string][];
}

export interface NodeCrypto {
  hashes: string[];
  constants: Record<string, string | number>;
}

/** The frames below a throw of an entry module, or null where Node's source has none of the known calls. */
export type EntryFrameRecord = readonly (readonly string[] | null)[];

export interface NodeLibrary {
  throwSites: ThrowSites;
  entryFrames: EntryFrameRecord;
  sources: Partial<Record<NodeSourceId, string>>;
  exports: Record<NodeModuleId, NodeExport[]>;
  /** The modules whose exports are a plain object with only enumerable keys. */
  plainModules: NodeModuleId[];
  functionModules: NodeModuleId[];
  /** The modules that a program can load without `node:`. */
  builtins: string[];
  globals: string;
  crypto: NodeCrypto;
  zlibConstants: Record<string, number>;
  httpResponseMethods: HttpResponseMethods;
  httpTables: HttpTables;
}

const isClass = (value: unknown) =>
  typeof value === "function" &&
  typeof Reflect.get(value, "prototype") === "object" &&
  Object.getOwnPropertyNames(Reflect.get(value, "prototype")).length > 1;

const getValueCode = (value: unknown) =>
  typeof value === "string"
    ? JSON.stringify(value)
    : value === undefined || typeof value === "number" || typeof value === "boolean"
      ? Object.is(value, -0)
        ? "-0"
        : String(value)
      : undefined;

const getFirstKeys = (entries: readonly (readonly [string, unknown])[]) =>
  new Map(entries.toReversed().map((entry) => [entry[1], entry[0]]));

const isReference = (value: unknown) =>
  typeof value === "function" || (typeof value === "object" && value !== null);

const readHttpResponseMethods = (): HttpResponseMethods => {
  const http = process.getBuiltinModule("node:http");
  const methods = Object.entries({
    ...Object.getOwnPropertyDescriptors(http.OutgoingMessage.prototype),
    ...Object.getOwnPropertyDescriptors(http.ServerResponse.prototype),
  }).flatMap((entry): [string, unknown][] =>
    entry[0] !== "constructor" && typeof entry[1].value === "function"
      ? [[entry[0], entry[1].value]]
      : [],
  );
  const firstKeys = getFirstKeys(methods);
  return {
    names: [...firstKeys.values()].toReversed(),
    aliases: methods.flatMap((method): [string, string][] => {
      const first = firstKeys.get(method[1]) ?? method[0];
      return first === method[0] ? [] : [[method[0], first]];
    }),
  };
};

export const getGlobalName = (id: string, key: string) =>
  `${id}.${key}` === "crypto.webcrypto" ? "crypto" : key;

const readProperty = (host: object, key: string): ExportProperty | undefined => {
  const descriptor = Reflect.getOwnPropertyDescriptor(host, key);
  if (descriptor === undefined) return undefined;
  const isConfigurable = descriptor.configurable === true;
  if (descriptor.get !== undefined) {
    return { isAccessor: true, isWritable: descriptor.set !== undefined, isConfigurable };
  }
  const isWritable = descriptor.writable === true;
  return isWritable && isConfigurable
    ? undefined
    : { isAccessor: false, isWritable, isConfigurable };
};

const readHttpTables = (): HttpTables => {
  const http = process.getBuiltinModule("node:http");
  return { methods: http.METHODS, statusCodes: http.STATUS_CODES };
};

const readExports = (id: NodeModuleId): NodeExport[] => {
  const host: object = Object(process.getBuiltinModule(`node:${id}`));
  const firstKeys = getFirstKeys(Object.entries(host));
  const parent = id.split("/")[0];
  const parentModule: unknown =
    parent === id ? undefined : process.getBuiltinModule(`node:${parent}`);
  return Object.keys(host).map((key) => {
    const value: unknown = Reflect.get(host, key);
    const code = getValueCode(value);
    const firstKey = (isReference(value) ? firstKeys.get(value) : undefined) ?? key;
    return {
      key,
      kind:
        value !== undefined && Reflect.get(globalThis, getGlobalName(id, key)) === value
          ? "global"
          : value === host
            ? "self"
            : value !== undefined && process.getBuiltinModule(`node:${id}/${key}`) === value
              ? "submodule"
              : firstKey !== key
                ? "alias"
                : isReference(value) &&
                    parentModule !== undefined &&
                    Reflect.get(Object(parentModule), key) === value
                  ? "parent"
                  : isClass(value)
                    ? "class"
                    : typeof value === "function"
                      ? "function"
                      : isReference(value)
                        ? Array.isArray(value)
                          ? "array"
                          : "object"
                        : code === undefined
                          ? "other"
                          : "value",
      isFunction: typeof value === "function",
      isWalked:
        typeof value === "function" &&
        Reflect.get(value, Symbol.hasInstance) === Function.prototype[Symbol.hasInstance],
      firstKey,
      value: code ?? "undefined",
      property: readProperty(host, key),
    };
  });
};

const readSource = (id: NodeSourceId) => {
  const binding: unknown = Reflect.get(process, "binding");
  const source: unknown =
    typeof binding === "function"
      ? Reflect.get(Object(Reflect.apply(binding, process, ["natives"])), id)
      : undefined;
  return typeof source === "string" ? source : undefined;
};

const readCrypto = (): NodeCrypto => {
  const host = process.getBuiltinModule("node:crypto");
  return { hashes: host.getHashes(), constants: { ...host.constants } };
};

const readZlibConstants = (): Record<string, number> => ({
  ...process.getBuiltinModule("node:zlib").constants,
});

const readGlobals = (): string =>
  process
    .getBuiltinModule("node:vm")
    .runInNewContext("Object.getOwnPropertyNames(globalThis).join()");

/** Where Node throws an exception without frames again. */
export interface RethrowLocations {
  module: string | undefined;
  asyncModule: string | undefined;
  rejection: string | undefined;
  rejectedPrimitive: string | undefined;
}

export interface ThrowSites {
  package: string | undefined;
  module: string | undefined;
  directory: string | undefined;
  exports: string | undefined;
  name: string | undefined;
  importName: string | undefined;
  separator: string | undefined;
  hint: string | undefined;
  rethrow: string | undefined;
  rethrows: RethrowLocations;
}

export interface NodeProcess {
  version: string;
  versions: Record<string, string | undefined>;
  keys: string[];
  /** The keys that a program can read but not import. */
  hiddenKeys: string[];
  /** Whether Node compresses with its own zlib, not the system's. */
  isZlibBundled: boolean;
  /** Whether Node compresses with its own brotli, not the system's. */
  isBrotliBundled: boolean;
}

interface MissingRequire {
  source: string;
  frames: string[];
  compileFrame: string;
}

// What Node prints around the error of a require that finds no module.
const readMissingRequire = (): MissingRequire | undefined => {
  if (process.versions.bun !== undefined) return undefined;
  const fileSystem = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const temporary = fileSystem.realpathSync(process.getBuiltinModule("node:os").tmpdir());
  const directory = fileSystem.mkdtempSync(path.join(temporary, "tla-ts-require-"));
  const entry = path.join(directory, "entry.cjs");
  try {
    fileSystem.writeFileSync(entry, 'require("./missing.cjs");\n', { flag: "wx" });
    const run = process
      .getBuiltinModule("node:child_process")
      .spawnSync(process.execPath, [entry], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, FORCE_COLOR: "0" },
      });
    if (run.status !== 1) return undefined;
    const lines = splitNodeLines(run.stderr);
    const frames = lines.filter((line) => line.startsWith("    at "));
    const wrapper = frames.at(-2);
    const compile = frames.at(-1);
    return !/^node:internal\/modules\/cjs\/loader:\d+$/.test(lines[0]) ||
      frames.length !== 10 ||
      wrapper !== `    at Object.<anonymous> (${entry}:1:1)` ||
      !compile?.startsWith("    at Module._compile (node:internal/modules/cjs/loader:")
      ? undefined
      : {
          source: lines.slice(0, 3).join("\n"),
          frames: frames.slice(0, -2),
          compileFrame: compile.replace(/ \{$/, ""),
        };
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};

const readProcess = (): NodeProcess => ({
  version: process.version,
  versions: process.versions,
  keys: listProcessKeys(),
  hiddenKeys: listProcessKeys().filter(
    (key) => key in process && !Object.prototype.propertyIsEnumerable.call(process, key),
  ),
  isZlibBundled: process.config.variables.node_shared_zlib === false,
  isBrotliBundled: Reflect.get(process.config.variables, "node_shared_brotli") === false,
});

const NODE_LICENSE = `Node.js is licensed for use as follows:

Copyright Node.js contributors. All rights reserved.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to
deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
sell copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
IN THE SOFTWARE.
`;

const isPlainModule = (id: NodeModuleId) => {
  const host: object = Object(process.getBuiltinModule(`node:${id}`));
  return (
    Object.getPrototypeOf(host) === Object.prototype &&
    Reflect.ownKeys(host).length === Object.keys(host).length
  );
};

const isLoadedAsFunction = (id: NodeModuleId) =>
  typeof process.getBuiltinModule(`node:${id}`) === "function";

const readLibrary = (throwSites: ThrowSites, entryFrames: EntryFrameRecord) => ({
  license: NODE_LICENSE,
  throwSites,
  entryFrames,
  sources: Object.fromEntries(SOURCE_IDS.map((id) => [id, readSource(id)])),
  exports: Object.fromEntries(EXPORTING_IDS.map((id) => [id, readExports(id)])),
  plainModules: EXPORTING_IDS.filter(isPlainModule),
  functionModules: EXPORTING_IDS.filter(isLoadedAsFunction),
  builtins: process
    .getBuiltinModule("node:module")
    .builtinModules.filter((name) => !name.startsWith("node:")),
  globals: readGlobals(),
  crypto: readCrypto(),
  zlibConstants: readZlibConstants(),
  httpResponseMethods: readHttpResponseMethods(),
  httpTables: readHttpTables(),
});

// Bun has none of the files of Node's library, and its modules export other names, so the build records Node's.
export const recordNodeLibrary = (throwSites: ThrowSites, entryFrames: EntryFrameRecord) => {
  const bun = process.versions.bun;
  if (bun !== undefined) throw new TlaError(`tla-ts can't record Node's library on Bun ${bun}`);
  const missingRequire = readMissingRequire();
  const site = Object.entries(throwSites).find((entry) => entry[1] === undefined);
  if (missingRequire === undefined || site !== undefined) {
    throw new TlaError(
      `tla-ts can't read how Node ${process.version} reports a missing ${site?.[0] ?? "require"}`,
    );
  }
  return {
    process: { ...readProcess(), missingRequire },
    library: readLibrary(throwSites, entryFrames),
  };
};

// What the build recorded on Node, or undefined on Node and where Bun runs the source.
const readRecord = (file: string): string | undefined => {
  if (process.versions.bun === undefined) return undefined;
  const fileSystem = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path").join(import.meta.dirname, file);
  return fileSystem.existsSync(path) ? fileSystem.readFileSync(path, "utf8") : undefined;
};

// Bun's process names Bun's own versions and keys, on which a program that Node runs could branch.
export const getNodeProcess = (): NodeProcess => {
  const text = readRecord(PROCESS_FILE);
  return text === undefined ? readProcess() : JSON.parse(text);
};

export const getMissingRequire = (): MissingRequire | undefined => {
  const text = readRecord(PROCESS_FILE);
  return text === undefined ? readMissingRequire() : JSON.parse(text).missingRequire;
};

const getRecorded = (system: ProgramSystem): NodeLibrary | undefined => {
  if (system.nodeLibrary === undefined) {
    const text = readRecord(LIBRARY_FILE);
    system.nodeLibrary = text === undefined ? undefined : JSON.parse(text);
  }
  return system.nodeLibrary;
};

export const getLibrarySource = (id: NodeSourceId, system: ProgramSystem) => {
  const library = getRecorded(system);
  return library === undefined ? readSource(id) : library.sources[id];
};

export const getNodeExports = (id: NodeModuleId, system: ProgramSystem): readonly NodeExport[] => {
  const library = getRecorded(system);
  if (library === undefined) return readExports(id);
  const host: object = Object(process.getBuiltinModule(`node:${id}`));
  return library.exports[id].map((entry) => {
    const code = entry.kind === "value" ? getValueCode(Reflect.get(host, entry.key)) : undefined;
    return code === undefined || code === "undefined" ? entry : { ...entry, value: code };
  });
};

export const hasPlainExports = (id: NodeModuleId, system: ProgramSystem): boolean =>
  getRecorded(system)?.plainModules.includes(id) ?? isPlainModule(id);

export const isFunctionModule = (id: NodeModuleId, system: ProgramSystem): boolean =>
  getRecorded(system)?.functionModules.includes(id) ?? isLoadedAsFunction(id);

/** Bun also loads some npm packages, such as ws and undici, without installing them. */
export const isNodeBuiltin = (name: string, system: ProgramSystem): boolean =>
  getRecorded(system)?.builtins.includes(name) ??
  process.getBuiltinModule("node:module").isBuiltin(name);

export const isExportingId = (id: string): id is NodeModuleId =>
  EXPORTING_IDS.some((exporting) => exporting === id);

export const getExportNames = (id: NodeModuleId, system: ProgramSystem) =>
  getNodeExports(id, system).map((entry) => entry.key);

// Bun hashes with BoringSSL, which has fewer hashes than the OpenSSL of Node and other constants.
export const getNodeCrypto = (system: ProgramSystem) => getRecorded(system)?.crypto ?? readCrypto();

export const getZlibConstants = (system: ProgramSystem) =>
  getRecorded(system)?.zlibConstants ?? readZlibConstants();

export const getHttpResponseMethods = (system: ProgramSystem) =>
  getRecorded(system)?.httpResponseMethods ?? readHttpResponseMethods();

export const getHttpTables = (system: ProgramSystem) =>
  getRecorded(system)?.httpTables ?? readHttpTables();

export const getThrowSites = (system: ProgramSystem) => getRecorded(system)?.throwSites;

export const getRecordedEntryFrames = (system: ProgramSystem) => getRecorded(system)?.entryFrames;

export const getGlobalNames = (system: ProgramSystem) =>
  getRecorded(system)?.globals ?? readGlobals();
