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

/** Finds the functions that the program gave each class while it loaded, whose code isn't in the class. A function without code has none to give. */
export const findClassAdditions = (
  loaded: readonly LoadedClass[],
  isBuiltin: (object: JsObject) => boolean,
) => {
  const known = new Set(loaded.flatMap((entry) => [entry.created, entry.home]));
  const additions = new Map<ts.ClassLikeDeclaration, (ts.Node | undefined)[]>();
  for (const entry of loaded) {
    const found = additions.get(entry.node) ?? [];
    for (const start of [entry.created, entry.home]) {
      for (
        let owner: JsObject | null = start;
        owner !== null && (owner === start || !known.has(owner)) && !isBuiltin(owner);
        owner = owner.prototype
      ) {
        if (owner.proxy !== undefined) found.push(undefined);
        for (const added of listFunctions(owner)) {
          const isOwn =
            added.code !== undefined &&
            ts.findAncestor(added.code, (outer) => outer === entry.node) !== undefined;
          if (!isOwn) found.push(added.code);
        }
      }
    }
    additions.set(entry.node, found);
  }
  return additions;
};
