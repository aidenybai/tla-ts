import type ts from "@typescript/typescript6";
import type { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { createNames } from "../names";
import { formatProofString } from "../proof-domains";
import { atom, FALSE, getNumber, simple, TRUE, type Value } from "../proof-values";
import { isTlaString } from "../spec/units";
import { getEquality, getRelation } from "./arithmetic";
import type { Heap } from "./heap";
import type { createSnapshots } from "./snapshots";
import {
  Choice,
  isMaybeObject,
  isPrimitive,
  getTypeName,
  isSame,
  isUnknown,
  JsObject,
  Symbolic,
  type Binding,
  type Member,
  type Stored,
  isOpaque,
  type FormulaType,
  type SymbolicType,
} from "./values";

interface PrimitiveShape {
  kind: "primitive";
  type: FormulaType;
}

interface ConstantShape {
  kind: "constant";
  value: Exclude<Stored, Choice>;
}

interface ChoiceShape {
  kind: "choice";
  members: readonly Member[];
  isNumbered: boolean;
}

interface RecordShape {
  kind: "record";
  /** Whether the object is frozen in every state. */
  isFrozen: boolean;
  /** The declared type of the caller's object that the place may hold. */
  givenType: ts.Type | undefined;
  fields: readonly { name: string; shape: Shape }[];
}

interface UnknownShape {
  kind: "unknown";
  type: SymbolicType;
  constants: readonly Exclude<Stored, Choice>[];
}

/** What a place of the state holds in every state. */
export type Shape = UnknownShape | PrimitiveShape | ConstantShape | ChoiceShape | RecordShape;

/** What a part of the state belongs to, which outlives the proof's names. */
export interface Origin {
  owner: object;
  path: string;
}

/** The parts of the state whose every value the proof lists. */
export interface Listing {
  isListed: (origin: Origin) => boolean;
  /** Starts the proof again with a part listed. */
  list: (origin: Origin) => never;
  /** Keeps which part a term of the proof reads. */
  addTerm: (term: string, origin: Origin) => void;
  addRecord: (term: string, origin: Origin) => void;
}

const MOST_MEMBERS = 200;

const MOST_GROWING_TEXT = 500_000;

const MOST_GROWTHS = 8;

/** Thrown where the parts of the state take too many values when the proof lists each on its own. */
export class Overflow {
  readonly error: TlaTypeScriptError;
  constructor(error: TlaTypeScriptError) {
    this.error = error;
  }
}

const UNROUNDED =
  "a quotient in the state, which may not be an integer: round it with Math.trunc or Math.floor";

const DOMAINS = { number: "Int", boolean: "BOOLEAN", string: "STRING" } satisfies Record<
  FormulaType,
  string
>;

const isFieldName = (name: string) => createNames(new Set()).getFresh(name) === name;

/** Whether the proof needs no variable for a shape's place. */
export const isConstantShape = (shape: Shape): boolean =>
  shape.kind === "constant" ||
  shape.kind === "unknown" ||
  (shape.kind === "choice" && shape.members.length === 1) ||
  (shape.kind === "record" && shape.fields.every((field) => isConstantShape(field.shape)));

/** Whether a place that starts with a primitive may hold an object in a later state. */
export const isMaybeObjectShape = (shape: Shape) =>
  shape.kind === "choice"
    ? shape.members.some((member) => isMaybeObject(member.value))
    : shape.kind === "unknown" && (shape.type === "opaque" || shape.constants.some(isMaybeObject));

const getKeptFields = (shape: RecordShape) =>
  shape.fields.filter((field) => !isConstantShape(field.shape));

export const countShapeMembers = (shape: Shape): number =>
  shape.kind === "choice"
    ? shape.members.length
    : shape.kind === "record"
      ? shape.fields.reduce((count, field) => count + countShapeMembers(field.shape), 0)
      : 0;

const hasChoice = (shape: Shape): boolean =>
  shape.kind === "choice" ||
  (shape.kind === "record" && shape.fields.some((field) => hasChoice(field.shape)));

export interface Scalar {
  term: string;
  keys: readonly string[];
}

/** Lists the parts of a shape whose value TLA+ writes as the program does. */
export const listScalars = (shape: Shape, term: string, keys: readonly string[] = []): Scalar[] => {
  if (shape.kind === "record") {
    return shape.fields.flatMap((field) =>
      listScalars(field.shape, `${term}.${field.name}`, [...keys, field.name]),
    );
  }
  const isScalar =
    shape.kind === "primitive" ||
    (shape.kind === "choice" &&
      getCodes(shape).every((code, index) => code === shape.members[index].value));
  return isScalar ? [{ term, keys }] : [];
};

const getField = (origin: Origin, name: string): Origin => ({
  owner: origin.owner,
  path: `${origin.path}.${name}`,
});

const joinMembers = (left: readonly Member[], right: readonly Member[]) => {
  const known = new Set(left.map((member) => member.text));
  return [...left, ...right.filter((member) => !known.has(member.text))];
};

const isGrowing = (members: readonly Member[]) => {
  const sizes = members.slice(-MOST_GROWTHS).map((member) => member.text.length);
  return (
    sizes.length === MOST_GROWTHS &&
    sizes[MOST_GROWTHS - 1] > MOST_GROWING_TEXT &&
    sizes.every((size, index) => index === 0 || size > sizes[index - 1] * 1.2)
  );
};

const encodeText = (text: string) =>
  text.replace(/[^\x20-\x7e]|["%\\]/g, (character) => `%${character.charCodeAt(0).toString(16)}.`);

const getCodes = (shape: ChoiceShape): (string | number)[] => {
  const members = shape.members;
  if (shape.isNumbered) return [...members.keys()];
  const values = members.map((member) => member.value);
  if (values.every((value) => typeof value === "string" && isTlaString(value))) {
    return values.map(String);
  }
  return values.every((value) => Number.isInteger(value) && !Object.is(value, -0))
    ? values.map(Number)
    : members.map((member) => encodeText(member.text));
};

/** The objects that a step leaves in the state, by whether a later step may write into them in place. */
export interface Held {
  whole: (JsObject | Binding)[];
  records: JsObject[];
}

export const createShapes = (
  heap: Heap,
  snapshots: ReturnType<typeof createSnapshots>,
  listing: Listing,
) => {
  const copied = new Set<JsObject>();

  const isPlain = (value: JsObject) =>
    value.className === "Object" && value.prototype === heap.getPrototype("Object");

  const isRecord = (object: JsObject) =>
    isPlain(object) &&
    (object.unknownKeys === undefined || object.unknownKeys.givenType !== undefined) &&
    object.properties.size > 0 &&
    [...object.properties].every(
      (entry) =>
        typeof entry[0] === "string" &&
        isFieldName(entry[0]) &&
        entry[1].kind === "data" &&
        entry[1].isEnumerable,
    );

  const getRecord = (object: JsObject, origin: Origin): RecordShape => {
    if (!isRecord(object)) return listing.list(origin);
    if (heap.isOld(object)) copied.add(object);
    return {
      kind: "record",
      isFrozen: heap.isLocked(object),
      givenType: object.givenType ?? object.unknownKeys?.givenType,
      fields: [...object.properties].map((entry) => ({
        name: String(entry[0]),
        shape:
          entry[1].kind === "data"
            ? getShape(entry[1].value, getField(origin, String(entry[0])))
            : { kind: "constant", value: undefined },
      })),
    };
  };

  const settle = (stored: Stored, origin: Origin): Stored => {
    const value = heap.resolve(stored);
    if (listing.isListed(origin)) {
      const member = snapshots.copyValue(value);
      return stored instanceof Choice && stored.member?.text === member.text
        ? stored
        : createKnownChoice(member);
    }
    if (value instanceof Symbolic || isPrimitive(value) || isUnknown(value)) return value;
    if (!(value instanceof JsObject)) return heap.toConcrete(value, UNROUNDED);
    if (heap.isOld(value) || value.host !== undefined) return value;
    if (!isRecord(value)) return listing.list(origin);
    const settled = [...value.properties].map((entry) => ({
      key: entry[0],
      property: entry[1],
      value:
        entry[1].kind === "data"
          ? settle(entry[1].value, getField(origin, String(entry[0])))
          : undefined,
    }));
    if (
      settled.every(
        (part) => part.property.kind === "data" && isSame(part.property.value, part.value),
      )
    ) {
      return value;
    }
    const copy = heap.createObject("Object", value.prototype);
    for (const part of settled) {
      heap.setMember(
        copy,
        part.key,
        part.property.kind === "data" ? { ...part.property, value: part.value } : part.property,
      );
    }
    copy.isExtensible = value.isExtensible;
    copy.givenType = value.givenType ?? value.unknownKeys?.givenType;
    return copy;
  };

  const listHeld = (stored: Stored, origin: Origin, held: Held) => {
    if (stored instanceof Choice || listing.isListed(origin)) {
      if (!(stored instanceof Choice) || stored.member !== undefined) {
        held.whole.push(...snapshots.listObjects(stored));
      }
      return;
    }
    if (!(stored instanceof JsObject) || heap.isOld(stored) || stored.host !== undefined) return;
    held.records.push(stored);
    const start = held.whole.length;
    for (const [key, property] of stored.properties) {
      if (property.kind === "data") {
        listHeld(property.value, getField(origin, String(key)), held);
      }
    }
    const parts = held.whole.slice(start);
    if (new Set(parts).size < parts.length) listing.list(origin);
  };

  const createKnownChoice = (member: Member) => {
    const choice = new Choice(() => member);
    choice.member = member;
    return choice;
  };

  const getShape = (stored: Stored, origin: Origin): Shape => {
    if (stored instanceof Choice) {
      return { kind: "choice", members: [getPresent(stored.member)], isNumbered: false };
    }
    if (listing.isListed(origin)) {
      return { kind: "choice", members: [snapshots.copyValue(stored)], isNumbered: false };
    }
    if (!(stored instanceof JsObject) && isUnknown(stored)) {
      return {
        kind: "unknown",
        type: stored instanceof Symbolic ? stored.type : "number",
        constants: [],
      };
    }
    if (
      isOpaque(stored) ||
      (stored instanceof JsObject &&
        (stored.base !== undefined || (stored.opened !== undefined && stored.term === undefined)))
    ) {
      throw heap.refuse("a write into the state of a value that only its type describes");
    }
    if (stored instanceof Symbolic && stored.type !== "opaque") {
      return { kind: "primitive", type: stored.type };
    }
    return stored instanceof JsObject && !heap.isOld(stored)
      ? getRecord(stored, origin)
      : { kind: "constant", value: stored };
  };

  const widen = (shape: Shape, origin: Origin): Shape => {
    if (shape.kind !== "constant") return shape;
    const value = shape.value;
    if (value instanceof JsObject) return getRecord(value, origin);
    if (typeof value === "boolean" || (typeof value === "string" && isTlaString(value))) {
      return { kind: "primitive", type: typeof value === "string" ? "string" : "boolean" };
    }
    return typeof value === "number" && Number.isInteger(value)
      ? { kind: "primitive", type: "number" }
      : listing.list(origin);
  };

  const joinUnknown = (unknown: UnknownShape, other: Shape): UnknownShape => {
    if (other.kind === "constant" && getTypeName(other.value) !== unknown.type) {
      return unknown.constants.some((constant) => isSame(constant, other.value))
        ? unknown
        : { ...unknown, constants: [...unknown.constants, other.value] };
    }
    if (other.kind === "unknown" && other.type === unknown.type) {
      return other.constants.reduce<UnknownShape>(
        (joined, value) => joinUnknown(joined, { kind: "constant", value }),
        unknown,
      );
    }
    if (other.kind === "constant" || (other.kind === "primitive" && other.type === unknown.type)) {
      return unknown;
    }
    throw heap.refuse("a place of the state that holds a time, a random value or something else");
  };

  const createOverflow = () =>
    new Overflow(
      heap.refuse(
        `a place of the state that takes more than ${MOST_MEMBERS} values, each of which the program's code needs`,
      ),
    );

  const join = (left: Shape, right: Shape, origin: Origin): Shape => {
    if (left.kind === "constant" && right.kind === "constant" && isSame(left.value, right.value)) {
      return left;
    }
    if (left.kind === "choice" && right.kind === "choice") {
      const members = joinMembers(left.members, right.members);
      if (members.length > MOST_MEMBERS) {
        throw createOverflow();
      }
      if (isGrowing(members)) {
        throw new Overflow(
          heap.refuse(
            "a place of the state whose values keep growing, such as a list that doubles",
          ),
        );
      }
      return { ...left, members };
    }
    if (left.kind === "unknown") return joinUnknown(left, right);
    if (right.kind === "unknown") return joinUnknown(right, left);
    const first = widen(left, origin);
    const second = widen(right, origin);
    if (first.kind === "primitive" && second.kind === "primitive" && first.type === second.type) {
      return first;
    }
    if (
      first.kind !== "record" ||
      second.kind !== "record" ||
      first.fields.map((field) => field.name).join() !==
        second.fields.map((field) => field.name).join()
    ) {
      return listing.list(origin);
    }
    return {
      kind: "record",
      isFrozen: first.isFrozen && second.isFrozen,
      givenType: first.givenType ?? second.givenType,
      fields: first.fields.map((field, index) => ({
        name: field.name,
        shape: join(field.shape, second.fields[index].shape, getField(origin, field.name)),
      })),
    };
  };

  const pickNumbered = (members: readonly Member[], term: string): Member => {
    const symbolic = new Symbolic("number", simple(term));
    let first = 0;
    let last = members.length - 1;
    while (first < last) {
      const middle = (first + last) >> 1;
      if (heap.test(getRelation("<=", symbolic, middle, heap.node))) last = middle;
      else first = middle + 1;
    }
    return snapshots.copyValue(members[first].value);
  };

  const pick = (shape: ChoiceShape, term: string): Member => {
    const members = shape.members;
    if (shape.isNumbered) return pickNumbered(members, term);
    const codes = getCodes(shape);
    const type = typeof codes[0] === "number" ? "number" : "string";
    const symbolic = new Symbolic(type, simple(term));
    const index = codes.findIndex(
      (code, position) =>
        position === codes.length - 1 || heap.test(getEquality(symbolic, code, heap.node)),
    );
    return snapshots.copyValue(members[index].value);
  };

  const createChoice = (shape: ChoiceShape, term: string) => new Choice(() => pick(shape, term));

  const isKept = (choice: Choice) =>
    choice.member === undefined ||
    snapshots.copyValue(choice.member.value).text === choice.member.text;

  const open = (shape: Shape, term: string, origin: Origin, choices: Choice[]): Stored => {
    if (shape.kind === "constant") return shape.value;
    if (shape.kind === "unknown") {
      const held = shape.constants.findIndex(() => heap.test(heap.createUnknown("boolean")));
      return held === -1 ? heap.createUnknown(shape.type) : shape.constants[held];
    }
    if (shape.kind === "choice") {
      const choice = createChoice(shape, term);
      choices.push(choice);
      return choice;
    }
    if (shape.kind === "primitive") {
      listing.addTerm(term, origin);
      return new Symbolic(shape.type, simple(term));
    }
    const object = heap.createPlain(
      shape.fields.map((field) => [
        field.name,
        open(field.shape, `${term}.${field.name}`, getField(origin, field.name), choices),
      ]),
    );
    if (shape.isFrozen) heap.freeze(object);
    object.term = term;
    if (shape.givenType !== undefined) heap.noteGiven(object, shape.givenType);
    listing.addRecord(term, origin);
    return object;
  };

  const isCovering = (left: Shape, right: Shape): boolean =>
    left.kind === "constant"
      ? right.kind === "constant" && isSame(left.value, right.value)
      : left.kind === "unknown"
        ? right.kind === "unknown" &&
          left.type === right.type &&
          left.constants.length === right.constants.length
        : left.kind === "primitive"
          ? right.kind === "primitive" && left.type === right.type
          : left.kind === "choice"
            ? right.kind === "choice" &&
              joinMembers(left.members, right.members).length === left.members.length
            : right.kind === "record" &&
              (right.isFrozen || !left.isFrozen) &&
              (left.givenType !== undefined || right.givenType === undefined) &&
              left.fields.length === right.fields.length &&
              left.fields.every(
                (field, index) =>
                  field.name === right.fields[index].name &&
                  isCovering(field.shape, right.fields[index].shape),
              );

  const formatCode = (code: string | number) =>
    typeof code === "number" ? getNumber(BigInt(code)) : simple(formatProofString(code, heap.node));

  const getTerm = (shape: Shape, value: Stored, term: string, origin: Origin): Value => {
    if (shape.kind === "choice") {
      const member = value instanceof Choice ? value.member : snapshots.copyValue(value);
      const index = shape.members.findIndex((inner) => inner.text === member?.text);
      return formatCode(getPresent(getCodes(shape)[index]));
    }
    if (value instanceof Symbolic) return value.value;
    if (typeof value === "number") return getNumber(BigInt(value));
    if (typeof value === "boolean") return value ? TRUE : FALSE;
    if (typeof value === "string") return simple(formatProofString(value, heap.node));
    if (shape.kind !== "record" || !(value instanceof JsObject)) {
      throw heap.refuse("a value of the state");
    }
    if (
      value.term !== undefined &&
      (value.term === term || !hasChoice(shape)) &&
      isCovering(shape, getShape(value, origin))
    ) {
      return simple(value.term);
    }
    const fields = getKeptFields(shape).map((field) => {
      const property = getPresent(value.properties.get(field.name));
      const part = property.kind === "data" ? property.value : undefined;
      return `${field.name} |-> ${getTerm(field.shape, part, `${term}.${field.name}`, getField(origin, field.name)).text}`;
    });
    return atom(`[${fields.join(", ")}]`);
  };

  const getDomain = (shape: Shape): string => {
    if (shape.kind === "primitive") return DOMAINS[shape.type];
    if (shape.kind === "choice") {
      if (shape.isNumbered) return `0..${shape.members.length - 1}`;
      return `{${getCodes(shape)
        .map((code) => formatCode(code).text)
        .join(", ")}}`;
    }
    if (shape.kind === "constant" || shape.kind === "unknown")
      throw heap.refuse("a value that every state shares");
    return `[${getKeptFields(shape)
      .map((field) => `${field.name}: ${getDomain(field.shape)}`)
      .join(", ")}]`;
  };

  return {
    listHeld,
    copied,
    createKnownChoice,
    settle,
    getShape,
    createOverflow,
    join,
    open,
    createChoice,
    isKept,
    getTerm,
    getDomain,
    isCovering,
  };
};
