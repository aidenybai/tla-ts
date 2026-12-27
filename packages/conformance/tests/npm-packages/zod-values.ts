import { z } from "zod";

const isSplit = (schema: z.ZodType, good: unknown, bad: unknown) =>
  schema.safeParse(good).success && !schema.safeParse(bad).success;

const isRead = (schema: z.ZodType, input: unknown, output: unknown) =>
  JSON.stringify(schema.parse(input)) === JSON.stringify(output);

class Shelf {
  width = 1;
}

const pair = z.object({ first: z.number(), second: z.string().optional() });
const shape = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("a"), size: z.number() }),
  z.object({ kind: z.literal("b"), text: z.string() }),
]);
const createTree = () => {
  const tree: z.ZodType = z.object({ next: z.lazy(() => tree).optional() });
  return tree;
};

const checkValues = () =>
  isSplit(z.string(), "", 1) &&
  z.string() instanceof z.ZodString &&
  isSplit(z.number(), 1, "1") &&
  z.number() instanceof z.ZodNumber &&
  isSplit(z.bigint(), 1n, 1) &&
  z.bigint() instanceof z.ZodBigInt &&
  isSplit(z.boolean(), false, 0) &&
  z.boolean() instanceof z.ZodBoolean &&
  isSplit(z.date(), new Date(0), 0) &&
  z.date() instanceof z.ZodDate &&
  isSplit(z.symbol(), Symbol.iterator, "a") &&
  z.symbol() instanceof z.ZodSymbol &&
  isSplit(z.nan(), Number.NaN, 1) &&
  z.nan() instanceof z.ZodNaN &&
  isSplit(z.null(), null, 0) &&
  z.null() instanceof z.ZodNull &&
  isSplit(z.undefined(), undefined, null) &&
  z.undefined() instanceof z.ZodUndefined &&
  isSplit(z.void(), undefined, null) &&
  z.void() instanceof z.ZodVoid &&
  z.any().parse(1) === 1 &&
  z.any() instanceof z.ZodAny &&
  z.unknown().parse(1) === 1 &&
  z.unknown() instanceof z.ZodUnknown &&
  !z.never().safeParse(1).success &&
  z.never() instanceof z.ZodNever &&
  isSplit(z.literal(["a", "b"]), "b", "c") &&
  z.literal("a") instanceof z.ZodLiteral &&
  isSplit(z.enum(["a", "b"]), "a", "c") &&
  z.enum(["a"]) instanceof z.ZodEnum &&
  isSplit(z.nativeEnum({ small: 1 }), 1, 2) &&
  isSplit(z.instanceof(Shelf), new Shelf(), { width: 1 }) &&
  z.instanceof(Shelf) instanceof z.ZodInstanceOf &&
  isSplit(
    z.custom((input) => input === 1),
    1,
    2,
  ) &&
  z.custom() instanceof z.ZodCustom &&
  isSplit(z.json(), { a: [1, null] }, undefined) &&
  isSplit(z.templateLiteral(["a", z.number()]), "a1", "ab") &&
  z.templateLiteral(["a"]) instanceof z.ZodTemplateLiteral;

const checkNumbers = () =>
  isSplit(z.int(), 1, 1.5) &&
  z.int() instanceof z.ZodNumberFormat &&
  isSplit(z.int32(), 1, 2 ** 31) &&
  isSplit(z.uint32(), 1, -1) &&
  isSplit(z.float32(), 1.5, 1e39) &&
  isSplit(z.float64(), 1.5, Infinity) &&
  isSplit(z.int64(), 1n, 2n ** 63n) &&
  z.int64() instanceof z.ZodBigIntFormat &&
  isSplit(z.uint64(), 1n, -1n) &&
  isSplit(z.number().check(z.gt(1)), 2, 1) &&
  isSplit(z.number().check(z.gte(1)), 1, 0) &&
  isSplit(z.number().check(z.lt(1)), 0, 1) &&
  isSplit(z.number().check(z.lte(1)), 1, 2) &&
  isSplit(z.number().check(z.positive()), 1, 0) &&
  isSplit(z.number().check(z.negative()), -1, 0) &&
  isSplit(z.number().check(z.nonnegative()), 0, -1) &&
  isSplit(z.number().check(z.nonpositive()), 0, 1) &&
  isSplit(z.number().check(z.multipleOf(3)), 6, 7) &&
  isRead(z.coerce.number(), "5", 5) &&
  isRead(z.coerce.string(), 5, "5") &&
  isRead(z.coerce.boolean(), "", false) &&
  z.coerce.bigint().parse("5") === 5n &&
  isRead(z.coerce.date(), 0, new Date(0));

