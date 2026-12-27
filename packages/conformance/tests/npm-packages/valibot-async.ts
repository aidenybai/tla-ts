import {
  argsAsync,
  array,
  arrayAsync,
  awaitAsync,
  type BaseIssue,
  cacheAsync,
  check,
  checkAsync,
  checkItems,
  checkItemsAsync,
  custom,
  customAsync,
  exactOptional,
  exactOptionalAsync,
  fallback,
  fallbackAsync,
  forward,
  forwardAsync,
  function_,
  type GenericSchema,
  type GenericSchemaAsync,
  getDefaultsAsync,
  getDotPath,
  getFallbacksAsync,
  intersect,
  intersectAsync,
  lazy,
  lazyAsync,
  literal,
  looseObject,
  looseObjectAsync,
  looseTuple,
  looseTupleAsync,
  map,
  mapAsync,
  nonNullable,
  nonNullableAsync,
  nonNullish,
  nonNullishAsync,
  nonOptional,
  nonOptionalAsync,
  nullable,
  nullableAsync,
  nullish,
  nullishAsync,
  number,
  object,
  objectAsync,
  objectWithRest,
  objectWithRestAsync,
  optional,
  optionalAsync,
  parse,
  parseAsync,
  parserAsync,
  partial,
  partialAsync,
  partialCheck,
  partialCheckAsync,
  pipe,
  pipeAsync,
  promise,
  rawCheck,
  rawCheckAsync,
  rawTransform,
  rawTransformAsync,
  record,
  recordAsync,
  required,
  requiredAsync,
  returnsAsync,
  safeParse,
  safeParseAsync,
  safeParserAsync,
  set,
  setAsync,
  strictObject,
  strictObjectAsync,
  strictTuple,
  strictTupleAsync,
  string,
  transform,
  transformAsync,
  tuple,
  tupleAsync,
  tupleWithRest,
  tupleWithRestAsync,
  undefinedable,
  undefinedableAsync,
  union,
  unionAsync,
  ValiError,
  variant,
  variantAsync,
} from "valibot";

type Kind = "good" | "bad" | "empty";

const later = <Value>(value: Value) => Promise.resolve(value);

const isLong = (text: string) => text.length > 1;

const text = pipe(string(), check(isLong, "short"));
const textLater = pipeAsync(
  string(),
  checkAsync((value) => later(isLong(value)), "short"),
);

