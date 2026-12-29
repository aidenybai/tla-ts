import { getSaved, put } from "#server";

let draft = 0;
let isDirty = false;
let last: Promise<void> = Promise.resolve();

export const edit = (value: 1 | 2) => {
  draft = value;
  isDirty = true;
};

export const save = async () => {
  last = last.then(async () => {
    await put(draft);
    isDirty = getSaved() !== draft;
  });
  await last;
};

export const isCleanSaved = () => isDirty || getSaved() === draft;
