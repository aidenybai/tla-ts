import { getHostSystem } from "../system";
import { getNodeModules, getNodeParts, type NodeParts } from "./compile";

const URL_PARTS: NodeParts = {
  ids: ["internal/constants", "internal/querystring", "querystring", "internal/url"],
  errors: [
    "ERR_ARG_NOT_ITERABLE",
    "ERR_INVALID_ARG_TYPE",
    "ERR_INVALID_THIS",
    "ERR_INVALID_TUPLE",
    "ERR_INVALID_URI",
    "ERR_MISSING_ARGS",
  ],
  declarations: {
    "internal/errors": ["hideStackFrames"],
    "internal/util": ["colorRegExp", "kEmptyObject", "kEnumerableProperty", "removeColors"],
    "internal/validators": ["validateFunction"],
  },
  primordials: ["ObjectAssign", "ObjectGetPrototypeOf", "ReflectGet", "SymbolFor"],
};

// Node keeps the text of the last toString call, which would make a read of it change a model's state.
const SAVED_TEXT = "    this.#serialized = serialized;\n";

// Node's own lib/internal/url.js, whose URLSearchParams needs no binding.
export const getUrlText = () => {
  const parts = getNodeParts(URL_PARTS, getHostSystem());
  return parts === undefined
    ? ""
    : `${parts.prelude}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
} = codes;
const ErrorCaptureStackTrace = Error.captureStackTrace;
function leave() { process.getBuiltinModule("tla-ts:leave"); }
const inspect = (...args) => require("node:util").inspect(...args);
inspect.custom = SymbolFor("nodejs.util.inspect.custom");
const nodeProcess = { platform: "${process.platform}" };
const bindings = { url: {}, url_pattern: {} };
const internalBinding = (name) => bindings[name];
const internal = {
  buffer: { Buffer },
  path: require("node:path"),
  "internal/data_url": {},
  "internal/errors": { codes },
  "internal/process/per_thread": nodeProcess,
  "internal/util": { isWindows: ${process.platform === "win32"}, kEmptyObject, kEnumerableProperty, removeColors },
  "internal/util/inspect": { inspect },
  "internal/validators": { validateFunction },
  "internal/worker/js_transferable": {
    markTransferMode: (value) => ReflectGet(process, "nextTick", "tla-ts:unclonable")(value),
  },
};
${getNodeModules(
  URL_PARTS.ids,
  parts.sources.map((source) => source.replace(SAVED_TEXT, "")),
)}module.exports = requireInternal("internal/url");
`;
};
