import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Argument,
  type DictionaryType,
  type ExtendedAttribute,
  type FieldType,
  type IDLInterfaceMemberType,
  type IDLInterfaceMixinMemberType,
  type IDLNamespaceMemberType,
  type IDLRootType,
  type IDLTypeDescription,
  type OperationMemberType,
  parse,
  type ValueDescription,
} from "webidl2";
import { WebIdlError } from "./errors";
import { writeStyleTables, type StyleData } from "./web-css";

type Member = IDLInterfaceMemberType | IDLInterfaceMixinMemberType | IDLNamespaceMemberType;

interface Attribute {
  name: string;
  type: string;
  idl: IDLTypeDescription;
  attributes: ExtendedAttribute[];
  isReadonly: boolean;
  isStatic: boolean;
  member: Member;
}

interface Operation {
  name: string;
  overloads: OperationMemberType[];
  isStatic: boolean;
}

export interface WebInterface {
  name: string;
  kind: "interface" | "namespace" | "callback";
  parent: string | undefined;
  attributes: ExtendedAttribute[];
  members: Member[];
}

export interface WebIdl {
  interfaces: Map<string, WebInterface>;
  dictionaries: Map<string, DictionaryType[]>;
  enums: Map<string, string[]>;
  typedefs: Map<string, IDLTypeDescription>;
  callbacks: Set<string>;
  callbackInterfaces: Set<string>;
  mixinNames: Map<Member, string>;
  /** The members that only a secure context gets, by their own attribute or their declaration's. */
  secureMembers: Set<Member>;
  memberScopes: Map<Member, readonly string[]>;
  /** The interfaces that legacy names, such as SVGPoint, stand for. */
  aliases: Map<string, string>;
  /** Every member that the files declare, even one that a window doesn't get. */
  declared: { spec: string; key: string }[];
}

const EXCLUDED_FILES = new Set([
  // https://compat.spec.whatwg.org/#windoworientation-interface keeps these from hosts that aren't mobile.
  "compat.idl",
  "testutils.idl",
  "webextensions.idl",
  "webextensions-browser-global.idl",
]);

const EXCLUDED_ATTRIBUTES = new Set(["IsolatedContext"]);

const getAttribute = (attributes: readonly ExtendedAttribute[], name: string) =>
  attributes.find((attribute) => attribute.name === name);

const SCOPE_GROUPS = new Map([
  ["Window", "Window"],
  ["DedicatedWorker", "Worker"],
  ["SharedWorker", "Worker"],
  ["ServiceWorker", "Worker"],
  ["PaintWorklet", "Worklet"],
  ["LayoutWorklet", "Worklet"],
  ["AnimationWorklet", "Worklet"],
  ["AudioWorklet", "Worklet"],
]);
const SCOPES = [...SCOPE_GROUPS.keys()];

interface Typed {
  type: string;
}

const hasType = (node: Typed, type: string) => node.type === type;

const getScopes = (attributes: readonly ExtendedAttribute[]) => {
  const exposed = getAttribute(attributes, "Exposed")?.rhs;
  if (exposed === null || exposed === undefined || hasType(exposed, "*")) return SCOPES;
  const names =
    exposed.type === "identifier"
      ? [exposed.value]
      : exposed.type === "identifier-list"
        ? exposed.value.map((entry) => entry.value)
        : [];
  return SCOPES.filter(
    (scope) => names.includes(scope) || names.includes(SCOPE_GROUPS.get(scope) ?? scope),
  );
};

const isIncluded = (attributes: readonly ExtendedAttribute[]) =>
  getScopes(attributes).length > 0 &&
  !attributes.some((attribute) => EXCLUDED_ATTRIBUTES.has(attribute.name));

const getMemberName = (member: Member) =>
  "name" in member && typeof member.name === "string" ? member.name : undefined;

const getAliases = (name: string, attributes: readonly ExtendedAttribute[]) => {
  if (name === "Document") return ["HTMLDocument"];
  const aliases = getAttribute(attributes, "LegacyWindowAlias")?.rhs;
  if (aliases?.type === "identifier") return [aliases.value];
  return aliases?.type === "identifier-list" ? aliases.value.map((entry) => entry.value) : [];
};

const getMemberKey = (owner: string, member: Member) =>
  `${owner}.${getMemberName(member) || ("special" in member && member.special) || member.type}`;