const checkContainers = () =>
  isSplit(z.array(z.number()), [1], ["a"]) &&
  z.array(z.any()) instanceof z.ZodArray &&
  isSplit(z.tuple([z.number(), z.string()]), [1, "a"], [1]) &&
  z.tuple([z.any()]) instanceof z.ZodTuple &&
  isSplit(z.map(z.string(), z.number()), new Map([["a", 1]]), new Map([[1, 1]])) &&
  z.map(z.any(), z.any()) instanceof z.ZodMap &&
  isSplit(z.set(z.number()), new Set([1]), new Set(["a"])) &&
  z.set(z.any()) instanceof z.ZodSet &&
  isSplit(z.set(z.number()).check(z.size(1)), new Set([1]), new Set()) &&
  isSplit(z.set(z.number()).check(z.minSize(1)), new Set([1]), new Set()) &&
  isSplit(z.set(z.number()).check(z.maxSize(1)), new Set([1]), new Set([1, 2])) &&
  isSplit(z.record(z.string(), z.number()), { a: 1 }, { a: "b" }) &&
  z.record(z.string(), z.any()) instanceof z.ZodRecord &&
  isSplit(z.partialRecord(z.enum(["a", "b"]), z.number()), { a: 1 }, { c: 1 }) &&
  isRead(z.looseRecord(z.string().regex(/^a/), z.number()), { a: 1, b: "c" }, { a: 1, b: "c" }) &&
  isSplit(pair, { first: 1 }, { first: "a" }) &&
  pair instanceof z.ZodObject &&
  isRead(pair, { first: 1, other: 2 }, { first: 1 }) &&
  isRead(z.looseObject({ first: z.number() }), { first: 1, other: 2 }, { first: 1, other: 2 }) &&
  isSplit(z.strictObject({ first: z.number() }), { first: 1 }, { first: 1, other: 2 }) &&
  isSplit(z.deepPartial(z.object({ in: pair })), { in: {} }, { in: { first: "a" } }) &&
  z.keyof(pair).safeParse("second").success &&
  isSplit(pair.check(z.property("first", z.literal(1))), { first: 1 }, { first: 2 }) &&
  isSplit(createTree(), { next: { next: {} } }, { next: { next: 1 } }) &&
  z.lazy(createTree) instanceof z.ZodLazy;

const checkChoices = () =>
  isSplit(z.union([z.number(), z.string()]), "a", true) &&
  z.union([z.any()]) instanceof z.ZodUnion &&
  isSplit(
    z.xor([z.object({ a: z.number() }), z.object({ b: z.number() })]),
    { a: 1 },
    { a: 1, b: 2 },
  ) &&
  z.xor([z.any()]) instanceof z.ZodXor &&
  isSplit(shape, { kind: "b", text: "" }, { kind: "b", size: 1 }) &&
  shape instanceof z.ZodDiscriminatedUnion &&
  isSplit(
    z.intersection(z.object({ a: z.number() }), z.object({ b: z.number() })),
    { a: 1, b: 2 },
    { a: 1 },
  ) &&
  z.intersection(z.any(), z.any()) instanceof z.ZodIntersection &&
  isSplit(z.optional(z.number()), undefined, null) &&
  z.optional(z.any()) instanceof z.ZodOptional &&
  isSplit(z.nullable(z.number()), null, undefined) &&
  z.nullable(z.any()) instanceof z.ZodNullable &&
  isSplit(z.nullish(z.number()), null, "a") &&
  isSplit(z.nonoptional(z.optional(z.number())), 1, undefined) &&
  z.nonoptional(z.any()) instanceof z.ZodNonOptional &&
  isSplit(z.object({ a: z.exactOptional(z.number()) }), {}, { a: undefined }) &&
  z.exactOptional(z.any()) instanceof z.ZodExactOptional &&
  isRead(z._default(z.number(), 7), undefined, 7) &&
  z._default(z.number(), 7) instanceof z.ZodDefault &&
  isRead(z.prefault(z.string().trim(), " a "), undefined, "a") &&
  z.prefault(z.string(), "") instanceof z.ZodPrefault &&
  isRead(z.catch(z.number(), 5), "a", 5) &&
  z.catch(z.number(), 5) instanceof z.ZodCatch &&
  isRead(z.success(z.number()), 1, true) &&
  z.success(z.any()) instanceof z.ZodSuccess &&
  Object.isFrozen(z.readonly(pair).parse({ first: 1 })) &&
  z.readonly(pair) instanceof z.ZodReadonly;

const order = z.strictObject({ size: z.enum(["small", "large"]), count: z.int().min(1).max(3) });

const first = { size: "small", count: 1 };
let size = isSplit(order, first, { size: "huge", count: 9 }) ? first.size : "";
let count = 1;

export const setOrder = (nextSize: "small" | "large" | "huge", nextCount: 0 | 1 | 2 | 3 | 4) => {
  const next = order.safeParse({ size: nextSize, count: nextCount });
  if (!next.success) return;
  size = next.data.size;
  count = next.data.count;
};

export const isOrderKept = () => order.safeParse({ size, count }).success;

let isValuesRight = checkValues();
let isNumbersRight = checkNumbers();
let isContainersRight = checkContainers();
let isChoicesRight = checkChoices();

export const readValues = () => {
  isValuesRight = checkValues();
};

export const readNumbers = () => {
  isNumbersRight = checkNumbers();
};

export const readContainers = () => {
  isContainersRight = checkContainers();
};

export const readChoices = () => {
  isChoicesRight = checkChoices();
};

export const areValuesRight = () => isValuesRight;

export const areNumbersRight = () => isNumbersRight;

export const areContainersRight = () => isContainersRight;

export const areChoicesRight = () => isChoicesRight;
