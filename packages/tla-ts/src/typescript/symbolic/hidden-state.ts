import type { Heap, ObjectState } from "./heap";
import type { Snapshots } from "./snapshots";
import { WatchedEntries } from "./watched-entries";
import { dropWeakEntries, isWeak } from "./weak-entries";
import {
  Choice,
  isSame,
  JsObject,
  listParts,
  type Binding,
  type JsValue,
  type Stored,
} from "./values";

class WeakEntry {
  readonly collection: JsObject;
  readonly key: JsObject;
  constructor(collection: JsObject, key: JsObject) {
    this.collection = collection;
    this.key = key;
  }
}

type HiddenCell = Binding | JsObject | WeakEntry;

type Context = ReadonlyMap<number, number>;

interface Group {
  index: number;
  cells: readonly HiddenCell[];
  numbers: Map<string, number>;
  values: JsObject[];
}

interface Step {
  reads: Context;
  writes: readonly Context[];
  outcome: string;
}

export interface HiddenOptions {
  heap: Heap;
  snapshots: Snapshots;
  isDeclared: (binding: Binding) => boolean;
}

/** Ends a search because what a function does depends on a hidden cell. */
export class Observed extends Error {}

const MOST_RUNS = 400;

const MOST_CONTEXTS = 4000;

const GUESS_CONTEXTS = 3;

const AS_LOADED = 0;

const getNumber = (context: Context, group: number) => context.get(group) ?? AS_LOADED;

const isAgreeing = (context: Context, reads: Context) =>
  [...reads].every((entry) => getNumber(context, entry[0]) === entry[1]);

const getContextKey = (context: Context) =>
  [...context]
    .filter((entry) => entry[1] !== AS_LOADED)
    .sort((left, right) => left[0] - right[0])
    .join(";");

