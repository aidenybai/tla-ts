import { Ajv, type ValidateFunction } from "ajv";

interface Stock {
  held: number;
  sold: number;
}

const ajv = new Ajv({
  $data: true,
  allErrors: true,
  strictTypes: false,
  useDefaults: true,
  validateSchema: false,
});
const count = { type: "integer", minimum: 0 };

const isStock = ajv.compile<Stock>({
  type: "object",
  properties: { held: count, sold: count },
  required: ["held", "sold"],
  additionalProperties: false,
});
const isRange = ajv.compile({
  type: "object",
  properties: { low: count, high: { type: "integer", minimum: { $data: "1/low" } } },
  required: ["low", "high"],
});
const isOutside = ajv.compile({
  type: "integer",
  oneOf: [{ exclusiveMaximum: 0 }, { exclusiveMinimum: 10 }],
});
const isInside = ajv.compile({
  type: "integer",
  not: { anyOf: [{ minimum: 11 }, { maximum: -1 }] },
});
const isPriced = ajv.compile({
  type: "object",
  properties: { size: count, price: count },
  required: ["size"],
  if: { properties: { size: { minimum: 10 } } },
  else: { properties: { price: false } },
});
const isListed = ajv.compile({
  type: "array",
  items: count,
  minItems: 1,
  contains: { minimum: 10 },
});
const isPair = ajv.compile({
  type: "array",
  items: [count, { type: ["integer", "null"] }],
  minItems: 2,
  additionalItems: false,
});
const fillSize = ajv.compile({
  type: "object",
  properties: { size: { type: "integer", default: 7 }, held: count },
});

let stock: Stock = { held: 0, sold: 0 };

const check = (validate: ValidateFunction, input: unknown) => {
  const isValid = validate(input);
  const errors = validate.errors ?? [];
  validate.errors = null;
  return isValid
    ? ""
    : errors
        .map((error) => `${error.instancePath} ${error.keyword}`)
        .sort()
        .join();
};

const accepts = (validate: ValidateFunction, input: unknown) => check(validate, input) === "";

for (const validate of [
  isStock,
  isRange,
  isOutside,
  isInside,
  isPriced,
  isListed,
  isPair,
  fillSize,
])
  validate.errors = null;

const save = (next: Stock) => {
  if (accepts(isStock, next)) stock = { held: next.held, sold: next.sold };
};

export const buy = (size: 1 | 2 | 3) => {
  if (stock.held + stock.sold < 5) save({ held: stock.held + size, sold: stock.sold });
};

export const sell = (size: 1 | 2 | 3) => save({ held: stock.held - size, sold: stock.sold + size });

export const isStockKept = () =>
  accepts(isStock, { ...stock }) && stock.held >= 0 && stock.sold >= 0;

export const isDebtReported = () =>
  check(isStock, { held: -1 - stock.held, sold: stock.sold, lost: 1 }) ===
  " additionalProperties,/held minimum";

export const isRangeRead = () =>
  accepts(isRange, { low: stock.held, high: stock.held + stock.sold }) &&
  !accepts(isRange, { low: stock.held + 1, high: stock.held });

export const isSideKnown = () =>
  accepts(isOutside, stock.held) === stock.held > 10 &&
  accepts(isInside, stock.held) !== accepts(isOutside, stock.held) &&
  accepts(isOutside, -1 - stock.held);

export const isPriceAsked = () =>
  accepts(isPriced, { size: stock.held }) &&
  accepts(isPriced, { size: stock.held, price: stock.sold }) === stock.held >= 10;

export const isListRead = () =>
  accepts(isListed, [stock.sold, stock.held]) === (stock.sold >= 10 || stock.held >= 10) &&
  !accepts(isListed, []) &&
  accepts(isPair, [stock.held, null]) &&
  accepts(isPair, [stock.held, -stock.sold]) &&
  !accepts(isPair, [stock.held]) &&
  !accepts(isPair, [stock.held, stock.sold, 1]);

export const isDefaultFilled = () => {
  const order: { size?: number; held: number } = { held: stock.held };
  return accepts(fillSize, order) && order.size === 7 && order.held === stock.held;
};
