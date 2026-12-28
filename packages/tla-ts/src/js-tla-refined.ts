import { defineLazyOperator, getThunk } from "./builtins";
import { createHeapReader, get, getList, hasField } from "./js-tla-canonical";
import { createField, FIELDS } from "./step-engine/heap";
import {
  createRecord,
  createTuple,
  findKeyPosition,
  toFiniteFunction,
  type Value,
  valuesEqual,
} from "./values";

const NAMED_BUCKET = -1;
const DEEPEST_SHOWN = 64;
const ARGUMENTS_DATA = createField("argumentsData");
const NONE = createField("none");
const PLAIN_PROTOTYPES = [
  createField("ObjectPrototype"),
  createField("ArrayPrototype"),
  createField("SetPrototype"),
  createField("MapPrototype"),
];
const FUNCTION_CLASSES = new Set<Value>(["function", "builtin", "bound"]);

const createKey = (name: string) =>
  createRecord([
    ["type", "string"],
    ["value", createTuple([...name].map((unit) => unit.charCodeAt(0)))],
  ]);

const CONSTRUCTOR_KEY = createKey("constructor");
const LENGTH_KEY = createKey("length");
const NAME_KEY = createKey("name");
const PROTOTYPE_KEY = createKey("prototype");

interface ShownState {
  getObject: (id: number) => Value;
  plainPrototypes: Value[];
}

const createShownState = (state: Value): ShownState => {
  const realm = get(state, FIELDS.realm);
  return {
    getObject: createHeapReader(get(state, FIELDS.objs)),
    plainPrototypes: PLAIN_PROTOTYPES.map((field) => get(realm, field)),
  };
};

const isMark = (value: Value) => typeof value === "object" && value.kind === "ModelValue";

const getObjectOf = (state: ShownState, reference: Value) =>
  state.getObject(Number(get(reference, FIELDS.id)));

const getNamedValue = (object: Value, key: Value) => {
  const props = toFiniteFunction(get(object, FIELDS.props));
  const bucketPosition = findKeyPosition(props, NAMED_BUCKET);
  if (bucketPosition === -1) return undefined;
  const bucket = toFiniteFunction(props.range[bucketPosition]);
  const position = findKeyPosition(bucket, key);
  if (position === -1) return undefined;
  const value = get(bucket.range[position], FIELDS.value);
  return isMark(value) ? undefined : value;
};

const getConstructor = (state: ShownState, prototypeId: Value) => {
  const reference = getNamedValue(state.getObject(Number(prototypeId)), CONSTRUCTOR_KEY);
  if (reference === undefined || get(reference, FIELDS.type) !== "object") return undefined;
  const constructor = getObjectOf(state, reference);
  const prototype = getNamedValue(constructor, PROTOTYPE_KEY);
  return FUNCTION_CLASSES.has(get(constructor, FIELDS.class)) &&
    get(constructor, FIELDS.class) !== "bound" &&
    prototype !== undefined &&
    get(prototype, FIELDS.type) === "object" &&
    get(prototype, FIELDS.id) === prototypeId
    ? constructor
    : undefined;
};

const doesInheritOnlyFunctions = (state: ShownState, object: Value) => {
  let reference = get(object, FIELDS.proto);
  while (get(reference, FIELDS.type) !== "null") {
    const id = get(reference, FIELDS.id);
    if (state.plainPrototypes.includes(id)) return true;
    const prototype = state.getObject(Number(id));
    if (get(prototype, FIELDS.class) === "proxy") return false;
    if (getConstructor(state, id) === undefined) return false;
    const buckets = toFiniteFunction(get(prototype, FIELDS.props)).range;
    for (let position = 0; position < buckets.length; position++) {
      const descriptors = toFiniteFunction(buckets[position]).range;
      for (let index = 0; index < descriptors.length; index++) {
        const value = get(descriptors[index], FIELDS.value);
        if (isMark(value)) continue;
        if (get(value, FIELDS.type) !== "object") return false;
        if (!FUNCTION_CLASSES.has(get(getObjectOf(state, value), FIELDS.class))) return false;
      }
    }
    reference = get(prototype, FIELDS.proto);
  }
  return true;
};

