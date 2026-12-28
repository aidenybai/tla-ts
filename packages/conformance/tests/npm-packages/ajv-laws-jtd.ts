import type { ValidateFunction } from "ajv";
import { Ajv } from "ajv/dist/jtd.js";
import { TLA } from "tla";

const typed = new Ajv({ allErrors: true, meta: false, validateSchema: false });
const isByte = typed.compile({ type: "uint8" });
const isShort = typed.compile({ type: "int16" });
const isSent = typed.compile({
  discriminator: "kind",
  mapping: {
    box: { properties: { count: { type: "int32" } } },
    letter: { optionalProperties: { weight: { type: "int32", nullable: true } } },
  },
});

const accepts = (validate: ValidateFunction, input: unknown) => {
  const isValid = validate(input);
  validate.errors = null;
  return isValid;
};

const isInt32 = (value: number) => value >= -2_147_483_648 && value < 2_147_483_648;

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isByte, count) === (count >= 0 && count < 256),
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isShort, count) === (count >= -32_768 && count < 32_768),
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isSent, { kind: "box", count }) === isInt32(count),
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    accepts(isSent, { kind: "letter", weight: count }) === isInt32(count) &&
    accepts(isSent, { kind: "letter", weight: null }),
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    !accepts(isSent, { kind: "letter", count }) && !accepts(isSent, { kind: "bag", count }),
);
