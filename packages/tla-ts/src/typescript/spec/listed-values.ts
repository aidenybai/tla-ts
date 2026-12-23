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

interface FunctionValues {
  kind: "function";
  owner: string;
  entries: ReadonlyMap<string, FunctionEntry>;
}

interface UnionValues {
  kind: "union";
  members: readonly ListedValues[];
}

interface FunctionEntry {
  values: ListedValues;
  isOptional: boolean;
}

export type ListedValues = PrimitiveValues | SetValues | MapValues | FunctionValues | UnionValues;

type Overlap = "none" | "same" | "mixed";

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
): FunctionValues => ({
  kind: "function",
  owner: "array",
  entries: new Map(
    elements.map((values, position) => [
      String(position + 1),
      { values, isOptional: position >= required },
    ]),
  ),
});

export const getTagged = (tag: string, values: ListedValues): FunctionValues => ({
  kind: "function",
  owner: tag,
  entries: new Map([[JSON.stringify(tag), { values, isOptional: false }]]),
});

export const getTable = (
  keys: readonly string[],
  values: ListedValues,
  isOptional = false,
): FunctionValues => ({
  kind: "function",
  owner: "table",
  entries: new Map(keys.map((key) => [key, { values, isOptional }])),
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

export const isPrimitiveKey = (values: ListedValues): boolean =>
  values.kind === "union" ? values.members.every(isPrimitiveKey) : values.kind === "primitive";

const getKeys = (values: MapValues | FunctionValues): ListedValues =>
  values.kind === "map"
    ? values.key
    : getPrimitives(
        values.entries.size > 0
          ? [...values.entries.keys()]
          : [values.owner === "array" ? "1" : '""'],
      );

const isComparable = (left: ListedValues, right: ListedValues): boolean => {
  if (left.kind === "union") return left.members.every((member) => isComparable(member, right));
  if (right.kind === "union") return right.members.every((member) => isComparable(left, member));
  if (left.kind === "primitive" && right.kind === "primitive") {
    const kinds = getPrimitiveKinds(left) | getPrimitiveKinds(right);
    return (kinds & (kinds - 1)) === 0;
  }
  if (left.kind === "primitive") return getPrimitiveKinds(left) === PRIMITIVE_KINDS.model;
  if (right.kind === "primitive") return getPrimitiveKinds(right) === PRIMITIVE_KINDS.model;
  if (left === right) return true;
  if (left.kind === "set" || right.kind === "set") {
    return left.kind === "set" && right.kind === "set" && isComparable(left.element, right.element);
  }
  if (!isComparable(getKeys(left), getKeys(right))) return false;
  if (left.kind === "map") {
    return right.kind === "map" ? isComparable(left.value, right.value) : isComparable(right, left);
  }
  const mapKeys = right.kind === "map" ? getPrimitiveTexts(right.key) : [];
  for (const [key, entry] of left.entries) {
    const other =
      right.kind === "function"
        ? right.entries.get(key)?.values
        : mapKeys.includes(key)
          ? right.value
          : undefined;
    if (other !== undefined && !isComparable(entry.values, other)) return false;
  }
  return true;
};

export const areComparable = (members: readonly ListedValues[]) =>
  members.every((member, position) =>
    members.slice(position).every((other) => isComparable(member, other)),
  );

const getMapOverlap = (map: MapValues, other: FunctionValues): Overlap => {
  const keys = getPrimitiveTexts(map.key);
  for (const [key, entry] of other.entries) {
    if (entry.isOptional) continue;
    if (!keys.includes(key) || getOverlap(map.value, entry.values) === "none") return "none";
  }
  return "mixed";
};

const getFunctionOverlap = (left: FunctionValues, right: FunctionValues): Overlap => {
  let isMixed = left.owner !== right.owner;
  let count = 0;
  let last = 0;
  for (const [key, entry] of left.entries) {
    const other = right.entries.get(key);
    if (entry.isOptional && other?.isOptional !== false) continue;
    const overlap = other === undefined ? "none" : getOverlap(entry.values, other.values);
    if (overlap === "none") return "none";
    if (overlap === "mixed") isMixed = true;
    count++;
    last = Math.max(last, Number(key));
  }
  for (const [key, entry] of right.entries) {
    if (!entry.isOptional && !left.entries.has(key)) return "none";
  }
  const isSequence = left.owner === "array" || right.owner === "array";
  if (isSequence && last > count) return "none";
  if (isMixed) return "mixed";
  for (const [key, entry] of left.entries) {
    const other = right.entries.get(key);
    if (other === undefined || !entry.isOptional || !other.isOptional) continue;
    const overlap = getOverlap(entry.values, other.values);
    if (overlap === "mixed") return "mixed";
    if (overlap === "none" && isSequence) break;
  }
  return "same";
};

const getOverlap = (left: ListedValues, right: ListedValues): Overlap => {
  if (left === right) return "same";
  if (left.kind === "union" || right.kind === "union") {
    const lefts = left.kind === "union" ? left.members : [left];
    const rights = right.kind === "union" ? right.members : [right];
    let overlap: Overlap = "none";
    for (const leftMember of lefts) {
      for (const rightMember of rights) {
        const found = getOverlap(leftMember, rightMember);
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
      getOverlap(left.element, right.element) === "mixed"
      ? "mixed"
      : "same";
  }
  if (left.kind === "map") {
    if (right.kind === "function") return getMapOverlap(left, right);
    const keys = getOverlap(left.key, right.key);
    const values = getOverlap(left.value, right.value);
    return keys !== "none" && values !== "none" && (keys === "mixed" || values === "mixed")
      ? "mixed"
      : "same";
  }
  return right.kind === "map" ? getMapOverlap(right, left) : getFunctionOverlap(left, right);
};

export const areAmbiguous = (members: readonly ListedValues[]) =>
  members.some((member, position) =>
    members.slice(position + 1).some((other) => getOverlap(member, other) === "mixed"),
  );
