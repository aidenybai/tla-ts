import { TlaError } from "./errors";
import { makeRecord } from "./js-tla-canonical";
import {
  applyFunction,
  CanonicalPage,
  createModelValue,
  createSortedFunction,
  createSortedSet,
  type FunctionValue,
  getDomain,
  getDomainInterval,
  getDomainOfInterval,
  isLazyValueExpanded,
  type LazyFunctionValue,
  setFunctionClass,
  type Value,
} from "./values";

// Writes states as words that another thread reads back as the same values: each set's and
// function's flags, hash, fingerprint and written order as they are, each canonical page with its
// tables and the records it has made, and an object that a state holds twice as one object. A
// state's objects are numbered in the order it first holds them, and a state written against a
// base, the numbered objects of another state, writes each object of the base as its number, so
// that a reader that holds its own base, the same state's objects by the same numbers, shares them
// with the state it reads as the writer's state shares them with the writer's base.
const FALSE_TAG = 0;
const TRUE_TAG = 1;
const INTEGER_TAG = 2;
const STRING_TAG = 3;
const MODEL_VALUE_TAG = 4;
const SET_TAG = 5;
const FUNCTION_TAG = 6;
const INTERVAL_FUNCTION_TAG = 7;
const LAZY_FUNCTION_TAG = 8;
const PAGE_TAG = 9;
const REFERENCE_TAG = 10;
const BASE_TAG = 11;
const INTERVAL_TAG = 12;
const UNDEFINED_TAG = 13;
const LIST_TAG = 14;

const FUNCTION_CLASSES: FunctionValue["functionClass"][] = [undefined, "tuple", "record"];

// The fields of a set and of a function, which a value made by spreading one holds as its own.
const SET_FIELD_COUNT = 6;
const FUNCTION_FIELD_COUNT = 8;

// The slot of an object being read, which the object takes once it's made.
const PENDING = {};

export interface EncodedStates {
  words: Int32Array;
  strings: string[];
  count: number;
}

interface StateEncoder {
  // Writes a state, against base, the numbers of another state's objects, if given.
  encode: (state: Value[], base?: ReadonlyMap<object, number>) => boolean;
  // The objects of the state that encode last wrote, by their numbers.
  getObjects: () => object[];
  finish: () => EncodedStates;
}

const isPlain = (value: object) => Object.getPrototypeOf(value) === Object.prototype;

