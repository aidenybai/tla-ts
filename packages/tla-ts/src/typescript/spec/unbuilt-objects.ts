import type ts from "@typescript/typescript6";
import { EITHER_FORMAT } from "./skipped-members";

const MOST_NAMED = 3;

export interface UnbuiltObject {
  call: string;
  type: ts.Symbol;
}

export const getUnbuiltNote = (functionCount: number, objects: readonly UnbuiltObject[]) => {
  const firstOfTypes = new Map<ts.Symbol, UnbuiltObject>();
  for (const object of objects) {
    if (!firstOfTypes.has(object.type)) firstOfTypes.set(object.type, object);
  }
  const named = [...new Set([...firstOfTypes.values(), ...objects])].slice(0, MOST_NAMED);
  const calls = named.map((object) => object.call);
  const others = objects.length - named.length;
  return `tla-ts may miss what ${functionCount === 1 ? "1 function does" : `${functionCount} functions do`} with other objects, such as one from ${EITHER_FORMAT.format(others === 0 ? calls : [...calls, `${others} other${others === 1 ? "" : "s"}`])}: it can't list ${objects.length === 1 ? "its" : "their"} arguments`;
};
