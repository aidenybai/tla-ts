export const THROW_NODE_ERROR = `const throwNodeError = (constructor, code, message) => {
  const error = ReflectConstruct(constructor, [message]);
  ObjectDefineProperty(error, "code", { __proto__: null, value: code, writable: true, configurable: true, enumerable: true });
  throw error;
};
`;

export const BUFFER_BINDING_PRIMORDIALS = [
  "ArrayBufferIsView",
  "ArrayPrototypePush",
  "ArrayPrototypeSlice",
  "DataViewPrototypeGetBuffer",
  "DataViewPrototypeGetByteLength",
  "DataViewPrototypeGetByteOffset",
  "MathFloor",
  "MathMax",
  "MathMin",
  "MathTrunc",
  "NumberIsNaN",
  "ObjectDefineProperty",
  "ReflectApply",
  "ReflectConstruct",
  "StringFromCharCode",
  "StringPrototypeCharCodeAt",
  "StringPrototypeToLowerCase",
  "TypedArrayPrototypeFill",
  "TypedArrayPrototypeGetBuffer",
  "TypedArrayPrototypeGetByteLength",
  "TypedArrayPrototypeGetByteOffset",
  "TypedArrayPrototypeGetLength",
  "TypedArrayPrototypeGetSymbolToStringTag",
  "TypedArrayPrototypeSet",
  "TypedArrayPrototypeSubarray",
  "Uint8Array",
];

