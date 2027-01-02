import { getHostSystem } from "../system";
import { THROW_NODE_ERROR } from "./buffer-binding";
import { getNodeModules, getNodeParts, PROXY_TRAPS, type NodeParts } from "./compile";
import { getNodeProcess, getZlibConstants } from "./node-library";
import { ZLIB_BINDING } from "./zlib-binding";

const ZLIB_PARTS: NodeParts = {
  ids: ["zlib"],
  errors: [
    "ERR_BROTLI_INVALID_PARAM",
    "ERR_BUFFER_TOO_LARGE",
    "ERR_INVALID_ARG_TYPE",
    "ERR_OUT_OF_RANGE",
    "ERR_TRAILING_JUNK_AFTER_STREAM_END",
    "ERR_ZSTD_INVALID_PARAM",
  ],
  declarations: [
    {
      id: "internal/errors",
      names: ["addNumericalSeparator", "genericNodeError", "hideStackFrames"],
    },
    {
      id: "internal/validators",
      names: [
        "checkRangesOrGetDefault",
        "validateBoolean",
        "validateFiniteNumber",
        "validateFunction",
        "validateNumber",
        "validateUint32",
      ],
    },
    {
      id: "internal/util",
      names: [
        "assignFunctionName",
        "codesWarned",
        "deprecateInstantiation",
        "getDeprecationWarningEmitter",
        "kEmptyObject",
      ],
    },
  ],
  primordials: [
    "ArrayBufferIsView",
    "DataViewPrototypeGetByteLength",
    "Float32Array",
    "Float64Array",
    "Int32Array",
    "MathClz32",
    "MathFloor",
    "MathFround",
    "MathImul",
    "MathLog2",
    "ObjectAssign",
    "ObjectDefineProperty",
    "ObjectGetPrototypeOf",
    "ReflectApply",
    "ReflectConstruct",
    "ReflectGet",
    "StringPrototypeCharCodeAt",
    "TypedArrayPrototypeCopyWithin",
    "TypedArrayPrototypeFill",
    "TypedArrayPrototypeGetByteLength",
    "TypedArrayPrototypeGetLength",
    "TypedArrayPrototypeGetSymbolToStringTag",
    "TypedArrayPrototypeSet",
    "TypedArrayPrototypeSlice",
    "TypedArrayPrototypeSubarray",
    "Uint16Array",
    "Uint32Array",
    "Uint8Array",
  ],
};

const GZIP_OS_CODES: Partial<Record<NodeJS.Platform, number>> = { darwin: 19, win32: 10 };

// Node's Brotli streams share one array for their parameters, which a stream that another one's options create would change.
const BROTLI_PATCHES: readonly (readonly [text: string, replacement: string])[] = [
  [
    "const brotliInitParamsArray = new Uint32Array(kMaxBrotliParam + 1);",
    `let isReadingBrotliOptions = false;
const createBrotliParams = () => {
  if (isReadingBrotliOptions) unmodeled("Brotli stream that another one's options create");
  return new Uint32Array(kMaxBrotliParam + 1).fill(-1);
};`,
  ],
  [
    "  brotliInitParamsArray.fill(-1);\n  if (opts?.params) {",
    `  const brotliInitParamsArray = createBrotliParams();
  let handle;
  try {
  isReadingBrotliOptions = true;
  if (opts?.params) {`,
  ],
  ["brotliInitParamsArray.fill(-1);", "const brotliInitParamsArray = createBrotliParams();"],
  ["  const handle = mode === BROTLI_DECODE ?", "  handle = mode === BROTLI_DECODE ?"],
  [
    "  ZlibBase.call(this, opts, mode, handle, brotliDefaultOpts);",
    `  } finally {
    isReadingBrotliOptions = false;
  }
  ZlibBase.call(this, opts, mode, handle, brotliDefaultOpts);`,
  ],
];

