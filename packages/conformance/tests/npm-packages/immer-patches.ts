import { applyPatches, enablePatches, freeze, produceWithPatches, type Patch } from "immer";

enablePatches();

const empty = freeze({ items: [0], owner: { name: "Ada" } }, true);
let base = empty;
let next = empty;
let patches: Patch[] = [];
let inversePatches: Patch[] = [];

export const push = (value: 1 | 2) => {
  if (next.items.length === 3) return;
  base = next;
  [next, patches, inversePatches] = produceWithPatches(base, (draft) => {
    draft.items.push(value);
  });
};

export const removeFirst = () => {
  if (next.items.length === 0) return;
  base = next;
  [next, patches, inversePatches] = produceWithPatches(base, (draft) => {
    draft.items.shift();
  });
};

export const doPatchesReplay = () => applyPatches(base, patches).items.join() === next.items.join();

export const doInversePatchesUndo = () =>
  applyPatches(next, inversePatches).items.join() === base.items.join();

export const isUntouchedPartShared = () => next.owner === empty.owner;

export const isResultFrozen = () => Object.isFrozen(next) && Object.isFrozen(next.items);