export const readWebIdl = (directory: string) => {
  const idl: WebIdl = {
    mixinNames: new Map(),
    secureMembers: new Set(),
    memberScopes: new Map(),
    declared: [],
    aliases: new Map(),
    interfaces: new Map(),
    dictionaries: new Map(),
    enums: new Map(),
    typedefs: new Map(),
    callbacks: new Set(),
    callbackInterfaces: new Set(),
  };
  const mixins = new Map<string, Member[]>();
  const partials: { name: string; attributes: ExtendedAttribute[]; members: Member[] }[] = [];
  const includes: { target: string; mixin: string }[] = [];
  for (const file of readdirSync(directory).toSorted()) {
    if (!file.endsWith(".idl") || file.endsWith(".tentative.idl") || EXCLUDED_FILES.has(file)) {
      continue;
    }
    const spec = file.slice(0, -".idl".length);
    const definitions: IDLRootType[] = parse(
      readFileSync(join(directory, file), "utf8")
        // Deviation from Touch Events: its IDL makes this a named getter, which its prose and browsers do not.
        .replace("getter boolean getModifierState", "boolean getModifierState")
        // Deviation from CSS Scroll Snap 2: its IDL lacks the names that https://drafts.csswg.org/css-scroll-snap-2/#event-handlers-on-elements-document-and-window-objects gives.
        .replace("onsnapchanged", "onscrollsnapchange")
        .replace("onsnapchanging", "onscrollsnapchanging")
        // https://github.com/WebAssembly/threads adds this member, and browsers ship it.
        .replace(/(dictionary MemoryDescriptor \{[^}]*)\}/, "$1 boolean shared = false; }")
        // https://w3c.github.io/mediacapture-extensions/#mediastreamtrack-in-dedicated-workers exposes these to workers with partial interfaces.
        .replaceAll(
          /\[Exposed=Window\](?=\s+interface (?:MediaStream|MediaStreamTrackEvent) :)/g,
          "[Exposed=(Window,DedicatedWorker)]",
        )
        // https://w3c.github.io/mediacapture-extensions/#the-mediastreamtrackaudiostats-interface has these in a partial interface that its IDL leaves out.
        .replace(
          /interface MediaStreamTrackAudioStats \{/,
          (start) =>
            `${start} readonly attribute unsigned long long deliveredFrames;` +
            " readonly attribute DOMHighResTimeStamp deliveredFramesDuration;" +
            " readonly attribute unsigned long long totalFrames;" +
            " readonly attribute DOMHighResTimeStamp totalFramesDuration;",
        )
        // https://wicg.github.io/capability-delegation/spec.html#monkey-patch-to-html-initiating-delegation
        .replace(/(dictionary WindowPostMessageOptions [^{]*\{)/, "$1 DOMString? delegate;")
        // Deviation from Storage Access: its IDL lacks the argument that https://privacycg.github.io/saa-non-cookie-storage/#document-changes adds.
        .replace(
          "requestStorageAccess()",
          "requestStorageAccess(optional StorageAccessTypes? types)",
        )
        // Deviation from CSSOM View: without the defaults, a call that asks for no alignment snaps to its target as in browsers.
        .replace(/ScrollLogicalPosition (block|inline) = "[a-z]+";/g, "ScrollLogicalPosition $1;")
        // Deviation from the drafts' IDL: only their prose has the next attributes reflect.
        .replace(
          "[SecureContext] attribute DOMString privateToken;",
          "[CEReactions, Reflect, SecureContext] attribute DOMString privateToken;",
        )
        .replace(
          /\[CEReactions\](?= attribute DOMString (?:csp|connectionAllowlist|capture);)/,
          "[CEReactions, Reflect]",
        )
        // https://privacycg.github.io/private-click-measurement reflects this in prose only.
        .replace(
          "  attribute boolean credentialless;",
          "  [CEReactions, Reflect] attribute boolean credentialless;",
        )
        .replace(
          "[CEReactions] attribute unsigned long attributionSourceId;",
          "[CEReactions, Reflect] attribute unsigned long attributionSourceId;",
        )
        // https://wicg.github.io/portals/#dom-htmlportalelement-src reflects this in prose only.
        .replace(
          /(interface HTMLPortalElement[\s\S]*?\[CEReactions)(?=\] attribute USVString src;)/,
          "$1, ReflectURL",
        )
        // Deviation from CSS Font Loading: its IDL lacks this attribute, whose getter and setter its prose defines.
        .replace(
          /(interface FontFace \{[\s\S]*?attribute CSSOMString width;)/,
          "$1 attribute CSSOMString stretch; attribute CSSOMString sizeAdjust;",
        )
        // https://github.com/w3c/csswg-drafts/issues/12537
        .replace(
          /(dictionary FontFaceDescriptors \{[\s\S]*?CSSOMString lineGapOverride = "normal";)/,
          '$1 CSSOMString sizeAdjust = "100%";',
        )
        // https://github.com/w3c/csswg-drafts/issues/556
        .replace(
          /partial interface Document \{\s+(Element\? elementFromPoint\([^)]*\);\s+sequence<Element> elementsFromPoint\([^)]*\);)/,
          "partial interface mixin DocumentOrShadowRoot { $1 }; partial interface Document {",
        )
        // https://github.com/w3c/csswg-drafts/issues/12731#issuecomment-3885728833
        .replace("readonly attribute Element? scrollParent;", () => "Element? scrollParent();")
        // https://github.com/w3c/csswg-drafts/pull/12362
        .replace(
          "CaretPosition? caretPositionFromPoint(",
          "Range? caretRangeFromPoint(optional double x = 0, optional double y = 0); $&",
        )
        // https://github.com/whatwg/html/pull/10364
        .replace(
          /^interface mixin GlobalEventHandlers \{/m,
          "$& attribute EventHandler oncontentvisibilityautostatechange;",
        )
        // Deviation from UI Events: its IDL truncates these, and Pointer Events §3.1 lets them have fractions.
        .replaceAll(/\blong (?=(?:screen|client)[XY] = 0;)/g, "double ")
        // Deviation from Web Animations 1: level 2 widens keyframe offsets in prose that its IDL leaves out.
        .replaceAll(
          /\bdouble\?(?= +offset = null;)/g,
          "(double or CSSNumericValue or TimelineRangeOffset or DOMString)?",
        )
        .replace(
          /\(double\? or sequence<double\?>\)(?= +offset = \[\];)/,
          "(double? or CSSNumericValue or TimelineRangeOffset or DOMString or sequence<(double or CSSNumericValue or TimelineRangeOffset or DOMString)?>)",
        )
        // https://drafts.css-houdini.org/css-paint-api-1/#drawing-a-cssimagevalue
        .replace(
          /(?<=typedef \()(?=HTMLOrSVGImageElement\s+or\s+HTMLVideoElement)/,
          "CSSImageValue or ",
        )
        // Deviation from Web Animations 2: the extracted IDL lacks these attributes, which the draft has.
        .replace(
          /(?<=attribute AnimationTrigger\? +trigger;)/,
          () =>
            " attribute (TimelineRangeOffset or CSSNumericValue or CSSKeywordValue or DOMString) rangeStart;" +
            " attribute (TimelineRangeOffset or CSSNumericValue or CSSKeywordValue or DOMString) rangeEnd;",
        ),
    );
    for (const definition of definitions) {
      if (definition.type === "includes") {
        includes.push({ target: definition.target, mixin: definition.includes });
        continue;
      }
      if (definition.type === "typedef") {
        idl.typedefs.set(definition.name, definition.idlType);
        continue;
      }
      if (definition.type === "enum") {
        idl.enums.set(
          definition.name,
          definition.values.map((value) => value.value),
        );
        continue;
      }
      if (definition.type === "callback") {
        idl.callbacks.add(definition.name);
        continue;
      }
      if (definition.type === "dictionary") {
        const parts = idl.dictionaries.get(definition.name) ?? [];
        parts.push(definition);
        idl.dictionaries.set(definition.name, parts);
        continue;
      }
      const attributes = definition.extAttrs;
      const members: Member[] = [];
      for (const member of definition.members) {
        idl.declared.push({ spec, key: getMemberKey(definition.name, member) });
        if (!isIncluded(member.extAttrs) || !isIncluded(attributes)) continue;
        members.push(member);
        const isPart = definition.type === "interface mixin" || definition.partial;
        const scopes = getScopes(member.extAttrs).filter(
          (scope) => !isPart || getScopes(attributes).includes(scope),
        );
        idl.memberScopes.set(member, scopes);
        const isWholeSecure = getAttribute(attributes, "SecureContext") !== undefined && isPart;
        if (isWholeSecure || getAttribute(member.extAttrs, "SecureContext") !== undefined) {
          idl.secureMembers.add(member);
        }
      }
      if (definition.type === "interface mixin") {
        for (const member of members) idl.mixinNames.set(member, definition.name);
        mixins.set(definition.name, [...(mixins.get(definition.name) ?? []), ...members]);
        continue;
      }
      if (definition.type === "callback interface") {
        idl.callbackInterfaces.add(definition.name);
        if (members.some((member) => member.type === "const")) {
          idl.interfaces.set(definition.name, {
            name: definition.name,
            kind: "callback",
            parent: undefined,
            attributes,
            members: members.filter((member) => member.type === "const"),
          });
        }
        continue;
      }
      if (definition.partial) {
        partials.push({
          name: definition.name,
          attributes: attributes.filter((attribute) => attribute.name === "LegacyOverrideBuiltIns"),
          members,
        });
        continue;
      }
      if (!isIncluded(attributes)) continue;
      for (const alias of getAliases(definition.name, attributes))
        idl.aliases.set(alias, definition.name);
      idl.interfaces.set(definition.name, {
        name: definition.name,
        kind: definition.type === "namespace" ? "namespace" : "interface",
        parent: definition.type === "interface" ? (definition.inheritance ?? undefined) : undefined,
        attributes,
        members,
      });
    }
  }
  for (const partial of partials) {
    const definition = idl.interfaces.get(partial.name);
    definition?.members.push(...partial.members);
    definition?.attributes.push(...partial.attributes);
  }
  for (const include of includes) {
    idl.interfaces.get(include.target)?.members.push(...(mixins.get(include.mixin) ?? []));
  }
  for (const definition of idl.interfaces.values()) {
    if (definition.parent !== undefined && !idl.interfaces.has(definition.parent)) {
      throw new WebIdlError(`${definition.name} inherits ${definition.parent}, which is left out`);
    }
  }
  return idl;
};

const INTEGER_TYPES = new Map<string, [number, boolean]>([
  ["byte", [8, true]],
  ["octet", [8, false]],
  ["short", [16, true]],
  ["unsigned short", [16, false]],
  ["long", [32, true]],
  ["unsigned long", [32, false]],
  ["long long", [64, true]],
  ["unsigned long long", [64, false]],
]);

const FLOAT_TYPES = new Map<string, [boolean, boolean]>([
  ["float", [true, false]],
  ["unrestricted float", [true, true]],
  ["double", [false, false]],
  ["unrestricted double", [false, true]],
]);

const STRING_TYPES = new Set(["DOMString", "USVString", "ByteString"]);

const BUFFER_TYPES = new Map([
  ["ArrayBuffer", ["ArrayBuffer"]],
  ["SharedArrayBuffer", ["SharedArrayBuffer"]],
  ["DataView", ["DataView"]],
  ...[
    "Int8Array",
    "Int16Array",
    "Int32Array",
    "Uint8Array",
    "Uint16Array",
    "Uint32Array",
    "Uint8ClampedArray",
    "BigInt64Array",
    "BigUint64Array",
    "Float16Array",
    "Float32Array",
    "Float64Array",
  ].map((name): [string, string[]] => [name, [name]]),
]);

const getText = (value: string) => JSON.stringify(value);
const getTuple = (items: readonly string[]) =>
  items.length === 0 ? "<<>>" : `<<${items.join(", ")}>>`;
const getUnits = (value: string) => (value === "" ? "<<>>" : `N(${getText(value)})`);
const getBoolean = (isTrue: boolean) => (isTrue ? "TRUE" : "FALSE");

export const createTypeWriter = (idl: WebIdl) => {
  const write = (type: IDLTypeDescription, attributes: readonly ExtendedAttribute[]): string => {
    const inner = writeInner(type, attributes);
    return type.nullable ? `[k |-> "nullable", t |-> ${inner}]` : inner;
  };
  const writeInner = (
    type: IDLTypeDescription,
    attributes: readonly ExtendedAttribute[],
  ): string => {
    const annotations = [...attributes, ...type.extAttrs];
    if (type.union) {
      const allowances = annotations.filter((attribute) => attribute.name.startsWith("Allow"));
      const types = type.idlType.map((member) => write(member, allowances));
      return `[k |-> "union", ts |-> ${getTuple(types)}]`;
    }
    if (type.generic !== "") {
      const types = type.idlType.map((member) => write(member, []));
      if (type.generic === "record") {
        return `[k |-> "record", key |-> ${types[0]}, t |-> ${types[1]}]`;
      }
      return `[k |-> ${getText(type.generic)}, t |-> ${types[0]}]`;
    }
    const name = type.idlType;
    if (typeof name !== "string") throw new WebIdlError("An IDL type has no name");
    const integer = INTEGER_TYPES.get(name);
    if (integer !== undefined) {
      const mode =
        getAttribute(annotations, "EnforceRange") !== undefined
          ? "enforce"
          : getAttribute(annotations, "Clamp") !== undefined
            ? "clamp"
            : "wrap";
      return `[k |-> "integer", bits |-> ${integer[0]}, signed |-> ${getBoolean(integer[1])}, mode |-> "${mode}"]`;
    }
    const float = FLOAT_TYPES.get(name);
    if (float !== undefined) {
      return `[k |-> "float", isSingle |-> ${getBoolean(float[0])}, isUnrestricted |-> ${getBoolean(float[1])}]`;
    }
    if (STRING_TYPES.has(name)) {
      const isNullEmpty = getAttribute(annotations, "LegacyNullToEmptyString") !== undefined;
      return `[k |-> "${name}", isNullEmpty |-> ${getBoolean(isNullEmpty)}]`;
    }
    const buffer = BUFFER_TYPES.get(name);
    if (buffer !== undefined) {
      const isShared = getAttribute(annotations, "AllowShared") !== undefined;
      const isResizable = getAttribute(annotations, "AllowResizable") !== undefined;
      return `[k |-> "buffer", name |-> ${getText(buffer[0])}, canShare |-> ${getBoolean(isShared)}, canResize |-> ${getBoolean(isResizable)}]`;
    }
    if (["undefined", "any", "boolean", "bigint", "object", "symbol"].includes(name)) {
      return `[k |-> ${getText(name)}]`;
    }
    const typedef = idl.typedefs.get(name);
    if (typedef !== undefined) return write(typedef, annotations);
    if (idl.enums.has(name)) return `[k |-> "enum", name |-> ${getText(name)}]`;
    if (idl.dictionaries.has(name)) return `[k |-> "dictionary", name |-> ${getText(name)}]`;
    if (idl.callbacks.has(name)) {
      const isLegacy = ["EventHandlerNonNull", "OnErrorEventHandlerNonNull"].includes(name);
      return `[k |-> "callback", isObjectAllowed |-> ${getBoolean(isLegacy || name === "OnBeforeUnloadEventHandlerNonNull")}]`;
    }
    if (idl.callbackInterfaces.has(name)) {
      return `[k |-> "callbackInterface", name |-> ${getText(name)}]`;
    }
    return `[k |-> "interface", name |-> ${getText(idl.aliases.get(name) ?? name)}]`;
  };
  return write;
};

const getNumber = (text: string) => {
  const value = Number(text);
  return Number.isInteger(value) && Math.abs(value) < 2 ** 31
    ? `IntV(${value})`
    : `Num(StrToNum(${getUnits(String(value))}))`;
};

const getDefault = (value: ValueDescription) => {
  switch (value.type) {
    case "string":
      return `Str(${getUnits(value.value)})`;
    case "number":
      return getNumber(value.value);
    case "boolean":
      return value.value ? "True" : "False";
    case "null":
      return "Null";
    case "Infinity":
      return value.negative ? "Num(NegInf)" : "Num(PosInf)";
    case "NaN":
      return "Num(NaN)";
    case "sequence":
      return "WebEmptySequence";
    case "dictionary":
      return "Undefined";
    default:
      throw new WebIdlError("An IDL default has an unknown kind");
  }
};

const isUndefinedDefault = (value: ValueDescription) =>
  hasType(value, "identifier") || hasType(value, "undefined");

const getDictionaryFields = (idl: WebIdl, name: string): FieldType[] => {
  const parts = idl.dictionaries.get(name) ?? [];
  const parent = parts.find((part) => part.inheritance !== null)?.inheritance;
  return [
    ...(parent === undefined || parent === null ? [] : getDictionaryFields(idl, parent)),
    ...parts
      .flatMap((part) => part.members)
      .toSorted((left, right) => (left.name < right.name ? -1 : 1)),
  ];
};

const getHandlerNames = (idl: WebIdl) => [
  ...new Set(
    ["HTMLElement", "HTMLBodyElement"].flatMap((name) =>
      (idl.interfaces.get(name)?.members ?? []).flatMap((member) =>
        member.type === "attribute" &&
        typeof member.idlType.idlType === "string" &&
        member.idlType.idlType.endsWith("EventHandler")
          ? [member.name.slice(2)]
          : [],
      ),
    ),
  ),
];

const getInclusiveAncestors = (idl: WebIdl, name: string): string[] => {
  const parent = idl.interfaces.get(name)?.parent;
  return parent === undefined ? [name] : [name, ...getInclusiveAncestors(idl, parent)];
};

const NOT_JSON_NAMES = new Set(["any", "undefined", "symbol", "bigint"]);

const isJsonType = (idl: WebIdl, type: IDLTypeDescription): boolean => {
  if (type.union || Array.isArray(type.idlType)) {
    const inner = Array.isArray(type.idlType) ? type.idlType : [type.idlType];
    return (
      (type.union || ["sequence", "FrozenArray", "record"].includes(type.generic)) &&
      inner.every((part) => typeof part === "string" || isJsonType(idl, part))
    );
  }
  if (typeof type.idlType !== "string" || type.generic !== "") return false;
  const name = type.idlType;
  const typedef = idl.typedefs.get(name);
  if (typedef !== undefined) return isJsonType(idl, typedef);
  const parts = idl.dictionaries.get(name);
  if (parts !== undefined) {
    return parts.every(
      (part) =>
        part.members.every((member) => isJsonType(idl, member.idlType)) &&
        (part.inheritance === null || isJsonType(idl, { ...type, idlType: part.inheritance })),
    );
  }
  if (idl.interfaces.has(name)) {
    return getInclusiveAncestors(idl, name).some((ancestor) =>
      idl.interfaces.get(ancestor)?.members.some((member) => getMemberName(member) === "toJSON"),
    );
  }
  return ![NOT_JSON_NAMES, BUFFER_TYPES, idl.callbacks, idl.callbackInterfaces].some((names) =>
    names.has(name),
  );
};

const hasUnforgeable = (idl: WebIdl, name: string) =>
  idl.interfaces
    .get(name)
    ?.members.some((member) => getAttribute(member.extAttrs, "LegacyUnforgeable") !== undefined) ===
  true;

export interface ImplementedOperators {
  has: (name: string) => boolean;
}

/** The attributes of each interface that WebSlots_X names, which read and write the slot of that name or go to X_get and X_set. */
export type SlotAttributes = ReadonlyMap<string, ReadonlySet<string>>;

export interface WebTables {
  dom: string;
  worker: string;
  members: { id: string; key: string; isImplemented: boolean }[];
}

interface ExoticArm {
  depth: number;
  name: string;
  operators: string;
}

const EXOTIC_OPERATORS = [
  { kind: "count", dispatcher: "WebItemCount", parameters: "s, this" },
  { kind: "at", dispatcher: "WebItemAt", parameters: "s, this, i" },
  { kind: "setAt", dispatcher: "WebSetItemAt", parameters: "s, this, i, v" },
  { kind: "names", dispatcher: "WebItemNames", parameters: "s, this" },
  { kind: "named", dispatcher: "WebItemNamed", parameters: "s, this, name" },
  { kind: "setNamed", dispatcher: "WebSetItemNamed", parameters: "s, this, name, v" },
  { kind: "deleteNamed", dispatcher: "WebDeleteItemNamed", parameters: "s, this, name" },
];

const getDescriptorName = (attribute: string) =>
  attribute.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

const SVG_LIVE_TYPE = /^SVG(?:Animated\w+|PointList|StringList)$/;

const SPECIAL_KINDS = new Map([
  ["indexed getter", "at"],
  ["indexed setter", "setAt"],
  ["named getter", "named"],
  ["named setter", "setNamed"],
  ["named deleter", "deleteNamed"],
]);

const getExoticFlags = (
  idl: WebIdl,
  name: string,
  writeType: ReturnType<typeof createTypeWriter>,
) => {
  const chain = getInclusiveAncestors(idl, name).flatMap(
    (ancestor) => idl.interfaces.get(ancestor) ?? [],
  );
  const findSpecial = (special: string, options: { isIndexed: boolean }) =>
    chain
      .flatMap((ancestor) => ancestor.members)
      .filter((member) => member.type === "operation")
      .find(
        (member) =>
          member.special === special &&
          (member.arguments[0]?.idlType.idlType === "unsigned long") === options.isIndexed,
      );
  const hasAttribute = (attribute: string) =>
    chain.some((ancestor) => getAttribute(ancestor.attributes, attribute) !== undefined);
  const isIndexed = findSpecial("getter", { isIndexed: true }) !== undefined;
  const isNamed = findSpecial("getter", { isIndexed: false }) !== undefined;
  if (!isIndexed && !isNamed) return undefined;
  const writeSetter = (isIndexedSetter: boolean) => {
    const value = findSpecial("setter", { isIndexed: isIndexedSetter })?.arguments[1];
    return value === undefined ? "Absent" : writeType(value.idlType, value.extAttrs);
  };
  return `[isIndexed |-> ${getBoolean(isIndexed)}, isNamed |-> ${getBoolean(isNamed)}, itemType |-> ${writeSetter(true)}, nameType |-> ${writeSetter(false)}, isDeleted |-> ${getBoolean(findSpecial("deleter", { isIndexed: false }) !== undefined)}, isOverriding |-> ${getBoolean(hasAttribute("LegacyOverrideBuiltIns"))}, isHidden |-> ${getBoolean(hasAttribute("LegacyUnenumerableNamedProperties"))}]`;
};

const survivesContextLoss = (member: Member) =>
  getAttribute(member.extAttrs, "WebGLHandlesContextLoss") !== undefined;

const getLostResult = (operation: Operation) => {
  const type = operation.overloads[0].idlType;
  if (type?.nullable === true || type?.idlType === "any") return "null";
  return operation.name.startsWith("create") ? "made" : "nothing";
};

const writeGlObjects = (overloads: readonly OperationMemberType[]) => {
  const places = new Set(
    overloads.flatMap((overload) =>
      overload.arguments.flatMap((argument, index) => {
        const type = argument.idlType.idlType;
        return typeof type === "string" && type.startsWith("WebGL") ? [index + 1] : [];
      }),
    ),
  );
  return `<<${[...places].map((place) => `Val(r).args[${place}]`).join(", ")}>>`;
};

export const writeWebTables = (
  idl: WebIdl,
  implemented: ImplementedOperators,
  slots: SlotAttributes,
  models: ReadonlyMap<string, string>,
  styles: StyleData,
  workerInterfaces: ReadonlySet<string>,
): WebTables => {
  const writeType = createTypeWriter(idl);
  const hasReactions = implemented.has("WebReact");
  const members: WebTables["members"] = [];
  const intrinsicNames = ["WebAgent", "WebWindowProperties"];
  const interfaceLines: string[] = [];
  const heirLines: string[] = [];
  const propertyLines: string[] = [];
  const secureNames = new Map<string, Set<string>>();
  const isWorkerInterface = (definition: WebInterface) =>
    workerInterfaces.has(definition.name) || !getScopes(definition.attributes).includes("Window");
  const addSecureName = (owner: string, name: string) =>
    secureNames.set(owner, (secureNames.get(owner) ?? new Set()).add(name));
  const hiddenNames = new Map(SCOPES.map((scope) => [scope, new Map<string, Set<string>>()]));
  const hideName = (scopes: readonly string[], owner: string, name: string) => {
    for (const [scope, owners] of hiddenNames) {
      if (!scopes.includes(scope)) owners.set(owner, (owners.get(owner) ?? new Set()).add(name));
    }
  };
  const builtins: string[] = [];
  const pairArms: string[] = [];
  const glConstants = new Map<string, number>();
  const eventInits: string[] = [];
  const exoticLines: string[] = [];
  const exoticArms = new Map(
    EXOTIC_OPERATORS.map((operator): [string, ExoticArm[]] => [operator.kind, []]),
  );
  const writeOverloads = (overloads: readonly { arguments: readonly Argument[] }[]) =>
    getTuple(
      overloads.map((overload) =>
        getTuple(
          overload.arguments.map((argument, index) => {
            const missing =
              argument.default === null || isUndefinedDefault(argument.default)
                ? "Absent"
                : getDefault(argument.default);
            const type = writeType(argument.idlType, argument.extAttrs);
            const isTagged =
              argument.idlType.generic === "sequence" &&
              overloads.some(
                (other) => (other.arguments[index]?.idlType.generic ?? "sequence") !== "sequence",
              );
            return `[t |-> ${isTagged ? `[k |-> "union", ts |-> ${getTuple([type])}]` : type}, opt |-> ${getBoolean(argument.optional)}, rest |-> ${getBoolean(argument.variadic)}, default |-> ${missing}]`;
          }),
        ),
      ),
    );
  const getLength = (overloads: readonly { arguments: readonly Argument[] }[]) =>
    Math.min(
      ...overloads.map(
        (overload) =>
          overload.arguments.filter((argument) => !argument.optional && !argument.variadic).length,
      ),
    );
  const ordered: WebInterface[] = [];
  const visit = (definition: WebInterface) => {
    if (ordered.includes(definition)) return;
    const parent =
      definition.parent === undefined ? undefined : idl.interfaces.get(definition.parent);
    if (parent !== undefined) visit(parent);
    ordered.push(definition);
  };
  for (const name of [...idl.interfaces.keys()].toSorted()) {
    const definition = idl.interfaces.get(name);
    if (definition !== undefined) visit(definition);
  }
  const addInterface = (definition: WebInterface) => {
    const name = definition.name;
    const arms: string[] = [];
    const operatorPrefix = name === "console" ? "Console" : name;
    const operationNames = new Set(
      definition.members.flatMap((member) => (member.type === "operation" ? [member.name] : [])),
    );
    const getOperator = (member: Member, suffix: string) => {
      const shared = [idl.mixinNames.get(member), models.get(name)]
        .map((owner) => `${owner}_${suffix}`)
        .find((operator) => implemented.has(operator));
      return shared !== undefined && !implemented.has(`${name}_${suffix}`)
        ? shared
        : `${operatorPrefix}_${suffix}`;
    };
    const getKey = (member: Member) => getMemberKey(idl.mixinNames.get(member) ?? name, member);
    const record = (member: Member, id: string, options: { isImplemented: boolean }) => {
      members.push({ id, key: getKey(member), isImplemented: options.isImplemented });
      return options.isImplemented;
    };
    const stop = `WebStop(<<${getText(name)}, m>>)`;
    const isGlobal = getAttribute(definition.attributes, "Global") !== undefined;
    const isEvent = getInclusiveAncestors(idl, name).includes("Event");
    const constructors = definition.members.filter((member) => member.type === "constructor");
    const creator = isEvent && !implemented.has(`${name}_new`) ? "WebEventNew" : `${name}_new`;
    const isHtml = constructors.some(
      (member) => getAttribute(member.extAttrs, "HTMLConstructor") !== undefined,
    );
    const spaceName = getAttribute(definition.attributes, "LegacyNamespace")?.rhs;
    const space = spaceName?.type === "identifier" ? spaceName.value : undefined;
    const hasInterfaceObject =
      getAttribute(definition.attributes, "LegacyNoInterfaceObject") === undefined &&
      space === undefined;
    if (space !== undefined) {
      propertyLines.push(
        `[t |-> "link", o |-> ${getText(`Web${space}`)}, k |-> SV(${getText(name)}), to |-> ${getText(`Web${name}`)}]`,
      );
    }
    if (name === "WebAssembly") {
      for (const error of ["CompileError", "LinkError", "RuntimeError"]) {
        propertyLines.push(
          `[t |-> "error", o |-> "WebWebAssembly", k |-> SV(${getText(error)}), name |-> ${getText(error)}]`,
        );
      }
    }
    const aliasNames = getAliases(name, definition.attributes);
    intrinsicNames.push(`Web${name}`, `Web${name}Prototype`, `WebOwn${name}`);
    const isHeir = getInclusiveAncestors(idl, name)
      .slice(1)
      .some((ancestor) => hasUnforgeable(idl, ancestor));
    if (isHeir && !isGlobal) heirLines.push(`<<"WebOwn${name}", "WebOwn${definition.parent}">>`);
    interfaceLines.push(
      `[name |-> ${getText(name)}, units |-> ${getUnits(name)}, tag |-> ${getUnits(space === undefined ? name : `${space}.${name}`)}, parent |-> ${getText(definition.parent ?? "")}, kind |-> "${definition.kind}", length |-> ${constructors.length === 0 ? 0 : getLength(constructors)}, isGlobal |-> ${getBoolean(isGlobal)}, isShown |-> ${getBoolean(hasInterfaceObject)}, aliases |-> ${getTuple(aliasNames.map(getUnits))}]`,
    );
    if (isEvent) {
      const initializer = getInclusiveAncestors(idl, name)
        .flatMap((ancestor) => idl.interfaces.get(ancestor)?.members ?? [])
        .find((member) => member.type === "constructor")?.arguments[1]?.idlType.idlType;
      if (typeof initializer === "string") {
        eventInits.push(`${name} |-> ${getText(initializer)}`);
      }
    }
    if (isHtml) {
      if (
        record(constructors[0], `${name}()`, {
          isImplemented: implemented.has("WebHtmlConstructor"),
        })
      )
        arms.push(`m = "constructor" -> WebHtmlConstructor(s, f, ${getText(name)}, nt)`);
    } else if (constructors.length > 0) {
      const isImplemented = record(constructors[0], `${name}()`, {
        isImplemented: implemented.has(creator),
      });
      arms.push(
        `m = "constructor" -> LET r == WebConstruct(s, f, ${getText(name)}, args, nt, ${writeOverloads(constructors)}) IN IF IsAbrupt(r) THEN r ELSE ${isImplemented ? `${creator}(r.s, Val(r).this, Val(r).args)` : stop}`,
      );
    } else if (definition.kind !== "namespace") {
      arms.push(`m = "constructor" -> ThrowTypeError(s)`);
    }
    const factory = getAttribute(definition.attributes, "LegacyFactoryFunction");
    if (factory?.rhs?.type === "identifier" && implemented.has(`${name}_factory`)) {
      const overloads = [{ arguments: factory.arguments }];
      propertyLines.push(
        `[t |-> "factory", o |-> "GlobalObject", id |-> <<${getText(`Web${name}`)}, "factory">>, len |-> ${getLength(overloads)}, k |-> SV(${getText(factory.rhs.value)}), interface |-> ${getText(name)}]`,
      );
      arms.push(
        `m = "factory" -> LET r == WebOperation(s, ${getText(name)}, TRUE, Undefined, args, ${writeOverloads(overloads)}) IN IF nt = Undefined THEN ThrowTypeError(s) ELSE IF IsAbrupt(r) THEN r ELSE ${name}_factory(r.s, nt, Val(r).args)`,
      );
    }
    const eventInit = isEvent ? constructors[0]?.arguments[1]?.idlType.idlType : undefined;
    const initialized = new Set(
      typeof eventInit === "string"
        ? getDictionaryFields(idl, eventInit)
            .filter(
              (field) =>
                !/k \|-> "(?:sequence|FrozenArray|record|dictionary|union)"/.test(
                  writeType(field.idlType, []),
                ),
            )
            .map((field) => field.name)
        : [],
    );
    const attributes: Attribute[] = [];
    const operations = new Map<string, Operation>();
    const statics = new Map<string, Operation>();
    const holder = isGlobal
      ? name === "Window"
        ? "GlobalObject"
        : `WebOwn${name}`
      : definition.kind === "namespace"
        ? `Web${name}`
        : `Web${name}Prototype`;
    if (getAttribute(definition.attributes, "SecureContext") !== undefined && hasInterfaceObject) {
      addSecureName("GlobalObject", name);
    }
    for (const member of definition.members) {
      if (!idl.secureMembers.has(member) || !("name" in member) || member.name === null) continue;
      addSecureName(
        "special" in member && member.special === "static" ? `Web${name}` : holder,
        member.name,
      );
    }
    const scopes = getScopes(definition.attributes);
    const factoryName = getAttribute(definition.attributes, "LegacyFactoryFunction")?.rhs;
    for (const shown of [
      ...(hasInterfaceObject ? [name] : []),
      ...aliasNames,
      ...(factoryName?.type === "identifier" ? [factoryName.value] : []),
    ]) {
      hideName(scopes, "GlobalObject", shown);
    }
    for (const member of isGlobal ? [] : definition.members) {
      const memberName = getMemberName(member);
      const memberScopes = idl.memberScopes.get(member) ?? SCOPES;
      if (memberName === undefined || memberScopes.length === SCOPES.length) continue;
      hideName(
        SCOPES.filter((scope) => memberScopes.includes(scope) || !scopes.includes(scope)),
        "special" in member && member.special === "static" ? `Web${name}` : holder,
        memberName,
      );
    }
    const unscopables: string[] = [];
    const isLosable = definition.members.some(survivesContextLoss);
    for (const member of definition.members) {
      if (member.type === "const") {
        const value = getDefault(member.value);
        record(member, `${name}.${member.name}`, { isImplemented: true });
        // TLC has no integers past 31 bits, which only INVALID_INDEX needs.
        if (
          member.idlType.idlType === "GLenum" &&
          member.value.type === "number" &&
          Number(member.value.value) < 2 ** 31
        ) {
          glConstants.set(member.name, Number(member.value.value));
        }
        const holders =
          definition.kind === "namespace" || definition.kind === "callback"
            ? [`Web${name}`]
            : [`Web${name}`, `Web${name}Prototype`];
        for (const constantHolder of holders) {
          propertyLines.push(
            `V(${getText(constantHolder)}, SV(${getText(member.name)}), ${value}, FALSE, TRUE, FALSE)`,
          );
        }
      } else if (member.type === "attribute") {
        attributes.push({
          name: member.name,
          type: writeType(member.idlType, member.extAttrs),
          idl: member.idlType,
          attributes: member.extAttrs,
          isReadonly: member.readonly,
          isStatic: member.special === "static",
          member,
        });
        if (member.special === "stringifier") {
          propertyLines.push(
            getAttribute(member.extAttrs, "LegacyUnforgeable") === undefined || isGlobal
              ? `WebM("${holder}", SV("toString"), "Web${name}", "toString", 0, TRUE)`
              : `WebM("WebOwn${name}", SV("toString"), "Web${name}", "toString", 0, FALSE)`,
          );
          const stringifier = getOperator(member, `get_${member.name}`);
          if (implemented.has(stringifier)) {
            arms.push(
              `m = "toString" -> IF ~WebIs(s, this, ${getText(name)}) THEN ThrowTypeError(s) ELSE ${stringifier}(s, this)`,
            );
          }
        }
      } else if (member.type === "operation") {
        const isStringifier = member.special === "stringifier";
        const operationName = isStringifier ? "toString" : member.name;
        if (operationName === null || operationName === undefined || operationName === "") {
          const kind = SPECIAL_KINDS.get(
            `${member.arguments[0]?.idlType.idlType === "unsigned long" ? "indexed" : "named"} ${member.special}`,
          );
          record(member, `${name}[${member.special}]`, {
            isImplemented: implemented.has(`${models.get(name) ?? name}_${kind}`),
          });
          continue;
        }
        const table = member.special === "static" ? statics : operations;
        const known = table.get(operationName);
        if (known !== undefined) known.overloads.push(member);
        else {
          table.set(operationName, {
            name: operationName,
            overloads: [member],
            isStatic: member.special === "static",
          });
        }
      }
      if (getAttribute(member.extAttrs, "Unscopable") !== undefined) {
        const memberName = getMemberName(member);
        if (memberName !== undefined) unscopables.push(memberName);
      }
    }
    for (const attribute of attributes) {
      const isUnforgeable = getAttribute(attribute.attributes, "LegacyUnforgeable") !== undefined;
      const owner = attribute.isStatic
        ? `Web${name}`
        : isUnforgeable && !isGlobal
          ? `WebOwn${name}`
          : holder;
      const forwards = getAttribute(attribute.attributes, "PutForwards")?.rhs;
      const isReplaceable = getAttribute(attribute.attributes, "Replaceable") !== undefined;
      const isLenientSetter =
        getAttribute(attribute.attributes, "LegacyLenientSetter") !== undefined;
      const hasSetter =
        !attribute.isReadonly || forwards !== undefined || isReplaceable || isLenientSetter;
      const reflect = [
        "Reflect",
        "ReflectURL",
        "ReflectNonNegative",
        "ReflectPositive",
        "ReflectPositiveWithFallback",
        "ReflectSetter",
      ]
        .map((reflectName) => getAttribute(attribute.attributes, reflectName))
        .find((found) => found !== undefined);
      const contentName =
        reflect === undefined
          ? undefined
          : reflect.rhs?.type === "string"
            ? JSON.parse(reflect.rhs.value)
            : attribute.name.toLowerCase();
      const defaultText = getAttribute(attribute.attributes, "ReflectDefault")?.rhs;
      const range = getAttribute(attribute.attributes, "ReflectRange")?.rhs;
      const getReflection = () => {
        const defaultValue =
          defaultText !== null && defaultText !== undefined && "value" in defaultText
            ? typeof defaultText.value === "string"
              ? defaultText.value.startsWith('"')
                ? `Str(${getUnits(JSON.parse(defaultText.value))})`
                : getNumber(defaultText.value)
              : "Absent"
            : "Absent";
        const limits =
          range !== null && range !== undefined && range.type === "integer-list"
            ? getTuple(range.value.map((entry) => entry.value))
            : "<<>>";
        return `[name |-> ${getUnits(contentName)}, attribute |-> <<${getText(name)}, ${getText(attribute.name)}>>, mode |-> "${reflect?.name ?? ""}", t |-> ${attribute.type}, default |-> ${defaultValue}, range |-> ${limits}]`;
      };
      const canReflect =
        contentName !== undefined &&
        (name === "ElementInternals" || getInclusiveAncestors(idl, name).includes("Element"));
      const isLenient = getAttribute(attribute.attributes, "LegacyLenientThis") !== undefined;
      const wrong = isLenient ? "Ok(s, Undefined)" : "ThrowTypeError(s)";
      const guard = (body: string) =>
        attribute.isStatic || definition.kind === "namespace"
          ? body
          : isGlobal || name === "EventTarget" || name === "WorkerGlobalScope"
            ? `LET self == WebGlobalThis(s, this) IN IF ~WebIs(s, self, ${getText(name)}) THEN ${wrong} ELSE ${body.replaceAll(/\b([st]), this\b/g, "$1, self")}`
            : `IF ~WebIs(s, this, ${getText(name)}) THEN ${wrong} ELSE ${body}`;
      const guardRead = (body: string) =>
        "generic" in attribute.idl && attribute.idl.generic === "Promise"
          ? `WebPromise(${guard(body)})`
          : guard(body);
      const slotOwner = [
        idl.mixinNames.get(attribute.member) ?? name,
        ...(attribute.member.type === "attribute" && `${attribute.member.special}` === "inherit"
          ? getInclusiveAncestors(idl, name)
          : [name]),
        models.get(name) ?? name,
      ].find((candidate) => slots.get(candidate)?.has(attribute.name) === true);
      const isDescriptor = implemented.has(`${name}_read`);
      const animatedType =
        implemented.has("SvgAnimated") && typeof attribute.idl.idlType === "string"
          ? SVG_LIVE_TYPE.exec(attribute.idl.idlType)?.[0]
          : undefined;
      const isGetterReflected = canReflect && reflect?.name !== "ReflectSetter";
      const getter = getOperator(attribute.member, `get_${attribute.name}`);
      const isEventHandler =
        "idlType" in attribute.idl &&
        typeof attribute.idl.idlType === "string" &&
        attribute.idl.idlType.endsWith("EventHandler");
      if (implemented.has(getter)) {
        record(attribute.member, `${name}.${attribute.name}`, { isImplemented: true });
        const read =
          name === "Window"
            ? `WebInPage(s, WebHomeOfWindow(s, this), LAMBDA t : ${getter}(t, this))`
            : `${getter}(s, this)`;
        arms.push(`m = ${getText(`get ${attribute.name}`)} -> ${guardRead(read)}`);
      } else if (isDescriptor) {
        record(attribute.member, `${name}.${attribute.name}`, { isImplemented: true });
        arms.push(
          `m = ${getText(`get ${attribute.name}`)} -> ${guard(`${name}_read(s, this, ${getUnits(getDescriptorName(attribute.name))})`)}`,
        );
      } else if (slotOwner !== undefined) {
        record(attribute.member, `${name}.${attribute.name}`, { isImplemented: true });
        const read =
          !operationNames.has("get") && implemented.has(`${slotOwner}_get`)
            ? `${slotOwner}_get(s, this, ${getText(attribute.name)})`
            : `Ok(s, Slots(s, this).${attribute.name})`;
        arms.push(`m = ${getText(`get ${attribute.name}`)} -> ${guardRead(read)}`);
      } else if (animatedType !== undefined) {
        record(attribute.member, `${name}.${attribute.name}`, { isImplemented: true });
        const read = `SvgAnimated(s, this, ${getText(attribute.name)}, ${getUnits(attribute.name)}, ${getText(animatedType)})`;
        arms.push(`m = ${getText(`get ${attribute.name}`)} -> ${guard(read)}`);
      } else if (isGetterReflected && implemented.has("WebReflectGet")) {
        record(attribute.member, `${name}.${attribute.name}`, { isImplemented: true });
        arms.push(
          `m = ${getText(`get ${attribute.name}`)} -> ${guard(`WebReflectGet(s, this, ${getReflection()})`)}`,
        );
      } else if (isEventHandler && implemented.has("WebHandlerGet")) {
        record(attribute.member, `${name}.${attribute.name}`, { isImplemented: true });
        arms.push(
          `m = ${getText(`get ${attribute.name}`)} -> ${guard(`WebHandlerGet(s, this, ${getUnits(attribute.name.slice(2))})`)}`,
        );
      } else if (isEvent && initialized.has(attribute.name) && implemented.has("WebEventGet")) {
        record(attribute.member, `${name}.${attribute.name}`, { isImplemented: true });
        arms.push(
          `m = ${getText(`get ${attribute.name}`)} -> ${guard(`WebEventGet(s, this, ${getText(attribute.name)}, ${attribute.type === '[k |-> "any"]' ? "Undefined" : "Null"})`)}`,
        );
      } else {
        record(attribute.member, `${name}.${attribute.name}`, { isImplemented: false });
        arms.push(`m = ${getText(`get ${attribute.name}`)} -> ${guardRead(stop)}`);
      }
      if (hasSetter) {
        const setter = getOperator(attribute.member, `set_${attribute.name}`);
        const isReacting =
          implemented.has("WebReact") &&
          getAttribute(attribute.attributes, "CEReactions") !== undefined;
        const react = (body: string) =>
          isReacting ? `WebReact(${body.replace("(r.s,", "(WebReactions(r.s),")})` : body;
        const convert = (body: string) =>
          guard(
            `LET r == WebConvertSetter(s, args, ${attribute.type}) IN IF IsAbrupt(r) THEN IF r.c.type = "return" THEN Ok(r.s, Undefined) ELSE r ELSE ${react(body)}`,
          );
        const arm = `m = ${getText(`set ${attribute.name}`)} -> `;
        const noteSetter = (isImplemented: boolean) =>
          record(attribute.member, `${name}.${attribute.name}=`, { isImplemented });
        if (forwards !== undefined && forwards?.type === "identifier") {
          arms.push(
            `${arm}${guard(`WebPutForwards(s, this, ${getUnits(attribute.name)}, ${getUnits(forwards.value)}, args)`)}`,
          );
          noteSetter(true);
        } else if (isReplaceable) {
          arms.push(`${arm}${guard(`WebReplace(s, this, ${getUnits(attribute.name)}, args)`)}`);
          noteSetter(true);
        } else if (isLenientSetter) {
          arms.push(`${arm}${guard("Ok(s, Undefined)")}`);
          noteSetter(true);
        } else if (implemented.has(setter)) {
          arms.push(`${arm}${convert(`${setter}(r.s, this, Val(r))`)}`);
          noteSetter(true);
        } else if (isDescriptor) {
          arms.push(
            `${arm}${convert(`${name}_write(r.s, this, ${getUnits(getDescriptorName(attribute.name))}, Val(r))`)}`,
          );
          noteSetter(true);
        } else if (slotOwner !== undefined) {
          const write = implemented.has(`${slotOwner}_set`)
            ? `${slotOwner}_set(r.s, this, ${getText(attribute.name)}, Val(r))`
            : `Ok(SetSlots(r.s, this, [${attribute.name} |-> Val(r)]), Undefined)`;
          arms.push(`${arm}${convert(write)}`);
          noteSetter(true);
        } else if (canReflect && implemented.has("WebReflectSet")) {
          arms.push(`${arm}${convert(`WebReflectSet(r.s, this, ${getReflection()}, Val(r))`)}`);
          noteSetter(true);
        } else if (isEventHandler && implemented.has("WebHandlerSet")) {
          arms.push(
            `${arm}${convert(`WebHandlerSet(r.s, this, ${getUnits(attribute.name.slice(2))}, Val(r))`)}`,
          );
          noteSetter(true);
        } else {
          noteSetter(false);
          arms.push(`${arm}${convert(stop)}`);
        }
      }
      propertyLines.push(
        `WebG(${getText(owner)}, SV(${getText(attribute.name)}), "Web${name}", ${getText(`get ${attribute.name}`)}, ${hasSetter ? getText(`set ${attribute.name}`) : '""'}, ${getBoolean(!isUnforgeable)})`,
      );
    }
    for (const operation of [...operations.values(), ...statics.values()]) {
      const overloads = operation.overloads;
      const mixinOperator = `${idl.mixinNames.get(overloads[0])}_${operation.name}`;
      const isStaticHomonym = !operation.isStatic && statics.has(operation.name);
      const operator =
        isStaticHomonym && implemented.has(mixinOperator)
          ? mixinOperator
          : getOperator(overloads[0], operation.name);
      const isUnforgeable = overloads.some(
        (overload) => getAttribute(overload.extAttrs, "LegacyUnforgeable") !== undefined,
      );
      const isDefaultJson =
        operation.name === "toJSON" &&
        overloads.some((overload) => getAttribute(overload.extAttrs, "Default") !== undefined);
      const isDefaulted = isDefaultJson && implemented.has("WebDefaultToJson");
      const isImplemented = implemented.has(operator);
      const isItem =
        !isImplemented &&
        operation.name === "item" &&
        overloads[0].special === "getter" &&
        overloads[0].arguments[0]?.idlType.idlType === "unsigned long" &&
        implemented.has(`${models.get(name) ?? name}_at`);
      record(overloads[0], `${name}.${operation.name}()`, {
        isImplemented: isImplemented || isDefaulted || isItem,
      });
      const id = operation.isStatic ? `static ${operation.name}` : operation.name;
      const isReacting =
        implemented.has("WebReact") &&
        overloads.some((overload) => getAttribute(overload.extAttrs, "CEReactions") !== undefined);
      const isPromise = overloads.some((overload) => overload.idlType?.generic === "Promise");
      const isReceiverless = operation.isStatic || definition.kind === "namespace";
      if (isImplemented || !isDefaulted) {
        const call = isItem
          ? "WebItemOr(r.s, Val(r).this, Val(r).args[1])"
          : !isImplemented
            ? stop
            : isReacting
              ? `WebReact(${operator}(WebReactions(r.s), Val(r).this, Val(r).args))`
              : isLosable && !overloads.some(survivesContextLoss)
                ? `LET held == GlHeld(r.s, Val(r).this, ${writeGlObjects(overloads)}, ${getText(getLostResult(operation))}) IN IF held # Absent THEN held ELSE ${operator}(r.s, Val(r).this, Val(r).args)`
                : `${operator}(r.s, Val(r).this, Val(r).args)`;
        const body = `LET r == WebOperation(s, ${getText(name)}, ${getBoolean(isReceiverless)}, this, args, ${writeOverloads(overloads)}) IN IF IsAbrupt(r) THEN r ELSE ${call}`;
        arms.push(`m = ${getText(id)} -> ${isPromise ? `WebPromise(${body})` : body}`);
      } else {
        const names = getInclusiveAncestors(idl, name)
          .toReversed()
          .flatMap((ancestor) => idl.interfaces.get(ancestor)?.members ?? [])
          .flatMap((member) =>
            member.type === "attribute" &&
            member.special !== "static" &&
            isJsonType(idl, member.idlType)
              ? [member.name]
              : [],
          );
        arms.push(
          `m = "toJSON" -> IF ~WebIs(s, this, ${getText(name)}) THEN ThrowTypeError(s) ELSE WebDefaultToJson(s, this, ${getTuple(names.map((attributeName) => `SV(${getText(attributeName)})`))})`,
        );
      }
      const owner = operation.isStatic
        ? `Web${name}`
        : isUnforgeable && !isGlobal
          ? `WebOwn${name}`
          : holder;
      propertyLines.push(
        `WebM(${getText(owner)}, SV(${getText(operation.name)}), "Web${name}", ${getText(id)}, ${getLength(overloads)}, ${getBoolean(!isUnforgeable)})`,
      );
    }
    if (name === "CSSStyleProperties" && implemented.has("WebStyleGet")) {
      const wrong = `IF ~WebIs(s, this, ${getText(name)}) THEN ThrowTypeError(s) ELSE`;
      const textType = '[k |-> "DOMString", isNullEmpty |-> TRUE]';
      arms.push(
        `m \\in DOMAIN WebStyleGetters -> ${wrong} WebStyleGet(s, this, WebStyleGetters[m])`,
        `m \\in DOMAIN WebStyleSetters -> ${wrong} LET r == WebConvertSetter(s, args, ${textType}) IN IF IsAbrupt(r) THEN r ELSE WebReact(WebStyleSet(WebReactions(r.s), this, WebStyleSetters[m], Val(r)))`,
      );
      for (const attribute of styles.properties.flatMap((property) => property.attributes)) {
        members.push({
          id: `${name}.${attribute}`,
          key: `${name}.${attribute}`,
          isImplemented: true,
        });
        propertyLines.push(
          `WebG(${getText(holder)}, SV(${getText(attribute)}), "Web${name}", ${getText(`get ${attribute}`)}, ${getText(`set ${attribute}`)}, TRUE)`,
        );
      }
    }
    if (unscopables.length > 0) {
      propertyLines.push(
        `[t |-> "unscopables", o |-> "${holder}", names |-> ${getTuple(unscopables.map((entry) => `SV(${getText(entry)})`))}]`,
      );
    }
    const iterables = definition.members.filter((member) =>
      ["iterable", "maplike", "setlike", "async_iterable"].includes(member.type),
    );
    for (const member of iterables) {
      const types = "idlType" in member && Array.isArray(member.idlType) ? member.idlType : [];
      const kind =
        member.type === "iterable"
          ? types.length === 2
            ? "pair"
            : "value"
          : hasType(member, "async_iterable")
            ? types.length === 1
              ? "asyncValue"
              : "asyncPair"
            : member.type;
      const isCollection = member.type === "maplike" || member.type === "setlike";
      const isReadonly = "readonly" in member && member.readonly === true;
      const likes = isCollection
        ? [
            "entries",
            "forEach",
            "has",
            "keys",
            "values",
            ...(member.type === "maplike" ? ["get"] : []),
            ...(isReadonly ? [] : ["clear", "delete", member.type === "maplike" ? "set" : "add"]),
          ].filter((method) => !operations.has(method))
        : [];
      propertyLines.push(
        `[t |-> "iterable", o |-> "Web${name}Prototype", interface |-> ${getText(name)}, kind |-> "${kind}", names |-> ${getTuple(likes.map(getText))}]`,
      );
      if (isCollection) {
        const valueType = types.at(-1);
        arms.push(
          `m \\in {${["size", ...likes].map(getText).join(", ")}} -> WebLikeOperation(s, this, ${getText(name)}, ${getText(member.type)}, m, args, ${writeType(types[0], [])}, ${valueType === undefined ? "Absent" : writeType(valueType, [])})`,
        );
      }
      const hasEntries = kind === "pair" ? implemented.has(`${name}_pairs`) : false;
      record(member, `${name}[Symbol.iterator]()`, {
        isImplemented:
          kind === "value" ||
          isCollection ||
          hasEntries ||
          (hasType(member, "async_iterable") && implemented.has(`${name}_iterate`)),
      });
      if (kind === "asyncValue" && "arguments" in member && implemented.has(`${name}_iterate`)) {
        arms.push(
          `m = "values" -> LET r == WebOperation(s, ${getText(name)}, FALSE, this, args, ${writeOverloads([member])}) IN IF IsAbrupt(r) THEN r ELSE WebAsyncIteration(r.s, Val(r).this, ${getText(name)}, Val(r).args[1])`,
        );
      }
      if (kind === "asyncPair" && implemented.has(`${name}_iterate`)) {
        arms.push(
          `m \\in {"entries", "keys", "values"} -> LET r == WebOperation(s, ${getText(name)}, FALSE, this, args, ${writeOverloads([{ arguments: [] }])}) IN IF IsAbrupt(r) THEN r ELSE WebAsyncIteration(r.s, Val(r).this, ${getText(name)}, m)`,
        );
      }
      if (hasEntries) {
        pairArms.push(`name = ${getText(name)} -> ${name}_pairs(s, this)`);
        arms.push(
          `m \\in {"entries", "keys", "values", "forEach"} -> WebPairIteration(s, this, ${getText(name)}, m, args)`,
        );
      }
    }
    const exotic = getExoticFlags(idl, name, writeType);
    if (exotic !== undefined && !isGlobal) exoticLines.push(`${name} |-> ${exotic}`);
    for (const [kind, implementers] of exoticArms) {
      const operators = models.get(name) ?? name;
      if (!operationNames.has(kind) && implemented.has(`${operators}_${kind}`)) {
        implementers.unshift({
          depth: getInclusiveAncestors(idl, name).length,
          name,
          operators,
        });
      }
    }
    const hasIndexedGetter = definition.members.some(
      (member) =>
        member.type === "operation" &&
        member.special === "getter" &&
        member.arguments[0]?.idlType.idlType === "unsigned long",
    );
    if (hasIndexedGetter && iterables.length === 0) {
      propertyLines.push(
        `[t |-> "iterable", o |-> "Web${name}Prototype", interface |-> ${getText(name)}, kind |-> "indexed", names |-> <<>>]`,
      );
    }
    builtins.push(
      `Web${name}Builtin(s, f, m, this, args, nt) ==\n${arms.map((arm, index) => `  ${index === 0 ? "CASE" : "  []"} ${arm}`).join("\n")}${arms.length === 0 ? "  " : "\n    [] OTHER -> "}${stop}`,
    );
  };
  const takeNames = (owners: Map<string, Set<string>>) => {
    const lines = [...owners].map(
      (entry) =>
        `<<${getText(entry[0])}, {${[...entry[1]].map((name) => `SV(${getText(name)})`).join(", ")}}>>`,
    );
    owners.clear();
    return `<< ${lines.join(",\n     ")} >>`;
  };
  const takeTables = () => ({
    lists: [
      { name: "Interfaces", value: `<< ${interfaceLines.splice(0).join(",\n     ")} >>` },
      { name: "Heirs", value: `<< ${heirLines.splice(0).join(",\n     ")} >>` },
      { name: "RealmMembers", value: `<< ${propertyLines.splice(0).join(",\n     ")} >>` },
      { name: "SecureNames", value: takeNames(secureNames) },
    ],
    hiddenNames: [...hiddenNames].map((entry) => ({ scope: entry[0], value: takeNames(entry[1]) })),
    builtins: builtins.splice(0),
  });
  const writeIndex = (names: readonly string[], start: number) =>
    `[${names.map((name, index) => `${name} |-> ${start + index + 1}`).join(",\n   ")}]`;
  for (const definition of ordered) if (!isWorkerInterface(definition)) addInterface(definition);
  const domTables = takeTables();
  const domIntrinsicCount = intrinsicNames.length;
  for (const definition of ordered) if (isWorkerInterface(definition)) addInterface(definition);
  const workerTables = takeTables();
  const dictionaryLines = [...idl.dictionaries.keys()].map((name) => {
    const fields = getDictionaryFields(idl, name).map((field) => {
      const missing =
        field.default === null ||
        isUndefinedDefault(field.default) ||
        (field.default.type === "null" && field.idlType.generic === "sequence")
          ? "Absent"
          : getDefault(field.default);
      return `[name |-> ${getText(field.name)}, key |-> SV(${getText(field.name)}), t |-> ${writeType(field.idlType, field.extAttrs)}, required |-> ${getBoolean(field.required)}, default |-> ${missing}]`;
    });
    return `${name} |-> ${getTuple(fields)}`;
  });
  const enumLines = [...idl.enums].map(
    (entry) => `${entry[0]} |-> {${entry[1].map(getUnits).join(", ")}}`,
  );
  return {
    members,
    worker: [
      ...workerTables.lists.map(
        (list) => `Worker${list.name} ==\n  Dom${list.name} \\o ${list.value}`,
      ),
      `WorkerIntrinsicIndex ==\n  DomIntrinsicIndex @@ ${writeIndex(intrinsicNames.slice(domIntrinsicCount), domIntrinsicCount)}`,
      `WorkerHiddenNames ==\n  [${workerTables.hiddenNames.map((hidden, index) => `${hidden.scope} |-> ${hidden.scope === "Window" ? "DomHiddenNames" : domTables.hiddenNames[index].value} \\o ${hidden.value}`).join(",\n   ")}]`,
      ...workerTables.builtins,
    ].join("\n\n"),
    dom: [
      ...domTables.lists.flatMap((list) => [
        `Dom${list.name} ==\n  ${list.value}`,
        `Web${list.name} == Dom${list.name}`,
      ]),
      `DomIntrinsicIndex ==\n  ${writeIndex(intrinsicNames.slice(0, domIntrinsicCount), 0)}`,
      "WebIntrinsicIndex == DomIntrinsicIndex",
      `DomHiddenNames ==\n  ${domTables.hiddenNames[0].value}`,
      "WebHiddenNames == [Window |-> DomHiddenNames]",
      `WebDictionaries ==\n  [${dictionaryLines.join(",\n   ")}]`,
      `WebEventInits ==\n  [${eventInits.join(",\n   ")}]`,
      `WebHandlerNames ==\n  {${getHandlerNames(idl).map(getUnits).join(", ")}}`,
      `GLenum ==\n  [${[...glConstants].map((constant) => `${constant[0]} |-> ${constant[1]}`).join(", ")}]`,
      `WebEnums ==\n  [${enumLines.join(",\n   ")}]`,
      `WebPairs(s, this, name) ==\n  ${pairArms.length === 0 ? "" : `CASE ${pairArms.join("\n    [] ")}\n    [] OTHER -> `}WebStopWhere("the pairs of " \\o name)`,
      `WebExotics ==\n  [${exoticLines.join(",\n   ")}]`,
      ...EXOTIC_OPERATORS.map((operator) => {
        const arms = (exoticArms.get(operator.kind) ?? [])
          .toSorted((left, right) => right.depth - left.depth)
          .map(
            (arm) =>
              `WebIs(s, this, ${getText(arm.name)}) -> ${
                hasReactions && /^(?:set|delete)/.test(operator.kind)
                  ? `WebReact(${arm.operators}_${operator.kind}(${operator.parameters.replace("s,", "WebReactions(s),")}))`
                  : `${arm.operators}_${operator.kind}(${operator.parameters})`
              }`,
          );
        return `${operator.dispatcher}(${operator.parameters}) ==\n  ${arms.length === 0 ? "" : `CASE ${arms.join("\n    [] ")}\n    [] OTHER -> `}WebStop(<<O(s, this).slots.iface, "${operator.kind}">>)`;
      }),
      writeStyleTables(styles),
      ...domTables.builtins,
    ].join("\n\n"),
  };
};
