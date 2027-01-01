import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { SpecificationError } from "./errors";

interface CssProperty {
  name: string;
  syntax?: string;
  initial?: string;
  inherited?: string;
  percentages?: string;
  longhands?: string[];
  resetLonghands?: string[];
  legacyAliasOf?: string;
  logicalPropertyGroup?: string;
  animationType?: string;
  styleDeclaration: string[];
}

interface CssType {
  name: string;
  syntax?: string;
}

interface CssAtRule {
  name: string;
  descriptors?: CssDescriptor[];
}

interface CssDescriptor {
  name: string;
  syntax?: string;
}

export interface CssData {
  selectors: CssType[];
  atrules: CssAtRule[];
  properties: CssProperty[];
  types: CssType[];
  functions: CssType[];
}

type Syntax =
  | { kind: "words"; words: string[] }
  | { kind: "char"; char: string }
  | { kind: "type"; name: string; range: string }
  | { kind: "property"; name: string }
  | { kind: "function"; name: string; item: Syntax }
  | { kind: "sequence" | "all" | "some" | "one"; items: Syntax[] }
  | { kind: "repeat"; item: Syntax; least: number; most: number; isComma: boolean }
  | { kind: "required"; item: Syntax };

export interface StyleProperty {
  name: string;
  attributes: readonly string[];
  syntax: Syntax | undefined;
  initial: string;
  isInherited: boolean;
  /** The properties that a shorthand gives values to, some of which are shorthands themselves. */
  subs: readonly string[];
  longhands: readonly string[];
  /** The other longhands that a shorthand sets to their initial values. */
  resets: readonly string[];
  /** The shorthands that map to the property, in the preferred order (CSSOM §6.6). */
  shorthands: readonly string[];
  /** Whether a shorthand gives its sides one to four values, or its axes one or two. */
  isBox: boolean;
  alias: string;
  group: string;
  isLogical: boolean;
  /** How its values are animated: none, discrete, list for a repeatable list, or value. */
  motion: string;
  takesPercent: boolean;
}

export interface StyleData {
  properties: readonly StyleProperty[];
  types: ReadonlyMap<string, Syntax>;
  functions: ReadonlyMap<string, Syntax>;
  /** The grammars of each at-rule's descriptors. */
  descriptors: ReadonlyMap<string, ReadonlyMap<string, Syntax>>;
}

const TOKEN_PATTERN =
  /\s*(<[^<>]*\[[^\]]*\]>|<[^<>]*>|\|\||&&|\||\[|\]|\{[^}]*\}|'[^']+'|[\w@-]+\(|[\w@-]+|\S)/y;

const readTokens = (text: string) => {
  const tokens: string[] = [];
  TOKEN_PATTERN.lastIndex = 0;
  for (let match = TOKEN_PATTERN.exec(text); match !== null; match = TOKEN_PATTERN.exec(text)) {
    tokens.push(match[1]);
  }
  return tokens;
};

const getGroup = (kind: "sequence" | "all" | "some" | "one", items: Syntax[]): Syntax => {
  if (items.length === 1) return items[0];
  if (kind !== "one") return { kind, items };
  const words = items.flatMap((item) => (item.kind === "words" ? item.words : []));
  const others = items.filter((item) => item.kind !== "words");
  if (words.length === 0) return { kind, items };
  const all: Syntax[] = [{ kind: "words", words }, ...others];
  return all.length === 1 ? all[0] : { kind, items: all };
};

