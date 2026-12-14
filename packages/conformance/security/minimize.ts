const replacements: unknown[] = [null, false, "", 0, [], {}];

const rank = (value: unknown): number => {
  if (value === null) return 0;
  if (value === false) return 1;
  if (value === "") return 2;
  if (value === 0) return 3;
  if (Array.isArray(value) && value.length === 0) return 4;
  if (typeof value === "object" && Object.keys(value as object).length === 0) return 5;
  return 6;
};

const childrenOf = (value: unknown): Array<{ key?: string; index?: number }> => {
  if (Array.isArray(value)) {
    const children: Array<{ index: number }> = [];
    for (let index = 0; index < value.length; index++) children.push({ index });
    return children;
  }
  if (value !== null && typeof value === "object")
    return Object.keys(value as Record<string, unknown>).map((key) => ({ key }));
  return [];
};

const setChild = (
  value: unknown,
  child: { key?: string; index?: number },
  replacement: unknown,
): unknown => {
  if (Array.isArray(value)) {
    const copy = value.slice();
    copy[child.index as number] = replacement;
    return copy;
  }
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    Object.defineProperty(copy, key, {
      value: key === child.key ? replacement : (value as Record<string, unknown>)[key],
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return copy;
};

const dropChild = (value: unknown, child: { key?: string; index?: number }): unknown => {
  if (Array.isArray(value)) {
    const copy = value.slice();
    copy.splice(child.index as number, 1);
    return copy;
  }
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (key === child.key) continue;
    Object.defineProperty(copy, key, {
      value: (value as Record<string, unknown>)[key],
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
      child.key === undefined
        ? (value as unknown[])[child.index as number]
        : (value as Record<string, unknown>)[child.key];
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
