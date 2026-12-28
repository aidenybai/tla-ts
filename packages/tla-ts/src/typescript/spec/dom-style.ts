// Recorded in Chrome 159: a property that sets others, or that is another name of one.
const COMPOUND_STYLES = [
  "animation",
  "animationRange",
  "background",
  "backgroundPosition",
  "border",
  "borderBlock",
  "borderBlockColor",
  "borderBlockEnd",
  "borderBlockStart",
  "borderBlockStyle",
  "borderBlockWidth",
  "borderBottom",
  "borderColor",
  "borderImage",
  "borderInline",
  "borderInlineColor",
  "borderInlineEnd",
  "borderInlineStart",
  "borderInlineStyle",
  "borderInlineWidth",
  "borderLeft",
  "borderRadius",
  "borderRight",
  "borderSpacing",
  "borderStyle",
  "borderTop",
  "borderWidth",
  "columnRule",
  "columns",
  "containIntrinsicSize",
  "container",
  "flex",
  "flexFlow",
  "font",
  "fontSynthesis",
  "fontVariant",
  "gap",
  "grid",
  "gridArea",
  "gridColumn",
  "gridColumnGap",
  "gridGap",
  "gridRow",
  "gridRowGap",
  "gridTemplate",
  "inset",
  "insetBlock",
  "insetInline",
  "listStyle",
  "margin",
  "marginBlock",
  "marginInline",
  "marker",
  "mask",
  "maskPosition",
  "offset",
  "outline",
  "overflow",
  "overscrollBehavior",
  "padding",
  "paddingBlock",
  "paddingInline",
  "pageBreakAfter",
  "pageBreakBefore",
  "pageBreakInside",
  "placeContent",
  "placeItems",
  "placeSelf",
  "positionTry",
  "scrollMargin",
  "scrollMarginBlock",
  "scrollMarginInline",
  "scrollPadding",
  "scrollPaddingBlock",
  "scrollPaddingInline",
  "scrollTimeline",
  "textBox",
  "textDecoration",
  "textEmphasis",
  "textWrap",
  "transition",
  "viewTimeline",
  "whiteSpace",
  "wordWrap",
];

const RELATED_WORDS = {
  columns: ["column"],
  font: ["line"],
  gap: ["column", "grid", "row"],
  gridColumnGap: ["column", "gap"],
  gridGap: ["column", "gap", "row"],
  gridRowGap: ["gap", "row"],
  inset: ["bottom", "left", "right", "top"],
  pageBreakAfter: ["break"],
  pageBreakBefore: ["break"],
  pageBreakInside: ["break"],
  placeContent: ["align", "justify"],
  placeItems: ["align", "justify"],
  placeSelf: ["align", "justify"],
  whiteSpace: ["text"],
  wordWrap: ["overflow"],
};

// Recorded in Chrome 159: a keyword or a length reads back as other text, such as flex: none as 0 0 auto.
const REWRITTEN_STYLES = [
  "animation",
  "background",
  "backgroundPosition",
  "backgroundSize",
  "borderImage",
  "columnRule",
  "counterIncrement",
  "counterReset",
  "counterSet",
  "flex",
  "flexFlow",
  "mask",
  "maskPosition",
  "maskSize",
  "objectPosition",
  "offset",
  "offsetAnchor",
  "offsetPosition",
  "perspectiveOrigin",
  "placeContent",
  "textBox",
  "textDecoration",
  "textWrap",
  "transformOrigin",
  "transition",
  "whiteSpace",
];

const NUMBER_STYLES = [
  "fillOpacity",
  "flexGrow",
  "flexShrink",
  "floodOpacity",
  "lineHeight",
  "opacity",
  "order",
  "scale",
  "shapeImageThreshold",
  "stopOpacity",
  "strokeOpacity",
  "zIndex",
];