// Node's internalBinding('buffer') at v26.15.1: src/node_buffer.cc, src/string_bytes.cc, deps/nbytes.
export const BUFFER_BINDING = `const kMaxLength = 9007199254740991;
const kStringMaxLength = 536870888;
const encodings = { ascii: 0, utf8: 1, base64: 2, utf16le: 3, latin1: 4, hex: 5, buffer: 6, base64url: 7 };
const UNBASE64 = [
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -2, -1, -1, -2, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -2, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 62, -1, 62, -1, 63,
  52, 53, 54, 55, 56, 57, 58, 59, 60, 61, -1, -1, -1, -1, -1, -1, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8,
  9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, -1, -1, -1, -1, 63, -1, 26,
  27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
  51,
];
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const HEX = "0123456789abcdef";
const CHUNK = 8192;

// THROW_ERR_* from src/node_errors.h: the error, with code as an own data property.
${THROW_NODE_ERROR}const throwOutOfBounds = () => throwNodeError(RangeError, "ERR_OUT_OF_RANGE", "Index out of range");
const throwNotString = () => throwNodeError(TypeError, "ERR_INVALID_ARG_TYPE", "argument must be a string");
const throwNotBuffer = () => throwNodeError(TypeError, "ERR_INVALID_ARG_TYPE", "argument must be a buffer");

// The bytes of an ArrayBufferView, an ArrayBuffer or a SharedArrayBuffer, as ArrayBufferViewContents reads them.
const getBytes = (value) => {
  if (ArrayBufferIsView(value)) {
    return TypedArrayPrototypeGetSymbolToStringTag(value) === undefined
      ? ReflectConstruct(Uint8Array, [DataViewPrototypeGetBuffer(value), DataViewPrototypeGetByteOffset(value), DataViewPrototypeGetByteLength(value)])
      : ReflectConstruct(Uint8Array, [TypedArrayPrototypeGetBuffer(value), TypedArrayPrototypeGetByteOffset(value), TypedArrayPrototypeGetByteLength(value)]);
  }
  return ReflectConstruct(Uint8Array, [value]);
};
const getLength = (bytes) => TypedArrayPrototypeGetLength(bytes);

// ParseArrayIndex: undefined gives the default, a negative integer is out of bounds.
const parseArrayIndex = (value, defaultValue) => {
  if (value === undefined) return defaultValue;
  const integer = toIntegerValue(value);
  if (integer < 0) throwOutOfBounds();
  return integer;
};
const toIntegerValue = (value) => {
  const number = +value;
  return NumberIsNaN(number) ? 0 : MathTrunc(number) + 0;
};

const fromCodeUnits = (units, count) => {
  let text = "";
  for (let start = 0; start < count; start += CHUNK) {
    text += ReflectApply(StringFromCharCode, undefined, ArrayPrototypeSlice(units, start, MathMin(count, start + CHUNK)));
  }
  return text;
};

// The UTF-16 units of UTF-8 bytes, with each maximal ill-formed subsequence as U+FFFD, as
// String::NewFromUtf8 and Utf16LengthFromInvalidUtf8 read them, and whether none was ill-formed.
const getUtf8Units = (bytes, start, end) => {
  const units = [];
  let isValid = true;
  let index = start;
  while (index < end) {
    const lead = bytes[index];
    if (lead < 0x80) {
      ArrayPrototypePush(units, lead);
      index += 1;
      continue;
    }
    let size = 0;
    let low = 0x80;
    let high = 0xbf;
    if (lead >= 0xc2 && lead <= 0xdf) size = 2;
    else if (lead >= 0xe0 && lead <= 0xef) {
      size = 3;
      if (lead === 0xe0) low = 0xa0;
      if (lead === 0xed) high = 0x9f;
    } else if (lead >= 0xf0 && lead <= 0xf4) {
      size = 4;
      if (lead === 0xf0) low = 0x90;
      if (lead === 0xf4) high = 0x8f;
    }
    let code = lead & (size === 2 ? 0x1f : size === 3 ? 0x0f : 0x07);
    let seen = 1;
    for (; seen < size && index + seen < end; seen++) {
      const next = bytes[index + seen];
      if (seen === 1 ? next < low || next > high : next < 0x80 || next > 0xbf) break;
      code = code * 64 + (next & 0x3f);
    }
    if (size === 0 || seen < size) {
      ArrayPrototypePush(units, 0xfffd);
      isValid = false;
      index += seen;
    } else {
      if (code >= 0x10000) ArrayPrototypePush(units, 0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff));
      else ArrayPrototypePush(units, code);
      index += size;
    }
  }
  return { units, isValid };
};
const decodeUtf8 = (bytes, start, end) => {
  const units = getUtf8Units(bytes, start, end).units;
  return fromCodeUnits(units, units.length);
};

// The UTF-8 bytes of the code point at index, with a lone surrogate as U+FFFD, and how many units it spans.
const getUtf8Size = (code) => (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);
const getCodePoint = (string, index, length) => {
  const unit = StringPrototypeCharCodeAt(string, index);
  if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < length) {
    const next = StringPrototypeCharCodeAt(string, index + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return (unit - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000;
  }
  return unit >= 0xd800 && unit <= 0xdfff ? 0xfffd : unit;
};
const byteLengthUtf8 = (string) => {
  const length = string.length;
  let size = 0;
  for (let index = 0; index < length; ) {
    const code = getCodePoint(string, index, length);
    size += getUtf8Size(code);
    index += code >= 0x10000 ? 2 : 1;
  }
  return size;
};

// StringBytes::Write: the bytes of string in encoding, as many as fit in count bytes from start.
const writeString = (bytes, start, count, string, encoding) => {
  const length = string.length;
  switch (encoding) {
    case encodings.ascii:
    case encodings.latin1: {
      const size = MathMin(count, length);
      for (let index = 0; index < size; index++) bytes[start + index] = StringPrototypeCharCodeAt(string, index) & 0xff;
      return size;
    }
    case encodings.buffer:
    case encodings.utf8: {
      let written = 0;
      for (let index = 0; index < length; ) {
        const code = getCodePoint(string, index, length);
        const size = getUtf8Size(code);
        if (written + size > count) break;
        if (size === 1) bytes[start + written] = code;
        else if (size === 2) {
          bytes[start + written] = 0xc0 | (code >> 6);
          bytes[start + written + 1] = 0x80 | (code & 0x3f);
        } else if (size === 3) {
          bytes[start + written] = 0xe0 | (code >> 12);
          bytes[start + written + 1] = 0x80 | ((code >> 6) & 0x3f);
          bytes[start + written + 2] = 0x80 | (code & 0x3f);
        } else {
          bytes[start + written] = 0xf0 | (code >> 18);
          bytes[start + written + 1] = 0x80 | ((code >> 12) & 0x3f);
          bytes[start + written + 2] = 0x80 | ((code >> 6) & 0x3f);
          bytes[start + written + 3] = 0x80 | (code & 0x3f);
        }
        written += size;
        index += code >= 0x10000 ? 2 : 1;
      }
      return written;
    }
    case encodings.utf16le: {
      const units = MathMin(MathFloor(count / 2), length);
      for (let index = 0; index < units; index++) {
        const unit = StringPrototypeCharCodeAt(string, index);
        bytes[start + index * 2] = unit & 0xff;
        bytes[start + index * 2 + 1] = unit >> 8;
      }
      return units * 2;
    }
    case encodings.base64:
    case encodings.base64url:
      return decodeBase64(bytes, start, count, string);
    case encodings.hex:
      return decodeHex(bytes, start, count, string);
  }
};

const unbase64 = (unit) => (unit > 0xff ? -1 : unit < UNBASE64.length ? UNBASE64[unit] : -1);

// Before 26.15, Node reads base64 and hex by the low byte of each UTF-16 unit.
const getTextUnit = NODE_MINOR < 15 ? (string, index) => StringPrototypeCharCodeAt(string, index) & 0xff : StringPrototypeCharCodeAt;

// nbytes::Base64Decode, through Base64DecodeGroupSlow one group at a time.
const decodeBase64 = (bytes, start, count, string) => {
  const length = string.length;
  let size = length;
  if (size >= 2 && getTextUnit(string, size - 1) === 61) {
    size--;
    if (getTextUnit(string, size - 1) === 61) size--;
  }
  const decodedSize = length < 2 ? 0 : size > 1 ? MathFloor(size / 4) * 3 + MathFloor(((size % 4) + 1) / 2) : 0;
  const available = MathMin(count, decodedSize);
  let index = 0;
  let written = 0;
  const readDigit = () => {
    for (;;) {
      const unit = getTextUnit(string, index);
      const digit = unbase64(unit);
      index += 1;
      if (digit >= 0) return digit;
      if (unit === 61 || index >= length) return -1;
    }
  };
  // Base64DecodeGroupSlow: false stops decoding.
  const decodeGroup = () => {
    const first = readDigit();
    if (first < 0 || index >= length || written >= count) return false;
    const second = readDigit();
    if (second < 0) return false;
    bytes[start + written++] = ((first & 0x3f) << 2) | ((second & 0x30) >> 4);
    if (index >= length || written >= count) return false;
    const third = readDigit();
    if (third < 0) return false;
    bytes[start + written++] = ((second & 0x0f) << 4) | ((third & 0x3c) >> 2);
    if (index >= length || written >= count) return false;
    const fourth = readDigit();
    if (fourth < 0) return false;
    bytes[start + written++] = ((third & 0x03) << 6) | (fourth & 0x3f);
    if (index >= length || written >= count) return false;
    return true;
  };
  const maxWritten = MathFloor(available / 3) * 3;
  let maxIndex = MathFloor(length / 4) * 4;
  while (index < maxIndex && written < maxWritten) {
    const a = unbase64(getTextUnit(string, index));
    const b = unbase64(getTextUnit(string, index + 1));
    const c = unbase64(getTextUnit(string, index + 2));
    const d = unbase64(getTextUnit(string, index + 3));
    if (a < 0 || b < 0 || c < 0 || d < 0) {
      if (!decodeGroup()) return written;
      maxIndex = index + MathFloor((length - index) / 4) * 4;
    } else {
      bytes[start + written] = (a << 2) | (b >> 4);
      bytes[start + written + 1] = ((b & 0x0f) << 4) | (c >> 2);
      bytes[start + written + 2] = ((c & 0x03) << 6) | d;
      index += 4;
      written += 3;
    }
  }
  if (index < length && written < count) decodeGroup();
  return written;
};

const unhex = (unit) => (unit >= 48 && unit <= 57 ? unit - 48 : unit >= 65 && unit <= 70 ? unit - 55 : unit >= 97 && unit <= 102 ? unit - 87 : -1);

// nbytes::HexDecode, which stops at the first pair that isn't two hex digits.
const decodeHex = (bytes, start, count, string) => {
  const length = string.length;
  let index = 0;
  for (; index < count && index * 2 + 1 < length; index++) {
    const high = unhex(getTextUnit(string, index * 2));
    const low = unhex(getTextUnit(string, index * 2 + 1));
    if (high < 0 || low < 0) return index;
    bytes[start + index] = high * 16 + low;
  }
  return index;
};

const encodeBase64 = (bytes, start, end, alphabet, isPadded) => {
  const units = [];
  let index = start;
  for (; index + 2 < end; index += 3) {
    const value = bytes[index] * 65536 + bytes[index + 1] * 256 + bytes[index + 2];
    ArrayPrototypePush(units,
      StringPrototypeCharCodeAt(alphabet, value >> 18),
      StringPrototypeCharCodeAt(alphabet, (value >> 12) & 63),
      StringPrototypeCharCodeAt(alphabet, (value >> 6) & 63),
      StringPrototypeCharCodeAt(alphabet, value & 63));
  }
  if (end - index === 1) {
    const value = bytes[index];
    ArrayPrototypePush(units, StringPrototypeCharCodeAt(alphabet, value >> 2), StringPrototypeCharCodeAt(alphabet, (value & 3) << 4));
    if (isPadded) ArrayPrototypePush(units, 61, 61);
  } else if (end - index === 2) {
    const value = bytes[index] * 256 + bytes[index + 1];
    ArrayPrototypePush(units,
      StringPrototypeCharCodeAt(alphabet, value >> 10),
      StringPrototypeCharCodeAt(alphabet, (value >> 4) & 63),
      StringPrototypeCharCodeAt(alphabet, (value & 15) << 2));
    if (isPadded) ArrayPrototypePush(units, 61);
  }
  return fromCodeUnits(units, units.length);
};

// StringBytes::Encode: the string that end - start bytes from start give in encoding.
const encodeString = (bytes, start, end, encoding) => {
  if (end === start) return "";
  const units = [];
  switch (encoding) {
    case encodings.ascii:
      for (let index = start; index < end; index++) ArrayPrototypePush(units, bytes[index] & 0x7f);
      return fromCodeUnits(units, units.length);
    case encodings.latin1:
      for (let index = start; index < end; index++) ArrayPrototypePush(units, bytes[index]);
      return fromCodeUnits(units, units.length);
    case encodings.utf8:
      return decodeUtf8(bytes, start, end);
    case encodings.utf16le:
      for (let index = start; index + 1 < end; index += 2) ArrayPrototypePush(units, bytes[index] + bytes[index + 1] * 256);
      return fromCodeUnits(units, units.length);
    case encodings.base64:
      return encodeBase64(bytes, start, end, BASE64, true);
    case encodings.base64url:
      return encodeBase64(bytes, start, end, BASE64URL, false);
    case encodings.hex:
      for (let index = start; index < end; index++) {
        ArrayPrototypePush(units, StringPrototypeCharCodeAt(HEX, bytes[index] >> 4), StringPrototypeCharCodeAt(HEX, bytes[index] & 15));
      }
      return fromCodeUnits(units, units.length);
  }
};

// THROW_AND_RETURN_UNLESS_BUFFER, then the view's bytes.
const getViewBytes = (view) => {
  if (!ArrayBufferIsView(view)) throwNotBuffer();
  return getBytes(view);
};

// StringSlice<encoding>(buffer, start, end).
const getSlice = (encoding) => function (view, start, end) {
  const bytes = getViewBytes(view);
  const length = getLength(bytes);
  if (length === 0) return "";
  const first = parseArrayIndex(start, 0);
  const last = parseArrayIndex(end, length);
  if (last <= first) return "";
  if (last > length) throwOutOfBounds();
  return encodeString(bytes, first, last, encoding);
};

// StringWrite<encoding>(buffer, string, offset, length).
const getWrite = (encoding) => function (view, string, offset, maxLength) {
  const bytes = getViewBytes(view);
  const length = getLength(bytes);
  if (typeof string !== "string") throwNotString();
  const start = parseArrayIndex(offset, 0);
  if (start > length) throwNodeError(RangeError, "ERR_BUFFER_OUT_OF_BOUNDS", '"offset" is outside of buffer bounds');
  const count = MathMin(length - start, parseArrayIndex(maxLength, length - start));
  return count === 0 ? 0 : writeString(bytes, start, count, string, encoding);
};

const compareBytes = (source, sourceStart, target, targetStart, count) => {
  for (let index = 0; index < count; index++) {
    const difference = source[sourceStart + index] - target[targetStart + index];
    if (difference !== 0) return difference;
  }
  return 0;
};
const normalizeCompare = (value, sourceLength, targetLength) =>
  value === 0 ? (sourceLength > targetLength ? 1 : sourceLength < targetLength ? -1 : 0) : value > 0 ? 1 : -1;

const getIndexOfOffset = (length, offset, needleLength, isForward) =>
  offset < 0
    ? offset + length >= 0 ? length + offset : isForward || needleLength === 0 ? 0 : -1
    : offset + needleLength <= length ? offset : needleLength === 0 ? length : isForward ? -1 : length - 1;

// C++ casts the end to int64_t, which gives another number on x64 than on Arm from 2 ** 63.
const getSearchEnd = (end, length) => {
  if (end === undefined) unmodeled("Buffer search");
  if (end >= 2 ** 63) unmodeled("Buffer search up to 2 ** 63 or more");
  return MathMin(MathMax(toIntegerValue(end), 0), length);
};

// GetIndexOfSearchRange: the start and end of the search, or the answer without one.
const getSearchRange = (haystackLength, needleLength, offset, end, isForward, encoding, isUcs2Aligned) => {
  let searchEnd = getSearchEnd(end, haystackLength);
  if (encoding === encodings.utf16le) searchEnd -= searchEnd % 2;
  const start = getIndexOfOffset(haystackLength, toIntegerValue(offset), needleLength, isForward);
  if (needleLength === 0) return { answer: MathMin(start, searchEnd) };
  if (haystackLength === 0 || start <= -1) return { answer: -1 };
  let first = start;
  if (!isForward && first >= searchEnd) {
    if (searchEnd === 0) return { answer: -1 };
    first = searchEnd - 1;
  } else if (isForward && first >= searchEnd) {
    return { answer: -1 };
  }
  if (isUcs2Aligned && encoding === encodings.utf16le && isForward) {
    first += first % 2;
    if (first >= searchEnd) return { answer: -1 };
  }
  if ((isForward && needleLength + first > searchEnd) || needleLength > searchEnd) return { answer: -1 };
  return { start: first, end: searchEnd };
};

// nbytes::SearchString over elements of width bytes, giving haystackLength when there is no match.
const searchString = (haystack, haystackLength, needle, needleLength, start, isForward, width) => {
  if (haystackLength < needleLength) return haystackLength;
  const diff = haystackLength - needleLength;
  const matches = (position) => {
    for (let index = 0; index < needleLength * width; index++) {
      if (haystack[position * width + index] !== needle[index]) return false;
    }
    return true;
  };
  if (isForward) {
    for (let position = start; position <= diff; position++) if (matches(position)) return position;
    return haystackLength;
  }
  for (let position = MathMin(start, diff); position >= 0; position--) if (matches(position)) return position;
  return haystackLength;
};

const getNeedleSize = (string, encoding) =>
  encoding === encodings.utf8 || encoding === encodings.buffer
    ? byteLengthUtf8(string)
    : encoding === encodings.utf16le
      ? string.length * 2
      : encoding === encodings.base64 || encoding === encodings.base64url
        ? MathFloor((string.length + 2) / 3) * 4
        : encoding === encodings.hex
          ? MathFloor(string.length / 2)
          : string.length;

const searchBytes = (haystack, needle, range, isForward, encoding) => {
  const needleLength = getLength(needle);
  if (encoding === encodings.utf16le) {
    if (range.end < 2 || needleLength < 2) return -1;
    const result = searchString(haystack, range.end / 2, needle, MathFloor(needleLength / 2), MathFloor(range.start / 2), isForward, 2) * 2;
    return result >= range.end ? -1 : result;
  }
  const result = searchString(haystack, range.end, needle, needleLength, range.start, isForward, 1);
  return result >= range.end ? -1 : result;
};

function indexOfString(view, needle, offset, encoding, isForward, end) {
  const haystack = getViewBytes(view);
  const haystackLength = encoding === encodings.utf16le ? getLength(haystack) - (getLength(haystack) % 2) : getLength(haystack);
  const needleLength = getNeedleSize(needle, encoding);
  const range = getSearchRange(haystackLength, needleLength, offset, end, isForward, encoding, NODE_MINOR >= 11);
  if (range.answer !== undefined) return range.answer;
  if (encoding === encodings.utf16le) {
    if (range.end < 2 || needle.length < 1) return -1;
    const units = ReflectConstruct(Uint8Array, [needle.length * 2]);
    writeString(units, 0, needle.length * 2, needle, encodings.utf16le);
    return searchBytes(haystack, units, range, isForward, encoding);
  }
  const bytes = ReflectConstruct(Uint8Array, [needleLength]);
  writeString(bytes, 0, needleLength, needle, encoding === encodings.ascii ? encodings.latin1 : encoding);
  return searchBytes(haystack, bytes, range, isForward, encoding);
}

function indexOfBuffer(view, needleView, offset, encoding, isForward, end) {
  const haystack = getViewBytes(view);
  const needle = getViewBytes(needleView);
  const range = getSearchRange(getLength(haystack), getLength(needle), offset, end, isForward, encoding, false);
  return range.answer !== undefined ? range.answer : searchBytes(haystack, needle, range, isForward, encoding);
}

function indexOfNumber(view, needle, offset, isForward, end) {
  const bytes = getViewBytes(view);
  const length = getLength(bytes);
  const searchEnd = getSearchEnd(end, length);
  const start = getIndexOfOffset(length, toIntegerValue(offset), 1, isForward);
  if (start <= -1 || length === 0) return -1;
  const value = needle & 0xff;
  if (isForward) {
    if (start >= searchEnd) return -1;
    for (let index = start; index < searchEnd; index++) if (bytes[index] === value) return index;
    return -1;
  }
  for (let index = MathMin(start + 1, searchEnd) - 1; index >= 0; index--) if (bytes[index] === value) return index;
  return -1;
}

function compare(source, target) {
  const a = getViewBytes(source);
  const b = getViewBytes(target);
  const count = MathMin(getLength(a), getLength(b));
  return normalizeCompare(compareBytes(a, 0, b, 0, count), getLength(a), getLength(b));
}

function compareOffset(sourceView, targetView, targetStartValue, sourceStartValue, targetEndValue, sourceEndValue) {
  const source = getViewBytes(sourceView);
  const target = getViewBytes(targetView);
  const targetStart = parseArrayIndex(targetStartValue, 0);
  const sourceStart = parseArrayIndex(sourceStartValue, 0);
  const targetEnd = parseArrayIndex(targetEndValue, getLength(target));
  const sourceEnd = parseArrayIndex(sourceEndValue, getLength(source));
  if (sourceStart > getLength(source)) throwNodeError(RangeError, "ERR_OUT_OF_RANGE", 'The value of "sourceStart" is out of range.');
  if (targetStart > getLength(target)) throwNodeError(RangeError, "ERR_OUT_OF_RANGE", 'The value of "targetStart" is out of range.');
  const count = MathMin(sourceEnd - sourceStart, targetEnd - targetStart, getLength(source) - sourceStart);
  return normalizeCompare(count > 0 ? compareBytes(source, sourceStart, target, targetStart, count) : 0, sourceEnd - sourceStart, targetEnd - targetStart);
}

// CopyImpl, with V8's CopyArrayBufferBytes, which copies nothing into a detached or immutable buffer.
function copy(sourceView, targetView, targetStart, sourceStart, count) {
  const target = getBytes(targetView);
  const source = getBytes(sourceView);
  TypedArrayPrototypeSet(target, TypedArrayPrototypeSubarray(source, sourceStart, sourceStart + count), targetStart);
  return count;
}

// Fill: -1 when the value writes no bytes, -2 when the range is out of bounds.
function fill(view, value, startValue, endValue, encodingName) {
  const bytes = getViewBytes(view);
  const length = getLength(bytes);
  const start = parseArrayIndex(startValue, 0);
  const end = parseArrayIndex(endValue, 0);
  const fillLength = end - start;
  if (start > end || fillLength + start > length) return -2;
  let written = 0;
  if (ArrayBufferIsView(value)) {
    const source = getBytes(value);
    written = getLength(source);
    for (let index = 0; index < MathMin(written, fillLength); index++) bytes[start + index] = source[index];
  } else if (typeof value !== "string") {
    TypedArrayPrototypeFill(bytes, (value >>> 0) & 255, start, end);
    return;
  } else {
    const encoding = getEncoding(encodingName);
    if (encoding === encodings.utf8) {
      written = byteLengthUtf8(value);
      const whole = ReflectConstruct(Uint8Array, [written]);
      writeString(whole, 0, written, value, encoding);
      for (let index = 0; index < MathMin(written, fillLength); index++) bytes[start + index] = whole[index];
    } else if (encoding === encodings.utf16le) {
      written = value.length * 2;
      const whole = ReflectConstruct(Uint8Array, [written]);
      writeString(whole, 0, written, value, encoding);
      for (let index = 0; index < MathMin(written, fillLength); index++) bytes[start + index] = whole[index];
    } else {
      written = writeString(bytes, start, fillLength, value, encoding);
    }
  }
  if (written >= fillLength) return;
  if (written === 0) return -1;
  for (let index = written; index < fillLength; index++) bytes[start + index] = bytes[start + (index % written)];
}

// ParseEncoding, with UTF8 for anything it doesn't name.
const getEncoding = (name) => {
  if (typeof name !== "string") return encodings.utf8;
  const lower = StringPrototypeToLowerCase(name);
  return lower === "utf8" || lower === "utf-8" ? encodings.utf8
    : lower === "ucs2" || lower === "ucs-2" || lower === "utf16le" || lower === "utf-16le" ? encodings.utf16le
    : lower === "latin1" || lower === "binary" ? encodings.latin1
    : lower === "ascii" ? encodings.ascii
    : lower === "base64" ? encodings.base64
    : lower === "base64url" ? encodings.base64url
    : lower === "hex" ? encodings.hex
    : lower === "buffer" ? encodings.buffer
    : encodings.utf8;
};

const getSwap = (size) => function (view) {
  const bytes = getBytes(view);
  const length = getLength(bytes);
  for (let start = 0; start + size <= length; start += size) {
    for (let index = 0; index < size / 2; index++) {
      const byte = bytes[start + index];
      bytes[start + index] = bytes[start + size - 1 - index];
      bytes[start + size - 1 - index] = byte;
    }
  }
};

// simdutf::validate_utf8.
function isUtf8(value) {
  const bytes = getBytes(value);
  const length = getLength(bytes);
  return length === 0 || getUtf8Units(bytes, 0, length).isValid;
}
function isAscii(value) {
  const bytes = getBytes(value);
  const length = getLength(bytes);
  for (let index = 0; index < length; index++) if (bytes[index] >= 0x80) return false;
  return true;
}
function isLatin1(string) {
  for (let index = 0; index < string.length; index++) if (StringPrototypeCharCodeAt(string, index) > 0xff) return false;
  return true;
}
function stringLengthUtf8(value) {
  const bytes = getBytes(value);
  const length = getLength(bytes);
  return length === 0 ? 0 : getUtf8Units(bytes, 0, length).units.length;
}

function byteLengthUtf8Fast(string) {
  return byteLengthUtf8(string);
}

// Btoa: -1 when a code unit is above 0xFF.
function btoa(string) {
  if (typeof string !== "string") throwNotString();
  const bytes = ReflectConstruct(Uint8Array, [string.length]);
  for (let index = 0; index < string.length; index++) {
    const unit = StringPrototypeCharCodeAt(string, index);
    if (unit > 0xff) return -1;
    bytes[index] = unit;
  }
  return encodeBase64(bytes, 0, string.length, BASE64, true);
}

const isAsciiWhitespace = (unit) => unit === 0x20 || unit === 0x09 || unit === 0x0a || unit === 0x0c || unit === 0x0d;

// Atob through simdutf::base64_to_binary: -2 for a character outside base64 or misplaced padding,
// -1 for one digit left over.
function atob(string) {
  if (typeof string !== "string") throwNotString();
  const digits = [];
  let padding = 0;
  for (let index = 0; index < string.length; index++) {
    const unit = StringPrototypeCharCodeAt(string, index);
    if (isAsciiWhitespace(unit)) continue;
    if (unit === 61) {
      padding++;
      continue;
    }
    const digit = unit === 45 || unit === 95 ? -1 : unbase64(unit);
    if (digit < 0 || padding > 0) return -2;
    ArrayPrototypePush(digits, digit);
  }
  if (padding > 2) return -2;
  if (digits.length % 4 === 1) return -1;
  if (padding > 0 && (digits.length === 0 || (digits.length + padding) % 4 !== 0)) return -2;
  const units = [];
  for (let index = 0; index + 1 < digits.length; index += 4) {
    const value = digits[index] * 262144 + digits[index + 1] * 4096 + (digits[index + 2] ?? 0) * 64 + (digits[index + 3] ?? 0);
    ArrayPrototypePush(units, value >> 16);
    if (index + 2 < digits.length) ArrayPrototypePush(units, (value >> 8) & 0xff);
    if (index + 3 < digits.length) ArrayPrototypePush(units, value & 0xff);
  }
  return fromCodeUnits(units, units.length);
}

const binding = {
  byteLengthUtf8: byteLengthUtf8Fast,
  byteLengthUtf8Fast,
  compare,
  compareOffset,
  copy,
  fill,
  isAscii,
  isLatin1,
  isUtf8,
  stringLengthUtf8,
  indexOfBuffer,
  indexOfNumber,
  indexOfString,
  swap16: getSwap(2),
  swap32: getSwap(4),
  swap64: getSwap(8),
  kMaxLength,
  kStringMaxLength,
  atob,
  btoa,
  asciiSlice: getSlice(encodings.ascii),
  base64Slice: getSlice(encodings.base64),
  base64urlSlice: getSlice(encodings.base64url),
  latin1Slice: getSlice(encodings.latin1),
  hexSlice: getSlice(encodings.hex),
  ucs2Slice: getSlice(encodings.utf16le),
  utf8Slice: getSlice(encodings.utf8),
  base64Write: getWrite(encodings.base64),
  base64urlWrite: getWrite(encodings.base64url),
  hexWrite: getWrite(encodings.hex),
  ucs2Write: getWrite(encodings.utf16le),
  asciiWriteStatic: getWrite(encodings.ascii),
  latin1WriteStatic: getWrite(encodings.latin1),
  utf8WriteStatic: getWrite(encodings.utf8),
};
`;
