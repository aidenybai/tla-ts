import type { Changes, Heap } from "./heap";
import type { Snapshots } from "./snapshots";
import { JsObject, listParts, type Binding, type Stored } from "./values";

type Holder = JsObject | Binding;

/** Finds the objects of the load that a step leaves without a reference, whose contents no later step reads. */
export const createReferences = (heap: Heap, snapshots: Snapshots) => {
  const holders = new Map<JsObject, Holder[]>();
  const captured = new Set<Stored>();
  let isEveryCaptureKnown = true;
  for (const holder of heap.loaded) {
    for (const part of holder instanceof JsObject ? listParts(holder) : [holder.value]) {
      if (!(part instanceof JsObject)) continue;
      const known = holders.get(part);
      if (known === undefined) holders.set(part, [holder]);
      else known.push(holder);
    }
    if (!(holder instanceof JsObject) || holder.call === undefined || heap.isBuiltin(holder)) {
      continue;
    }
    if (holder.listCaptured === undefined) isEveryCaptureKnown = false;
    else for (const value of holder.listCaptured()) captured.add(value);
  }

  const isDropped = (object: JsObject, changes: Changes) =>
    isEveryCaptureKnown &&
    !heap.isBuiltin(object) &&
    !captured.has(object) &&
    (holders.get(object) ?? []).every(
      (holder) =>
        holder === object ||
        (holder instanceof JsObject ? changes.objects.has(holder) : changes.bindings.has(holder)),
    ) &&
    [...changes.bindings.keys()].every(
      (binding) => !snapshots.listNamed(binding.value).has(object),
    ) &&
    [...changes.objects.keys()].every(
      (changed) => changed === object || !snapshots.listNamedContents(changed).has(object),
    );

  return { isDropped };
};
