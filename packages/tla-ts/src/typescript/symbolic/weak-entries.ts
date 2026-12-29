import type { Changes, Heap } from "./heap";
import { Choice, JsObject, listParts, type Stored } from "./values";

const isWeak = (object: JsObject) => object.className.startsWith("Weak");

/** Removes the entries of weak collections whose keys the step made and neither the state nor its caller holds, which no later step reads. */
export const dropWeakEntries = (heap: Heap, changes: Changes, given: readonly Stored[]) => {
  const isNew = (value: unknown): value is JsObject =>
    value instanceof JsObject && !heap.isOld(value) && value.host === undefined;
  const isMade = (value: unknown): value is JsObject =>
    isNew(value) && !value.isCopy && value.term === undefined && value.opened === undefined;
  const changed = [...changes.objects.keys()];
  if (
    !changed.some((object) => isWeak(object) && [...(object.entries?.keys() ?? [])].some(isMade))
  ) {
    return;
  }

  const reached = new Set<JsObject>();
  const collections = new Set<JsObject>();
  const pending = [...given, ...[...changes.bindings.keys()].map((binding) => binding.value)];
  let isEveryPartKnown = true;

  const listContents = (object: JsObject) => {
    if (!isWeak(object)) {
      pending.push(...listParts(object));
      return;
    }
    collections.add(object);
    pending.push(...listParts({ ...object, entries: undefined }));
  };

  const reachPending = () => {
    while (pending.length > 0) {
      const stored = pending.pop();
      if (stored instanceof Choice && stored.member === undefined) isEveryPartKnown = false;
      const value = stored instanceof Choice ? stored.member?.value : stored;
      if (!isNew(value) || reached.has(value)) continue;
      reached.add(value);
      listContents(value);
      if (value.call === undefined) continue;
      if (value.listCaptured === undefined && value.getClosure === undefined) {
        isEveryPartKnown = false;
      }
      pending.push(...(value.listCaptured?.() ?? []));
      if (value.getClosure === undefined) continue;
      const closure = value.getClosure();
      pending.push(closure.receiver);
      for (const binding of closure.bindings) {
        if (!heap.isOld(binding)) pending.push(binding.value);
      }
    }
  };

  for (const object of changed) listContents(object);
  reachPending();
  for (let count = -1; count < reached.size;) {
    count = reached.size;
    for (const collection of collections) {
      for (const [key, value] of collection.entries ?? []) {
        if (!isMade(key) || reached.has(key)) pending.push(value);
      }
    }
    reachPending();
  }
  if (!isEveryPartKnown) return;
  for (const collection of collections) {
    for (const key of collection.entries?.keys() ?? []) {
      if (isMade(key) && !reached.has(key)) collection.entries?.delete(key);
    }
  }
};
