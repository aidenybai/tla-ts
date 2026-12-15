import { TlaGraphError } from "./errors";
import { TokenLocation, TokenRange, type PositionTable } from "./source-location";
import { getPresent } from "./get-present";

const UNDEFINED = 0;
const NULL = 1;
const FALSE = 2;
const TRUE = 3;
const NUMBER = 4;
const STRING = 5;
const REFERENCE = 6;
const OBJECT = 7;
const ARRAY = 8;
const MAP = 9;
const SET = 10;
const BIGINT = 11;
const SHARED = 12;
const INT32_ARRAY = 13;
const UINT32_ARRAY = 14;
const UINT8_ARRAY = 15;
const DEFERRED = 16;
const LOCAL = 17;
const LOCATION = 18;
const BYTES = 19;
const RANGE = 20;
const SMALL_START = 21;
const BYTES_LENGTH = 1024;
const SMALL_END = 1 << 28;

const DIGITS = Array.from({ length: 65 }, (_value, index) => String.fromCharCode(35 + index))
  .filter((character) => character !== "\\")
  .join("");
const DIGIT_VALUES = new Int8Array(128).fill(-1);
for (let digit = 0; digit < 64; digit++) DIGIT_VALUES[DIGITS.charCodeAt(digit)] = digit;

export interface EncodedGraph {
  tables: [
    strings: string[],
    shapes: string[][],
    numbers: number[],
    segments?: number[],
    deferredShapes?: number[],
  ];
  stream: string;
  bytes?: string;
  streamBytes?: Uint8Array;
  isBinaryStream?: boolean;
  rawBytes?: Uint8Array;
}

export const convertStreamToBinary = (
  stream: string,
  segmentStarts?: number[],
): { bytes: Uint8Array; starts: number[] | undefined } => {
  const out = new Uint8Array(stream.length);
  const starts = segmentStarts === undefined ? undefined : segmentStarts.slice();
  let startIndex = 0;
  let nextStart = segmentStarts !== undefined && segmentStarts.length > 0 ? segmentStarts[0] : -1;
  let pos = 0;
  let outPos = 0;
  const len = stream.length;
  while (pos < len) {
    if (pos === nextStart && starts !== undefined && segmentStarts !== undefined) {
      starts[startIndex++] = outPos;
      nextStart = startIndex < segmentStarts.length ? segmentStarts[startIndex] : -1;
    }
    let digit = DIGIT_VALUES[stream.charCodeAt(pos++)];
    let value: number;
    if (digit < 32) {
      value = digit;
    } else {
      value = digit & 31;
      digit = DIGIT_VALUES[stream.charCodeAt(pos++)];
      value |= (digit & 31) << 5;
      if (digit >= 32) {
        for (let scale = 1024; ; scale *= 32) {
          digit = DIGIT_VALUES[stream.charCodeAt(pos++)];
          value += (digit & 31) * scale;
          if (digit < 32) break;
        }
      }
    }
    if (value < 128) {
      out[outPos++] = value;
    } else {
      let rest = value;
      while (rest >= 128) {
        out[outPos++] = (rest & 127) | 128;
        rest = Math.floor(rest / 128);
      }
      out[outPos++] = rest;
    }
  }
  while (starts !== undefined && segmentStarts !== undefined && startIndex < segmentStarts.length) {
    starts[startIndex++] = outPos;
  }
  return { bytes: out.subarray(0, outPos), starts };
};

export const convertBinaryToAsciiStream = (
  bytes: Uint8Array,
  segmentStarts?: number[],
): { stream: string; starts: number[] | undefined } => {
  const digits: string[] = [];
  const starts = segmentStarts === undefined ? undefined : segmentStarts.slice();
  let startIndex = 0;
  let nextStart = segmentStarts !== undefined && segmentStarts.length > 0 ? segmentStarts[0] : -1;
  let pos = 0;
  const len = bytes.length;
  while (pos < len) {
    if (pos === nextStart && starts !== undefined && segmentStarts !== undefined) {
      starts[startIndex++] = digits.length;
      nextStart = startIndex < segmentStarts.length ? segmentStarts[startIndex] : -1;
    }
    const b = bytes[pos++];
    let value: number;
    if (b < 128) {
      value = b;
    } else {
      value = b & 127;
      let mult = 128;
      for (;;) {
        const byte = bytes[pos++];
        if (byte < 128) {
          value += byte * mult;
          break;
        }
        value += (byte & 127) * mult;
        mult *= 128;
      }
    }
    for (let rest = value; ; rest = Math.floor(rest / 32)) {
      const isLast = rest < 32;
      digits.push(DIGITS[(rest % 32) + (isLast ? 0 : 32)]);
      if (isLast) break;
    }
  }
  while (starts !== undefined && segmentStarts !== undefined && startIndex < segmentStarts.length) {
    starts[startIndex++] = digits.length;
  }
  return { stream: digits.join(""), starts };
};

