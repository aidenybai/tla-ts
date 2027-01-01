import { DELIMITERS, prettyPrint, WIDTH } from "./pretty-print";
import {
  formatValue,
  getFunctionClass,
  getWrittenKeys,
  isFieldName,
  isSequenceDomain,
  type FunctionValue,
  type SetValue,
  type Value,
} from "./values";

const MAXIMUM_LAID_OUT_DEPTH = 6;

const isParsedName = (name: string) => /^(?!SUBSET)[A-Za-z0-9]+$/.test(name);

const getKind = (value: SetValue | FunctionValue) => {
  if (value.kind === "Set") return "Set";
  if (isSequenceDomain(value.domain)) return "Sequence";
  return getFunctionClass(value) === "record" ||
    value.domain.every((key) => typeof key === "string" && isFieldName(key))
    ? "Record"
    : "Function";
};

const formatOneLine = (value: Value, depth: number) => layOut(value, Infinity, 0, "", depth);

const layOut = (
  value: Value,
  columnWidth: number,
  trailerWidth: number,
  leftPad: string,
  depth: number,
): string | undefined => {
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return /["\\\t\n\f\r]/.test(value) ? undefined : `"${value}"`;
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value.kind === "ModelValue") return isParsedName(value.name) ? value.name : undefined;
  if ((value.kind !== "Set" && value.kind !== "Function") || depth > MAXIMUM_LAID_OUT_DEPTH) {
    return undefined;
  }
  const kind = getKind(value);
  if (value.kind === "Function") {
    if (getWrittenKeys(value) !== value.domain) return undefined;
    if (value.domain.length === 0 && getFunctionClass(value) !== "tuple") return undefined;
  }
  const delimiters = DELIMITERS[kind];
  const items = value.kind === "Set" ? value.elements : value.range;
  const keys =
    value.kind === "Set" || (kind !== "Record" && kind !== "Function") ? undefined : value.domain;
  const formatKey = (key: Value) =>
    kind !== "Record"
      ? formatOneLine(key, depth + 1)
      : isParsedName(String(key))
        ? String(key)
        : undefined;
  const parts: string[] = [];
  let length = 2 * (delimiters.open.length - 1);
  for (let index = 0; index < items.length; index++) {
    const right = formatOneLine(items[index], depth + 1);
    if (right === undefined) return undefined;
    let part = right;
    if (keys !== undefined) {
      const left = formatKey(keys[index]);
      if (left === undefined) return undefined;
      part = `${left}${delimiters.divider} ${right}`;
    }
    parts.push(part);
    length += part.length + (index > 0 ? delimiters.separator.length + 1 : 0);
  }
  const isOneLine = length <= columnWidth - trailerWidth;
  const innerWidth = columnWidth - delimiters.pad.length;
  const innerPad = leftPad + delimiters.pad;
  const ending = delimiters.separator + (isOneLine ? " " : `\n${innerPad}`);
  let text = isOneLine ? delimiters.open.slice(0, -1) : delimiters.open;
  for (let index = 0; index < items.length; index++) {
    const isLast = index === items.length - 1;
    const trailer = isLast ? trailerWidth + delimiters.close.length : delimiters.separator.length;
    if (isOneLine || parts[index].length <= innerWidth - trailer) text += parts[index];
    else if (keys === undefined) {
      text += layOut(items[index], innerWidth, trailer, innerPad, depth + 1);
    } else {
      const left = formatKey(keys[index]) ?? "";
      const pairPad = innerPad + delimiters.dividerPad;
      const keyTrailer = trailerWidth + delimiters.close.length + delimiters.divider.length;
      text +=
        kind === "Record" || left.length + delimiters.divider.length <= innerWidth
          ? left
          : layOut(keys[index], innerWidth, keyTrailer, innerPad, depth + 1);
      text += `${delimiters.divider}\n${pairPad}`;
      text += layOut(
        items[index],
        innerWidth - delimiters.dividerPad.length,
        trailer,
        pairPad,
        depth + 1,
      );
    }
    if (!isLast) text += ending;
  }
  return text + (isOneLine ? delimiters.close.slice(1) : delimiters.close);
};

export const createValueFormatter = () => {
  const parsedVariables = new Set<string>();
  return (value: Value, variable: string) => {
    const text = parsedVariables.has(variable) ? undefined : layOut(value, WIDTH, 0, "", 0);
    if (text !== undefined) return text;
    parsedVariables.add(variable);
    return prettyPrint(formatValue(value));
  };
};
