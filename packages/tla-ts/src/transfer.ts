import { TlaError } from "./errors";
import {
  attachWalkLogs,
  CanonicalOut,
  createCanonicalOut,
  getCanonicalOutNumbers,
  makeRecord,
} from "./js-tla-canonical";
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
  type ObjectValue,
} from "./values";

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
const CANONICAL_OUT_TAG = 15;

const FUNCTION_CLASSES: FunctionValue["functionClass"][] = [undefined, "tuple", "record"];

const SET_FIELD_COUNT = 6;
const FUNCTION_FIELD_COUNT = 9;

const PENDING = {};

export interface EncodedStates {
  words: Int32Array;
  strings: string[];
  count: number;
  spans: Int32Array;
}

export interface StateEncoder {
  encode: (state: Value[], base?: ReadonlyMap<object, number>) => boolean;
  encodeEach: (values: readonly Value[]) => number[];
  getObjects: () => object[];
  finish: () => EncodedStates;
}

const isPlain = (value: object) => Object.getPrototypeOf(value) === Object.prototype;

export const createStateEncoder = (): StateEncoder => {
  let words = new Int32Array(1024);
  let length = 0;
  let spans = new Int32Array(1024);
  let spanLength = 0;
  let count = 0;
  const strings: string[] = [];
  const stringIndexes = new Map<string, number>();
  let objects = new Map<object, number>();
  let objectList: object[] = [];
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
    const number = objects.size;
    objects.set(object, number);
    objectList.push(object);
    if (spanLength + 3 > spans.length) {
      const grown = new Int32Array(spans.length * 2);
      grown.set(spans);
      spans = grown;
    }
    const span = spanLength;
    spanLength += 3;
    spans[span] = length;
    const isWritten = write();
    spans[span + 1] = length;
    spans[span + 2] = objects.size - number;
    return isWritten;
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
    if (value instanceof CanonicalOut) {
      return pushObject(value, () => {
        pushWord(CANONICAL_OUT_TAG);
        return (
          pushInts(getCanonicalOutNumbers(value)) &&
          pushInts(value.log.weakMaps) &&
          pushInts(value.log.weakNodes)
        );
      });
    }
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
  const encodePage = (page: CanonicalPage) => {
    if (page.makeRecord !== makeRecord || page.writtenKeys !== undefined) return false;
    pushWord(PAGE_TAG);
    pushWord(FUNCTION_CLASSES.indexOf(page.functionClass));
    pushHeader(page.flags, page.hash, page.fingerprint);
    pushWord(page.made === undefined ? 0 : 1);
    return (
      pushInts(page.edges) &&
      pushInts(page.hashes) &&
      pushInts(page.fingerprints) &&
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
      const spanStart = spanLength;
      objects = new Map();
      objectList = [];
      base = stateBase;
      for (let index = 0; index < state.length; index++) {
        if (!encodeValue(state[index])) {
          length = start;
          spanLength = spanStart;
          return false;
        }
      }
      count++;
      return true;
    },
    encodeEach: (values) => {
      objects = new Map();
      objectList = [];
      base = undefined;
      const kept: number[] = [];
      for (let index = 0; index < values.length; index++) {
        const start = length;
        const known = objectList.length;
        if (encodeValue(values[index])) {
          kept.push(index);
          continue;
        }
        length = start;
        for (let object = known; object < objectList.length; object++) {
          objects.delete(objectList[object]);
        }
        objectList.length = known;
      }
      count++;
      return kept;
    },
    getObjects: () => objectList,
    finish: () => ({
      words: words.slice(0, length),
      strings,
      count,
      spans: spans.slice(0, spanLength),
    }),
  };
};

const isInt32Array = (object: object) => object instanceof Int32Array;

const isObjectValue = (object: object): object is ObjectValue =>
  !Array.isArray(object) && !isInt32Array(object);

interface ReceivedTable {
  objects: (object | undefined)[];
  numbers: Map<object, number>;
  owners: number[];
  states: EncodedStates[];
  firsts: number[];
  swept: number;
}

const MAX_MATERIALIZED_DEPTH = 256;

const TOO_DEEP = new Error("A chain of references to unread objects ran too deep.");

export interface ReceivedObjects {
  numbers: ReadonlyMap<object, number>;
  add: (encoded: EncodedStates) => number | undefined;
  read: (state: number) => Value[];
}

