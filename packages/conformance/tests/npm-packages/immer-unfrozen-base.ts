import { applyPatches, enablePatches } from "immer";

enablePatches();

const base = { items: [1] };
let count = 0;

export const step = () => {
  count = 1;
};

export const isEmptyPatchHarmless = () => applyPatches(base, []).items.length + count > 0;
