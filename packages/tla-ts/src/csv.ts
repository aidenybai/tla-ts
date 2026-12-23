import { defineOperator, getJavaClassName, getValue, overrideWithJava } from "./builtins";
import { TlaEvaluationError, TlaFileError, TlaModuleError, TlaUnsupportedError } from "./errors";
import type { Builtin } from "./evaluate";
import { formatJavaText } from "./java-format";
import { createValueCastError, getNioMessage, getPath, toRecord, type FileSystem } from "./json";
import { prettyPrint } from "./pretty-print";
import { createTlcRecord } from "./tlc/tlcext-operators";
import {
  createTuple,
  formatValue,
  getPrintedPairs,
  getSequenceElements,
  normalizeDeeply,
  rankString,
  type Value,
} from "./values";

const VALUE = "tlc2.value.impl.Value";
const STRING_VALUE = "tlc2.value.impl.StringValue";

const DELIMITER_TOKEN = /(\|)|\\(t)|\\([^a-zA-Z\d])|([^\\[\](){}*+?^$.|])/uy;

const createDelimiterPattern = (delimiter: string) => {
  let pattern = "";
  DELIMITER_TOKEN.lastIndex = 0;
  for (let index = 0; index < delimiter.length; index = DELIMITER_TOKEN.lastIndex) {
    const token = DELIMITER_TOKEN.exec(delimiter);
    if (!token) {
      throw new TlaUnsupportedError(
        `CSVRead does not support the regular expression ${delimiter} as a delimiter`,
      );
    }
    const character = token[2] === undefined ? (token[3] ?? token[4]) : "\t";
    pattern += token[1] ?? `\\u{${character.codePointAt(0)?.toString(16)}}`;
  }
  return new RegExp(pattern, "gu");
};

const splitLine = (line: string, pattern: RegExp) => {
  const cells: string[] = [];
  let position = 0;
  for (const match of line.matchAll(pattern)) {
    if (match.index === 0 && match[0] === "") continue;
    cells.push(line.slice(position, match.index));
    position = match.index + match[0].length;
  }
  return [...cells, line.slice(position)];
};

const readLines = (
  files: FileSystem,
  path: string,
  createError: (javaClass: string, message: string) => TlaEvaluationError,
) => {
  let bytes: Uint8Array | undefined;
  try {
    bytes = files.readFile?.(path);
  } catch (error) {
    if (!(error instanceof TlaFileError)) throw error;
    throw error.code === "EISDIR"
      ? createError("java.io.IOException", error.reason)
      : new TlaEvaluationError(getNioMessage(error));
  }
  if (bytes === undefined) return [];
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw createError("java.nio.charset.MalformedInputException", "Input length = 1");
  }
  const lines = text.split(/\r\n|\r|\n/);
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
};

const appendLine = (files: FileSystem, path: string, line: string) => {
  try {
    files.appendFile?.(path, `${line}\n`);
  } catch (error) {
    throw error instanceof TlaFileError ? new TlaEvaluationError(getNioMessage(error)) : error;
  }
};

const createArgumentError = (name: string, expected: string, value: Value) =>
  new TlaModuleError(
    `The argument of ${name} should be a ${expected}, but instead it is:\n${prettyPrint(formatValue(value))}`,
  );

const getElements = (value: Value, name: string) => {
  const elements = getSequenceElements(value);
  if (!elements) throw createArgumentError(name, "sequence", value);
  return elements;
};

const getHeaderOption = (value: Value) => {
  if (typeof value !== "boolean") {
    throw new TlaEvaluationError(
      `Cannot cast tlc2.value.impl.${getJavaClassName(value)} to tlc2.value.impl.BoolValue`,
    );
  }
  return value;
};

const getColumnNames = (columns: Value[]) => {
  const names = columns.map((column) => {
    if (typeof column !== "string") throw createValueCastError(column, "StringValue");
    return column;
  });
  const repeated = names.find((name, index) => names.indexOf(name) < index);
  if (repeated !== undefined) {
    throw new TlaEvaluationError(`Field name ${repeated} occurs multiple times in record.`);
  }
  return names;
};

export const createCsvOperators = (files: FileSystem): Builtin[] => [
  overrideWithJava(
    defineOperator("CSVWriteRecord", 4, (args) => {
      const path = getPath(getValue(args, 3, "CSVWriteRecord"));
      const hasHeaders = getHeaderOption(getValue(args, 2, "CSVWriteRecord"));
      const delimiter = getPath(getValue(args, 1, "CSVWriteRecord"));
      const value = getValue(args, 0, "CSVWriteRecord");
      const record = toRecord(value);
      if (!record) throw createArgumentError("CSVWriteRecord", "record", value);
      normalizeDeeply(record);
      const pairs = getPrintedPairs(record);
      if (hasHeaders) appendLine(files, path, pairs.map((pair) => pair[0]).join(delimiter));
      appendLine(files, path, pairs.map((pair) => formatValue(pair[1])).join(delimiter));
      return true;
    }),
    `public static ${VALUE} tlc2.overrides.CSV.writeRecord(${VALUE},${STRING_VALUE},tlc2.value.impl.BoolValue,${STRING_VALUE}) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator("CSVWrite", 3, (args) => {
      const path = getPath(getValue(args, 2, "CSVWrite"));
      const parameter = getValue(args, 1, "CSVWrite");
      const template = getPath(getValue(args, 0, "CSVWrite"));
      const elements = getElements(parameter, "CSVWrite");
      for (const element of elements) normalizeDeeply(element);
      appendLine(
        files,
        path,
        formatJavaText(
          template,
          elements.map((element) => formatValue(element)),
        ),
      );
      return true;
    }),
    `public static ${VALUE} tlc2.overrides.CSV.write(${STRING_VALUE},${VALUE},${STRING_VALUE}) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator("CSVRead", 3, (args) => {
      const path = getPath(getValue(args, 2, "CSVRead"));
      const delimiter = getPath(getValue(args, 1, "CSVRead"));
      const columns = getElements(getValue(args, 0, "CSVRead"), "CSVRead");
      const lines = readLines(
        files,
        path,
        (_javaClass, message) => new TlaEvaluationError(message),
      );
      if (lines.length === 0) return createTuple([]);
      const names = getColumnNames(columns);
      const pattern = createDelimiterPattern(delimiter);
      return createTuple(
        lines.map((line) => {
          // Deviation from TLC: Java's split drops the empty cells that end a row, and TLC crashes when it reads a missing cell, where tla-ts keeps "" for an empty cell and leaves out the field of a missing one.
          const cells = splitLine(line, pattern).slice(0, names.length);
          return createTlcRecord(
            cells.map((cell, index): [string, Value] => [names[index], rankString(cell)]),
          );
        }),
      );
    }),
    `public static ${VALUE} tlc2.overrides.CSV.read(${VALUE},${STRING_VALUE},${STRING_VALUE}) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator(
      "CSVRecords",
      1,
      (args) =>
        readLines(
          files,
          getPath(getValue(args, 0, "CSVRecords")),
          (javaClass, message) => new TlaEvaluationError(`${javaClass}: ${message}`),
        ).length,
    ),
    `public static ${VALUE} tlc2.overrides.CSV.records(${STRING_VALUE}) throws java.io.IOException`,
  ),
];
