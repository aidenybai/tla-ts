import {
  createClassCastError,
  createModuleArgumentError,
  defineLazyOperator,
  defineOperator,
  getJavaClassName,
  getThunk,
  getValue,
  isOutOfRange,
  overrideWithJava,
} from "./builtins";
import {
  TlaEvaluationError,
  TlaFileError,
  TlaSetBoundError,
  isStackOverflow,
  TlaStackOverflowError,
  TlaUnsupportedError,
} from "./errors";
import type { Builtin, Context } from "./evaluate";
import { decodeJavaUtf8, trimJava } from "./java-string";
import { readJson, type JsonElement } from "./json-reader";
import { getParentDirectory, getSlashPath } from "./paths";
import { isEvalException } from "./tlc/messages";
import { createTlcRecord } from "./tlc/tlcext-operators";
import {
  applyFunction,
  createTuple,
  dropFingerprint,
  formatValue,
  getPrintedPairs,
  isModelValue,
  getSequenceElements,
  isSortedSequenceDomain,
  isTlcEnumerable,
  markTrace,
  rankString,
  toChargedFiniteSet,
  toFiniteFunction,
  toTlcRecord,
  type FunctionValue,
  type TraceMark,
  type Value,
} from "./values";

export interface FileSystem {
  readFile: ((path: string) => Uint8Array | undefined) | undefined;
  writeFile: ((path: string, content: string | Uint8Array) => void) | undefined;
  appendFile: ((path: string, content: string) => void) | undefined;
  makeDirectory: ((path: string) => void) | undefined;
}

export type EvaluateReplaced = (name: string, args: Value[], context: Context | undefined) => Value;

const OPEN_OPTIONS = new Set([
  "READ",
  "WRITE",
  "APPEND",
  "TRUNCATE_EXISTING",
  "CREATE",
  "CREATE_NEW",
  "DELETE_ON_CLOSE",
  "SPARSE",
  "SYNC",
  "DSYNC",
]);

const UTF_8_NAMES = new Set(["utf-8", "utf8", "unicode-1-1-utf-8"]);

const STANDARD_CHARSETS = new Set(["us-ascii", "iso-8859-1", "utf-16", "utf-16be", "utf-16le"]);

export const toRecord = (value: Value) =>
  getJavaClassName(value) === "RecordValue" ? toFiniteFunction(value) : toTlcRecord(value);

export const createValueCastError = (value: Value, javaClass: string) =>
  createClassCastError(
    `tlc2.value.impl.${getJavaClassName(value)}`,
    `tlc2.value.impl.${javaClass}`,
  );

const createUnsupportedError = (value: Value) =>
  new TlaEvaluationError(
    `Cannot convert value: unsupported value type tlc2.value.impl.${getJavaClassName(value)}`,
  );

const toJsonString = (text: string) => {
  const json = JSON.stringify(text);
  return /[\u2028\u2029]/.test(json)
    ? json.replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")
    : json;
};

const toArrayJson = (elements: Value[]) => `[${elements.map(toJson).join(",")}]`;

const getJsonName = (key: Value) => {
  if (typeof key === "string") return key;
  return isModelValue(key) ? key.name : formatValue(key);
};

const toObjectJson = (functionValue: FunctionValue) =>
  `{${getPrintedPairs(functionValue)
    .map((pair) => `${toJsonString(getJsonName(pair[0]))}:${toJson(pair[1])}`)
    .join(",")}}`;

const toQuotedObjectJson = (functionValue: FunctionValue) =>
  `{${getPrintedPairs(functionValue)
    .map((pair) => `${toJsonString(formatValue(pair[0]))}:${toJson(pair[1])}`)
    .join(",")}}`;

const hasSharedJsonName = (keys: readonly Value[]) => {
  let stringCount = 0;
  for (let index = 0; index < keys.length; index++) {
    if (typeof keys[index] === "string") stringCount++;
  }
  if (stringCount === 0 || stringCount === keys.length) return false;
  const names = new Set<Value>();
  for (let index = 0; index < keys.length; index++) {
    if (typeof keys[index] !== "string") names.add(getJsonName(keys[index]));
  }
  for (let index = 0; index < keys.length; index++) {
    if (typeof keys[index] === "string" && names.has(keys[index])) return true;
  }
  return false;
};

