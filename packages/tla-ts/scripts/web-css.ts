import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { getDomDeclarationText } from "../src/typescript/program";
import { SpecificationError } from "./errors";

interface CssProperty {
  name: string;
  syntax?: string;
  longhands?: string[];
  legacyAliasOf?: string;
  logicalPropertyGroup?: string;
  styleDeclaration: string[];
}

interface CssData {
  properties: CssProperty[];
  types: { name: string; syntax?: string }[];
}

type Syntax =
  | { kind: "word"; word: string }
  | { kind: "type"; name: string; range: string }
  | { kind: "opaque" }
  | { kind: "choice"; options: Syntax[] }
  | { kind: "sequence"; items: Syntax[] }
  | { kind: "repeated"; item: Syntax; least: number };

/** The values of one token that a property accepts. */
interface SingleValues {
  words: Set<string>;
  /** Numeric types with their least and greatest values, and "color". */
  types: Map<string, string>;
  /** Whether a token of another type may be a value. */
  isOpen: boolean;
}

export interface StyleProperty {
  name: string;
  attributes: readonly string[];
  words: readonly string[];
  types: readonly (readonly [string, string])[];
  isOpen: boolean;
  longhands: readonly string[];
  /** The shorthands that map to the property, in the preferred order (CSSOM §6.6). */
  shorthands: readonly string[];
  /** Whether a shorthand gives its sides one to four values, or its axes one or two. */
  isBox: boolean;
  alias: string;
  group: string;
  isLogical: boolean;
}

const TOKEN_PATTERN =
  /\s*(<[^<>]*\[[^\]]*\]>|<[^<>]*>|\|\||&&|\||\[|\]|\{[^}]*\}|#|\*|\+|\?|!|,|\/|\(|\)|[\w@-]+\(|[\w@-]+|\S)/y;
const NUMERIC_TYPES = new Set(["length", "percentage", "number", "integer", "angle", "time"]);

const getRange = (range: string) => {
  const [least = "", most = ""] = range.split(",").map((bound) => bound.trim());
  const getBound = (bound: string) => (/^-?\d+$/.test(bound) ? bound : "Absent");
  return `[least |-> ${getBound(least)}, most |-> ${getBound(most)}]`;
};

const readTokens = (text: string) => {
  const tokens: string[] = [];
  TOKEN_PATTERN.lastIndex = 0;
  for (let match = TOKEN_PATTERN.exec(text); match !== null; match = TOKEN_PATTERN.exec(text)) {
    tokens.push(match[1]);
  }
  return tokens;
};