const hasPrivateField = (object: Value) => {
  const entries = getList(get(object, FIELDS.privs));
  for (let index = 0; index < entries.length; index++) {
    if (get(entries[index], FIELDS.kind) === "field") return true;
  }
  return false;
};

const isDenseArray = (object: Value) => {
  const props = toFiniteFunction(get(object, FIELDS.props));
  const length = getNamedValue(object, LENGTH_KEY);
  if (length === undefined) return false;
  let count = 0;
  for (let position = 0; position < props.domain.length; position++) {
    const size = toFiniteFunction(props.range[position]).domain.length;
    if (props.domain[position] !== NAMED_BUCKET) count += size;
    else if (size !== 1) return false;
  }
  const number = get(length, FIELDS.value);
  return get(number, FIELDS.k) === "int" && get(number, FIELDS.i) === count;
};

const areClassesSame = (
  left: ShownState,
  leftProto: Value,
  right: ShownState,
  rightProto: Value,
) => {
  const leftType = get(leftProto, FIELDS.type);
  if (leftType !== get(rightProto, FIELDS.type)) return false;
  if (leftType === "null") return true;
  const leftId = get(leftProto, FIELDS.id);
  const rightId = get(rightProto, FIELDS.id);
  const isLeftPlain = left.plainPrototypes.includes(leftId);
  if (isLeftPlain || right.plainPrototypes.includes(rightId)) {
    return isLeftPlain && right.plainPrototypes.includes(rightId);
  }
  const leftConstructor = getConstructor(left, leftId);
  const rightConstructor = getConstructor(right, rightId);
  if (leftConstructor === undefined || rightConstructor === undefined) return false;
  if (leftConstructor === rightConstructor) return true;
  const leftSlots = get(leftConstructor, FIELDS.slots);
  const rightSlots = get(rightConstructor, FIELDS.slots);
  const leftName = getNamedValue(leftConstructor, NAME_KEY);
  const rightName = getNamedValue(rightConstructor, NAME_KEY);
  return (
    get(leftConstructor, FIELDS.class) === get(rightConstructor, FIELDS.class) &&
    hasField(leftSlots, FIELDS.sourceText) &&
    hasField(rightSlots, FIELDS.sourceText) &&
    valuesEqual(get(leftSlots, FIELDS.sourceText), get(rightSlots, FIELDS.sourceText)) &&
    leftName !== undefined &&
    rightName !== undefined &&
    get(leftName, FIELDS.type) === "string" &&
    get(rightName, FIELDS.type) === "string" &&
    valuesEqual(get(leftName, FIELDS.value), get(rightName, FIELDS.value))
  );
};

const isHostValue = (value: Value) => toFiniteFunction(value).domain.length !== 2;

const isExactKey = (value: Value) => {
  const type = get(value, FIELDS.type);
  return type === "string"
    ? !isHostValue(value)
    : type === "number" && !isHostValue(value) && get(get(value, FIELDS.value), FIELDS.k) === "int";
};

const isSameKey = (left: Value, right: Value) => {
  const type = get(left, FIELDS.type);
  if (type !== get(right, FIELDS.type)) return false;
  const leftValue = get(left, FIELDS.value);
  const rightValue = get(right, FIELDS.value);
  return type === "string"
    ? valuesEqual(leftValue, rightValue)
    : get(leftValue, FIELDS.i) === get(rightValue, FIELDS.i);
};

const hasExactElements = (object: Value) => {
  const elements = getList(get(get(object, FIELDS.slots), FIELDS.setData));
  for (let index = 0; index < elements.length; index++) {
    if (!isMark(elements[index]) && !isExactKey(elements[index])) return false;
  }
  return true;
};

const hasExactKeys = (entries: Value[]) => {
  for (let index = 0; index < entries.length; index++) {
    if (!isMark(entries[index]) && !isExactKey(get(entries[index], FIELDS.key))) return false;
  }
  return true;
};

