import {
  array,
  check,
  fallback,
  flatten,
  forward,
  getDotPath,
  gtValue,
  integer,
  is,
  literal,
  ltValue,
  mapItems,
  minValue,
  number,
  object,
  optional,
  parse,
  partialCheck,
  picklist,
  pipe,
  rawCheck,
  reduceItems,
  safeParse,
  strictObject,
  transform,
  tuple,
  union,
  variant,
} from "valibot";

const Count = pipe(number(), integer(), minValue(0));
const Item = object({ price: Count, kind: picklist(["book", "pen"]) });
const Cart = pipe(
  strictObject({ total: Count, books: Count, pens: Count }),
  check((cart) => cart.total >= cart.books + cart.pens, "too cheap"),
);
const Sum = pipe(
  array(Item),
  mapItems((item) => item.price),
  reduceItems((sum, price) => sum + price, 0),
);
const Range = pipe(
  object({ low: number(), high: number() }),
  forward(
    partialCheck([["low"], ["high"]], (range) => range.low <= range.high, "reversed"),
    ["high"],
  ),
);
const Change = variant("type", [
  object({ type: literal("add"), size: Count }),
  object({
    type: literal("drop"),
    size: pipe(
      Count,
      transform((size) => -size),
    ),
  }),
]);
const Size = union([pipe(number(), ltValue(0)), pipe(number(), gtValue(10))]);
const Listed = pipe(
  number(),
  rawCheck((context) => {
    if (context.dataset.typed && context.dataset.value < 0) context.addIssue({ message: "low" });
  }),
);

let cart = parse(Cart, { total: 0, books: 0, pens: 0 });

const isAccepted = (schema: Parameters<typeof is>[0], input: unknown) =>
  safeParse(schema, input).success;

export const add = (price: 0 | 1 | 2 | 3, kind: "book" | "pen") => {
  if (cart.total > 3) return;
  const item = safeParse(Item, { price, kind });
  if (!item.success) return;
  const next = safeParse(Cart, {
    total: cart.total + item.output.price,
    books: cart.books + Number(kind === "book"),
    pens: cart.pens + Number(kind === "pen"),
  });
  if (next.success) cart = next.output;
};

export const isCartKept = () => is(Cart, cart) && cart.total >= cart.books + cart.pens;

export const isCheapCartRefused = () => {
  const result = safeParse(Cart, { ...cart, books: cart.total + 1 });
  if (result.success || result.issues.length !== 1) return false;
  const issue = result.issues[0];
  return issue.type === "check" && issue.message === "too cheap";
};

export const isExtraKeyRefused = () => !is(Cart, { ...cart, coupon: cart.total });

export const isDebtLocated = () => {
  const result = safeParse(Cart, { ...cart, total: -1 - cart.total, pens: "none" });
  return (
    !result.success &&
    !result.typed &&
    result.issues.map((issue) => `${getDotPath(issue)} ${issue.type}`).join() ===
      "total min_value,pens number"
  );
};

export const isSumComputed = () =>
  parse(Sum, [
    { price: cart.total, kind: "pen" },
    { price: cart.books, kind: "book" },
    { price: 2, kind: "pen" },
  ]) ===
  cart.total + cart.books + 2;

export const isRangeChecked = () => {
  const reversed = safeParse(Range, { low: cart.total + 1, high: cart.books });
  return (
    is(Range, { low: cart.pens, high: cart.total }) &&
    !reversed.success &&
    flatten<typeof Range>(reversed.issues).nested?.high?.[0] === "reversed"
  );
};

export const isChangeRead = () => {
  const added = parse(Change, { type: "add", size: cart.total });
  const dropped = parse(Change, { type: "drop", size: cart.total });
  return (
    added.size + dropped.size === 0 && !isAccepted(Change, { type: "add", size: -1 - cart.total })
  );
};

export const isSizeSplit = () =>
  is(Size, cart.total) === cart.total > 10 && is(Size, -1 - cart.total) && !is(Size, 10);

export const isDefaultUsed = () =>
  parse(optional(Count, cart.total), undefined) === cart.total &&
  parse(fallback(Count, cart.total), -1) === cart.total &&
  parse(tuple([Count, optional(Count, 7)]), [cart.books])[1] === 7;

export const isRawIssueMade = () =>
  is(Listed, cart.total) && safeParse(Listed, -1 - cart.total).issues?.[0].message === "low";