const createDecoding = (width: number, received: ReceivedTable | undefined) => {
  let words: Int32Array = new Int32Array(0);
  let strings: string[] = [];
  let spans: Int32Array = new Int32Array(0);
  let cursor = 0;
  let objects: object[] = [];
  let base: readonly object[] = [];
  let first = 0;
  let next = 0;
  let depth = 0;
  const journal: number[] = [];
  const checkRead = <Read extends object>(
    object: object | undefined,
    isRead: (object: object) => object is Read,
  ) => {
    if (object === undefined) {
      throw new TlaError("A state written against a base was read without it.");
    }
    if (!isRead(object))
      throw new TlaError("A state refers to an object of another kind than it holds there.");
    return object;
  };
  const readObject = <Read extends object>(
    isRead: (object: object) => object is Read,
    read: (keep: <Made extends Read>(made: Made) => Made) => Read,
  ): Read => {
    const tag = words[cursor];
    if (tag === BASE_TAG || tag === REFERENCE_TAG) {
      const index = words[cursor + 1];
      cursor += 2;
      if (received === undefined) {
        return checkRead(tag === BASE_TAG ? base[index] : objects[index], isRead);
      }
      const number = tag === BASE_TAG ? index : first + index;
      return checkRead(
        received.objects[number] ?? materialize(received, number, isRead, read),
        isRead,
      );
    }
    if (received === undefined) {
      const slot = objects.push(PENDING) - 1;
      return read((made) => {
        objects[slot] = made;
        return made;
      });
    }
    const number = next++;
    const known = received.objects[number];
    if (known !== undefined) {
      const span = 3 * (number - first);
      cursor = spans[span + 1];
      next = number + spans[span + 2];
      return checkRead(known, isRead);
    }
    received.objects[number] = PENDING;
    journal.push(number);
    return read((made) => {
      received.objects[number] = made;
      received.numbers.set(made, number);
      return made;
    });
  };
  const enter = (table: ReceivedTable, state: number) => {
    const encoded = table.states[state];
    words = encoded.words;
    strings = encoded.strings;
    spans = encoded.spans;
    first = table.firsts[state];
  };
  const materialize = <Read extends object>(
    table: ReceivedTable,
    number: number,
    isRead: (object: object) => object is Read,
    read: (keep: <Made extends Read>(made: Made) => Made) => Read,
  ) => {
    const savedWords = words;
    const savedStrings = strings;
    const savedSpans = spans;
    const savedCursor = cursor;
    const savedFirst = first;
    const savedNext = next;
    if (depth === MAX_MATERIALIZED_DEPTH) throw TOO_DEEP;
    depth++;
    enter(table, table.owners[number]);
    cursor = spans[3 * (number - first)];
    next = number;
    const made = readObject(isRead, read);
    depth--;
    words = savedWords;
    strings = savedStrings;
    spans = savedSpans;
    cursor = savedCursor;
    first = savedFirst;
    next = savedNext;
    return made;
  };
  const readList = <Item>(readItem: () => Item): Item[] =>
    readObject<Item[]>(Array.isArray, (keep) => {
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
    return readObject<Int32Array>(isInt32Array, (keep) => {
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
    return readObject<number[]>(Array.isArray, (keep) => {
      const length = words[cursor + 1];
      cursor += 2 + length;
      return keep(Array.from(words.subarray(cursor - length, cursor)));
    });
  };
  // V8 keeps a list that is pushed to packed, where one made at its length would hold holes.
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
    const fingerprints = readInts() ?? new Int32Array(0);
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
      fingerprints,
      hash,
      makeRecord,
      writtenSlots,
    );
    page.functionClass = functionClass;
    page.flags = flags;
    page.fingerprint = fingerprint;
    if (isMade) page.made = page.range;
    return page;
  };
  const decodeObject = () =>
    readObject<ObjectValue>(isObjectValue, (keep) => {
      const tag = words[cursor++];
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
      if (tag === CANONICAL_OUT_TAG) {
        const numbers = readInts() ?? new Int32Array(4);
        const weakMaps = readInts() ?? new Int32Array(0);
        return keep(createCanonicalOut(numbers, weakMaps, readInts() ?? new Int32Array(0)));
      }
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
        return decodeObject();
    }
  };
  return {
    decode: (encoded: EncodedStates, stateBase: readonly object[], objectLists: object[][]) => {
      words = encoded.words;
      strings = encoded.strings;
      cursor = 0;
      base = stateBase;
      return Array.from({ length: encoded.count }, () => {
        objects = [];
        const state = decodeValues(width);
        attachWalkLogs(state);
        objectLists.push(objects);
        return state;
      });
    },
    read: (table: ReceivedTable, state: number) => {
      const readState = (index: number) => {
        enter(table, index);
        cursor = 0;
        next = first;
        return decodeValues(width);
      };
      journal.length = 0;
      try {
        const values = readState(state);
        attachWalkLogs(values);
        return values;
      } catch (error) {
        if (error !== TOO_DEEP) throw error;
      }
      depth = 0;
      for (const number of journal) {
        const made = table.objects[number];
        if (made !== undefined) table.numbers.delete(made);
        table.objects[number] = undefined;
      }
      for (; table.swept < state; table.swept++) readState(table.swept);
      const values = readState(state);
      attachWalkLogs(values);
      return values;
    },
  };
};

export const createStateDecoder = (width: number) => {
  const decoding = createDecoding(width, undefined);
  return (
    encoded: EncodedStates,
    base: readonly object[] = [],
    objectLists: object[][] = [],
  ): Value[][] => decoding.decode(encoded, base, objectLists);
};

export const createReceivedObjects = (width: number, seeds: readonly object[]): ReceivedObjects => {
  const table: ReceivedTable = {
    objects: [...seeds],
    numbers: new Map(seeds.map((object, number) => [object, number])),
    owners: seeds.map(() => -1),
    states: [],
    firsts: [],
    swept: 0,
  };
  const decoding = createDecoding(width, table);
  return {
    numbers: table.numbers,
    add: (encoded) => {
      if (encoded.count === 0) return undefined;
      const state = table.states.length;
      table.states.push(encoded);
      table.firsts.push(table.objects.length);
      for (let span = 0; span < encoded.spans.length; span += 3) {
        table.objects.push(undefined);
        table.owners.push(state);
      }
      return state;
    },
    read: (state) => decoding.read(table, state),
  };
};
