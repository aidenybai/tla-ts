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

interface TaggedValues {
  kind: "tagged";
  name: string;
  values: ListedValues;
}

interface TableValues {
  kind: "table";
  keys: readonly string[];
  values: ListedValues;
  isOptional: boolean;
}

interface SequenceValues {
  kind: "sequence";
  elements: readonly ListedValues[];
  required: number;
}

interface HeldValues {
  values: ListedValues;
}

interface ObjectValues {
  kind: "object";
  keys: readonly string[];
  fields: readonly HeldValues[];
  optional: readonly number[];
}

interface ConstructedValues {
  kind: "constructed";
}

interface UnionValues {
  kind: "union";
  members: readonly ListedValues[];
}

interface FunctionEntry extends HeldValues {
  isOptional: boolean;
}

interface FunctionValues {
  owner: string;
  entries: ReadonlyMap<string, FunctionEntry>;
}

type StoredFunction = TaggedValues | TableValues | SequenceValues | ObjectValues;

export type ListedValues =
  | PrimitiveValues
  | SetValues
  | MapValues
  | StoredFunction
  | ConstructedValues
  | UnionValues;

type Overlap = "none" | "same" | "mixed";

type ComparedPairs = Map<ListedValues, Map<ListedValues, Overlap>>;

const CONSTRUCTED_KEY = '"constructed"';

export const CONSTRUCTED: ConstructedValues = { kind: "constructed" };

const PRIMITIVE_KINDS = { model: 0, string: 1, number: 2, boolean: 4 };

export const getPrimitives = (texts: readonly string[]): PrimitiveValues => ({
  kind: "primitive",
  texts,
});

export const getUnionValues = (members: readonly ListedValues[]): ListedValues =>
  members.length === 1 ? members[0] : { kind: "union", members };

export const getSequence = (
  elements: readonly ListedValues[],
  required = elements.length,
): SequenceValues => ({ kind: "sequence", elements, required });

export const getTagged = (name: string, values: ListedValues): TaggedValues => ({
  kind: "tagged",
  name,
  values,
});

export const getTable = (
  keys: readonly string[],
  values: ListedValues,
  isOptional = false,
): TableValues => ({ kind: "table", keys, values, isOptional });

const getEntries = (stored: StoredFunction): [string, FunctionEntry][] => {
  switch (stored.kind) {
    case "tagged":
      return [[JSON.stringify(stored.name), { values: stored.values, isOptional: false }]];
    case "table":
      return stored.keys.map((key) => [key, stored]);
    case "sequence":
      return stored.elements.map((values, position) => [
        String(position + 1),
        { values, isOptional: position >= stored.required },
      ]);
    case "object":
      return stored.keys.map((key, position) => [
        key,
        { values: stored.fields[position].values, isOptional: stored.optional.includes(position) },
      ]);
  }
};

const getFunction = (stored: StoredFunction): FunctionValues => ({
  owner: stored.kind === "tagged" ? stored.name : stored.kind,
  entries: new Map(getEntries(stored)),
});

export const getPrimitiveTexts = (values: ListedValues): readonly string[] =>
  values.kind === "primitive"
    ? values.texts
    : values.kind === "union"
      ? values.members.flatMap(getPrimitiveTexts)
      : [];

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

const getKeys = (values: FunctionValues): ListedValues =>
  getPrimitives(
    values.entries.size > 0
      ? [...values.entries.keys()]
      : [values.owner === "sequence" ? "1" : '""'],
  );

const getMembers = (values: ListedValues): readonly ListedValues[] =>
  values.kind === "union" ? values.members.flatMap(getMembers) : [values];

// TLC stops when it tests whether a model value is an element of SUBSET S
const areInnerComparable = (values: readonly ListedValues[]) => {
  const members = values.flatMap(getMembers);
  const holdsSet = members.some((member) => member.kind === "set");
  const holdsModelValue = members.some(
    (member) =>
      member.kind === "primitive" &&
      member.texts.some((text) => getPrimitiveKind(text) === PRIMITIVE_KINDS.model),
  );
  return !(holdsSet && holdsModelValue) && areComparable(values);
};

export const areComparable = (values: readonly ListedValues[]): boolean => {
  const members = new Set(values.flatMap(getMembers));
  let kinds = 0;
  const elements: ListedValues[] = [];
  const maps: MapValues[] = [];
  const functions: FunctionValues[] = [];
  const holdsConstructed = members.has(CONSTRUCTED);
  for (const member of members) {
    if (member.kind === "primitive") kinds |= getPrimitiveKinds(member);
    else if (member.kind === "set") elements.push(member.element);
    else if (member.kind === "map") maps.push(member);
    else if (member.kind !== "constructed" && member.kind !== "union")
      functions.push(getFunction(member));
  }
  const functionCount = maps.length + functions.length + (holdsConstructed ? 1 : 0);
  if ((kinds & (kinds - 1)) !== 0) return false;
  if (kinds !== 0 && elements.length + functionCount > 0) return false;
  if (elements.length + functionCount < 2) return true;
  if (elements.length > 0) return functionCount === 0 && areInnerComparable(elements);
  const keys = [...maps.map((map) => map.key), ...functions.map(getKeys)];
  if (holdsConstructed) {
    if (keys.some((names) => getPrimitiveTexts(names).includes(CONSTRUCTED_KEY))) return false;
    keys.push(getPrimitives([CONSTRUCTED_KEY]));
  }
  if (!areInnerComparable(keys)) return false;
  if (maps.length > 0 && !areInnerComparable(maps.map((map) => map.value))) return false;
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
  return [...shared.values()].every(areInnerComparable);
};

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
  left: ListedValues,
  right: ListedValues,
  comparedPairs: ComparedPairs,
): Overlap => {
  if (left.kind === "union" || right.kind === "union") {
    const lefts = left.kind === "union" ? left.members : [left];
    const rights = right.kind === "union" ? right.members : [right];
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
    if (right.kind !== "map") return getMapOverlap(left, getFunction(right), comparedPairs);
    const keys = getOverlap(left.key, right.key, comparedPairs);
    const values = getOverlap(left.value, right.value, comparedPairs);
    return keys !== "none" && values !== "none" && (keys === "mixed" || values === "mixed")
      ? "mixed"
      : "same";
  }
  return right.kind === "map"
    ? getMapOverlap(right, getFunction(left), comparedPairs)
    : getFunctionOverlap(getFunction(left), getFunction(right), comparedPairs);
};

const getOverlap = (
  left: ListedValues,
  right: ListedValues,
  comparedPairs: ComparedPairs,
): Overlap => {
  if (left === right) return "same";
  if (left.kind === "primitive" && right.kind === "primitive") {
    return findOverlap(left, right, comparedPairs);
  }
  const known = comparedPairs.get(left)?.get(right);
  if (known !== undefined) return known;
  const overlap = findOverlap(left, right, comparedPairs);
  const others = comparedPairs.get(left);
  if (others === undefined) comparedPairs.set(left, new Map([[right, overlap]]));
  else others.set(right, overlap);
  return overlap;
};

export const areAmbiguous = (members: readonly ListedValues[]) => {
  const comparedPairs: ComparedPairs = new Map();
  return members.some((member, position) =>
    members
      .slice(position + 1)
      .some((other) => findOverlap(member, other, comparedPairs) === "mixed"),
  );
};