// Node's own lib/zlib.js, over the binding that zlib-binding.ts ports.
export const getZlibText = () => {
  const system = getHostSystem();
  const parts = getNodeParts(ZLIB_PARTS, system);
  if (parts === undefined) return "";
  const resetStop =
    Number(getNodeProcess().versions.node?.split(".")[1]) < 14
      ? `CompressionStream.prototype.reset = () => unmodeled("zlib reset");\n`
      : "";
  return `${parts.prelude}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
  ERR_OUT_OF_RANGE: { HideStackFramesError: ERR_OUT_OF_RANGE },
} = codes;
const ErrorCaptureStackTrace = Error.captureStackTrace;
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const isType = (value, type) => process.getBuiltinModule("tla-ts:object", value, type);
const getFrame = () => ReflectGet(process, "nextTick", "tla-ts:frame");
const queueWork = (run, frame, input, handle, mode) => ReflectGet(process, "nextTick", "tla-ts:work")(run, frame, input, handle, mode);
const releaseInput = (input) => ReflectGet(process, "nextTick", "tla-ts:release")(input);
const OS_CODE = ${GZIP_OS_CODES[process.platform] ?? 3};
${THROW_NODE_ERROR}${ZLIB_BINDING}${resetStop}const zlibConstants = { __proto__: null };
const constants = { ${Object.entries(getZlibConstants(system))
    .map((entry) => `${entry[0]}: ${entry[1]}`)
    .join(", ")} };
for (const key in constants) ObjectDefineProperty(zlibConstants, key, { __proto__: null, value: constants[key], enumerable: true });
const getUnported = (name) => function () { unmodeled("zlib." + name); };
const bindings = {
  constants: { zlib: zlibConstants },
  zlib: {
    Zlib,
    BrotliDecoder: readBrotliDecoder(),
    BrotliEncoder: readBrotliEncoder(),
    ZstdCompress: getUnported("ZstdCompress"),
    ZstdDecompress: getUnported("ZstdDecompress"),
    crc32,
    crc32c,
  },
};
const internalBinding = (name) => bindings[name];
const nodeProcess = {
  get noDeprecation() { return globalThis.process.noDeprecation; },
  emitWarning: () => globalThis.process.getBuiltinModule("tla-ts:host:process.emitWarning"),
  get nextTick() { return globalThis.process.nextTick; },
};
const stopZip = function () { unmodeled("zlib ZIP archives"); };
const getZipClass = (name, factories) => {
  const prototype = new Proxy({}, { ${PROXY_TRAPS.map((trap) => `${trap}: stopZip`).join(", ")} });
  const values = { __proto__: null, name, prototype };
  for (const factory of factories) values[factory] = stopZip;
  return new Proxy(stopZip, { ${PROXY_TRAPS.map((trap) => (trap === "get" ? "get: (_target, key) => values[key] ?? stopZip()" : `${trap}: stopZip`)).join(", ")} });
};
const internal = {
  buffer: { Buffer, kMaxLength: require("node:buffer").kMaxLength },
  stream: readStream(),
  "internal/assert": assert,
  "internal/async_hooks": { symbols: { owner_symbol: Symbol("owner_symbol") } },
  "internal/buffer": { FastBuffer },
  "internal/errors": { codes, genericNodeError },
  "internal/util": {
    assignFunctionName,
    deprecateInstantiation,
    emitExperimentalWarning: stopZip,
  },
  "internal/util/types": {
    isAnyArrayBuffer: (value) => isType(value, "ArrayBuffer") || isType(value, "SharedArrayBuffer"),
    isArrayBufferView: ArrayBufferIsView,
    isUint8Array: (value) => TypedArrayPrototypeGetSymbolToStringTag(value) === "Uint8Array",
  },
  "internal/validators": { checkRangesOrGetDefault, validateBoolean, validateFiniteNumber, validateFunction, validateUint32 },
  "internal/zip": {
    ZipBuffer: getZipClass("ZipBuffer", []),
    ZipEntry: getZipClass("ZipEntry", ["read", "create", "createSync", "createStream", "createSymlink"]),
    ZipFile: getZipClass("ZipFile", ["open", "openSync"]),
  },
};
${getNodeModules(
  ZLIB_PARTS.ids,
  parts.sources.map((source) =>
    BROTLI_PATCHES.reduce(
      (text, patch) => text.replace(patch[0], () => patch[1]),
      source.replace("syncScratchBuffer ?? ", "").replaceAll(/^ +syncScratchBuffer = \w+;\n/gm, ""),
    ),
  ),
)}module.exports = requireInternal("zlib");
`;
};
