import { CLOCK_EQUALITY_STOP, CLOCK_FORK_STOP, SCHEDULER_FORK_STOP } from "./clock";
import type { CheckResult } from "../../check";
import type { LearnedLibrary } from "../system";
import { isReferenceNode, REFERENCE_NODE } from "./realm";
import { createRecord } from "../../values";
import { getWaitingBinding } from "../../runtime";

export const TLA_ESCAPES = new Map([
  ['"', '\\"'],
  ["\\", "\\\\"],
  ["\n", "\\n"],
  ["\t", "\\t"],
  ["\f", "\\f"],
  ["\r", "\\r"],
]);

const TLC_ESCAPES = new Map([...TLA_ESCAPES].map((entry) => [entry[1][1], entry[0]]));

export const getTlcText = (text: string) =>
  text.replace(/\\(.)/g, (_value, character: string) => TLC_ESCAPES.get(character) ?? character);

export const getAssertText = (message: string) => {
  const quoted = message
    .split('The first argument of Assert evaluated to FALSE; the second argument was:\n"')
    .at(1);
  return quoted === undefined ? undefined : getTlcText(quoted.slice(0, -1));
};

export const UNNAMED_STOP = "tla-ts can't call a function that its script names nowhere else";

export const ENVIRONMENT_STOP =
  "tla-ts can't read this part of process.env without the learnKeys of the compiled spec";

export const isEnvironmentStop = (message: string) => getAssertText(message) === ENVIRONMENT_STOP;

interface LibraryStop {
  library: LearnedLibrary | undefined;
  firstMinor: number;
  pattern: RegExp;
}

const LIBRARY_STOPS: readonly LibraryStop[] = [
  {
    library: undefined,
    firstMinor: 1,
    pattern: /^tla-ts can't run Node's (?:buffer|Buffer search), which it doesn't model yet$/,
  },
  {
    library: "util",
    firstMinor: 0,
    pattern:
      /^tla-ts can't run (?:the host's util, which JS\.tla leaves out|Node's util\.\w+, which it doesn't model yet)$/,
  },
  {
    library: "assertErrors",
    firstMinor: 0,
    pattern:
      /^tla-ts can't run Node's (?:assert(?:\/strict)?\.(?:Assert|throws|rejects|doesNotThrow|doesNotReject|match|doesNotMatch)|check of an error), which it doesn't model yet$/,
  },
  {
    library: "assert",
    firstMinor: 0,
    pattern: /^tla-ts can't run Node's assert(?:\/strict)?(?:\.\w+)?, which it doesn't model yet$/,
  },
  {
    library: "comparisons",
    firstMinor: 10,
    pattern: /^tla-ts can't run Node's deep comparison, which it doesn't model yet$/,
  },
  {
    library: "stream",
    firstMinor: 0,
    pattern:
      /^tla-ts can't run Node's stream(?:\/promises)?(?:\.\w+)?, which it doesn't model yet$/,
  },
  {
    library: "timers",
    firstMinor: 0,
    pattern: /^tla-ts can't run Node's timers\/promises, which it doesn't model yet$/,
  },
  {
    library: "http",
    firstMinor: 0,
    pattern:
      /^tla-ts can't run Node's http\.(?:METHODS|STATUS_CODES|(?:isValid|validate)Header(?:Name|Value)), which reads or changes the host$/,
  },
  {
    library: "url",
    firstMinor: 0,
    pattern: /^tla-ts can't run the host's URLSearchParams, which JS\.tla leaves out$/,
  },
  {
    library: "url",
    firstMinor: 8,
    pattern:
      /^tla-ts can't run (?:the host's URL, which JS\.tla leaves out|Node's url\.(?:domainTo(?:ASCII|Unicode)|fileURLToPath|pathToFileURL|urlToHttpOptions), which it doesn't model yet)$/,
  },
  {
    library: "urlParse",
    firstMinor: 8,
    pattern:
      /^tla-ts can't run Node's url\.(?:Url|format|parse|resolve|resolveObject), which it doesn't model yet$/,
  },
  {
    library: "encoding",
    firstMinor: 0,
    pattern: /^tla-ts can't run the host's TextDecoder, which JS\.tla leaves out$/,
  },
  {
    library: "crypto",
    firstMinor: 11,
    pattern:
      /^tla-ts can't run Node's crypto(?:\.(?:createHash|createHmac|createPrivateKey|createPublicKey|createSecretKey|getHashes|hash|timingSafeEqual|constants|Hash|Hmac|KeyObject))?, which it doesn't model yet$/,
  },
  {
    library: "zlib",
    firstMinor: 0,
    pattern: /^tla-ts can't run Node's zlib(?:\.\w+)?, which it doesn't model yet$/,
  },
  {
    library: "brotliDecoder",
    firstMinor: 0,
    pattern: /^tla-ts can't run Node's Brotli decoder, which it doesn't model yet$/,
  },
  {
    library: "brotliEncoder",
    firstMinor: 0,
    pattern: /^tla-ts can't run Node's Brotli encoder, which it doesn't model yet$/,
  },
  {
    library: undefined,
    firstMinor: 14,
    pattern: /^tla-ts can't run Node's zlib reset, which it doesn't model yet$/,
  },
];

