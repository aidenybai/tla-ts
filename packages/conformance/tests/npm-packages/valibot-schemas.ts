import {
  any,
  array,
  bigint,
  boolean,
  cache,
  config,
  custom,
  date,
  entriesFromList,
  entriesFromObjects,
  enum_,
  exactOptional,
  fallback,
  function_,
  type GenericSchema,
  instance,
  intersect,
  is,
  keyof,
  lazy,
  literal,
  looseObject,
  looseTuple,
  map,
  message,
  nan,
  never,
  nonNullable,
  nonNullish,
  nonOptional,
  null_,
  nullable,
  nullish,
  number,
  object,
  objectWithRest,
  omit,
  optional,
  parse,
  partial,
  pick,
  picklist,
  promise,
  record,
  required,
  safeParse,
  set,
  strictObject,
  strictTuple,
  string,
  symbol,
  tuple,
  tupleWithRest,
  undefined_,
  undefinedable,
  union,
  unknown,
  variant,
  void_,
} from "valibot";

const SIZES = { small: 1, large: 2 } as const;

class Shelf {
  readonly width = 1;
}

interface Tree {
  next?: Tree | undefined;
}

const isSplit = (schema: GenericSchema, good: unknown, bad: unknown) =>
  is(schema, good) && !is(schema, bad);

const tree: GenericSchema<Tree> = object({ next: optional(lazy(() => tree)) });
const pair = object({ first: number(), second: optional(string()) });

const checkValues = () =>
  is(any(), 1) &&
  is(unknown(), null) &&
  isSplit(bigint(), 1n, 1) &&
  // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
  isSplit(boolean(), false, 0) &&
  isSplit(
    custom((input) => input === "a"),
    "a",
    "b",
  ) &&
  isSplit(date(), new Date(0), new Date(Number.NaN)) &&
  isSplit(function_(), checkForms, {}) &&
  isSplit(instance(Shelf), new Shelf(), { width: 1 }) &&
  isSplit(literal("a"), "a", "b") &&
  isSplit(nan(), Number.NaN, 1) &&
  !is(never(), undefined) &&
  isSplit(null_(), null, undefined) &&
  isSplit(number(), 1, Number.NaN) &&
  isSplit(enum_(SIZES), 2, 3) &&
  isSplit(picklist(["a", "b"]), "b", "c") &&
  isSplit(promise(), Object.create(Promise.prototype), 1) &&
  isSplit(string(), "", 1) &&
  isSplit(symbol(), Symbol.iterator, "a") &&
  isSplit(undefined_(), undefined, null) &&
  isSplit(void_(), undefined, null);

const checkForms = () =>
  isSplit(array(number()), [1], ["a"]) &&
  isSplit(map(string(), number()), new Map([["a", 1]]), new Map([[1, 1]])) &&
  isSplit(record(string(), number()), { a: 1 }, { a: "b" }) &&
  isSplit(set(number()), new Set([1]), new Set(["a"])) &&
  isSplit(tree, { next: { next: {} } }, { next: { next: 1 } }) &&
  isSplit(tuple([number(), string()]), [1, "a"], [1]) &&
  isSplit(strictTuple([number()]), [1], [1, 2]) &&
  isSplit(tupleWithRest([number()], string()), [1, "a"], [1, 2]) &&
  parse(looseTuple([number()]), [1, 2]).length === 2 &&
  parse(tuple([number()]), [1, 2]).length === 1 &&
  isSplit(strictObject({ first: number() }), { first: 1 }, { first: 1, other: 2 }) &&
  isSplit(
    objectWithRest({ first: number() }, string()),
    { first: 1, b: "b" },
    { first: 1, b: 2 },
  ) &&
  "other" in parse(looseObject({ first: number() }), { first: 1, other: 2 }) &&
  !("other" in parse(object({ first: number() }), { first: 1, other: 2 })) &&
  // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
  isSplit(union([number(), string()]), "a", true) &&
  isSplit(
    intersect([object({ a: number() }), object({ b: number() })]),
    { a: 1, b: 2 },
    { a: 1 },
  ) &&
  isSplit(
    variant("kind", [
      object({ kind: literal("a"), size: number() }),
      object({ kind: literal("b"), text: string() }),
    ]),
    { kind: "b", text: "" },
    { kind: "b", size: 1 },
  );

const checkOptions = () =>
  isSplit(nullable(number()), null, undefined) &&
  isSplit(nullish(number()), undefined, "a") &&
  isSplit(optional(number()), undefined, null) &&
  isSplit(undefinedable(number()), undefined, null) &&
  isSplit(object({ a: exactOptional(number()) }), {}, { a: undefined }) &&
  isSplit(nonNullable(nullable(number())), 1, null) &&
  isSplit(nonNullish(nullish(number())), 1, null) &&
  isSplit(nonOptional(optional(number())), 1, undefined) &&
  parse(optional(number(), 7), undefined) === 7 &&
  parse(fallback(number(), 5), "a") === 5 &&
  isSplit(partial(pair), {}, { first: "a" }) &&
  isSplit(required(pair), { first: 1, second: "a" }, { first: 1 }) &&
  isSplit(pick(pair, ["first"]), { first: 1 }, {}) &&
  isSplit(omit(pair, ["first"]), {}, { second: 1 }) &&
  isSplit(keyof(pair), "second", "third") &&
  is(object(entriesFromList(["a", "b"], number())), { a: 1, b: 2 }) &&
  is(object(entriesFromObjects([pair, object({ third: number() })])), { first: 1, third: 3 }) &&
  parse(cache(number()), 3) === 3 &&
  parse(config(number(), { message: "no" }), 3) === 3 &&
  safeParse(message(number(), "no"), "a").issues?.[0].message === "no";

const line = strictObject({
  size: enum_(SIZES),
  count: optional(union([literal(1), literal(2)]), 1),
});

let order = parse(line, { size: 1 });
let isEveryValueRight = checkValues();
let isEveryFormRight = checkForms();
let isEveryOptionRight = checkOptions();

export const setSize = (size: 0 | 1 | 2 | 3) => {
  const next = safeParse(line, { size, count: order.count });
  if (next.success) order = next.output;
};

export const setCount = (count: 0 | 1 | 2 | 3) => {
  const next = safeParse(line, { size: order.size, count });
  if (next.success) order = next.output;
};

export const resetCount = () => {
  order = parse(line, { size: order.size });
};

export const readValues = () => {
  isEveryValueRight = checkValues();
};

export const readForms = () => {
  isEveryFormRight = checkForms();
};

export const readOptions = () => {
  isEveryOptionRight = checkOptions();
};

export const isOrderKept = () => [1, 2].includes(order.size) && [1, 2].includes(order.count);

export const areAllValuesTold = () => isEveryValueRight;

export const areAllFormsTold = () => isEveryFormRight;

export const areAllOptionsTold = () => isEveryOptionRight;
