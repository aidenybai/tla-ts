import { getHostSystem } from "../system";
import { ASSERT_SOURCE_IDS } from "./node-library";
import { getDeclaration, getNodeModules, getNodeParts, type NodeParts } from "./compile";

const ASSERT_PRIMORDIALS = [
  "ArrayIsArray",
  "ArrayPrototypeIncludes",
  "ArrayPrototypePush",
  "MapPrototypeForEach",
  "ObjectAssign",
  "ObjectGetOwnPropertyDescriptor",
  "ObjectGetPrototypeOf",
  "ObjectPrototypeHasOwnProperty",
  "ReflectOwnKeys",
  "SafeSet",
  "SetPrototypeForEach",
  "StringPrototypeIncludes",
  "SymbolFor",
  "TypedArrayPrototypeGetLength",
  "TypedArrayPrototypeGetSymbolToStringTag",
];
const ERRORS = [
  "ERR_AMBIGUOUS_ARGUMENT",
  "ERR_CONSTRUCT_CALL_REQUIRED",
  "ERR_INVALID_ARG_TYPE",
  "ERR_INVALID_ARG_VALUE",
  "ERR_INVALID_RETURN_VALUE",
  "ERR_MISSING_ARGS",
];

const ASSERT_PARTS: NodeParts = {
  ids: ASSERT_SOURCE_IDS,
  isWithoutBuffer: true,
  errors: undefined,
  declarations: [{ id: "internal/util", names: ["isError", "setOwnProperty"] }],
  primordials: ASSERT_PRIMORDIALS,
};

const ASSERT_ERRORS_PARTS: NodeParts = {
  ids: ASSERT_SOURCE_IDS,
  isWithoutBuffer: true,
  errors: ERRORS,
  declarations: [
    { id: "internal/errors", names: ["hideStackFrames"] },
    { id: "internal/util", names: ["isError", "setOwnProperty"] },
    {
      id: "internal/validators",
      names: [
        "kValidateObjectNone",
        "kValidateObjectAllowNullable",
        "kValidateObjectAllowArray",
        "kValidateObjectAllowFunction",
        "validateFunction",
        "validateObject",
        "validateOneOf",
      ],
    },
  ],
  primordials: ASSERT_PRIMORDIALS,
};

const ERROR_CHECKS = [
  "Comparison",
  "compareExceptionKey",
  "expectedException",
  "getActual",
  "expectsError",
  "hasMatchingError",
  "expectsNoError",
  "internalMatch",
];

const LEARNED_ERRORS = `const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
  ERR_INVALID_ARG_VALUE: { HideStackFramesError: ERR_INVALID_ARG_VALUE },
} = codes;
`;

const UNLEARNED_ERRORS = `function learnErrors() { unmodeled("check of an error"); }
const codes = { ${ERRORS.map((code) => `${code}: learnErrors`).join(", ")} };
const validateFunction = learnErrors;
const validateOneOf = learnErrors;
const validateObject = (value) => {
  if (value === null || typeof value !== "object" || ArrayIsArray(value)) learnErrors();
};
`;

const UNREAD_MESSAGE = "tla-ts:unread message";

const CHANGED_DECLARATIONS = [
  ["lazyLoadComparison", ""],
  ["checkOperator", ""],
  ["getErrorMessage", ""],
  ["getColoredMyersDiff", ""],
  ["getStackedDiff", ""],
  ["getSimpleDiff", ""],
  ["isSimpleDiff", ""],
  [
    "createErrDiff",
    `const createErrDiff = (actual, expected) => {
  inspectValue(actual);
  return inspectValue(expected);
};`,
  ],
  ["getErrMessage", `const getErrMessage = () => UNREAD_MESSAGE;`],
] as const;

const ASSERTION_CHANGES = [
  [
    "let isDeepEqual;\nlet isDeepStrictEqual;\nlet isPartialStrictEqual;",
    "const { isDeepEqual, isDeepStrictEqual, isPartialStrictEqual } = require('internal/util/comparisons');",
  ],
  ["const result = inspect(this, {", "const result = require('util').inspect(this, {"],
  ["this.stack; // eslint-disable-line no-unused-expressions", "keepStackHeader(this);"],
] as const;

const INSPECTED_KEYS = `const builtInReads = [
  Function.prototype[Symbol.hasInstance],
  ObjectGetOwnPropertyDescriptor(ObjectGetPrototypeOf(Uint8Array.prototype), Symbol.toStringTag).get,
  ObjectGetOwnPropertyDescriptor(RegExp.prototype, "flags").get,
  ObjectGetOwnPropertyDescriptor(RegExp.prototype, "source").get,
  ObjectGetOwnPropertyDescriptor(Error.prototype, "stack")?.get,
];
const customInspect = SymbolFor("nodejs.util.inspect.custom");
const inspectedKeys = ["auth", "cause", "constructor", "error", "errors", "flags", "href", "message", "name", "path", "protocol", "source", "stack", "suppressed", customInspect, Symbol.hasInstance, Symbol.toStringTag];
`;

