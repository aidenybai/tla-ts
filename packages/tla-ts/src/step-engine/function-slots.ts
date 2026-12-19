import type { Value } from "../values";
import { FIELDS, getField, getFieldOf, getList, getNumber } from "./heap";

interface NClassField {
  record: Value;
  key: Value;
  initializers: Value;
  init: Value;
  extra: Value;
}

interface ClassElements {
  hasPrivateMethods: boolean;
  initializers: Value | undefined;
  fields: NClassField[];
}

export const getClassElements = (slots: Value): ClassElements => {
  const methods = getField(slots, FIELDS.privateMethods);
  const fields = getField(slots, FIELDS.fields);
  return {
    hasPrivateMethods: methods !== undefined && getList(methods).length > 0,
    initializers: getField(slots, FIELDS.initializers),
    fields: (fields === undefined ? [] : getList(fields)).map((record) => ({
      record,
      key: getFieldOf(
        record,
        getField(record, FIELDS.kind) === "accessor" ? FIELDS.storage : FIELDS.key,
      ),
      initializers: getFieldOf(record, FIELDS.initializers),
      init: getFieldOf(record, FIELDS.init),
      extra: getFieldOf(record, FIELDS.extra),
    })),
  };
};

export class NFunctionSlots {
  readonly slots: Value;
  readonly realm: Value;
  readonly bodyId: number;
  readonly isBare: boolean;
  readonly environment: number;
  readonly priv: Value;
  readonly thisMode: Value;
  readonly isClassConstructor: boolean;
  readonly isBaseConstructor: boolean;
  readonly classElements: ClassElements;

  constructor(slots: Value) {
    this.slots = slots;
    this.realm = getFieldOf(slots, FIELDS.realm);
    const body = getFieldOf(slots, FIELDS.body);
    this.bodyId = getNumber(getFieldOf(body, FIELDS.id));
    this.isBare = getField(body, FIELDS.bare) === true;
    this.environment = getNumber(getFieldOf(slots, FIELDS.env));
    this.priv = getFieldOf(slots, FIELDS.priv);
    this.thisMode = getFieldOf(slots, FIELDS.thisMode);
    this.isClassConstructor = getFieldOf(slots, FIELDS.classCtor) === true;
    this.isBaseConstructor = getField(slots, FIELDS.ctorKind) === "base";
    this.classElements = getClassElements(slots);
  }
}