const toFunctionJson = (value: Value) => {
  const functionValue = toFiniteFunction(value);
  if (isSortedSequenceDomain(functionValue.domain)) return toArrayJson(functionValue.range);
  // Deviation from TLC: Null and "Null" would overwrite each other as JSON object keys.
  return hasSharedJsonName(functionValue.domain)
    ? toQuotedObjectJson(functionValue)
    : toObjectJson(functionValue);
};

const isFunctionClass = (className: string) =>
  className === "FcnRcdValue" || className === "FcnLambdaValue";

const toJson = (value: Value): string => {
  if (typeof value === "string") return toJsonString(value);
  if (typeof value !== "object") return String(value);
  if (value.kind === "ModelValue") return toJsonString(value.name);
  return getJavaClassName(value) === "RecordValue"
    ? toObjectJson(toFiniteFunction(value))
    : toJsonArray(value);
};

const toJsonArray = (value: Value) => {
  const className = getJavaClassName(value);
  if (className === "TupleValue") return toArrayJson(toFiniteFunction(value).range);
  if (isFunctionClass(className)) return toFunctionJson(value);
  if (isTlcEnumerable(value)) return toArrayJson(toChargedFiniteSet(value).elements);
  throw createUnsupportedError(value);
};

const toNdJsonLine = (element: Value) => `${toJson(element)}\n`;

// TLC opens the file before it converts the value, and closing the writer keeps the lines converted before a failure.
const writeConverted = (
  write: (text: string) => void,
  elements: Value[],
  toText: (element: Value) => string,
  toConversionError = (error: TlaEvaluationError) => error,
) => {
  write("");
  const texts: string[] = [];
  try {
    for (const element of elements) texts.push(toText(element));
  } catch (error) {
    write(texts.join(""));
    throw error instanceof TlaEvaluationError ? toConversionError(error) : error;
  }
  write(texts.join(""));
};

const toJsonObject = (value: Value) => {
  const className = getJavaClassName(value);
  if (className === "RecordValue") return toObjectJson(toFiniteFunction(value));
  if (className === "TupleValue") {
    return `{${toFiniteFunction(value)
      .range.map((element, index) => `"${index}":${toJson(element)}`)
      .join(",")}}`;
  }
  if (isFunctionClass(className)) return toFunctionJson(value);
  throw createUnsupportedError(value);
};

const fromJson = (element: JsonElement): Value => {
  if (element === null) {
    throw new TlaEvaluationError("Cannot convert value: unsupported JSON value null");
  }
  if (typeof element === "boolean") return element;
  if (typeof element === "string") return rankString(element);
  if (Array.isArray(element)) return createTuple(element.map(fromJson));
  if (element instanceof Map) {
    // TLC's Json#getRecordValue builds an unnormalized RecordValue, which prints its fields in the order the JSON object lists them.
    return createTlcRecord(
      [...element].map((member): [string, Value] => [rankString(member[0]), fromJson(member[1])]),
    );
  }
  // Deviation from TLC: CommunityModules' Json class reads 4294967297 and 1.5 as 1, where tla-ts reports the number as TLC's own class does.
  const value = Number(element.literal);
  if (!/^-?\d+$/.test(element.literal) || isOutOfRange(value)) {
    throw new TlaEvaluationError(
      `Cannot convert value: expected a 32-bit integer JSON number, but found ${element.literal}`,
    );
  }
  return value || 0;
};

export const getPath = (value: Value) => {
  if (typeof value !== "string") {
    throw new TlaEvaluationError(
      `Cannot cast tlc2.value.impl.${getJavaClassName(value)} to tlc2.value.impl.StringValue`,
    );
  }
  return value;
};

export const getFlag = (value: Value) => {
  if (typeof value !== "boolean") {
    throw new TlaEvaluationError(
      `Cannot cast tlc2.value.impl.${getJavaClassName(value)} to tlc2.value.impl.BoolValue`,
    );
  }
  return value;
};

const toStringValue = (value: Value) => {
  if (typeof value !== "string") throw createValueCastError(value, "StringValue");
  return value;
};

const getStringOption = (options: Value, field: string) =>
  toStringValue(applyFunction(options, field));

const getFileOptions = (options: Value) => {
  const openOptions = applyFunction(options, "openOptions");
  if (getJavaClassName(openOptions) !== "TupleValue") {
    throw createValueCastError(openOptions, "TupleValue");
  }
  const charset = getStringOption(options, "charset");
  return { charset, names: toFiniteFunction(openOptions).range.map(toStringValue) };
};

