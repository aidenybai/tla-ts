import { z } from "zod";

type Kind = "good" | "bad" | "empty";

const isLong = (text: string) => text.length > 1;
const later = <Value>(value: Value) => Promise.resolve(value);

const text = z.string().refine(isLong, "short");
const textLater = z.string().refine((value) => later(isLong(value)), "short");

const PAIRS: readonly {
  schema: z.ZodType;
  schemaLater: z.ZodType;
  inputs: Record<Kind, unknown>;
}[] = [
  { schema: text, schemaLater: textLater, inputs: { good: "ab", bad: "a", empty: undefined } },
  {
    schema: z.array(text),
    schemaLater: z.array(textLater),
    inputs: { good: ["ab", "cd"], bad: ["ab", "c", 1], empty: [] },
  },
  {
    schema: z.object({ name: text, age: z.optional(z.number()) }),
    schemaLater: z.object({ name: textLater, age: z.optional(z.number()) }),
    inputs: { good: { name: "ab", age: 1 }, bad: { name: "a", age: "1" }, empty: {} },
  },
  {
    schema: z.tuple([text], z.number()),
    schemaLater: z.tuple([textLater], z.number()),
    inputs: { good: ["ab", 1], bad: ["a", "b"], empty: [] },
  },
  {
    schema: z.record(z.string(), text),
    schemaLater: z.record(z.string(), textLater),
    inputs: { good: { a: "ab" }, bad: { a: "a", b: 1 }, empty: {} },
  },
  {
    schema: z.map(z.string(), text),
    schemaLater: z.map(z.string(), textLater),
    inputs: { good: new Map([["a", "ab"]]), bad: new Map([["a", "a"]]), empty: new Map() },
  },
  {
    schema: z.set(text),
    schemaLater: z.set(textLater),
    inputs: { good: new Set(["ab"]), bad: new Set(["a"]), empty: new Set() },
  },
  {
    schema: z.union([text, z.number()]),
    schemaLater: z.union([textLater, z.number()]),
    inputs: { good: 1, bad: "a", empty: undefined },
  },
  {
    schema: z.intersection(z.object({ name: text }), z.object({ age: z.number() })),
    schemaLater: z.intersection(z.object({ name: textLater }), z.object({ age: z.number() })),
    inputs: { good: { name: "ab", age: 1 }, bad: { name: "a", age: "1" }, empty: {} },
  },
  {
    schema: z.lazy(() => text),
    schemaLater: z.lazy(() => textLater),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: text.optional(),
    schemaLater: textLater.optional(),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: text.nullable(),
    schemaLater: textLater.nullable(),
    inputs: { good: "ab", bad: "a", empty: null },
  },
  {
    schema: text.default("none"),
    schemaLater: textLater.default("none"),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: text.prefault("none"),
    schemaLater: textLater.prefault("none"),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: text.optional().nonoptional(),
    schemaLater: textLater.optional().nonoptional(),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: z.object({ name: text }).readonly(),
    schemaLater: z.object({ name: textLater }).readonly(),
    inputs: { good: { name: "ab" }, bad: { name: "a" }, empty: {} },
  },
  {
    schema: z.preprocess((value) => (value === undefined ? "none" : value), text),
    schemaLater: z.preprocess((value) => later(value === undefined ? "none" : value), textLater),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: text.transform((value) => value.length).pipe(z.number().max(3)),
    schemaLater: textLater.transform((value) => later(value.length)).pipe(z.number().max(3)),
    inputs: { good: "ab", bad: "abcd", empty: undefined },
  },
  {
    schema: z.string().superRefine((value, context) => {
      if (!isLong(value)) context.addIssue({ code: "custom", message: "raw" });
    }),
    schemaLater: z.string().superRefine(async (value, context) => {
      if (!(await later(isLong(value)))) context.addIssue({ code: "custom", message: "raw" });
    }),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
  {
    schema: z
      .string()
      .refine(isLong, { error: "first", abort: true })
      .refine(() => false, "second"),
    schemaLater: z
      .string()
      .refine(isLong, { error: "first", abort: true })
      .refine(() => later(false), "second"),
    inputs: { good: "a", bad: "ab", empty: undefined },
  },
  {
    schema: z.codec(z.string(), z.number(), {
      decode: (value) => value.length,
      encode: (value) => "a".repeat(value),
    }),
    schemaLater: z.codec(z.string(), z.number(), {
      decode: (value) => later(value.length),
      encode: (value) => later("a".repeat(value)),
    }),
    inputs: { good: "ab", bad: 1, empty: "" },
  },
  {
    schema: text.catch("none"),
    schemaLater: textLater.catch("none"),
    inputs: { good: "ab", bad: "a", empty: undefined },
  },
];

const show = (value: unknown): string => {
  if (value instanceof Map) return `Map${show([...value])}`;
  if (value instanceof Set) return `Set${show([...value])}`;
  if (Array.isArray(value)) return `[${value.map(show).join()}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .map((entry) => `${entry[0]}:${show(entry[1])}`)
      .toSorted()
      .join()}}`;
  }
  return typeof value === "string" ? `"${value}"` : String(value);
};

