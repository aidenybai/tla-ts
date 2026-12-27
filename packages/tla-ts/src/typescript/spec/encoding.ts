import { getHostSystem } from "../system";
import { getNodeModules, getNodeParts, type NodeParts } from "./compile";

const ENCODING_PARTS: NodeParts = {
  ids: ["internal/encoding/util", "internal/encoding"],
  errors: [
    "ERR_ENCODING_NOT_SUPPORTED",
    "ERR_INVALID_ARG_TYPE",
    "ERR_INVALID_ARG_VALUE",
    "ERR_INVALID_THIS",
    "ERR_NO_ICU",
  ],
  declarations: {
    "internal/errors": ["hideStackFrames"],
    "internal/util": ["getConstructorOf", "kEmptyObject", "kEnumerableProperty"],
    "internal/validators": [
      "kValidateObjectNone",
      "kValidateObjectAllowNullable",
      "kValidateObjectAllowArray",
      "kValidateObjectAllowFunction",
      "validateObject",
      "validateString",
    ],
  },
  primordials: [
    "ArrayBufferIsView",
    "ObjectAssign",
    "ObjectGetPrototypeOf",
    "ReflectConstruct",
    "SymbolFor",
    "TypedArrayPrototypeGetSymbolToStringTag",
    "TypedArrayPrototypeSubarray",
  ],
};

// Node's DecodeUTF8 from src/encoding_binding.cc.
const DECODE_UTF8 = `const throwCoded = (code, message) => {
  const error = ReflectConstruct(TypeError, [message]);
  error.code = code;
  throw error;
};
const getBytes = (list) => {
  try {
    return isArrayBufferView(list) ? new FastBuffer(list.buffer, list.byteOffset, list.byteLength) : new FastBuffer(list);
  } catch {
    return new FastBuffer();
  }
};
const decodeUTF8 = (list, isBomIgnored, isFatal) => {
  if (!isAnyArrayBuffer(list) && !isArrayBufferView(list)) throwCoded("ERR_INVALID_ARG_TYPE", 'The "list" argument must be an instance of SharedArrayBuffer, ArrayBuffer or ArrayBufferView.');
  const all = getBytes(list);
  const hasBom = isBomIgnored !== true && all.length >= 3 && all[0] === 0xef && all[1] === 0xbb && all[2] === 0xbf;
  const bytes = hasBom ? TypedArrayPrototypeSubarray(all, 3) : all;
  if (isFatal === true && !isUtf8(bytes)) throwCoded("ERR_ENCODING_INVALID_ENCODED_DATA", "The encoded data was not valid for encoding utf-8");
  return bytes.utf8Slice(0, bytes.length);
};
`;

// Node's own lib/internal/encoding.js, for UTF-8.
export const getEncodingText = () => {
  const parts = getNodeParts(ENCODING_PARTS, getHostSystem());
  return parts === undefined
    ? ""
    : `${parts.prelude}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
} = codes;
const ErrorCaptureStackTrace = Error.captureStackTrace;
const { isUtf8 } = require("node:buffer");
const inspect = (...args) => process.getBuiltinModule("node:util").inspect(...args);
const customInspectSymbol = SymbolFor("nodejs.util.inspect.custom");
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const isArrayBufferView = ArrayBufferIsView;
const isType = (value, type) => process.getBuiltinModule("tla-ts:object", value, type);
const isAnyArrayBuffer = (value) => isType(value, "ArrayBuffer") || isType(value, "SharedArrayBuffer");
const isUint8Array = (value) => TypedArrayPrototypeGetSymbolToStringTag(value) === "Uint8Array";
${DECODE_UTF8}const bindings = {
  config: { hasIntl: true },
  encoding_binding: { decodeUTF8 },
  icu: { getConverter: (name) => unmodeled("TextDecoder for " + name) },
};
const internalBinding = (name) => bindings[name];
const nodeProcess = process;
const internal = {
  "internal/buffer": { FastBuffer },
  "internal/encoding/single-byte": { isSinglebyteEncoding: () => false },
  "internal/errors": { codes },
  "internal/util": { getConstructorOf, customInspectSymbol, kEmptyObject, kEnumerableProperty },
  "internal/util/inspect": { inspect },
  "internal/util/types": { isAnyArrayBuffer, isArrayBufferView, isUint8Array },
  "internal/validators": { kValidateObjectAllowObjectsAndNull: kValidateObjectAllowNullable | kValidateObjectAllowArray | kValidateObjectAllowFunction, validateObject, validateString },
};
${getNodeModules(ENCODING_PARTS.ids, parts.sources)}module.exports = requireInternal("internal/encoding");
`;
};
