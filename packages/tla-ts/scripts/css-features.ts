import type { CssData, StyleData } from "./web-css";

interface CssFeatures {
  total: number;
  /** The features that only the grammar knows, so that they have no effect. */
  unread?: string[];
  missing: string[];
}

const LITERAL_RE = /"([^"\n]*)"/g;
const SIDES = new Set(
  "top right bottom left row column width height up down block inline start end x y".split(" "),
);

const isJoinedFromParts = (
  name: string,
  literals: ReadonlySet<string>,
  options = { isFirst: true },
): boolean => {
  for (let end = name.length - (options.isFirst ? 1 : 0); end > 0; end -= 1) {
    const part = name.slice(0, end);
    const isPart =
      SIDES.has(part) ||
      (literals.has(part) &&
        (part.startsWith("-") || part.endsWith("-") || (options.isFirst && name[end] === "-")));
    if (
      isPart &&
      (end === name.length || isJoinedFromParts(name.slice(end), literals, { isFirst: false }))
    )
      return true;
  }
  return false;
};

export const getCssFeatures = (
  parts: readonly string[],
  given: CssData,
  data: StyleData,
): Record<string, CssFeatures> => {
  const literals = new Set(
    parts.flatMap((text) => [...text.matchAll(LITERAL_RE)].map((match) => match[1].toLowerCase())),
  );
  const properties = new Map(data.properties.map((property) => [property.name, property]));
  const isRead = (name: string): boolean => {
    const property = properties.get(name);
    if (property === undefined) return false;
    if (
      literals.has(name) ||
      isJoinedFromParts(name, literals) ||
      property.isLogical ||
      property.alias !== ""
    ) {
      return true;
    }
    return property.longhands.length > 0 && property.longhands.every(isRead);
  };
  const getNamed = (names: readonly string[]): CssFeatures => {
    const distinct = [...new Set(names)].filter((name) => /[a-z]/.test(name)).toSorted();
    return {
      total: distinct.length,
      missing: distinct.filter(
        (name) => !literals.has(name.toLowerCase().replaceAll(/^[@:]+|\(\)$/g, "")),
      ),
    };
  };
  const names = [...new Set(given.properties.map((property) => property.name))].toSorted();
  return {
    properties: {
      total: names.length,
      unread: names.filter((name) => properties.has(name) && !isRead(name)),
      missing: names.filter((name) => !properties.has(name)),
    },
    selectors: getNamed(given.selectors.map((selector) => selector.name)),
    functions: getNamed(given.functions.map((item) => item.name)),
    atRules: getNamed(given.atrules.map((rule) => rule.name)),
    descriptors: getNamed(
      given.atrules.flatMap((rule) => (rule.descriptors ?? []).map((item) => item.name)),
    ),
  };
};
