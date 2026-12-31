let draft = 0;
let saved = 0;
let pending: number | null = null;
let isDirty = false;

export const edit = (value: 1 | 2) => {
  draft = value;
  isDirty = true;
};

export const beginSave = () => {
  if (pending !== null) return;
  pending = draft;
};

export const finishSave = () => {
  if (pending === null) return;
  saved = pending;
  pending = null;
  isDirty = saved !== draft;
};

export const isCleanSaved = () => isDirty || saved === draft;