const showResult = (result: z.ZodSafeParseResult<unknown>) =>
  result.success
    ? show(result.data)
    : result.error.issues
        .map((issue) => `${issue.code} ${issue.message} ${issue.path.join(".")}`)
        .toSorted()
        .join("|");

let goodCount = 0;
let last: Kind | "none" = "none";
let isSameRight = true;
let isToolRight = true;

export const compare = async (kind: Kind) => {
  let isSame = true;
  let count = 0;
  for (const pair of PAIRS) {
    const input = pair.inputs[kind];
    const result = pair.schema.safeParse(input);
    const resultLater = await pair.schemaLater.safeParseAsync(input);
    if (result.success) count += 1;
    if (result.success !== resultLater.success || showResult(result) !== showResult(resultLater)) {
      isSame = false;
    }
  }
  isSameRight = isSame;
  goodCount = count;
  last = kind;
};

export const isAsyncSame = () => isSameRight;

export const isCountKnown = () => goodCount === { none: 0, good: 21, bad: 1, empty: 11 }[last];

const getFailure = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return "none";
  } catch (error) {
    return error instanceof z.core.$ZodError ? error.issues[0].message : "other";
  }
};

const size = z.codec(textLater, z.number().max(3, "big"), {
  decode: (value) => later(value.length),
  encode: (value) => later("a".repeat(value)),
});

const checkDirections = async () => {
  const forms = await Promise.all([
    size.decodeAsync("ab"),
    z.decodeAsync(size, "ab"),
    size.parseAsync("ab"),
    z.parseAsync(size, "ab"),
  ]);
  const texts = await Promise.all([size.encodeAsync(2), z.encodeAsync(size, 2)]);
  return (
    forms.every((form) => form === 2) &&
    texts.every((form) => form === "aa") &&
    (await getFailure(() => size.decodeAsync("a"))) === "short" &&
    (await getFailure(() => size.decodeAsync("abcd"))) === "big" &&
    (await getFailure(() => size.encodeAsync(1))) === "short" &&
    (await getFailure(() => z.encodeAsync(size, 4))) === "big"
  );
};

const checkSafeForms = async () => {
  const results = await Promise.all([
    size.safeDecodeAsync("ab"),
    z.safeDecodeAsync(size, "ab"),
    size.safeEncodeAsync(2),
    z.safeEncodeAsync(size, 2),
    size.spa("ab"),
    z.safeParseAsync(size, "ab"),
    size.safeDecodeAsync("a"),
    size.safeEncodeAsync(4),
  ]);
  return results.map(showResult).join() === '2,2,"aa","aa",2,2,custom short ,too_big big ';
};

const checkSyncUse = () => {
  try {
    textLater.parse("ab");
    return false;
  } catch (error) {
    return error instanceof z.core.$ZodAsyncError;
  }
};

const measure = z
  .function({ input: [textLater], output: z.number().refine((value) => later(value < 3), "long") })
  .implementAsync(async (value) => value.length);

const checkFunction = async () =>
  (await measure("ab")) === 2 &&
  (await getFailure(() => measure("a"))) === "short" &&
  (await getFailure(() => measure("abc"))) === "long";

const promised = z.promise(z.number());

const checkPromise = async () => {
  return (
    (await promised.parseAsync(later(1))) === 1 &&
    (await getFailure(() => promised.parseAsync(later("a")))) ===
      "Invalid input: expected number, received string"
  );
};

export const readTools = async () => {
  isToolRight =
    (await checkDirections()) &&
    (await checkSafeForms()) &&
    checkSyncUse() &&
    (await checkFunction()) &&
    (await checkPromise());
};

export const isToolKept = () => isToolRight;

for (const kind of ["good", "bad", "empty"] as const) {
  for (const pair of PAIRS) {
    pair.schema.safeParse(pair.inputs[kind]);
    void pair.schemaLater.safeParseAsync(pair.inputs[kind]);
  }
}
void checkDirections();
void checkSafeForms();
checkSyncUse();
void checkFunction();
void checkPromise();