export const createStateEncoder = (): StateEncoder => {
  let words = new Int32Array(1024);
  let length = 0;
  let count = 0;
  const strings: string[] = [];
  const stringIndexes = new Map<string, number>();
  let objects = new Map<object, number>();
  let base: ReadonlyMap<object, number> | undefined;
  const pushWord = (word: number) => {
    if (length === words.length) {
      const grown = new Int32Array(words.length * 2);
      grown.set(words);
      words = grown;
    }
    words[length++] = word;
  };
  const pushString = (value: string) => {
    const known = stringIndexes.get(value);
    if (known !== undefined) return pushWord(known);
    stringIndexes.set(value, strings.length);
    pushWord(strings.length);
    strings.push(value);
  };
  // Writes an object as its number in the base or in the state, or else numbers it and writes it.
  const pushObject = (object: object, write: () => boolean) => {
    const based = base?.get(object);
    if (based !== undefined) {
      pushWord(BASE_TAG);
      pushWord(based);
      return true;
    }
    const known = objects.get(object);
    if (known !== undefined) {
      pushWord(REFERENCE_TAG);
      pushWord(known);
      return true;
    }
    objects.set(object, objects.size);
    return write();
  };
  const pushList = <Item>(list: ArrayLike<Item>, pushItem: (item: Item) => boolean) =>
    pushObject(list, () => {
      pushWord(LIST_TAG);
      pushWord(list.length);
      for (let index = 0; index < list.length; index++) {
        if (!pushItem(list[index])) return false;
      }
      return true;
    });
  const pushInt = (int: number) => {
    pushWord(int);
    return true;
  };
  const pushInts = (ints: ArrayLike<number> | undefined) => {
    if (ints !== undefined) return pushList(ints, pushInt);
    pushWord(UNDEFINED_TAG);
    return true;
  };
  const pushHeader = (flags: number, hash: number, fingerprint: number) => {
    pushWord(flags);
    pushWord(hash);
    pushWord(fingerprint);
  };
  const encodeValues = (values: readonly Value[]) => {
    for (let index = 0; index < values.length; index++) {
      if (!encodeValue(values[index])) return false;
    }
    return true;
  };
  const encodeKeys = (keys: Value[] | undefined) => {
    if (keys === undefined) {
      pushWord(-1);
      return true;
    }
    pushWord(keys.length);
    return encodeValues(keys);
  };
  const encodeValue = (value: Value): boolean => {
    if (typeof value === "boolean") {
      pushWord(value ? TRUE_TAG : FALSE_TAG);
      return true;
    }
    if (typeof value === "number") {
      if ((value | 0) !== value) return false;
      pushWord(INTEGER_TAG);
      pushWord(value);
      return true;
    }
    if (typeof value === "string") {
      pushWord(STRING_TAG);
      pushString(value);
      return true;
    }
    if (value.kind === "ModelValue") {
      pushWord(MODEL_VALUE_TAG);
      pushString(value.name);
      return true;
    }
    if (value.kind === "Interval") {
      pushWord(INTERVAL_TAG);
      pushWord(value.low);
      pushWord(value.high);
      return true;
    }
    if (value.kind === "Set") {
      if (isPlain(value) && Object.keys(value).length !== SET_FIELD_COUNT) return false;
      return pushObject(value, () => {
        pushWord(SET_TAG);
        pushHeader(value.flags, value.hash, value.fingerprint);
        pushWord(value.elements.length);
        return encodeValues(value.elements) && encodeKeys(value.writtenElements);
      });
    }
    if (value instanceof CanonicalPage) return pushObject(value, () => encodePage(value));
    if (value.kind === "Function") {
      if (isPlain(value) && Object.keys(value).length !== FUNCTION_FIELD_COUNT) return false;
      return pushObject(value, () => encodeFunction(value));
    }
    const enumerated = value.kind === "LazyFunction" ? value.enumerated : undefined;
    if (
      value.kind !== "LazyFunction" ||
      enumerated === undefined ||
      value.isApplicationObserved ||
      (value.source !== undefined && !isLazyValueExpanded())
    ) {
      return false;
    }
    return pushObject(value, () => {
      const lengths = value.boundTupleLengths;
      pushWord(LAZY_FUNCTION_TAG);
      pushWord(value.flags ?? 0);
      pushWord(lengths === undefined ? -1 : lengths.length);
      if (lengths !== undefined) {
        for (let index = 0; index < lengths.length; index++) pushWord(lengths[index] ?? -1);
      }
      return encodeFunction(enumerated);
    });
  };
  const encodeFunction = (value: FunctionValue) => {
    const interval = getDomainInterval(value.domain);
    pushWord(interval === undefined ? FUNCTION_TAG : INTERVAL_FUNCTION_TAG);
    pushWord(FUNCTION_CLASSES.indexOf(value.functionClass));
    pushHeader(value.flags, value.hash, value.fingerprint);
    pushWord(value.range.length);
    if (interval !== undefined) {
      pushWord(interval.low);
      pushWord(interval.high);
    }
    if (interval === undefined && !encodeValues(value.domain)) return false;
    return encodeValues(value.range) && encodeKeys(value.writtenKeys);
  };
  // The pages made from a page hold its tables as the same objects. Its records are made as they're
  // read, and a slot without one yet is written as such.
  const encodePage = (page: CanonicalPage) => {
    if (page.makeRecord !== makeRecord || page.writtenKeys !== undefined) return false;
    pushWord(PAGE_TAG);
    pushWord(FUNCTION_CLASSES.indexOf(page.functionClass));
    pushHeader(page.flags, page.hash, page.fingerprint);
    pushWord(page.made === undefined ? 0 : 1);
    return (
      pushInts(page.edges) &&
      pushInts(page.hashes) &&
      pushInts(page.writtenSlots) &&
      pushList(page.locations, pushInts) &&
      pushList(page.plans, pushInts) &&
      pushList(page.sources, encodeValue) &&
      pushList(page.records, (record) => {
        if (record !== undefined) return encodeValue(record);
        pushWord(UNDEFINED_TAG);
        return true;
      })
    );
  };
  return {
    encode: (state, stateBase) => {
      const start = length;
      objects = new Map();
      base = stateBase;
      for (let index = 0; index < state.length; index++) {
        if (!encodeValue(state[index])) {
          length = start;
          return false;
        }
      }
      count++;
      return true;
    },
    getObjects: () => [...objects.keys()],
    finish: () => ({ words: words.slice(0, length), strings, count }),
  };
};