/** The state that a program's functions keep outside its own variables, such as a library's caches. */
export const createHiddenState = (options: HiddenOptions) => {
  const heap = options.heap;
  const snapshots = options.snapshots;
  let groups: Group[] = [];
  let hasGrown = false;
  let context: Context = new Map();
  let reads = new Set<Group>();
  let written = new Set<Group>();
  let writes = new Map<string, Context>();
  let isNoting = false;
  let isWatching = true;
  const weakEntries = new Map<JsObject, Map<JsValue, WeakEntry>>();
  const whole = new Set<JsObject>();

  const readCell = (cell: HiddenCell): Stored => {
    if (cell instanceof WeakEntry) {
      const entries = cell.collection.entries;
      return entries?.has(cell.key) ? heap.createArray([entries.get(cell.key)]) : undefined;
    }
    if (!(cell instanceof JsObject)) return cell.value;
    if (cell.typed !== undefined || cell.base !== undefined || cell.proxy !== undefined) {
      throw heap.refuse("a typed array that a function changes outside the program's variables");
    }
    const held = heap.createObject(cell.className, cell.prototype);
    held.properties = cell.properties;
    held.entries = cell.entries;
    held.isExtensible = cell.isExtensible;
    held.time = cell.time;
    held.pattern = cell.pattern;
    return held;
  };

  const writeCell = (cell: HiddenCell, value: Stored) => {
    if (cell instanceof WeakEntry) {
      const held = heap.resolve(value);
      if (held instanceof JsObject) cell.collection.entries?.set(cell.key, heap.get(held, "0"));
      else cell.collection.entries?.delete(cell.key);
      return;
    }
    if (!(cell instanceof JsObject)) {
      cell.value = value;
      return;
    }
    const held = heap.resolve(value);
    if (!(held instanceof JsObject)) return;
    cell.prototype = held.prototype;
    cell.properties = new Map(held.properties);
    cell.entries = held.entries && new Map(held.entries);
    cell.isExtensible = held.isExtensible;
    cell.time = held.time;
    cell.pattern = held.pattern;
  };

  const readCells = (cells: readonly HiddenCell[]) =>
    heap.createArray(cells.map((cell) => heap.resolve(readCell(cell))));

  const getValueNumber = (group: Group) => {
    const copied = snapshots.copyValue(readCells(group.cells));
    const known = group.numbers.get(copied.text);
    if (known !== undefined) return known;
    if (!(copied.value instanceof JsObject)) throw new Observed();
    group.numbers.set(copied.text, group.values.length);
    group.values.push(copied.value);
    return group.values.length - 1;
  };

  const setGroups = (cells: readonly (readonly HiddenCell[])[]) => {
    groups = cells.map((inner, index) => ({
      index,
      cells: inner,
      numbers: new Map(),
      values: [],
    }));
    hasGrown = true;
  };

  const findGroup = (cell: HiddenCell) => groups.find((group) => group.cells.includes(cell));

  const isInGroup = (cell: HiddenCell) => findGroup(cell) !== undefined;

  const listReached = (group: Group) =>
    group.cells.flatMap((cell) => [
      ...(cell instanceof JsObject
        ? snapshots.listContents(cell)
        : snapshots.listObjects(readCell(cell))),
    ]);

  const listOpened = (stored: readonly Stored[]) => {
    const reached = new Set<JsObject | Binding>();
    const pending = [...stored];
    while (pending.length > 0) {
      const next = pending.pop();
      const value = next instanceof Choice ? next.member?.value : next;
      if (!(value instanceof JsObject) || reached.has(value) || heap.isLoaded(value)) continue;
      reached.add(value);
      pending.push(...listParts(value));
      const closure = value.getClosure?.();
      pending.push(closure?.receiver);
      for (const binding of closure?.bindings ?? []) {
        if (reached.has(binding)) continue;
        reached.add(binding);
        pending.push(binding.value);
      }
    }
    return reached;
  };

  const listTouched = () => (isWatching ? new Set([...reads, ...written]) : groups);

  const joinSharing = (shown: readonly Stored[]) => {
    const owners = new Map<JsObject | Binding, number>();
    const targets = groups.map((_group, index) => index);
    const own = listOpened(shown);
    for (const group of listTouched()) {
      const index = group.index;
      for (const item of listReached(group)) {
        if (own.has(item) || (item instanceof JsObject && item.term !== undefined)) {
          throw new Observed();
        }
        const owner = owners.get(item);
        if (owner === undefined) owners.set(item, index);
        else if (targets[owner] !== targets[index]) {
          const target = targets[index];
          for (const [other, known] of targets.entries()) {
            if (known === target) targets[other] = targets[owner];
          }
        }
      }
    }
    if (targets.every((target, index) => target === index)) return false;
    setGroups(
      [...new Set(targets)].map((target) =>
        groups.filter((_group, index) => targets[index] === target).flatMap((group) => group.cells),
      ),
    );
    return true;
  };

  const listWeakEntries = (collection: JsObject, before: ObjectState) => {
    if (!isWeak(collection) || !heap.isLoaded(collection) || whole.has(collection))
      return undefined;
    const current = collection.entries ?? new Map<JsValue, JsValue>();
    const known = before.entries ?? new Map<JsValue, JsValue>();
    const keys = [...new Set([...current.keys(), ...known.keys()])].filter(
      (key) => current.has(key) !== known.has(key) || !isSame(current.get(key), known.get(key)),
    );
    const entries = weakEntries.get(collection) ?? new Map<JsValue, WeakEntry>();
    const isLasting = (key: JsValue): key is JsObject =>
      key instanceof JsObject && heap.isLoaded(key);
    if (!keys.every(isLasting) || collection.properties.size !== before.properties.size) {
      whole.add(collection);
      weakEntries.delete(collection);
      const kept = groups.map((group) =>
        group.cells.filter(
          (cell) => !(cell instanceof WeakEntry && cell.collection === collection),
        ),
      );
      setGroups(kept.filter((cells) => cells.length > 0));
      return undefined;
    }
    weakEntries.set(collection, entries);
    return keys.map((key) => {
      const entry = entries.get(key) ?? new WeakEntry(collection, key);
      entries.set(key, entry);
      return entry;
    });
  };

  const note = (shown: readonly Stored[]) => {
    isNoting = false;
    const changed = heap.getChanges();
    dropWeakEntries(heap, changed);
    const cells: HiddenCell[] = [
      ...[...changed.bindings.keys()].filter((binding) => !options.isDeclared(binding)),
      ...[...changed.objects].flatMap(
        (entry): HiddenCell[] => listWeakEntries(entry[0], entry[1]) ?? [entry[0]],
      ),
    ];
    const isLasting = (cell: HiddenCell) => cell instanceof WeakEntry || heap.isLoaded(cell);
    const added = cells.filter((cell) => isLasting(cell) && !isInGroup(cell));
    if (added.length > 0) {
      setGroups([...groups.map((group) => group.cells), ...added.map((cell) => [cell])]);
    }
    if (hasGrown || changed.bindings.size + changed.objects.size === 0) return;
    heap.runWithin("loaded", () => {
      if (joinSharing(shown)) return;
      const isNested = cells.some((cell) => !isLasting(cell));
      const write = new Map<number, number>();
      for (const group of listTouched()) {
        if (!isNested && !group.cells.some((cell) => cells.includes(cell))) continue;
        const number = getValueNumber(group);
        if ((isWatching && !reads.has(group)) || number !== getNumber(context, group.index)) {
          write.set(group.index, number);
        }
      }
      if (write.size > 0) writes.set([...write].join(";"), write);
    });
  };

  const watch = () => {
    if (!isWatching) return;
    isNoting = true;
    for (const [collection, entries] of weakEntries) {
      if (collection.entries === undefined || collection.entries instanceof WatchedEntries)
        continue;
      collection.entries = new WatchedEntries(collection.entries, (key) => {
        if (!isNoting) return;
        const isKnown = key instanceof JsObject && key.term === undefined;
        for (const entry of isKnown ? [entries.get(key)] : entries.values()) {
          const group = entry && findGroup(entry);
          if (group !== undefined) reads.add(group);
        }
      });
    }
    for (const group of groups) {
      if (reads.has(group)) continue;
      for (const cell of group.cells) {
        if (cell instanceof WeakEntry) continue;
        if (cell instanceof JsObject) {
          heap.defer(cell, () => {
            if (isNoting) reads.add(group);
          });
        } else {
          heap.watch(cell, (access) => {
            if (!isNoting) return;
            if (access === "read" || group.cells.length > 1) reads.add(group);
            else written.add(group);
          });
        }
      }
    }
  };

  const runFrom = (start: Context, run: () => string): Step => {
    context = start;
    reads = new Set();
    written = new Set();
    writes = new Map();
    const undo = [...start].flatMap((entry) => {
      const group = groups[entry[0]];
      const held = group.values[entry[1]];
      return group.cells.map((cell, position) => {
        const known = readCell(cell);
        const property = held.properties.get(String(position));
        writeCell(cell, property?.kind === "data" ? property.value : undefined);
        return () => writeCell(cell, known);
      });
    });
    try {
      const outcome = heap.runWithin("current", run);
      return {
        reads: new Map([...reads].map((group) => [group.index, getNumber(start, group.index)])),
        writes: [...writes.values()],
        outcome,
      };
    } finally {
      for (const collection of weakEntries.keys()) {
        if (collection.entries !== undefined) collection.entries = new Map(collection.entries);
      }
      for (const restore of undo) restore();
    }
  };

  const follow = <Item>(
    items: readonly Item[],
    run: (item: Item) => string | undefined,
    isGuess: boolean,
  ) => {
    let steps = new Map<Item, Step[]>();
    let read = new Map<Item, Set<number>>();
    let count = 0;

    const start = () => {
      hasGrown = false;
      steps = new Map(items.map((item) => [item, []]));
      read = new Map(items.map((item) => [item, new Set()]));
      for (const group of groups) {
        if (group.values.length === 0) heap.runWithin("loaded", () => getValueNumber(group));
      }
    };

    const findStep = (item: Item, before: Context) => {
      const known = steps.get(item) ?? [];
      return known.find((step) => isAgreeing(before, step.reads));
    };

    const reach = () => {
      const contexts = new Map(items.map((item) => [item, new Map<string, Context>()]));
      const active = new Set<Step>();
      const waiting: { item: Item; context: Context }[] = [];
      const missing: { item: Item; context: Context }[] = [];
      let size = 0;
      const add = (item: Item, next: Context) => {
        const known = contexts.get(item);
        const key = getContextKey(next);
        if (known === undefined || known.has(key)) return;
        if (++size > MOST_CONTEXTS) throw new Observed();
        known.set(key, next);
        waiting.push({ item, context: next });
      };
      const apply = (item: Item, before: Context, step: Step) => {
        const own = read.get(item);
        if (own === undefined) return;
        if (
          ![...step.reads].every(
            (entry) => !own.has(entry[0]) || getNumber(before, entry[0]) === entry[1],
          )
        )
          return;
        for (const write of step.writes) {
          const kept = [...write].filter((entry) => own.has(entry[0]));
          if (kept.length > 0) add(item, new Map([...before, ...kept]));
        }
      };
      for (const item of items) add(item, new Map());
      for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
        for (const step of active) apply(next.item, next.context, step);
        const step = findStep(next.item, next.context);
        if (step === undefined) {
          missing.push(next);
          continue;
        }
        if (active.has(step)) continue;
        active.add(step);
        for (const [item, known] of contexts) {
          for (const before of known.values()) apply(item, before, step);
        }
      }
      return { active, missing };
    };

    const requireSteady = () => {
      const outcomes = new Map<Item, string>();
      const contexts: Context[] = [new Map()];
      const known = new Set([""]);
      for (let index = 0; index < Math.min(contexts.length, GUESS_CONTEXTS); index++) {
        const before = contexts[index];
        for (const item of items) {
          let isWider = false;
          const step = runFrom(before, () => {
            const outcome = run(item);
            isWider = outcome === undefined;
            return outcome ?? "";
          });
          if (isWider || hasGrown) return false;
          const expected = outcomes.get(item) ?? step.outcome;
          if (expected !== step.outcome) {
            throw new Observed();
          }
          outcomes.set(item, expected);
          for (const write of step.writes) {
            const after = new Map([...before, ...write]);
            const key = getContextKey(after);
            if (known.has(key)) continue;
            known.add(key);
            contexts.push(after);
          }
        }
      }
      return true;
    };

    start();
    if (isGuess) {
      isWatching = false;
      try {
        if (!requireSteady()) return false;
      } finally {
        isWatching = true;
      }
    }
    for (;;) {
      const reached = reach();
      if (reached.missing.length === 0) {
        for (const known of steps.values()) {
          const outcomes = known.filter((step) => reached.active.has(step));
          if (outcomes.some((step) => step.outcome !== outcomes[0].outcome)) throw new Observed();
        }
        if ([...heap.copied].some(isInGroup)) throw new Observed();
        return true;
      }
      for (const next of reached.missing) {
        if (findStep(next.item, next.context) !== undefined) continue;
        if (++count > MOST_RUNS) throw new Observed();
        let isWider = false;
        const step = runFrom(next.context, () => {
          const outcome = run(next.item);
          isWider = outcome === undefined;
          return outcome ?? "";
        });
        if (isWider) return false;
        if (hasGrown) {
          start();
          break;
        }
        const known = steps.get(next.item) ?? [];
        if (isGuess && known.some((other) => other.outcome !== step.outcome)) throw new Observed();
        known.push(step);
        for (const index of step.reads.keys()) read.get(next.item)?.add(index);
      }
    }
  };

  return { follow, note, watch };
};
