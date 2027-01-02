import { mapRange } from "./js-tla-canonical";
import { FIELDS, getField } from "./step-engine/heap";
import {
  finishLazyRange,
  isFunctionValue,
  LazyRangeFunction,
  toFiniteFunction,
  VALUE_LAZY_RANGE,
  type FunctionValue,
  type Value,
} from "./values";

const REFERENCE_FIELDS = ["value", "get", "set"] as const;

const isReference = (value: Value | undefined): value is FunctionValue =>
  value !== undefined && isFunctionValue(value) && getField(value, FIELDS.type) === "object";

const getRange = (value: Value | undefined) =>
  value !== undefined && isFunctionValue(value) ? toFiniteFunction(value).range : [];

export class MovedObject extends LazyRangeFunction implements FunctionValue {
  readonly kind = "Function";
  domain: Value[];
  hash = 0;
  fingerprint = 0;
  writtenKeys: Value[] | undefined;
  functionClass: FunctionValue["functionClass"];
  shape: number;
  flags = VALUE_LAZY_RANGE;
  readonly source: FunctionValue;
  readonly offset: number;
  readonly page: number;
  made: FunctionValue | undefined = undefined;

  constructor(source: FunctionValue, offset: number, page: number) {
    super();
    this.domain = source.domain;
    this.writtenKeys = source.writtenKeys;
    this.functionClass = source.functionClass;
    this.shape = source.shape;
    this.source = source;
    this.offset = offset;
    this.page = page;
  }

  get range(): Value[] {
    if (this.made === undefined) {
      this.made = mapRange(this.source, (field, name) => this.moveField(field, name));
      finishLazyRange(this, this.made);
    }
    return this.made.range;
  }

  getSharedParts() {
    return { keys: [], items: [] };
  }

  visitIds(visit: (id: number) => void) {
    const add = (value: Value | undefined) => {
      const id = isReference(value) ? getField(value, FIELDS.id) : undefined;
      if (typeof id === "number") visit(id + this.offset);
    };
    add(getField(this.source, FIELDS.proto));
    const slots = getField(this.source, FIELDS.slots);
    add(getField(slots, FIELDS.stackGet));
    add(getField(slots, FIELDS.stackSet));
    for (const bucket of getRange(getField(this.source, FIELDS.props))) {
      for (const descriptor of getRange(bucket)) {
        for (const name of REFERENCE_FIELDS) add(getField(descriptor, FIELDS[name]));
      }
    }
  }

  private moveReference(value: Value) {
    return isReference(value)
      ? mapRange(value, (field, name) =>
          name === "id" && typeof field === "number" ? field + this.offset : field,
        )
      : value;
  }

  private moveField(field: Value, name: Value) {
    if (name === "proto") return this.moveReference(field);
    if (name === "props") {
      return mapRange(field, (bucket) =>
        mapRange(bucket, (descriptor) =>
          mapRange(descriptor, (value) => this.moveReference(value)),
        ),
      );
    }
    if (name !== "slots") return field;
    const pageField = getField(this.source, FIELDS.class) === "builtin" ? "realm" : "page";
    return mapRange(field, (slot, slotName) => {
      if (slotName === pageField) return this.page;
      return slotName === "stackGet" || slotName === "stackSet" ? this.moveReference(slot) : slot;
    });
  }
}