// Reads the states that createStateEncoder wrote, against base where they were written against
// one, and adds each state's objects, by their numbers, to objectLists.
export const createStateDecoder =
  (width: number) =>
  (
    encoded: EncodedStates,
    base: readonly object[] = [],
    objectLists: object[][] = [],
  ): Value[][] => {
    const words = encoded.words;
    const strings = encoded.strings;
    let cursor = 0;
    let objects: object[] = [];
    // Reads an object written as its number, or else numbers the object that read makes, before
    // read reads what it holds, as the writer numbered it.
    const readObject = <Read extends object>(
      read: (keep: <Made extends Read>(made: Made) => Made) => Read,
    ): Read => {
      const tag = words[cursor];
      if (tag === BASE_TAG || tag === REFERENCE_TAG) {
        const object = tag === BASE_TAG ? base[words[cursor + 1]] : objects[words[cursor + 1]];
        cursor += 2;
        if (object === undefined) {
          throw new TlaError("A state written against a base was read without it.");
        }
        // HACK: the writer numbered an object of the kind it writes in this place.
        return object as Read;
      }
      const slot = objects.push(PENDING) - 1;
      return read((made) => {
        objects[slot] = made;
        return made;
      });
    };
    const readList = <Item>(readItem: () => Item): Item[] =>
      readObject<Item[]>((keep) => {
        const length = words[cursor + 1];
        cursor += 2;
        const list: Item[] = keep([]);
        for (let index = 0; index < length; index++) list.push(readItem());
        return list;
      });
    const readInts = () => {
      if (words[cursor] === UNDEFINED_TAG) {
        cursor++;
        return undefined;
      }
      return readObject<Int32Array>((keep) => {
        const length = words[cursor + 1];
        cursor += 2 + length;
        return keep(words.slice(cursor - length, cursor));
      });
    };
    const readNumbers = () => {
      if (words[cursor] === UNDEFINED_TAG) {
        cursor++;
        return undefined;
      }
      return readObject<number[]>((keep) => {
        const length = words[cursor + 1];
        cursor += 2 + length;
        return keep(Array.from(words.subarray(cursor - length, cursor)));
      });
    };
    // Lists that the reader pushes to, which V8 keeps packed, as the writer's lists are, where a
    // list made at its length would hold holes that every read of it then checks for.
    const decodeValues = (length: number) => {
      const values: Value[] = [];
      for (let index = 0; index < length; index++) values.push(decodeValue());
      return values;
    };
    const decodeKeys = () => {
      const length = words[cursor++];
      return length === -1 ? undefined : decodeValues(length);
    };
    const decodeFunction = (tag: number) => {
      const functionClass = FUNCTION_CLASSES[words[cursor++]];
      const flags = words[cursor++];
      const hash = words[cursor++];
      const fingerprint = words[cursor++];
      const length = words[cursor++];
      const domain =
        tag === INTERVAL_FUNCTION_TAG
          ? getDomainOfInterval({ kind: "Interval", low: words[cursor++], high: words[cursor++] })
          : decodeValues(length);
      const value = setFunctionClass(
        createSortedFunction(domain, decodeValues(length)),
        functionClass,
      );
      value.flags = flags;
      value.hash = hash;
      value.fingerprint = fingerprint;
      value.writtenKeys = decodeKeys();
      return value;
    };
    const decodePage = () => {
      const functionClass = FUNCTION_CLASSES[words[cursor++]];
      const flags = words[cursor++];
      const hash = words[cursor++];
      const fingerprint = words[cursor++];
      const isMade = words[cursor++] === 1;
      const edges = readInts() ?? new Int32Array(0);
      const hashes = readInts() ?? new Int32Array(0);
      const writtenSlots = readInts();
      const locations = readList(readNumbers);
      const plans = readList(readInts);
      const sources = readList(decodeValue);
      const records = readList(() => {
        if (words[cursor] !== UNDEFINED_TAG) return decodeValue();
        cursor++;
        return undefined;
      });
      const page = new CanonicalPage(
        edges,
        locations,
        plans,
        sources,
        records,
        hashes,
        hash,
        makeRecord,
        writtenSlots,
      );
      page.functionClass = functionClass;
      page.flags = flags;
      page.fingerprint = fingerprint;
      // A page that has made its records reads its range from them.
      if (isMade) page.made = page.range;
      return page;
    };
    const decodeObject = (tag: number) =>
      readObject<Exclude<Value, boolean | number | string>>((keep) => {
        cursor++;
        if (tag === SET_TAG) {
          const set = keep(createSortedSet([]));
          set.flags = words[cursor++];
          set.hash = words[cursor++];
          set.fingerprint = words[cursor++];
          set.elements = decodeValues(words[cursor++]);
          set.writtenElements = decodeKeys();
          return set;
        }
        if (tag === PAGE_TAG) return keep(decodePage());
        if (tag !== LAZY_FUNCTION_TAG) return keep(decodeFunction(tag));
        const flags = words[cursor++];
        const count = words[cursor++];
        const boundTupleLengths =
          count === -1
            ? undefined
            : Array.from({ length: count }, () => {
                const length = words[cursor++];
                return length === -1 ? undefined : length;
              });
        const enumerated = decodeFunction(words[cursor++]);
        const lazy: LazyFunctionValue = {
          kind: "LazyFunction",
          domain: getDomain(enumerated),
          source: undefined,
          boundTupleLengths,
          isApplicationObserved: false,
          apply: (argument) => applyFunction(enumerated, argument),
          enumerated,
          flags,
        };
        return keep(lazy);
      });
    const decodeValue = (): Value => {
      const tag = words[cursor];
      switch (tag) {
        case FALSE_TAG:
          cursor++;
          return false;
        case TRUE_TAG:
          cursor++;
          return true;
        case INTEGER_TAG:
          cursor += 2;
          return words[cursor - 1];
        case STRING_TAG:
          cursor += 2;
          return strings[words[cursor - 1]];
        case MODEL_VALUE_TAG:
          cursor += 2;
          return createModelValue(strings[words[cursor - 1]]);
        case INTERVAL_TAG:
          cursor += 3;
          return { kind: "Interval", low: words[cursor - 2], high: words[cursor - 1] };
        default:
          return decodeObject(tag);
      }
    };
    return Array.from({ length: encoded.count }, () => {
      objects = [];
      const state = decodeValues(width);
      objectLists.push(objects);
      return state;
    });
  };
