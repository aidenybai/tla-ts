import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { types } from "node:util";
import type { BindingNode } from "./node-bindings";

const BINDINGS = [
  "async_context_frame",
  "async_wrap",
  "blob",
  "block_list",
  "buffer",
  "builtins",
  "cares_wrap",
  "cjs_lexer",
  "config",
  "constants",
  "contextify",
  "credentials",
  "crypto",
  "diagnostics_channel",
  "encoding_binding",
  "errors",
  "fs",
  "fs_dir",
  "ffi",
  "fs_event_wrap",
  "heap_utils",
  "http2",
  "http_parser",
  "icu",
  "inspector",
  "ipc_serdes",
  "js_stream",
  "locks",
  "messaging",
  "mksnapshot",
  "module_wrap",
  "modules",
  "options",
  "os",
  "performance",
  "permission",
  "pipe_wrap",
  "process_methods",
  "process_wrap",
  "profiler",
  "report",
  "sea",
  "serdes",
  "signal_wrap",
  "spawn_sync",
  "sqlite",
  "stream_pipe",
  "stream_wrap",
  "string_decoder",
  "symbols",
  "task_queue",
  "tcp_wrap",
  "timers",
  "tls_wrap",
  "trace_events",
  "tty_wrap",
  "types",
  "udp_wrap",
  "url",
  "url_pattern",
  "util",
  "uv",
  "v8",
  "wasi",
  "wasm_web_api",
  "watchdog",
  "webstorage",
  "worker",
  "zlib",
];

// Node keeps this binding from its own tests (lib/internal/test/binding.js).
const HIDDEN_BINDINGS = { internal_only_v8: { queryObjects: { kind: "function", length: 0 } } };

const LEFT_OUT = new Set(["builtins.natives", "builtins.builtinCategories", "builtins.config"]);

const require = createRequire(import.meta.url);
const internalBinding: (name: string) => object = Reflect.get(
  Object(require("internal/test/binding")),
  "internalBinding",
);

const FUNCTION_KEYS = new Set(["length", "name", "prototype"]);

const readMembers = (path: string, value: object, seen: ReadonlySet<object>) =>
  Object.fromEntries(
    Object.getOwnPropertyNames(value)
      .filter((key) => key !== "constructor" && !LEFT_OUT.has(`${path}.${key}`))
      .map((key): [string, BindingNode] => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return [
          key,
          descriptor?.get === undefined
            ? readNode(`${path}.${key}`, Reflect.get(value, key), seen)
            : { kind: "accessor" },
        ];
      }),
  );

const readMethods = (path: string, prototype: object, seen: ReadonlySet<object>) => {
  const methods: Record<string, BindingNode> = {};
  // Node's library gives MessagePort another prototype and more methods as it starts.
  if (path === "messaging.MessagePort.prototype") {
    const handle = Object.getPrototypeOf(
      Reflect.get(internalBinding("signal_wrap"), "Signal").prototype,
    );
    const own = readMembers(path, prototype, seen);
    return {
      postMessage: own.postMessage,
      start: own.start,
      ...readMethods(`${path}.handle`, handle, seen),
    };
  }
  for (
    let owner: object | null = prototype;
    owner !== null && owner !== Object.prototype;
    owner = Object.getPrototypeOf(owner)
  ) {
    for (const [key, node] of Object.entries(readMembers(path, owner, seen))) methods[key] ??= node;
  }
  return methods;
};

const readNode = (path: string, value: unknown, seen: ReadonlySet<object>): BindingNode => {
  if (typeof value === "function") {
    const prototype: unknown = Reflect.get(value, "prototype");
    const methods =
      typeof prototype === "object" && prototype !== null
        ? readMethods(`${path}.prototype`, prototype, seen)
        : undefined;
    return methods === undefined
      ? { kind: "function", length: value.length }
      : {
          kind: "class",
          length: value.length,
          methods,
          statics: Object.fromEntries(
            Object.entries(readMembers(path, value, seen)).filter(
              (entry) => !FUNCTION_KEYS.has(entry[0]),
            ),
          ),
        };
  }
  if (typeof value === "symbol") return { kind: "symbol", text: value.description ?? "" };
  if (typeof value === "bigint") return { kind: "bigint", text: String(value) };
  if (value === undefined) return { kind: "undefined" };
  if (typeof value !== "object" || value === null) {
    return { kind: "value", value: value === null ? null : Object(value).valueOf() };
  }
  if (seen.has(value)) return { kind: "undefined" };
  const inner = new Set([...seen, value]);
  if (Array.isArray(value)) {
    return { kind: "array", items: value.map((item) => readNode(path, item, inner)) };
  }
  if (types.isMap(value)) {
    return {
      kind: "map",
      entries: [...value].map((entry) => [
        readNode(path, entry[0], inner),
        readNode(path, entry[1], inner),
      ]),
    };
  }
  if (ArrayBuffer.isView(value)) {
    return {
      kind: "typed",
      name: value.constructor.name,
      length: Number(Reflect.get(value, "length")),
    };
  }
  return {
    kind: "object",
    isBare: Object.getPrototypeOf(value) === null,
    members: readMembers(path, value, inner),
  };
};

const VARIABLES = Object.entries(process.config.variables).filter(
  (entry) => !/\/|_sources$/.test(JSON.stringify(entry)),
);

const PURE_CALLS = [
  { binding: "options", name: "getCLIOptionsValues" },
  { binding: "options", name: "getCLIOptionsInfo" },
  { binding: "options", name: "getEmbedderOptions" },
  { binding: "options", name: "getEnvOptionsInputType" },
  { binding: "options", name: "getNamespaceOptionsInputType" },
  { binding: "uv", name: "getErrorMap" },
  { binding: "crypto", name: "getHashes" },
  { binding: "crypto", name: "getCachedAliases" },
  { binding: "crypto", name: "getCiphers" },
  { binding: "crypto", name: "getSSLCiphers" },
  { binding: "crypto", name: "getCurves" },
  { binding: "crypto", name: "getOpenSSLSecLevelCrypto" },
];

writeFileSync(
  join(import.meta.dirname, "../ecmascript/node/bindings.json"),
  `${JSON.stringify(
    {
      version: process.version,
      versions: process.versions,
      release: process.release,
      variables: Object.fromEntries(VARIABLES),
      arch: process.arch,
      platform: process.platform,
      results: Object.fromEntries(
        PURE_CALLS.map((call) => [
          `${call.binding}.${call.name}`,
          readNode(
            `${call.binding}.${call.name}`,
            Reflect.apply(Reflect.get(internalBinding(call.binding), call.name), undefined, []),
            new Set(),
          ),
        ]),
      ),
      bindings: {
        ...Object.fromEntries(
          BINDINGS.map((name) => {
            const binding = internalBinding(name);
            return [name, readMembers(name, binding, new Set([binding]))];
          }),
        ),
        ...HIDDEN_BINDINGS,
      },
    },
    null,
    1,
  )}\n`,
);
