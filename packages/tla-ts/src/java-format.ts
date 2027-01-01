import { TlaEvaluationError } from "./errors";
import { getJavaHashCode } from "./java-hash";
import { parseJavaInt } from "./java-string";

interface FormatSpecifier {
  text: string;
  index: number | "previous" | undefined;
  flags: string;
  width: number | undefined;
  precision: number | undefined;
  conversion: string;
  isDate: boolean;
  isUpperCase: boolean;
}

const SPECIFIER = /%(?:(\d+)\$)?([-#+ 0,(<]*)([1-9]\d*)?(?:\.(\d+))?([tT])?([a-zA-Z%])/y;

const CONVERSIONS = new Set("bBhHsScCdoxXeEfgGaA%n");

const DATE_CONVERSIONS = new Set("HIklMNLQpsSTzZaAbBCdehjmyYrRcDF");

const FLAGS = "-#+ 0,(<";

const REJECTED_NUMBER_FLAGS = new Map([
  ["d", "#"],
  ["o", ","],
  ["x", ","],
  ["e", ","],
  ["g", "#"],
  ["a", ",("],
]);

const parseFormatNumber = (digits: string | undefined) => {
  if (digits === undefined) return undefined;
  const value = parseJavaInt(digits);
  if (value === undefined) throw new TlaEvaluationError("-2147483648");
  return value;
};

const parseIndex = (digits: string | undefined, flags: string): FormatSpecifier["index"] => {
  const index = digits === undefined ? undefined : parseJavaInt(digits);
  if (digits !== undefined && index === undefined) {
    throw new TlaEvaluationError("Format argument index: (not representable as int)");
  }
  if (index === 0) throw new TlaEvaluationError("Illegal format argument index = 0");
  return flags.includes("<") ? "previous" : index;
};

const checkFlags = (specifier: FormatSpecifier, rejected: string) => {
  const found = [...specifier.flags].filter((flag) => rejected.includes(flag)).join("");
  if (found !== "") {
    throw new TlaEvaluationError(`Conversion = ${specifier.conversion}, Flags = ${found}`);
  }
};

const checkWidth = (specifier: FormatSpecifier, paddingFlags: string) => {
  const isPadded = [...paddingFlags].some((flag) => specifier.flags.includes(flag));
  if (isPadded && specifier.width === undefined) throw new TlaEvaluationError(specifier.text);
};

const checkPrecision = (specifier: FormatSpecifier) => {
  if (specifier.precision !== undefined) {
    throw new TlaEvaluationError(String(specifier.precision));
  }
};

const createFlagsError = (specifier: FormatSpecifier) =>
  new TlaEvaluationError(
    `Flags = '${specifier.isUpperCase ? specifier.flags.replace(/^-?/, "$&^") : specifier.flags}'`,
  );

const checkSpecifier = (specifier: FormatSpecifier) => {
  const conversion = specifier.conversion;
  const flags = specifier.flags;
  if (specifier.isDate) {
    checkPrecision(specifier);
    if (!DATE_CONVERSIONS.has(conversion)) {
      throw new TlaEvaluationError(`Conversion = 't${conversion}'`);
    }
    checkFlags(specifier, "#+ 0,(");
    checkWidth(specifier, "-");
    return;
  }
  if ("bhs".includes(conversion)) {
    if (conversion !== "s") checkFlags(specifier, "#");
    checkWidth(specifier, "-");
    checkFlags(specifier, "+ 0,(");
    return;
  }
  if (conversion === "c") {
    checkPrecision(specifier);
    checkFlags(specifier, "#+ 0,(");
    checkWidth(specifier, "-");
    return;
  }
  if (conversion === "%") {
    checkPrecision(specifier);
    if (flags !== "" && flags !== "-") throw createFlagsError(specifier);
    checkWidth(specifier, "-");
    return;
  }
  if (conversion === "n") {
    checkPrecision(specifier);
    if (specifier.width !== undefined) throw new TlaEvaluationError(String(specifier.width));
    if (flags !== "") throw createFlagsError(specifier);
    return;
  }
  checkWidth(specifier, "-0");
  if (
    (flags.includes("+") && flags.includes(" ")) ||
    (flags.includes("-") && flags.includes("0"))
  ) {
    throw createFlagsError(specifier);
  }
  if ("dox".includes(conversion)) checkPrecision(specifier);
  checkFlags(specifier, REJECTED_NUMBER_FLAGS.get(conversion) ?? "");
};

const parseSpecifier = (match: RegExpExecArray): FormatSpecifier => {
  const written = match[2];
  const index = parseIndex(match[1], written);
  const repeated = [...written].find((flag, position) => written.indexOf(flag) < position);
  if (repeated !== undefined) throw new TlaEvaluationError(`Flags = '${repeated}'`);
  const flags = [...FLAGS].filter((flag) => written.includes(flag)).join("");
  const width = parseFormatNumber(match[3]);
  const precision = parseFormatNumber(match[4]);
  const isDate = match[5] !== undefined;
  if (!isDate && !CONVERSIONS.has(match[6])) {
    throw new TlaEvaluationError(`Conversion = '${match[6]}'`);
  }
  const conversion = isDate ? match[6] : match[6].toLowerCase();
  const specifier = {
    text: `%${flags}${typeof index === "number" && match[6] !== "%" ? `${index}$` : ""}${width ?? ""}${precision === undefined ? "" : `.${precision}`}${match[5] ?? ""}${match[6]}`,
    index,
    flags,
    width,
    precision,
    conversion,
    isDate,
    isUpperCase: conversion !== match[6],
  };
  checkSpecifier(specifier);
  return specifier;
};

const parseTemplate = (template: string) => {
  const parts: (string | FormatSpecifier)[] = [];
  let position = 0;
  while (position < template.length) {
    const start = template.indexOf("%", position);
    if (start < 0) {
      parts.push(template.slice(position));
      break;
    }
    parts.push(template.slice(position, start));
    SPECIFIER.lastIndex = start;
    const match = SPECIFIER.exec(template);
    if (!match) {
      throw new TlaEvaluationError(`Conversion = '${template[start + 1] ?? "%"}'`);
    }
    parts.push(parseSpecifier(match));
    position = SPECIFIER.lastIndex;
  }
  return parts;
};

const convertText = (specifier: FormatSpecifier, text: string) => {
  if (!specifier.isDate) {
    if (specifier.conversion === "b") return "true";
    if (specifier.conversion === "h") return (getJavaHashCode(text) >>> 0).toString(16);
    if (specifier.conversion === "s") {
      checkFlags(specifier, "#");
      return text;
    }
  }
  throw new TlaEvaluationError(`${specifier.conversion} != java.lang.String`);
};

const justify = (specifier: FormatSpecifier, text: string) => {
  const width = specifier.width ?? 0;
  return specifier.flags.includes("-") ? text.padEnd(width) : text.padStart(width);
};

export const formatJavaText = (template: string, args: string[]) => {
  let result = "";
  let ordinary = 0;
  let last: number | undefined;
  for (const part of parseTemplate(template)) {
    if (typeof part === "string") {
      result += part;
      continue;
    }
    if (part.conversion === "n" && !part.isDate) {
      result += "\n";
      continue;
    }
    if (part.conversion === "%") {
      result += justify(part, "%");
      continue;
    }
    if (part.index === undefined) last = ordinary++;
    else if (part.index !== "previous") last = part.index - 1;
    if (last === undefined || last >= args.length) {
      throw new TlaEvaluationError(`Format specifier '${part.text}'`);
    }
    const text = convertText(part, args[last]).slice(0, part.precision);
    result += justify(part, part.isUpperCase ? text.toUpperCase() : text);
  }
  return result;
};