const checkCharset = (charset: string, name: string) => {
  if (UTF_8_NAMES.has(charset.toLowerCase())) return;
  if (STANDARD_CHARSETS.has(charset.toLowerCase())) {
    throw new TlaUnsupportedError(`IOUtils!${name} does not support the charset ${charset}`);
  }
  throw new TlaEvaluationError(
    /^[a-zA-Z\d][\w.:+-]*$/.test(charset)
      ? `java.nio.charset.UnsupportedCharsetException: ${charset}`
      : `java.nio.charset.IllegalCharsetNameException: ${charset}`,
  );
};

const LOCATION_SUFFIX = /\nline \d+, col \d+ to line \d+, col \d+ of module \S+$/;

const getJavaExceptionClass = (error: TlaEvaluationError) => {
  if (error instanceof TlaSetBoundError) return "util.WrongInvocationException";
  if (isEvalException(error)) return "tlc2.tool.EvalException";
  if (error.message.startsWith("Cannot convert value:")) return "java.io.IOException";
  if (error.message.startsWith("class tlc2.value.impl.")) return "java.lang.ClassCastException";
  return LOCATION_SUFFIX.test(error.message)
    ? "util.Assert$TLCDetailedRuntimeException"
    : "util.Assert$TLCRuntimeException";
};

const formatJavaException = (error: TlaEvaluationError) =>
  `${getJavaExceptionClass(error)}: ${error.message}`;

export const getNioMessage = (error: TlaFileError) =>
  error.code === "ENOENT" || error.code === "EACCES"
    ? error.path
    : `${error.path}: ${error.reason}`;

export const getNioException = (error: TlaFileError) =>
  `java.nio.file.${error.code === "ENOENT" ? "NoSuchFile" : error.code === "EACCES" ? "AccessDenied" : "FileSystem"}Exception: ${getNioMessage(error)}`;

const openLikeNio = <Result>(open: () => Result) => {
  try {
    return open();
  } catch (error) {
    if (!(error instanceof TlaFileError)) throw error;
    throw new TlaEvaluationError(getNioException(error));
  }
};

// TLC writes over the start of a file that it neither truncates nor appends to.
const openWithOptions = (files: FileSystem, path: string, names: string[]) => {
  const unknown = names.find((name) => !OPEN_OPTIONS.has(name));
  if (unknown !== undefined) {
    throw new TlaEvaluationError(
      `java.lang.IllegalArgumentException: No enum constant java.nio.file.StandardOpenOption.${unknown}`,
    );
  }
  if (names.includes("READ")) {
    throw new TlaEvaluationError("java.lang.IllegalArgumentException: READ not allowed");
  }
  const options = new Set(names.length === 0 ? ["CREATE", "TRUNCATE_EXISTING"] : names);
  if (options.has("APPEND") && options.has("TRUNCATE_EXISTING")) {
    throw new TlaEvaluationError(
      "java.lang.IllegalArgumentException: APPEND + TRUNCATE_EXISTING not allowed",
    );
  }
  if (options.has("DELETE_ON_CLOSE")) {
    throw new TlaUnsupportedError("IOUtils!Serialize does not support DELETE_ON_CLOSE");
  }
  const existing = openLikeNio(() => files.readFile?.(path));
  if (existing === undefined && !options.has("CREATE") && !options.has("CREATE_NEW")) {
    throw new TlaEvaluationError(`java.nio.file.NoSuchFileException: ${path}`);
  }
  if (existing !== undefined && options.has("CREATE_NEW")) {
    throw new TlaEvaluationError(`java.nio.file.FileAlreadyExistsException: ${path}`);
  }
  const kept =
    existing === undefined || options.has("TRUNCATE_EXISTING") ? new Uint8Array() : existing;
  const offset = options.has("APPEND") ? kept.length : 0;
  return (text: string) => {
    const bytes = new TextEncoder().encode(text);
    const content = new Uint8Array(Math.max(kept.length, offset + bytes.length));
    content.set(kept);
    content.set(bytes, offset);
    openLikeNio(() => files.writeFile?.(path, content));
  };
};

export const makeParentDirectory = (files: FileSystem, path: string) => {
  const slashPath = getSlashPath(path);
  if (slashPath.includes("/")) files.makeDirectory?.(getParentDirectory(slashPath));
};

export const readBytes = (files: FileSystem, path: string) => {
  const bytes = files.readFile?.(path);
  if (bytes === undefined) throw new TlaEvaluationError(`${path} (No such file or directory)`);
  return bytes;
};

const readText = (files: FileSystem, path: string) => {
  return decodeJavaUtf8(readBytes(files, path));
};