export class LazyBox<Value> {
  readonly value: Value;
  constructor(value: Value) {
    this.value = value;
  }
}

export const lazyValue = <Value>(value: Value) => new LazyBox(value);

export class LazyCell<Value> {
  readonly #decode: (segment: number) => unknown;
  readonly segment: number;

  constructor(decode: (segment: number) => unknown, segment: number) {
    this.#decode = decode;
    this.segment = segment;
  }

  get(): Value {
    return this.#decode(this.segment) as Value;
  }
}

type IsDeferred = (holder: object, key: string) => boolean;

const getChildren = (value: object): unknown[] =>
  value instanceof LazyBox
    ? [value.value]
    : value instanceof TokenLocation || value instanceof TokenRange
      ? [value.table]
      : Array.isArray(value)
        ? value
        : value instanceof Map
          ? [...value].flat()
          : value instanceof Set
            ? [...value]
            : Object.values(value);

export const encodeGraph = (root: unknown, isDeferred: IsDeferred = () => false): EncodedGraph => {
  const strings: string[] = [];
  const stringIds = new Map<string, number>();
  const shapes: string[][] = [];
  const shapeIds = new Map<string, number>();
  const numbers: number[] = [];
  const stream: number[] = [];
  const byteArrays: { offset: number; bytes: Uint8Array }[] = [];
  let byteLength = 0;
  const counts = new Map<object, number>();
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (typeof value !== "object" || value === null) continue;
    const seen = counts.get(value) ?? 0;
    counts.set(value, seen + 1);
    if (seen > 0) continue;
    for (const child of getChildren(value)) pending.push(child);
  }
  const isDeferredValue = (holder: object, key: string, value: unknown) =>
    typeof value === "object" &&
    value !== null &&
    counts.get(value) === 1 &&
    Object.getPrototypeOf(holder) === Object.prototype &&
    isDeferred(holder, key);
  const owners = new Map<object, unknown>();
  const pool: object[] = [];
  const pooled = new Set<object>();
  const owned: [value: unknown, owner: unknown][] = [[root, root]];
  while (owned.length > 0) {
    const [value, owner] = getPresent(owned.pop());
    if (typeof value !== "object" || value === null) continue;
    const known = owners.get(value);
    if (known !== undefined) {
      if (known !== owner && !pooled.has(value)) {
        pooled.add(value);
        pool.push(value);
      }
      continue;
    }
    owners.set(value, owner);
    if (value instanceof LazyBox) {
      owned.push([value.value, value.value]);
    } else if (Object.getPrototypeOf(value) === Object.prototype) {
      for (const key of Object.keys(value)) {
        const child = Reflect.get(value, key);
        owned.push([child, isDeferredValue(value, key, child) ? child : owner]);
      }
    } else {
      for (const child of getChildren(value)) owned.push([child, owner]);
    }
  }
  const segments: unknown[] = [];
  const segmentStarts: number[] = [];
  const deferredShapes = new Set<number>();
  const sharedIds = new Map<object, number>();
  let localIds = new Map<object, number>();
  let isSegment = false;
  const getStringId = (text: string) => {
    const known = stringIds.get(text);
    if (known !== undefined) return known;
    stringIds.set(text, strings.length);
    strings.push(text);
    return strings.length - 1;
  };
  const getShapeId = (keys: string[]) => {
    const key = JSON.stringify(keys);
    const known = shapeIds.get(key);
    if (known !== undefined) return known;
    shapeIds.set(key, shapes.length);
    shapes.push(keys);
    return shapes.length - 1;
  };
  const write = (value: unknown): void => {
    switch (typeof value) {
      case "undefined":
        stream.push(UNDEFINED);
        return;
      case "boolean":
        stream.push(value ? TRUE : FALSE);
        return;
      case "number":
        if (!Number.isFinite(value) || Object.is(value, -0)) {
          throw new TlaGraphError(
            `A graph can't hold the number ${Object.is(value, -0) ? "-0" : value}`,
          );
        }
        if (Number.isInteger(value) && value >= 0 && value < SMALL_END - SMALL_START) {
          stream.push(value + SMALL_START);
          return;
        }
        stream.push(NUMBER, numbers.push(value) - 1);
        return;
      case "string":
        stream.push(STRING, getStringId(value));
        return;
      case "bigint":
        stream.push(BIGINT, getStringId(String(value)));
        return;
      case "object":
        break;
      default:
        throw new TlaGraphError(`A graph can't hold a ${typeof value}`);
    }
    if (value === null) {
      stream.push(NULL);
      return;
    }
    if (value instanceof LazyBox) {
      stream.push(DEFERRED, segments.push(value.value) - 1);
      return;
    }
    const known = sharedIds.get(value);
    if (known !== undefined) {
      stream.push(REFERENCE, known);
      return;
    }
    const local = localIds.get(value);
    if (local !== undefined) {
      stream.push(LOCAL, local);
      return;
    }
    if ((counts.get(value) ?? 0) > 1) {
      if (isSegment && !pooled.has(value)) localIds.set(value, localIds.size);
      else sharedIds.set(value, sharedIds.size);
      stream.push(SHARED);
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype === Array.prototype && Array.isArray(value)) {
      stream.push(ARRAY, value.length);
      for (let index = 0; index < value.length; index++) write(value[index]);
      return;
    }
    if (prototype === Map.prototype && value instanceof Map) {
      stream.push(MAP, value.size);
      for (const [key, item] of value) {
        write(key);
        write(item);
      }
      return;
    }
    if (prototype === Set.prototype && value instanceof Set) {
      stream.push(SET, value.size);
      for (const item of value) write(item);
      return;
    }
    if (
      value instanceof Int32Array ||
      value instanceof Uint32Array ||
      value instanceof Uint8Array
    ) {
      const tag =
        value instanceof Int32Array
          ? INT32_ARRAY
          : value instanceof Uint32Array
            ? UINT32_ARRAY
            : UINT8_ARRAY;
      if (value.length >= BYTES_LENGTH) {
        const offset = Math.ceil(byteLength / 4) * 4;
        byteArrays.push({
          offset,
          bytes: new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
        });
        byteLength = offset + value.byteLength;
        stream.push(BYTES, tag, offset, value.length);
        return;
      }
      stream.push(tag, value.length);
      for (let index = 0; index < value.length; index++) write(value[index]);
      return;
    }
    if (value instanceof TokenLocation) {
      stream.push(LOCATION);
      write(value.line);
      write(value.column);
      write(value.table);
      write(value.startToken + 1);
      write(value.endToken + 1);
      return;
    }
    if (value instanceof TokenRange) {
      stream.push(RANGE);
      write(value.module);
      write(value.table);
      write(value.startToken);
      write(value.endToken);
      return;
    }
    if (prototype !== Object.prototype) throw new TlaGraphError("A graph holds only plain objects");
    const keys = Object.keys(value);
    const shape = getShapeId(keys);
    stream.push(OBJECT, shape);
    for (const key of keys) {
      const child = Reflect.get(value, key);
      if (isDeferredValue(value, key, child)) {
        deferredShapes.add(shape);
        stream.push(DEFERRED, segments.push(child) - 1);
      } else {
        write(child);
      }
    }
  };
  stream.push(pool.length);
  for (let index = 0; index < pool.length; index++) write(pool[index]);
  write(root);
  isSegment = true;
  for (let segment = 0; segment < segments.length; segment++) {
    localIds = new Map();
    segmentStarts.push(stream.length);
    write(segments[segment]);
  }
  const bytes = new Uint8Array(byteLength);
  for (const array of byteArrays) bytes.set(array.bytes, array.offset);
  const digits: string[] = [];
  const starts: number[] = [];
  for (let index = 0; index < stream.length; index++) {
    const value = stream[index];
    if (index === segmentStarts[starts.length]) starts.push(digits.length);
    for (let rest = value; ; rest = Math.floor(rest / 32)) {
      const isLast = rest < 32;
      digits.push(DIGITS[(rest % 32) + (isLast ? 0 : 32)]);
      if (isLast) break;
    }
  }
  return {
    tables:
      segments.length === 0
        ? [strings, shapes, numbers]
        : [strings, shapes, numbers, starts, [...deferredShapes]],
    stream: digits.join(""),
    ...(byteLength === 0 ? {} : { bytes: bytes.toBase64() }),
  };
};