const hasNoProperty = (object: Value) => {
  const buckets = toFiniteFunction(get(object, FIELDS.props)).range;
  for (let position = 0; position < buckets.length; position++) {
    if (toFiniteFunction(buckets[position]).domain.length > 0) return false;
  }
  return true;
};

const findEntry = (entries: Value[], key: Value, start: number) => {
  for (let offset = 0; offset < entries.length; offset++) {
    const index = (start + offset) % entries.length;
    if (!isMark(entries[index]) && isSameKey(get(entries[index], FIELDS.key), key)) return index;
  }
  return -1;
};

const arePropertiesWhole = (state: ShownState, object: Value, isArray: boolean, depth: number) => {
  const props = toFiniteFunction(get(object, FIELDS.props));
  for (let position = 0; position < props.domain.length; position++) {
    if (isArray && props.domain[position] === NAMED_BUCKET) continue;
    const bucket = toFiniteFunction(props.range[position]);
    for (let index = 0; index < bucket.domain.length; index++) {
      const descriptor = bucket.range[index];
      if (!isArray) {
        if (get(bucket.domain[index], FIELDS.type) !== "string") return false;
        if (get(get(descriptor, FIELDS.enumerable), FIELDS.value) !== true) return false;
      }
      if (!isShownWhole(state, get(descriptor, FIELDS.value), depth)) return false;
    }
  }
  return true;
};

const areEntriesWhole = (state: ShownState, entries: Value[], depth: number) => {
  if (!hasExactKeys(entries)) return false;
  for (let index = 0; index < entries.length; index++) {
    if (!isMark(entries[index]) && !isShownWhole(state, get(entries[index], FIELDS.value), depth)) {
      return false;
    }
  }
  return true;
};

const isShownWhole = (state: ShownState, value: Value, depth: number): boolean => {
  if (depth > DEEPEST_SHOWN || isMark(value)) return false;
  const type = get(value, FIELDS.type);
  if (type === "undefined" || type === "null" || type === "boolean") return true;
  if (type === "string" || type === "number") return !isHostValue(value);
  if (type !== "object") return false;
  const object = getObjectOf(state, value);
  const slots = get(object, FIELDS.slots);
  if (
    hasField(slots, ARGUMENTS_DATA) ||
    hasField(object, FIELDS.randomKeys) ||
    hasPrivateField(object) ||
    !doesInheritOnlyFunctions(state, object)
  ) {
    return false;
  }
  switch (get(object, FIELDS.class)) {
    case "ordinary":
      return hasField(slots, NONE) && arePropertiesWhole(state, object, false, depth + 1);
    case "array":
      return isDenseArray(object) && arePropertiesWhole(state, object, true, depth + 1);
    case "set":
      return hasNoProperty(object) && hasExactElements(object);
    case "map":
      return (
        hasNoProperty(object) &&
        areEntriesWhole(state, getList(get(slots, FIELDS.mapData)), depth + 1)
      );
    default:
      return false;
  }
};

const areEntriesKept = (
  left: ShownState,
  leftObject: Value,
  right: ShownState,
  rightObject: Value,
  depth: number,
) => {
  const leftEntries = getList(get(get(leftObject, FIELDS.slots), FIELDS.mapData));
  const rightEntries = getList(get(get(rightObject, FIELDS.slots), FIELDS.mapData));
  if (!hasExactKeys(leftEntries) || !hasExactKeys(rightEntries)) return false;
  let next = 0;
  for (let index = 0; index < leftEntries.length; index++) {
    const entry = leftEntries[index];
    if (isMark(entry)) continue;
    const position = findEntry(rightEntries, get(entry, FIELDS.key), next);
    if (position === -1) continue;
    next = position + 1;
    if (
      !areKindsKept(
        left,
        get(entry, FIELDS.value),
        right,
        get(rightEntries[position], FIELDS.value),
        depth,
      )
    ) {
      return false;
    }
  }
  return true;
};

