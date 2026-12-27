import { Ajv } from "ajv";

interface Reading {
  sensor: string;
  level: number;
}

const validate = new Ajv({ allErrors: true }).compile<Reading>({
  type: "object",
  properties: {
    sensor: { type: "string", pattern: "^[a-z]+$" },
    level: { type: "integer", minimum: 0, maximum: 3 },
  },
  required: ["sensor", "level"],
  additionalProperties: false,
});

let level = 0;
let rejected = 0;

export const record = (sensor: "attic" | "Attic", next: number) => {
  if (validate({ sensor, level: next })) level = next;
  else rejected = validate.errors?.length ?? 0;
};

export const isLevelInRange = () => level >= 0 && level <= 3;

export const isEveryErrorListed = () => rejected >= 0 && rejected <= 2;
