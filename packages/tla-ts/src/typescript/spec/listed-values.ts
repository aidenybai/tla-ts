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
  tag?: TagKind;
  entries: ReadonlyMap<string, FunctionEntry>;
}

interface UnionValues {
  kind: "union";
  members: readonly ListedValues[];
  holdsMixedUnion?: boolean;
}

interface FunctionEntry {
  values: ListedValues;
  isOptional: boolean;
}

export type ListedValues = PrimitiveValues | SetValues | MapValues | FunctionValues | UnionValues;

type TagKind = "form" | "mixed" | "pair";

type Overlap = "none" | "same" | "mixed";

type ComparedPairs = Map<ListedValues, Map<ListedValues, Overlap>>;

const PRIMITIVE_KINDS = { model: 0, string: 1, number: 2, boolean: 4 };

export const getPrimitives = (texts: readonly string[]): PrimitiveValues => ({
  kind: "primitive",
  texts,
});

export const getUnionValues = (
  members: readonly ListedValues[],
  holdsMixedUnion = false,
): ListedValues =>
  members.length === 1 && !holdsMixedUnion
    ? members[0]
    : { kind: "union", members, holdsMixedUnion };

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

export const getTagged = (
  name: string,
  values: ListedValues,
  tag: TagKind = "form",
): FunctionValues => ({
  kind: "function",
  owner: name,
  tag,
  entries: new Map([[JSON.stringify(name), { values, isOptional: false }]]),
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

const hasValues = (
  values: ListedValues,
  isFound: (found: ListedValues) => boolean,
  isEntered: (found: ListedValues) => boolean,
): boolean => {
  const pending = [values];
  const visited = new Set<ListedValues>();
  for (let found = pending.pop(); found !== undefined; found = pending.pop()) {
    if (visited.has(found)) continue;
    visited.add(found);
    if (isFound(found)) return true;
    if (!isEntered(found)) continue;
    if (found.kind === "set") pending.push(found.element);
    else if (found.kind === "map") pending.push(found.key, found.value);
    else if (found.kind === "union") pending.push(...found.members);
    else if (found.kind === "function") {
      for (const entry of found.entries.values()) pending.push(entry.values);
    }
  }
  return false;
};

export const holdsPairTag = (values: ListedValues) =>
  hasValues(
    values,
    (found) => found.kind === "function" && found.tag === "pair",
    () => true,
  );

export const holdsMixedTag = (values: ListedValues) =>
  hasValues(
    values,
    (found) => found.kind === "function" && found.tag === "mixed",
    (found) => found.kind !== "function" || found.tag !== "form",
  );

export const holdsNestedMixedUnion = (values: ListedValues) =>
  hasValues(
    values,
    (found) => found.kind === "union" && found.holdsMixedUnion === true,
    () => true,
  );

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

const getMembers = (values: ListedValues): readonly ListedValues[] =>
  values.kind === "union" ? values.members.flatMap(getMembers) : [values];

export const areComparable = (values: readonly ListedValues[]): boolean => {
  const members = new Set(values.flatMap(getMembers));
  let kinds = 0;
  const elements: ListedValues[] = [];
  const maps: MapValues[] = [];
  const functions: FunctionValues[] = [];
  for (const member of members) {
    if (member.kind === "primitive") kinds |= getPrimitiveKinds(member);
    else if (member.kind === "set") elements.push(member.element);
    else if (member.kind === "map") maps.push(member);
    else if (member.kind === "function") functions.push(member);
  }
  const functionCount = maps.length + functions.length;
  if ((kinds & (kinds - 1)) !== 0) return false;
  if (kinds !== 0 && elements.length + functionCount > 0) return false;
  if (elements.length + functionCount < 2) return true;
  if (elements.length > 0) return functionCount === 0 && areComparable(elements);
  if (!areComparable([...maps, ...functions].map(getKeys))) return false;
  if (maps.length > 0 && !areComparable(maps.map((map) => map.value))) return false;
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
  return [...shared.values()].every(areComparable);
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
  const isSequence = left.owner === "array" || right.owner === "array";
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
