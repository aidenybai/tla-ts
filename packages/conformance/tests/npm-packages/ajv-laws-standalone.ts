import { Ajv, type ValidateFunction } from "ajv";
import writeStandalone from "ajv/dist/standalone/index.js";
import { TLA } from "tla";

interface Parcel {
  count: number;
  weight: number;
}

const OPTIONS = { allErrors: true, meta: false, strictTypes: false, validateSchema: false };
const positive = { type: "integer", minimum: 0 };

const source = new Ajv({ ...OPTIONS, code: { source: true } });
const standalone: { exports: ValidateFunction<Parcel> } = { exports: source.compile({}) };
new Function(
  "module",
  "exports",
  writeStandalone(
    source,
    source.compile({
      type: "object",
      properties: { count: positive, weight: positive },
      required: ["count", "weight"],
      additionalProperties: false,
    }),
  ),
)(standalone, {});
const isAlone = standalone.exports;

const accepts = (validate: ValidateFunction, input: unknown) => {
  const isValid = validate(input);
  validate.errors = null;
  return isValid;
};

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) => accepts(isAlone, { count, weight: 0 }) === count >= 0,
);

TLA.forall(
  TLA.values(-32_769, -5, 0, 7, 12, 255, 2_147_483_647),
  (count: number) =>
    !accepts(isAlone, { count }) && !accepts(isAlone, { count, weight: 1, note: 1 }),
);

TLA.forall(
  TLA.values(-5, 0, 7),
  TLA.values(-5, 0, 7),
  (count: number, weight: number) =>
    accepts(isAlone, { count, weight }) === (count >= 0 && weight >= 0),
);