export const createJsonOperators = (files: FileSystem, javaClass: string): Builtin[] => [
  overrideWithJava(
    defineOperator("ToJson", 1, (args) => rankString(toJson(getValue(args, 0, "ToJson")))),
    `public static tlc2.value.impl.StringValue ${javaClass}.toJson(tlc2.value.IValue) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator("ToJsonArray", 1, (args) =>
      rankString(toJsonArray(getValue(args, 0, "ToJsonArray"))),
    ),
    `public static tlc2.value.impl.StringValue ${javaClass}.toJsonArray(tlc2.value.IValue) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator("ToJsonObject", 1, (args) =>
      rankString(toJsonObject(getValue(args, 0, "ToJsonObject"))),
    ),
    `public static tlc2.value.impl.StringValue ${javaClass}.toJsonObject(tlc2.value.IValue) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator("JsonSerialize", 2, (args) => {
      const path = getPath(getValue(args, 0, "JsonSerialize"));
      const value = getValue(args, 1, "JsonSerialize");
      if (!getSequenceElements(value) && !toRecord(value)) {
        throw createModuleArgumentError("second", "JsonSerialize", "sequence or record", value);
      }
      makeParentDirectory(files, path);
      writeConverted((text) => files.writeFile?.(path, text), [value], toJson);
      return true;
    }),
    `public static synchronized tlc2.value.impl.BoolValue ${javaClass}.serialize(tlc2.value.impl.StringValue,tlc2.value.impl.Value) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator("ndJsonSerialize", 2, (args) => {
      const path = getPath(getValue(args, 0, "ndJsonSerialize"));
      const value = getValue(args, 1, "ndJsonSerialize");
      const elements = getSequenceElements(value);
      if (!elements) {
        throw createModuleArgumentError("second", "ndJsonSerialize", "sequence", value);
      }
      makeParentDirectory(files, path);
      writeConverted((text) => files.writeFile?.(path, text), elements, toNdJsonLine);
      return true;
    }),
    `public static synchronized tlc2.value.impl.BoolValue ${javaClass}.ndSerialize(tlc2.value.impl.StringValue,tlc2.value.impl.Value) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator("JsonDeserialize", 1, (args) =>
      fromJson(readJson(readText(files, getPath(getValue(args, 0, "JsonDeserialize"))))),
    ),
    `public static tlc2.value.IValue ${javaClass}.deserialize(tlc2.value.impl.StringValue) throws java.io.IOException`,
  ),
  overrideWithJava(
    defineOperator("ndJsonDeserialize", 1, (args) =>
      createTuple(
        readText(files, getPath(getValue(args, 0, "ndJsonDeserialize")))
          .split(/\r\n|\r|\n/)
          .map(trimJava)
          .filter((line) => line !== "")
          .map((line) => fromJson(readJson(line))),
      ),
    ),
    `public static tlc2.value.IValue ${javaClass}.ndDeserialize(tlc2.value.impl.StringValue) throws java.io.IOException`,
  ),
];

export const serializeNdJson = (files: FileSystem, args: Value[]) => {
  const third = getThunk(args, 2, "Serialize")();
  const options = toRecord(third);
  if (!options) throw createModuleArgumentError("third", "ndJsonSerialize", "sequence", third);
  if (getStringOption(options, "format") !== "NDJSON") return undefined;
  const payload = getThunk(args, 0, "Serialize")();
  const elements = getSequenceElements(payload);
  if (!elements) throw createModuleArgumentError("first", "Serialize", "sequence", payload);
  const path = getThunk(args, 1, "Serialize")();
  if (typeof path !== "string") {
    throw createModuleArgumentError("second", "ndJsonSerialize", "sequence", path);
  }
  const fileOptions = getFileOptions(options);
  checkCharset(fileOptions.charset, "Serialize");
  writeConverted(
    openWithOptions(files, path, fileOptions.names),
    elements,
    toNdJsonLine,
    (error) => new TlaEvaluationError(formatJavaException(error)),
  );
  return true;
};

const createProcessResult = (exitValue: number, stdout: string, stderr: string) =>
  createTlcRecord([
    ["exitValue", exitValue],
    ["stdout", rankString(stdout)],
    ["stderr", rankString(stderr)],
  ]);

interface TextOperator<Parameters> {
  name: string;
  fileStage: string;
  getOptions: () => Value;
  getParameters: (options: Value) => Parameters;
  run: (parameters: Parameters) => string;
}

const getParameterFailureCause = (error: unknown) => {
  if (isStackOverflow(error) || error instanceof TlaStackOverflowError) {
    return "java.lang.StackOverflowError";
  }
  if (error instanceof TlaEvaluationError) return formatJavaException(error);
  throw error;
};

const swallowParameterFailure = (name: string, error: unknown, mark: TraceMark | undefined) => {
  const cause = getParameterFailureCause(error);
  dropFingerprint(mark);
  return createProcessResult(1, "", `${name} error invalid parameters: ${cause}`);
};

const evaluateText = <Parameters>(operator: TextOperator<Parameters>) => {
  const mark = markTrace();
  let options: Value;
  try {
    options = operator.getOptions();
    if (getJavaClassName(options) !== "RecordValue") {
      throw createValueCastError(options, "RecordValue");
    }
  } catch (error) {
    return swallowParameterFailure(operator.name, error, mark);
  }
  if (getStringOption(options, "format") !== "TXT") return undefined;
  let parameters: Parameters;
  try {
    parameters = operator.getParameters(options);
  } catch (error) {
    return swallowParameterFailure(operator.name, error, mark);
  }
  try {
    return createProcessResult(0, operator.run(parameters), "");
  } catch (error) {
    if (!(error instanceof TlaEvaluationError)) throw error;
    return createProcessResult(
      1,
      "",
      `${operator.name} error ${operator.fileStage}: ${error.message}`,
    );
  }
};

export const serializeText = (files: FileSystem, args: Value[]) =>
  evaluateText({
    name: "Serialize",
    fileStage: "writing to the file",
    getOptions: getThunk(args, 2, "Serialize"),
    getParameters: (options) => ({
      payload: toStringValue(getThunk(args, 0, "Serialize")()),
      path: toStringValue(getThunk(args, 1, "Serialize")()),
      ...getFileOptions(options),
    }),
    run: (parameters) => {
      checkCharset(parameters.charset, "Serialize");
      openWithOptions(files, parameters.path, parameters.names)(parameters.payload);
      return "Finish writing to the file with success!";
    },
  });

const createMalformedInputError = (length: number) =>
  new TlaEvaluationError(`java.nio.charset.MalformedInputException: Input length = ${length}`);

const readLikeNio = (files: FileSystem, path: string) => {
  try {
    return files.readFile?.(path);
  } catch (error) {
    throw error instanceof TlaFileError && error.code === "EISDIR"
      ? new TlaEvaluationError(`java.io.IOException: ${error.reason}`)
      : error;
  }
};

export const deserializeText = (files: FileSystem, args: Value[]) =>
  evaluateText({
    name: "Deserialize",
    fileStage: "reading from the file",
    getOptions: getThunk(args, 1, "Deserialize"),
    getParameters: (options) => ({
      path: toStringValue(getThunk(args, 0, "Deserialize")()),
      charset: getStringOption(options, "charset"),
    }),
    run: (parameters) => {
      checkCharset(parameters.charset, "Deserialize");
      const bytes = openLikeNio(() => readLikeNio(files, parameters.path));
      if (bytes === undefined) {
        throw new TlaEvaluationError(`java.nio.file.NoSuchFileException: ${parameters.path}`);
      }
      return decodeJavaUtf8(bytes, createMalformedInputError);
    },
  });

const TEXT_PARAMETERS =
  "tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel";

export const createDeserializeOperator = (
  evaluate: (args: Value[], context: Context | undefined) => Value,
) =>
  overrideWithJava(
    { ...defineLazyOperator("Deserialize", 2, evaluate), isStateLevel: false },
    `public static synchronized tlc2.value.impl.Value tlc2.overrides.IOUtils.textDeserialize(${TEXT_PARAMETERS})`,
  );

export const createSerializeOperator = (
  javaClass: string,
  evaluate: (args: Value[], context: Context | undefined) => Value,
) =>
  overrideWithJava(
    { ...defineLazyOperator("Serialize", 3, evaluate), isStateLevel: false },
    `public static synchronized tlc2.value.impl.Value ${javaClass}.textSerialize(${TEXT_PARAMETERS})`,
  );

export const createIoUtilsOperators = (
  files: FileSystem,
  evaluateReplaced: EvaluateReplaced,
): Builtin[] => [
  createSerializeOperator(
    "tlc2.module.Json",
    (args, context) => serializeNdJson(files, args) ?? evaluateReplaced("Serialize", args, context),
  ),
];
