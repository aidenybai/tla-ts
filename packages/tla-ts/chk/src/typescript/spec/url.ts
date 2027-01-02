import { getHostSystem } from "../system";
import { getNodeModules, getNodeParts, type NodeParts } from "./compile";
import { URL_SOURCE_IDS } from "./node-library";
import { URL_BINDING, URL_BINDING_PRIMORDIALS } from "./url-binding";

const URL_PARTS: NodeParts = {
  ids: URL_SOURCE_IDS,
  errors: [
    "ERR_ARG_NOT_ITERABLE",
    "ERR_INVALID_ARG_TYPE",
    "ERR_INVALID_ARG_VALUE",
    "ERR_INVALID_FILE_URL_HOST",
    "ERR_INVALID_FILE_URL_PATH",
    "ERR_INVALID_THIS",
    "ERR_INVALID_TUPLE",
    "ERR_INVALID_URI",
    "ERR_INVALID_URL",
    "ERR_INVALID_URL_SCHEME",
    "ERR_MISSING_ARGS",
  ],
  declarations: [
    { id: "internal/errors", names: ["hideStackFrames"] },
    {
      id: "internal/util",
      names: [
        "colorRegExp",
        "getConstructorOf",
        "kEmptyObject",
        "kEnumerableProperty",
        "removeColors",
        "spliceOne",
      ],
    },
    {
      id: "internal/validators",
      names: [
        "kValidateObjectNone",
        "kValidateObjectAllowNullable",
        "kValidateObjectAllowArray",
        "kValidateObjectAllowFunction",
        "validateFunction",
        "validateObject",
        "validateString",
      ],
    },
    { id: "url", names: ["pathToFileURL"] },
  ],
  primordials: [
    ...URL_BINDING_PRIMORDIALS,
    "ObjectAssign",
    "ObjectGetPrototypeOf",
    "ReflectGet",
    "RegExpPrototypeSymbolReplace",
    "SymbolFor",
  ],
};

const URL_PARSE_PARTS: NodeParts = {
  ...URL_PARTS,
  ids: [...URL_PARTS.ids, "url"],
  declarations: URL_PARTS.declarations.filter((declaration) => declaration.id !== "url"),
};

// Node saves a text, creates searchParams and writes changed parameters back at the next read, which would make a read change a model's state.
const URL_CONSTRUCTOR_END = "    markTransferMode(this, false, false);\n  }\n\n  static parse(";
const URL_CHANGES = [
  ["    this.#serialized = serialized;\n", ""],
  [
    URL_CONSTRUCTOR_END,
    `    markTransferMode(this, false, false);
    this.#searchParams = new URLSearchParams(this.#getSearchFromContext());
    setURLSearchParamsContext(this.#searchParams, this);
    this.#searchParamsModified = false;
  }

  static parse(`,
  ],
  [
    "      }\n    };\n  }\n\n  constructor(input,",
    "      }\n      obj.#ensureSearchParamsUpdated();\n    };\n  }\n\n  constructor(input,",
  ],
];

// Node 26.6 and older bundle ada 3, which rejects some xn-- hosts that the port accepts.
const BLOCKED_BINDING = `const urlBinding = new Proxy({}, { get: () => unmodeled("URL before Node 26.8") });
`;

// Node's own lib/internal/url.js and, for url.parse, lib/url.js, over the binding that url-binding.ts ports.
export const getUrlText = (library: "url" | "urlParse") => {
  const options = library === "url" ? URL_PARTS : URL_PARSE_PARTS;
  const parts = getNodeParts(options, getHostSystem());
  return parts === undefined
    ? ""
    : `${parts.prelude}const {
  ERR_INVALID_ARG_TYPE: { HideStackFramesError: ERR_INVALID_ARG_TYPE },
} = codes;
const ErrorCaptureStackTrace = Error.captureStackTrace;
function leave() { process.getBuiltinModule("tla-ts:leave"); }
const inspect = (...args) => require("node:util").inspect(...args);
inspect.custom = SymbolFor("nodejs.util.inspect.custom");
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
${parts.sources.some((source) => source.includes(URL_CONSTRUCTOR_END)) ? URL_BINDING : BLOCKED_BINDING}const nodeProcess = { platform: "${process.platform}" };
const bindings = {
  blob: { revokeObjectURL: () => unmodeled("URL.revokeObjectURL") },
  url: urlBinding,
  url_pattern: {},
  encoding_binding: { toASCII: (host) => urlBinding.toASCII(host) },
  // Node warns once, which would make the first url.parse call a step.
  util: { isInsideNodeModules: () => true },
};
const internalBinding = (name) => bindings[name];
const internal = {
  buffer: { Buffer },
  path: require("node:path"),
  "internal/blob": { isBlob: () => unmodeled("URL.createObjectURL") },
  "internal/crypto/random": {},
  "internal/data_url": {},
  "internal/errors": { codes },
  "internal/process/per_thread": nodeProcess,
  "internal/util": { isWindows: ${process.platform === "win32"}, getConstructorOf, kEmptyObject, kEnumerableProperty, removeColors, spliceOne, SideEffectFreeRegExpPrototypeSymbolReplace: RegExpPrototypeSymbolReplace },
  "internal/util/inspect": { inspect },
  "internal/validators": { kValidateObjectAllowObjects: kValidateObjectAllowArray | kValidateObjectAllowFunction, validateFunction, validateObject, validateString },
  "internal/worker/js_transferable": {
    markTransferMode: (value) => ReflectGet(process, "nextTick", "tla-ts:unclonable")(value),
  },
};
${getNodeModules(
  options.ids,
  parts.sources.map((source) =>
    URL_CHANGES.reduce((text, change) => text.replace(change[0], () => change[1]), source),
  ),
)}const internalUrl = requireInternal("internal/url");
internalUrl.installObjectURLMethods();
${library === "url" ? "const _pathToFileURL = internalUrl.pathToFileURL;\n" : ""}module.exports = { ...internalUrl, ${library === "url" ? "pathToFileURL" : '...requireInternal("url")'} };
`;
};