const PAIRS: readonly {
  schema: GenericSchema;
  schemaLater: GenericSchemaAsync;
  inputs: Record<Kind, unknown>;
}[] = [
  { schema: text, schemaLater: textLater, inputs: { good: "ab", bad: "a", empty: undefined } },
  {
    schema: array(text),
    schemaLater: arrayAsync(textLater),
    inputs: { good: ["ab", "cd"], bad: ["ab", "c", 1], empty: [] },
  },
  {
    schema: object({ name: text }),
    schemaLater: objectAsync({ name: textLater }),
    inputs: { good: { name: "ab", age: 1 }, bad: { name: "a" }, empty: {} },
  },
  {
    schema: looseObject({ name: text }),
    schemaLater: looseObjectAsync({ name: textLater }),
    inputs: { good: { name: "ab", age: 1 }, bad: { name: 1 }, empty: {} },
  },
  {
    schema: strictObject({ name: text }),
    schemaLater: strictObjectAsync({ name: textLater }),
    inputs: { good: { name: "ab" }, bad: { name: "ab", age: 1 }, empty: {} },
  },
  {
    schema: objectWithRest({ name: text }, number()),
    schemaLater: objectWithRestAsync({ name: textLater }, number()),
    inputs: { good: { name: "ab", age: 1 }, bad: { name: "ab", age: "1" }, empty: {} },
  },
  {
    schema: tuple([text, number()]),
    schemaLater: tupleAsync([textLater, number()]),
    inputs: { good: ["ab", 1, 2], bad: ["a", "b"], empty: [] },
  },
  {
    schema: looseTuple([text]),
    schemaLater: looseTupleAsync([textLater]),
    inputs: { good: ["ab", 1], bad: ["a", 1], empty: [] },
  },
  {
    schema: strictTuple([text]),
    schemaLater: strictTupleAsync([textLater]),
    inputs: { good: ["ab"], bad: ["ab", 1], empty: [] },
  },
  {
    schema: tupleWithRest([text], number()),
    schemaLater: tupleWithRestAsync([textLater], number()),
    inputs: { good: ["ab", 1, 2], bad: ["ab", "c"], empty: [] },
  },
  {
    schema: record(text, number()),
    schemaLater: recordAsync(textLater, number()),
    inputs: { good: { ab: 1 }, bad: { a: 1, cd: "2" }, empty: {} },
  },
  {
    schema: map(text, number()),
    schemaLater: mapAsync(textLater, number()),
    inputs: { good: new Map([["ab", 1]]), bad: new Map([["a", "1"]]), empty: new Map() },
  },
  {
    schema: set(text),
    schemaLater: setAsync(textLater),
    inputs: { good: new Set(["ab"]), bad: new Set(["a"]), empty: new Set() },
  },
  {
    schema: union([text, number()]),
    schemaLater: unionAsync([textLater, number()]),
    inputs: { good: 1, bad: "a", empty: undefined },
  },
  {
    schema: variant("kind", [
      object({ kind: literal("text"), value: text }),
      object({ kind: literal("size"), value: number() }),
    ]),
    schemaLater: variantAsync("kind", [
      objectAsync({ kind: literal("text"), value: textLater }),
      object({ kind: literal("size"), value: number() }),
    ]),
    inputs: { good: { kind: "text", value: "ab" }, bad: { kind: "text", value: "a" }, empty: {} },
  },
  {
    schema: intersect([object({ name: text }), object({ age: number() })]),
    schemaLater: intersectAsync([objectAsync({ name: textLater }), object({ age: number() })]),
    inputs: { good: { name: "ab", age: 1 }, bad: { name: "a", age: "1" }, empty: {} },
  },
  {
    schema: lazy(() => text),
    schemaLater: lazyAsync(() => later(textLater)),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: custom<string>((value) => value === "ab"),
    schemaLater: customAsync<string>((value) => later(value === "ab")),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: optional(text, "none"),
    schemaLater: optionalAsync(textLater, () => later("none")),
    inputs: { good: "ab", bad: null, empty: undefined },
  },
  {
    schema: nullable(text, "none"),
    schemaLater: nullableAsync(textLater, () => later("none")),
    inputs: { good: "ab", bad: undefined, empty: null },
  },
  {
    schema: nullish(text, "none"),
    schemaLater: nullishAsync(textLater, () => later("none")),
    inputs: { good: "ab", bad: "a", empty: null },
  },
  {
    schema: undefinedable(text, "none"),
    schemaLater: undefinedableAsync(textLater, () => later("none")),
    inputs: { good: "ab", bad: null, empty: undefined },
  },
  {
    schema: object({ name: exactOptional(text) }),
    schemaLater: objectAsync({ name: exactOptionalAsync(textLater) }),
    inputs: { good: { name: "ab" }, bad: { name: undefined }, empty: {} },
  },
  {
    schema: nonOptional(optional(text)),
    schemaLater: nonOptionalAsync(optionalAsync(textLater)),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: nonNullable(nullable(text)),
    schemaLater: nonNullableAsync(nullableAsync(textLater)),
    inputs: { good: "ab", bad: "a", empty: null },
  },
  {
    schema: nonNullish(nullish(text)),
    schemaLater: nonNullishAsync(nullishAsync(textLater)),
    inputs: { good: "ab", bad: "a", empty: null },
  },
  {
    schema: fallback(text, "none"),
    schemaLater: fallbackAsync(textLater, () => later("none")),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: partial(object({ name: text, age: number() })),
    schemaLater: partialAsync(objectAsync({ name: textLater, age: number() })),
    inputs: { good: { name: "ab" }, bad: { name: "a" }, empty: {} },
  },
  {
    schema: required(object({ name: optional(text) }), "missing"),
    schemaLater: requiredAsync(objectAsync({ name: optionalAsync(textLater) }), "missing"),
    inputs: { good: { name: "ab" }, bad: { name: undefined }, empty: {} },
  },
  {
    schema: pipe(array(string()), checkItems(isLong, "short item")),
    schemaLater: pipeAsync(
      array(string()),
      checkItemsAsync((item) => later(isLong(item)), "short item"),
    ),
    inputs: { good: ["ab"], bad: ["a", "bc", "d"], empty: [] },
  },
  {
    schema: pipe(
      object({ left: string(), right: string() }),
      forward(
        partialCheck([["left"], ["right"]], (input) => input.left === input.right, "differs"),
        ["right"],
      ),
    ),
    schemaLater: pipeAsync(
      object({ left: string(), right: string() }),
      forwardAsync(
        partialCheckAsync(
          [["left"], ["right"]],
          (input) => later(input.left === input.right),
          "differs",
        ),
        ["right"],
      ),
    ),
    inputs: { good: { left: "a", right: "a" }, bad: { left: "a", right: "b" }, empty: {} },
  },
  {
    schema: pipe(
      string(),
      rawCheck((context) => {
        if (context.dataset.typed && !isLong(context.dataset.value)) {
          context.addIssue({ message: "raw" });
        }
      }),
      rawTransform((context) => {
        if (context.dataset.value === "never") context.addIssue({ message: "never" });
        return context.dataset.value.length;
      }),
      transform((length) => length * 2),
    ),
    schemaLater: pipeAsync(
      string(),
      rawCheckAsync(async (context) => {
        await later(undefined);
        if (context.dataset.typed && !isLong(context.dataset.value)) {
          context.addIssue({ message: "raw" });
        }
      }),
      rawTransformAsync(async (context) => {
        await later(undefined);
        if (context.dataset.value === "never") context.addIssue({ message: "never" });
        return context.dataset.value.length;
      }),
      transformAsync((length) => later(length * 2)),
    ),
    inputs: { good: "abc", bad: "a", empty: "never" },
  },
];

