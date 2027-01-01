export type ListedValues = number;

interface PrimitiveValues {
  kind: "primitive";
  texts: readonly string[];
}

interface SetValues {
  kind: "set";
  element: ListedValues;
}

interface MapValues {
  kind: "map";
  key: ListedValues;
  value: ListedValues;
}

interface FunctionEntry {
  values: ListedValues;
  isOptional: boolean;
}

interface FunctionValues {
  kind: "function";
  owner: string;
  entries: ReadonlyMap<string, FunctionEntry>;
}

interface ConstructedValues {
  kind: "constructed";
}

interface UnionValues {
  kind: "union";
  members: readonly ListedValues[];
}

type ReadValues =
  | PrimitiveValues
  | SetValues
  | MapValues
  | FunctionValues
  | ConstructedValues
  | UnionValues;

interface HeldValues {
  values: ListedValues;
}

type Overlap = "none" | "same" | "mixed";

type ComparedPairs = Map<ListedValues, Map<ListedValues, Overlap>>;

const CONSTRUCTED_KEY = '"constructed"';

export const CONSTRUCTED: ListedValues = -1;

const PRIMITIVE = 0;
const UNION = 1;
const SET = 2;
const MAP = 3;
const TAGGED = 4;
const TABLE = 5;
const SEQUENCE = 6;
const OBJECT = 7;

const FIRST_LENGTH = 1024;

const PRIMITIVE_KINDS = { model: 0, string: 1, number: 2, boolean: 4 };

const getPrimitiveKind = (text: string) =>
  text.startsWith('"')
    ? PRIMITIVE_KINDS.string
    : /^-?\d/.test(text)
      ? PRIMITIVE_KINDS.number
      : text === "TRUE" || text === "FALSE"
        ? PRIMITIVE_KINDS.boolean
        : PRIMITIVE_KINDS.model;

const getPrimitiveKinds = (values: PrimitiveValues) => {
  let kinds = 0;
  for (const text of values.texts) kinds |= getPrimitiveKind(text);
  return kinds;
};

const getKeys = (values: FunctionValues): PrimitiveValues => ({
  kind: "primitive",
  texts:
    values.entries.size > 0
      ? [...values.entries.keys()]
      : [values.owner === "sequence" ? "1" : '""'],
});

