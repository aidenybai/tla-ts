import { z } from "zod";

const Count = z.int().nonnegative();
const Item = z.object({ price: Count, kind: z.enum(["book", "pen"]) });
const Cart = z
  .strictObject({ total: Count, books: Count, pens: Count })
  .refine((cart) => cart.total >= cart.books + cart.pens, "too cheap");
const Sum = z.array(Item).transform((items) => items.reduce((sum, item) => sum + item.price, 0));
const Range = z.object({ low: z.number(), high: z.number() }).superRefine((range, context) => {
  if (range.low > range.high)
    context.addIssue({ code: "custom", message: "reversed", path: ["high"] });
});
const Change = z.discriminatedUnion("type", [
  z.object({ type: z.literal("add"), size: Count }),
  z.object({ type: z.literal("drop"), size: Count.transform((size) => -size) }),
]);
const Size = z.union([z.number().lt(0), z.number().gt(10)]);
const Shifted = z.codec(Count, z.number().min(3), {
  decode: (value) => value + 3,
  encode: (value) => value - 3,
});

let cart = Cart.parse({ total: 0, books: 0, pens: 0 });

export const add = (price: 0 | 1 | 2 | 3, kind: "book" | "pen") => {
  if (cart.total > 3) return;
  const item = Item.safeParse({ price, kind });
  if (!item.success) return;
  const next = Cart.safeParse({
    total: cart.total + item.data.price,
    books: cart.books + Number(kind === "book"),
    pens: cart.pens + Number(kind === "pen"),
  });
  if (next.success) cart = next.data;
};

export const isCartKept = () =>
  Cart.safeParse(cart).success && cart.total >= cart.books + cart.pens;

export const isCheapCartRefused = () => {
  const result = Cart.safeParse({ ...cart, books: cart.total + 1 });
  if (result.success || result.error.issues.length !== 1) return false;
  const issue = result.error.issues[0];
  return issue.code === "custom" && issue.message === "too cheap";
};

export const isExtraKeyRefused = () => !Cart.safeParse({ ...cart, coupon: cart.total }).success;

export const isDebtLocated = () => {
  const result = Cart.safeParse({ ...cart, total: -1 - cart.total, pens: "none" });
  return (
    !result.success &&
    result.error.issues.map((issue) => `${issue.path.join(".")} ${issue.code}`).join() ===
      "total too_small,pens invalid_type"
  );
};

export const isSumComputed = () =>
  Sum.parse([
    { price: cart.total, kind: "pen" },
    { price: cart.books, kind: "book" },
    { price: 2, kind: "pen" },
  ]) ===
  cart.total + cart.books + 2;

export const isRangeChecked = () => {
  const reversed = Range.safeParse({ low: cart.total + 1, high: cart.books });
  return (
    Range.safeParse({ low: cart.pens, high: cart.total }).success &&
    !reversed.success &&
    z.flattenError(reversed.error).fieldErrors.high?.[0] === "reversed"
  );
};

export const isChangeRead = () => {
  const added = Change.parse({ type: "add", size: cart.total });
  const dropped = Change.parse({ type: "drop", size: cart.total });
  return (
    added.size + dropped.size === 0 &&
    !Change.safeParse({ type: "add", size: -1 - cart.total }).success
  );
};

export const isSizeSplit = () =>
  Size.safeParse(cart.total).success === cart.total > 10 &&
  Size.safeParse(-1 - cart.total).success &&
  !Size.safeParse(10).success;

export const isDefaultUsed = () =>
  Count.default(cart.total).parse(undefined) === cart.total &&
  Count.catch(cart.total).parse(-1) === cart.total &&
  Count.nullable().parse(null) === null;

export const isShiftUndone = () =>
  z.decode(Shifted, cart.total) === cart.total + 3 &&
  z.encode(Shifted, z.decode(Shifted, cart.total)) === cart.total;

// HACK: zod makes functions the first time it takes a path, which a step of the state can't do.
const fillCaches = () => {
  Item.safeParse({ price: -1, kind: "cup" });
  for (const total of [0.5, -1, 11, 0]) {
    cart = { total, books: 0, pens: 0 };
    for (const check of [
      isCartKept,
      isCheapCartRefused,
      isExtraKeyRefused,
      isDebtLocated,
      isSumComputed,
      isRangeChecked,
      isChangeRead,
      isSizeSplit,
      isDefaultUsed,
      isShiftUndone,
    ]) {
      try {
        check();
      } catch {
        continue;
      }
    }
  }
};
fillCaches();
