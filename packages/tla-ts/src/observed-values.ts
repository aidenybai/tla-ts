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

/** The alias of a compiled program that gives the parts of each variable. */
export const OBSERVED_ALIAS = "ModelObserved";

const SHORT_ESCAPES = new Map([
  ["\b", "\\b"],
  ["\t", "\\t"],
  ["\n", "\\n"],
  ["\f", "\\f"],
  ["\r", "\\r"],
  ["'", "\\'"],
  ["\\", "\\\\"],
]);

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

/** Formats an observed value as Node's util.inspect does. */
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

const matchesElements = (
  observed: unknown[],
  elements: readonly Value[],
  matches: (observed: unknown, value: Value) => boolean,
) => {
  const rest = [...elements];
  return (
    observed.length === rest.length &&
    observed.every((element) => {
      const index = rest.findIndex((value) => matches(element, value));
      if (index !== -1) rest.splice(index, 1);
      return index !== -1;
    })
  );
};

const matchesArray = (observed: unknown[], value: Value) => {
  if (isSetValue(value))
    return matchesElements(observed, toFiniteSet(value).elements, matchesValue);
  const elements = getSequenceElements(value);
  return (
    elements !== undefined &&
    observed.length === elements.length &&
    elements.every((element, index) => matchesValue(observed[index], element))
  );
};

const matchesMap = (observed: ReadonlyMap<unknown, unknown>, value: Value) => {
  if (!isFunctionValue(value)) return false;
  const pairs = toFiniteFunction(value);
  return (
    observed.size === pairs.domain.length &&
    pairs.domain.every((key, index) =>
      Array.from(observed).some(
        (entry) => matchesValue(entry[0], key) && matchesValue(entry[1], pairs.range[index]),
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
      return held === undefined ? entry[1] === undefined : matchesValue(entry[1], held);
    }) && [...values].every((entry) => Object.hasOwn(observed, entry[0]) || isUndefined(entry[1]))
  );
};

/** Whether a value that real code recorded is the value of a variable, as a trace shows it. */
export const matchesValue = (observed: unknown, value: Value): boolean => {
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
    return (
      isSetValue(value) && matchesElements([...observed], toFiniteSet(value).elements, matchesValue)
    );
  }
  if (observed instanceof Map) return matchesMap(observed, value);
  return isPlainObject(observed) && matchesObject(observed, value);
};

const getElements = (value: Value) => getSequenceElements(value) ?? [];

const matchesUnits = (observed: unknown, units: Value) => {
  const codes = getElements(units);
  return (
    typeof observed === "string" &&
    observed.length === codes.length &&
    codes.every((code, index) => observed.charCodeAt(index) === code)
  );
};

const matchesEntry = (observed: unknown, entry: Value) => {
  const [key, value] = getElements(entry);
  return (
    Array.isArray(observed) && matchesPart(observed[0], key) && matchesPart(observed[1], value)
  );
};

const matchesNamedEntry = (observed: unknown, entry: Value) => {
  const [kind, key] = getElements(getElements(entry)[0]);
  return (
    Array.isArray(observed) &&
    (kind === "string" ? matchesUnits(observed[0], key) : observed[0] === key) &&
    matchesPart(observed[1], getElements(entry)[1])
  );
};

const matchesProperties = (observed: Record<string, unknown>, properties: readonly Value[]) => {
  const rest = new Set(Object.keys(observed));
  return (
    properties.every((property) => {
      const [units, part] = getElements(property);
      const name = String.fromCharCode(...getElements(units).map(Number));
      rest.delete(name);
      return matchesPart(Object.hasOwn(observed, name) ? observed[name] : undefined, part);
    }) && [...rest].every((name) => observed[name] === undefined)
  );
};

/** Whether a value that real code recorded has the parts that a compiled program gives for a variable. */
export const matchesPart = (observed: unknown, value: Value): boolean => {
  const [kind, held] = getElements(value);
  switch (kind) {
    case "undefined":
      return observed === undefined;
    case "null":
      return observed === null;
    case "boolean":
      return observed === held;
    case "number":
      return typeof observed === "number" && String(observed) === held;
    case "bigint":
      return typeof observed === "bigint" ? String(observed) === held : observed === `${held}n`;
    case "string":
      return matchesUnits(observed, held);
    case "array":
      return (
        Array.isArray(observed) &&
        observed.length === getElements(held).length &&
        getElements(held).every((element, index) => matchesPart(observed[index], element))
      );
    case "set":
      return (
        (Array.isArray(observed) || observed instanceof Set) &&
        matchesElements([...observed], getElements(held), matchesPart)
      );
    case "map":
      return observed instanceof Map
        ? matchesElements([...observed], getElements(held), matchesEntry)
        : isPlainObject(observed) &&
            matchesElements(Object.entries(observed), getElements(held), matchesNamedEntry);
    case "object":
      return isPlainObject(observed) && matchesProperties(observed, getElements(held));
    default:
      return false;
  }
};
