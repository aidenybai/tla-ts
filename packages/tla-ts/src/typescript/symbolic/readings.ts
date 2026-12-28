import ts from "@typescript/typescript6";
import { isFieldName } from "../names";
import { FALSE, getConstant, getNumber, TRUE, type Value } from "../proof-values";
import { isTlaString } from "../spec/units";
import type { Heap } from "./heap";
import {
  getElements,
  isUnknown,
  JsObject,
  listParts,
  Symbolic,
  type JsValue,
  type Property,
  type Stored,
} from "./values";

interface OpaqueReading {
  kind: "opaque";
  name: string;
}

export type Reading =
  | OpaqueReading
  | { kind: "scalar"; value: Value }
  | { kind: "record"; fields: ReadonlyMap<string, Reading> }
  | { kind: "list"; elements: readonly Reading[] };

export const isSameReading = (left: Reading, right: Reading): boolean => {
  if (left.kind === "scalar") {
    return right.kind === "scalar" && left.value.text === right.value.text;
  }
  if (left.kind === "list") {
    return (
      right.kind === "list" &&
      left.elements.length === right.elements.length &&
      left.elements.every((element, index) => isSameReading(element, right.elements[index]))
    );
  }
  if (left.kind === "record") {
    return (
      right.kind === "record" &&
      left.fields.size === right.fields.size &&
      [...left.fields].every((entry) => {
        const other = right.fields.get(entry[0]);
        return other !== undefined && isSameReading(entry[1], other);
      })
    );
  }
  return right.kind === "opaque";
};

export const formatReading = (reading: Reading): string =>
  reading.kind === "scalar"
    ? reading.value.text
    : reading.kind === "record"
      ? `[${Array.from(reading.fields, (field) => `${field[0]} |-> ${formatReading(field[1])}`).join(", ")}]`
      : reading.kind === "list"
        ? `<<${reading.elements.map(formatReading).join(", ")}>>`
        : reading.name;

const ERROR_NAMES = [
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "Error",
] as const;

export const createReader = (
  heap: Heap,
  getFresh: (name: string) => string,
  isProjectFile: (fileName: string) => boolean,
) => {
  const createOpaque = (): OpaqueReading => ({ kind: "opaque", name: getFresh("anyValue") });

  const readProperty = (property: Property | undefined, holders: readonly JsObject[]) =>
    property?.kind === "data" ? read(property.value, holders) : createOpaque();

  const read = (stored: Stored, holders: readonly JsObject[] = []): Reading => {
    const value = heap.resolve(stored);
    if (isUnknown(value)) return createOpaque();
    if (value instanceof Symbolic) return { kind: "scalar", value: value.value };
    if (value === undefined) {
      return { kind: "scalar", value: getConstant("undefined", heap.node) };
    }
    if (typeof value === "boolean") return { kind: "scalar", value: value ? TRUE : FALSE };
    if (typeof value === "bigint") return { kind: "scalar", value: getNumber(value) };
    if (typeof value === "number") {
      return Number.isInteger(value)
        ? { kind: "scalar", value: getNumber(BigInt(value)) }
        : createOpaque();
    }
    if (typeof value === "string") {
      return isTlaString(value)
        ? { kind: "scalar", value: getConstant(value, heap.node) }
        : createOpaque();
    }
    if (!(value instanceof JsObject) || holders.includes(value) || value.host !== undefined) {
      return createOpaque();
    }
    const inner = [...holders, value];
    const entries = [...value.properties];
    if (value.className === "Array" && value.prototype === heap.getPrototype("Array")) {
      const elements = getElements(value);
      return entries.length === elements.length + 1
        ? {
            kind: "list",
            elements: elements.map((_element, index) =>
              readProperty(value.properties.get(String(index)), inner),
            ),
          }
        : createOpaque();
    }
    const isRecord =
      value.className === "Object" &&
      value.prototype === heap.getPrototype("Object") &&
      entries.length > 0 &&
      entries.every(
        (entry) =>
          typeof entry[0] === "string" &&
          isFieldName(entry[0]) &&
          entry[1].kind === "data" &&
          entry[1].isEnumerable,
      );
    return isRecord
      ? {
          kind: "record",
          fields: new Map(
            entries.map((entry) => [String(entry[0]), readProperty(entry[1], inner)]),
          ),
        }
      : createOpaque();
  };

  const readError = (error: JsValue): Reading => {
    let prototype = error instanceof JsObject ? error.prototype : null;
    while (prototype !== null) {
      const known = ERROR_NAMES.find((name) => heap.getPrototype(name) === prototype);
      const property = prototype.properties.get("constructor");
      const constructor = property?.kind === "data" ? property.value : undefined;
      const declared = constructor instanceof JsObject ? constructor.codeNode : undefined;
      const name =
        known ??
        (declared !== undefined &&
        ts.isClassLike(declared) &&
        isProjectFile(declared.getSourceFile().fileName)
          ? declared.name?.text
          : undefined);
      if (name !== undefined) {
        return { kind: "scalar", value: getConstant(name, heap.node) };
      }
      prototype = prototype.prototype;
    }
    return createOpaque();
  };

  const holdsFunction = (value: JsValue, isProject: boolean) => {
    const held = new Set<JsObject>();
    const waiting: Stored[] = [value];
    while (waiting.length > 0) {
      const resolved = heap.resolve(waiting.pop());
      if (!(resolved instanceof JsObject) || held.has(resolved)) continue;
      held.add(resolved);
      const node = resolved.codeNode;
      if (node !== undefined && (!isProject || isProjectFile(node.getSourceFile().fileName))) {
        return true;
      }
      waiting.push(...listParts({ ...resolved, prototype: null }));
    }
    return false;
  };

  return { read, readError, holdsFunction };
};
