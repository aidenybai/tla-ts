import { maxValue, number, pipe, safeParse, type GenericSchema } from "valibot";

let schema: GenericSchema<number> = number();
let isAccepted = true;

export const setMost = (most: 1 | 2) => {
  schema = pipe(number(), maxValue(most));
};

export const read = (value: 0 | 1) => {
  isAccepted = safeParse(schema, value).success;
};

export const isEveryValueAccepted = () => isAccepted;
