import type { ValidateFunction } from "ajv";
import { Ajv2019 } from "ajv/dist/2019.js";
import { TLA } from "tla";

const OPTIONS = { allErrors: true, meta: false, strictTypes: false, validateSchema: false };
const positive = { type: "integer", minimum: 0 };

const older = new Ajv2019(OPTIONS);
const isClosed = older.compile({
  type: "object",
  allOf: [{ properties: { count: positive } }, { properties: { weight: positive } }],
  dependentRequired: { weight: ["count"] },
  unevaluatedProperties: false,
});
const isCrowded = older.compile({
  type: "array",
  contains: { type: "integer", minimum: 10 },
  minContains: 2,
  maxContains: 3,
});

const accepts = (validate: ValidateFunction, input: unknown) => {
  const isValid = validate(input);
  validate.errors = null;
  return isValid;
};

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    accepts(isClosed, { count }) === count >= 0 && !accepts(isClosed, { weight: count }),
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => !accepts(isClosed, { count: 1, note: count }),
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isCrowded, [count, 10, count]) === count >= 10,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isCrowded, [10, 10, 10, count]) === count < 10,
);