const isPositionTable = (value: unknown): value is PositionTable =>
  typeof value === "object" &&
  value !== null &&
  "lines" in value &&
  value.lines instanceof Int32Array;

export interface GraphReviver {
  keys: readonly string[];
  revive: (object: object) => unknown;
}

class Revived {
  readonly object: object;
  constructor(object: object) {
    this.object = object;
  }
}

export interface DecodeGraphOptions {
  onDeferred?: (object: object, key: string, value: unknown) => void;
  deferredObjects?: Set<object>;
}

export const decodeGraph = (
  encoded: EncodedGraph,
  reviver?: GraphReviver,
  options?: DecodeGraphOptions,
): unknown => {
  const [strings, shapes, numbers, segmentStarts = [], deferredShapes = []] = encoded.tables;
  const onDeferred = options?.onDeferred;
  const deferredObjects = options?.deferredObjects;
  const isDeferredShape = new Uint8Array(shapes.length);
  for (const shape of deferredShapes) isDeferredShape[shape] = 1;
  const revivedKeys = JSON.stringify(reviver?.keys);
  const isRevivedShape = Uint8Array.from(shapes, (keys, shape) =>
    JSON.stringify(keys) === revivedKeys && isDeferredShape[shape] === 0 ? 1 : 0,
  );
  const getRead = (value: unknown) =>
    value instanceof Revived ? reviver?.revive(value.object) : value;
  const segmentValues: unknown[] = Array.from({ length: segmentStarts.length });
  const isDecoded = new Uint8Array(segmentStarts.length);
  const streamBytes = encoded.streamBytes;
  const isBinaryStream = encoded.isBinaryStream === true && streamBytes !== undefined;
  const digits = encoded.stream;
  const templates: (object | undefined)[] = [];
  const makers: (Function | undefined)[] = [];
  const sharedMakers: (Function | undefined)[] = [];
  const getTemplate = (shape: number): object => {
    const known = templates[shape];
    if (known !== undefined) return known;
    const keys = shapes[shape];
    const template: object = JSON.parse(
      `{${keys.map((key) => `${JSON.stringify(key)}:0`).join(",")}}`,
    );
    templates[shape] = template;
    return template;
  };
  const getMaker = (shape: number) => {
    const known = makers[shape];
    if (known !== undefined) return known;
    const keys = shapes[shape];
    const maker = new Function(
      "read",
      `return {${keys.map((key) => `${key === "__proto__" ? `["__proto__"]` : JSON.stringify(key)}: read(false)`).join(", ")}};`,
    );
    makers[shape] = maker;
    return maker;
  };
  const getSharedMaker = (shape: number) => {
    const known = sharedMakers[shape];
    if (known !== undefined) return known;
    const keys = shapes[shape];
    const init = keys
      .map((key) => `${key === "__proto__" ? `["__proto__"]` : JSON.stringify(key)}: undefined`)
      .join(", ");
    const assigns = keys.map((key) => `o[${JSON.stringify(key)}] = read(false);`).join(" ");
    const maker = new Function(
      "read",
      "local",
      `const o = {${init}}; local.push(o); ${assigns} return o;`,
    );
    sharedMakers[shape] = maker;
    return maker;
  };
  let rawBytes: Uint8Array | undefined = encoded.rawBytes;
  const fromBase64: ((text: string) => Uint8Array) | undefined = Reflect.get(
    Uint8Array,
    "fromBase64",
  );
  const getRawBytes = (): Uint8Array => {
    if (rawBytes !== undefined) return rawBytes;
    const text = encoded.bytes ?? "";
    rawBytes =
      fromBase64?.call(Uint8Array, text) ??
      Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
    return rawBytes;
  };
  const shared: unknown[] = [];
  let local: unknown[] = shared;
  let position = 0;
  let lastPosTable: PositionTable | undefined;
  const checkPosTable = (value: unknown): PositionTable => {
    if (value === lastPosTable && lastPosTable !== undefined) return lastPosTable;
    if (!isPositionTable(value)) throw new TlaGraphError("A location has no position table");
    lastPosTable = value;
    return value;
  };
  const next = isBinaryStream
    ? () => {
        const b = streamBytes[position++];
        if (b < 128) return b;
        let value = b & 127;
        const b1 = streamBytes[position++];
        if (b1 < 128) return value | (b1 << 7);
        value |= (b1 & 127) << 7;
        for (let mult = 16384; ; mult *= 128) {
          const byte = streamBytes[position++];
          if (byte < 128) return value + byte * mult;
          value += (byte & 127) * mult;
        }
      }
    : streamBytes !== undefined
      ? () => {
          let digit = DIGIT_VALUES[streamBytes[position++]];
          if (digit < 32) return digit;
          let value = digit & 31;
          digit = DIGIT_VALUES[streamBytes[position++]];
          value |= (digit & 31) << 5;
          if (digit < 32) return value;
          for (let scale = 1024; ; scale *= 32) {
            digit = DIGIT_VALUES[streamBytes[position++]];
            value += (digit & 31) * scale;
            if (digit < 32) return value;
          }
        }
      : () => {
          let digit = DIGIT_VALUES[digits.charCodeAt(position++)];
          if (digit < 32) return digit;
          let value = digit & 31;
          digit = DIGIT_VALUES[digits.charCodeAt(position++)];
          value |= (digit & 31) << 5;
          if (digit < 32) return value;
          for (let scale = 1024; ; scale *= 32) {
            digit = DIGIT_VALUES[digits.charCodeAt(position++)];
            value += (digit & 31) * scale;
            if (digit < 32) return value;
          }
        };
  const readNumber = (): number => {
    const saved = position;
    const tag = next();
    if (tag >= SMALL_START) return tag - SMALL_START;
    if (tag === NUMBER) return numbers[next()];
    position = saved;
    return Number(readValue(false));
  };
  const read = (): unknown => readValue(false);
  const readValue = (isShared: boolean): unknown => {
    let tag: number;
    if (isBinaryStream) {
      const b = streamBytes[position++];
      if (b < 128) {
        tag = b;
      } else {
        position--;
        tag = next();
      }
    } else if (streamBytes !== undefined) {
      const digit = DIGIT_VALUES[streamBytes[position++]];
      if (digit < 32) {
        tag = digit;
      } else {
        position--;
        tag = next();
      }
    } else {
      tag = next();
    }
    if (tag >= SMALL_START) return tag - SMALL_START;
    switch (tag) {
      case UNDEFINED:
        return undefined;
      case NULL:
        return null;
      case FALSE:
        return false;
      case TRUE:
        return true;
      case NUMBER:
        return numbers[next()];
      case STRING: {
        if (isBinaryStream) {
          const b = streamBytes[position++];
          if (b < 128) return strings[b];
          position--;
        }
        return strings[next()];
      }
      case BIGINT:
        return BigInt(strings[next()]);
      case REFERENCE: {
        let index: number;
        if (isBinaryStream) {
          const b = streamBytes[position++];
          index = b < 128 ? b : (position--, next());
        } else {
          index = next();
        }
        const value = shared[index];
        return reviver === undefined ? value : getRead(value);
      }
      case LOCAL: {
        let index: number;
        if (isBinaryStream) {
          const b = streamBytes[position++];
          index = b < 128 ? b : (position--, next());
        } else {
          index = next();
        }
        const value = local[index];
        return reviver === undefined ? value : getRead(value);
      }
      case DEFERRED:
        return new LazyCell(decodeSegment, next());
      case SHARED:
        return readValue(true);
      case ARRAY: {
        const length = next();
        // eslint-disable-next-line unicorn/no-new-array
        const array = new Array<unknown>(length);
        if (isShared) local.push(array);
        for (let index = 0; index < length; index++) array[index] = readValue(false);
        return array;
      }
      case MAP: {
        const size = next();
        const map = new Map<unknown, unknown>();
        if (isShared) local.push(map);
        for (let index = 0; index < size; index++) {
          const key = readValue(false);
          map.set(key, readValue(false));
        }
        return map;
      }
      case SET: {
        const size = next();
        const set = new Set<unknown>();
        if (isShared) local.push(set);
        for (let index = 0; index < size; index++) set.add(readValue(false));
        return set;
      }
      case INT32_ARRAY:
      case UINT32_ARRAY:
      case UINT8_ARRAY: {
        const length = next();
        const array =
          tag === INT32_ARRAY
            ? new Int32Array(length)
            : tag === UINT32_ARRAY
              ? new Uint32Array(length)
              : new Uint8Array(length);
        if (isShared) local.push(array);
        for (let index = 0; index < length; index++) {
          const element = next();
          array[index] = element >= SMALL_START ? element - SMALL_START : numbers[next()];
        }
        return array;
      }
      case BYTES: {
        const arrayTag = next();
        const offset = next();
        const length = next();
        const view = getRawBytes();
        const byteOffset = view.byteOffset + offset;
        const array =
          arrayTag === INT32_ARRAY
            ? new Int32Array(view.buffer, byteOffset, length)
            : arrayTag === UINT32_ARRAY
              ? new Uint32Array(view.buffer, byteOffset, length)
              : new Uint8Array(view.buffer, byteOffset, length);
        if (isShared) local.push(array);
        return array;
      }
      case LOCATION: {
        const slots = local;
        const slot = slots.length;
        if (isShared) slots.push(undefined);
        const line = readNumber();
        const column = readNumber();
        const table = checkPosTable(readValue(false));
        const location = new TokenLocation(line, column, table);
        const startToken = readNumber() - 1;
        location.setRange(startToken, readNumber() - 1);
        if (isShared) slots[slot] = location;
        return location;
      }
      case RANGE: {
        const slots = local;
        const slot = slots.length;
        if (isShared) slots.push(undefined);
        const module = String(readValue(false));
        const table = checkPosTable(readValue(false));
        const startToken = readNumber();
        const range = new TokenRange(module, table, startToken, readNumber());
        if (isShared) slots[slot] = range;
        return range;
      }
      case OBJECT: {
        let shape: number;
        if (isBinaryStream) {
          const b = streamBytes[position++];
          shape = b < 128 ? b : (position--, next());
        } else {
          shape = next();
        }
        if (reviver !== undefined && isRevivedShape[shape] === 1) {
          const slot = local.length;
          if (isShared) local.push(undefined);
          const object = getMaker(shape)(readValue);
          if (isShared) local[slot] = new Revived(object);
          return reviver.revive(object);
        }
        if (isDeferredShape[shape] === 0) {
          return isShared ? getSharedMaker(shape)(readValue, local) : getMaker(shape)(readValue);
        }
        const keys = shapes[shape];
        const object: Record<string, unknown> = { ...getTemplate(shape) };
        if (isShared) local.push(object);
        for (let index = 0; index < keys.length; index++) {
          const key = keys[index];
          const value = readValue(false);
          if (value instanceof LazyCell) defer(object, key, value.segment);
          else object[key] = value;
        }
        return object;
      }
      default:
        throw new TlaGraphError(`A graph has no tag ${tag}`);
    }
  };
  const decodeSegment = (segment: number): unknown => {
    if (isDecoded[segment] === 0) {
      const outerPosition = position;
      const outerLocal = local;
      position = segmentStarts[segment];
      local = [];
      segmentValues[segment] = read();
      isDecoded[segment] = 1;
      position = outerPosition;
      local = outerLocal;
    }
    return segmentValues[segment];
  };
  const defer = (object: Record<string, unknown>, key: string, segment: number) => {
    deferredObjects?.add(object);
    Object.defineProperty(object, key, {
      get: () => {
        const value = decodeSegment(segment);
        if (onDeferred !== undefined) {
          Object.defineProperty(object, key, {
            value,
            writable: true,
            enumerable: true,
            configurable: true,
          });
          onDeferred(object, key, value);
        }
        return value;
      },
      set: (value: unknown) => {
        Object.defineProperty(object, key, {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      },
      enumerable: true,
      configurable: true,
    });
  };
  const poolSize = next();
  for (let index = 0; index < poolSize; index++) read();
  return read();
};
