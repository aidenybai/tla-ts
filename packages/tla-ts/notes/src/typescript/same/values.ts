import type ts from "@typescript/typescript6";
import { getPresent } from "../../get-present";
import type { FunctionNode } from "../context";
import type { Term, Terms } from "./terms";

export interface Scope {
  cells: Map<ts.Symbol, number>;
  parent: Scope | undefined;
}

export type PrimitiveKind = "boolean" | "number" | "string";

export type Item =
  | { kind: "undefined" | "null" | "uninitialized" }
  | { kind: PrimitiveKind; term: Term }
  | { kind: "reference"; id: number }
  | { kind: "function"; node: FunctionNode; scope: Scope }
  | { kind: "builtin"; name: string };

interface Case {
  guard: Term;
  item: Item;
}

export type Value = readonly Case[];

export interface Property {
  key: string;
  present: Term;
  value: Value;
}

export interface GuardedValue {
  guard: Term;
  value: Value;
}

export type Part =
  | ({ kind: "element" } & GuardedValue)
  | { kind: "stream"; path: string; elements: readonly GuardedValue[] }
  | { kind: "hidden"; reason: string };

export interface Origin {
  path: string;
  source: number;
  index: Term | undefined;
}

export type Content =
  | { kind: "record"; properties: readonly Property[] }
  | { kind: "array"; parts: readonly Part[] }
  | { kind: "error"; name: string; message: Value };

export type HeapObject = {
  origin: Origin | undefined;
  loopPath: string | undefined;
  standsFor: number | undefined;
} & Content;

export type Heap = ReadonlyMap<number, HeapObject>;

export const getSource = (id: number, object: HeapObject) => object.standsFor ?? id;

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

const isSameItem = (left: Item, right: Item) =>
  left.kind === "reference" && right.kind === "reference"
    ? left.id === right.id
    : left.kind === "function" && right.kind === "function"
      ? left.node === right.node && left.scope === right.scope
      : left.kind === "builtin" && right.kind === "builtin"
        ? left.name === right.name
        : left.kind === right.kind;

const chooseItem = (terms: Terms, test: Term, left: Item, right: Item): Item =>
  "term" in left && "term" in right
    ? { kind: left.kind, term: terms.choose(test, left.term, right.term) }
    : left;

export const chooseValue = (terms: Terms, test: Term, whenTrue: Value, whenFalse: Value): Value => {
  if (test === terms.TRUE || whenTrue === whenFalse) return whenTrue;
  if (test === terms.FALSE) return whenFalse;
  const isIn = (value: Value, item: Item) => value.some((other) => isSameItem(other.item, item));
  const cases = whenTrue.map((left) => {
    const right = whenFalse.find((other) => isSameItem(other.item, left.item));
    return right === undefined
      ? { guard: terms.and(test, left.guard), item: left.item }
      : {
          guard: terms.choose(test, left.guard, right.guard),
          item: chooseItem(terms, test, left.item, right.item),
        };
  });
  return [
    ...cases,
    ...whenFalse
      .filter((other) => !isIn(whenTrue, other.item))
      .map((other) => ({ guard: terms.and(terms.not(test), other.guard), item: other.item })),
  ].filter((entry) => entry.guard !== terms.FALSE);
};

const chooseProperties = (
  terms: Terms,
  test: Term,
  whenTrue: readonly Property[],
  whenFalse: readonly Property[],
): readonly Property[] => {
  const isAligned =
    whenTrue.length === whenFalse.length &&
    whenTrue.every((property, index) => property.key === whenFalse[index].key);
  return isAligned
    ? whenTrue.map((property, index) => ({
        key: property.key,
        present: terms.choose(test, property.present, whenFalse[index].present),
        value: chooseValue(terms, test, property.value, whenFalse[index].value),
      }))
    : [
        ...whenTrue.map((property) => ({
          ...property,
          present: terms.and(test, property.present),
        })),
        ...whenFalse.map((property) => ({
          ...property,
          present: terms.and(terms.not(test), property.present),
        })),
      ];
};

const guardParts = (terms: Terms, guard: Term, parts: readonly Part[]) =>
  parts.map((part) =>
    part.kind === "element"
      ? { ...part, guard: terms.and(guard, part.guard) }
      : part.kind === "stream"
        ? {
            ...part,
            elements: part.elements.map((element) => ({
              ...element,
              guard: terms.and(guard, element.guard),
            })),
          }
        : part,
  );

export const chooseObject = (
  terms: Terms,
  test: Term,
  whenTrue: HeapObject,
  whenFalse: HeapObject,
): HeapObject => {
  if (whenTrue === whenFalse) return whenTrue;
  if (whenTrue.kind === "record" && whenFalse.kind === "record") {
    return {
      ...whenTrue,
      properties: chooseProperties(terms, test, whenTrue.properties, whenFalse.properties),
    };
  }
  if (whenTrue.kind === "array" && whenFalse.kind === "array") {
    const right = whenFalse.parts;
    const split = whenTrue.parts.findIndex((part, index) => part !== right[index]);
    const shared = split === -1 ? whenTrue.parts.length : split;
    return {
      ...whenTrue,
      parts: [
        ...whenTrue.parts.slice(0, shared),
        ...guardParts(terms, test, whenTrue.parts.slice(shared)),
        ...guardParts(terms, terms.not(test), right.slice(shared)),
      ],
    };
  }
  return whenTrue;
};
