import { z } from "zod";

let lookups = 0;

const name = z
  .string()
  .refine((text) => Promise.resolve(text.length > 1), { error: "too short", abort: true })
  .refine(
    (text) => {
      lookups += 1;
      return Promise.resolve(text !== "root");
    },
    { error: "taken" },
  );

void name.safeParseAsync("root");

let isLookupNeeded = true;

export const signUp = async (text: "a" | "ada" | "root") => {
  lookups = 0;
  await name.safeParseAsync(text);
  isLookupNeeded = lookups === 0 || text.length > 1;
};

export const isShortNameNeverLookedUp = () => isLookupNeeded;