const FALLBACKS = 1;

const show = (value: unknown): string => {
  if (value instanceof Map) return `Map${show([...value])}`;
  if (value instanceof Set) return `Set${show([...value])}`;
  if (Array.isArray(value)) return `[${value.map(show).join()}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .map((entry) => `${entry[0]}:${show(entry[1])}`)
      .join()}}`;
  }
  return typeof value === "string" ? `"${value}"` : String(value);
};

const showResult = (result: {
  success: boolean;
  typed: boolean;
  output: unknown;
  issues?: readonly BaseIssue<unknown>[];
}) =>
  `${result.success} ${result.typed} ${show(result.output)} ${(result.issues ?? [])
    .map((issue) => `${issue.type} ${issue.message} ${getDotPath(issue)}`)
    .join("|")}`;

let last: { kind: Kind | "none"; goodCount: number } = { kind: "none", goodCount: 0 };
let isSameRight = true;
let isToolRight = true;

export const compare = async (kind: Kind) => {
  let isSame = true;
  let goodCount = 0;
  for (const pair of PAIRS) {
    const input = pair.inputs[kind];
    const result = safeParse(pair.schema, input);
    const resultLater = await safeParseAsync(pair.schemaLater, input);
    if (result.success) goodCount += 1;
    if (showResult(result) !== showResult(resultLater)) isSame = false;
  }
  isSameRight = isSame;
  last = { kind, goodCount };
};

export const isAsyncSame = () => isSameRight;

export const isEveryGoodAccepted = () => last.kind !== "good" || last.goodCount === PAIRS.length;

export const isEveryBadRefused = () => last.kind !== "bad" || last.goodCount === FALLBACKS;

const getFailure = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return "none";
  } catch (error) {
    return error instanceof ValiError ? error.message : "other";
  }
};

const checkParsers = async () => {
  const read = parserAsync(textLater);
  const readSafely = safeParserAsync(textLater);
  return (
    (await parseAsync(textLater, "ab")) === "ab" &&
    (await read("ab")) === "ab" &&
    (await readSafely("ab")).success &&
    !(await readSafely("a")).success &&
    (await getFailure(() => read("a"))) === "short" &&
    (await getFailure(() => parseAsync(textLater, "a"))) === "short"
  );
};

const checkFunctions = async () => {
  const schema = pipe(
    function_(),
    argsAsync(tupleAsync([textLater])),
    returnsAsync(
      pipeAsync(
        number(),
        checkAsync((value) => later(value < 3), "long"),
      ),
    ),
  );
  const measure = parse(schema, (value: string) => value.length);
  return (
    (await measure("ab")) === 2 &&
    (await getFailure(() => measure("a"))) === "short" &&
    (await getFailure(() => measure("abc"))) === "long"
  );
};

const checkAwait = async () => {
  const schema = pipeAsync(promise(), awaitAsync(), string());
  return (
    (await parseAsync(schema, later("ab"))) === "ab" &&
    !(await safeParseAsync(schema, later(1))).success
  );
};

const checkCache = async () => {
  let count = 0;
  const schema = cacheAsync(
    pipeAsync(
      string(),
      checkAsync((value) => {
        count += 1;
        return later(isLong(value));
      }),
    ),
  );
  const results = await Promise.all([safeParseAsync(schema, "ab"), safeParseAsync(schema, "ab")]);
  await safeParseAsync(schema, "ab");
  await safeParseAsync(schema, "a");
  return count === 2 && results.every((result) => result.success);
};

const checkDefaults = async () => {
  const schema = objectAsync({
    name: optionalAsync(textLater, () => later("none")),
    size: fallbackAsync(pipeAsync(number()), () => later(1)),
  });
  return (
    show(await getDefaultsAsync(schema)) === '{name:"none",size:undefined}' &&
    show(await getFallbacksAsync(schema)) === "{name:undefined,size:1}"
  );
};

export const readTools = async () => {
  isToolRight =
    (await checkParsers()) &&
    (await checkFunctions()) &&
    (await checkAwait()) &&
    (await checkCache()) &&
    (await checkDefaults());
};

export const isToolKept = () => isToolRight;
