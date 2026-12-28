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
import { TLA } from "tla";

const NUMBERS = [-7, -0, 0, 1_000_000];

class Point {
  readonly [immerable] = true;
  left: number;
  top: number;
  constructor(left: number, top: number) {
    this.left = left;
    this.top = top;
  }
}

enableArrayMethods();
enableMapSet();
enablePatches();

TLA.forall(NUMBERS, NUMBERS, NUMBERS, (left: number, top: number, next: number) => {
  const base = { point: { left, top }, other: { left } };
  const changed = produce(base, (draft) => {
    draft.point.left = next;
  });
  return (
    base.point.left === left &&
    changed.point.left === next &&
    changed.point.top === top &&
    changed.other === base.other &&
    (changed === base) === Object.is(left, next)
  );
});

TLA.forall(NUMBERS, NUMBERS, (left: number, top: number) => {
  const move = produce((draft: { left: number; top: number }, step: number) => {
    draft.left += step;
  });
  const moved = move({ left, top }, top);
  return moved.left === left + top && moved.top === top && Object.isFrozen(moved);
});

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const base = [first, second];
  const changed = produce(base, (draft) => {
    draft.push(first + second);
    draft.shift();
    draft.reverse();
  });
  return (
    base.length === 2 &&
    base[0] === first &&
    changed.length === 2 &&
    changed[0] === first + second &&
    changed[1] === second
  );
});

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const base = new Map([["ada", first]]);
  const changed = produce(base, (draft) => {
    draft.set("bob", second);
    draft.set("ada", (draft.get("ada") ?? 0) + 1);
  });
  return (
    base.size === 1 &&
    base.get("ada") === first &&
    changed.size === 2 &&
    changed.get("ada") === first + 1 &&
    changed.get("bob") === second
  );
});

TLA.forall(NUMBERS, (value: number) => {
  const base = new Set(["ada"]);
  const changed = produce(base, (draft) => {
    draft.add("bob");
    if (value > 0) draft.delete("ada");
  });
  return base.size === 1 && changed.has("bob") && changed.has("ada") === value <= 0;
});

TLA.forall(NUMBERS, NUMBERS, (left: number, top: number) => {
  const base = new Point(left, top);
  const changed = produce(base, (draft) => {
    draft.left = top;
  });
  return (
    changed instanceof Point &&
    changed.left === top &&
    base.left === left &&
    isDraftable(base) &&
    !isDraftable(left)
  );
});

TLA.forall(NUMBERS, NUMBERS, (left: number, step: number) => {
  const base = { point: { left }, sizes: [left] };
  const [changed, patches, undo] = produceWithPatches(base, (draft) => {
    draft.point.left += step;
    draft.sizes.push(step);
  });
  const redone = applyPatches(base, patches);
  const undone = applyPatches(changed, undo);
  return (
    redone.point.left === left + step &&
    redone.sizes.length === 2 &&
    redone.sizes[1] === step &&
    undone.point.left === left &&
    undone.sizes.length === 1
  );
});

TLA.forall(NUMBERS, NUMBERS, (left: number, step: number) => {
  const base = { point: { left } };
  const draft = createDraft(base);
  draft.point.left += step;
  const isRead =
    isModified(draft) === !Object.is(left + step, left) &&
    isDraft(draft) &&
    !isDraft(base) &&
    original(draft) === base &&
    current(draft).point.left === left + step;
  return isRead && finishDraft(draft).point.left === left + step && base.point.left === left;
});

TLA.forall(NUMBERS, NUMBERS, (left: number, next: number) => {
  const base: { left: number } | undefined = { left };
  const replaced = produce(base, () => ({ left: next }));
  const removed = produce<{ left: number } | undefined>(base, () => nothing);
  return (
    replaced.left === next &&
    removed === undefined &&
    castDraft(replaced) === replaced &&
    castImmutable(replaced) === replaced
  );
});

TLA.forall(NUMBERS, TLA.values(true, false), (left: number, isFrozen: boolean) => {
  const own = new Immer({ autoFreeze: isFrozen });
  const changed = own.produce({ left }, (draft) => {
    draft.left += 1;
  });
  const deep = freeze({ point: { left } }, true);
  return (
    changed.left === left + 1 &&
    Object.isFrozen(changed) === isFrozen &&
    Object.isFrozen(deep.point)
  );
});

TLA.forall(NUMBERS, TLA.values(true, false), (left: number, isStrict: boolean) => {
  setAutoFreeze(!isStrict);
  setUseStrictShallowCopy(isStrict);
  setUseStrictIteration(isStrict);
  const base = Object.defineProperty({ left }, "top", { value: left, enumerable: false });
  const changed = produce(base, (draft) => {
    draft.left += 1;
  });
  setAutoFreeze(true);
  setUseStrictShallowCopy(false);
  setUseStrictIteration(false);
  return (
    changed.left === left + 1 &&
    Object.isFrozen(changed) !== isStrict &&
    Reflect.get(changed, "top") === (isStrict ? left : undefined)
  );
});
