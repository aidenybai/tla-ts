import { NODE_GLOBALS } from "./node-globals";
import { getHostSystem } from "../system";
import { THROW_NODE_ERROR } from "./buffer-binding";
import { getNodeModules, getNodeParts, PROXY_TRAPS, type NodeParts } from "./compile";
import { CRYPTO_SOURCE_IDS, getNodeCrypto } from "./node-library";
import { CRYPTO_BINDING, CRYPTO_BINDING_PRIMORDIALS } from "./crypto-binding";

const CRYPTO_PARTS: NodeParts = {
  ids: CRYPTO_SOURCE_IDS,
  errors: [
    "ERR_CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED",
    "ERR_CRYPTO_ENGINE_UNKNOWN",
    "ERR_CRYPTO_FIPS_FORCED",
    "ERR_CRYPTO_HASH_FINALIZED",
    "ERR_CRYPTO_HASH_UPDATE_FAILED",
    "ERR_CRYPTO_INCOMPATIBLE_KEY_OPTIONS",
    "ERR_CRYPTO_INVALID_KEY_OBJECT_TYPE",
    "ERR_ILLEGAL_CONSTRUCTOR",
    "ERR_INVALID_ARG_TYPE",
    "ERR_INVALID_ARG_VALUE",
    "ERR_INVALID_THIS",
    "ERR_OUT_OF_RANGE",
    "ERR_WORKER_UNSUPPORTED_OPERATION",
  ],
  declarations: [
    { id: "internal/errors", names: ["addNumericalSeparator", "hideStackFrames"] },
    {
      id: "internal/validators",
      names: [
        "kValidateObjectNone",
        "kValidateObjectAllowNullable",
        "kValidateObjectAllowArray",
        "kValidateObjectAllowFunction",
        "validateArray",
        "validateEncoding",
        "validateNumber",
        "validateObject",
        "validateOneOf",
        "validateString",
        "validateUint32",
      ],
    },
    {
      id: "internal/util",
      names: [
        "codesWarned",
        "deprecate",
        "filterDuplicateStrings",
        "getDeprecationWarningEmitter",
        "kEmptyObject",
        "kEnumerableProperty",
        "normalizeEncoding",
        "setOwnProperty",
        "slowCases",
      ],
    },
  ],
  primordials: [
    ...CRYPTO_BINDING_PRIMORDIALS,
    "ReflectSet",
    "ObjectGetPrototypeOf",
    "SymbolFor",
    "TypedArrayPrototypeGetSymbolToStringTag",
  ],
};

const RANDOM_EXPORTS = /^(?:random|generate|getRandom|checkPrime|setFips|setEngine)/;

const UNREAD_STREAM = `const getUnreadStream = () => {
const stopStream = () => process.getBuiltinModule("tla-ts:unmodeled:stream.Transform");
const HASH_KEYS = { __proto__: null, _options: true, _transform: true, _flush: true, copy: true, digest: true, update: true };
const streamPrototype = new Proxy({}, {
  ${PROXY_TRAPS.map((trap) =>
    trap === "set"
      ? `set: (_target, key, value, receiver) => (typeof key === "symbol" || HASH_KEYS[key] ? ReflectSet({ __proto__: null }, key, value, receiver) : stopStream())`
      : `${trap}: stopStream`,
  ).join(",\n  ")}
});
return { Transform: new Proxy(function () {}, { ${PROXY_TRAPS.map((trap) => (trap === "get" ? `get: (_target, key) => (key === "prototype" ? streamPrototype : stopStream())` : `${trap}: stopStream`)).join(", ")} }) };
};
`;

