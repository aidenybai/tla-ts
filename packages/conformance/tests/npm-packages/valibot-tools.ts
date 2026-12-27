import {
  _addIssue,
  _cloneDataset,
  _formatCase,
  _getByteCount,
  _getCodePointCount,
  _getGraphemeCount,
  _getLastMetadata,
  _getWordCount,
  _isLuhnAlgo,
  _isSameValueZero,
  _isValidObjectKey,
  _isValueMatch,
  _joinExpects,
  _standardSchema,
  _stringify,
  array,
  assert,
  type BaseIssue,
  deleteGlobalConfig,
  deleteGlobalMessage,
  deleteSchemaMessage,
  deleteSpecificMessage,
  description,
  examples,
  fallback,
  flatten,
  getDefault,
  getDefaults,
  getDescription,
  getDotPath,
  getExamples,
  getFallback,
  getFallbacks,
  getGlobalConfig,
  getGlobalMessage,
  getMetadata,
  getSchemaMessage,
  getSpecificMessage,
  getTitle,
  isOfKind,
  isOfType,
  isValiError,
  metadata,
  number,
  object,
  optional,
  type OutputDataset,
  parser,
  pipe,
  safeParse,
  safeParser,
  setGlobalConfig,
  setGlobalMessage,
  setSchemaMessage,
  setSpecificMessage,
  string,
  summarize,
  title,
  unwrap,
  ValiError,
} from "valibot";

const name = pipe(
  string(),
  title("Name"),
  description("A first name"),
  examples(["Ada"]),
  metadata({ column: "first_name" }),
);
const person = object({ name: fallback(name, "Bob"), age: optional(number(), 7) });

const getError = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return isValiError(error) ? error.message : "other";
  }
  return "none";
};

const checkParsers = () => {
  const known: unknown = "a";
  assert(string(), known);
  const read = parser(number());
  const readSafely = safeParser(number());
  const result = readSafely("a");
  return (
    known.length === 1 &&
    read(1) === 1 &&
    getError(() => read("a")) === 'Invalid type: Expected number but received "a"' &&
    getError(() => assert(string(), 1)) === "Invalid type: Expected string but received 1" &&
    readSafely(1).success &&
    !result.success &&
    result.issues.length === 1 &&
    new ValiError(result.issues ?? []).name === "ValiError"
  );
};

const checkIssues = () => {
  const issues = safeParse(object({ list: array(number()) }), { list: [1, "a"] }).issues;
  const roots = safeParse(number(), "a").issues;
  return (
    issues !== undefined &&
    roots !== undefined &&
    getDotPath(issues[0]) === "list.1" &&
    getDotPath(roots[0]) === null &&
    JSON.stringify(flatten(issues)) ===
      '{"nested":{"list.1":["Invalid type: Expected number but received \\"a\\""]}}' &&
    flatten(roots).root?.length === 1 &&
    summarize(issues) ===
      '\u00d7 Invalid type: Expected number but received "a"\n  \u2192 at list.1'
  );
};

const checkMetadata = () =>
  getTitle(name) === "Name" &&
  getDescription(name) === "A first name" &&
  getExamples(name).join() === "Ada" &&
  getMetadata(name).column === "first_name" &&
  _getLastMetadata(name, "title") === "Name" &&
  getDefault(person.entries.age) === 7 &&
  getDefaults(person).age === 7 &&
  getFallback(person.entries.name) === "Bob" &&
  getFallbacks(person).name === "Bob" &&
  [name, title("Name")].filter((item) => isOfKind("schema", item)).length === 1 &&
  [name, number()].filter((item) => isOfType("string", item)).length === 1 &&
  unwrap(person.entries.age).type === "number";

const createDataset = (): OutputDataset<unknown, BaseIssue<unknown>> => ({ typed: true, value: 1 });

const checkInternals = () => {
  const dataset = createDataset();
  _addIssue(string(), "type", dataset, {});
  const copy = _cloneDataset(dataset);
  return (
    dataset.typed === false &&
    copy.issues !== dataset.issues &&
    copy.issues?.[0].message === "Invalid type: Expected string but received 1" &&
    _formatCase("a b", "-", true, true) === "A-B" &&
    _getByteCount("\u00e9") === 2 &&
    _getCodePointCount("\u{1f600}") === 1 &&
    _getGraphemeCount("e\u0301") === 1 &&
    _getWordCount("en", "a b") === 2 &&
    _isLuhnAlgo("18") &&
    !_isLuhnAlgo("19") &&
    _isSameValueZero(Number.NaN, Number.NaN) &&
    !_isSameValueZero(1, 2) &&
    _isValidObjectKey({ a: 1 }, "a") &&
    !_isValidObjectKey({ a: 1 }, "constructor") &&
    _isValueMatch(1, 1) &&
    !_isValueMatch(1, 2) &&
    _joinExpects(["a", "b", "a"], "|") === "(a | b)" &&
    _stringify("a") === '"a"' &&
    _stringify([]) === "Array" &&
    _standardSchema(string())["~standard"].vendor === "valibot"
  );
};

const getMessage = (lang: string) => safeParse(number(), "a", { lang }).issues?.[0].message;

const checkMessages = () => {
  setGlobalMessage("global", "de");
  const isGlobal = getMessage("de") === "global" && getGlobalMessage("de") === "global";
  setSchemaMessage("schema", "de");
  const isSchema = getMessage("de") === "schema" && getSchemaMessage("de") === "schema";
  setSpecificMessage(number, "specific", "de");
  const isSpecific =
    getMessage("de") === "specific" && getSpecificMessage(number, "de") === "specific";
  deleteSpecificMessage(number, "de");
  deleteSchemaMessage("de");
  deleteGlobalMessage("de");
  return (
    isGlobal &&
    isSchema &&
    isSpecific &&
    getMessage("de") === 'Invalid type: Expected number but received "a"'
  );
};

let isStrict = false;
let issueCount = 2;
let isEveryParserRight = checkParsers();
let isEveryIssueRight = checkIssues();
let isEveryNoteRight = checkMetadata();
let isEveryInternalRight = checkInternals();
let isEveryMessageRight = checkMessages();

export const setStrict = (shouldAbort: boolean) => {
  if (shouldAbort) setGlobalConfig({ abortEarly: true });
  else deleteGlobalConfig();
  isStrict = getGlobalConfig().abortEarly === true;
  issueCount = safeParse(array(number()), ["a", "b"]).issues?.length ?? 0;
};

export const readParsers = () => {
  isEveryParserRight = checkParsers();
};

export const readIssues = () => {
  isEveryIssueRight = checkIssues();
};

export const readMetadata = () => {
  isEveryNoteRight = checkMetadata();
};

export const readInternals = () => {
  isEveryInternalRight = checkInternals();
};

export const readMessages = () => {
  isEveryMessageRight = checkMessages();
};

export const isEveryIssueCounted = () => issueCount === (isStrict ? 1 : 2);

export const areAllParsersRight = () => isEveryParserRight;

export const areAllIssuesRight = () => isEveryIssueRight;

export const areAllNotesRight = () => isEveryNoteRight;

export const areAllInternalsRight = () => isEveryInternalRight;

export const areAllMessagesRight = () => isEveryMessageRight;
