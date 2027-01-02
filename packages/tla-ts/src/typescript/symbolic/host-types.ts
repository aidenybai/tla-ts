import ts from "@typescript/typescript6";
import type { Heap } from "./heap";
import { isMaybeObjectType, isOptional } from "./shared-types";
import type { JsObject } from "./values";

const readOwn = (holder: object, key: string): unknown =>
  Object.getOwnPropertyDescriptor(holder, key)?.value;

const getName = (host: object) => {
  if (host === globalThis) return "globalThis";
  return typeof host === "function" ? host.name : Reflect.get(host, Symbol.toStringTag);
};

/** Finds the types that TypeScript declares for JavaScript's own objects. */
export const createHostTypes = (checker: ts.TypeChecker, heap: Heap) => {
  const getMemberType = (type: ts.Type | undefined, key: string) => {
    const member = type?.getProperty(key);
    return member && checker.getTypeOfSymbol(member);
  };

  const isPlain = (object: JsObject, key: string) => {
    for (let holder: JsObject | null = object; holder !== null; holder = holder.prototype) {
      const property = holder.properties.get(key);
      if (property !== undefined) return property.kind === "data" && property.isWritable;
    }
    return true;
  };

  const findGlobalType = (host: object) => {
    const name: unknown = getName(host);
    if (typeof name !== "string" || readOwn(globalThis, name) !== host) return undefined;
    const symbol = checker.resolveName(name, undefined, ts.SymbolFlags.Value, false);
    return symbol && checker.getTypeOfSymbol(symbol);
  };

  const findType = (object: JsObject): ts.Type | undefined => {
    const host = object.host;
    const type = host && findGlobalType(host);
    if (type !== undefined) return type;
    const maker = host && readOwn(host, "constructor");
    if (typeof maker === "function" && maker.prototype === host) {
      return getMemberType(findGlobalType(maker), "prototype");
    }
    for (const [holder, held] of heap.listHosted()) {
      for (const [key, property] of held.properties) {
        const isMember = property.kind === "data" && property.value === object;
        if (isMember && typeof key === "string" && key !== "constructor") {
          const holderType = findGlobalType(holder);
          if (holderType !== undefined) return getMemberType(holderType, key);
        }
      }
    }
    return undefined;
  };

  const isHoldingMember = (object: JsObject, declared: ts.Symbol) => {
    const key = declared.name;
    const member: unknown = object.host && Reflect.get(object.host, key);
    if (member === undefined) return isOptional(declared);
    return typeof member !== "function" || isMaybeObjectType(checker.getTypeOfSymbol(declared));
  };

  return {
    /** Whether one of JavaScript's own objects fits a type and holds each declared field as a plain property. */
    isOfType: (object: JsObject, type: ts.Type) => {
      const own = findType(object);
      const declared = type.getProperties();
      return (
        (own === undefined
          ? declared.every((property) => isHoldingMember(object, property))
          : checker.isTypeAssignableTo(own, type)) &&
        declared.every((property) => isPlain(object, property.name))
      );
    },
  };
};
