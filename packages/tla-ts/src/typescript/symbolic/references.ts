import type { Changes, Heap } from "./heap";
import type { Snapshots } from "./snapshots";
import { JsObject, listParts, type Binding, type Stored } from "./values";

type Holder = JsObject | Binding;

interface References {
  holders: ReadonlyMap<JsObject, readonly Holder[]>;
  captured: ReadonlySet<Stored>;
  isEveryCaptureKnown: boolean;
}

const listLoadedParts = (heap: Heap, holder: Holder, changes: Changes) => {
  if (!(holder instanceof JsObject)) {
    return [changes.bindings.has(holder) ? changes.bindings.get(holder) : holder.value];
  }
  const before = changes.objects.get(holder);
  return listParts({
    ...(before ?? heap.getLoadedState(holder)),
    proxy: holder.proxy,
    typed: before === undefined ? heap.getLoadedState(holder).typed : holder.typed,
  });
};

/** Finds the objects of the load that a step leaves without a reference, whose contents no later step reads. */
export const createReferences = (heap: Heap, snapshots: Snapshots) => {
  let references: References | undefined;

  const readReferences = (changes: Changes): References => {
    const holders = new Map<JsObject, Holder[]>();
    const captured = new Set<Stored>();
    let isEveryCaptureKnown = true;
    for (const holder of heap.loaded) {
      for (const part of listLoadedParts(heap, holder, changes)) {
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
    return { holders, captured, isEveryCaptureKnown };
  };

  const isDropped = (object: JsObject, changes: Changes) => {
    references ??= readReferences(changes);
    if (
      !references.isEveryCaptureKnown ||
      heap.isBuiltin(object) ||
      references.captured.has(object) ||
      !(references.holders.get(object) ?? []).every(
        (holder) =>
          holder === object ||
          (holder instanceof JsObject ? changes.objects.has(holder) : changes.bindings.has(holder)),
      )
    ) {
      return false;
    }
    heap.openEveryDeferred();
    return (
      [...changes.bindings.keys()].every(
        (binding) => !snapshots.listNamed(binding.value).has(object),
      ) &&
      [...changes.objects.keys()].every(
        (changed) => changed === object || !snapshots.listNamedContents(changed).has(object),
      )
    );
  };

  return { isDropped };
};
