const replacements: unknown[] = [null, false, "", 0, [], {}];

const rank = (value: unknown): number => {
  if (value === null) return 0;
  if (value === false) return 1;
  if (value === "") return 2;
  if (value === 0) return 3;
  if (Array.isArray(value) && value.length === 0) return 4;
  if (typeof value === "object" && Object.keys(value).length === 0) return 5;
  return 6;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

interface KeyChild {
  key: string;
}

interface IndexChild {
  index: number;
}

const childrenOf = (value: unknown): Array<KeyChild | IndexChild> => {
  if (Array.isArray(value)) {
    const children: IndexChild[] = [];
    for (let index = 0; index < value.length; index++) children.push({ index });
    return children;
  }
  if (value !== null && typeof value === "object")
    return Object.keys(value).map((key) => ({ key }));
  return [];
};

const setChild = (value: unknown, child: KeyChild | IndexChild, replacement: unknown): unknown => {
  if ("index" in child) {
    if (!Array.isArray(value)) throw new Error("Expected an array");
    const copy = value.slice();
    copy[child.index] = replacement;
    return copy;
  }
  if (!isRecord(value)) throw new Error("Expected an object");
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    Object.defineProperty(copy, key, {
      value: key === child.key ? replacement : value[key],
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return copy;
};

const dropChild = (value: unknown, child: KeyChild | IndexChild): unknown => {
  if ("index" in child) {
    if (!Array.isArray(value)) throw new Error("Expected an array");
    const copy = value.slice();
    copy.splice(child.index, 1);
    return copy;
  }
  if (!isRecord(value)) throw new Error("Expected an object");
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (key === child.key) continue;
    Object.defineProperty(copy, key, {
      value: value[key],
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return copy;
};

const shrink = (value: unknown, fails: (value: unknown) => boolean): unknown => {
  for (const child of childrenOf(value)) {
    const current =
      "index" in child
        ? Array.isArray(value)
          ? value[child.index]
          : undefined
        : isRecord(value)
          ? value[child.key]
          : undefined;
    for (const replacement of replacements) {
      if (rank(replacement) >= rank(current)) continue;
      const attempt = setChild(value, child, replacement);
      if (fails(attempt)) return attempt;
    }
    const attempt = dropChild(value, child);
    if (fails(attempt)) return attempt;
  }
  return value;
};

export const minimize = (value: unknown, fails: (value: unknown) => boolean): unknown => {
  let current = value;
  for (;;) {
    const next = shrink(current, fails);
    if (next === current) return current;
    current = next;
  }
};
