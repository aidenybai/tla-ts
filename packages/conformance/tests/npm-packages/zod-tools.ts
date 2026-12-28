import { z } from "zod";

const isSplit = (schema: z.ZodType, good: unknown, bad: unknown) =>
  schema.safeParse(good).success && !schema.safeParse(bad).success;

const isRead = (schema: z.ZodType, input: unknown, output: unknown) =>
  JSON.stringify(schema.parse(input)) === JSON.stringify(output);

const small = z.number();
const shape = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("a") }),
  z.object({ kind: z.literal("b") }),
]);
const loop: z.ZodType = z.object({ next: z.lazy(() => loop).optional() });

const isError = (run: () => unknown, kind: new (...args: never[]) => Error) => {
  try {
    run();
  } catch (error) {
    return error instanceof kind;
  }
  return false;
};

const addIssue = (value: number, context: z.RefinementCtx<number>) => {
  if (value <= 1) context.addIssue({ code: "custom", message: "small" });
};

const addIssueTo = (payload: z.core.ParsePayload<number>) => {
  if (payload.value <= 1) {
    payload.issues.push({ code: "custom", message: "small", input: payload.value });
  }
};

const isThrown = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof z.core.$ZodError;
  }
  return false;
};

const day = z.codec(z.string(), z.number(), { decode: Number, encode: String });
const double = z
  .function({ input: [z.number().max(4)], output: z.number() })
  .implement((value) => value * 2);
const issues = new z.ZodError(
  z.object({ list: z.array(z.number()) }).safeParse({ list: [1, "a"] }).error?.issues ?? [],
);
const named = z.string().register(z.globalRegistry, { title: "Name" });
const notes = z.registry<{ size: number }>();
notes.add(named, { size: 1 });

const map = () => "mapped";
const noMap = () => undefined;

const isMapped = () => {
  z.setErrorMap(map);
  const isKnown = z.number().safeParse("a").error?.issues[0].message === "mapped";
  const isMap = z.getErrorMap() === map;
  z.setErrorMap(noMap);
  return isKnown && isMap;
};

const checkChanges = () =>
  isRead(z.pipe(z.string().transform(Number), z.number()), "5", 5) &&
  z.pipe(z.any(), z.any()) instanceof z.ZodPipe &&
  z.transform((input) => [input]) instanceof z.ZodTransform &&
  isRead(
    z.transform((input) => [input]),
    1,
    [1],
  ) &&
  isRead(
    z.preprocess((input) => Number(input), z.number()),
    "5",
    5,
  ) &&
  z.preprocess(String, z.any()) instanceof z.ZodPreprocess &&
  isSplit(z.number().check(z.refine((value: number) => value > 1)), 2, 1) &&
  isSplit(z.number().check(z.superRefine(addIssue)), 2, 1) &&
  isSplit(z.number().check(z.check(addIssueTo)), 2, 1) &&
  isRead(z.stringbool(), "yes", true) &&
  !z.stringbool().safeParse("maybe").success &&
  z.encode(day, 5) === "5" &&
  z.decode(day, "5") === 5 &&
  day instanceof z.ZodCodec &&
  z.safeEncode(day, 5).success &&
  z.safeDecode(day, "5").success &&
  z.decode(z.invertCodec(day), 5) === "5" &&
  double(2) === 4 &&
  isThrown(() => double(9)) &&
  z.function() instanceof z.ZodFunction &&
  z.withParser(z.number(), () => 5).parse(1) === 5 &&
  z.withParser(z.number(), () => z.INVALID).parse(1) === 1 &&
  isError(() => z.compile(loop, { strict: true }), z.ZodCompileUnsupportedError) &&
  isError(
    () =>
      z.compile(
        z.string().refine(async () => true),
        { strict: true },
      ),
    z.ZodCompileAsyncError,
  ) &&
  z.toZod<number>()(small) === small &&
  z.memoizer() === z.memoizer() &&
  z._function === z.function &&
  z.promise(z.any()) instanceof z.ZodPromise &&
  z.file().check(z.mime(["text/plain"])) instanceof z.ZodFile;

const checkParsers = () =>
  z.parse(z.number(), 1) === 1 &&
  isThrown(() => z.parse(z.number(), "a")) &&
  z.safeParse(z.number(), 1).success &&
  !z.safeParse(z.number(), "a").success &&
  z.validate(z.number(), 1) &&
  z.clone(z.number()).parse(1) === 1 &&
  isThrown(() => z.number().parse("a")) &&
  z.compile(z.number()).parse(1) === 1;

const checkIssues = () =>
  issues.issues[0].path.join() === "list,1" &&
  z.prettifyError(issues) ===
    "\u2716 Invalid input: expected number, received string\n  \u2192 at list[1]" &&
  Object.keys(z.flattenError(issues).fieldErrors).join() === "list" &&
  JSON.stringify(z.formatError(issues)).includes("expected number") &&
  JSON.stringify(z.treeifyError(issues)).includes("expected number") &&
  issues instanceof z.ZodError &&
  issues instanceof z.ZodRealError &&
  z.ZodIssueCode.custom === "custom" &&
  isMapped() &&
  z.config().localeError !== undefined;

const checkNotes = () =>
  z.globalRegistry.get(named)?.title === "Name" &&
  notes.get(named)?.size === 1 &&
  !notes.has(z.string()) &&
  z.string().check(z.describe("a")).description === "a" &&
  z
    .string()
    .check(z.meta({ title: "b" }))
    .meta()?.title === "b" &&
  JSON.stringify(z.toJSONSchema(z.object({ a: z.number() }))).includes('"required":["a"]') &&
  isSplit(z.fromJSONSchema({ type: "number" }), 1, "a") &&
  isRead(z.output(day), 5, 5) &&
  isRead(z.input(day), "5", "5") &&
  isSplit(z.any().check(z.minLength(1)), "a", "") &&
  z.TimePrecision.Minute === -1 &&
  Object.keys(z.ZodFirstPartyTypeKind).length === 0 &&
  typeof z.$brand === "symbol" &&
  z.getDiscriminatedOption(shape, "a") === shape.options[0] &&
  String(z.$input) === "Symbol(ZodInput)" &&
  String(z.$output) === "Symbol(ZodOutput)" &&
  z.core.version.major === 4 &&
  typeof z.locales.en === "function" &&
  z.util.isPlainObject({});

let text = "1";
let value = 1;

export const setText = (next: "1" | "2" | "a") => {
  const result = z.safeDecode(day, next);
  if (!result.success) return;
  text = next;
  value = result.data;
};

export const isTextEncoded = () => z.encode(day, value) === text;

let isChangesRight = checkChanges();
let isParsersRight = checkParsers();
let isIssuesRight = checkIssues();
let isNotesRight = checkNotes();

export const readChanges = () => {
  isChangesRight = checkChanges();
};

export const readParsers = () => {
  isParsersRight = checkParsers();
};

export const readIssues = () => {
  isIssuesRight = checkIssues();
};

export const readNotes = () => {
  isNotesRight = checkNotes();
};

export const areChangesRight = () => isChangesRight;

export const areParsersRight = () => isParsersRight;

export const areIssuesRight = () => isIssuesRight;

export const areNotesRight = () => isNotesRight;