const parseSyntax = (text: string): Syntax => {
  const tokens = readTokens(text);
  let position = 0;
  const readMultipliers = (given: Syntax): Syntax => {
    let item = given;
    for (;;) {
      const token = tokens[position];
      if (token === undefined || !/^(?:[*+?#!]|\{.*\})$/.test(token)) return item;
      position++;
      if (token === "!") {
        item = { kind: "required", item };
        continue;
      }
      const next = tokens[position];
      const isCounted = token === "#" && next !== undefined && next.startsWith("{");
      if (isCounted) position++;
      const bounds = /^\{\s*(\d+)\s*(,?)\s*(\d*|∞)\s*\}$/.exec(isCounted ? next : token);
      const least = bounds !== null ? Number(bounds[1]) : token === "*" || token === "?" ? 0 : 1;
      const most =
        bounds !== null
          ? bounds[2] === ""
            ? least
            : /^\d+$/.test(bounds[3])
              ? Number(bounds[3])
              : Infinity
          : token === "?"
            ? 1
            : Infinity;
      item = { kind: "repeat", item, least, most, isComma: token === "#" };
    }
  };
  const readTerm = (): Syntax => {
    const token = tokens[position++];
    if (token === undefined) throw new SpecificationError(`Unfinished syntax: ${text}`);
    if (token === "[") {
      const inner = readChoice();
      if (tokens[position++] !== "]") throw new SpecificationError(`Unclosed group: ${text}`);
      return inner;
    }
    if (token.endsWith("(")) {
      const item: Syntax =
        tokens[position] === ")" ? { kind: "sequence", items: [] } : readChoice();
      if (tokens[position++] !== ")") throw new SpecificationError(`Unclosed function: ${text}`);
      return { kind: "function", name: token.slice(0, -1), item };
    }
    if (token.length > 1 && token.startsWith("<")) {
      const property = /^<'([\w-]+)'\s*(?:\[.*\])?>$/.exec(token);
      if (property !== null) return { kind: "property", name: property[1] };
      const match = /^<([^\s[]+)\s*(?:\[(.*)\])?>$/.exec(token);
      if (match === null) throw new SpecificationError(`Unknown type: ${token}`);
      return { kind: "type", name: match[1], range: match[2] ?? "" };
    }
    const unit = /^\d+([a-z]*)$/.exec(token)?.[1];
    if (unit !== undefined) {
      return { kind: "type", name: unit === "" ? "number" : "angle", range: `${token},${token}` };
    }
    if (/^[\w@-]*\w[\w@-]*$/.test(token)) return { kind: "words", words: [token.toLowerCase()] };
    return { kind: "char", char: token.replaceAll("'", "") };
  };
  const readList = (
    kind: "sequence" | "all" | "some" | "one",
    separator: string | undefined,
    readItem: () => Syntax,
  ) => {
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
    return getGroup(kind, items);
  };
  const readSequence = () => readList("sequence", undefined, () => readMultipliers(readTerm()));
  const readAll = () => readList("all", "&&", readSequence);
  const readSome = () => readList("some", "||", readAll);
  const readChoice = (): Syntax => readList("one", "|", readSome);
  const syntax = readChoice();
  if (position < tokens.length) throw new SpecificationError(`Unread syntax: ${text}`);
  return syntax;
};

const visitSyntax = (syntax: Syntax, visit: (syntax: Syntax) => void): void => {
  visit(syntax);
  if ("items" in syntax) for (const item of syntax.items) visitSyntax(item, visit);
  if ("item" in syntax) visitSyntax(syntax.item, visit);
};

export const readCssData = (): CssData =>
  JSON.parse(readFileSync(createRequire(import.meta.url).resolve("@webref/css/css.json"), "utf8"));

const readColorWords = (data: CssData) =>
  data.types
    .filter((type) => /^(?:named|system|deprecated)-color$/.test(type.name))
    .flatMap((type) => (type.syntax ?? "").toLowerCase().match(/[a-z]+/g) ?? [])
    .concat("transparent", "currentcolor");

const GIVEN_RESETS = new Map([["columns", ["column-wrap"]]]);
const GIVEN_INITIALS = new Map([
  ["animation-delay", "0s"],
  ["font-family", "serif"],
  ["column-width", "auto"],
  ["stop-color", "black"],
  ["stop-opacity", "1"],
  ["-webkit-box-align", "stretch"],
  ["-webkit-box-flex", "0"],
  ["-webkit-box-ordinal-group", "1"],
  ["-webkit-box-orient", "horizontal"],
  ["-webkit-box-pack", "start"],
  ["-webkit-user-select", "auto"],
]);

const LENGTH_PATTERN =
  /^(?!.*<number)(?=.*<(?:length|border-radius|line-width|inset-value|'(?:margin|padding)))/;

const WORN_SIZE =
  "<box-size> | <anchor-size()> | -webkit-fill-available | -webkit-min-content | -webkit-max-content | -webkit-fit-content";

const GIVEN_STYLES = new Map([
  ...["width", "height", "inline-size", "block-size"].flatMap((name): [string, string][] => [
    [name, `auto | ${WORN_SIZE}`],
    [`min-${name}`, `auto | ${WORN_SIZE}`],
    [`max-${name}`, `none | ${WORN_SIZE}`],
  ]),
  ["flex-basis", "content | auto | <box-size> | <anchor-size()>"],
  ["link-parameters", "none | <link-parameter>#"],
  [
    "alignment-baseline",
    "baseline | <baseline-metric> | text-before-edge | text-after-edge | -webkit-baseline-middle",
  ],
  ["dominant-baseline", "auto | <baseline-metric> | text-before-edge | text-after-edge"],
  [
    "text-align",
    "start | end | left | right | center | <string> | justify | match-parent | justify-all | -webkit-left | -webkit-center | -webkit-right",
  ],
  ["text-orientation", "mixed | upright | sideways | sideways-right"],
  [
    "writing-mode",
    "horizontal-tb | vertical-rl | vertical-lr | sideways-rl | sideways-lr | lr | lr-tb | rl | rl-tb | tb | tb-rl",
  ],
  [
    "align-self",
    "auto | <overflow-position>? [ normal | <self-position> | anchor-center ] | stretch | <baseline-position>",
  ],
  [
    "justify-self",
    "auto | <overflow-position>? [ normal | <self-position> | left | right | anchor-center ] | stretch | <baseline-position>",
  ],
  ["clip", "auto | <legacy-rect>"],
  ["color-scheme", "normal | [ light | dark | <scheme-ident> ]+ && only?"],
  ["container-name", "none | <container-ident>+"],
  ["cursor", "<cursor-predefined> | <cursor-image># , <cursor-predefined>"],
  ["d", "none | path( <string> )"],
  [
    "image-rendering",
    "auto | smooth | high-quality | pixelated | crisp-edges | optimizespeed | optimizequality",
  ],
  [
    "paint-order",
    "normal | fill [ stroke markers? | markers stroke? ]? | stroke [ fill markers? | markers fill? ]? | markers [ fill stroke? | stroke fill? ]?",
  ],
  ["ruby-overhang", "auto | spaces | none"],
  ["stroke-dasharray", "none | [ <number [0,∞]> | <length-percentage [0,∞]> ]+#"],
  ["stroke-dashoffset", "<number> | <length-percentage>"],
  ["stroke-linejoin", "miter | miter-clip | round | bevel | arcs"],
  ["stroke-miterlimit", "<number [0,∞]>"],
  ["stroke-width", "<number [0,∞]> | <length-percentage [0,∞]>"],
  [
    "text-justify",
    "[ auto | none | inter-word | inter-character | distribute | ruby ] || no-compress",
  ],
  ["transition-property", "none | [ all | <property-ident> ]#"],
  ["view-transition-class", "none | <class-ident>+"],
  ["view-transition-name", "none | auto | match-element | <custom-ident>"],
  ["will-change", "auto | [ scroll-position | contents | <change-ident> ]#"],
]);

const GIVEN_TYPES: readonly [string, string][] = [
  ["display-inside", "flow | flow-root | table | flex | grid | grid-lanes | ruby"],
  [
    "display-legacy",
    "inline-block | inline-table | inline-flex | inline-grid | -webkit-box | -webkit-inline-box | -webkit-flex | -webkit-inline-flex",
  ],
  ["cursor-image", "[ <url> | <url-set> | <light-dark-image> ] <number>{2}?"],
  ["timeline-range-center-subject", "source | target"],
  [
    "text-edge",
    "[ [ text | ideographic | ideographic-ink | cap | ex ] [ text | ideographic | ideographic-ink | alphabetic ]? ] | alphabetic",
  ],
  [
    "single-animation-timeline",
    "auto | none | <dashed-ident> | <scroll()> | <view()> | <pointer()>",
  ],
  ["url-set", "image-set( [ [ <url> | <string> ] [ <resolution> || type(<string>) ]? ]# )"],
  [
    "image",
    "<url> | <image()> | <image-set()> | <cross-fade()> | <element()> | <paint()> | <filter()> | <gradient> | <legacy-gradient> | <light-dark-image>",
  ],
  [
    "legacy-gradient",
    "<-webkit-linear-gradient()> | <-webkit-repeating-linear-gradient()> | <-webkit-radial-gradient()> | <-webkit-repeating-radial-gradient()>",
  ],
  ...["", "repeating-"].flatMap((name): [string, string][] => [
    [
      `-webkit-${name}linear-gradient()`,
      `-webkit-${name}linear-gradient( [ <angle> | <zero> | [ [ left | right ] || [ top | bottom ] ] ]? , [ <color> <length-percentage>? ]#{2,} )`,
    ],
    [
      `-webkit-${name}radial-gradient()`,
      `-webkit-${name}radial-gradient( <position>? , [ [ [ circle | ellipse ] || [ closest-side | closest-corner | farthest-side | farthest-corner | contain | cover ] ] | <length-percentage [0,∞]>{2} ]? , [ <color> <length-percentage>? ]#{2,} )`,
    ],
  ]),
  [
    "grid-line",
    "auto | <grid-ident> | [ <integer> && <grid-ident>? ] | [ span && [ <integer [1,∞]> || <grid-ident> ] ]",
  ],
  ["anchor()", "anchor( [ <anchor-name>? && <anchor-side> ] , <length-percentage>? )"],
  ["rect()", "rect( [ <length-percentage> | auto ]{4} [ round <'border-radius'> ]? )"],
  ["legacy-rect", "rect( [ [ <length> | auto ]#{4} | [ <length> | auto ]{4} ] )"],
  [
    "mask-layer",
    "<mask-reference> || <position> [ / <bg-size> ]? || <repeat-style> || <coord-box> || [ <coord-box> | no-clip ] || <compositing-operator> || <masking-mode>",
  ],
  [
    "single-transition",
    "[ none | <single-transition-property> ] || <time [0s,∞]> || <easing-function> || <time> || <transition-behavior-value>",
  ],
  ["blur()", "blur( <length [0,∞]>? )"],
  ...["brightness", "contrast", "grayscale", "invert", "opacity", "saturate", "sepia"].map(
    (name): [string, string] => [
      `${name}()`,
      `${name}( [ <number [0,∞]> | <percentage [0,∞]> ]? )`,
    ],
  ),
  ["filter()", "filter( <image> , <filter-value-list> )"],
  ["radial-size", "[ <radial-extent> | <length-percentage [0,∞]> ]{1,2}"],
  [
    "ellipse()",
    "ellipse( [ <radial-extent> | [ <radial-extent> | <length-percentage [0,∞]> ]{2} ]? [ at <position> ]? )",
  ],
  ["font-family-name", "<string> | <local-name>"],
  ["scale()", "scale( [ <number> | <percentage> ]#{1,2} )"],
  ["scaleX()", "scaleX( [ <number> | <percentage> ] )"],
  ["scaleY()", "scaleY( [ <number> | <percentage> ] )"],
  ["scaleZ()", "scaleZ( [ <number> | <percentage> ] )"],
  ["scale3d()", "scale3d( [ <number> | <percentage> ]#{3} )"],
  ["paint", "none | <color> | <url> [ none | <color> ]? | context-fill | context-stroke"],
  ["font-src-list", "<font-src>#"],
  [
    "font-src",
    "<url> [ format( <font-format> ) ]? [ tech( <font-tech># ) ]? | local( <font-family-name> )",
  ],
  [
    "font-format",
    "<string> | collection | embedded-opentype | opentype | svg | truetype | woff | woff2",
  ],
  [
    "font-tech",
    "features-opentype | features-aat | features-graphite | color-colrv0 | color-colrv1 | color-svg | color-sbix | color-cbdt | variations | variations-avarv2 | palettes | incremental",
  ],
];

const NATIVE_TYPE =
  /^(?:length|percentage|length-percentage|angle-percentage|calc-.*|(?:calc|min|max|clamp|round|mod|rem|sin|cos|tan|asin|acos|atan|atan2|pow|sqrt|hypot|log|exp|abs|sign|progress)\(\))$/;

const DESCRIPTOR_RULES = new Set([
  "@color-profile",
  "@counter-style",
  "@font-face",
  "@font-palette-values",
  "@page",
  "@property",
  "@view-transition",
]);

const getPrefixRank = (name: string) =>
  name.startsWith("-webkit-") ? 1 : name.startsWith("-") ? 2 : 0;

const UNSHIPPED_LONGHANDS = new Set([
  "animation-delay-end",
  "animation-delay-start",
  "background-position-block",
  "background-position-inline",
  "background-repeat-block",
  "background-repeat-inline",
  "background-repeat-x",
  "background-repeat-y",
  "box-shadow-blur",
  "box-shadow-color",
  "box-shadow-offset",
  "box-shadow-position",
  "box-shadow-spread",
  "text-align-all",
]);

const GIVEN_ALIASES = new Map(
  ["top", "bottom", "left", "right"].map((side) => [`inset-${side}`, side]),
);

const UNLISTED_PROPERTIES: CssProperty[] = [
  {
    name: "-webkit-clip-path",
    legacyAliasOf: "clip-path",
    styleDeclaration: ["-webkit-clip-path", "WebkitClipPath", "webkitClipPath"],
  },
  {
    name: "-webkit-box-direction",
    syntax: "normal | reverse",
    initial: "normal",
    inherited: "yes",
    styleDeclaration: ["-webkit-box-direction", "WebkitBoxDirection", "webkitBoxDirection"],
  },
];

const GIVEN_LONGHANDS = new Map([
  ["text-box", ["text-box-trim", "text-box-edge"]],
  ["glyph-orientation-vertical", ["text-orientation"]],
  ["page-break-after", ["break-after"]],
  ["page-break-before", ["break-before"]],
  ["page-break-inside", ["break-inside"]],
  ["view-timeline", ["view-timeline-name", "view-timeline-axis", "view-timeline-inset"]],
  ["white-space", ["white-space-collapse", "text-wrap-mode", "white-space-trim"]],
  [
    "font-synthesis",
    [
      "font-synthesis-weight",
      "font-synthesis-style",
      "font-synthesis-small-caps",
      "font-synthesis-position",
    ],
  ],
]);

export const readStyleData = (given: CssData): StyleData => {
  const data = {
    ...given,
    properties: [...given.properties, ...UNLISTED_PROPERTIES].map((property) => {
      const legacyAliasOf = GIVEN_ALIASES.get(property.name);
      return legacyAliasOf === undefined
        ? property
        : { ...property, legacyAliasOf, longhands: undefined };
    }),
  };
  const all = new Map(data.properties.map((property) => [property.name, property]));
  const supported = data.properties
    .filter((property) => !UNSHIPPED_LONGHANDS.has(property.name))
    .map((property) => ({
      ...all.get(property.legacyAliasOf ?? ""),
      ...property,
      longhands: (GIVEN_LONGHANDS.get(property.name) ?? property.longhands)?.map(
        (name) => all.get(name)?.legacyAliasOf ?? name,
      ),
    }));
  const names = new Set(supported.map((property) => property.name));
  const getAlias = (property: CssProperty) =>
    property.legacyAliasOf !== undefined && names.has(property.legacyAliasOf)
      ? property.legacyAliasOf
      : "";
  const isSupported = (name: string) => names.has(name);
  const byName = new Map(supported.map((property) => [property.name, property]));
  const getSubs = (name: string): string[] => {
    const longhands = byName.get(name)?.longhands ?? [];
    return longhands.length > 0 && isSupported(longhands[0]) ? longhands.filter(isSupported) : [];
  };
  const getLonghands = (name: string): string[] =>
    getSubs(name).flatMap((sub) => (getSubs(sub).length === 0 ? [sub] : getLonghands(sub)));
  const longhands = new Map(
    supported.map((property) => [property.name, getLonghands(property.name)]),
  );
  longhands.set(
    "all",
    supported.flatMap((property) =>
      getSubs(property.name).length > 0 ||
      getAlias(property) !== "" ||
      ["all", "direction", "unicode-bidi"].includes(property.name)
        ? []
        : [property.name],
    ),
  );
  const getShorthands = (name: string) =>
    supported
      .filter(
        (property) =>
          getAlias(property) === "" &&
          !property.name.startsWith("page-break-") &&
          longhands.get(property.name)?.includes(name) === true,
      )
      .toSorted(
        (left, right) =>
          (longhands.get(right.name)?.length ?? 0) - (longhands.get(left.name)?.length ?? 0) ||
          getPrefixRank(left.name) - getPrefixRank(right.name) ||
          (left.name < right.name ? -1 : 1),
      )
      .map((property) => property.name);
  const getSyntax = (property: CssProperty) => {
    const text = GIVEN_STYLES.get(property.name) ?? property.syntax;
    return text === undefined ? undefined : parseSyntax(text);
  };
  const getInitial = (property: CssProperty) => {
    const initial = GIVEN_INITIALS.get(property.name) ?? property.initial ?? "";
    const isLength = LENGTH_PATTERN.test(property.syntax ?? "");
    return initial === "0" && isLength ? "0px" : initial;
  };
  const getTakesPercent = (property: CssProperty): boolean => {
    const syntax = property.syntax ?? "";
    return (
      !/^n\/a$/i.test(property.percentages ?? "") ||
      /percentage|alpha-value|opacity-value|<position>/.test(syntax) ||
      [...syntax.matchAll(/<'([^']+)'>/g)].some((match) =>
        supported.some((other) => other.name === match[1] && getTakesPercent(other)),
      )
    );
  };
  const properties = supported.map((property) => ({
    name: property.name,
    attributes: property.styleDeclaration,
    syntax: getSyntax(property),
    initial: getInitial(property),
    isInherited: property.inherited === "yes",
    subs: getSubs(property.name),
    longhands: longhands.get(property.name) ?? [],
    resets: (GIVEN_RESETS.get(property.name) ?? property.resetLonghands ?? []).filter(isSupported),
    shorthands: getShorthands(property.name),
    isBox:
      (property.longhands?.length === 4 && /^\S.*\{1,4\}$/.test(property.syntax ?? "")) ||
      (property.longhands?.length === 2 &&
        /^(?:\S.*\{1,2\}|<inset-value> <inset-value>\?)$/.test(property.syntax ?? "")),
    alias: getAlias(property),
    group: property.logicalPropertyGroup ?? "",
    isLogical: /(?:^|-)(?:block|inline|(?:start|end)-(?:start|end))(?:-|$)/.test(property.name),
    motion: getMotion(property.name, property.animationType),
    takesPercent: getTakesPercent(property),
  }));
  const definitions = new Map([
    ...[...data.types, ...data.functions].map((type): [string, string | undefined] => [
      type.name,
      type.syntax,
    ]),
    ...GIVEN_TYPES,
  ]);
  const types = new Map<string, Syntax>([
    ["color-word", { kind: "words", words: readColorWords(data) }],
  ]);
  const functions = new Map<string, Syntax>();
  const collect = (syntax: Syntax) => {
    visitSyntax(syntax, (item) => {
      const isProperty = item.kind === "property" && !names.has(item.name);
      if (!isProperty && item.kind !== "type") return;
      const name = isProperty ? `'${item.name}'` : item.name;
      const table = name.endsWith("()") ? functions : types;
      const definition = isProperty ? all.get(item.name)?.syntax : definitions.get(name);
      if (table.has(name) || definition === undefined || NATIVE_TYPE.test(name)) return;
      const parsed = parseSyntax(definition);
      table.set(name, parsed);
      collect(parsed);
    });
  };
  for (const property of properties) if (property.syntax !== undefined) collect(property.syntax);
  const descriptors = new Map(
    data.atrules
      .filter((rule) => DESCRIPTOR_RULES.has(rule.name))
      .map((rule): [string, Map<string, Syntax>] => [
        rule.name,
        new Map(
          (rule.descriptors ?? []).flatMap((descriptor): [string, Syntax][] =>
            descriptor.syntax === undefined
              ? []
              : [[descriptor.name, parseSyntax(descriptor.syntax)]],
          ),
        ),
      ]),
  );
  for (const table of descriptors.values()) for (const syntax of table.values()) collect(syntax);
  for (const name of ["color", "image", "gradient"]) collect({ kind: "type", name, range: "" });
  return { properties, types, functions, descriptors };
};

const getUnits = (value: string) => (value === "" ? "<<>>" : `N(${JSON.stringify(value)})`);

const getBound = (bound: string | undefined) =>
  bound !== undefined && /^-?[\d.]+[a-z%]*$/.test(bound.trim()) ? getUnits(bound.trim()) : "Absent";

const writeSyntax = (syntax: Syntax, types: ReadonlyMap<string, Syntax>): string => {
  const write = (item: Syntax) => writeSyntax(item, types);
  switch (syntax.kind) {
    case "words":
      return `[k |-> "words", words |-> {${syntax.words.map(getUnits).join(", ")}}]`;
    case "char":
      return `[k |-> "char", v |-> ${syntax.char.charCodeAt(0)}]`;
    case "type": {
      const [least, most] = syntax.range.split(",");
      return `[k |-> "type", name |-> ${JSON.stringify(syntax.name)}, least |-> ${getBound(least)}, most |-> ${getBound(most)}]`;
    }
    case "property":
      return types.has(`'${syntax.name}'`)
        ? `[k |-> "type", name |-> ${JSON.stringify(`'${syntax.name}'`)}, least |-> Absent, most |-> Absent]`
        : `[k |-> "property", name |-> ${getUnits(syntax.name)}]`;
    case "function":
      return `[k |-> "function", name |-> ${getUnits(syntax.name.toLowerCase())}, shown |-> ${getUnits(syntax.name)}, item |-> ${write(syntax.item)}]`;
    case "repeat":
      return `[k |-> "repeat", item |-> ${write(syntax.item)}, least |-> ${syntax.least}, most |-> ${syntax.most === Infinity ? 1000 : syntax.most}, isComma |-> ${getBoolean(syntax.isComma)}]`;
    case "required":
      return `[k |-> "required", item |-> ${write(syntax.item)}]`;
    default:
      return `[k |-> "${syntax.kind}", items |-> <<${syntax.items.map(write).join(", ")}>>]`;
  }
};

const getBoolean = (isTrue: boolean) => (isTrue ? "TRUE" : "FALSE");

const getMotion = (name: string, type = "") => {
  if (name === "animation-delay" || /^not animatable/i.test(type)) return "none";
  if (/^discrete$/i.test(type)) return "discrete";
  return /^repeatable list/i.test(type) ? "list" : "value";
};

export const writeStyleTables = (data: StyleData) => {
  const getNames = (names: readonly string[]) => `<<${names.map(getUnits).join(", ")}>>`;
  const list = data.properties.map(
    (property) =>
      `<<${getUnits(property.name)}, [syntax |-> ${property.syntax === undefined ? "Absent" : writeSyntax(property.syntax, data.types)}, initial |-> ${getUnits(property.initial)}, isInherited |-> ${getBoolean(property.isInherited)}, subs |-> ${getNames(property.subs)}, longhands |-> ${getNames(property.longhands)}, resets |-> ${getNames(property.resets)}, shorthands |-> ${getNames(property.shorthands)}, isBox |-> ${getBoolean(property.isBox)}, takesPercent |-> ${getBoolean(property.takesPercent)}, alias |-> ${getUnits(property.alias)}, group |-> ${getUnits(property.group)}, isLogical |-> ${getBoolean(property.isLogical)}, motion |-> ${JSON.stringify(property.motion)}]>>`,
  );
  const getAttributes = (kind: "get" | "set") =>
    data.properties.flatMap((property) =>
      property.attributes.map(
        (attribute) => `<<${JSON.stringify(`${kind} ${attribute}`)}, ${getUnits(property.name)}>>`,
      ),
    );
  const getSyntaxes = (syntaxes: ReadonlyMap<string, Syntax>) =>
    [...syntaxes].map(
      (entry) => `<<${JSON.stringify(entry[0])}, ${writeSyntax(entry[1], data.types)}>>`,
    );
  return [
    `WebStyleList ==\n  << ${list.join(",\n     ")} >>`,
    `WebStyleGetterList ==\n  << ${getAttributes("get").join(",\n     ")} >>`,
    `WebStyleSetterList ==\n  << ${getAttributes("set").join(",\n     ")} >>`,
    `CssTypeList ==\n  << ${getSyntaxes(data.types).join(",\n     ")} >>`,
    `CssDescriptorList ==\n  << ${[...data.descriptors].map((rule) => `<<${JSON.stringify(rule[0])}, HtmlTable(<<${[...rule[1]].map((entry) => `<<${getUnits(entry[0])}, ${writeSyntax(entry[1], data.types)}>>`).join(",\n       ")}>>, 1, ${rule[1].size})>>`).join(",\n     ")} >>`,
    `CssFunctionList ==\n  << ${getSyntaxes(data.functions).join(",\n     ")} >>`,
  ].join("\n\n");
};
