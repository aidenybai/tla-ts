import { getPresent } from "../../get-present";
import type { Machine } from "./machine";
import { EMPTY_CONSTANTS, type Sort, type Term, type Terms } from "./terms";
import type { Heap, HeapObject, Item, Value } from "./values";

const PRIMITIVE_SORTS = { boolean: "Bool", number: "Num", string: "String" } as const;

export interface Shape {
  keys: readonly string[];
  sorts: readonly Sort[];
  read: (value: Value, heap: Heap, fallback: readonly Term[]) => readonly Term[];
  build: (machine: Machine, given: readonly Term[]) => Value;
}

interface ItemShape {
  key: string;
  sorts: readonly Sort[];
  read: (item: Item, heap: Heap, fallback: readonly Term[]) => readonly Term[];
  build: (machine: Machine, given: readonly Term[]) => Item;
}

const isMadeInLoop = (object: HeapObject) =>
  object.origin === undefined ? object.loopPath !== undefined : object.origin.index !== undefined;

const getKey = (item: Item, heap: Heap) => {
  if (item.kind !== "reference") return item.kind;
  const object = getPresent(heap.get(item.id));
  return object.origin?.index === undefined
    ? `object ${item.id}`
    : `argument ${object.origin.source}`;
};

export const getEmptyTerms = (terms: Terms, sorts: readonly Sort[]) =>
  sorts.map((sort) => terms.literal(sort, EMPTY_CONSTANTS[sort]));

export const visitItems = (
  value: Value,
  heap: Heap,
  visit: (item: Item) => void,
  seen = new Set<HeapObject>(),
) => {
  for (const entry of value) {
    visit(entry.item);
    if (entry.item.kind !== "reference") continue;
    const object = getPresent(heap.get(entry.item.id));
    if (seen.has(object)) continue;
    seen.add(object);
    const held =
      object.kind === "record"
        ? object.properties.map((property) => property.value)
        : object.kind === "error"
          ? [object.message]
          : object.parts.flatMap((part) =>
              part.kind === "element"
                ? [part.value]
                : part.kind === "stream"
                  ? part.elements.map((element) => element.value)
                  : [],
            );
    for (const inner of held) visitItems(inner, heap, visit, seen);
  }
};

export const createShape = (
  terms: Terms,
  values: readonly Value[],
  heap: Heap,
  seen = new Set<HeapObject>(),
): Shape | undefined => {
  const getHeld = (object: HeapObject) => {
    if (object.kind === "array") return object.origin === undefined ? undefined : [];
    return object.kind === "error"
      ? [{ present: terms.TRUE, value: object.message }]
      : object.properties;
  };

  const createObjectShape = (id: number): ItemShape | undefined => {
    const object = getPresent(heap.get(id));
    const key = getKey({ kind: "reference", id }, heap);
    if (!isMadeInLoop(object)) {
      return { key, sorts: [], read: () => [], build: () => ({ kind: "reference", id }) };
    }
    if (seen.has(object)) return undefined;
    seen.add(object);
    const held = getHeld(object);
    if (held === undefined) return undefined;
    const shapes = held.flatMap(
      (property) => createShape(terms, [property.value], heap, seen) ?? [],
    );
    if (shapes.length !== held.length) return undefined;
    const origin = object.origin;
    return {
      key,
      sorts: [
        ...(origin === undefined ? [] : ["Num" as const]),
        ...shapes.flatMap((shape) => ["Bool" as const, ...shape.sorts]),
      ],
      read: (item, itemHeap, fallback) => {
        if (item.kind !== "reference") return fallback;
        const read = getPresent(itemHeap.get(item.id));
        const found = read.origin?.index === undefined ? [] : [read.origin.index];
        for (const [index, property] of getPresent(getHeld(read)).entries()) {
          const start = found.length;
          found.push(
            property.present,
            ...shapes[index].read(property.value, itemHeap, fallback.slice(start + 1)),
          );
        }
        return found;
      },
      build: (machine, given) => {
        let position = 0;
        const take = (count: number) => given.slice(position, (position += count));
        const base = {
          origin: origin === undefined ? undefined : { ...origin, index: take(1)[0] },
          loopPath: undefined,
        };
        const built = shapes.map((shape) => ({
          present: take(1)[0],
          value: shape.build(machine, take(shape.sorts.length)),
        }));
        return machine.addObject(
          object.kind === "record"
            ? {
                ...base,
                kind: "record",
                properties: object.properties.map((property, index) => ({
                  key: property.key,
                  ...built[index],
                })),
              }
            : object.kind === "error"
              ? { ...base, kind: "error", name: object.name, message: built[0].value }
              : {
                  ...base,
                  kind: "array",
                  parts: [
                    {
                      kind: "hidden",
                      reason: "it doesn't model an array inside an array's element",
                    },
                  ],
                },
        );
      },
    };
  };

  const createItemShape = (item: Item): ItemShape | undefined => {
    if (item.kind === "reference") return createObjectShape(item.id);
    if ("term" in item) {
      return {
        key: item.kind,
        sorts: [PRIMITIVE_SORTS[item.kind]],
        read: (read) => ("term" in read ? [read.term] : []),
        build: (_machine, given) => ({ kind: item.kind, term: given[0] }),
      };
    }
    return item.kind === "undefined" || item.kind === "null"
      ? { key: item.kind, sorts: [], read: () => [], build: () => item }
      : undefined;
  };

  const kinds = new Map<string, ItemShape>();
  for (const value of values) {
    for (const entry of value) {
      const key = getKey(entry.item, heap);
      if (kinds.has(key)) continue;
      const shape = createItemShape(entry.item);
      if (shape === undefined) return undefined;
      kinds.set(key, shape);
    }
  }
  const shapes = [...kinds.values()];
  const tagged = shapes.slice(0, -1);
  return {
    keys: [...kinds.keys()],
    sorts: [...tagged.map(() => "Bool" as const), ...shapes.flatMap((shape) => shape.sorts)],
    read: (value, valueHeap, fallback) => {
      const getCases = (key: string) =>
        value.filter((entry) => getKey(entry.item, valueHeap) === key);
      const found = tagged.map((shape) =>
        terms.or(...getCases(shape.key).map((entry) => entry.guard)),
      );
      for (const shape of shapes) {
        const inner = fallback.slice(found.length, found.length + shape.sorts.length);
        const cases = getCases(shape.key).map((entry) => ({
          guard: entry.guard,
          given: shape.read(entry.item, valueHeap, inner),
        }));
        const last = cases.at(-1)?.given ?? inner;
        found.push(
          ...last.map((term, index) =>
            cases
              .slice(0, -1)
              .reduceRight(
                (rest, entry) => terms.choose(entry.guard, entry.given[index], rest),
                term,
              ),
          ),
        );
      }
      return found;
    },
    build: (machine, given) => {
      let position = tagged.length;
      let rest = terms.TRUE;
      return shapes.map((shape, index) => {
        const item = shape.build(machine, given.slice(position, position + shape.sorts.length));
        position += shape.sorts.length;
        const guard = index < tagged.length ? terms.and(rest, given[index]) : rest;
        if (index < tagged.length) rest = terms.and(rest, terms.not(given[index]));
        return { guard, item };
      });
    },
  };
};
