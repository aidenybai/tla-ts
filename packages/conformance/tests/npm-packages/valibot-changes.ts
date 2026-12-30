import {
  args,
  array,
  brand,
  filterItems,
  findItem,
  flavor,
  function_,
  type GenericSchema,
  guard,
  mapItems,
  maxValue,
  normalize,
  number,
  parse,
  parseBoolean,
  parseJson,
  pipe,
  rawTransform,
  readonly,
  reduceItems,
  returns,
  safeParse,
  sortItems,
  string,
  stringifyJson,
  toBigint,
  toBoolean,
  toCamelCase,
  toDate,
  toKebabCase,
  toLowerCase,
  toMaxValue,
  toMinValue,
  toNumber,
  toPascalCase,
  toSnakeCase,
  toString,
  toUpperCase,
  transform,
  trim,
  trimEnd,
  trimStart,
  tuple,
  unknown,
  ValiError,
} from "valibot";

const isChanged = (schema: GenericSchema, input: unknown, expected: unknown) => {
  const result = safeParse(schema, input);
  return result.success && JSON.stringify(result.output) === JSON.stringify(expected);
};

const isRefused = (schema: GenericSchema, input: unknown) => {
  const result = safeParse(schema, input);
  return !result.success && result.issues[0].kind === "transformation";
};

const isThrown = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof ValiError;
  }
  return false;
};

const checkTexts = () =>
  isChanged(pipe(string(), toCamelCase()), "first name", "firstName") &&
  isChanged(pipe(string(), toKebabCase()), "firstName", "first-name") &&
  isChanged(pipe(string(), toPascalCase()), "first-name", "FirstName") &&
  isChanged(pipe(string(), toSnakeCase()), "HTTPServer", "http_server") &&
  isChanged(pipe(string(), toLowerCase()), "Ada", "ada") &&
  isChanged(pipe(string(), toUpperCase()), "Ada", "ADA") &&
  isChanged(pipe(string(), trim()), " a ", "a") &&
  isChanged(pipe(string(), trimStart()), " a ", "a ") &&
  isChanged(pipe(string(), trimEnd()), " a ", " a") &&
  isChanged(pipe(string(), normalize()), "e\u0301", "\u00e9");

const checkConversions = () =>
  // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
  isChanged(pipe(string(), parseBoolean()), "Yes", true) &&
  // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
  isChanged(pipe(string(), parseBoolean()), "off", false) &&
  isRefused(pipe(string(), parseBoolean()), "maybe") &&
  isChanged(pipe(string(), parseJson()), '{"a":[1]}', { a: [1] }) &&
  isRefused(pipe(string(), parseJson()), "{") &&
  isChanged(pipe(unknown(), stringifyJson()), { a: 1 }, '{"a":1}') &&
  isRefused(pipe(unknown(), stringifyJson()), undefined) &&
  parse(pipe(string(), toBigint()), "12") === 12n &&
  isRefused(pipe(string(), toBigint()), "a") &&
  // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
  isChanged(pipe(string(), toBoolean()), "", false) &&
  isChanged(pipe(string(), toDate()), "2024-02-29", "2024-02-29T00:00:00.000Z") &&
  isRefused(pipe(string(), toDate()), "a") &&
  isChanged(pipe(string(), toNumber()), "1.5", 1.5) &&
  isRefused(pipe(string(), toNumber()), "a") &&
  isChanged(pipe(number(), toString()), 1, "1") &&
  isChanged(pipe(number(), toMaxValue(3)), 5, 3) &&
  isChanged(pipe(number(), toMinValue(3)), 1, 3);

const checkLists = () =>
  isChanged(
    pipe(
      array(number()),
      filterItems((item) => item > 1),
    ),
    [1, 2, 3],
    [2, 3],
  ) &&
  isChanged(
    pipe(
      array(number()),
      findItem((item) => item > 1),
    ),
    [1, 2, 3],
    2,
  ) &&
  isChanged(
    pipe(
      array(number()),
      mapItems((item) => item + 1),
    ),
    [1, 2],
    [2, 3],
  ) &&
  isChanged(
    pipe(
      array(number()),
      reduceItems((sum, item) => sum + item, 0),
    ),
    [1, 2],
    3,
  ) &&
  isChanged(
    pipe(
      array(number()),
      sortItems((first, second) => second - first),
    ),
    [1, 2],
    [2, 1],
  );

const checkValues = () =>
  isChanged(pipe(string(), brand("Name")), "a", "a") &&
  isChanged(pipe(string(), flavor("Name")), "a", "a") &&
  isChanged(pipe(array(number()), readonly()), [1], [1]) &&
  isChanged(
    pipe(
      string(),
      guard((input): input is "a" => input === "a"),
    ),
    "a",
    "a",
  ) &&
  isRefused(
    pipe(
      string(),
      guard((input): input is "a" => input === "a"),
    ),
    "b",
  ) &&
  isChanged(
    pipe(
      number(),
      transform((input) => input * 2),
    ),
    2,
    4,
  ) &&
  isChanged(
    pipe(
      number(),
      rawTransform((context) => context.dataset.value + 1),
    ),
    2,
    3,
  ) &&
  isRefused(
    pipe(
      number(),
      rawTransform((context) => {
        context.addIssue({ message: "no" });
        return context.NEVER;
      }),
    ),
    2,
  );

const doubleUpToFour = parse(
  pipe(function_(), args(tuple([number()])), returns(pipe(number(), maxValue(4)))),
  (input: number) => input * 2,
);

const checkCalls = () => doubleUpToFour(2) === 4 && isThrown(() => doubleUpToFour(3));

const heading = pipe(string(), trim(), toLowerCase(), toKebabCase());
const level = pipe(string(), toNumber(), toMinValue(1), toMaxValue(3));

let path = "first-page";
let depth = 1;
let isEveryTextRight = checkTexts();
let isEveryConversionRight = checkConversions();
let isEveryItemRight = checkLists();
let isEveryValueRight = checkValues();
let isEveryCallRight = checkCalls();

export const setHeading = (next: " First page " | "Second Page") => {
  path = parse(heading, next);
};

export const setDepth = (next: "0" | "1" | "2" | "9" | "a") => {
  const result = safeParse(level, next);
  if (result.success) depth = result.output;
};

export const readTexts = () => {
  isEveryTextRight = checkTexts();
};

export const readConversions = () => {
  isEveryConversionRight = checkConversions();
};

export const readItems = () => {
  isEveryItemRight = checkLists();
};

export const readValues = () => {
  isEveryValueRight = checkValues();
};

export const readCalls = () => {
  isEveryCallRight = checkCalls();
};

export const isSlugClean = () => path === "first-page" || path === "second-page";

export const isDepthInRange = () => depth >= 1 && depth <= 3;

export const areAllTextsChanged = () => isEveryTextRight;

export const areAllConversionsRight = () => isEveryConversionRight;

export const areAllItemsChanged = () => isEveryItemRight;

export const areAllValuesKept = () => isEveryValueRight;

export const areAllCallsChecked = () => isEveryCallRight;