// Node's own lib/crypto.js and the internal modules that hash, over the bindings that crypto-binding.ts ports.
export const getCryptoText = () => {
  const system = getHostSystem();
  const parts = getNodeParts(CRYPTO_PARTS, system);
  if (parts === undefined) return "";
  const host = getNodeCrypto(system);
  const { defaultCipherList, ...constants } = host.constants;
  const required = [
    ...parts.sources[CRYPTO_SOURCE_IDS.indexOf("crypto")].matchAll(
      /const (?:\{([^}]*)\}|(\w+)) = require\('(internal\/crypto\/[^']+)'\);/g,
    ),
  ].filter((match) => !CRYPTO_SOURCE_IDS.some((id) => id === match[3]));
  return `${parts.prelude}${NODE_GLOBALS}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
  ERR_INVALID_ARG_VALUE: { HideStackFramesError: ERR_INVALID_ARG_VALUE },
  ERR_OUT_OF_RANGE: { HideStackFramesError: ERR_OUT_OF_RANGE },
} = codes;
function leave() { unmodeled("crypto.KeyObject.toCryptoKey"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const stub = (name, kind = "unmodeled", target = function () {}) => {
  const stop = () => process.getBuiltinModule("tla-ts:" + kind + ":crypto." + name);
  return new Proxy(target, { ${PROXY_TRAPS.map((trap) => `${trap}: stop`).join(", ")} });
};
const isType = (value, type) => process.getBuiltinModule("tla-ts:object", value, type);
const isArrayBuffer = (value) => isType(value, "ArrayBuffer");
const isAnyArrayBuffer = (value) => isArrayBuffer(value) || isType(value, "SharedArrayBuffer");
${THROW_NODE_ERROR}${CRYPTO_BINDING}const cryptoConstants = { __proto__: null };
const constants = ${JSON.stringify(constants)};
const ErrorCaptureStackTrace = Error.captureStackTrace;
for (const key in constants) ObjectDefineProperty(cryptoConstants, key, { __proto__: null, value: constants[key], enumerable: true });
const bindings = {
  constants: { crypto: cryptoConstants },
  crypto: {
    Hash,
    Hmac,
    KeyObjectHandle,
    createCryptoKeyClass,
    createNativeKeyObjectClass,
    getCachedAliases: () => ({ __proto__: null }),
    getCiphers: () => unmodeled("crypto.getCiphers"),
    getCurves: () => unmodeled("crypto.getCurves"),
    getFipsCrypto: () => 0,
    getFipsCryptoGeneration: () => 0,
    getHashes: () => ${JSON.stringify(host.hashes)},
    getKeyObjectSlots,
    getMacs: () => unmodeled("crypto.getMacs"),
    isCryptoKey: () => false,
    isKeyObject,
    kKeyEncodingPKCS1: 0,
    kKeyEncodingPKCS8: 1,
    kKeyEncodingSEC1: 3,
    kKeyEncodingSPKI: 2,
    kKeyFormatDER: 0,
    kKeyFormatJWK: 2,
    kKeyFormatPEM,
    kKeyFormatRawPrivate: 4,
    kKeyFormatRawPublic: 3,
    kKeyFormatRawSeed: 5,
    kKeyFormatStore: 6,
    kKeyTypePrivate: 2,
    kKeyTypePublic: 1,
    kKeyTypeSecret,
    oneShotDigest,
    parsePKCS12: () => unmodeled("crypto.parsePKCS12"),
    secureHeapUsed: () => unmodeled("crypto.secureHeapUsed"),
    setEngine: () => unmodeled("crypto.setEngine"),
    timingSafeEqual,
  },
};
const internalBinding = (name) => bindings[name];
const nodeProcess = {
  features: { openssl_is_boringssl: false },
  versions: { openssl: true },
  get noDeprecation() { return globalThis.process.noDeprecation; },
  emitWarning: () => globalThis.process.getBuiltinModule("tla-ts:host:process.emitWarning"),
};
const internal = {
  buffer: { Buffer },
  get stream() { return readStream(); },
  "internal/assert": assert,
  "internal/errors": { codes, hideStackFrames },
  "internal/options": { getOptionValue: (name) => (name === "--tls-cipher-list" ? ${JSON.stringify(defaultCipherList)} : false) },
  "internal/url": {
    getURLHref: stop,
    isURLInstance: (value) => (value instanceof globalThis.URL ? unmodeled("crypto key at a URL") : false),
  },
  "internal/util": {
    assertCrypto: () => {},
    customInspectSymbol: SymbolFor("nodejs.util.inspect.custom"),
    deprecate,
    encodingsMap: { __proto__: null },
    filterDuplicateStrings,
    getDeprecationWarningEmitter,
    kEmptyObject,
    kEnumerableProperty,
    normalizeEncoding,
    setOwnProperty,
  },
  "internal/util/inspect": {},
  "internal/util/types": {
    isAnyArrayBuffer,
    isArrayBuffer,
    isArrayBufferView: ArrayBufferIsView,
    isDataView: (value) => ArrayBufferIsView(value) && TypedArrayPrototypeGetSymbolToStringTag(value) === undefined,
  },
  "internal/v8/startup_snapshot": { namespace: { isBuildingSnapshot: () => false } },
  "internal/validators": { validateArray, validateEncoding, validateNumber, validateObject, validateOneOf, validateString, validateUint32 },
  "internal/crypto/webcrypto": { crypto: nodeGlobals.crypto },
  get "internal/worker"() { return unmodeled("crypto.setFips"); },
${required
  .map(
    (match) =>
      `  "${match[3]}": ${
        match[1] === undefined
          ? `stub("${match[2]}")`
          : `{ ${match[1]
              .split(",")
              .map((name) => name.trim())
              .filter((name) => name !== "")
              .map(
                (name) =>
                  `${name}: stub("${name}", "${RANDOM_EXPORTS.test(name) ? "host" : "unmodeled"}")`,
              )
              .join(", ")} }`
      },
`,
  )
  .join("")}};
${UNREAD_STREAM}const subtle = stub("subtle", "unmodeled", {});
${getNodeModules(
  CRYPTO_SOURCE_IDS,
  parts.sources.map((source) =>
    source
      .replace("lazyWebCrypto().crypto.subtle", "subtle")
      .replace(
        "this.#slots = keyType;",
        "this.#slots = [keyType, handle, handle.getSymmetricKeySize()];",
      ),
  ),
)}module.exports = requireInternal("crypto");
module.exports.getHashes();
requireInternal("internal/crypto/util").getHashCache();
`;
};