const UNPORTED_EXPORT =
  /^tla-ts can't run Node's (?:util\.(?!(?:_extend|callbackify|deprecate|format|formatWithOptions|inherits|inspect|isArray|promisify|stripVTControlCharacters|toUSVString|types),)|zlib\.\w*[zZ]std)/;

const getLibraryStop = (text: string) => LIBRARY_STOPS.find((stop) => stop.pattern.test(text));

const getStoppedLibrary = (text: string) => {
  const stop = isReferenceNode() ? getLibraryStop(text) : undefined;
  if (stop === undefined || Number(process.versions.node.split(".")[1]) < stop.firstMinor) {
    return undefined;
  }
  const variables = process.config.variables;
  // A Node built on the system's zlib or brotli compresses to other bytes than Node's own, which the ports follow.
  const isSystemLibrary =
    (stop.library === "zlib" && variables.node_shared_zlib !== false) ||
    (stop.library === "brotliEncoder" && Reflect.get(variables, "node_shared_brotli") !== false);
  return isSystemLibrary ? undefined : stop.library;
};

const getNeededRelease = (text: string) => {
  const stop = UNPORTED_EXPORT.test(text) ? undefined : getLibraryStop(text);
  const version = globalThis.process?.versions?.node;
  if (stop === undefined || version === undefined) return undefined;
  const [major, minor] = version.split(".").map(Number);
  const isOlder = major < Number(REFERENCE_NODE) || (isReferenceNode() && minor < stop.firstMinor);
  if (!isOlder) return undefined;
  return stop.firstMinor === 0 ? REFERENCE_NODE : `${REFERENCE_NODE}.${stop.firstMinor}`;
};

export const nameNeededRelease = (
  result: CheckResult,
  stopMessage: string,
): CheckResult | undefined => {
  const text = getAssertText(stopMessage);
  const release = text === undefined ? undefined : getNeededRelease(text);
  if (text === undefined || release === undefined) return undefined;
  const addRelease = (message: string) =>
    message.replace(text, `${text} (use Node ${release} or later)`);
  const failure = result.failure;
  const violation = result.violation;
  return {
    ...result,
    failure: failure && {
      ...failure,
      message: addRelease(failure.message),
      toolMessage: addRelease(failure.toolMessage),
    },
    violation:
      violation?.message === undefined
        ? violation
        : { ...violation, message: addRelease(violation.message) },
  };
};

const TASK_ORDER_STOPS = [
  "tla-ts can't tell when Node fires a timer of a delay among other tasks, which its clock decides",
  "tla-ts can't tell whether Node runs a timer or an immediate first, which its clock decides",
];

const REPEATED_TASKS_STOP = "tla-ts can't end the step: ";

const isWaitingStop = (text: string) =>
  getWaitingBinding(text) !== undefined ||
  TASK_ORDER_STOPS.includes(text) ||
  text.startsWith(REPEATED_TASKS_STOP);

export type StopGoal = "names" | "clock" | "environment" | "waiting" | LearnedLibrary;

export const getStopGoal = (message: string): StopGoal | undefined => {
  const text = getAssertText(message);
  if (text === undefined) return undefined;
  if (text === UNNAMED_STOP) return "names";
  if (text === CLOCK_EQUALITY_STOP) return "clock";
  if (isWaitingStop(text)) return "waiting";
  return text === ENVIRONMENT_STOP ? "environment" : getStoppedLibrary(text);
};

/** Whether a model that can keep the tasks of these calls waiting would run past the stop. */
export const isWaitingLearnable = (message: string, calls: ReadonlySet<string>) => {
  const binding = getWaitingBinding(getAssertText(message) ?? "");
  return binding === undefined || calls.has(binding);
};

export const getGoalKey = async (goal: StopGoal) =>
  createRecord([
    ["goal", goal],
    [
      "text",
      goal === "crypto"
        ? (await import("./crypto")).getCryptoText()
        : goal === "assert" || goal === "assertErrors"
          ? (await import("./assert")).getAssertModuleText(goal)
          : goal === "comparisons"
            ? (await import("./comparisons")).getComparisonsText()
            : goal === "zlib"
              ? (await import("./zlib-facade")).getZlibText()
              : goal === "url" || goal === "urlParse"
                ? (await import("./url")).getUrlText(goal)
                : goal === "encoding"
                  ? (await import("./encoding")).getEncodingText()
                  : goal === "brotliDecoder"
                    ? (await import("./brotli")).getBrotliDecoderText()
                    : goal === "brotliEncoder"
                      ? (await import("./brotli")).getBrotliEncoderText()
                      : "",
    ],
  ]);

export const isLoweredStop = (message: string) => {
  const text = getAssertText(message);
  return (
    text === CLOCK_FORK_STOP ||
    text === SCHEDULER_FORK_STOP ||
    (text !== undefined &&
      text.startsWith("tla-ts can't keep ") &&
      text.endsWith(" in a model's lowered state yet"))
  );
};