export const STYLE_MODEL = `const COMPOUND_STYLES = ${JSON.stringify(COMPOUND_STYLES)};
const RELATED_WORDS = ${JSON.stringify(RELATED_WORDS)};
const REWRITTEN_STYLES = ${JSON.stringify(REWRITTEN_STYLES)};
const NUMBER_STYLES = ${JSON.stringify(NUMBER_STYLES)};
const UNMODELED_STYLES = ["cssText", "getPropertyPriority", "item", "length", "parentRule"];

const styleMissing = process.getBuiltinModule("tla-ts:dom", "CSSStyleDeclaration") ?? Object.prototype;

const isStyleProperty = (key) =>
  typeof key === "string" &&
  !UNMODELED_STYLES.includes(key) &&
  !(key in Object.prototype) &&
  (styleMissing === Object.prototype || key in styleMissing);

const getStyleKey = (name) => {
  if (name.startsWith("--")) return name;
  const key = name.toLowerCase().replace(/^-(?=webkit-)/, "").replace(/-([a-z])/g, (_match, letter) => letter.toUpperCase());
  return key === "float" ? "cssFloat" : key;
};

const STYLE_VALUES = Symbol("style values");

const isAnyStyle = (key) => key === "all" || key.startsWith("webkit");

const isCompoundStyle = (key) => isAnyStyle(key) || COMPOUND_STYLES.includes(key);

const getStyleWords = (key) => [/^[a-z]+/.exec(key)[0], ...(RELATED_WORDS[key] ?? [])];

const isRelatedStyle = (first, second) => {
  if (first.startsWith("--") || second.startsWith("--")) return false;
  if (!isCompoundStyle(first) && !isCompoundStyle(second)) return false;
  if (isAnyStyle(first) || isAnyStyle(second)) return true;
  const words = getStyleWords(second);
  return getStyleWords(first).some((word) => words.includes(word));
};

const isKeptStyle = (key, text) => {
  if (isAnyStyle(key) || REWRITTEN_STYLES.includes(key)) return false;
  if (/^[a-z]+(?:-[a-z]+)*$/.test(text)) return true;
  const [, unit] = /^(?:0|[1-9]\\d{0,4})(?:\\.\\d?[1-9])?(px|em|rem|vh|vw|%)?$/.exec(text) ?? [];
  const isNumber = NUMBER_STYLES.includes(key);
  return unit === undefined
    ? isNumber && /^[\\d.]+$/.test(text) && (!text.includes(".") || !["order", "zIndex"].includes(key))
    : unit !== "%" || !isNumber;
};

const readStyle = (style, key) => {
  const values = style[STYLE_VALUES];
  if (Object.keys(values).some((name) => name !== key && isRelatedStyle(name, key))) return undefined;
  const text = values[key] ?? "";
  return text === "" || isKeptStyle(key, text) ? text : undefined;
};

const writeStyle = (style, key, value) => {
  const { [key]: _previous, ...others } = style[STYLE_VALUES];
  const text = value === null ? "" : String(value).trim();
  const isStored = text !== "" || (isCompoundStyle(key) && Object.keys(others).some((name) => isRelatedStyle(name, key)));
  const entries = Object.entries(isStored ? { ...others, [key]: text } : others);
  Reflect.defineProperty(style, STYLE_VALUES, {
    value: Object.fromEntries(entries.sort(([first], [second]) => (first < second ? -1 : 1))),
    writable: true,
    configurable: true,
  });
};

const stylePrototype = {
  [STYLE_VALUES]: {},
  setProperty(name, value, priority) {
    if (priority !== undefined && priority !== "") return styleMissing.setProperty;
    const key = getStyleKey(name);
    if (key.startsWith("--") || isStyleProperty(key)) writeStyle(this, key, value);
  },
  getPropertyValue(name) {
    const key = getStyleKey(name);
    return key.startsWith("--") ? (this[STYLE_VALUES][key] ?? "") : isStyleProperty(key) ? this[key] : "";
  },
  removeProperty(name) {
    const key = getStyleKey(name);
    if (!key.startsWith("--") && !isStyleProperty(key)) return "";
    const text = key.startsWith("--") ? this.getPropertyValue(name) : readStyle(this, key);
    writeStyle(this, key, "");
    return text ?? new Proxy({}, { get: () => styleMissing[key] });
  },
};
Object.setPrototypeOf(
  stylePrototype,
  new Proxy(Object.create(styleMissing), {
    get: (target, key, style) =>
      (isStyleProperty(key) ? readStyle(style, key === "float" ? "cssFloat" : key) : undefined) ??
      Reflect.get(target, key, style),
    set(target, key, value, style) {
      if (!isStyleProperty(key)) return Reflect.set(target, key, value, style);
      writeStyle(style, key === "float" ? "cssFloat" : key, value);
      return true;
    },
  }),
);`;
