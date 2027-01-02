import type ts from "@typescript/typescript6";
import { ENGINE_OVERFLOW, TlaTypeScriptError, TlaUnknownValueError } from "../../errors";
import { STATE_MODULE } from "../../contracts/lowered-tags";
import { getPresent } from "../../get-present";
import { createCalledResults, type Answers } from "./called-results";
import { createHandedObjects } from "./handed-objects";
import { isInHelper } from "./read-state";
import type { ListDeclared } from "./declared-names";
import type { LostField, Reach } from "./skipped-code";
import { isTlaString } from "../spec/units";
import { getBinary, getNumber, MINUS, PLUS, simple, type Value } from "../proof-values";
import {
  askUnknown,
  createUnknownTest,
  getArithmetic,
  getBooleanEquality,
  getEquality,
  getRelation,
  getTruth,
  negate,
  scaleUp,
} from "./arithmetic";
import {
  isArrayIndex,
  Impossible,
  copyMembers,
  createDataProperty,
  getElements,
  createUnknown,
  getOrderedKeys,
  isPrimitive,
  isSame,
  isSameProperty,
  getTypeName,
  createSkippedValue,
  getIdentity,
  getOpaqueName,
  hasSameKey,
  isFromCaller,
  isMaybeProxy,
  isOfOpenKind,
  isMaybeObject,
  isOpaque,
  isUnknown,
  JsObject,
  listParts,
  addChanges,
  ANY_KEY,
  ANY_SYMBOL,
  createChanges,
  type ChangedKeys,
  type FunctionKeys,
  type ChangeSearchOptions,
  PrivateName,
  Quotient,
  Symbolic,
  TextKey,
  TextKeyed,
  UNKNOWN,
  type ArrayBase,
  type Binding,
  Choice,
  type Call,
  type JsValue,
  type Key,
  type KnownKey,
  type KnownMember,
  type MemberKey,
  type Members,
  type ObjectClass,
  type DataProperty,
  type Property,
  type Stored,
  type UnknownKeys,
  type SymbolicType,
  type TypedArray,
} from "./values";
import {
  isPartOf,
  isQuotedApart,
  isStartBelow,
  dropSharedEnds,
  FILLED_TEXT,
  mergeParts,
  UNKNOWN_TEXT,
  type TextPart,
} from "./text-parts";
import {
  ask,
  askInstance,
  askLiteral,
  askObject,
  askObjectOr,
  askSame,
  findAnswer,
  isFunction,
  isList,
  isOtherObject,
  isPlainText,
  type Sample,
  recordAnswer,
  type PossibleSamples,
  type Question,
} from "./unknown-samples";

/** Code that the prover leaves out. */
export interface LostPart {
  node: ts.Node | undefined;
  cause: TlaTypeScriptError;
  /** Whether the proof prints that the code changes nothing that it reads. */
  isAssumed: boolean;
}

export interface ObjectState {
  prototype: JsObject | null;
  isExtensible: boolean;
  properties: Members;
  base: ArrayBase | undefined;
  entries: Map<JsValue, JsValue> | undefined;
  elements: TypedArray | undefined;
  time: number;
  unknownKeys: JsObject["unknownKeys"];
}

/** What a run changed of the objects and variables that the program's modules made. */
export interface Changes {
  bindings: ReadonlyMap<Binding, Stored>;
  objects: ReadonlyMap<JsObject, ObjectState>;
}

/** A value that a program throws. */
/** Ends the part of a contract that comes before the outcome of its call. */
export class Pending {}

export class Thrown {
  readonly value: JsValue;
  readonly node: ts.Node;
  constructor(value: JsValue, node: ts.Node) {
    this.value = value;
    this.node = node;
  }
}

const MOST_CALLS = 400;
const IS_TRUE = true;

const UNROUNDED = "a comparison with a quotient: round it with Math.trunc or Math.floor";

const PROTOTYPES = [
  "Object",
  "Function",
  "Array",
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "RegExp",
  "Date",
  "URL",
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
] as const;

export type Intrinsic = (typeof PROTOTYPES)[number];

export type ErrorName =
  | "Error"
  | "TypeError"
  | "RangeError"
  | "ReferenceError"
  | "SyntaxError"
  | "URIError";

/** The objects and variables of a program, and JavaScript's operations on them. */
export type Heap = ReturnType<typeof createHeap>;

const copyState = (object: JsObject): ObjectState => ({
  prototype: object.prototype,
  isExtensible: object.isExtensible,
  properties: copyMembers(object.properties),
  base: object.base,
  entries: object.entries === undefined ? undefined : new Map(object.entries),
  elements: object.typed?.elements.slice(),
  time: object.time,
  unknownKeys: object.unknownKeys,
});

/** Whether an object has the keys and the entries that it had before, whatever values its keys have. */
export const hasSameShape = (object: JsObject, before: ObjectState) => {
  const entries = [...(object.entries ?? [])];
  return (
    object.prototype === before.prototype &&
    object.isExtensible === before.isExtensible &&
    object.unknownKeys === before.unknownKeys &&
    object.properties.size === before.properties.size &&
    Object.is(object.time, before.time) &&
    [...(before.elements ?? [])].every((element, index) =>
      Object.is(element, object.typed?.elements[index]),
    ) &&
    [...before.properties].every((entry) => {
      const property = entry[1];
      const after = object.properties.get(entry[0]);
      return property.kind === "data" && after?.kind === "data"
        ? isSameProperty({ ...property, value: undefined }, { ...after, value: undefined })
        : isSameProperty(property, after);
    }) &&
    entries.length === (before.entries?.size ?? 0) &&
    [...(before.entries ?? [])].every(
      (known, index) => isSame(known[0], entries[index][0]) && isSame(known[1], entries[index][1]),
    )
  );
};

const getQuotientText = (value: Quotient) =>
  `${value.dividend.text} / ${typeof value.divisor === "bigint" ? value.divisor : value.divisor.text}`;

const writeState = (object: JsObject, state: ObjectState) => {
  object.prototype = state.prototype;
  object.isExtensible = state.isExtensible;
  object.properties = state.properties;
  object.base = state.base;
  object.entries = state.entries;
  object.time = state.time;
  object.unknownKeys = state.unknownKeys;
  if (state.elements !== undefined) object.typed?.elements.set(state.elements);
};

type LostCell =
  | { kind: "binding"; binding: Binding }
  | { kind: "property"; object: JsObject; key: MemberKey }
  | { kind: "contents"; object: JsObject };

const getKeyText = (key: MemberKey) =>
  key instanceof PrivateName ? key.text : typeof key === "symbol" ? undefined : String(key);

export const getKeyValue = (key: Key) => (key instanceof TextKey ? key.text : key);

const hasHostKey = (host: object, key: Key) => !(key instanceof TextKey) && key in host;

const isPrototype = (host: object) =>
  typeof host === "object" && Object.hasOwn(host, "constructor");

interface Epoch {
  bindings: Map<Binding, Stored>;
  objects: Map<JsObject, ObjectState>;
}

interface Unread {
  count: number;
  changes: ChangedKeys;
}

interface Loss extends Unread {
  /** Whether a caller's code may have changed the objects that the caller passes. */
  hasOpened: boolean;
}

interface Interruption extends Loss {
  position: number;
  previous: Interruption | undefined;
  /** The code that the prover skipped, or nothing after a caller's code. */
  skipped: readonly ts.Node[];
  /** Why the prover skipped code first. */
  cause: TlaTypeScriptError | undefined;
  /** What the skipped code can reach, apart from what the count covers. */
  reach: Reach | undefined;
  /** The items written since, with the epoch of the first write. */
  kept: Map<Binding | JsObject | LostField, number>;
  /** The fields of an object that are the only ones that the skipped code may have set. */
  split: Map<JsObject, ReadonlyMap<string, LostField>>;
}

interface Skipped {
  part: ts.Node;
  cause: TlaTypeScriptError;
}

interface ClaimedArguments {
  list: JsValue;
  /** Whether a call may pass more arguments than the list holds. */
  hasRest: boolean;
}

interface StateItems {
  items: readonly (Binding | JsObject)[];
  fields: readonly LostField[];
}

interface Hooks {
  replaceCall: ReplaceCall | undefined;
  pending: Symbolic | undefined;
  runStateMethod: StateMethod | undefined;
  unread: Unread | undefined;
  isCallRunning: (() => boolean) | undefined;
  getClassNode: (object: JsObject) => ts.Node | undefined;
  /** How the run of an exported function treats a part of a `try` that it can't follow. */
  partMode: "refuse" | "offer" | "offered" | "statement" | "block";
  /** Whether the next function that runs is the subject of a contract. */
  isStartingSubject: boolean;
  /** The names of the running claim's arguments. */
  argumentNames: ReadonlySet<string>;
  /** Why the prover skipped the code of a contract's function, outside of a `try`. */
  skippedCause: TlaTypeScriptError | undefined;
  /** Whether a claim reads how many arguments a call passes to a rest parameter. */
  isRestCounted: boolean;
  listChanges: (part: ts.Node, options: ChangeSearchOptions) => ChangedKeys;
  /** Reads what the packages that skipped code loads write, before something depends on a key that they may write. */
  readPackages: (key: Key, object?: JsObject) => void;
  isRewritten: (name: string) => boolean;
  listDeclared: ListDeclared;
  /** Lists what an exported function may change between two steps of a call. */
  listState: () => StateItems;
  lostState: TlaTypeScriptError | undefined;
  /** Whether the function of a contract left the state unknown, and not an export that the prover can't read. */
  isLostByContract: boolean;
  claimedArguments: ClaimedArguments | undefined;
  reopenArguments: (() => void) | undefined;
  /** Adds a field to an argument whose type doesn't declare it, where another argument that may be the same object does. */
  declareShared: (object: JsObject, key: Key) => void;
  assumePlain: () => void;
  /** Whether an index signature declares a key that was read before any code of the caller ran. */
  isIndexed: (object: JsObject, key: Key) => boolean;
  /** Notes that the program deleted a declared field of an argument. */
  noteRemoved: (object: JsObject, key: Key) => void;
  isRemoved: (object: JsObject, key: Key) => boolean;
  shareMember: (object: JsObject, key: Key, member: JsValue) => void;
  isMaybeSame: (left: JsObject, right: JsObject) => boolean;
  isMaybeOfClass: (object: JsObject, declaration: ts.ClassLikeDeclaration) => boolean;
  /** Whether a type names a class with private members that no caller can make, and so can't add to. */
  isOutOfReach: (object: JsObject) => boolean;
  /** Whether an argument's type names a class with private members that an object isn't of. */
  isOfOtherClass: (object: JsObject, argument: JsObject) => boolean;
  noteGiven: (object: JsObject, type: ts.Type) => void;
  /** Whether a caller may pass one of JavaScript's own objects for an object that it gives. */
  isMaybeHost: (argument: JsObject, host: JsObject) => boolean;
  hasStartingLength: (object: JsObject) => boolean;
  requireListLength: (object: JsObject) => void;
  listHandedReach: ((held: readonly Stored[]) => Reach | undefined) | undefined;
  createUnknownList: ((path: string, first: readonly JsValue[]) => JsObject) | undefined;
  isHeld: (object: JsObject) => boolean;
  readUnknownKeys: (object: JsObject) => UnknownKeys | undefined;
  createUnknownText: ((place: string) => JsValue) | undefined;
  createUnknownCount: ((place: string, width: number) => JsValue) | undefined;
  unknownTextLengths: Map<string, JsValue>;
  readUnit: ((text: Symbolic, index: number) => JsValue) | undefined;
}

interface Ends {
  start: string;
  end: string;
  least: number;
}

interface Handling {
  /** The first id of what the code that catches an error can't have seen before. */
  start: number;
  /** Whether the code stored or passed on what it made, so that the catching code may see it. */
  isEscaped: boolean;
  /** The first id after the last place where unknown code may throw, unless a write followed. */
  split: number | undefined;
}

interface Visit {
  start: number;
  hidden: Epoch;
}

export interface ObjectChange {
  object: JsObject;
  before: ObjectState;
  after: ObjectState;
}

export interface Difference {
  bindings: readonly { binding: Binding; before: Stored; after: Stored }[];
  objects: readonly ObjectChange[];
}

export type ReplaceCall = (
  callee: JsObject,
  receiver: JsValue,
  args: readonly JsValue[],
) => { value: JsValue } | undefined;

export type StateMethod = (name: string, args: readonly JsValue[]) => JsValue;

const createEpoch = (): Epoch => ({ bindings: new Map(), objects: new Map() });

const FIXED_GLOBALS: ReadonlySet<Key> = new Set(["Infinity", "NaN", "process", "undefined"]);

const TAKING_ANY_RECEIVER = ["toString", "hasOwnProperty", "propertyIsEnumerable"];

const OPAQUE_ARGUMENTS: ReadonlySet<string> = new Set([
  "push",
  "unshift",
  "of",
  "fill",
  "set",
  "add",
  "get",
  "has",
  "delete",
  "call",
  "apply",
  "bind",
  "includes",
  "indexOf",
  "concat",
  "getBuiltinModule",
  "Boolean",
  "Object",
  "create",
  "freeze",
  "getPrototypeOf",
  "hasOwn",
  "isFrozen",
  "is",
  "isArray",
  "isFinite",
  "isInteger",
  "isNaN",
  "isSafeInteger",
]);

const TYPE_NAMES = ["object", "function", "string", "number", "boolean", "symbol"] as const;

const HOST_STACK = Symbol("stack");

const askEquality = (value: JsValue, compared: JsValue): Question[] => {
  if (!isOpaque(value)) return [];
  const subject = value.key;
  if (isPrimitive(compared)) return Number.isNaN(compared) ? [] : [askLiteral(subject, compared)];
  if (isOpaque(compared)) return [askSame(subject)];
  return [
    askSame(
      subject,
      compared instanceof JsObject ? ["object", "function"] : [getTypeName(compared)],
    ),
  ];
};

/** What a function captures whose call reads only its arguments, or refuses. */
export const listNothing = () => [];

const IMPLICIT_KEYS = new Set(["next", "return", "then", "throw", "toJSON", "toString", "valueOf"]);

const HOST_CONSTANTS: readonly Key[] = ["name", "length", Symbol.toStringTag];

const getOpenedPath = (object: JsObject) => object.opened ?? object.openedTuple;

const isListIndex = (key: string) => /^\d+$/.test(key);

export const isNumericKey = (key: string) => key === "-0" || String(Number(key)) === key;

// V8 overflows its stack after some 4,800 proxies in a prototype chain, and only a proxy can make the chain a circle.
const PROXY_CHAIN_LIMIT = 1 << 13;

