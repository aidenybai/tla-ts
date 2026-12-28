import {
  applyPatches,
  castDraft,
  castImmutable,
  createDraft,
  current,
  enableArrayMethods,
  enableMapSet,
  enablePatches,
  finishDraft,
  freeze,
  Immer,
  immerable,
  isDraft,
  isDraftable,
  isModified,
  nothing,
  original,
  produce,
  produceWithPatches,
  setAutoFreeze,
  setUseStrictIteration,
  setUseStrictShallowCopy,
} from "immer";

class Owner {
  static [immerable] = true;
  name = "Ada";
}

interface Stock {
  owner: Owner;
  counts: Map<string, number>;
  tags: Set<string>;
  items: number[];
}

const createStock = (): Stock => ({
  owner: new Owner(),
  counts: new Map([["shelf", 0]]),
  tags: new Set(["new"]),
  items: [1, 2],
});

const isPrepared = (() => {
  enablePatches();
  enableMapSet();
  enableArrayMethods();
  setAutoFreeze(true);
  setUseStrictShallowCopy(false);
  setUseStrictIteration(false);
  return true;
})();

const own = new Immer({ autoFreeze: false });
let stock = freeze(createStock(), true);
let isEveryPatchRight = true;
let isEveryDraftRight = true;
let isEveryResultRight = true;

const getText = (value: Stock) =>
  JSON.stringify([value.owner.name, [...value.counts], [...value.tags].sort(), value.items]);

const change = (recipe: (draft: Stock) => void) => {
  const [next, patches, inverse] = produceWithPatches(stock, recipe);
  isEveryPatchRight =
    getText(applyPatches(stock, patches)) === getText(next) &&
    getText(applyPatches(next, inverse)) === getText(stock) &&
    (next === stock) === (patches.length === 0);
  stock = next;
};

export const count = (amount: 0 | 1) => {
  change((draft) => {
    draft.counts.set("shelf", ((draft.counts.get("shelf") ?? 0) + amount) % 2);
  });
};

export const toggleSale = () => {
  change((draft) => {
    if (!draft.tags.delete("sale")) draft.tags.add("sale");
  });
};

export const rename = (name: "Ada" | "Bob") => {
  change((draft) => {
    draft.owner.name = name;
  });
};

export const swapItems = () => {
  change((draft) => {
    draft.items.reverse();
  });
};

export const readDraft = () => {
  const draft = createDraft(stock);
  const isFresh = isDraft(draft) && !isModified(draft) && original(draft) === stock;
  draft.items.push(3);
  const copy = current(draft);
  const isChanged = isModified(draft) && !isDraft(copy) && copy.items.length === 3;
  const finished = finishDraft(draft);
  isEveryDraftRight =
    isFresh &&
    isChanged &&
    !isDraft(finished) &&
    finished.items.length === 3 &&
    finished.owner === stock.owner &&
    stock.items.length === 2;
};

export const readResults = () => {
  const loose = own.produce({ items: [1] }, (draft) => {
    draft.items.push(2);
  });
  const fixed = produce({ items: [1] }, (draft) => {
    draft.items.push(2);
  });
  isEveryResultRight =
    isPrepared &&
    !Object.isFrozen(loose) &&
    Object.isFrozen(fixed) &&
    produce(stock, () => undefined) === stock &&
    produce(stock, () => nothing) === undefined &&
    isDraftable(stock) &&
    isDraftable(stock.counts) &&
    isDraftable(stock.tags) &&
    isDraftable(stock.owner) &&
    !isDraftable(new Date(0)) &&
    castDraft(stock) === stock &&
    castImmutable(stock) === stock;
};

export const isEveryPatchKept = () => isEveryPatchRight;

export const isEveryDraftSeparate = () => isEveryDraftRight;

export const isEveryResultKept = () => isEveryResultRight;

export const isStockFrozen = () => Object.isFrozen(stock) && Object.isFrozen(stock.items);

export const isStockKept = () =>
  (stock.counts.get("shelf") ?? 9) < 2 && stock.items.length === 2 && stock.tags.size <= 2;