export const createListedValues = () => {
  let ints = new Int32Array(FIRST_LENGTH);
  let length = 0;
  const names: string[] = [];
  const nameIds = new Map<string, number>();
  const getNameId = (name: string) => {
    const known = nameIds.get(name);
    if (known !== undefined) return known;
    nameIds.set(name, names.length);
    return names.push(name) - 1;
  };
  const reserve = (count: number): ListedValues => {
    const id = length;
    length += count;
    if (length > ints.length) {
      const grown = new Int32Array(length + (length >> 2));
      grown.set(ints);
      ints = grown;
    }
    return id;
  };
  const add = (kind: number, first: number, second = 0, third = 0) => {
    const id = reserve(4);
    ints[id] = kind;
    ints[id + 1] = first;
    ints[id + 2] = second;
    ints[id + 3] = third;
    return id;
  };
  const addList = (kind: number, items: readonly number[], required = 0) => {
    const id = reserve(items.length + 3);
    ints[id] = kind;
    ints[id + 1] = items.length;
    ints[id + 2] = required;
    for (let position = 0; position < items.length; position++) {
      ints[id + 3 + position] = items[position];
    }
    return id;
  };
  const getList = (id: ListedValues) => Array.from(ints.subarray(id + 3, id + 3 + ints[id + 1]));
  const getPrimitives = (texts: readonly string[]) => addList(PRIMITIVE, texts.map(getNameId));
  const getUnion = (members: readonly ListedValues[]) =>
    members.length === 1 ? members[0] : addList(UNION, members);
  const getSet = (element: ListedValues) => add(SET, element);
  const getMap = (key: ListedValues, value: ListedValues) => add(MAP, key, value);
  const getTagged = (name: string, values: ListedValues) => add(TAGGED, getNameId(name), values);
  const getTable = (keys: ListedValues, values: ListedValues, isOptional = false) =>
    add(TABLE, keys, values, isOptional ? 1 : 0);
  const getSequence = (elements: readonly ListedValues[], required = elements.length) =>
    addList(SEQUENCE, elements, required);
  const getObject = (
    keys: readonly string[],
    fields: readonly HeldValues[],
    optional: readonly number[],
  ) => {
    const items: number[] = [];
    for (let position = 0; position < keys.length; position++) {
      items.push(
        getNameId(keys[position]) * 2 + (optional.includes(position) ? 1 : 0),
        fields[position].values,
      );
    }
    return addList(OBJECT, items);
  };
  const getPrimitiveTexts = (id: ListedValues): readonly string[] =>
    id === CONSTRUCTED
      ? []
      : ints[id] === PRIMITIVE
        ? getList(id).map((name) => names[name])
        : ints[id] === UNION
          ? getList(id).flatMap(getPrimitiveTexts)
          : [];
  const readFunction = (id: ListedValues): FunctionValues => {
    const entries = new Map<string, FunctionEntry>();
    switch (ints[id]) {
      case TAGGED: {
        const name = names[ints[id + 1]];
        entries.set(JSON.stringify(name), { values: ints[id + 2], isOptional: false });
        return { kind: "function", owner: name, entries };
      }
      case TABLE: {
        const entry = { values: ints[id + 2], isOptional: ints[id + 3] === 1 };
        for (const key of getPrimitiveTexts(ints[id + 1])) entries.set(key, entry);
        return { kind: "function", owner: "table", entries };
      }
      case SEQUENCE:
        for (const [position, values] of getList(id).entries()) {
          entries.set(String(position + 1), { values, isOptional: position >= ints[id + 2] });
        }
        return { kind: "function", owner: "sequence", entries };
      default:
        for (let position = id + 3; position < id + 3 + ints[id + 1]; position += 2) {
          entries.set(names[ints[position] >> 1], {
            values: ints[position + 1],
            isOptional: (ints[position] & 1) === 1,
          });
        }
        return { kind: "function", owner: "object", entries };
    }
  };
  const read = (id: ListedValues): ReadValues => {
    if (id === CONSTRUCTED) return { kind: "constructed" };
    switch (ints[id]) {
      case PRIMITIVE:
        return { kind: "primitive", texts: getPrimitiveTexts(id) };
      case UNION:
        return { kind: "union", members: getList(id) };
      case SET:
        return { kind: "set", element: ints[id + 1] };
      case MAP:
        return { kind: "map", key: ints[id + 1], value: ints[id + 2] };
      default:
        return readFunction(id);
    }
  };
  const getMembers = (id: ListedValues): readonly ListedValues[] =>
    id !== CONSTRUCTED && ints[id] === UNION ? getList(id).flatMap(getMembers) : [id];
  const readMembers = (values: readonly ListedValues[]) =>
    [...new Set(values.flatMap(getMembers))].map(read);
  // TLC stops when it tests whether a model value is an element of SUBSET S
  const areInnerComparable = (members: readonly ReadValues[]) => {
    const holdsSet = members.some((member) => member.kind === "set");
    const holdsModelValue = members.some(
      (member) =>
        member.kind === "primitive" &&
        member.texts.some((text) => getPrimitiveKind(text) === PRIMITIVE_KINDS.model),
    );
    return !(holdsSet && holdsModelValue) && areMembersComparable(members);
  };
  const areMembersComparable = (members: readonly ReadValues[]): boolean => {
    let kinds = 0;
    let hasConstructed = false;
    const elements: ListedValues[] = [];
    const maps: MapValues[] = [];
    const functions: FunctionValues[] = [];
    for (const member of members) {
      if (member.kind === "primitive") kinds |= getPrimitiveKinds(member);
      else if (member.kind === "set") elements.push(member.element);
      else if (member.kind === "map") maps.push(member);
      else if (member.kind === "function") functions.push(member);
      else if (member.kind === "constructed") hasConstructed = true;
    }
    const functionCount = maps.length + functions.length + (hasConstructed ? 1 : 0);
    if ((kinds & (kinds - 1)) !== 0) return false;
    if (kinds !== 0 && elements.length + functionCount > 0) return false;
    if (elements.length + functionCount < 2) return true;
    if (elements.length > 0)
      return functionCount === 0 && areInnerComparable(readMembers(elements));
    const keys = [...readMembers(maps.map((map) => map.key)), ...functions.map(getKeys)];
    if (hasConstructed) {
      if (keys.some((key) => key.kind === "primitive" && key.texts.includes(CONSTRUCTED_KEY)))
        return false;
      keys.push({ kind: "primitive", texts: [CONSTRUCTED_KEY] });
    }
    if (!areInnerComparable(keys)) return false;
    if (maps.length > 0 && !areInnerComparable(readMembers(maps.map((map) => map.value))))
      return false;
    const shared = new Map<string, ListedValues[]>();
    for (const member of functions) {
      for (const [key, entry] of member.entries) {
        const others = shared.get(key);
        if (others === undefined) shared.set(key, [entry.values]);
        else others.push(entry.values);
      }
    }
    for (const map of maps) {
      for (const key of getPrimitiveTexts(map.key)) shared.get(key)?.push(map.value);
    }
    return [...shared.values()].every((values) => areInnerComparable(readMembers(values)));
  };
  const areComparable = (values: readonly ListedValues[]) =>
    areMembersComparable(readMembers(values));
  const getMapOverlap = (
    map: MapValues,
    other: FunctionValues,
    comparedPairs: ComparedPairs,
  ): Overlap => {
    const keys = getPrimitiveTexts(map.key);
    for (const [key, entry] of other.entries) {
      if (entry.isOptional) continue;
      if (!keys.includes(key) || getOverlap(map.value, entry.values, comparedPairs) === "none")
        return "none";
    }
    return "mixed";
  };
  const getFunctionOverlap = (
    left: FunctionValues,
    right: FunctionValues,
    comparedPairs: ComparedPairs,
  ): Overlap => {
    let isMixed = left.owner !== right.owner;
    let count = 0;
    let last = 0;
    for (const [key, entry] of left.entries) {
      const other = right.entries.get(key);
      if (entry.isOptional && other?.isOptional !== false) continue;
      const overlap =
        other === undefined ? "none" : getOverlap(entry.values, other.values, comparedPairs);
      if (overlap === "none") return "none";
      if (overlap === "mixed") isMixed = true;
      count++;
      last = Math.max(last, Number(key));
    }
    for (const [key, entry] of right.entries) {
      if (!entry.isOptional && !left.entries.has(key)) return "none";
    }
    const isSequence = left.owner === "sequence" || right.owner === "sequence";
    if (isSequence && last > count) return "none";
    if (isMixed) return "mixed";
    for (const [key, entry] of left.entries) {
      const other = right.entries.get(key);
      if (other === undefined || !entry.isOptional || !other.isOptional) continue;
      const overlap = getOverlap(entry.values, other.values, comparedPairs);
      if (overlap === "mixed") return "mixed";
      if (overlap === "none" && isSequence) break;
    }
    return "same";
  };
  const findOverlap = (
    leftId: ListedValues,
    rightId: ListedValues,
    comparedPairs: ComparedPairs,
  ): Overlap => {
    const left = read(leftId);
    const right = read(rightId);
    if (left.kind === "union" || right.kind === "union") {
      const lefts = left.kind === "union" ? left.members : [leftId];
      const rights = right.kind === "union" ? right.members : [rightId];
      let overlap: Overlap = "none";
      for (const leftMember of lefts) {
        for (const rightMember of rights) {
          const found = getOverlap(leftMember, rightMember, comparedPairs);
          if (found === "mixed") return "mixed";
          if (found === "same") overlap = "same";
        }
      }
      return overlap;
    }
    if (left.kind === "primitive" || right.kind === "primitive") {
      return left.kind === "primitive" &&
        right.kind === "primitive" &&
        left.texts.some((text) => right.texts.includes(text))
        ? "same"
        : "none";
    }
    if (left.kind === "set" || right.kind === "set") {
      if (left.kind !== right.kind) return "none";
      return left.kind === "set" &&
        right.kind === "set" &&
        getOverlap(left.element, right.element, comparedPairs) === "mixed"
        ? "mixed"
        : "same";
    }
    if (left.kind === "constructed" || right.kind === "constructed") {
      return left.kind === right.kind ? "same" : "none";
    }
    if (left.kind === "map") {
      if (right.kind === "function") return getMapOverlap(left, right, comparedPairs);
      const keys = getOverlap(left.key, right.key, comparedPairs);
      const values = getOverlap(left.value, right.value, comparedPairs);
      return keys !== "none" && values !== "none" && (keys === "mixed" || values === "mixed")
        ? "mixed"
        : "same";
    }
    return right.kind === "map"
      ? getMapOverlap(right, left, comparedPairs)
      : getFunctionOverlap(left, right, comparedPairs);
  };
  const getOverlap = (
    left: ListedValues,
    right: ListedValues,
    comparedPairs: ComparedPairs,
  ): Overlap => {
    if (left === right) return "same";
    const known = comparedPairs.get(left)?.get(right);
    if (known !== undefined) return known;
    const overlap = findOverlap(left, right, comparedPairs);
    const others = comparedPairs.get(left);
    if (others === undefined) comparedPairs.set(left, new Map([[right, overlap]]));
    else others.set(right, overlap);
    return overlap;
  };
  const areAmbiguous = (members: readonly ListedValues[]) => {
    const comparedPairs: ComparedPairs = new Map();
    return members.some((member, position) =>
      members
        .slice(position + 1)
        .some((other) => findOverlap(member, other, comparedPairs) === "mixed"),
    );
  };
  return {
    getPrimitives,
    getUnion,
    getSet,
    getMap,
    getTagged,
    getTable,
    getSequence,
    getObject,
    areComparable,
    areAmbiguous,
  };
};