/** Makes an empty heap. The caller sets node to what it evaluates, for an error to name. */
export const createHeap = (
  start: ts.Node,
  decideKnown: (test: Symbolic) => boolean,
  getUnknown: (fact: string, name: string, questions?: readonly Question[]) => Symbolic,
  createParameter: (path: string, domain: string) => string,
  listPlaces: (text: string) => void,
  listRecord: (term: string) => void,
  answers: Answers,
  restart: () => never,
  postpone: () => never,
  addPinned?: (name: string, value: number | string) => void,
) => {
  let count = 0;
  let builtinCount = 0;
  let boundary = 0;
  const loaded: (JsObject | Binding)[] = [];
  let unknownCount = 0;
  let unknownBoundary = 0;
  let bindings = new Map<Binding, Stored>();
  let objects = new Map<JsObject, ObjectState>();
  const frozen = new Set<JsObject>();
  let freezeCount = 0;
  const addedToHosts = new Set<string>();
  const missingFromHosts = new Set<string>();
  let isShared = false;
  let isLent = false;
  let hasShown = false;
  let hasWrittenBuiltins = false;
  let hasChangedBuiltins = false;
  let hasSubscribed = false;
  let interruption: Interruption | undefined;
  let lost: Reach | undefined;
  const lostKeys = createChanges();
  let hasLostModules = false;
  let lostCellCause: TlaTypeScriptError | undefined;
  let isInheritedUsed = false;
  let lostCause: TlaUnknownValueError | undefined;
  const described = new Set<Symbolic>();
  const fromSkipped = new Set<Stored>();
  const typesOfSkipped = new Map<string, string>();
  const hiddenValues = new Set<string>();
  const argumentsOfAnyKind = new Set<string>();
  const givenValues = new Set<string>();
  const objectsOfTests = new Map<string, [string, JsObject]>();
  const objectsOfArguments = new Map<string, JsObject>();
  const frozenArguments = new Set<string>();
  const naturals = new Set<string>();
  const primitivesOfSkipped = new Map<string, JsValue>();
  const numbersOfCaller = new WeakSet<Symbolic | Quotient>();
  const endsOfTexts = new Map<string, Ends>();
  const keysOfTexts = new Map<string, TextKey>();
  const settledKeys = new Map<TextKey, string>();
  const indexKeys = new Map<TextKey, boolean>();
  const followable = new Set<string>();
  const joinedTexts = new Map<string, readonly TextPart[]>();
  const quotedTexts = new Set<string>();
  const numericTexts = new Set<string>();
  const descriptions = new Map<symbol, Symbolic>();
  const literalsOfTexts = new Map<string, Set<string>>();
  const frozenSince = new Set<JsObject>();
  const keysOfCallers = new Set<Key>();
  const argumentsOfKeys = new Map<Key, Set<JsObject>>();
  const lentHosts = new Map<JsObject, Set<Key>>();

  let epochs: Epoch[] = [];
  let visits: Visit[] = [];
  let handling: Handling | undefined = { start: 0, isEscaped: true, split: undefined };
  let labels = new Map<JsObject | symbol, string>();
  let possible: PossibleSamples = new Map();
  let primitivesOfObjects = new Map<JsObject, JsValue>();
  let baseDefinitions = new Map<number, ArrayBase>();

  const getLabel = (value: JsValue): string => {
    if (value instanceof Symbolic) return getIdentity(value);
    if (value instanceof Quotient) return getQuotientText(value);
    if (!(value instanceof JsObject || typeof value === "symbol")) {
      return `${typeof value} ${String(value)}`;
    }
    if (value instanceof JsObject) {
      if (value.opened !== undefined) return value.opened;
      if (isOld(value)) return `object ${value.id}`;
    }
    const label = labels.get(value) ?? `new ${typeof value} ${labels.size}`;
    labels.set(value, label);
    return label;
  };

  const noteEffect = () => {
    if (handling !== undefined) handling = { ...handling, isEscaped: true, split: undefined };
  };

  const noteWrite = (id: number, written: Stored) => {
    if (handling === undefined) return;
    const isOutside = id < handling.start;
    if (isOutside && isMaybeObject(written)) noteEffect();
    else if ((isOutside || handling.isEscaped) && id < (handling.split ?? 0)) {
      handling = { ...handling, split: undefined };
    }
  };

  const runWith = <Result>(inner: Handling | undefined, run: () => Result): Result => {
    const outer = handling;
    handling = inner;
    try {
      return run();
    } finally {
      handling = outer && { ...outer, isEscaped: true, split: undefined };
    }
  };

  const handle = <Result>(run: () => Result) =>
    runWith({ start: count, isEscaped: false, split: undefined }, run);

  const runCallee = (callee: JsObject, run: () => JsValue) => {
    if (callee.code === undefined) return runWith(undefined, run);
    return handling === undefined ? handle(run) : run();
  };

  const recordObject = (object: JsObject) => {
    noteWrite(object.id, object);
    const epoch = epochs.at(-1);
    if (epoch !== undefined && !epoch.objects.has(object)) {
      epoch.objects.set(object, copyState(object));
    }
  };

  const recordBinding = (binding: Binding) => {
    const epoch = epochs.at(-1);
    if (epoch !== undefined && !epoch.bindings.has(binding)) {
      epoch.bindings.set(binding, binding.value);
    }
  };

  const mark = () => epochs.push(createEpoch()) - 1;

  const addField = (
    object: JsObject,
    key: KnownMember,
    property: Property,
    options: { isInitial: boolean },
  ) => {
    object.properties.set(key, property);
    if (!options.isInitial) return;
    for (const epoch of [...epochs, ...visits.map((visit) => visit.hidden)]) {
      const state = epoch.objects.get(object);
      if (state !== undefined && !state.properties.has(key)) state.properties.set(key, property);
    }
  };

  const replaceField = (object: JsObject, key: KnownMember, from: Property, next: Property) => {
    if (object.properties.get(key) === from) object.properties.set(key, next);
    for (const epoch of [...epochs, ...visits.map((visit) => visit.hidden)]) {
      const state = epoch.objects.get(object);
      if (state?.properties.get(key) === from) state.properties.set(key, next);
    }
  };

  const settleLength = (list: JsObject, values: readonly JsValue[]) => {
    const base = list.base;
    const settle = (state: JsObject | ObjectState) => {
      if (state.base !== base) return;
      state.base = undefined;
      for (const [index, value] of values.entries()) {
        state.properties.set(String(index), createDataProperty(value));
      }
      const length = state.properties.get("length");
      if (length?.kind !== "data") return;
      state.properties.set("length", { ...length, value: values.length });
    };
    settle(list);
    for (const epoch of [...epochs, ...visits.map((visit) => visit.hidden)]) {
      const state = epoch.objects.get(list);
      if (state !== undefined) settle(state);
    }
  };

  const setInitialPrototype = (object: JsObject, prototype: JsObject) => {
    const former = object.prototype;
    object.prototype = prototype;
    for (const epoch of [...epochs, ...visits.map((visit) => visit.hidden)]) {
      const state = epoch.objects.get(object);
      if (state?.prototype === former) state.prototype = prototype;
    }
  };

  const findAt = <State>(position: number, find: (epoch: Epoch) => State | undefined) => {
    let index = position;
    for (const visit of [...visits, undefined]) {
      const end = visit?.start ?? epochs.length;
      if (index > end) continue;
      for (; index < end; index++) {
        const found = find(epochs[index]);
        if (found !== undefined) return found;
      }
      const hidden = visit === undefined ? undefined : find(visit.hidden);
      if (hidden !== undefined) return hidden;
    }
    return undefined;
  };

  const getStateAt = (position: number, object: JsObject): ObjectState =>
    findAt(position, (epoch) => epoch.objects.get(object)) ?? copyState(object);

  const getBindingAt = (position: number, binding: Binding): Stored => {
    const found = findAt(position, (epoch) =>
      epoch.bindings.has(binding) ? { value: epoch.bindings.get(binding) } : undefined,
    );
    return found === undefined ? binding.value : found.value;
  };

  const listWritten = (position: number) => {
    const all = [
      ...epochs.slice(position),
      ...visits.flatMap((visit) => (position > visit.start ? [] : [visit.hidden])),
    ];
    return {
      objects: new Set(all.flatMap((epoch) => [...epoch.objects.keys()])),
      bindings: new Set(all.flatMap((epoch) => [...epoch.bindings.keys()])),
    };
  };

  const runAt = <Result>(position: number, run: () => Result): Result =>
    handle(() => runVisit(position, run));

  const runVisit = <Result>(position: number, run: () => Result): Result => {
    const changed = listWritten(position);
    const hidden = createEpoch();
    const earlier = [...changed.objects].map(
      (object) => [object, getStateAt(position, object)] as const,
    );
    const values = [...changed.bindings].map(
      (binding) => [binding, getBindingAt(position, binding)] as const,
    );
    const firstEpoch = epochs.length;
    const firstNew = count;
    for (const [object, state] of earlier) {
      hidden.objects.set(object, copyState(object));
      writeState(object, {
        ...state,
        properties: copyMembers(state.properties),
        entries: state.entries === undefined ? undefined : new Map(state.entries),
      });
    }
    for (const [binding, value] of values) {
      hidden.bindings.set(binding, binding.value);
      binding.value = value;
    }
    visits.push({ start: firstEpoch, hidden });
    epochs.push(createEpoch());
    const interrupted = interruption;
    while (interruption !== undefined && position < interruption.position) {
      interruption = interruption.previous;
    }
    if (interruption !== undefined) {
      const kept = [...interruption.kept].filter((entry) => entry[1] < position);
      interruption = { ...interruption, kept: new Map(kept) };
    }
    try {
      return run();
    } finally {
      interruption = interrupted;
      for (const epoch of epochs.slice(firstEpoch).reverse()) {
        for (const [object, state] of epoch.objects) {
          if (object.id < firstNew || object.opened !== undefined) writeState(object, state);
        }
        for (const [binding, value] of epoch.bindings) {
          if (binding.id < firstNew) binding.value = value;
        }
      }
      epochs.length = firstEpoch;
      visits.pop();
      for (const [object, state] of hidden.objects) writeState(object, state);
      for (const [binding, value] of hidden.bindings) binding.value = value;
    }
  };

  const getDifference = (from: number, until: number): Difference => {
    const changed = listWritten(from);
    return {
      objects: [...changed.objects].map((object) => ({
        object,
        before: getStateAt(from, object),
        after: getStateAt(until, object),
      })),
      bindings: [...changed.bindings].map((binding) => ({
        binding,
        before: getBindingAt(from, binding),
        after: getBindingAt(until, binding),
      })),
    };
  };

  const requireKnown = (value: Stored) => {
    if (isUnknown(value))
      throw refuseValue("a use of a time or a random value that the host picks");
  };

  const decide = (test: Symbolic) => {
    const answer = findAnswer(test.questions, possible);
    if (answer !== undefined) return answer !== test.isNegated;
    const isTaken = isUnknown(test)
      ? decideKnown(getUnknown(test.key, "isChosen")) !== test.isNegated
      : decideKnown(test);
    recordAnswer(test.questions, possible, isTaken !== test.isNegated);
    const same = objectsOfTests.get(test.key);
    if (same !== undefined && isTaken !== test.isNegated) objectsOfArguments.set(same[0], same[1]);
    return isTaken;
  };

  const noteSameObject = (test: Symbolic, value: JsValue, object: JsValue) => {
    if (isOpaque(value) && object instanceof JsObject) {
      objectsOfTests.set(test.key, [value.key, object]);
    }
  };

  const written = new Set<JsObject>();
  const addedSymbols = new Map<symbol, number>();
  let callCount = 0;

  let depth = 0;

  const hosted = new Map<object, JsObject>();

  const createObject = (className: ObjectClass, prototype: JsObject | null) => {
    const object = new JsObject(count++, className, prototype);
    if (boundary === 0) loaded.push(object);
    return object;
  };

  const objectPrototype = createObject("Object", null);
  const functionPrototype = createObject("Function", objectPrototype);
  const prototypes = new Map<Intrinsic, JsObject>([
    ["Object", objectPrototype],
    ["Function", functionPrototype],
  ]);
  for (const name of PROTOTYPES) {
    if (prototypes.has(name)) continue;
    const parent = /.Error$/.test(name) ? getPresent(prototypes.get("Error")) : objectPrototype;
    prototypes.set(name, createObject(name === "Array" ? "Array" : "Object", parent));
  }

  const intrinsics: ReadonlySet<JsObject> = new Set(prototypes.values());

  const getPrototype = (name: Intrinsic) => getPresent(prototypes.get(name));

  const isOld = (object: { id: number }) => object.id < boundary;

  const isBuiltin = (object: JsObject) => object.id < builtinCount;

  const isNaming = (object: JsObject, key: MemberKey | undefined) =>
    object.host !== undefined &&
    object.host !== Object.prototype &&
    typeof key === "string" &&
    !(key in object.host) &&
    !isNumericKey(key) &&
    !IMPLICIT_KEYS.has(key);

  const touch = (object: JsObject, key?: MemberKey) => {
    if (object.term !== undefined) {
      listRecord(object.term);
      throw new TlaTypeScriptError(
        "tla-ts can't prove a write into an object that the state or a parameter holds, which another reference may share: replace the object",
        heap.node,
      );
    }
    const isLentHost = lentHosts.has(object);
    if (object.host !== undefined && boundary > 0 && !isLentHost && key !== "stackTraceLimit") {
      const isKnown = key !== undefined && !(key instanceof PrivateName);
      const keys = isKnown && !isPrototype(object.host) ? lostKeys.named : lostKeys.builtins;
      if (isKnown || heap.isCallRunning?.() === true)
        keys.add(isKnown && !(key instanceof TextKey) ? key : ANY_KEY);
      const what = "a write into one of JavaScript's own objects";
      const isAdding = isKnown && !isPrototype(object.host) && !hasHostKey(object.host, key);
      throw isAdding ? refuseValue(what) : refuse(what);
    }
    const isChannelList = heap.channelLists.has(object);
    hasSubscribed ||= isChannelList;
    if (!isChannelList && !isLentHost && (object.host !== undefined || object.id < builtinCount)) {
      hasWrittenBuiltins = true;
      hasChangedBuiltins ||= !isNaming(object, key);
    }
    heap.results.noteWritten(object);
    noteChange(object, key);
  };

  const noteChange = (object: JsObject, key?: MemberKey) => {
    recordObject(object);
    isShared ||= isOld(object) || isFromCaller(object);
    if (object.isCopy) heap.handed.noteCopy(object, key instanceof PrivateName ? undefined : key);
    if (!isOld(object)) return;
    written.add(object);
    if (!objects.has(object)) objects.set(object, copyState(object));
  };

  const noteArgumentKey = (object: JsObject, key: Key) => {
    if (key instanceof TextKey && object.proxy === undefined) openToTexts(object);
    if (object.opened === undefined || heap.isCallRunning?.() !== true) return;
    const known = argumentsOfKeys.get(key);
    if (known === undefined) argumentsOfKeys.set(key, new Set([object]));
    else known.add(object);
  };

  const isHost = (object: JsObject) => object.id < builtinCount || object.host !== undefined;

  const openAsHost = (argument: JsObject, host: JsObject) => {
    if (argument.opened === undefined || !isHost(host) || lentHosts.has(host)) return;
    if (heap.isCallRunning?.() === true && heap.isMaybeHost(argument, host)) heap.useHost(host);
  };

  const isSameMember = (left: Key, right: Key): boolean => {
    if (left === right) return true;
    if (typeof left === "symbol" || typeof right === "symbol") return false;
    if (typeof left === "string" && typeof right === "string") return false;
    const isSameText = test(equals(getKeyValue(left), getKeyValue(right)));
    if (isSameText && left instanceof TextKey && typeof right === "string") settleKey(left, right);
    if (isSameText && right instanceof TextKey && typeof left === "string") settleKey(right, left);
    return isSameText;
  };

  const settleKey = (key: TextKey, name: string) => {
    const isKnownIndex = indexKeys.get(key);
    if (isKnownIndex !== undefined && isKnownIndex !== isArrayIndex(name)) throw new Impossible();
    settledKeys.set(key, name);
  };

  const isIndexKey = (key: TextKey) => {
    const name = settledKeys.get(key);
    if (name !== undefined) return isArrayIndex(name);
    const isAnswered =
      !listTextParts(key.text).some((part) => typeof part === "string" && /\D/.test(part)) &&
      test(getUnknown(`${String(key)} is an array index`, `${String(key)}_isIndex`));
    indexKeys.set(key, isAnswered);
    return isAnswered;
  };

  const isTextBelow = (left: JsValue, right: JsValue) => {
    if (typeof left === "string" && typeof right === "string") return left < right;
    for (const text of [left, right]) {
      requireKnown(text);
      if (text instanceof Symbolic) followText(text);
    }
    const isKnownBelow = isStartBelow(listTextParts(left), listTextParts(right));
    if (isKnownBelow !== undefined) return isKnownBelow;
    const names = `${getLabel(left)} is below ${getLabel(right)}`;
    return !isSame(left, right) && test(getUnknown(names, "isBelow"));
  };

  const keyTests = {
    isSame: isSameMember,
    isIndex: isIndexKey,
    isBefore: (left: TextKey, right: string | TextKey) => {
      const isSwapped = right instanceof TextKey && String(right) < String(left);
      const [low, high] = isSwapped ? [right, left] : [left, right];
      const name = `${String(low)}_isBelow`;
      if (right === "0") return false;
      return (
        test(getUnknown(`${String(low)} is an index below ${String(high)}`, name)) !== isSwapped
      );
    },
  };

  const openToTexts = (object: JsObject) => {
    const isPlainObject =
      object.className === "Object" &&
      object.isExit !== true &&
      [object.proxy, object.typed, object.base, object.host, object.mapped, object.term].every(
        (part) => part === undefined,
      ) &&
      [object.opened, object.call, object.unknownKeys].every((part) => part === undefined);
    if (!isPlainObject || lost?.fields.has(object) === true) throw refuseValue(UNKNOWN_TEXT);
    if (!(object.properties instanceof TextKeyed)) {
      object.properties = new TextKeyed(object.properties, keyTests);
    }
  };

  const setMember = (object: JsObject, key: MemberKey, property: Property) => {
    if (key instanceof TextKey && !(object.properties instanceof TextKeyed)) openToTexts(object);
    const members = object.properties;
    if (members instanceof TextKeyed) members.set(key, property);
    else if (!(key instanceof TextKey)) members.set(key, property);
  };

  const setProperty = (object: JsObject, key: MemberKey, property: Property) => {
    touch(object, key);
    setMember(object, key, property);
  };

  const defineHidden = (object: JsObject, key: KnownKey, value: JsValue) =>
    object.properties.set(key, {
      kind: "data",
      value,
      isWritable: true,
      isEnumerable: false,
      isConfigurable: true,
    });

  const createPlain = (entries: Iterable<[Key, Stored]> = []) => {
    const object = createObject("Object", objectPrototype);
    for (const [key, value] of entries) setMember(object, key, createDataProperty(value));
    return object;
  };

  const createArray = (elements: readonly JsValue[]) => {
    const array = createObject("Array", getPrototype("Array"));
    for (const [index, element] of elements.entries()) {
      array.properties.set(String(index), createDataProperty(element));
    }
    array.properties.set("length", {
      kind: "data",
      value: elements.length,
      isWritable: true,
      isEnumerable: false,
      isConfigurable: false,
    });
    return array;
  };

  const createFunction = (
    name: string,
    length: number,
    call: Call,
    listCaptured?: () => readonly JsValue[],
  ) => {
    const created = createObject("Function", functionPrototype);
    created.call = call;
    created.listCaptured = listCaptured;
    for (const [key, value] of [
      ["length", length],
      ["name", name],
    ] as const) {
      created.properties.set(key, {
        kind: "data",
        value,
        isWritable: false,
        isEnumerable: false,
        isConfigurable: true,
      });
    }
    return created;
  };

  const stackName = new PrivateName(count++, "stack");

  const getStackHolder = (receiver: JsValue) => {
    let holder = receiver instanceof JsObject ? receiver : null;
    while (holder !== null && !holder.properties.has(stackName)) holder = holder.prototype;
    return holder;
  };

  const stackAccessor: Property = {
    kind: "accessor",
    get: createFunction("stack", 0, (receiver) => {
      const property = getStackHolder(receiver)?.properties.get(stackName);
      const value = property?.kind === "data" ? resolve(property.value) : undefined;
      if (value === HOST_STACK) throw refuseValue("a stack trace");
      return value;
    }),
    set: createFunction("stack", 1, (receiver, args) => {
      const holder = getStackHolder(receiver);
      if (holder !== null) setProperty(holder, stackName, createDataProperty(args[0]));
      return undefined;
    }),
    isEnumerable: false,
    isConfigurable: true,
  };

  const addStack = (object: JsObject) => {
    setProperty(object, "stack", stackAccessor);
    setProperty(object, stackName, createDataProperty(HOST_STACK));
  };

  const createHostError = (name: ErrorName, message: string) => {
    const error = createObject("Error", getPrototype(name));
    addStack(error);
    defineHidden(error, "message", message);
    return new Thrown(error, heap.node);
  };

  const createError = (name: ErrorName, message: string) => {
    const error = createObject("Error", getPrototype(name));
    addStack(error);
    error.properties.set("message", {
      kind: "accessor",
      get: createFunction(
        "message",
        0,
        () => {
          throw refuseValue(`a read of the message that JavaScript gives an error: ${message}`);
        },
        listNothing,
      ),
      set: createFunction(
        "message",
        1,
        (receiver, args) => {
          if (receiver instanceof JsObject) {
            setProperty(receiver, "message", {
              ...createDataProperty(args[0]),
              isEnumerable: receiver !== error,
            });
          }
          return undefined;
        },
        listNothing,
      ),
      isEnumerable: false,
      isConfigurable: true,
    });
    return new Thrown(error, heap.node);
  };

  const getKeyLabel = (key: Key) =>
    typeof key === "symbol"
      ? `[${getLabel(key)}]`
      : key instanceof TextKey
        ? `[${String(key)}]`
        : /^[\w$]+$/.test(key)
          ? `.${key}`
          : `[${JSON.stringify(key)}]`;

  const createOpaque = (name: string) => new Symbolic("opaque", simple(`?${name}`));

  const createGiven = (name: string) => {
    const value = createOpaque(name);
    givenValues.add(value.key);
    return value;
  };

  const createFitting = (name: string, isFitting: (value: unknown) => boolean) => {
    const value = createOpaque(name);
    argumentsOfAnyKind.add(value.key);
    recordAnswer([ask(value.key, isFitting)], possible, IS_TRUE);
    return value;
  };

  const refuse = (what: string) => new TlaTypeScriptError(`tla-ts can't prove ${what}`, heap.node);

  const refuseValue = (what: string) =>
    new TlaUnknownValueError(`tla-ts can't prove ${what}`, heap.node);

  const enter = () => {
    if (depth === MOST_CALLS) throw refuse(`calls that nest more than ${MOST_CALLS} deep`);
    depth++;
  };

  const nest = <Result>(run: () => Result) => {
    enter();
    try {
      return run();
    } finally {
      depth--;
    }
  };

  const isObject = (value: JsValue): value is JsObject => {
    requireDescribed(value);
    return value instanceof JsObject;
  };

  const isTakingAnyReceiver = (callee: JsObject) => {
    const methods = getPrototype("Object").properties;
    return TAKING_ANY_RECEIVER.some((name) => {
      const known = methods.get(name);
      return known?.kind === "data" && known.value === callee;
    });
  };

  const requireReadable = (callee: JsObject, receiver: JsValue, args: readonly JsValue[]) => {
    if ([receiver, ...args].some(isOpaque)) {
      const name = callee.properties.get("name");
      const text = name?.kind === "data" ? String(name.value) : "";
      const isFollowed = isOfAnyKind(receiver) && isTakingAnyReceiver(callee);
      if (!isFollowed && (!OPAQUE_ARGUMENTS.has(text) || isOpaque(receiver))) {
        throw refuseValue(`${text || "a call"} of a value whose type says nothing about it`);
      }
    }
    if ((heap.unread !== undefined || interruption !== undefined) && args[0] !== STATE_MODULE) {
      for (const value of [receiver, ...args]) {
        if (value instanceof JsObject && value.call === undefined) requireRead(value);
      }
    }
  };

  const call = (callee: JsValue, receiver: JsValue, args: readonly JsValue[]): JsValue => {
    if (isHiddenValue(callee)) return useHidden([receiver, ...args], "a call");
    requireDescribed(callee);
    if (!(callee instanceof JsObject) || callee.call === undefined) {
      if (testFunction(callee)) return runUndeclared(callee, args, "a call");
      throw createError("TypeError", "a value is not a function");
    }
    if (callee.id < builtinCount) requireReadable(callee, receiver, args);
    const replaced = heap.replaceCall?.(callee, receiver, args);
    if (replaced !== undefined) return replaced.value;
    enter();
    const run = callee.call;
    try {
      return runCallee(callee, () => run(receiver, args, undefined));
    } finally {
      depth--;
    }
  };

  const isHiddenValue = (value: JsValue) => isOpaque(value) && hiddenValues.has(value.key);

  const useHidden = (args: readonly JsValue[], use: string) => {
    changeArguments(args);
    throwSometimes(`what ${use} throws`);
    const result = createSkipped(`what ${use} gives`);
    hiddenValues.add(result.key);
    return result;
  };

  const runUndeclared = (callee: JsValue, args: readonly JsValue[], use: string) => {
    if (!isOfOpenKind(callee)) throw refuse(`${use} of a proxy of a caller's object`);
    return useHidden(args, use);
  };

  const createDescribed = (name: string) => {
    const value = createOpaque(name);
    described.add(value);
    return value;
  };

  const createSkipped = (name: string, type?: string) => {
    const value = createSkippedValue(name, unknownCount++);
    fromSkipped.add(value);
    if (type !== undefined) typesOfSkipped.set(value.key, type);
    return value;
  };

  const requireDescribed = (value: JsValue) => {
    if (isOpaque(value)) {
      if (value === heap.pending) throw new Pending();
      throw refuseValue(`a use of ${getOpaqueName(value)}, whose type says nothing about it`);
    }
  };

  const construct = (callee: JsValue, args: readonly JsValue[], newTarget = callee): JsValue => {
    if (isHiddenValue(callee)) return useHidden(args, "a call with new");
    requireDescribed(callee);
    if (
      !(callee instanceof JsObject && isObject(newTarget)) ||
      callee.call === undefined ||
      !callee.isConstructor
    ) {
      const isOwn =
        callee instanceof JsObject && callee.call !== undefined && !isFromCaller(callee);
      if (!isOwn && testFunction(callee)) return runUndeclared(callee, args, "a call with new");
      throw createError("TypeError", "a value is not a constructor");
    }
    enter();
    const run = callee.call;
    try {
      return runCallee(callee, () => run(undefined, args, newTarget));
    } finally {
      depth--;
    }
  };

  const keep = (item: Binding | JsObject | LostField) => {
    if (visits.length === 0 && interruption !== undefined && !interruption.kept.has(item)) {
      interruption.kept.set(item, epochs.length - 1);
    }
  };

  const isSharingWith = (object: JsObject, items: ReadonlySet<Binding | JsObject>) => {
    const parts = object.typed ?? object.bytes?.typed;
    return parts !== undefined && items.has(parts.owner);
  };

  const isReached = (item: Binding | JsObject, reach: Reach) =>
    reach.items.has(item) ||
    (item instanceof JsObject &&
      (isSharingWith(item, reach.items) ||
        (item.host !== undefined &&
          (reach.isHostReached || reach.isCallerReached || reach.isReplacingBuiltins))));

  const isUnread = (item: Binding | JsObject) =>
    item.id >= builtinCount &&
    ((heap.unread !== undefined && item.id < heap.unread.count) ||
      (interruption !== undefined &&
        !interruption.kept.has(item) &&
        (item.id < interruption.count ||
          (interruption.reach !== undefined && isReached(item, interruption.reach)))));

  const getLostFields = (object: JsObject) =>
    interruption?.split.get(object) ?? interruption?.reach?.fields.get(object);

  const getUnreadField = (object: JsObject, name: string) => {
    const field = getLostFields(object)?.get(name);
    return field === undefined || interruption?.kept.has(field) === true ? undefined : field;
  };

  const isUnreadField = (object: JsObject, name: string) =>
    getUnreadField(object, name) !== undefined;

  const splitObject = (object: JsObject, names: readonly string[]) => {
    interruption?.split.set(object, new Map(names.map((name) => [name, { object, name }])));
    keep(object);
  };

  const keepField = (object: JsObject, name: string, value: JsValue) => {
    const field = getUnreadField(object, name);
    if (field === undefined) return;
    setProperty(object, name, createDataProperty(value));
    keep(field);
  };

  const hasUnreadFields = (object: JsObject) => {
    const fields = getLostFields(object);
    return fields !== undefined && [...fields.keys()].some((name) => isUnreadField(object, name));
  };

  const createUnread = () =>
    heap.unread === undefined && heap.pending === undefined
      ? (heap.lostState ??
        interruption?.cause ??
        lostCellCause ??
        lostCause ??
        refuseValue("a read of what a caller's code may have changed"))
      : new Pending();

  const requireObject = (object: JsObject) => {
    const isChanged =
      object.opened === undefined
        ? isUnread(object)
        : interruption?.hasOpened === true || heap.unread !== undefined;
    if (isChanged) throw createUnread();
  };

  const requireUnchanged = (value: JsValue) => {
    if (!(value instanceof JsObject)) return;
    requireObject(value);
    if (hasUnreadFields(value)) throw createUnread();
  };

  const interrupt = (known: Loss, skipped?: Skipped, reach?: Reach) => {
    const changes = createChanges();
    addChanges(changes, known.changes);
    if (interruption !== undefined) addChanges(changes, interruption.changes);
    interruption = {
      position: epochs.length,
      previous: interruption,
      count: Math.max(known.count, interruption?.count ?? 0),
      changes,
      skipped: [...(interruption?.skipped ?? []), ...(skipped === undefined ? [] : [skipped.part])],
      cause: interruption?.cause ?? skipped?.cause,
      reach,
      hasOpened: known.hasOpened || interruption?.hasOpened === true,
      kept: new Map(),
      split: new Map(),
    };
  };

  const createReach = (): Reach => ({
    items: new Set(),
    fields: new Map(),
    reached: new Set(),
    direct: new Set(),
    named: new Set(),
    isMovingObjects: false,
    isHoldingBuiltins: false,
    isMakingWriters: false,
    isCallerReached: false,
    isReplacingBuiltins: false,
    builtinKeys: new Set(),
    keysAnywhere: new Set(),
    isHostReached: false,
    isHandingOver: false,
    isHostHolding: false,
    isHostLending: false,
  });

  const joinReach = (known: Reach, added: Reach): Reach => {
    const items = new Set([...known.items, ...added.items]);
    const fields = new Map(known.fields);
    for (const [object, names] of added.fields) {
      fields.set(object, new Map([...(fields.get(object) ?? []), ...names]));
    }
    for (const object of fields.keys()) if (items.has(object)) fields.delete(object);
    return {
      items,
      fields,
      reached: new Set([...known.reached, ...added.reached]),
      direct: new Set([...known.direct, ...added.direct]),
      named: new Set([...known.named, ...added.named]),
      builtinKeys: new Set([...known.builtinKeys, ...added.builtinKeys]),
      keysAnywhere: new Set([...known.keysAnywhere, ...added.keysAnywhere]),
      isMovingObjects: known.isMovingObjects || added.isMovingObjects,
      isHoldingBuiltins: known.isHoldingBuiltins || added.isHoldingBuiltins,
      isMakingWriters: known.isMakingWriters || added.isMakingWriters,
      isCallerReached: known.isCallerReached || added.isCallerReached,
      isReplacingBuiltins: known.isReplacingBuiltins || added.isReplacingBuiltins,
      isHostReached: known.isHostReached || added.isHostReached,
      isHandingOver: known.isHandingOver || added.isHandingOver,
      isHostHolding: known.isHostHolding || added.isHostHolding,
      isHostLending: known.isHostLending || added.isHostLending,
    };
  };

  const lose = (reach: Reach) => {
    const known = lost ?? createReach();
    lost = {
      ...joinReach(known, {
        ...reach,
        items: new Set([...reach.items].filter(isOld)),
        fields: new Map([...reach.fields].filter((entry) => isOld(entry[0]))),
        reached: new Set([...reach.reached].filter(isOld)),
        direct: new Set([...reach.direct].filter(isOld)),
        named: new Set([...reach.named].filter(isOld)),
      }),
      builtinKeys: known.builtinKeys,
      keysAnywhere: known.keysAnywhere,
      isCallerReached: known.isCallerReached,
      isReplacingBuiltins: known.isReplacingBuiltins,
    };
  };

  const isLost = (item: Binding | JsObject) => lost?.items.has(item) === true;

  const listLostParts = (object: JsObject): Stored[] => {
    if (isLost(object)) return [object];
    const names = lost?.fields.get(object);
    return [...object.properties].flatMap((entry) => {
      const name = getKeyText(entry[0]);
      const property = entry[1];
      if (name === undefined || names?.has(name) !== true) return [];
      return property.kind === "data" ? [property.value] : [property.get, property.set];
    });
  };

  const listChangedKeys = (part: ts.Node | undefined, search: { isAssumed: boolean }) =>
    part === undefined
      ? createChanges([ANY_KEY])
      : heap.listChanges(part, { isWhole: hasChangedBuiltins, isAssumed: search.isAssumed });

  const loseBuiltins = (part: LostPart) => {
    lostCause ??= new TlaUnknownValueError(part.cause.message);
    const found = listChangedKeys(part.node, part);
    addChanges(
      lostKeys,
      part.isAssumed
        ? {
            ...createChanges(),
            builtins: found.builtins,
            named: found.named,
            extended: found.extended,
            assumed: found,
          }
        : found,
    );
  };

  const skip = (skipped: Skipped, reach: Reach | undefined, isCallerReached: boolean) => {
    noteEffect();
    const changes = createChanges(reach?.builtinKeys);
    addChanges(changes, listChangedKeys(skipped.part, { isAssumed: false }));
    addChanges(lostKeys, changes);
    if (isCallerReached) changes.builtins.add(ANY_KEY);
    hasLostModules ||= changes.functions.has(ANY_KEY) && reach?.isReplacingBuiltins !== false;
    const hasOpened = reach === undefined || reach.isCallerReached;
    if (heap.isCallRunning?.() === true) heap.noteSkip();
    hasShown ||= isShared;
    interrupt(
      { count: reach === undefined ? count : hasOpened ? boundary : 0, changes, hasOpened },
      skipped,
      reach,
    );
  };

  const hasSkipped = () => (interruption?.skipped.length ?? 0) > 0;

  const useInherited = (name: string) => {
    if (lostCellCause !== undefined || hasSkipped()) {
      throw refuseValue(`a call of ${name}, which a caller may replace`);
    }
    isInheritedUsed = true;
    if (lostCause !== undefined) {
      interrupt({ count: boundary, changes: createChanges(), hasOpened: false });
    }
  };

  const convertUnknown = (): JsValue => {
    if (heap.unread !== undefined) throw new Pending();
    if (isShared) {
      throw refuse("a conversion of a caller's object after a write that its code may see");
    }
    interrupt({
      count: hasSkipped() ? count : boundary,
      changes: createChanges([ANY_KEY]),
      hasOpened: true,
    });
    if (test(createUnknown(unknownCount++, "boolean")))
      return createUnknown(unknownCount++, "number");
    throw new Thrown(createOpaque("what a conversion throws"), heap.node);
  };

  const requireRead = (value: JsValue) => {
    if (value !== heap.claimedArguments?.list) requireUnchanged(value);
  };

  const getTrap = (object: JsObject, name: string) => {
    if (interruption !== undefined || heap.unread !== undefined) {
      if (name === "ownKeys") requireRead(object);
      else if (object !== heap.claimedArguments?.list) requireObject(object);
    }
    if (object.proxy === undefined) return undefined;
    if (object.isRevoked) {
      throw createError("TypeError", `Cannot perform '${name}' on a proxy that has been revoked`);
    }
    const trap = get(object.proxy.handler, name);
    return trap === undefined || trap === null ? undefined : trap;
  };

  const runTrap = (object: JsObject, trap: JsValue, args: readonly JsValue[]) => {
    const proxy = getPresent(object.proxy);
    return call(trap, proxy.handler, [proxy.target, ...args]);
  };

  const findSameObject = (value: JsValue) =>
    (isOpaque(value) ? objectsOfArguments.get(value.key) : undefined) ?? value;

  const resolve = (stored: Stored): JsValue => {
    if (!(stored instanceof Choice)) return findSameObject(stored);
    stored.member ??= stored.pick();
    return findSameObject(stored.member.value);
  };

  const listValue = (value: Symbolic | Quotient) =>
    listPlaces(value instanceof Symbolic ? value.value.text : getQuotientText(value));

  const noteFollowable = (value: JsValue) => {
    if (value instanceof Symbolic) followable.add(value.value.text);
  };

  const followText = (value: Symbolic) => {
    listValue(value);
    const names = value.value.text.match(/[a-z_]\w*/gi) ?? [];
    if (names.every((name) => followable.has(name))) return;
    heap.hasFollowedText = true;
    if (heap.hasOpenEnd()) throw refuseValue(UNKNOWN_TEXT);
  };

  const toConcrete = (value: JsValue, what = "a value that depends on the state") => {
    if (value instanceof JsObject || isPrimitive(value)) return value;
    requireDescribed(value);
    if (value instanceof Symbolic && value.type === "boolean") return decide(value);
    requireKnown(value);
    listValue(value);
    throw refuseValue(what);
  };

  const isTrue = (value: JsValue) => {
    const concrete = toConcrete(value);
    return concrete instanceof JsObject || Boolean(concrete);
  };

  const getPrototypeOf = (givenObject: JsObject): JsObject | null => {
    let object = givenObject;
    for (;;) {
      const trap = getTrap(object, "getPrototypeOf");
      if (trap !== undefined) {
        const prototype = runTrap(object, trap, []);
        return isObject(prototype) ? prototype : null;
      }
      if (object.unknownKeys?.isPrototypeUnknown === true) {
        throw refuse(
          `the prototype of an object that got the keys of ${object.unknownKeys.source}`,
        );
      }
      if (object.proxy === undefined) return object.prototype;
      object = object.proxy.target;
    }
  };

  const readDescriptor = (descriptor: JsObject, known: Property | undefined): Property => {
    const read = (key: string) =>
      has(descriptor, key) ? { value: get(descriptor, key) } : undefined;
    const isEnumerable = isTrue(read("enumerable")?.value ?? known?.isEnumerable ?? false);
    const isConfigurable = isTrue(read("configurable")?.value ?? known?.isConfigurable ?? false);
    const getter = read("get");
    const setter = read("set");
    const value = read("value");
    const writable = read("writable");
    const getAccessor = (accessor: { value: JsValue } | undefined, old: JsObject | undefined) =>
      accessor === undefined ? old : isObject(accessor.value) ? accessor.value : undefined;
    if (getter !== undefined || setter !== undefined) {
      if (value !== undefined || writable !== undefined) {
        throw createError("TypeError", "Invalid property descriptor");
      }
      const old = known?.kind === "accessor" ? known : undefined;
      return {
        kind: "accessor",
        get: getAccessor(getter, old?.get),
        set: getAccessor(setter, old?.set),
        isEnumerable,
        isConfigurable,
      };
    }
    if (known?.kind === "accessor" && value === undefined && writable === undefined) {
      return { ...known, isEnumerable, isConfigurable };
    }
    const old = known?.kind === "data" ? known : undefined;
    return {
      kind: "data",
      value: value === undefined ? old?.value : value.value,
      isWritable: writable === undefined ? (old?.isWritable ?? false) : isTrue(writable.value),
      isEnumerable,
      isConfigurable,
    };
  };

  const requireKnownLock = (object: JsObject) => {
    if (isLocked(object) || (object.term === undefined && !frozen.has(object))) return;
    throw refuse("a descriptor of an object that another reference may have frozen");
  };

  const createDescriptor = (property: Property) =>
    createPlain(
      Object.entries({
        ...(property.kind === "data"
          ? { value: property.value, writable: property.isWritable }
          : { get: property.get, set: property.set }),
        enumerable: property.isEnumerable,
        configurable: property.isConfigurable,
      }),
    );

  const bindHost = (object: JsObject, host: object) => {
    object.host = host;
    hosted.set(host, object);
  };

  const matchHost = () => {
    const known = new Map<unknown, JsObject>();
    const match = (value: Stored, host: unknown) => {
      if (!(value instanceof JsObject) || typeof host !== "function") return undefined;
      const found = known.get(host);
      if (found !== undefined) return found;
      known.set(host, value);
      for (const key of ["length", "name"] as const) {
        const property = value.properties.get(key);
        if (property?.kind === "data") value.properties.set(key, { ...property, value: host[key] });
      }
      return value;
    };
    for (const [host, object] of hosted) {
      for (const [key, property] of object.properties) {
        if (key instanceof PrivateName || key instanceof TextKey) continue;
        const own = Object.getOwnPropertyDescriptor(host, key);
        if (property.kind === "data") {
          property.value = match(property.value, own?.value) ?? property.value;
          if (own !== undefined) property.isWritable = own.writable === true;
        } else {
          property.get = match(property.get, own?.get) ?? property.get;
          property.set = match(property.set, own?.set) ?? property.set;
        }
      }
    }
  };

  const getHosted = (host: object, name: string): JsObject => {
    const known = hosted.get(host);
    if (known !== undefined) return known;
    const created = createObject("Object", null);
    bindHost(created, host);
    if (typeof host === "function") {
      created.isConstructor = true;
      created.call = () => {
        throw refuseValue(`a call of the host's ${name}`);
      };
      created.listCaptured = listNothing;
    }
    const prototype: unknown = Object.getPrototypeOf(host);
    if (typeof prototype === "function" || (typeof prototype === "object" && prototype !== null)) {
      created.prototype = getHosted(prototype, `${name}'s prototype`);
    }
    return created;
  };

  const readHost = (host: object, key: Key): Property | undefined => {
    if (key instanceof TextKey) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(host, key);
    if (descriptor === undefined) return undefined;
    if (descriptor.get !== undefined && host !== globalThis) {
      return {
        kind: "accessor",
        get: getHosted(descriptor.get, String(key)),
        set: descriptor.set === undefined ? undefined : getHosted(descriptor.set, String(key)),
        isEnumerable: descriptor.enumerable === true,
        isConfigurable: descriptor.configurable === true,
      };
    }
    const value: unknown = host === globalThis ? Reflect.get(host, key) : descriptor.value;
    const isObject = typeof value === "function" || (typeof value === "object" && value !== null);
    const isConstant =
      typeof value === "symbol" ||
      ((typeof value === "string" || typeof value === "number") &&
        (typeof host === "function" || typeof key === "symbol") &&
        HOST_CONSTANTS.includes(key));
    if (!isObject && !isConstant) throw refuseValue(`a read of the host's ${String(key)}`);
    return {
      kind: "data",
      value: isObject ? getHosted(value, String(key)) : value,
      isWritable: descriptor.writable === true,
      isEnumerable: descriptor.enumerable === true,
      isConfigurable: descriptor.configurable === true,
    };
  };

  const isUncertain = (object: JsObject, key: Key) =>
    object.unknownKeys !== undefined &&
    !object.properties.has(key) &&
    !object.unknownKeys.missing.has(key);

  const isHeld = (object: JsObject) =>
    object.opened !== undefined && object.givenType !== undefined;

  const readUnknownKeys = (object: JsObject): UnknownKeys | undefined => {
    if (!isHeld(object)) return object.unknownKeys;
    runHiddenCode("what a list of keys throws");
    return {
      source: getLabel(object),
      missing: new Set(),
      isPrototypeUnknown: false,
      givenType: object.givenType,
    };
  };

  const copyUnknownKeys = (target: JsObject, source: JsValue) => {
    const added =
      source instanceof JsObject
        ? readUnknownKeys(source)
        : isOpaque(source)
          ? { source: source.key.slice(1), missing: new Set<Key>(), isPrototypeUnknown: false }
          : undefined;
    if (added === undefined) return;
    if (heap.unread !== undefined && isOpaque(source)) throw new Pending();
    if (isOpaque(source)) {
      if (fromSkipped.has(source)) requireDescribed(source);
      if (testObject(source)) {
        runCallerCode([]);
        throwSometimes("what a copy of its keys throws");
      }
    }
    touch(target);
    const settled = new Set([
      ...added.missing,
      ...(source instanceof JsObject ? getOrderedKeys(source) : []),
    ]);
    for (const key of getOrderedKeys(target)) {
      const property = getPresent(target.properties.get(key));
      if (settled.has(key)) continue;
      if (property.kind === "accessor") {
        throw refuse(`a copy of the keys of ${added.source} over a getter or a setter`);
      }
      const old = JSON.stringify(getLabel(resolve(property.value)));
      const name = `(${old} or ${added.source}${getKeyLabel(key)})`;
      setMember(target, key, createDataProperty(createOpaque(name)));
    }
    const known = target.unknownKeys;
    target.unknownKeys = {
      source: known === undefined ? added.source : `(${known.source} or ${added.source})`,
      missing:
        known === undefined
          ? settled
          : new Set([...settled].filter((key) => known.missing.has(key))),
      isPrototypeUnknown: known?.isPrototypeUnknown === true,
      givenType: known === undefined ? added.givenType : undefined,
    };
  };

  const isIn = (changes: ReadonlySet<Key> | undefined, key: Key) =>
    changes !== undefined &&
    changes.size > 0 &&
    (changes.has(key) ||
      changes.has(ANY_KEY) ||
      (typeof key === "symbol" && changes.has(ANY_SYMBOL)));

  const hasNames = (changes: ReadonlySet<Key> | undefined) =>
    changes !== undefined && [...changes].some((key) => key === ANY_KEY || typeof key === "string");

  const isMemberWritten = (
    object: JsObject,
    members: FunctionKeys["members"],
    isWritten: (keys: ReadonlySet<Key>) => boolean,
  ) => {
    if (members.size === 0) return false;
    for (let holder: JsObject | null = object; holder !== null; holder = holder.prototype) {
      const maker = holder.origin ?? holder;
      const node = maker.code ?? heap.getClassNode(maker);
      const changed = node === undefined ? undefined : members.get(node);
      if (changed !== undefined && isWritten(changed)) return true;
    }
    return false;
  };

  const isOfChanges = (
    object: JsObject,
    changes: FunctionKeys | undefined,
    isWritten: (keys: ReadonlySet<Key>) => boolean,
  ) =>
    changes !== undefined &&
    (isWritten(changes.functions) || isMemberWritten(object, changes.members, isWritten));

  const isOwnFunction = (object: JsObject) => {
    if (object.call !== undefined) return true;
    const maker = object.properties.get("constructor");
    return maker?.kind === "data" && maker.value instanceof JsObject;
  };

  const isHoldingMethod = (object: JsObject, key: Key) => {
    for (let holder: JsObject | null = object; holder !== null; holder = holder.prototype) {
      const property = holder.properties.get(key);
      if (property === undefined) continue;
      return (
        property.kind !== "data" ||
        (property.value instanceof JsObject && property.value.call !== undefined)
      );
    }
    return false;
  };

  const isExtendedBy = (object: JsObject, key: Key, changes: ChangedKeys | undefined) => {
    if (changes === undefined || changes.extended.size === 0 || object.host === undefined) {
      return false;
    }
    const hostKeys = changes.extended.get(object.host);
    if (!(key instanceof TextKey) && Object.hasOwn(object.host, key)) {
      return hostKeys?.has(key) === true;
    }
    if (object.properties.has(key)) return false;
    return [hostKeys, changes.extended.get(ANY_KEY)].some(
      (keys) =>
        keys?.has(key) === true || keys?.has(typeof key === "symbol" ? ANY_SYMBOL : ANY_KEY),
    );
  };

  const isGrownBy = (object: JsObject, changes: ChangedKeys | undefined) =>
    changes !== undefined &&
    object.host !== undefined &&
    (hasNames(changes.extended.get(object.host)) || hasNames(changes.extended.get(ANY_KEY)));

  const isMaybeReplaced = (object: JsObject, key: Key) => {
    if (key instanceof TextKey) {
      return (
        isMaybeExtended(object) ||
        (object.id < builtinCount &&
          !isInHelper(heap.node) &&
          (hasNames(heap.unread?.changes.named) || hasNames(interruption?.changes.named)))
      );
    }
    const isAsked = boundary > 0 && !isInHelper(heap.node);
    if (object.id >= builtinCount) {
      if (!isAsked || !isOld(object) || !isOwnFunction(object)) return false;
      heap.readPackages(key, object);
      return (
        isOfChanges(object, heap.unread?.changes, (keys) => isIn(keys, key)) ||
        isOfChanges(object, interruption?.changes, (keys) => isIn(keys, key)) ||
        (isOfChanges(object, interruption?.changes.assumed, (keys) => isIn(keys, key)) &&
          isHoldingMethod(object, key))
      );
    }
    if (isAsked) heap.readPackages(key, object);
    const isChanged =
      isExtendedBy(object, key, heap.unread?.changes) ||
      isExtendedBy(object, key, interruption?.changes) ||
      isIn(heap.unread?.changes.builtins, key) ||
      isIn(interruption?.changes.builtins, key) ||
      isIn(heap.unread?.changes.named, key) ||
      isIn(interruption?.changes.named, key) ||
      (keysOfCallers.size > 0 && keysOfCallers.has(key));
    if (!isChanged || isInHelper(heap.node)) return false;
    if (key === "getBuiltinModule" || (object.host === globalThis && FIXED_GLOBALS.has(key))) {
      return false;
    }
    const property = object.properties.get(key) ?? (object.host && readHost(object.host, key));
    return property?.kind !== "data" || property.isWritable || property.isConfigurable;
  };

  const isReplacingLent = (object: JsObject, key: Key) =>
    lentHosts.get(object)?.has(key) === false &&
    !hasSkipped() &&
    heap.unread?.changes.builtins.has(ANY_KEY) !== true &&
    interruption?.changes.builtins.has(ANY_KEY) !== true;

  const isChangedByCaller = (object: JsObject, key: Key) =>
    interruption !== undefined &&
    (interruption.hasOpened ||
      (!hasSkipped() &&
        typeof key === "string" &&
        isNumericKey(key) &&
        object.id < builtinCount)) &&
    heap.unread === undefined &&
    heap.pending === undefined &&
    heap.lostState === undefined &&
    heap.isCallRunning?.() === true &&
    isMaybeReplaced(object, key);

  const isMaybeExtended = (object: JsObject) => {
    const isOwn = object.id >= builtinCount;
    if (isInHelper(heap.node) || (isOwn && !(isOld(object) && isOwnFunction(object)))) return false;
    if (boundary > 0) heap.readPackages(ANY_KEY);
    return (
      (isOwn
        ? isOfChanges(object, heap.unread?.changes, hasNames) ||
          isOfChanges(object, interruption?.changes, hasNames) ||
          isOfChanges(object, interruption?.changes.assumed, hasNames)
        : hasNames(heap.unread?.changes.builtins) ||
          hasNames(interruption?.changes.builtins) ||
          isGrownBy(object, heap.unread?.changes) ||
          isGrownBy(object, interruption?.changes) ||
          hasNames(keysOfCallers)) ||
      (object.call !== undefined &&
        (hasNames(heap.unread?.changes.named) || hasNames(interruption?.changes.named)))
    );
  };

  const countKeys = (keys: ReadonlyMap<unknown, ReadonlySet<Key>>) =>
    [...keys.values()].reduce((sum, held) => sum + held.size, 0);

  const countFunctionKeys = (keys: FunctionKeys) => keys.functions.size + countKeys(keys.members);

  const countLostKeys = () =>
    lostKeys.builtins.size +
    lostKeys.named.size +
    countKeys(lostKeys.extended) +
    countFunctionKeys(lostKeys) +
    countFunctionKeys(lostKeys.assumed);

  const getAddedLabel = (object: JsObject, key: Key) =>
    boundary > 0 &&
    typeof key === "string" &&
    typeof object.host === "function" &&
    object.host.prototype !== undefined &&
    object.isExtensible &&
    !(key in object.host) &&
    !object.properties.has(key)
      ? `${object.host.name}.${key}`
      : undefined;

  const requireSeparate = (label: string) => {
    if (addedToHosts.has(label) && missingFromHosts.has(label)) {
      throw refuse(`a read of ${label}, which the program adds`);
    }
  };

  const getArgument = (list: JsObject, hasRest: boolean, key: Key) => {
    const own = list.properties.get(key);
    if (hasRest && (key === "length" || (own === undefined && isNumericKey(String(key)))))
      heap.isRestCounted = true;
    return own;
  };

  const getInherited = (key: TextKey) => {
    const names = new Set([
      ...Object.getOwnPropertyNames(Object.prototype),
      ...objectPrototype.properties.keys(),
      ...argumentsOfKeys.keys(),
    ]);
    for (const name of names) {
      if (typeof name === "string" && isSameMember(name, key)) return getOwn(objectPrototype, name);
    }
    if (isMaybeReplaced(objectPrototype, key)) throw createUnread();
    return undefined;
  };

  const getOwn = (givenObject: JsObject, key: Key): Property | undefined => {
    let object = givenObject;
    for (;;) {
      const trap = getTrap(object, "getOwnPropertyDescriptor");
      if (trap !== undefined) {
        const descriptor = runTrap(object, trap, [getKeyValue(key)]);
        return isObject(descriptor) ? readDescriptor(descriptor, undefined) : undefined;
      }
      if (object.proxy !== undefined) {
        object = object.proxy.target;
        continue;
      }
      if (key instanceof TextKey) {
        if (object === objectPrototype) return getInherited(key);
        openToTexts(object);
      }
      if (heap.claimedArguments !== undefined && object === heap.claimedArguments.list) {
        return getArgument(object, heap.claimedArguments.hasRest, key);
      }
      if (object.typed !== undefined && typeof key === "string" && isNumericKey(key)) {
        const element = Number.isInteger(Number(key))
          ? object.typed.elements[Number(key)]
          : undefined;
        return element === undefined ? undefined : createDataProperty(element);
      }
      if (object.base !== undefined && typeof key === "string") {
        if (key === "length") {
          return {
            ...createDataProperty(getBaseLength(object.base)),
            isEnumerable: false,
            isConfigurable: false,
          };
        }
        if (isNumericKey(key)) return readBase(object.base, Number(key));
      }
      if (object.opened !== undefined) heap.declareShared(object, key);
      if (argumentsOfKeys.size > 0 && isHost(object) && !isInHelper(heap.node)) {
        for (const argument of argumentsOfKeys.get(key) ?? []) openAsHost(argument, object);
      }
      if (isMaybeReplaced(object, key)) throw createUnread();
      if (typeof key === "string" && isUnreadField(object, key)) throw createUnread();
      if (isUncertain(object, key)) {
        throw refuse(`whether a copy of ${object.unknownKeys?.source} has the key ${String(key)}`);
      }
      const mapped = object.mapped?.get(key);
      const own = object.properties.get(key);
      if (mapped !== undefined && own?.kind === "data") return { ...own, value: mapped.value };
      if (own !== undefined || object.host === undefined) return own;
      if (lentHosts.get(object)?.has(key) === true) return undefined;
      const label = getAddedLabel(object, key);
      if (label === undefined) return readHost(object.host, key);
      missingFromHosts.add(label);
      requireSeparate(label);
      return undefined;
    }
  };

  const addOffset = (value: Value, offset: number) =>
    new Symbolic(
      "number",
      offset === 0
        ? value
        : getBinary(offset > 0 ? PLUS : MINUS, value, getNumber(BigInt(Math.abs(offset)))),
    );

  const normalizeBase = (base: ArrayBase): ArrayBase => {
    const equal = baseDefinitions.get(base.id);
    if (equal === undefined) return base;
    const kept = normalizeBase(equal);
    const taken = Math.min(base.removed, kept.added.length);
    return {
      ...kept,
      removed: kept.removed + base.removed - taken,
      added: [...kept.added.slice(0, kept.added.length - taken), ...base.added],
    };
  };

  const getBaseLength = (base: ArrayBase) =>
    addOffset(base.length, base.added.length - base.removed);

  const getDistance = (base: ArrayBase, index: Symbolic) => {
    const text = index.value.text.replace(/[()]/g, "");
    const rest = text.startsWith(base.length.text)
      ? text.slice(base.length.text.length)
      : undefined;
    return rest === undefined || !/^(?: [+-] \d+)*$/.test(rest)
      ? undefined
      : [...rest.matchAll(/ ([+-]) (\d+)/g)].reduce(
          (sum, match) => sum + Number(`${match[1]}${match[2]}`),
          0,
        );
  };

  const readBase = (given: ArrayBase, index: JsValue): Property | undefined => {
    const base = normalizeBase(given);
    const isAtLeast = (left: JsValue, right: JsValue) =>
      test(getRelation(">=", left, right, heap.node));
    const kept = addOffset(base.length, -base.removed);
    const distance = index instanceof Symbolic ? getDistance(base, index) : undefined;
    if (distance !== undefined && distance >= -base.removed) {
      const position = distance + base.removed;
      return position < base.added.length ? createDataProperty(base.added[position]) : undefined;
    }
    if (!(index instanceof Symbolic) && !Number.isInteger(index)) return undefined;
    if (typeof index === "number" ? index < 0 : !isAtLeast(index, 0)) return undefined;
    const isKnown = typeof index === "number" && index < base.least - base.removed;
    if (isKnown || !isAtLeast(index, kept)) return createDataProperty(base.readElement(index));
    for (const [position, value] of base.added.entries()) {
      if (test(equals(index, addOffset(base.length, position - base.removed)))) {
        return createDataProperty(value);
      }
    }
    return undefined;
  };

  const readElement = (object: JsObject, index: JsValue): JsValue => {
    const found =
      object.base === undefined ? undefined : readBase(object.base, toPrimitive(index, "number"));
    if (found?.kind !== "data") return undefined;
    const element = resolve(found.value);
    if (object.opened !== undefined) heap.shareMember(object, "0", element);
    return element;
  };

  const pushElement = (array: JsObject, value: Stored) => {
    touch(array);
    const base = getPresent(array.base);
    array.base = { ...base, added: [...base.added, value] };
  };

  const popElement = (array: JsObject): JsValue => {
    const base = normalizeBase(getPresent(array.base));
    const last = base.added.at(-1);
    if (base.added.length > 0) {
      touch(array);
      array.base = { ...base, added: base.added.slice(0, -1) };
      return last === undefined ? undefined : resolve(last);
    }
    const kept = addOffset(base.length, -base.removed);
    if (!test(getRelation(">", kept, 0, heap.node))) return undefined;
    touch(array);
    array.base = { ...base, removed: base.removed + 1 };
    const element = resolve(base.readElement(addOffset(base.length, -base.removed - 1)));
    if (array.opened !== undefined) heap.shareMember(array, "0", element);
    return element;
  };

  const toKnownNumber = (value: JsValue, what: string) => {
    const concrete = toConcrete(toPrimitive(value, "number"), what);
    if (typeof concrete === "bigint" || typeof concrete === "symbol") {
      const type = typeof concrete === "bigint" ? "BigInt" : "Symbol";
      throw createError("TypeError", `Cannot convert a ${type} value to a number`);
    }
    return Number(concrete);
  };

  const setElement = (object: JsObject, index: number, value: JsValue) => {
    const typed = getPresent(object.typed);
    const element = toKnownNumber(
      value,
      "a write of a value that depends on the state into a typed array",
    );
    touch(typed.owner);
    if (Number.isInteger(index) && index >= 0 && index < typed.elements.length) {
      typed.elements[index] = element;
    }
  };

  const getObject = (value: JsValue): JsObject => {
    if (value instanceof JsObject) return value;
    requireDescribed(value);
    if (value instanceof Symbolic || typeof value === "number" || value instanceof Quotient) {
      const type = value instanceof Symbolic ? value.type : "number";
      return getPrototype(type === "string" ? "String" : type === "boolean" ? "Boolean" : "Number");
    }
    if (value === undefined || value === null) {
      throw createError("TypeError", `Cannot read properties of ${value}`);
    }
    if (typeof value === "string") return getPrototype("String");
    if (typeof value === "boolean") return getPrototype("Boolean");
    return getPrototype(typeof value === "symbol" ? "Symbol" : "BigInt");
  };

  const isLackingMethod = (callback: JsObject, prototype: JsObject, key: Key) =>
    callback.opened !== undefined &&
    callback.call !== undefined &&
    getOwn(prototype, key) !== undefined &&
    !test(getUnknown(`${getLabel(callback)} inherits${getKeyLabel(key)}`, "isInherited"));

  const getTextLength = (text: Symbolic): JsValue => {
    requireKnown(text);
    followText(text);
    const parts = joinedTexts.get(text.value.text);
    if (parts !== undefined) {
      return parts
        .map((part) => (typeof part === "string" ? part.length : getTextLength(part)))
        .reduce((sum, length) => getArithmetic("+", sum, length, heap.node));
    }
    const known = heap.unknownTextLengths.get(text.value.text);
    if (known !== undefined) return known;
    const literal = [...(literalsOfTexts.get(text.value.text) ?? [])].find((inner) =>
      test(equals(text, inner)),
    );
    if (literal !== undefined) return literal.length;
    if (!isTrue(getTruth(text))) return 0;
    const excess = new Symbolic(
      "number",
      simple(createParameter(`the length of ${text.value.text} after its first unit`, "Nat")),
    );
    noteFollowable(excess);
    return getArithmetic("+", excess, 1, heap.node);
  };

  const getWithReceiver = (value: JsValue, key: Key, receiver: JsValue): JsValue => {
    if (typeof value === "string" && typeof key === "string") {
      if (key === "length") return value.length;
      if (/^\d+$/.test(key) && Number(key) < value.length) return value[Number(key)];
    }
    if (value instanceof Symbolic && value.type === "string" && typeof key === "string") {
      const length = key === "length" ? heap.unknownTextLengths.get(value.value.text) : undefined;
      if (length !== undefined) return length;
      const prototype = getPrototype("String");
      if (key !== "length" && isMaybeReplaced(prototype, key)) throw createUnread();
      const known = prototype.properties.get(key);
      if (known?.kind === "data" && known.value instanceof JsObject) return known.value;
      if (key === "length") return getTextLength(value);
      if (isArrayIndex(key) && heap.readUnit !== undefined) {
        followText(value);
        return heap.readUnit(value, Number(key));
      }
      if (isMaybeReplaced(objectPrototype, key)) throw createUnread();
    }
    if (isHiddenValue(value)) return useHidden([], `a read of ${String(key)}`);
    let object: JsObject | null = getObject(value);
    const opened = getOpenedPath(object) === undefined ? undefined : object;
    let proxies = 0;
    while (object !== null) {
      if (isChangedByCaller(object, key)) return useHidden([], `a read of ${String(key)}`);
      if (object === heap.claimedArguments?.list && typeof key === "string" && isNumericKey(key)) {
        const argument = object.properties.get(key);
        return argument?.kind === "data" ? resolve(argument.value) : undefined;
      }
      const trap = getTrap(object, "get");
      if (trap !== undefined) return runTrap(object, trap, [getKeyValue(key), receiver]);
      if (typeof key === "string" && isUncertain(object, key)) {
        return createOpaque(`${object.unknownKeys?.source}${getKeyLabel(key)}`);
      }
      if (isReplacingLent(object, key) && isMaybeReplaced(object, key)) {
        return createOpaque(heap.nameUnknown(`${getLabel(object)}${getKeyLabel(key)}`));
      }
      const own = getOwn(object, key);
      if (own !== undefined) {
        if (own.kind === "data") {
          if (own.isUndeclared === true) return reachUndeclared(object, key);
          const known = resolve(own.value);
          if (object.opened === undefined) return known;
          heap.shareMember(object, key, known);
          return requireApart(object, key, known);
        }
        return own.get === undefined ? undefined : call(own.get, receiver, []);
      }
      if (object.isExit && (key === "value" || key === "error")) return undefined;
      if (object.proxy !== undefined) proxies++;
      if (proxies === PROXY_CHAIN_LIMIT) throw createError("RangeError", ENGINE_OVERFLOW);
      object = getPrototypeOf(object);
      if (object === null || opened === undefined || object.id >= builtinCount) continue;
      if (isOfOpenKind(opened) || isLackingMethod(opened, object, key)) break;
    }
    if (opened === undefined || !isOpenEnded(opened, key)) return undefined;
    return heap.isRemoved(opened, key)
      ? createOpaque(`${getOpenedPath(opened)}${getKeyLabel(key)} of its prototypes`)
      : reachUndeclared(opened, key);
  };

  const get = (value: JsValue, key: Key) => getWithReceiver(value, key, value);

  const requireListed = (object: JsObject) => {
    if (object.unknownKeys !== undefined) {
      throw refuse(`the keys of a copy of ${object.unknownKeys.source}`);
    }
    if (object.opened !== undefined || object.base !== undefined) {
      throw refuse(
        `the keys of ${object.opened ?? "an array of any length"}, which its type doesn't list`,
      );
    }
  };

  const isPresent = (property: Property) => {
    if (property.kind === "accessor" || property.optionalPath === undefined) return true;
    if (!test(equals(resolve(property.value), undefined))) return true;
    return test(getUnknown(`${property.optionalPath} is there`, "isPresent"));
  };

  const assumeNamed = (object: JsObject, key: Key) => {
    const isOpenedFunction = object.opened !== undefined && object.call !== undefined;
    if (isOpenedFunction && (key === "name" || key === "length")) heap.assumePlain();
  };

  const findOwn = (object: JsObject, key: Key) => {
    assumeNamed(object, key);
    if (object.opened !== undefined) heap.declareShared(object, key);
    const isHidden = isUndeclared(object, key, object.properties.get(key));
    if (object.opened !== undefined) runCallerGetter(object, key);
    if (isHidden && heap.unread === undefined) {
      throwSometimes(`what a test for ${getKeyLabel(key)} throws`);
      const askOnce = () => test(createUnknown(unknownCount++, "boolean"));
      return askOnce()
        ? {
            ...createDataProperty(createSkippedValue(getKeyLabel(key), unknownCount++)),
            isWritable: askOnce(),
            isEnumerable: askOnce(),
            isConfigurable: askOnce(),
          }
        : undefined;
    }
    const own = getOwn(object, key);
    return own !== undefined && isPresent(own) ? own : undefined;
  };

  const has = (object: JsObject, key: Key): boolean => {
    let current = object;
    let proxies = 0;
    while (proxies < PROXY_CHAIN_LIMIT) {
      if (current.proxy !== undefined) proxies++;
      const trap = getTrap(current, "has");
      if (trap !== undefined) return isTrue(runTrap(current, trap, [getKeyValue(key)]));
      if (isChangedByCaller(current, key)) return test(createUnknown(unknownCount++, "boolean"));
      assumeNamed(current, key);
      if (current.opened !== undefined) runCallerGetter(current, key);
      const own = getOwn(current, key);
      if (own !== undefined && isPresent(own)) return true;
      const isGiven = current.givenType !== undefined && current.opened === undefined;
      if (own === undefined && isGiven) return test(createUnknown(unknownCount++, "boolean"));
      const isAbsent = own === undefined && current.opened !== undefined;
      if (isAbsent && !heap.isIndexed(current, key)) requireListed(current);
      const prototype = getPrototypeOf(current);
      if (prototype === null) return false;
      if (isAbsent) return has(prototype, key) && test(createUnknown(unknownCount++, "boolean"));
      current = prototype;
    }
    throw createError("RangeError", ENGINE_OVERFLOW);
  };

  const listAddedKeys = (object: JsObject): Key[] | undefined => {
    const members = object.properties;
    return members instanceof TextKeyed &&
      [...members.values()].every((property) => property.kind === "data")
      ? [...members.keys()].flatMap((key) => (key instanceof PrivateName ? [] : [key]))
      : undefined;
  };

  const getCopiedKeys = (object: JsObject) =>
    object.unknownKeys === undefined && !isHeld(object) ? getKeys(object) : getOrderedKeys(object);

  const getHostKeys = (object: JsObject, host: object): Key[] | undefined => {
    const constructor: unknown = Object.getOwnPropertyDescriptor(host, "constructor")?.value;
    const isPrototype = typeof constructor === "function" && constructor.prototype === host;
    const keys = Reflect.ownKeys(host);
    const known = new Set(keys);
    return (isPrototype || heap.listedHosts.has(host)) &&
      getOrderedKeys(object).every((key) => !(key instanceof TextKey) && known.has(key))
      ? keys
      : undefined;
  };

  const hasUnknownHostKeys = (value: JsValue) =>
    value instanceof JsObject &&
    value.host !== undefined &&
    getHostKeys(value, value.host) === undefined;

  const getKeys = (givenObject: JsObject): Key[] => {
    let object = givenObject;
    for (;;) {
      const trap = getTrap(object, "ownKeys");
      if (trap !== undefined) {
        const keys = runTrap(object, trap, []);
        return isObject(keys)
          ? getElements(keys)
              .map(resolve)
              .filter((key) => typeof key === "symbol" || isText(key))
              .map(toKey)
          : [];
      }
      if (object.proxy !== undefined) {
        object = object.proxy.target;
        continue;
      }
      if (object.host !== undefined) {
        const keys = getHostKeys(object, object.host);
        if (keys === undefined) throw refuse("the keys of one of JavaScript's own objects");
        return keys;
      }
      requireListed(object);
      return getOrderedKeys(object);
    }
  };

  const shorten = (array: JsObject, length: number) => {
    let kept = length;
    for (const [key, property] of array.properties) {
      if (typeof key === "string" && /^\d+$/.test(key) && !property.isConfigurable) {
        kept = Math.max(kept, Number(key) + 1);
      }
    }
    for (const key of array.properties.keys()) {
      if (typeof key === "string" && /^\d+$/.test(key) && Number(key) >= kept) {
        array.properties.delete(key);
      }
    }
    return kept;
  };

  const convertLength = (property: DataProperty, value: JsObject): DataProperty => {
    const convert = () => toKnownNumber(value, "a length that depends on the state");
    const length = convert() >>> 0;
    if (length !== convert()) throw createError("RangeError", "Invalid array length");
    return { ...property, value: length };
  };

  const define = (givenObject: JsObject, key: Key, givenProperty: Property): boolean => {
    noteArgumentKey(givenObject, key);
    let object = givenObject;
    let property = givenProperty;
    for (;;) {
      if (object.proxy !== undefined) {
        const trap = getTrap(object, "defineProperty");
        if (trap !== undefined) {
          return isTrue(runTrap(object, trap, [getKeyValue(key), createDescriptor(property)]));
        }
        object = object.proxy.target;
        continue;
      }
      if (hasSkipped() && isFromCaller(object)) {
        const stored = property.kind === "data" ? property.value : undefined;
        if (stored === undefined || stored instanceof Choice || !isPrimitive(stored)) {
          keysOfCallers.add(key);
        }
      }
      if (object.typed !== undefined && typeof key === "string" && isNumericKey(key)) {
        if (property.kind === "accessor" || getOwn(object, key) === undefined) return false;
        setElement(object, Number(key), resolve(property.value));
        return true;
      }
      if (
        object.base !== undefined &&
        (key === "length" || (typeof key === "string" && isNumericKey(key)))
      ) {
        throw refuse("a write into an array of any length, other than a push or a pop");
      }
      if (object.className === "Array" && key === "length" && property.kind === "data") {
        const length = resolve(property.value);
        if (length instanceof JsObject) {
          property = convertLength(property, length);
          continue;
        }
      }
      return defineOver(
        object,
        key,
        property,
        isUncertain(object, key) ? undefined : getReplaced(object, key),
      );
    }
  };

  const defineOver = (
    object: JsObject,
    key: Key,
    property: Property,
    known: Property | undefined,
  ): boolean => {
    if (known === undefined && !object.isExtensible) return false;
    if (known !== undefined && !known.isConfigurable) {
      if (known.kind === "accessor" || property.kind === "accessor") return false;
      if (property.isConfigurable || property.isEnumerable !== known.isEnumerable) return false;
      if (!known.isWritable && (property.isWritable || !isSame(property.value, known.value)))
        return false;
    }
    if (object.className === "Array" && typeof key === "string") {
      const length = object.properties.get("length");
      if (key === "length" && property.kind === "data") {
        const next = toKnownNumber(resolve(property.value), "a length that depends on the state");
        if (next >>> 0 !== next) throw createError("RangeError", "Invalid array length");
        touch(object);
        const isLonger = length?.kind === "data" && next >= Number(length.value);
        const kept = isLonger ? next : shorten(object, next);
        object.properties.set(key, { ...property, value: kept });
        return kept === next;
      } else if (
        /^\d+$/.test(key) &&
        length?.kind === "data" &&
        Number(key) >= Number(length.value)
      ) {
        if (!length.isWritable) return false;
        setProperty(object, "length", { ...length, value: Number(key) + 1 });
      }
    }
    const mapped = object.mapped?.get(key);
    if (mapped !== undefined) {
      if (property.kind === "data") setBinding(mapped, property.value);
      if (property.kind === "accessor" || !property.isWritable) object.mapped?.delete(key);
    }
    setProperty(object, key, property);
    return true;
  };

  const requireInheritedWritable = (object: JsObject, key: Key) => {
    for (let parent = getPrototypeOf(object); parent !== null; parent = getPrototypeOf(parent)) {
      const property = parent.proxy === undefined ? getOwn(parent, key) : undefined;
      if (property?.kind === "data" && property.isWritable) return;
      if (parent.proxy === undefined && property === undefined) continue;
      throw refuse(`a write of the key ${String(key)} of a copy of ${object.unknownKeys?.source}`);
    }
  };

  const isPlain = (object: JsObject) =>
    interruption === undefined &&
    heap.unread === undefined &&
    object.proxy === undefined &&
    object.typed === undefined &&
    object.base === undefined &&
    object.unknownKeys === undefined;

  const isOpenEnded = (object: JsObject, key: Key) =>
    (object.className === "Object" || typeof key !== "string" || !isNumericKey(key)) &&
    !heap.isIndexed(object, key) &&
    !heap.isOutOfReach(object);

  const isInherited = (object: JsObject, key: Key) => {
    let holder = getPrototypeOf(object);
    let proxies = 0;
    while (proxies < PROXY_CHAIN_LIMIT) {
      if (holder === null || holder.id < builtinCount) return false;
      if (holder.proxy !== undefined) proxies++;
      if (getOwn(holder, key) !== undefined) return true;
      holder = getPrototypeOf(holder);
    }
    throw createError("RangeError", ENGINE_OVERFLOW);
  };

  const isUndeclared = (object: JsObject, key: Key, own: Property | undefined) =>
    own === undefined
      ? getOpenedPath(object) !== undefined &&
        key !== "__proto__" &&
        isOpenEnded(object, key) &&
        !heap.isRemoved(object, key) &&
        !isInherited(object, key)
      : own.kind === "data" && own.isUndeclared === true;

  const addPlain = (object: JsObject, key: Key, value: JsValue) => {
    let holder = getPrototypeOf(object);
    while (holder !== null) {
      if (key instanceof TextKey && holder === objectPrototype) {
        if (!holder.isExtensible) throw refuseValue(UNKNOWN_TEXT);
        if (isSameMember("__proto__", key)) return trySet(holder, "__proto__", value, object);
        if (isMaybeReplaced(holder, key)) throw createUnread();
      } else if (!isPlain(holder) || getOwn(holder, key) !== undefined) {
        return trySet(holder, key, value, object);
      }
      holder = getPrototypeOf(holder);
    }
    return defineOver(object, key, createDataProperty(value), undefined);
  };

  const loseListParts = (object: JsObject, key: Key, value: JsValue) => {
    const length = object.properties.get("length");
    if (!isOfOpenKind(object) || typeof key !== "string" || length?.kind !== "data") return;
    const isIndex = isListIndex(key);
    if ((key !== "length" && !isIndex) || !test(askList(object))) return;
    if (isIndex) {
      const grown = createUnknown(unknownCount++, "number");
      object.properties.set("length", { ...length, value: grown });
      return;
    }
    if (typeof value !== "number" || value >>> 0 !== value) throwSometimes("an invalid length");
    for (const [name, property] of object.properties) {
      if (typeof name !== "string" || !isListIndex(name) || property.kind !== "data") continue;
      const left = createSkippedValue(`${getOpenedPath(object)}[${name}]`, unknownCount++);
      object.properties.set(name, { ...property, value: left });
    }
  };

  const getReplaced = (object: JsObject, key: Key) =>
    isReplacingLent(object, key)
      ? (object.properties.get(key) ?? (object.host && readHost(object.host, key)))
      : getOwn(object, key);

  const trySet = (givenObject: JsObject, key: Key, value: JsValue, receiver: JsObject): boolean => {
    noteArgumentKey(receiver, key);
    let object = givenObject;
    let proxies = 0;
    while (proxies < PROXY_CHAIN_LIMIT) {
      if (object.proxy !== undefined) proxies++;
      const trap = getTrap(object, "set");
      if (trap !== undefined)
        return isTrue(runTrap(object, trap, [getKeyValue(key), value, receiver]));
      if (object.proxy !== undefined) {
        object = object.proxy.target;
        continue;
      }
      if (object.typed !== undefined && typeof key === "string" && isNumericKey(key)) {
        if (object !== receiver)
          throw refuse("a write through an object that inherits a typed array");
        setElement(object, Number(key), toPrimitive(value, "number"));
        return true;
      }
      if (object === receiver && isUncertain(object, key)) {
        requireInheritedWritable(object, key);
        return define(object, key, createDataProperty(value));
      }
      const field = typeof key === "string" ? getUnreadField(object, key) : undefined;
      const lostProperty = field && object.properties.get(key);
      if (field !== undefined && lostProperty?.kind === "data" && lostProperty.isWritable) {
        if (object !== receiver) throw createUnread();
        setProperty(object, key, { ...lostProperty, value, optionalPath: undefined });
        keep(field);
        return true;
      }
      const label = object === receiver ? getAddedLabel(object, key) : undefined;
      if (label !== undefined && isPrimitive(value)) {
        addedToHosts.add(label);
        requireSeparate(label);
        return true;
      }
      const own = object === receiver ? getReplaced(object, key) : getOwn(object, key);
      if (object === receiver && isUndeclared(object, key, own)) {
        reachUndeclared(object, key);
        loseListParts(object, key, value);
        if (!isPrimitive(value)) runCallerCode([value]);
        return true;
      }
      if (own === undefined) {
        if (object === receiver && proxies === 0 && isPlain(object)) {
          return addPlain(object, key, value);
        }
        const prototype = getPrototypeOf(object);
        if (prototype !== null) {
          object = prototype;
          continue;
        }
        const known = object === receiver ? undefined : getOwn(receiver, key);
        return define(
          receiver,
          key,
          known?.kind === "data"
            ? { ...known, value, optionalPath: undefined }
            : createDataProperty(value),
        );
      }
      if (own.kind === "accessor") {
        if (own.set === undefined) return false;
        call(own.set, receiver, [value]);
        return true;
      }
      if (!own.isWritable || frozenSince.has(object)) return false;
      if (object === receiver) {
        if (object.host !== undefined && own.value === value) return true;
        if (key === "length" && isOfOpenKind(object) && testFunction(object)) return false;
        const isDefined = define(object, key, { ...own, value, optionalPath: undefined });
        loseListParts(object, key, value);
        if (object.opened !== undefined) runCallerGetter(object, key);
        return isDefined;
      }
      const known = getOwn(receiver, key);
      return known === undefined
        ? define(receiver, key, createDataProperty(value))
        : known.kind === "data" &&
            known.isWritable &&
            define(receiver, key, { ...known, value, optionalPath: undefined });
    }
    throw createError("RangeError", ENGINE_OVERFLOW);
  };

  const set = (given: JsValue, key: Key, value: JsValue) => {
    const object = toUnderlying(given);
    if (isHiddenValue(object)) {
      useHidden([value], `a write of ${String(key)}`);
      return;
    }
    if (!(object instanceof JsObject)) {
      if (object === given || key === "__proto__") requireDescribed(object);
      throw createError("TypeError", `Cannot set ${String(key)} of a value that isn't an object`);
    }
    if (!trySet(object, key, value, object)) {
      throw createError("TypeError", `Cannot assign to read only property '${String(key)}'`);
    }
  };

  const remove = (givenObject: JsObject, key: Key): boolean => {
    noteArgumentKey(givenObject, key);
    let object = givenObject;
    for (;;) {
      const trap = getTrap(object, "deleteProperty");
      if (trap !== undefined) return isTrue(runTrap(object, trap, [getKeyValue(key)]));
      if (object.proxy !== undefined) {
        object = object.proxy.target;
        continue;
      }
      noteRestricted(object);
      if (object.unknownKeys !== undefined && object.isExtensible) {
        touch(object);
        const missing = new Set(object.unknownKeys.missing).add(key);
        object.unknownKeys = { ...object.unknownKeys, missing };
      }
      const own = getReplaced(object, key);
      if (isMaybeProxy(object) && isUndeclared(object, key, own)) {
        changeArguments();
        return test(createUnknown(unknownCount++, "boolean"));
      }
      if (own === undefined) return true;
      if (!own.isConfigurable) return false;
      if (key === "length" && isOfOpenKind(object) && test(askList(object))) return false;
      if (object.host !== undefined && !lentHosts.has(object)) {
        throw refuse(`a delete of the host's ${String(key)}`);
      }
      lentHosts.get(object)?.add(key);
      if (object.typed !== undefined && typeof key === "string" && isNumericKey(key)) return false;
      if (object.opened !== undefined && !isUndeclared(object, key, own)) {
        heap.noteRemoved(object, key);
      }
      touch(object);
      object.mapped?.delete(key);
      return object.properties.delete(key);
    }
  };

  const isSharable = (object: JsObject) => object.term !== undefined || isOld(object);

  const isLocked = (object: JsObject) =>
    !object.isExtensible &&
    [...object.properties].every(
      (entry) =>
        entry[0] instanceof PrivateName ||
        (!entry[1].isConfigurable && (entry[1].kind === "accessor" || !entry[1].isWritable)),
    );

  const lock = (object: JsObject) => {
    object.isExtensible = false;
    for (const [key, property] of object.properties) {
      if (key instanceof PrivateName) continue;
      setMember(object, key, {
        ...property,
        isConfigurable: false,
        ...(property.kind === "data" ? { isWritable: false } : {}),
      });
    }
  };

  const isFrozen = (object: JsObject): boolean => {
    if (object.proxy !== undefined) {
      if (getTrap(object, "isExtensible") === undefined && object.proxy.target.isExtensible) {
        return false;
      }
      throw refuse("Object.isFrozen of a proxy");
    }
    if (heap.results.isResult(object) && !isLocked(object)) {
      if (heap.results.isNeverFrozen(object)) return false;
      if (!decide(getUnknown(`${getOpenedPath(object)} is frozen`, "isFrozen"))) return false;
      lock(object);
    }
    return (
      isLocked(object) ||
      (isSharable(object) &&
        decide(getUnknown(`${object.term ?? `object ${object.id}`} is frozen`, "isFrozen")))
    );
  };

  const isOfAnyKind = (value: JsValue): value is Symbolic =>
    isOpaque(value) && argumentsOfAnyKind.has(value.key);

  const requireOfAnyKind = (value: JsValue) => {
    if (!isOfAnyKind(value)) requireDescribed(value);
  };

  const readHiddenPrototype = (value: JsValue) => {
    requireOfAnyKind(value);
    runHiddenCode("what Object.getPrototypeOf throws");
    return createFitting(
      `the prototype of ${getLabel(value)} ${unknownCount++}`,
      (held) => typeof held === "object" || typeof held === "function",
    );
  };

  const noteRestricted = (object: JsObject) => {
    if (object.opened !== undefined) heap.noteRestricted();
  };

  const freeze = (value: JsValue) => {
    requireOfAnyKind(value);
    if (isPossibleProxy(value)) runHiddenCode("what a freeze throws");
    if (isOfAnyKind(value) && testObject(value)) {
      runHiddenCode("what a freeze throws");
      frozenArguments.add(value.key);
      return value;
    }
    if (!(value instanceof JsObject) || isLocked(value)) return value;
    if (value.proxy !== undefined) throw refuse("Object.freeze of a proxy");
    if (isSharable(value)) {
      heap.results.noteWritten(value);
      freezeCount += 1;
      frozenSince.add(value);
      if (value.term === undefined) frozen.add(value);
      return value;
    }
    if (value.typed !== undefined && value.typed.elements.length > 0) {
      throw createError("TypeError", "Cannot freeze array buffer views with elements");
    }
    touch(value);
    noteRestricted(value);
    lock(value);
    return value;
  };

  const seal = (value: JsValue) => {
    if (isMaybeProxy(value)) runHiddenCode("what a seal throws");
    if (!(value instanceof JsObject) || isLocked(value)) return value;
    if (value.unknownKeys !== undefined) requireListed(value);
    if (value.proxy !== undefined || isSharable(value)) {
      throw refuse("Object.seal of a proxy or of an object of the state");
    }
    noteRestricted(value);
    value.isExtensible = false;
    for (const [key, property] of value.properties) {
      if (key instanceof PrivateName) continue;
      setMember(value, key, { ...property, isConfigurable: false });
    }
    return value;
  };

  const isNegativeZero = (value: JsValue) =>
    value instanceof Symbolic
      ? decide(getUnknown(`${value.value.text} is -0`, "isNegativeZero"))
      : Object.is(value, -0);

  const areOpenedFunctions = (left: JsValue, right: JsValue) =>
    left instanceof JsObject &&
    right instanceof JsObject &&
    left.call !== undefined &&
    right.call !== undefined &&
    (left.opened !== undefined || right.opened !== undefined);

  const areOfOtherKinds = (left: JsValue, right: JsValue) =>
    isFromCaller(left) &&
    isFromCaller(right) &&
    isOfOpenKind(left) !== isOfOpenKind(right) &&
    heap.isMaybeSame(left, right);

  const askSameKind = (record: JsValue, other: JsValue) => {
    const isOpen = record instanceof JsObject && isOfOpenKind(record);
    if (!isOpen || !(other instanceof JsObject)) return [];
    const isOfKind = other.call === undefined ? isList : isFunction;
    return [
      {
        subject: getKindSubject(record),
        answer: (sample: Sample) => (isOfKind(sample.value) ? undefined : false),
      },
    ];
  };

  const isNullish = (value: JsValue) =>
    value === undefined ||
    value === null ||
    (isOpaque(value) && (test(equals(value, undefined)) || test(equals(value, null))));

  const isApart = (argument: JsValue, object: JsValue) =>
    (isOfAnyKind(argument) || isMaybeProxy(argument)) && isOutOfHands(object);

  const isOutOfHands = (object: Stored): object is JsObject =>
    object instanceof JsObject &&
    object.id >= builtinCount &&
    getOpenedPath(object) === undefined &&
    object.givenType === undefined &&
    object.term === undefined &&
    !object.isCopy &&
    !heap.handed.has(object.origin ?? object);

  const isArgument = (object: JsObject, argument: JsObject) => {
    if (argument.opened === undefined || !heap.handed.has(object)) return false;
    if (heap.isOfOtherClass(object, argument)) return false;
    if (test(getUnknown(`${argument.opened} === ${getLabel(object)}`, "isSame"))) return true;
    heap.handed.setApart(argument, object);
    return false;
  };

  const isCopySkipped = (key: Key) => {
    const reach = interruption?.reach;
    if (reach === undefined) return hasSkipped();
    if (reach.keysAnywhere.has(key) || reach.keysAnywhere.has(ANY_KEY)) return true;
    for (const item of reach.items) if (item instanceof JsObject && item.isCopy) return true;
    for (const [object, fields] of reach.fields) {
      if (object.isCopy && typeof key === "string" && fields.has(key)) return true;
    }
    return false;
  };

  const runSkippedActions = () => {
    if (heap.lostState !== undefined || hasLostModules) {
      interrupt({ count: boundary, changes: lostKeys, hasOpened: false });
    } else if (lost !== undefined || countLostKeys() > 0) {
      const known = joinReach(lost ?? createReach(), interruption?.reach ?? createReach());
      interrupt({ count: 0, changes: lostKeys, hasOpened: false }, undefined, known);
    }
  };

  const listHeld = (roots: readonly Stored[]) => {
    const held = new Set<JsObject>();
    const pending = [...roots];
    while (pending.length > 0) {
      const part = pending.pop();
      const value = part instanceof Choice ? part.member?.value : part;
      if (!(value instanceof JsObject) || value.id < builtinCount || held.has(value)) continue;
      held.add(value);
      pending.push(...listParts(value), ...(value.base?.added ?? []));
      if (value.call === undefined) pending.push(...(value.listCaptured?.() ?? []));
      pending.push(...(value.base?.elements.values() ?? []));
    }
    return held;
  };

  const listOutside = () => {
    const changed = listWritten(0);
    return [
      ...[...changed.objects].filter((object) => isOld(object) || isFromCaller(object)),
      ...[...changed.bindings].filter(isOld).map((binding) => binding.value),
    ];
  };

  const isOfCaller = (part: Stored) =>
    part instanceof JsObject && part.call !== undefined && part.opened !== undefined;

  const forgetReachable = (handed: readonly JsValue[], changed: readonly Key[]) => {
    const known = interruption?.reach ?? createReach();
    const state = heap.listState();
    const held = listHeld([
      ...handed,
      ...listOutside(),
      ...[...known.items].flatMap((item) =>
        item instanceof JsObject && item.call === undefined ? (item.listCaptured?.() ?? []) : [],
      ),
      ...state.items.map((item) => (item instanceof JsObject ? item : item.value)),
      ...state.fields.map((field) => {
        const property = field.object.properties.get(field.name);
        return property?.kind === "data" ? property.value : undefined;
      }),
    ]);
    const own = [...held].filter((object) => object.id >= boundary);
    const changes = createChanges(changed);
    hasShown ||= isLent || own.length > 0;
    const isRunningOwn = [...held, ...known.items].some(
      (item) =>
        item instanceof JsObject &&
        item.id >= boundary &&
        item.call !== undefined &&
        !isOfCaller(item),
    );
    const handedReach = isRunningOwn
      ? heap.listHandedReach?.(
          [
            ...held,
            ...[...known.items].map((item) => (item instanceof JsObject ? item : item.value)),
          ].filter((part) => !isOfCaller(part)),
        )
      : known;
    if (
      isLent ||
      (interruption !== undefined && interruption.reach === undefined) ||
      handedReach === undefined ||
      handedReach.isReplacingBuiltins
    ) {
      interrupt({ count: hasShown ? count : boundary, changes, hasOpened: heap.isSkipping });
      return;
    }
    addChanges(changes, createChanges(handedReach.builtinKeys));
    const fields = new Map(handedReach.fields);
    for (const field of state.fields) {
      fields.set(field.object, new Map([...(fields.get(field.object) ?? []), [field.name, field]]));
    }
    interrupt(
      { count: heap.isSkipping ? boundary : 0, changes, hasOpened: heap.isSkipping },
      undefined,
      {
        ...handedReach,
        items: new Set([...handedReach.items, ...handedReach.direct, ...state.items, ...held]),
        fields,
        isCallerReached: known.isCallerReached || heap.isSkipping,
      },
    );
  };

  const runCallerCode = (handed: readonly JsValue[], changed: readonly Key[] = [ANY_KEY]) => {
    if (heap.isCallRunning?.() !== true) return;
    heap.noteCallerRead();
    if (!heap.isSkipping) runSkippedActions();
    forgetReachable(handed, changed);
  };

  const changeArguments = (handed: readonly JsValue[] = []) => {
    runCallerCode(handed);
    if (heap.isCallRunning?.() === true) heap.reopenArguments?.();
  };

  const runCallerGetter = (object: JsObject, key: Key) => {
    heap.declareShared(object, key);
    const own = object.properties.get(key);
    const isDeclared = own?.kind === "data" && own.isUndeclared !== true;
    const isAbsent =
      own === undefined && (heap.isIndexed(object, key) || heap.isRemoved(object, key));
    if (isDeclared || isAbsent) return;
    const isListPart =
      object.base !== undefined &&
      typeof key === "string" &&
      (key === "length" || isNumericKey(key));
    if (!isListPart) changeArguments();
  };

  const throwSometimes = (name: string) => {
    if (heap.isCallRunning?.() !== true || handling?.split !== undefined) return;
    if (!test(createUnknown(unknownCount++, "boolean"))) {
      throw new Thrown(createOpaque(name), heap.node);
    }
    if (handling !== undefined) handling = { ...handling, split: count };
  };

  const runHiddenCode = (thrown: string) => {
    changeArguments();
    throwSometimes(thrown);
  };

  const reachUndeclared = (object: JsObject, key: Key) => {
    const optionalPath = `${getOpenedPath(object)}${getKeyLabel(key)}`;
    const value = createSkippedValue(optionalPath, unknownCount++);
    hiddenValues.add(value.key);
    setMember(object, key, { ...createDataProperty(value), optionalPath, isUndeclared: true });
    requireApart(object, key, value);
    throwSometimes(`what ${optionalPath} throws`);
    return value;
  };

  const isPossibleProxy = (value: JsValue) =>
    isMaybeProxy(value) && !(value instanceof JsObject && heap.results.isOwn(value));

  const requireApart = (argument: JsObject, key: Key, value: JsValue) => {
    const isResult = heap.results.isResult(argument);
    const changed =
      heap.handed.findChanged(argument, key, value, {
        objects,
        isResult,
        isApart: (object) => heap.results.areApart(argument, object),
        isSkipped: (object, name) =>
          hasSkipped() &&
          !(isLocked(object) && object.properties.get(name)?.kind === "data") &&
          (isUnread(object) || (typeof name === "string" && isUnreadField(object, name))),
      }) ??
      heap.handed.findChangedCopy(
        argument,
        key,
        (object) => isResult && heap.listHanded().includes(object),
      );
    if (changed !== undefined) heap.useHanded(changed);
    if (changed !== undefined || (heap.handed.isHandedKey(key) && isCopySkipped(key))) {
      throw refuseValue(
        `${getOpenedPath(argument)}${getKeyLabel(key)} after a write to an object that a caller may pass there`,
      );
    }
    runCallerGetter(argument, key);
    return value;
  };

  const equals = (givenLeft: JsValue, givenRight: JsValue): JsValue => {
    let left = toUnderlying(givenLeft);
    let right = toUnderlying(givenRight);
    for (;;) {
      if (isPrimitive(left) && isPrimitive(right)) return left === right;
      if (heap.pending !== undefined && (left === heap.pending || right === heap.pending)) {
        throw new Pending();
      }
      if (left !== right && left instanceof JsObject && right instanceof JsObject) {
        heap.results.noteCompared(left, right);
        if (heap.results.areApart(left, right)) return false;
      }
      if (isApart(left, right) || isApart(right, left)) return false;
      const isOpen =
        isOpaque(left) ||
        isOpaque(right) ||
        areOpenedFunctions(left, right) ||
        areOfOtherKinds(left, right);
      if (isOpen) {
        const names = [getLabel(left), getLabel(right)].sort();
        if (names[0] === names[1]) return true;
        const isSameValue = getUnknown(names.join(" === "), "isSame", [
          ...askEquality(left, right),
          ...askEquality(right, left),
          ...askSameKind(left, right),
          ...askSameKind(right, left),
        ]);
        noteSameObject(isSameValue, left, right);
        noteSameObject(isSameValue, right, left);
        return isSameValue;
      }
      if (left instanceof JsObject && right instanceof JsObject) {
        openAsHost(left, right);
        openAsHost(right, left);
      }
      if (getTypeName(left) !== getTypeName(right) || areTextsApart(left, right)) return false;
      if (isUnknown(left) || isUnknown(right)) {
        const isEqual = getBooleanEquality(left, right);
        if (isEqual !== undefined) return isEqual;
        return [left, right].some(
          (value) => value instanceof Symbolic && value.questions.length > 0,
        )
          ? test(left) === test(right)
          : createUnknownTest("===", left, right);
      }
      if ([left, right].some((value) => typeof value === "number" && !Number.isFinite(value))) {
        return false;
      }
      if (left instanceof Quotient || right instanceof Quotient) {
        const scaled = scaleUp(left, right);
        left = scaled === undefined ? toConcrete(left, UNROUNDED) : scaled[0];
        right = scaled === undefined ? toConcrete(right, UNROUNDED) : scaled[1];
        continue;
      }
      if (!(left instanceof JsObject || right instanceof JsObject)) {
        const texts = [left, right].filter((value) => typeof value === "string");
        if (joinedTexts.size > 0 && isText(left) && isText(right)) return equalsTexts(left, right);
        if (texts.every(isTlaString)) {
          noteLiteral(left, right);
          noteLiteral(right, left);
          return getEquality(left, right, heap.node);
        }
        left = toConcrete(left);
        right = toConcrete(right);
        continue;
      }
      if (
        left !== right &&
        left instanceof JsObject &&
        right instanceof JsObject &&
        ((left.term !== undefined && (right.isCopy || isSharable(right))) ||
          (right.term !== undefined && (left.isCopy || isSharable(left))))
      ) {
        for (const object of [left, right]) if (object.term !== undefined) listRecord(object.term);
        throw refuse("a comparison by identity of an object that the state holds");
      }
      if (left instanceof JsObject && right instanceof JsObject) {
        const isSameObject = (left.origin ?? left) === (right.origin ?? right);
        return isSameObject || isArgument(left, right) || isArgument(right, left);
      }
      return left === right;
    }
  };

  const test = (value: JsValue) => (value instanceof Symbolic ? decide(value) : value === true);

  const findInstanceTester = (constructor: JsObject) => {
    let tested: JsObject | undefined = constructor;
    while (tested !== undefined) {
      let object: JsObject | null = tested;
      while (object !== null && object !== functionPrototype) {
        if (object.proxy !== undefined || object.properties.has(Symbol.hasInstance)) return tested;
        object = object.prototype;
      }
      tested = tested.boundTarget;
    }
    return undefined;
  };

  const runInstanceTest = (value: JsValue) => {
    if (!isOpaque(value) || !described.has(value)) runHiddenCode("what an instanceof throws");
  };

  const compareInstance = (value: JsValue, constructor: JsObject) => {
    const isDescribed = isOpaque(value) && described.has(value);
    if (!isDescribed && !testObject(value)) return false;
    runInstanceTest(value);
    const isGiven =
      isMaybeProxy(value) ||
      (isOpaque(value) && (givenValues.has(value.key) || isOfAnyKind(value)));
    const isKeptHere = isGiven && !hasShown && !isLent;
    const prototype = isKeptHere ? getOwn(constructor, "prototype") : undefined;
    const isMadeLater =
      prototype?.kind === "data" && isOutOfHands(prototype.value) && !isOld(prototype.value);
    if (isMadeLater) return false;
    return getUnknown(
      `${getLabel(value)} instanceof ${getLabel(constructor)}`,
      "isInstance",
      isOpaque(value) ? [askInstance(value.key)] : [],
    );
  };

  const testInstance = (value: JsValue, constructor: JsValue): JsValue => {
    if (hasSkipped() && interruption?.hasOpened === true) throw createUnread();
    const tester = constructor instanceof JsObject ? findInstanceTester(constructor) : undefined;
    if (constructor instanceof JsObject && tester === undefined && constructor.call !== undefined) {
      let compared = constructor;
      while (compared.boundTarget !== undefined) compared = compared.boundTarget;
      return compareInstance(value, compared);
    }
    const method =
      tester !== undefined && isOutOfHands(tester)
        ? heap.get(tester, Symbol.hasInstance)
        : undefined;
    if (method instanceof JsObject && method.call !== undefined) {
      return getTruth(heap.call(method, tester, [value]));
    }
    runInstanceTest(value);
    return getUnknown(
      `${getLabel(value)} passes the test of ${getLabel(constructor)}`,
      "isInstance",
    );
  };

  const testPrototypes = (value: JsValue, constructor: JsObject) =>
    constructor.boundTarget === undefined
      ? compareInstance(value, constructor)
      : testInstance(value, constructor.boundTarget);

  const readUnknownType = (value: Symbolic) =>
    test(equals(value, undefined))
      ? "undefined"
      : (TYPE_NAMES.find((name) =>
          test(
            getUnknown(`${getLabel(value)} is a ${name}`, "isType", [
              ask(value.key, (held) => typeof held === name),
            ]),
          ),
        ) ?? "bigint");

  const getKindSubject = (object: JsObject) => {
    const subject = `object ${object.id}`;
    if (!possible.has(subject)) {
      const answer = object.isRecord
        ? ask(subject, (held) => isOtherObject(held) && !isFunction(held))
        : askObjectOr(subject, object.primitiveTypes);
      recordAnswer([answer], possible, IS_TRUE);
    }
    return subject;
  };

  const askKind = (object: JsObject, kind: string, isOfKind: (value: unknown) => boolean) =>
    getUnknown(`${getLabel(object)} is ${kind}`, "isOfKind", [
      ask(getKindSubject(object), isOfKind),
    ]);

  const toUnderlying = (value: JsValue): JsValue => {
    if (!(value instanceof JsObject) || value.primitiveTypes.length === 0) return value;
    const known = primitivesOfObjects.get(value);
    if (known !== undefined) return known;
    const types = value.primitiveTypes;
    const isFitting = (held: unknown) => types.includes(typeof held);
    if (!test(askKind(value, "no object", isFitting))) return value;
    const primitive = createFitting(getLabel(value), isFitting);
    primitivesOfObjects.set(value, primitive);
    return primitive;
  };

  const readTruth = (value: JsValue) => getTruth(toUnderlying(value));

  const testFunction = (value: JsValue) => {
    let object = value;
    while (object instanceof JsObject && object.proxy !== undefined) object = object.proxy.target;
    if (!(object instanceof JsObject)) return false;
    if (object.call !== undefined) return true;
    return (
      isOfOpenKind(object) && !object.isList && test(askKind(object, "a function", isFunction))
    );
  };

  const askList = (object: JsObject) => {
    if (object.isList) return true;
    const answer = askKind(object, "a list", isList);
    if (!heap.hasStartingLength(object)) return answer;
    if (!test(answer)) return false;
    heap.requireListLength(object);
    return true;
  };

  const readTypeName = (given: JsValue) => {
    const value = toUnderlying(given);
    if (isOpaque(value)) return typesOfSkipped.get(value.key) ?? readUnknownType(value);
    return testFunction(value) ? "function" : getTypeName(value);
  };

  const testObject = (value: JsValue) =>
    isOpaque(value)
      ? test(getUnknown(`${getLabel(value)} is an object`, "isObject", [askObject(value.key)]))
      : toUnderlying(value) instanceof JsObject;

  const isNaNValue = (value: JsValue): JsValue =>
    isOpaque(value) || value instanceof Quotient
      ? askUnknown("is NaN", value, Number.isNaN)
      : Number.isNaN(value);

  const equalsStrictly = (givenLeft: JsValue, givenRight: JsValue) => {
    const left = toUnderlying(givenLeft);
    const right = toUnderlying(givenRight);
    if (hasSameKey(left, right)) return negate(isNaNValue(left));
    return !Number.isNaN(left) && !Number.isNaN(right) && equals(left, right);
  };

  const isSameKey = (left: JsValue, right: JsValue) => {
    if (isSame(left, right) || hasSameKey(left, right)) return true;
    if (test(equalsStrictly(left, right))) return true;
    if (!isOpaque(left) && !isOpaque(right)) return false;
    const tests = [left, right].map(isNaNValue);
    return !tests.includes(false) && tests.every(test);
  };

  const findEntry = (map: JsObject, key: JsValue) => {
    const entries = getPresent(map.entries);
    if (isPrimitive(key) && [...entries.keys()].every(isPrimitive)) {
      return entries.has(key) ? { key } : undefined;
    }
    for (const inner of entries.keys()) if (isSameKey(inner, key)) return { key: inner };
    return isPrimitive(key) && entries.has(key) ? { key } : undefined;
  };

  const readSkippedPrimitive = (value: Symbolic): JsValue => {
    const type = readTypeName(value);
    if (type === "undefined") return undefined;
    if (type === "object" && test(equals(value, null))) return null;
    if (type === "object" || type === "function") requireDescribed(value);
    if (type === "symbol") return Symbol("what skipped code gives");
    if (type === "boolean") return test(equals(value, IS_TRUE));
    if (type !== "number" && type !== "string") return value;
    const known = primitivesOfSkipped.get(value.key) ?? createUnknown(unknownCount++, type);
    primitivesOfSkipped.set(value.key, known);
    return known;
  };

  const toPrimitive = (given: JsValue, hint: "number" | "string" | "default"): JsValue => {
    const value = given instanceof JsObject ? (primitivesOfObjects.get(given) ?? given) : given;
    if (isOpaque(value) && isUnknown(value)) return readSkippedPrimitive(value);
    if (!(value instanceof JsObject)) return value;
    const exotic = get(value, Symbol.toPrimitive);
    if (getOpenedPath(value) !== undefined && isOpaque(exotic)) {
      runHiddenCode("what a conversion throws");
      const isNumber =
        hint === "number" || (hint === "default" && test(createUnknown(unknownCount++, "boolean")));
      const converted = createUnknown(unknownCount++, isNumber ? "number" : "string");
      if (isNumber) numbersOfCaller.add(converted);
      return converted;
    }
    if (exotic !== undefined && exotic !== null) {
      const converted = call(exotic, value, [hint]);
      if (!(converted instanceof JsObject)) return converted;
      throw createError("TypeError", "Cannot convert object to primitive value");
    }
    for (const name of hint === "string" ? ["toString", "valueOf"] : ["valueOf", "toString"]) {
      const method = get(value, name);
      if (!isObject(method) || method.call === undefined) continue;
      const result = call(method, value, []);
      if (!(result instanceof JsObject)) return result;
    }
    throw createError("TypeError", "Cannot convert object to primitive value");
  };

  const isNumberOfCaller = (value: JsValue) =>
    value instanceof Quotient && numbersOfCaller.has(value);

  const isUnknownBigInt = (value: JsValue) =>
    isOpaque(value) && typesOfSkipped.get(value.key) === "bigint";

  const testBigInts = (...operands: readonly JsValue[]) => {
    if (operands.every((value) => typeof value === "bigint" || isUnknownBigInt(value))) {
      return operands.some(isUnknownBigInt);
    }
    const isMaybeBigInt = operands.every(
      (value) => typeof value === "bigint" || isUnknownBigInt(value) || isNumberOfCaller(value),
    );
    return isMaybeBigInt && test(createUnknown(unknownCount++, "boolean"));
  };

  const createBigInt = () => {
    const value = createSkippedValue("a BigInt", unknownCount++);
    typesOfSkipped.set(value.key, "bigint");
    return value;
  };

  const settleNumber = (value: JsValue) =>
    isNumberOfCaller(value) ? createUnknown(unknownCount++, "number") : value;

  const toText = (value: JsValue): string => {
    const primitive = toConcrete(toPrimitive(value, "string"), UNKNOWN_TEXT);
    if (typeof primitive === "symbol") {
      throw createError("TypeError", "Cannot convert a Symbol value to a string");
    }
    return String(primitive);
  };

  const createText = (label: string, domain: string) => {
    const text = new Symbolic("string", simple(createParameter(`the text ${label}`, domain)));
    noteFollowable(text);
    return text;
  };

  const getText = (value: JsValue): JsValue => {
    const primitive = toPrimitive(value, "string");
    if (isText(primitive)) return primitive;
    if (!(primitive instanceof Symbolic && primitive.type === "number")) return toText(primitive);
    requireKnown(primitive);
    followText(primitive);
    const text = createText(`of ${primitive.value.text}`, FILLED_TEXT);
    numericTexts.add(text.value.text);
    return text;
  };

  const listTextParts = (text: JsValue): readonly TextPart[] => {
    if (typeof text === "string") return text === "" ? [] : [text];
    return text instanceof Symbolic ? (joinedTexts.get(text.value.text) ?? [text]) : [];
  };

  const noteLiteral = (text: JsValue, literal: JsValue) => {
    if (!(text instanceof Symbolic) || typeof literal !== "string") return;
    const name = text.value.text;
    literalsOfTexts.set(name, (literalsOfTexts.get(name) ?? new Set()).add(literal));
  };

  const lacksText = (parts: readonly TextPart[], searched: string) => {
    for (let index = 0; index < searched.length; index++) {
      const unit = searched.charAt(index);
      const isMissing = parts.every((part) =>
        typeof part === "string"
          ? !part.includes(unit)
          : numericTexts.has(part.value.text) && !/[-+.\deINafinty]/.test(unit),
      );
      if (isMissing) return true;
    }
    return false;
  };

  const startsApart = (left: readonly TextPart[], right: readonly TextPart[]) => {
    const part = left[0];
    if (!(part instanceof Symbolic)) return false;
    if (quotedTexts.has(part.value.text)) return isQuotedApart(left, right);
    const key = keysOfTexts.get(part.value.text);
    const isIndex = key !== undefined && indexKeys.get(key) === true;
    return isIndex && typeof right[0] === "string" && !/^\d/.test(right[0]);
  };

  const describeSymbol = (symbol: symbol) => {
    const text = descriptions.get(symbol);
    return text === undefined ? String(symbol) : joinTexts(joinTexts("Symbol(", text), ")");
  };

  const createQuoted = (text: Symbolic): JsValue => {
    const quoted = createText(`inside JSON of ${JSON.stringify(text.value.text)}`, "STRING");
    quotedTexts.add(quoted.value.text);
    return joinTexts(joinTexts('"', quoted), '"');
  };

  const equalsTexts = (left: JsValue, right: JsValue): JsValue => {
    const middles = dropSharedEnds(listTextParts(left), listTextParts(right));
    if (middles === undefined) return false;
    const first = middles.first;
    const second = middles.second;
    if (first.length === 0 && second.length === 0) return true;
    if (startsApart(first, second) || startsApart(second, first)) return false;
    if (isPartOf(first, second) || isPartOf(second, first)) return false;
    if (first.length === 1 && typeof first[0] === "string" && lacksText(second, first[0])) {
      return false;
    }
    if (second.length === 1 && typeof second[0] === "string" && lacksText(first, second[0])) {
      return false;
    }
    const isFilled = [...first, ...second].some((part) => typeof part === "string");
    if (isFilled && (first.length === 0 || second.length === 0)) return false;
    const isSingle = first.length < 2 && second.length < 2;
    const one = isSingle ? (first[0] ?? "") : left;
    const other = isSingle ? (second[0] ?? "") : right;
    if ([one, other].some((text) => typeof text === "string" && !isTlaString(text))) {
      return equals(toConcrete(one), toConcrete(other));
    }
    noteLiteral(one, other);
    noteLiteral(other, one);
    return getEquality(one, other, heap.node);
  };

  const joinKnownTexts = (first: JsValue, second: JsValue): JsValue => {
    if (typeof first === "string" && typeof second === "string") return first + second;
    for (const text of [first, second]) {
      if (text instanceof Symbolic && !isUnknown(text)) followText(text);
    }
    if (first === "" || second === "") return first === "" ? second : first;
    if (isUnknown(first) || isUnknown(second)) return createUnknown(unknownCount++, "string");
    const parts = mergeParts([...listTextParts(first), ...listTextParts(second)]);
    const names = parts.map((part) =>
      typeof part === "string" ? JSON.stringify(part) : part.value.text,
    );
    const joined = createText(
      names.join(" + "),
      parts.some((part) => typeof part === "string") ? FILLED_TEXT : "STRING",
    );
    joinedTexts.set(joined.value.text, parts);
    return joined;
  };

  const isText = (value: JsValue) =>
    typeof value === "string" || (value instanceof Symbolic && value.type === "string");

  const getEnds = (value: JsValue): Ends => {
    const text = isPrimitive(value) ? toText(value) : undefined;
    if (text !== undefined) return { start: text, end: text, least: text.length };
    const known =
      value instanceof Symbolic && value.type === "string"
        ? endsOfTexts.get(value.value.text)
        : undefined;
    return known ?? { start: "", end: "", least: 0 };
  };

  const areTextsApart = (left: JsValue, right: JsValue) => {
    if (endsOfTexts.size === 0 || !isText(left) || !isText(right)) return false;
    const first = getEnds(left);
    const second = getEnds(right);
    return !(
      (first.start.startsWith(second.start) || second.start.startsWith(first.start)) &&
      (first.end.endsWith(second.end) || second.end.endsWith(first.end)) &&
      (typeof left !== "string" || left.length >= second.least) &&
      (typeof right !== "string" || right.length >= first.least)
    );
  };

  const joinTexts = (left: JsValue, right: JsValue): JsValue => {
    const isKnown = [left, right].every((value) => isPrimitive(value) || !isUnknownText(value));
    if (isKnown || typeof left === "symbol" || typeof right === "symbol") {
      return joinKnownTexts(getText(left), getText(right));
    }
    for (const value of [left, right]) {
      if (!isOpaque(value)) continue;
      if (findAnswer([ask(value.key, isPlainText)], possible) === true) continue;
      runHiddenCode("what a conversion throws");
    }
    const first = getEnds(left);
    const second = getEnds(right);
    const joined = new Symbolic("string", simple(`${UNKNOWN}${unknownCount++}`));
    endsOfTexts.set(joined.value.text, {
      start: isPrimitive(left) ? first.start + second.start : first.start,
      end: isPrimitive(right) ? first.end + second.end : second.end,
      least: first.least + second.least,
    });
    return joined;
  };

  const isUnknownText = (value: JsValue) =>
    isUnknown(value) ||
    (heap.partMode === "refuse" && (hasSkipped() || interruption?.hasOpened === true));

  const requireDescription = (symbol: symbol) => {
    if (descriptions.has(symbol)) throw refuseValue(UNKNOWN_TEXT);
    return symbol;
  };

  const toKey = (value: JsValue): Key => {
    if (typeof value === "string") return value;
    if (typeof value === "symbol") return requireDescription(value);
    requireDescribed(value);
    const primitive = toPrimitive(value, "string");
    if (typeof primitive === "symbol") return requireDescription(primitive);
    const text = isUnknown(primitive) ? toText(primitive) : getText(primitive);
    if (!(text instanceof Symbolic)) return String(text);
    followText(text);
    const name = text.value.text;
    const known = keysOfTexts.get(name) ?? new TextKey(text);
    keysOfTexts.set(name, known);
    return settledKeys.get(known) ?? known;
  };

  const setBinding = (binding: Binding, value: Stored) => {
    isShared ||= isOld(binding);
    if (isOld(binding) && !bindings.has(binding)) bindings.set(binding, binding.value);
    if (binding.isInitialized) recordBinding(binding);
    noteWrite(binding.id, value);
    keep(binding);
    binding.value = value;
  };

  const hasPrivate = (object: JsObject, name: PrivateName) =>
    object.properties.has(name) ||
    (name.owner !== undefined &&
      heap.isMaybeOfClass(object, name.owner) &&
      test(getUnknown(`${getLabel(object)} has ${name.text} ${name.id}`, "isInstance")));

  const getPrivate = (value: JsValue, name: PrivateName): Property => {
    const property = isObject(value) ? value.properties.get(name) : undefined;
    if (property !== undefined) return property;
    if (isObject(value) && hasPrivate(value, name)) {
      const label = `${getLabel(value)}.${name.text} ${unknownCount++}`;
      return name.shared ?? createDataProperty(createOpaque(label));
    }
    throw createError(
      "TypeError",
      `Cannot read private member ${name.text} from an object whose class did not declare it`,
    );
  };

  const readPrivate = (value: JsValue, name: PrivateName): JsValue => {
    if (value instanceof JsObject) {
      requireObject(value);
      if (isUnreadField(value, name.text)) {
        heap.notePrivateLost();
        throw createUnread();
      }
    }
    const property = getPrivate(value, name);
    if (property.kind === "data") return resolve(property.value);
    if (property.get === undefined) {
      throw createError("TypeError", `'${name.text}' was defined without a getter`);
    }
    return call(property.get, value, []);
  };

  const writePrivate = (value: JsValue, name: PrivateName, next: JsValue) => {
    const property = getPrivate(value, name);
    if (property.kind === "data" && property.isWritable && value instanceof JsObject) {
      if (!value.properties.has(name)) return;
      setProperty(value, name, { ...property, value: next });
      const field = getUnreadField(value, name.text);
      if (field !== undefined) keep(field);
      return;
    }
    if (property.kind === "data" || property.set === undefined) {
      throw createError("TypeError", `Private member '${name.text}' is not writable`);
    }
    call(property.set, value, [next]);
  };

  const addPrivate = (object: JsObject, name: PrivateName, property: Property) => {
    const known = object.properties.get(name);
    if (known !== undefined && known.kind === "data") {
      throw createError("TypeError", `Cannot initialize ${name.text} twice on the same object`);
    }
    setProperty(object, name, property);
  };

  const hooks: Hooks = {
    replaceCall: undefined,
    pending: undefined,
    runStateMethod: undefined,
    unread: undefined,
    isCallRunning: undefined,
    getClassNode: () => undefined,
    partMode: "refuse",
    isStartingSubject: false,
    argumentNames: new Set<string>(),
    skippedCause: undefined,
    isRestCounted: false,
    listChanges: () => createChanges(),
    readPackages: () => {},
    declareShared: () => {},
    assumePlain: () => {},
    isIndexed: () => false,
    noteRemoved: () => {},
    isRemoved: () => false,
    shareMember: () => {},
    isMaybeSame: () => false,
    isMaybeOfClass: () => false,
    isOutOfReach: () => false,
    isOfOtherClass: () => false,
    noteGiven: (object, type) => {
      object.givenType = type;
    },
    isMaybeHost: () => false,
    hasStartingLength: () => false,
    requireListLength: () => {},
    isRewritten: () => true,
    listDeclared: () => [],
    lostState: undefined,
    isLostByContract: false,
    listState: (): StateItems => ({ items: [], fields: [] }),
    claimedArguments: undefined,
    reopenArguments: undefined,
    listHandedReach: undefined,
    createUnknownList: undefined,
    isHeld,
    readUnknownKeys,
    createUnknownText: undefined,
    createUnknownCount: undefined,
    unknownTextLengths: new Map(),
    readUnit: undefined,
  };

  const heap = {
    node: start,
    handed: createHandedObjects({
      resolve,
      isOld,
      isBuiltin,
    }),
    results: createCalledResults(answers, { isOld, isBuiltin, resolve, loaded }, restart, postpone),
    ...hooks,
    isWritten: (object: JsObject) => listWritten(0).objects.has(object),
    mark,
    runAt,
    handle,
    isChangedByCaller,
    getStateAt,
    getDifference,
    getLabel,
    getCount: () => count,
    getFreezeCount: () => freezeCount,
    createOpaque,
    createFitting,
    createGiven,
    isOfAnyKind,
    addField,
    replaceField,
    settleLength,
    setInitialPrototype,
    requireOfAnyKind,
    readHiddenPrototype,
    isFrozenArgument: (value: Symbolic) => frozenArguments.has(value.key),
    equalsStrictly,
    isSameKey,
    copyUnknownKeys,
    getCopiedKeys,
    listAddedKeys,
    isSameMember,
    isTextBelow,
    listTextParts,
    createQuoted,
    lacksText,
    descriptions,
    describeSymbol,
    setMember,
    requireDescribed,
    isUnread,
    isUnreadField,
    splitObject,
    keepField,
    hasUnreadFields,
    requireRead,
    requireUnchanged,
    isNullish,
    getUnknown,
    readElement,
    pushElement,
    popElement,
    getBaseLength,
    normalizeBase,
    defineBase: (base: ArrayBase, equal: ArrayBase) => baseDefinitions.set(base.id, equal),
    createObject,
    createPrivateName: (text: string, owner?: ts.ClassLikeDeclaration) =>
      new PrivateName(count++, text, owner),
    hasPrivate,
    createUnknown: (type: SymbolicType) => createUnknown(unknownCount++, type),
    nameUnknown: (name: string) => `${name} ${unknownCount++}`,
    isHostTextMethod: (name: string) => {
      const prototype = getPrototype("String");
      if (isMaybeReplaced(prototype, name)) return false;
      const method = getOwn(prototype, name);
      return (
        method?.kind === "data" &&
        method.value instanceof JsObject &&
        method.value.host === Reflect.get(String.prototype, name)
      );
    },
    readHost: (name: string, pinned: number | string): JsValue => {
      if (boundary > 0 || addPinned === undefined) {
        return createUnknown(unknownCount++, typeof pinned === "string" ? "string" : "number");
      }
      addPinned(name, pinned);
      return pinned;
    },
    requireKnown,
    resolve,
    toConcrete,
    toKnownNumber,
    createPlain,
    createArray,
    createFunction,
    createError,
    createHostError,
    requireKnownLock,
    createDescriptor,
    createId: () => count++,
    createBinding: (name: string, kind: Binding["kind"]): Binding => {
      const binding: Binding = {
        id: count++,
        name,
        value: undefined,
        isInitialized: false,
        kind,
      };
      if (boundary === 0) loaded.push(binding);
      return binding;
    },
    loaded,
    channelLists: new Set<JsObject>(),
    channelFunctions: new Map<string, JsObject>(),
    useChannels: (): void => undefined,
    hasFollowedText: false,
    hasOpenEnd: (): boolean => false,
    noteOpenEnd: (): void => undefined,
    useHost: (_host: JsObject): void => undefined,
    listHosts: (): readonly JsObject[] => [],
    useHanded: (_object: JsObject): void => undefined,
    listHanded: (): readonly JsObject[] => [],
    listHosted: () => hosted,
    lendHost: (host: JsObject) => {
      lentHosts.set(host, new Set());
    },
    noteCallerRead: (): void => undefined,
    noteSkip: (): void => undefined,
    notePrivateLost: (): void => undefined,
    noteRestricted: (): void => undefined,
    isAnyPairAsked: false,
    isPairSkipped: false,
    isSkipping: false,
    listedHosts: new Set<object>(),
    channels: new Set<JsObject>(),
    isOwnSymbol: (value: Key) => {
      const added = typeof value === "symbol" ? addedSymbols.get(value) : undefined;
      if (added !== undefined && added !== callCount) {
        throw refuse("a diagnostics channel named by a symbol that an earlier call made");
      }
      return added !== undefined;
    },
    addSymbol: (symbol: symbol) => {
      if (boundary > 0) addedSymbols.set(symbol, callCount);
    },
    addStack,
    isBuiltin,
    settleBuiltins: () => {
      builtinCount = count;
    },
    bindHost,
    getHosted,
    matchHost,
    readPrivate,
    writePrivate,
    addPrivate,
    getPrototype,
    getPrototypeOf,
    requireListed: (object: JsObject) => {
      if (isMaybeExtended(object)) throw createUnread();
    },
    refuse,
    refuseValue,
    isObject,
    nest,
    listPlaces,
    touch,
    noteChange,
    setProperty,
    call,
    construct,
    readDescriptor,
    getOwn,
    getTrap,
    findOwn,
    isPresent,
    getKeys,
    hasUnknownHostKeys,
    isHidden: (object: JsObject, key: Key) => isUndeclared(object, key, getOwn(object, key)),
    hasAddedToHosts: () => addedToHosts.size > 0,
    isInterrupted: () => interruption !== undefined,
    isInterruptedSince: (position: number) =>
      interruption !== undefined && interruption.position > position,
    isHostUnread: () => {
      heap.readPackages(ANY_KEY);
      return (
        interruption !== undefined &&
        (interruption.hasOpened ||
          interruption.changes.builtins.size > 0 ||
          interruption.changes.named.size > 0 ||
          interruption.reach?.isHostReached !== false)
      );
    },
    createSkipped,
    keepNatural: (value: JsValue) => {
      if (value instanceof Symbolic) naturals.add(getIdentity(value));
    },
    isNatural: (value: JsValue) => value instanceof Symbolic && naturals.has(getIdentity(value)),
    createDescribed,
    isFromSkipped: (value: Stored) => fromSkipped.has(value),
    listSkipped: () => interruption?.skipped ?? [],
    isRunningUnread: () =>
      hasSkipped() ||
      heap.isLostByContract ||
      (interruption !== undefined &&
        (heap.lostState ?? interruption.cause ?? lostCellCause) === undefined),
    keep,
    isStateLost: () => heap.lostState !== undefined || lost !== undefined || hasSkipped(),
    hasSkippedState: () => heap.lostState !== undefined || hasSkipped(),
    lose,
    loseBuiltins,
    getChangedKeys: listChangedKeys,
    countLost: () =>
      heap.handed.count() +
      countLostKeys() +
      (hasLostModules ? 1 : 0) +
      (lost === undefined
        ? 0
        : lost.items.size +
          [...lost.fields.values()].reduce((sum, names) => sum + names.size, 0) +
          lost.reached.size +
          lost.direct.size +
          lost.named.size +
          (lost.isMakingWriters ? 1 : 0) +
          (lost.isHostReached ? 1 : 0) +
          (lost.isHandingOver ? 1 : 0) +
          (lost.isHostHolding ? 1 : 0) +
          (lost.isHoldingBuiltins ? 1 : 0) +
          (lost.isMovingObjects ? 1 : 0)),
    skip,
    getReach: () => interruption?.reach,
    isLent: () => isLent,
    listOutside,
    useInherited,
    isInheritedUsed: () => isInheritedUsed,
    isIntrinsic: (object: JsObject) => intrinsics.has(object),
    isEveryObjectShared: () =>
      hasWrittenBuiltins || (interruption !== undefined && interruption.reach === undefined),
    hasSubscribed: () => hasSubscribed,
    createUnread,
    convertUnknown,
    runCallerCode,
    changeArguments,
    isPossibleProxy,
    runHiddenCode,
    share: () => {
      isShared = true;
      isLent = true;
    },
    runCall: <Result>(run: () => Result): Result => {
      isShared = false;
      isLent = false;
      hasShown = false;
      isInheritedUsed = false;
      callCount++;
      runSkippedActions();
      try {
        return run();
      } finally {
        interruption = undefined;
      }
    },
    getObject,
    get,
    getWithReceiver,
    has,
    set,
    trySet,
    define,
    defineHidden,
    remove,
    frozen,
    written,
    isLocked,
    isFrozen,
    freeze,
    seal,
    isNegativeZero,
    equals,
    test,
    readTypeName,
    testFunction,
    askList,
    testInstance,
    testPrototypes,
    testObject,
    toUnderlying,
    readTruth,
    isOld,
    listRecord,
    findEntry,
    joinTexts,
    toPrimitive,
    testBigInts,
    createBigInt,
    settleNumber,
    toText,
    getText,
    createText,
    followText,
    noteFollowable,
    isText,
    toKey,
    setBinding,
    settle: () => {
      boundary = count;
      unknownBoundary = unknownCount;
      bindings = new Map();
      objects = new Map();
    },
    getEveryChange: (): Changes => ({ bindings, objects }),
    getChanges: (): Changes =>
      lost === undefined && lentHosts.size === 0
        ? { bindings, objects }
        : {
            bindings: new Map([...bindings].filter((entry) => !isLost(entry[0]))),
            objects: new Map(
              [...objects].filter((entry) => !isLost(entry[0]) && !lentHosts.has(entry[0])),
            ),
          },
    isLostField: (object: JsObject, key: MemberKey) =>
      typeof key !== "symbol" && lost?.fields.get(object)?.has(getKeyText(key) ?? "") === true,
    hasLostFields: (object: JsObject) => lost?.fields.has(object) === true,
    loseObject: (object: JsObject) => {
      if (lost !== undefined) lose({ ...lost, items: new Set([object]) });
    },
    loseCell: (cell: LostCell, cause: TlaTypeScriptError) => {
      lostCellCause ??= new TlaUnknownValueError(cause.message);
      const name = cell.kind === "property" ? getKeyText(cell.key) : undefined;
      lose(
        cell.kind === "property" && name !== undefined
          ? {
              ...createReach(),
              fields: new Map([[cell.object, new Map([[name, { object: cell.object, name }]])]]),
            }
          : {
              ...createReach(),
              items: new Set([cell.kind === "binding" ? cell.binding : cell.object]),
            },
      );
    },
    listLostChanges: () => [...bindings.keys()].filter(isLost),
    listMoved: () =>
      [
        ...[...bindings.keys()].filter(isLost).map((binding) => binding.value),
        ...[...objects.keys()].flatMap(listLostParts),
      ]
        .map(resolve)
        .filter((value) => value instanceof JsObject),
    restore: () => {
      unknownCount = unknownBoundary;
      for (const [binding, value] of bindings) binding.value = value;
      for (const [object, state] of objects) {
        writeState(object, state);
      }
      epochs = [];
      fromSkipped.clear();
      typesOfSkipped.clear();
      hiddenValues.clear();
      argumentsOfAnyKind.clear();
      givenValues.clear();
      objectsOfTests.clear();
      objectsOfArguments.clear();
      frozenArguments.clear();
      naturals.clear();
      primitivesOfSkipped.clear();
      endsOfTexts.clear();
      joinedTexts.clear();
      quotedTexts.clear();
      numericTexts.clear();
      literalsOfTexts.clear();
      settledKeys.clear();
      indexKeys.clear();
      frozenSince.clear();
      heap.handed.reset();
      heap.results.reset();
      keysOfCallers.clear();
      argumentsOfKeys.clear();
      lentHosts.clear();
      visits = [];
      handling = { start: 0, isEscaped: true, split: undefined };
      labels = new Map();
      possible = new Map();
      primitivesOfObjects = new Map();
      baseDefinitions = new Map();
      bindings = new Map();
      objects = new Map();
    },
  };
  return heap;
};
