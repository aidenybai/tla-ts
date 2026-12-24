import { generateKeyPairSync, getCurves } from "node:crypto";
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
  if (value === Infinity) return { kind: "infinity" };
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

const getReadOnly = (path: string, value: object): [string, boolean][] =>
  Object.entries(Object.getOwnPropertyDescriptors(value)).flatMap((entry) => {
    const member = `${path}.${entry[0]}`;
    const inner: unknown = entry[1].value;
    const isBare =
      !types.isProxy(inner) && Object.prototype.toString.call(inner) === "[object Object]";
    const ownFlag: [string, boolean][] =
      entry[1].writable === false ? [[member, entry[1].configurable === true]] : [];
    return isBare ? [...ownFlag, ...getReadOnly(member, Object(inner))] : ownFlag;
  });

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
  { binding: "crypto", name: "getMacs" },
  { binding: "crypto", name: "getCachedMacAliases" },
  { binding: "crypto", name: "getCiphers" },
  { binding: "crypto", name: "getSSLCiphers" },
  { binding: "crypto", name: "getCurves" },
  { binding: "crypto", name: "getOpenSSLSecLevelCrypto" },
];

const crypto = Object(internalBinding("crypto"));
const UNLOADED_LEGACY_CIPHERS = [
  ...["bf", "cast5", "idea", "rc2", "seed"].flatMap((name) =>
    ["cbc", "cfb", "ecb", "ofb"].map((mode) => `${name}-${mode}`),
  ),
  ...["cbc", "cfb", "cfb1", "cfb8", "ecb", "ofb"].map((mode) => `des-${mode}`),
  "desx-cbc",
  "rc2-40-cbc",
  "rc2-64-cbc",
  "rc4",
  "rc4-40",
  "rc4-hmac-md5",
];
const HIGHEST_CIPHER_ARCS = Object.entries({
  "2.16.840.1.101.3.4.1": 48,
  "1.3.111.2.1619.0.1": 2,
  "1.2.840.113549.3": 7,
  "1.2.410.200046.1.1": 39,
  "0.3.4401.5.3.1.9": 49,
  "1.2.392.200011.61.1.1.1": 4,
  "1.2.840.113549.1.9.16.3": 6,
  "1.3.14.3.2": 17,
  "1.2.156.10197.1.104": 10,
});
const cipherNames: string[] = [
  ...crypto.getCiphers(),
  ...UNLOADED_LEGACY_CIPHERS,
  ...HIGHEST_CIPHER_ARCS.flatMap((entry) =>
    Array.from({ length: entry[1] }, (_value, index) => `${entry[0]}.${index + 1}`),
  ),
].filter((name) => crypto.getCipherInfo(name) !== undefined);

const readDerItem = (octets: Buffer, start: number): Buffer => {
  const mark = octets.readUInt8(start + 1);
  const count = Math.max(mark - 128, 0);
  const size = count === 0 ? mark : octets.readUIntBE(start + 2, count);
  return octets.subarray(start, start + 2 + count + size);
};
const readDerBody = (octets: Buffer): Buffer => {
  const mark = octets.readUInt8(1);
  return octets.subarray(2 + Math.max(mark - 128, 0));
};
const EC_ALGORITHM_SIZE = 9;
const CURVES_WITHOUT_IDENTIFIER = new Set(["Oakley-EC2N-3", "Oakley-EC2N-4"]);
const getCurveParameters = (namedCurve: string, paramEncoding: "explicit" | "named"): string => {
  const info = generateKeyPairSync("ec", { namedCurve, paramEncoding }).publicKey.export({
    type: "spki",
    format: "der",
  });
  const algorithm = readDerItem(info, info.length - readDerBody(info).length);
  const identifier = algorithm.length - readDerBody(algorithm).length;
  return readDerItem(algorithm, identifier + EC_ALGORITHM_SIZE).toString("hex");
};

const icu = Object(internalBinding("icu"));
const LAST_CODE_POINT = 0x10ffff;
const EMOJI_PATTERN = /[\p{Emoji_Presentation}\p{Emoji_Modifier}]/u;
const WIDTHS = 3;
const getWidthRuns = (): string => {
  const runs: string[] = [];
  let previous = -1;
  for (let code = 0; code <= LAST_CODE_POINT; code++) {
    const text = String.fromCodePoint(code);
    const width = icu.getStringWidth(text, false, true);
    const isAmbiguous = width !== icu.getStringWidth(text, true, true);
    const kind = width + WIDTHS * (Number(isAmbiguous) + 2 * Number(EMOJI_PATTERN.test(text)));
    if (kind === previous) continue;
    previous = kind;
    runs.push(code.toString(16).padStart(6, "0") + kind.toString(16));
  }
  return runs.join("");
};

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
      results: {
        ...Object.fromEntries(
          PURE_CALLS.map((call) => [
            `${call.binding}.${call.name}`,
            readNode(
              `${call.binding}.${call.name}`,
              Reflect.apply(Reflect.get(internalBinding(call.binding), call.name), undefined, []),
              new Set(),
            ),
          ]),
        ),
        "crypto.getCipherInfo": readNode(
          "crypto.getCipherInfo",
          cipherNames.map((name) => [name, crypto.getCipherInfo(name)]),
          new Set(),
        ),
        "icu.widths": readNode("icu.widths", getWidthRuns(), new Set()),
        "crypto.curves": readNode(
          "crypto.curves",
          getCurves().map((name) => [
            name,
            CURVES_WITHOUT_IDENTIFIER.has(name) ? "" : getCurveParameters(name, "named"),
            getCurveParameters(name, "explicit"),
          ]),
          new Set(),
        ),
      },
      readOnly: Object.fromEntries(
        BINDINGS.flatMap((name) => getReadOnly(name, internalBinding(name))),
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
