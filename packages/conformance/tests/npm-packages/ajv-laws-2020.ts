import type { ValidateFunction } from "ajv";
import { Ajv2020 } from "ajv/dist/2020.js";
import { TLA } from "tla";

const OPTIONS = { allErrors: true, meta: false, strictTypes: false, validateSchema: false };
const positive = { type: "integer", minimum: 0 };

const newer = new Ajv2020(OPTIONS);
const isPair = newer.compile({
  type: "array",
  prefixItems: [positive, { type: "integer", exclusiveMaximum: 0 }],
  items: false,
  minItems: 2,
});
const isNested = newer.compile({
  $id: "nested",
  $dynamicAnchor: "nested",
  type: "object",
  properties: { count: positive, inner: { $dynamicRef: "#nested" } },
  required: ["count"],
  unevaluatedProperties: false,
});

const accepts = (validate: ValidateFunction, input: unknown) => {
  const isValid = validate(input);
  validate.errors = null;
  return isValid;
};

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isPair, [count, -1]) === count >= 0,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isPair, [0, count]) === count < 0,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => !accepts(isPair, [count]) && !accepts(isPair, [0, -1, count]),
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isNested, { count: 1, inner: { count } }) === count >= 0,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => !accepts(isNested, { count, inner: { count, note: 1 } }),
);
