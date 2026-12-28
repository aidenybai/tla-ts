import { getHostSystem } from "../system";
import { getDeclaration, getNodeModules, getNodeParts, type NodeParts } from "./compile";

const ASSERT_PARTS: NodeParts = {
  ids: ["internal/assert/assertion_error", "internal/assert/utils", "assert"],
  isWithoutBuffer: true,
  errors: [
    "ERR_AMBIGUOUS_ARGUMENT",
    "ERR_CONSTRUCT_CALL_REQUIRED",
    "ERR_INVALID_ARG_TYPE",
    "ERR_INVALID_ARG_VALUE",
    "ERR_INVALID_RETURN_VALUE",
    "ERR_MISSING_ARGS",
  ],
  declarations: {
    "internal/errors": ["hideStackFrames"],
    "internal/util": ["isError", "setOwnProperty"],
    "internal/validators": [
      "kValidateObjectNone",
      "kValidateObjectAllowNullable",
      "kValidateObjectAllowArray",
      "kValidateObjectAllowFunction",
      "validateFunction",
      "validateObject",
      "validateOneOf",
    ],
  },
  primordials: [
    "ObjectAssign",
    "ObjectGetPrototypeOf",
    "ReflectGet",
    "StringPrototypeIncludes",
    "SymbolFor",
  ],
};

const UNREAD_MESSAGE = "tla-ts:unread message";

const MESSAGE_DECLARATIONS = [
  ["checkOperator", ""],
  ["getErrorMessage", ""],
  ["getColoredMyersDiff", ""],
  ["getStackedDiff", ""],
  ["getSimpleDiff", ""],
  ["isSimpleDiff", ""],
  ["createErrDiff", `const createErrDiff = () => UNREAD_MESSAGE;`],
  ["inspectValue", `const inspectValue = () => UNREAD_MESSAGE;`],
  ["getErrMessage", `const getErrMessage = () => UNREAD_MESSAGE;`],
] as const;

const ASSERTION_CHANGES = [
  ["const result = inspect(this, {", "const result = require('util').inspect(this, {"],
  ["this.stack; // eslint-disable-line no-unused-expressions", "keepStackHeader(this);"],
] as const;

const getChangedSource = (source: string) =>
  ASSERTION_CHANGES.reduce(
    (text, change) => text.replace(change[0], change[1]),
    MESSAGE_DECLARATIONS.reduce(
      (text, change) => text.replace(getDeclaration(text, change[0]) ?? change[0], change[1]),
      source,
    ),
  );

// Node's own lib/assert.js and the modules under it. A message that Node builds with util.inspect or from the source is left unread.
export const getAssertModuleText = () => {
  const parts = getNodeParts(ASSERT_PARTS, getHostSystem());
  const source = parts?.sources.join("\n");
  if (
    parts === undefined ||
    MESSAGE_DECLARATIONS.some((change) => getDeclaration(source ?? "", change[0]) === undefined) ||
    ASSERTION_CHANGES.some((change) => source?.includes(change[0]) !== true)
  ) {
    return "";
  }
  return `${parts.prelude}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
  ERR_INVALID_ARG_VALUE: { HideStackFramesError: ERR_INVALID_ARG_VALUE },
} = codes;
const ErrorCaptureStackTrace = Error.captureStackTrace;
primordials.ErrorCaptureStackTrace = ErrorCaptureStackTrace;
function leave() { process.getBuiltinModule("tla-ts:leave"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const isType = (value, type) => process.getBuiltinModule("tla-ts:object", value, type);
const isNativeError = (value) => isType(value, "NativeError");
const UNREAD_MESSAGE = "${UNREAD_MESSAGE}";
const keepStackHeader = (error) => {
  ReflectGet(process, "nextTick", StringPrototypeIncludes(error.message, UNREAD_MESSAGE) ? "tla-ts:unreadMessage" : "tla-ts:stackHeader")(error);
};
const nodeProcess = {};
const internal = {
  get util() { return require("node:util"); },
  "internal/assert/myers_diff": {},
  "internal/errors": { codes, isErrorStackTraceLimitWritable: () => false },
  "internal/errors/error_source": {},
  "internal/util": { isError, setOwnProperty },
  "internal/util/colors": { refresh: () => {} },
  get "internal/util/comparisons"() { return unmodeled("deep comparison"); },
  "internal/util/inspect": {
    inspect: ObjectAssign(() => UNREAD_MESSAGE, { custom: SymbolFor("nodejs.util.inspect.custom") }),
    format: (...args) => require("node:util").format(...args),
  },
  "internal/util/types": {
    isPromise: (value) => isType(value, "Promise"),
    isRegExp: (value) => isType(value, "RegExp"),
  },
  "internal/validators": { validateFunction, validateObject, validateOneOf },
};
${getNodeModules(ASSERT_PARTS.ids, parts.sources.map(getChangedSource))}module.exports = requireInternal("assert");
`;
};
