import { defineLazyOperator, getThunk } from "./builtins";
import { createHeapReader, decodeJsStringRecord, get, getList, hasField } from "./js-tla-canonical";
import { createField, FIELDS } from "./step-engine/heap";
import {
  createRecord,
  createTuple,
  findKeyPosition,
  getValueFingerprint,
  getValueHash,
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

const PLAIN_KINDS = createTuple([]);
const NEGATIVE_ZERO_KINDS = createTuple(["-0"]);
const NUMBER_KINDS = createTuple(["number"]);
const STRING_KINDS = createTuple(["string"]);
const SMALLEST_LARGE_INTEGER = 2 ** 30;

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

const isHostValue = (value: Value) => toFiniteFunction(value).domain.length !== 2;

const isExactKey = (value: Value) => {
  const type = get(value, FIELDS.type);
  return type === "string"
    ? !isHostValue(value)
    : type === "number" && !isHostValue(value) && get(get(value, FIELDS.value), FIELDS.k) === "int";
};

const getKeyText = (key: Value) => decodeJsStringRecord(key, 0, Infinity) ?? "";

const hasExactElements = (object: Value) => {
  const elements = getList(get(get(object, FIELDS.slots), FIELDS.setData));
  for (let index = 0; index < elements.length; index++) {
    if (!isMark(elements[index]) && !isExactKey(elements[index])) return false;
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

const isTextOfNumber = (value: Value) => {
  const first = getList(get(value, FIELDS.value))[0];
  if (typeof first !== "number" || (first > 57 && first !== 73 && first !== 78)) return false;
  const text = getKeyText(value);
  const number = Number(text);
  return (
    String(number) === text &&
    !(Number.isInteger(number) && Math.abs(number) < SMALLEST_LARGE_INTEGER)
  );
};

const getPrimitiveKinds = (type: Value, value: Value) => {
  if (type === "undefined" || type === "null" || type === "boolean") return PLAIN_KINDS;
  if ((type !== "string" && type !== "number") || isHostValue(value)) return undefined;
  if (type === "string") return isTextOfNumber(value) ? STRING_KINDS : PLAIN_KINDS;
  const form = get(get(value, FIELDS.value), FIELDS.k);
  if (form === "int") return PLAIN_KINDS;
  return form === "nzero" ? NEGATIVE_ZERO_KINDS : NUMBER_KINDS;
};

const getClassLabel = (state: ShownState, object: Value, plainLabel: string): Value | undefined => {
  const proto = get(object, FIELDS.proto);
  const shownClass = get(object, FIELDS.class);
  if (get(proto, FIELDS.type) === "null") return `${shownClass} with no prototype`;
  const id = get(proto, FIELDS.id);
  if (state.plainPrototypes.includes(id)) return plainLabel;
  const constructor = getConstructor(state, id);
  if (constructor === undefined) return undefined;
  const slots = get(constructor, FIELDS.slots);
  const name = getNamedValue(constructor, NAME_KEY);
  return name !== undefined &&
    get(name, FIELDS.type) === "string" &&
    hasField(slots, FIELDS.sourceText)
    ? createTuple([
        shownClass,
        get(constructor, FIELDS.class),
        get(name, FIELDS.value),
        get(slots, FIELDS.sourceText),
      ])
    : undefined;
};

const createKinds = (label: Value, children: Value[]) => {
  if (label === "" && children.length === 0) return PLAIN_KINDS;
  children.unshift(label);
  return createTuple(children);
};

const getArrayKinds = (state: ShownState, object: Value, depth: number) => {
  const label = getClassLabel(state, object, "");
  if (label === undefined || !isDenseArray(object)) return undefined;
  const children: Value[] = [];
  const props = toFiniteFunction(get(object, FIELDS.props));
  for (let position = 0; position < props.domain.length; position++) {
    if (props.domain[position] === NAMED_BUCKET) continue;
    const bucket = toFiniteFunction(props.range[position]);
    for (let index = 0; index < bucket.domain.length; index++) {
      const kinds = getKinds(state, get(bucket.range[index], FIELDS.value), depth);
      if (kinds === undefined) return undefined;
      if (kinds !== PLAIN_KINDS) children.push(Number(getKeyText(bucket.domain[index])) + 1, kinds);
    }
  }
  return createKinds(label, children);
};

const getObjectKinds = (state: ShownState, object: Value, depth: number) => {
  let hasTextKey = false;
  const children: Value[] = [];
  const props = toFiniteFunction(get(object, FIELDS.props));
  for (let position = 0; position < props.domain.length; position++) {
    const isNamed = props.domain[position] === NAMED_BUCKET;
    const bucket = toFiniteFunction(props.range[position]);
    for (let index = 0; index < bucket.domain.length; index++) {
      const key = bucket.domain[index];
      const descriptor = bucket.range[index];
      if (get(key, FIELDS.type) !== "string") return undefined;
      if (get(get(descriptor, FIELDS.enumerable), FIELDS.value) !== true) return undefined;
      const kinds = getKinds(state, get(descriptor, FIELDS.value), depth);
      if (kinds === undefined) return undefined;
      hasTextKey ||= isNamed;
      if (kinds === PLAIN_KINDS) continue;
      const text = getKeyText(key);
      children.push(isNamed ? text : Number(text), kinds);
    }
  }
  const label = getClassLabel(state, object, hasTextKey ? "" : "object");
  return label === undefined ? undefined : createKinds(label, children);
};

const getMapKinds = (state: ShownState, object: Value, depth: number) => {
  const label = getClassLabel(state, object, "map");
  if (label === undefined || !hasNoProperty(object)) return undefined;
  const children: Value[] = [];
  const entries = getList(get(get(object, FIELDS.slots), FIELDS.mapData));
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (isMark(entry)) continue;
    const key = get(entry, FIELDS.key);
    if (!isExactKey(key)) return undefined;
    const kinds = getKinds(state, get(entry, FIELDS.value), depth);
    if (kinds === undefined) return undefined;
    if (kinds === PLAIN_KINDS) continue;
    children.push(
      get(key, FIELDS.type) === "string" ? getKeyText(key) : get(get(key, FIELDS.value), FIELDS.i),
      kinds,
    );
  }
  return createKinds(label, children);
};

const getKinds = (state: ShownState, value: Value, depth: number): Value | undefined => {
  if (depth > DEEPEST_SHOWN || isMark(value)) return undefined;
  const type = get(value, FIELDS.type);
  if (type !== "object") return getPrimitiveKinds(type, value);
  const object = getObjectOf(state, value);
  const slots = get(object, FIELDS.slots);
  if (
    hasField(slots, ARGUMENTS_DATA) ||
    hasField(object, FIELDS.randomKeys) ||
    hasPrivateField(object) ||
    !doesInheritOnlyFunctions(state, object)
  ) {
    return undefined;
  }
  switch (get(object, FIELDS.class)) {
    case "ordinary":
      return hasField(slots, NONE) ? getObjectKinds(state, object, depth + 1) : undefined;
    case "array":
      return getArrayKinds(state, object, depth + 1);
    case "map":
      return getMapKinds(state, object, depth + 1);
    case "set": {
      const label = getClassLabel(state, object, "");
      return label !== undefined && hasNoProperty(object) && hasExactElements(object)
        ? createKinds(label, [])
        : undefined;
    }
    default:
      return undefined;
  }
};

const areLabelsSame = (left: Value, right: Value) => {
  if (typeof left === "string" || typeof right === "string") return left === right;
  const leftParts = getList(left);
  const rightParts = getList(right);
  return (
    leftParts[0] === rightParts[0] &&
    leftParts[1] === rightParts[1] &&
    valuesEqual(leftParts[2], rightParts[2]) &&
    valuesEqual(leftParts[3], rightParts[3])
  );
};

const mayBeSame = (left: Value, right: Value) =>
  typeof left === "object" && typeof right === "object"
    ? getValueHash(left) === getValueHash(right) &&
      getValueFingerprint(left) === getValueFingerprint(right)
    : left === right;

const getShownPart = (shown: Value, key: Value) => {
  if (typeof shown !== "object" || (shown.kind !== "Function" && shown.kind !== "LazyFunction")) {
    return undefined;
  }
  const parts = toFiniteFunction(shown);
  if (parts.domain.length === 0 || typeof parts.domain[0] !== typeof key) return undefined;
  const position = findKeyPosition(parts, key);
  return position === -1 ? undefined : parts.range[position];
};

const findChild = (kinds: Value[], key: Value, start: number) => {
  for (let position = start; position < kinds.length; position += 2) {
    if (kinds[position] === key) return position;
  }
  for (let position = 1; position < start; position += 2) {
    if (kinds[position] === key) return position;
  }
  return -1;
};

const isPartKept = (
  key: Value,
  leftShown: Value,
  leftKinds: Value,
  rightShown: Value,
  rightKinds: Value,
) => {
  const leftPart = getShownPart(leftShown, key);
  const rightPart = getShownPart(rightShown, key);
  return (
    leftPart === undefined ||
    rightPart === undefined ||
    areKindsKept(leftPart, leftKinds, rightPart, rightKinds)
  );
};

const areKindsKept = (
  leftShown: Value,
  leftKinds: Value,
  rightShown: Value,
  rightKinds: Value,
): boolean => {
  if (leftKinds === rightKinds) return true;
  const left = getList(leftKinds);
  const right = getList(rightKinds);
  if (!areLabelsSame(left[0] ?? "", right[0] ?? "") && mayBeSame(leftShown, rightShown)) {
    return false;
  }
  let next = 1;
  for (let position = 1; position < left.length; position += 2) {
    const match = findChild(right, left[position], next);
    if (match !== -1) next = match + 2;
    const kinds = match === -1 ? PLAIN_KINDS : right[match + 1];
    if (!isPartKept(left[position], leftShown, left[position + 1], rightShown, kinds)) return false;
  }
  next = 1;
  for (let position = 1; position < right.length; position += 2) {
    const match = findChild(left, right[position], next);
    if (match !== -1) next = match + 2;
    else if (
      !isPartKept(right[position], leftShown, PLAIN_KINDS, rightShown, right[position + 1])
    ) {
      return false;
    }
  }
  return true;
};

export const JS_TLA_REFINED_OPERATORS = [
  defineLazyOperator(
    "KindsOf",
    3,
    (args) =>
      getKinds(
        createShownState(getThunk(args, 0, "KindsOf")()),
        getThunk(args, 1, "KindsOf")(),
        0,
      ) ?? getThunk(args, 2, "KindsOf")(),
  ),
  defineLazyOperator("KindsKept", 5, (args) => {
    const leftKinds = getThunk(args, 1, "KindsKept")();
    const rightKinds = getThunk(args, 3, "KindsKept")();
    return (
      (leftKinds !== true &&
        rightKinds !== true &&
        areKindsKept(
          getThunk(args, 0, "KindsKept")(),
          leftKinds,
          getThunk(args, 2, "KindsKept")(),
          rightKinds,
        )) ||
      getThunk(args, 4, "KindsKept")()
    );
  }),
];