const CAN_INSPECTION_RUN_CODE = `const canInspectionRunCode = (start, hasCustomInspect) => {
  const inspected = [];
  const seenValues = new SafeSet();
  const seenPrototypes = new SafeSet();
  const add = (value, isPrototype) => {
    const seen = isPrototype ? seenPrototypes : seenValues;
    if (value === null || (typeof value !== "object" && typeof value !== "function") || seen.has(value)) return;
    seen.add(value);
    ArrayPrototypePush(inspected, { __proto__: null, value, isPrototype });
  };
  add(start, false);
  for (let index = 0; index < inspected.length; index++) {
    const { value, isPrototype } = inspected[index];
    if (isType(value, "Proxy")) return true;
    if (!isPrototype) {
      if (isType(value, "Promise") || isType(value, "MapIterator") || isType(value, "SetIterator")) return true;
      if (isType(value, "Map")) MapPrototypeForEach(value, (held, key) => { add(key, false); add(held, false); });
      if (isType(value, "Set")) SetPrototypeForEach(value, (held) => add(held, false));
      const keys = ReflectOwnKeys(value);
      for (let place = TypedArrayPrototypeGetSymbolToStringTag(value) === undefined ? 0 : TypedArrayPrototypeGetLength(value); place < keys.length; place++) {
        const property = ObjectGetOwnPropertyDescriptor(value, keys[place]);
        if (!property.enumerable) continue;
        if (property.get !== undefined) return true;
        add(property.value, false);
      }
    }
    for (let place = 0; place < inspectedKeys.length; place++) {
      const key = inspectedKeys[place];
      const property = ObjectGetOwnPropertyDescriptor(value, key);
      if (property === undefined) continue;
      const isCall = key === Symbol.hasInstance || (hasCustomInspect && key === customInspect);
      const called = isCall ? property.get ?? property.value : property.get;
      if (typeof called === "function" && !ArrayPrototypeIncludes(builtInReads, called) && called !== getUrlRead(key)) return true;
      add(property.value, key === "constructor");
    }
    add(ObjectGetPrototypeOf(value), true);
  }
  return false;
};
`;

const MESSAGE_ARGUMENT = /\bsuper\(([^;]+)\);/g;

const getChangedSource = (source: string, declarations: readonly (readonly [string, string])[]) =>
  ASSERTION_CHANGES.reduce(
    (text, change) => text.replace(change[0], () => change[1]),
    declarations.reduce(
      (text, change) => text.replace(getDeclaration(text, change[0]) ?? change[0], () => change[1]),
      source,
    ),
  ).replace(MESSAGE_ARGUMENT, "super(getReadMessage($1));");

// Node's own lib/assert.js and the modules under it. A message that Node builds with util.inspect or from the source is left unread.
export const getAssertModuleText = (library: "assert" | "assertErrors") => {
  const isWhole = library === "assertErrors";
  const parts = getNodeParts(isWhole ? ASSERT_ERRORS_PARTS : ASSERT_PARTS, getHostSystem());
  const declarations = [
    ...CHANGED_DECLARATIONS,
    ...(isWhole ? [] : ERROR_CHECKS.map((name) => [name, `const ${name} = learnErrors;`] as const)),
  ];
  const source = parts?.sources.join("\n");
  if (
    parts === undefined ||
    declarations.some((change) => getDeclaration(source ?? "", change[0]) === undefined) ||
    ASSERTION_CHANGES.some((change) => source?.includes(change[0]) !== true)
  ) {
    return "";
  }
  return `${parts.prelude}${isWhole ? LEARNED_ERRORS : UNLEARNED_ERRORS}const ErrorCaptureStackTrace = Error.captureStackTrace;
primordials.ErrorCaptureStackTrace = ErrorCaptureStackTrace;
function leave() { process.getBuiltinModule("tla-ts:leave"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const isType = (value, type) => process.getBuiltinModule("tla-ts:object", value, type);
const isNativeError = (value) => isType(value, "NativeError");
const UNREAD_MESSAGE = "${UNREAD_MESSAGE}";
const getReadMessage = (message) => StringPrototypeIncludes(message, UNREAD_MESSAGE) ? undefined : message;
const keepStackHeader = (error) => {
  process.getBuiltinModule(ObjectPrototypeHasOwnProperty(error, "message") ? "tla-ts:stackHeader" : "tla-ts:unreadMessage", error);
};
${INSPECTED_KEYS}${CAN_INSPECTION_RUN_CODE}const inspect = (value, options) => {
  if (canInspectionRunCode(value, options?.customInspect !== false)) require("node:util").inspect(value, options);
  return UNREAD_MESSAGE;
};
const nodeProcess = {};
const internal = {
  get util() { return require("node:util"); },
  "internal/assert/myers_diff": {},
  "internal/errors": { codes, isErrorStackTraceLimitWritable: () => false },
  "internal/errors/error_source": {},
  "internal/util": { isError, setOwnProperty },
  "internal/util/colors": { refresh: () => {} },
  get "internal/util/comparisons"() { return require("node:internal/util/comparisons"); },
  "internal/util/inspect": {
    inspect: ObjectAssign(inspect, { custom: customInspect }),
    format: (...args) => require("node:util").format(...args),
  },
  "internal/util/types": {
    isPromise: (value) => isType(value, "Promise"),
    isRegExp: (value) => isType(value, "RegExp"),
  },
  "internal/validators": { validateFunction, validateObject, validateOneOf },
};
${getNodeModules(
  ASSERT_SOURCE_IDS,
  parts.sources.map((nodeSource) => getChangedSource(nodeSource, declarations)),
)}module.exports = requireInternal("assert");
`;
};