const arePropertiesKept = (
  left: ShownState,
  leftObject: Value,
  right: ShownState,
  rightObject: Value,
  depth: number,
) => {
  const isArray = get(leftObject, FIELDS.class) === "array";
  const leftProps = toFiniteFunction(get(leftObject, FIELDS.props));
  const rightProps = toFiniteFunction(get(rightObject, FIELDS.props));
  for (let position = 0; position < leftProps.domain.length; position++) {
    if (isArray && leftProps.domain[position] === NAMED_BUCKET) continue;
    const leftBucket = toFiniteFunction(leftProps.range[position]);
    const rightPosition = findKeyPosition(rightProps, leftProps.domain[position]);
    if (rightPosition === -1) continue;
    const rightBucket = toFiniteFunction(rightProps.range[rightPosition]);
    for (let index = 0; index < leftBucket.domain.length; index++) {
      const key = leftBucket.domain[index];
      const descriptor = leftBucket.range[index];
      const rightIndex =
        rightBucket.domain[index] === key ? index : findKeyPosition(rightBucket, key);
      if (
        rightIndex !== -1 &&
        !areKindsKept(
          left,
          get(descriptor, FIELDS.value),
          right,
          get(rightBucket.range[rightIndex], FIELDS.value),
          depth,
        )
      ) {
        return false;
      }
    }
  }
  return true;
};

const areKindsKept = (
  left: ShownState,
  leftValue: Value,
  right: ShownState,
  rightValue: Value,
  depth: number,
): boolean => {
  if (depth > DEEPEST_SHOWN) return false;
  if (leftValue === rightValue && get(leftValue, FIELDS.type) !== "object") return true;
  const leftType = get(leftValue, FIELDS.type);
  const rightType = get(rightValue, FIELDS.type);
  if (leftType !== rightType) {
    if (leftType === "number" && rightType === "string") return isExactKey(leftValue);
    if (leftType === "string" && rightType === "number") return isExactKey(rightValue);
    return true;
  }
  if (leftType === "undefined" || leftType === "null" || leftType === "boolean") return true;
  if (leftType === "string") return true;
  if (leftType === "number") {
    return (
      (get(get(leftValue, FIELDS.value), FIELDS.k) === "nzero") ===
      (get(get(rightValue, FIELDS.value), FIELDS.k) === "nzero")
    );
  }
  if (leftType !== "object") return false;
  const leftObject = getObjectOf(left, leftValue);
  const rightObject = getObjectOf(right, rightValue);
  const shownClass = get(leftObject, FIELDS.class);
  if (
    shownClass !== get(rightObject, FIELDS.class) ||
    !areClassesSame(left, get(leftObject, FIELDS.proto), right, get(rightObject, FIELDS.proto))
  ) {
    return false;
  }
  if (shownClass === "set") return hasExactElements(leftObject) && hasExactElements(rightObject);
  if (shownClass === "map") {
    return areEntriesKept(left, leftObject, right, rightObject, depth + 1);
  }
  return (
    (shownClass !== "array" || (isDenseArray(leftObject) && isDenseArray(rightObject))) &&
    arePropertiesKept(left, leftObject, right, rightObject, depth + 1)
  );
};

export const JS_TLA_REFINED_OPERATORS = [
  defineLazyOperator(
    "ShownWhole",
    3,
    (args) =>
      isShownWhole(
        createShownState(getThunk(args, 0, "ShownWhole")()),
        getThunk(args, 1, "ShownWhole")(),
        0,
      ) || getThunk(args, 2, "ShownWhole")(),
  ),
  defineLazyOperator(
    "KindsKept",
    5,
    (args) =>
      areKindsKept(
        createShownState(getThunk(args, 0, "KindsKept")()),
        getThunk(args, 1, "KindsKept")(),
        createShownState(getThunk(args, 2, "KindsKept")()),
        getThunk(args, 3, "KindsKept")(),
        0,
      ) || getThunk(args, 4, "KindsKept")(),
  ),
];