// Reads the value definition syntax (CSS Values §2), whose combinators bind as &&, || and | do.
const parseSyntax = (text: string): Syntax => {
  const tokens = readTokens(text);
  let position = 0;
  const readMultipliers = (item: Syntax): Syntax => {
    const token = tokens[position];
    if (token === undefined || !/^(?:[*+?#!]|\{.*\})$/.test(token)) return item;
    position++;
    const least = token === "*" || token === "?" ? 0 : /^\{/.test(token) ? parseInt(token.slice(1), 10) : 1;
    return readMultipliers(token === "!" ? item : { kind: "repeated", item, least });
  };
  const readFunction = () => {
    for (let depth = 1; depth > 0 && position < tokens.length; position++) {
      if (tokens[position].endsWith("(")) depth++;
      if (tokens[position] === ")") depth--;
    }
  };
  const readTerm = (): Syntax => {
    const token = tokens[position++];
    if (token === "[") {
      const inner = readChoice();
      if (tokens[position++] !== "]") throw new SpecificationError(`Unclosed group: ${text}`);
      return inner;
    }
    if (token.endsWith("(")) {
      readFunction();
      return { kind: "opaque" };
    }
    if (token.startsWith("<")) {
      const match = /^<([^\s[]+)\s*(?:\[(.*)\])?>$/.exec(token);
      if (match === null) throw new SpecificationError(`Unknown type: ${token}`);
      return { kind: "type", name: match[1], range: match[2] ?? "" };
    }
    return /^[\w@-]+$/.test(token) ? { kind: "word", word: token.toLowerCase() } : { kind: "opaque" };
  };
  const readList = (separator: string | undefined, readItem: () => Syntax, kind: "choice" | "sequence") => {
    const items = [readItem()];
    while (
      position < tokens.length &&
      (separator === undefined
        ? !["]", "|", "||", "&&", ")"].includes(tokens[position])
        : tokens[position] === separator)
    ) {
      if (separator !== undefined) position++;
      items.push(readItem());
    }
    if (items.length === 1) return items[0];
    return kind === "choice"
      ? { kind, options: items }
      : { kind, items };
  };
  const readSequence = () => readList(undefined, () => readMultipliers(readTerm()), "sequence");
  const readAll = () => readList("&&", readSequence, "sequence");
  // One token matches a || list where it matches one of its items.
  const readSome = () => readList("||", readAll, "choice");
  const readChoice = (): Syntax => readList("|", readSome, "choice");
  return readChoice();
};

const isOptional = (syntax: Syntax): boolean =>
  syntax.kind === "repeated"
    ? syntax.least === 0 || isOptional(syntax.item)
    : syntax.kind === "sequence"
      ? syntax.items.every(isOptional)
      : syntax.kind === "choice" && syntax.options.some(isOptional);

const readCssData = (): CssData =>
  JSON.parse(
    readFileSync(createRequire(import.meta.url).resolve("@webref/css/css.json"), "utf8"),
  );

/** The keywords that are colors. */
export const readColorWords = () =>
  readCssData()
    .types.filter((type) => /^(?:named|system|deprecated)-color$/.test(type.name))
    .flatMap((type) => (type.syntax ?? "").toLowerCase().match(/[a-z]+/g) ?? [])
    .concat("transparent", "currentcolor");

const getPrefixRank = (name: string) =>
  name.startsWith("-webkit-") ? 1 : name.startsWith("-") ? 2 : 0;

const INTERFACE_PATTERN =
  /^interface CSSStyle(?:Declaration|Properties)(?: extends [^{]+?)? \{\n([\s\S]*?)^\}/gm;

// Drafts have properties that no browser has, whose shorthands would change what others serialize to.
const readShippedAttributes = () =>
  new Set(
    [...getDomDeclarationText().matchAll(INTERFACE_PATTERN)].flatMap((found) =>
      [...found[1].matchAll(/^ {4}"?([\w-]+)"?: /gm)].map((member) => member[1]),
    ),
  );

export const readStyleProperties = (): StyleProperty[] => {
  const data = readCssData();
  const shipped = readShippedAttributes();
  const supported = data.properties.filter((property) =>
    property.styleDeclaration.some((attribute) => shipped.has(attribute)),
  );
  const names = new Set(supported.map((property) => property.name));
  const types = new Map(data.types.map((type) => [type.name, type.syntax]));
  const properties = new Map(data.properties.map((property) => [property.name, property]));
  const collect = (syntax: Syntax, values: SingleValues, visiting: ReadonlySet<string>): void => {
    if (syntax.kind === "word") values.words.add(syntax.word);
    if (syntax.kind === "choice") {
      for (const option of syntax.options) collect(option, values, visiting);
    }
    if (syntax.kind === "repeated" && syntax.least <= 1) collect(syntax.item, values, visiting);
    if (syntax.kind === "sequence") {
      const required = syntax.items.filter((item) => !isOptional(item));
      if (required.length <= 1) {
        for (const item of required.length === 0 ? syntax.items : required) {
          collect(item, values, visiting);
        }
      }
    }
    if (syntax.kind !== "type" || syntax.name.endsWith("()")) return;
    const name = syntax.name;
    if (NUMERIC_TYPES.has(name)) {
      values.types.set(name, values.types.has(name) && values.types.get(name) !== syntax.range ? "" : syntax.range);
      return;
    }
    if (name === "color") {
      values.types.set("color", "");
      return;
    }
    const definition = name.startsWith("'")
      ? properties.get(name.slice(1, -1))?.syntax
      : name.startsWith("length-percentage")
        ? "<length> | <percentage>"
        : types.get(name);
    if (definition === undefined || visiting.has(name)) {
      values.isOpen = true;
      return;
    }
    const ranged = name === "length-percentage" && syntax.range !== ""
      ? `<length [${syntax.range}]> | <percentage [${syntax.range}]>`
      : definition;
    collect(parseSyntax(ranged), values, new Set([...visiting, name]));
  };
  const getShorthands = (name: string) =>
    supported
      .filter((property) => property.longhands?.includes(name) === true)
      .toSorted(
        (left, right) =>
          (right.longhands?.length ?? 0) - (left.longhands?.length ?? 0) ||
          getPrefixRank(left.name) - getPrefixRank(right.name) ||
          (left.name < right.name ? -1 : 1),
      )
      .map((property) => property.name);
  return supported.map((property) => {
    const values: SingleValues = { words: new Set(), types: new Map(), isOpen: property.syntax === undefined };
    if (property.syntax !== undefined) collect(parseSyntax(property.syntax), values, new Set());
    return {
      name: property.name,
      attributes: property.styleDeclaration,
      words: [...values.words],
      types: [...values.types],
      isOpen: values.isOpen,
      longhands: property.longhands?.filter((longhand) => names.has(longhand)) ?? [],
      shorthands: getShorthands(property.name),
      isBox:
        (property.longhands?.length === 4 && /^\S.*\{1,4\}$/.test(property.syntax ?? "")) ||
        (property.longhands?.length === 2 && /^\S.*\{1,2\}$/.test(property.syntax ?? "")),
      alias: property.legacyAliasOf ?? "",
      group: property.logicalPropertyGroup ?? "",
      isLogical: /(?:^|-)(?:block|inline)(?:-|$)/.test(property.name),
    };
  });
};

const getUnits = (value: string) => (value === "" ? "<<>>" : `N(${JSON.stringify(value)})`);

export const writeStyleTables = (properties: readonly StyleProperty[]) => {
  const list = properties.map((property) => {
    const types = property.types.map((type) => `${type[0]} |-> ${getRange(type[1])}`);
    return `<<${getUnits(property.name)}, [words |-> {${property.words.map(getUnits).join(", ")}}, types |-> ${types.length === 0 ? "[type \\in {} |-> type]" : `[${types.join(", ")}]`}, isOpen |-> ${property.isOpen ? "TRUE" : "FALSE"}, longhands |-> <<${property.longhands.map(getUnits).join(", ")}>>, shorthands |-> <<${property.shorthands.map(getUnits).join(", ")}>>, isBox |-> ${property.isBox ? "TRUE" : "FALSE"}, alias |-> ${getUnits(property.alias)}, group |-> ${getUnits(property.group)}, isLogical |-> ${property.isLogical ? "TRUE" : "FALSE"}]>>`;
  });
  const getAttributes = (kind: "get" | "set") =>
    properties.flatMap((property) =>
      property.attributes.map(
        (attribute) => `<<${JSON.stringify(`${kind} ${attribute}`)}, ${getUnits(property.name)}>>`,
      ),
    );
  return [
    `WebStyleList ==\n  << ${list.join(",\n     ")} >>`,
    `WebStyleGetterList ==\n  << ${getAttributes("get").join(",\n     ")} >>`,
    `WebStyleSetterList ==\n  << ${getAttributes("set").join(",\n     ")} >>`,
    `WebColorWords ==\n  {${readColorWords().map(getUnits).join(", ")}}`,
  ].join("\n\n");
};
