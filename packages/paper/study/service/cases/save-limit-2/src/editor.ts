import pLimit from "p-limit";
import { getSaved, put } from "#server";

const limit = pLimit(2);
let draft = 0;
let isDirty = false;

export const edit = (value: 1 | 2) => {
  draft = value;
  isDirty = true;
};

export const save = () =>
  limit(async () => {
    await put(draft);
    isDirty = getSaved() !== draft;
  });

export const isCleanSaved = () => isDirty || getSaved() === draft;
