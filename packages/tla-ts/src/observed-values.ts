import { TlaTraceError } from "./errors";
import {
  formatValue,
  getSequenceElements,
  isFunctionValue,
  isModelValue,
  isSetValue,
  isTlcInteger,
  toFiniteFunction,
  toFiniteSet,
  type Value,
} from "./values";

const MOST_SHOWN_DEPTH = 64;

const SHORT_ESCAPES = new Map([
  ["\b", "\\b"],
  ["\t", "\\t"],
  ["\n", "\\n"],
  ["\f", "\\f"],
  ["\r", "\\r"],
  ["'", "\\'"],
  ["\\", "\\\\"],
]);

const UNSHOWN_CHARACTER = /[^\t\n\f\r\x20-\x7e]/;

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  Object.prototype.toString.call(value) === "[object Object]";

/** Throws where a value holds a part that no value of a spec equals, such as a function or a Date. */
export const checkObserved = (value: unknown, path: string, depth = 0): void => {
  if (depth > MOST_SHOWN_DEPTH) {
    throw new TlaTraceError(
      `${path} nests more than ${MOST_SHOWN_DEPTH} levels of values, or holds itself`,
    );
  }
  if (Array.isArray(value)) {
    for (const element of value) checkObserved(element, path, depth + 1);
    return;
  }
  if (value instanceof Set) {
    for (const element of value) checkObserved(element, path, depth + 1);
    return;
  }
  if (value instanceof Map) {
    for (const [key, element] of value) {
      checkObserved(key, path, depth + 1);
      checkObserved(element, path, depth + 1);
    }
    return;
  }
  if (isPlainObject(value)) {
    for (const element of Object.values(value)) checkObserved(element, path, depth + 1);
    return;
  }
  if (typeof value === "function" || typeof value === "symbol" || Object(value) === value) {
    const kind =
      typeof value === "object" ? Object.prototype.toString.call(value).slice(8, -1) : typeof value;
    throw new TlaTraceError(
      `${path} holds a ${kind}, which tla-ts can't compare with a value of the spec`,
    );
  }
};

const quote = (text: string) => {
  const mark = !text.includes("'")
    ? "'"
    : !text.includes('"')
      ? '"'
      : !text.includes("`") && !text.includes("${")
        ? "`"
        : "'";
  const escaped = Array.from({ length: text.length }, (_value, index) => {
    const unit = text[index];
    const code = text.charCodeAt(index);
    if (unit === "'" && mark !== "'") return unit;
    const short = SHORT_ESCAPES.get(unit);
    if (short !== undefined) return short;
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      return `\\x${code.toString(16).toUpperCase().padStart(2, "0")}`;
    }
    return code < 0x7f ? unit : `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`;
  });
  return `${mark}${escaped.join("")}${mark}`;
};

const list = (open: string, parts: string[], close: string) =>
  parts.length === 0 ? `${open}${close}` : `${open} ${parts.join(", ")} ${close}`;

/** Formats an observed value as the model of a TypeScript program shows one that has no TLA+ value, such as a BigInt. */
export const formatObserved = (value: unknown): string => {
  if (typeof value === "string") return quote(value);
  if (typeof value === "bigint") return `${value}n`;
  if (Object.is(value, -0)) return "-0";
  if (Array.isArray(value)) return list("[", Array.from(value, formatObserved), "]");
  if (value instanceof Set)
    return list(`Set(${value.size}) {`, Array.from(value, formatObserved), "}");
  if (value instanceof Map) {
    return list(
      `Map(${value.size}) {`,
      Array.from(value, (entry) => `${formatObserved(entry[0])} => ${formatObserved(entry[1])}`),
      "}",
    );
  }
  if (isPlainObject(value)) {
    return list(
      "{",
      Object.entries(value).map(
        (entry) =>
          `${/^[A-Za-z_]\w*$/.test(entry[0]) ? entry[0] : quote(entry[0])}: ${formatObserved(entry[1])}`,
      ),
      "}",
    );
  }
  return String(value);
};

const isUndefined = (value: Value) => isModelValue(value) && value.name === "Undefined";

const matchesElements = (observed: unknown[], elements: readonly Value[]) => {
  const rest = [...elements];
  return (
    observed.length === rest.length &&
    observed.every((element) => {
      const index = rest.findIndex((value) => matchesStructure(element, value));
      if (index !== -1) rest.splice(index, 1);
      return index !== -1;
    })
  );
};

const matchesArray = (observed: unknown[], value: Value) => {
  if (isSetValue(value)) return matchesElements(observed, toFiniteSet(value).elements);
  const elements = getSequenceElements(value);
  return (
    elements !== undefined &&
    observed.length === elements.length &&
    elements.every((element, index) => matchesStructure(observed[index], element))
  );
};

const matchesMap = (observed: ReadonlyMap<unknown, unknown>, value: Value) => {
  if (!isFunctionValue(value)) return false;
  const pairs = toFiniteFunction(value);
  return (
    observed.size === pairs.domain.length &&
    pairs.domain.every((key, index) =>
      Array.from(observed).some(
        (entry) =>
          matchesStructure(entry[0], key) && matchesStructure(entry[1], pairs.range[index]),
      ),
    )
  );
};

const matchesObject = (observed: Record<string, unknown>, value: Value) => {
  if (!isFunctionValue(value)) return false;
  const pairs = toFiniteFunction(value);
  const values = new Map(
    pairs.domain.map((key, index) => [
      typeof key === "string" ? key : formatValue(key),
      pairs.range[index],
    ]),
  );
  return (
    Object.entries(observed).every((entry) => {
      const held = values.get(entry[0]);
      return held === undefined ? entry[1] === undefined : matchesStructure(entry[1], held);
    }) && [...values].every((entry) => Object.hasOwn(observed, entry[0]) || isUndefined(entry[1]))
  );
};

const matchesStructure = (observed: unknown, value: Value): boolean => {
  if (observed === undefined) return isUndefined(value);
  if (observed === null) return isModelValue(value) && value.name === "Null";
  if (typeof observed === "boolean") return observed === value;
  if (typeof observed === "number") {
    return isTlcInteger(observed) ? observed === value : String(observed) === value;
  }
  if (typeof observed === "string") {
    return isModelValue(value)
      ? value.name === observed && observed !== "Null" && observed !== "Undefined"
      : observed === value;
  }
  if (Array.isArray(observed)) return matchesArray(observed, value);
  if (observed instanceof Set) {
    return isSetValue(value) && matchesElements([...observed], toFiniteSet(value).elements);
  }
  if (observed instanceof Map) return matchesMap(observed, value);
  return isPlainObject(observed) && matchesObject(observed, value);
};

/** Whether a value that real code recorded is the value of a variable, as a trace shows it. */
export const matchesValue = (observed: unknown, value: Value) =>
  matchesStructure(observed, value) ||
  (typeof value === "string" &&
    (typeof observed === "string"
      ? UNSHOWN_CHARACTER.test(observed)
      : typeof observed === "object" || typeof observed === "bigint") &&
    formatObserved(observed) === value);
