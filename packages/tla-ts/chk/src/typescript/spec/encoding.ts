import { getHostSystem } from "../system";
import { getNodeModules, getNodeParts, type NodeParts } from "./compile";
import { ENCODING_SOURCE_IDS } from "./node-library";

const ENCODING_PARTS: NodeParts = {
  ids: ENCODING_SOURCE_IDS,
  errors: [
    "ERR_ENCODING_NOT_SUPPORTED",
    "ERR_INVALID_ARG_TYPE",
    "ERR_INVALID_ARG_VALUE",
    "ERR_INVALID_THIS",
    "ERR_NO_ICU",
  ],
  declarations: [
    { id: "internal/errors", names: ["hideStackFrames"] },
    { id: "internal/util", names: ["getConstructorOf", "kEmptyObject", "kEnumerableProperty"] },
    {
      id: "internal/validators",
      names: [
        "kValidateObjectNone",
        "kValidateObjectAllowNullable",
        "kValidateObjectAllowArray",
        "kValidateObjectAllowFunction",
        "validateObject",
        "validateString",
      ],
    },
  ],
  primordials: [
    "ArrayBufferIsView",
    "ObjectAssign",
    "ObjectGetPrototypeOf",
    "ObjectPrototypeHasOwnProperty",
    "ReflectConstruct",
    "SymbolFor",
    "TypedArrayPrototypeGetLength",
    "TypedArrayPrototypeGetSymbolToStringTag",
  ],
};

const PARSE_INPUT = "function parseInput(input) {\n";

// Node's DecodeUTF8 from src/encoding_binding.cc.
const DECODE_UTF8 = `// tla-ts can't read a pooled Buffer's offset, so a plain Buffer stands for the copy that Node makes of its view.
const isPlainBuffer = (value) => isUint8Array(value) && ObjectGetPrototypeOf(value) === FastBuffer.prototype && !ObjectPrototypeHasOwnProperty(value, "length") && !ObjectPrototypeHasOwnProperty(value, "subarray");
const throwCoded = (code, message) => {
  const error = ReflectConstruct(TypeError, [message]);
  error.code = code;
  throw error;
};
const utf8Slice = uncurryThis(FastBuffer.prototype.utf8Slice);
const getBytes = (list) => {
  if (isUint8Array(list)) return list;
  try {
    return isArrayBufferView(list) ? new FastBuffer(list.buffer, list.byteOffset, list.byteLength) : new FastBuffer(list);
  } catch {
    return new FastBuffer();
  }
};
const decodeUTF8 = (list, isBomIgnored, isFatal) => {
  if (!isAnyArrayBuffer(list) && !isArrayBufferView(list)) throwCoded("ERR_INVALID_ARG_TYPE", 'The "list" argument must be an instance of SharedArrayBuffer, ArrayBuffer or ArrayBufferView.');
  const bytes = getBytes(list);
  if (isFatal === true && !isUtf8(bytes)) throwCoded("ERR_ENCODING_INVALID_ENCODED_DATA", "The encoded data was not valid for encoding utf-8");
  const length = TypedArrayPrototypeGetLength(bytes);
  if (length === 0) return "";
  const hasBom = isBomIgnored !== true && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return utf8Slice(bytes, hasBom ? 3 : 0, length);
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
${getNodeModules(
  ENCODING_PARTS.ids,
  parts.sources.map((source) =>
    source.replace(PARSE_INPUT, () => `${PARSE_INPUT}  if (isPlainBuffer(input)) return input;\n`),
  ),
)}module.exports = requireInternal("internal/encoding");
`;
};
