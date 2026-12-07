import {
  applyFunction,
  compareValues,
  createSortedRecord,
  findKeyPosition,
  getFieldSlots,
  getRecordShape,
  getShape,
  getSequenceElements,
  isElementOf,
  type FunctionValue,
  type Value,
} from "../values";
import { TlaStepEngineFallback } from "../errors";

export const NAMED_BUCKET = -1;

export const createShape = (written: string[]) => {
  const order = written
    .map((_entry, index) => index)
    .sort((left, right) => compareValues(written[left], written[right]));
  const names = order.map((index) => written[index]);
  const shape = getRecordShape(names);
  const writtenKeys = names.some((name, index) => name !== written[index]) ? written : undefined;
  const make = (values: Value[]) => {
    const record = createSortedRecord(
      names,
      order.map((index) => values[index]),
      shape,
    );
    if (writtenKeys !== undefined) record.writtenKeys = writtenKeys;
    return record;
  };
  return Object.assign(make, { names, shape, writtenKeys });
};

export type Shape = ReturnType<typeof createShape>;

const isFunctionValue = (value: Value | undefined): value is FunctionValue =>
  typeof value === "object" && value.kind === "Function";

export const getField = (record: Value | undefined, name: string): Value | undefined => {
  if (!isFunctionValue(record)) return undefined;
  if (getShape(record) > 0) {
    const slot = getFieldSlots(name)[record.shape];
    return slot >= 0 ? record.range[slot] : undefined;
  }
  const domain = record.domain;
  for (let index = 0; index < domain.length; index++) {
    if (domain[index] === name) return record.range[index];
  }
  return undefined;
};

export const getFieldOf = (record: Value | undefined, name: string): Value => {
  const value = getField(record, name);
  if (value === undefined) throw new TlaStepEngineFallback(`a record without ${name}`);
  return value;
};

export const getList = (value: Value): Value[] => {
  const elements = isFunctionValue(value) ? getSequenceElements(value) : undefined;
  if (elements === undefined) throw new TlaStepEngineFallback("a list that isn't a tuple");
  return elements;
};

export const getNumber = (value: unknown): number => {
  if (typeof value !== "number") throw new TlaStepEngineFallback("a number that isn't an integer");
  return value;
};

export const getString = (value: unknown): string => {
  if (typeof value !== "string") throw new TlaStepEngineFallback("a string that isn't one");
  return value;
};

export const getFunction = (value: Value | undefined): FunctionValue => {
  if (!isFunctionValue(value)) throw new TlaStepEngineFallback("a lazy function");
  return value;
};

export const lookup = (value: Value, key: Value): Value | undefined => {
  if (typeof value === "object" && value.kind === "LazyFunction" && !value.isApplicationObserved) {
    return isElementOf(key, value.domain) ? applyFunction(value, key) : undefined;
  }
  if (!isFunctionValue(value)) throw new TlaStepEngineFallback("a lazy function");
  if (value.domain.length === 0) return undefined;
  const position = findKeyPosition(value, key);
  return position === -1 ? undefined : value.range[position];
};

export const getUnitsKey = (units: Value): string => {
  const elements = getList(units);
  let text = "";
  for (let index = 0; index < elements.length; index++) {
    text += String.fromCharCode(getNumber(elements[index]));
  }
  return text;
};

export const getPropertyKey = (key: Value): string => {
  const type = getField(key, "type");
  if (type === "string") return `s${getUnitsKey(getFieldOf(key, "value"))}`;
  if (type === "symbol") return `y${getNumber(getField(key, "id"))}`;
  throw new TlaStepEngineFallback("a property key of another type");
};

const INDEX_LIMIT = [52, 50, 57, 52, 57, 54, 55, 50, 57, 53];

export const getBucket = (key: string) => {
  if (key.charCodeAt(0) !== 115 || key.length === 1 || key.length > 11) return NAMED_BUCKET;
  const length = key.length - 1;
  for (let index = 1; index < key.length; index++) {
    const unit = key.charCodeAt(index);
    if (unit < 48 || unit > 57) return NAMED_BUCKET;
  }
  if (length > 1 && key.charCodeAt(1) === 48) return NAMED_BUCKET;
  if (length === INDEX_LIMIT.length) {
    for (let index = 0; index < length; index++) {
      const unit = key.charCodeAt(index + 1);
      if (unit !== INDEX_LIMIT[index]) {
        if (unit > INDEX_LIMIT[index]) return NAMED_BUCKET;
        break;
      }
      if (index === length - 1) return NAMED_BUCKET;
    }
  }
  return length <= 2 ? 0 : Number(key.slice(1, -2));
};
