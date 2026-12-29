import ts from "@typescript/typescript6";
import { JsObject } from "./values";

interface LoadedClass {
  created: JsObject;
  node: ts.ClassLikeDeclaration;
  home: JsObject;
}

const isFunction = (value: unknown): value is JsObject =>
  value instanceof JsObject && (value.call !== undefined || value.proxy !== undefined);

const listFunctions = (object: JsObject) =>
  [...object.properties].flatMap((entry) => {
    if (entry[0] === "constructor" || entry[0] === "prototype") return [];
    const property = entry[1];
    return (property.kind === "data" ? [property.value] : [property.get, property.set]).filter(
      isFunction,
    );
  });

/** Keeps the functions that the program gives each class, whose code isn't in the class. A function without code has none to give. */
export const createClassAdditions = (
  loaded: readonly LoadedClass[],
  isBuiltin: (object: JsObject) => boolean,
) => {
  const known = new Set(loaded.flatMap((entry) => [entry.created, entry.home]));
  const owners = new Set<JsObject>();
  const additions = new Map<ts.ClassLikeDeclaration, Set<ts.Node | undefined>>();

  const read = () => {
    let isGrown = false;
    for (const entry of loaded) {
      const found = additions.get(entry.node) ?? new Set();
      const count = found.size;
      for (const start of [entry.created, entry.home]) {
        for (
          let owner: JsObject | null = start;
          owner !== null && (owner === start || !known.has(owner)) && !isBuiltin(owner);
          owner = owner.prototype
        ) {
          owners.add(owner);
          if (owner.proxy !== undefined) found.add(undefined);
          for (const added of listFunctions(owner)) {
            const isOwn =
              added.code !== undefined &&
              ts.findAncestor(added.code, (outer) => outer === entry.node) !== undefined;
            if (!isOwn) found.add(added.code);
          }
        }
      }
      additions.set(entry.node, found);
      if (found.size > count) isGrown = true;
    }
    return isGrown;
  };
  read();

  return {
    list: (declaration: ts.ClassLikeDeclaration) => [...(additions.get(declaration) ?? [])],
    /** Whether a class has only its own functions. The answer for a class that didn't load is no. */
    isUnchanged: (declaration: ts.ClassLikeDeclaration) => additions.get(declaration)?.size === 0,
    /** Reads the classes again if a step changed one, and returns whether the step gave one a new function. */
    addChanged: (changed: Iterable<JsObject>) => {
      for (const object of changed) if (owners.has(object)) return read();
      return false;
    },
  };
};
