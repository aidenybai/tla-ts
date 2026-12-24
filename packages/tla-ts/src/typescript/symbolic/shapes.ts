import { getPresent } from "../../get-present";
import { createNames } from "../names";
import { formatProofString } from "../proof-domains";
import { atom, FALSE, getNumber, simple, TRUE, type Value } from "../proof-values";
import type { Heap } from "./heap";
import { isPrimitive, isSame, JsObject, Symbolic, type JsValue, type SymbolicType } from "./values";

interface PrimitiveShape {
  kind: "primitive";
  type: SymbolicType;
}

interface ConstantShape {
  kind: "constant";
  value: JsValue;
}

interface RecordShape {
  kind: "record";
  /** Whether the object is frozen in every state. */
  isFrozen: boolean;
  fields: readonly { name: string; shape: Shape }[];
}

/** What a place of the state holds in every state. */
export type Shape = PrimitiveShape | ConstantShape | RecordShape;

const DOMAINS = { number: "Int", boolean: "BOOLEAN", string: "STRING" } satisfies Record<
  SymbolicType,
  string
>;

const isFieldName = (name: string) => createNames(new Set()).getFresh(name) === name;

/** Whether every state gives a shape's place the same value. */
export const isConstantShape = (shape: Shape): boolean =>
  shape.kind === "constant" ||
  (shape.kind === "record" && shape.fields.every((field) => isConstantShape(field.shape)));

const getKeptFields = (shape: RecordShape) =>
  shape.fields.filter((field) => !isConstantShape(field.shape));

export const createShapes = (heap: Heap) => {
  const copied = new Set<JsObject>();

  const getRecord = (object: JsObject): RecordShape => {
    if (object.className !== "Object" || object.prototype !== heap.getPrototype("Object")) {
      throw heap.refuse(
        `one ${object.className} as a value of the state: keep numbers, strings, booleans and plain objects of them in it`,
      );
    }
    if (heap.isOld(object)) copied.add(object);
    const properties = [...object.properties].map((entry) => {
      const key = entry[0];
      const property = entry[1];
      if (property.kind === "accessor" || !property.isEnumerable || typeof key === "symbol") {
        throw heap.refuse(`the property ${String(key)} of an object in the state`);
      }
      if (!isFieldName(key)) throw heap.refuse(`the field ${key}, whose name TLA+ lacks`);
      return { name: key, property };
    });
    return {
      kind: "record",
      isFrozen: heap.isLocked(object),
      fields: properties.map((field) => ({
        name: field.name,
        shape: getShape(field.property.value),
      })),
    };
  };

  const getShape = (value: JsValue): Shape => {
    if (value instanceof Symbolic) return { kind: "primitive", type: value.type };
    if (isPrimitive(value) || (value instanceof JsObject && heap.isOld(value))) {
      return { kind: "constant", value };
    }
    if (value instanceof JsObject) return getRecord(value);
    throw heap.refuse(
      "a quotient in the state, which may not be an integer: round it with Math.trunc or Math.floor",
    );
  };

  const widen = (shape: Shape): Shape => {
    if (shape.kind !== "constant") return shape;
    const value = shape.value;
    if (value instanceof JsObject) return getRecord(value);
    if (typeof value === "string" || typeof value === "boolean") {
      return { kind: "primitive", type: typeof value === "string" ? "string" : "boolean" };
    }
    if (typeof value === "number" && Number.isInteger(value)) {
      return { kind: "primitive", type: "number" };
    }
    throw heap.refuse(`${String(value)} in a value of the state that changes`);
  };

  const join = (left: Shape, right: Shape): Shape => {
    if (left.kind === "constant" && right.kind === "constant" && isSame(left.value, right.value)) {
      return left;
    }
    const first = widen(left);
    const second = widen(right);
    if (first.kind === "primitive" && second.kind === "primitive" && first.type === second.type) {
      return first;
    }
    if (first.kind !== "record" || second.kind !== "record") {
      throw heap.refuse("a value of the state whose type changes");
    }
    if (
      first.fields.map((field) => field.name).join() !==
      second.fields.map((field) => field.name).join()
    ) {
      throw heap.refuse("an object of the state whose fields or their order change");
    }
    return {
      kind: "record",
      isFrozen: first.isFrozen && second.isFrozen,
      fields: first.fields.map((field, index) => ({
        name: field.name,
        shape: join(field.shape, second.fields[index].shape),
      })),
    };
  };

  const open = (shape: Shape, term: string): JsValue => {
    if (shape.kind === "constant") return shape.value;
    if (shape.kind === "primitive") return new Symbolic(shape.type, simple(term));
    const object = heap.createPlain(
      shape.fields.map((field) => [field.name, open(field.shape, `${term}.${field.name}`)]),
    );
    if (shape.isFrozen) heap.freeze(object);
    object.term = term;
    return object;
  };

  const isCovering = (left: Shape, right: Shape): boolean =>
    left.kind === "constant"
      ? right.kind === "constant" && isSame(left.value, right.value)
      : left.kind === "primitive"
        ? right.kind === "primitive" && left.type === right.type
        : right.kind === "record" &&
          (right.isFrozen || !left.isFrozen) &&
          left.fields.length === right.fields.length &&
          left.fields.every(
            (field, index) =>
              field.name === right.fields[index].name &&
              isCovering(field.shape, right.fields[index].shape),
          );

  const getTerm = (shape: Shape, value: JsValue): Value => {
    if (value instanceof Symbolic) return value.value;
    if (typeof value === "number") return getNumber(BigInt(value));
    if (typeof value === "boolean") return value ? TRUE : FALSE;
    if (typeof value === "string") return simple(formatProofString(value, heap.node));
    if (shape.kind !== "record" || !(value instanceof JsObject)) {
      throw heap.refuse("a value of the state");
    }
    if (value.term !== undefined && isCovering(shape, getShape(value))) return simple(value.term);
    const fields = getKeptFields(shape).map((field) => {
      const property = getPresent(value.properties.get(field.name));
      return `${field.name} |-> ${getTerm(field.shape, property.kind === "data" ? property.value : undefined).text}`;
    });
    return atom(`[${fields.join(", ")}]`);
  };

  const getDomain = (shape: Shape): string => {
    if (shape.kind === "primitive") return DOMAINS[shape.type];
    if (shape.kind === "constant") throw heap.refuse("a value that every state shares");
    return `[${getKeptFields(shape)
      .map((field) => `${field.name}: ${getDomain(field.shape)}`)
      .join(", ")}]`;
  };

  return { copied, getShape, join, open, getTerm, getDomain, isCovering };
};
