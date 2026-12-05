export const BUFFER_BINDING = `const {
  ArrayBuffer,
  ArrayBufferIsView,
  ArrayPrototypePush,
  DataViewPrototypeGetBuffer,
  DataViewPrototypeGetByteLength,
  DataViewPrototypeGetByteOffset,
  MathFloor,
  MathMax,
  MathMin,
  MathTrunc,
  Number,
  RegExpPrototypeExec,
  String,
  StringFromCharCode,
  StringFromCharCodeApply,
  StringFromCodePoint,
  StringPrototypeCharCodeAt,
  StringPrototypeEndsWith,
  StringPrototypeIndexOf,
  StringPrototypeSlice,
  StringPrototypeToLowerCase,
  TypedArrayPrototypeFill,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetByteOffset,
  TypedArrayPrototypeGetLength,
  TypedArrayPrototypeGetSymbolToStringTag,
  TypedArrayPrototypeSet,
  Uint8Array,
} = primordials;
const HEX_DIGITS = "0123456789abcdef";
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const getBytes = (view) => {
  if (!ArrayBufferIsView(view)) return new Uint8Array(view);
  const isTyped = TypedArrayPrototypeGetSymbolToStringTag(view) !== undefined;
  return new Uint8Array(
    isTyped ? TypedArrayPrototypeGetBuffer(view) : DataViewPrototypeGetBuffer(view),
    isTyped ? TypedArrayPrototypeGetByteOffset(view) : DataViewPrototypeGetByteOffset(view),
    isTyped ? TypedArrayPrototypeGetByteLength(view) : DataViewPrototypeGetByteLength(view),
  );
};
const getLength = (bytes) => TypedArrayPrototypeGetLength(bytes);
const getRange = (bytes, start, end) =>
  new Uint8Array(TypedArrayPrototypeGetBuffer(bytes), TypedArrayPrototypeGetByteOffset(bytes) + start, end - start);
const getArray = (source, count) => {
  const array = [];
  for (let index = 0; index < count; index++) ArrayPrototypePush(array, source[index]);
  return array;
};
const getIndex = (value, fallback) => {
  if (value === undefined) return fallback;
  const number = MathTrunc(Number(value));
  if (!(number >= 0)) leave();
  return number;
};
const getUtf8 = (string) => {
  const bytes = [];
  for (let index = 0; index < string.length; index++) {
    let point = StringPrototypeCharCodeAt(string, index);
    if (point >= 0xd800 && point <= 0xdbff && index + 1 < string.length) {
      const next = StringPrototypeCharCodeAt(string, index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        point = (point - 0xd800) * 1024 + next - 0xdc00 + 0x10000;
        index++;
      }
    }
    if (point >= 0xd800 && point <= 0xdfff) point = 0xfffd;
    if (point < 0x80) ArrayPrototypePush(bytes, point);
    else if (point < 0x800) ArrayPrototypePush(bytes, 0xc0 | (point >> 6), 0x80 | (point & 63));
    else if (point < 0x10000) ArrayPrototypePush(bytes, 0xe0 | (point >> 12), 0x80 | ((point >> 6) & 63), 0x80 | (point & 63));
    else ArrayPrototypePush(bytes, 0xf0 | (point >> 18), 0x80 | ((point >> 12) & 63), 0x80 | ((point >> 6) & 63), 0x80 | (point & 63));
  }
  return bytes;
};
const getUtf8Length = (string) => getUtf8(string).length;
const decodeUtf8 = (bytes, start, end) => {
  let text = "";
  let index = start;
  while (index < end) {
    const first = bytes[index];
    if (first < 0x80) {
      text += StringFromCharCode(first);
      index++;
      continue;
    }
    const needed = first >= 0xc2 && first <= 0xdf ? 1 : first >= 0xe0 && first <= 0xef ? 2 : first >= 0xf0 && first <= 0xf4 ? 3 : 0;
    if (needed === 0) {
      text += "�";
      index++;
      continue;
    }
    const lower = first === 0xe0 ? 0xa0 : first === 0xf0 ? 0x90 : 0x80;
    const upper = first === 0xed ? 0x9f : first === 0xf4 ? 0x8f : 0xbf;
    let point = first & (needed === 1 ? 0x1f : needed === 2 ? 0x0f : 0x07);
    let seen = 0;
    let cursor = index + 1;
    while (seen < needed && cursor < end) {
      const byte = bytes[cursor];
      if (byte < (seen === 0 ? lower : 0x80) || byte > (seen === 0 ? upper : 0xbf)) break;
      point = (point << 6) | (byte & 0x3f);
      seen++;
      cursor++;
    }
    if (seen < needed) {
      text += "�";
      index = cursor;
      continue;
    }
    text += StringFromCodePoint(point);
    index = cursor;
  }
  return text;
};
const isValidUtf8 = (bytes) => {
  const length = getLength(bytes);
  const encoded = getUtf8(decodeUtf8(bytes, 0, length));
  if (encoded.length !== length) return false;
  for (let index = 0; index < length; index++) if (encoded[index] !== bytes[index]) return false;
  return true;
};
const encodeBase64 = (bytes, start, end, alphabet, isPadded) => {
  let text = "";
  for (let index = start; index < end; index += 3) {
    const a = bytes[index];
    const b = index + 1 < end ? bytes[index + 1] : 0;
    const c = index + 2 < end ? bytes[index + 2] : 0;
    text += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)];
    text += index + 1 < end ? alphabet[((b & 15) << 2) | (c >> 6)] : isPadded ? "=" : "";
    text += index + 2 < end ? alphabet[c & 63] : isPadded ? "=" : "";
  }
  return text;
};
const decodeBase64 = (string, alphabet) => {
  let text = "";
  for (let index = 0; index < string.length; index++) {
    const code = StringPrototypeCharCodeAt(string, index);
    if (code !== 9 && code !== 10 && code !== 12 && code !== 13 && code !== 32) text += string[index];
  }
  if (text.length % 4 === 0 && StringPrototypeEndsWith(text, "==")) text = StringPrototypeSlice(text, 0, -2);
  else if (text.length % 4 === 0 && StringPrototypeEndsWith(text, "=")) text = StringPrototypeSlice(text, 0, -1);
  if (text.length % 4 === 1) return undefined;
  const bytes = [];
  let bits = 0;
  let count = 0;
  for (let index = 0; index < text.length; index++) {
    const value = StringPrototypeIndexOf(alphabet, text[index]);
    if (value < 0) return undefined;
    bits = (bits << 6) | value;
    count += 6;
    if (count >= 8) {
      count -= 8;
      ArrayPrototypePush(bytes, (bits >> count) & 255);
    }
  }
  return bytes;
};
const writeBytes = (target, offset, bytes, length) => {
  const count = MathMin(bytes.length, length);
  for (let index = 0; index < count; index++) target[offset + index] = bytes[index];
  return count;
};
const writeString = (encoding) => (buffer, string, offsetValue, lengthValue) => {
  const bytes = getBytes(buffer);
  const offset = getIndex(offsetValue, 0);
  if (offset > getLength(bytes)) leave();
  const length = MathMin(getLength(bytes) - offset, getIndex(lengthValue, getLength(bytes) - offset));
  if (length === 0) return 0;
  return writeEncoded(bytes, offset, length, string, encoding);
};
const writeEncoded = (bytes, offset, length, string, encoding) => {
  if (encoding === "latin1") {
    const count = MathMin(length, string.length);
    for (let index = 0; index < count; index++) bytes[offset + index] = StringPrototypeCharCodeAt(string, index) & 255;
    return count;
  }
  if (encoding === "utf8") {
    const encoded = getUtf8(string);
    if (encoded.length <= length) return writeBytes(bytes, offset, encoded, length);
    let written = 0;
    let index = 0;
    while (index < string.length) {
      const unit = StringPrototypeCharCodeAt(string, index);
      const isPair = unit >= 0xd800 && unit <= 0xdbff && index + 1 < string.length && StringPrototypeCharCodeAt(string, index + 1) >= 0xdc00 && StringPrototypeCharCodeAt(string, index + 1) <= 0xdfff;
      const piece = getUtf8(StringPrototypeSlice(string, index, index + (isPair ? 2 : 1)));
      if (written + piece.length > length) break;
      writeBytes(bytes, offset + written, piece, piece.length);
      written += piece.length;
      index += isPair ? 2 : 1;
    }
    return written;
  }
  if (encoding === "ucs2") {
    const count = MathMin(MathFloor(length / 2), string.length);
    for (let index = 0; index < count; index++) {
      const unit = StringPrototypeCharCodeAt(string, index);
      bytes[offset + index * 2] = unit & 255;
      bytes[offset + index * 2 + 1] = unit >> 8;
    }
    return count * 2;
  }
  if (encoding === "hex") {
    let index = 0;
    for (; index < length && index * 2 + 1 < string.length; index++) {
      const high = StringPrototypeIndexOf(HEX_DIGITS, StringPrototypeToLowerCase(string[index * 2]));
      const low = StringPrototypeIndexOf(HEX_DIGITS, StringPrototypeToLowerCase(string[index * 2 + 1]));
      if (high < 0 || low < 0) return index;
      bytes[offset + index] = high * 16 + low;
    }
    return index;
  }
  const decoded = decodeBase64(string, encoding === "base64" ? BASE64_ALPHABET : BASE64URL_ALPHABET);
  if (decoded === undefined || decoded.length > length) leave();
  return writeBytes(bytes, offset, decoded, length);
};
const slice = (encoding) => (buffer, startValue, endValue) => {
  const bytes = getBytes(buffer);
  if (getLength(bytes) === 0) return "";
  const start = getIndex(startValue, 0);
  const end = getIndex(endValue, getLength(bytes));
  if (end <= start) return "";
  if (end > getLength(bytes)) leave();
  if (encoding === "utf8") return decodeUtf8(bytes, start, end);
  if (encoding === "base64") return encodeBase64(bytes, start, end, BASE64_ALPHABET, true);
  if (encoding === "base64url") return encodeBase64(bytes, start, end, BASE64URL_ALPHABET, false);
  let text = "";
  for (let index = start; index < end; index++) {
    if (encoding === "hex") text += HEX_DIGITS[bytes[index] >> 4] + HEX_DIGITS[bytes[index] & 15];
    else if (encoding === "ucs2") {
      if (index + 1 < end) text += StringFromCharCode(bytes[index] | (bytes[index + 1] << 8));
      index++;
    } else text += StringFromCharCode(encoding === "ascii" ? bytes[index] & 127 : bytes[index]);
  }
  return text;
};
const getSign = (value, aLength, bLength) =>
  value !== 0 ? (value > 0 ? 1 : -1) : aLength > bLength ? 1 : aLength < bLength ? -1 : 0;
const compareBytes = (a, aStart, b, bStart, count) => {
  for (let index = 0; index < count; index++) {
    if (a[aStart + index] !== b[bStart + index]) return a[aStart + index] - b[bStart + index];
  }
  return 0;
};
const compare = (a, b) => {
  const left = getBytes(a);
  const right = getBytes(b);
  return getSign(compareBytes(left, 0, right, 0, MathMin(getLength(left), getLength(right))), getLength(left), getLength(right));
};
const compareOffset = (source, target, targetStartValue, sourceStartValue, targetEndValue, sourceEndValue) => {
  const left = getBytes(source);
  const right = getBytes(target);
  const targetStart = getIndex(targetStartValue, 0);
  const sourceStart = getIndex(sourceStartValue, 0);
  const targetEnd = getIndex(targetEndValue, getLength(right));
  const sourceEnd = getIndex(sourceEndValue, getLength(left));
  if (sourceStart > getLength(left) || targetStart > getLength(right) || sourceStart > sourceEnd || targetStart > targetEnd) leave();
  const count = MathMin(sourceEnd - sourceStart, targetEnd - targetStart, getLength(left) - sourceStart);
  return getSign(count > 0 ? compareBytes(left, sourceStart, right, targetStart, count) : 0, sourceEnd - sourceStart, targetEnd - targetStart);
};
const copy = (source, target, targetStart, sourceStart, count) => {
  const from = getBytes(source);
  const start = MathMin(sourceStart, getLength(from));
  TypedArrayPrototypeSet(getBytes(target), getRange(from, start, MathMin(sourceStart + count, getLength(from))), targetStart);
  return count;
};
const ENCODINGS = ["ascii", "utf8", "base64", "ucs2", "latin1", "hex", "buffer", "base64url"];
const getOffset = (length, offset, needleLength, isForward) =>
  offset < 0
    ? offset + length >= 0
      ? length + offset
      : isForward || needleLength === 0
        ? 0
        : -1
    : offset + needleLength <= length
      ? offset
      : needleLength === 0
        ? length
        : isForward
          ? -1
          : length - 1;
const search = (haystack, haystackLength, needle, start, isForward, unit) => {
  const count = needle.length / unit;
  const matches = (position) => {
    for (let index = 0; index < needle.length; index++) if (haystack[position * unit + index] !== needle[index]) return false;
    return true;
  };
  if (isForward) {
    for (let position = start; position + count <= haystackLength; position++) if (matches(position)) return position;
    return haystackLength;
  }
  for (let position = MathMin(start, haystackLength - count); position >= 0; position--) if (matches(position)) return position;
  return haystackLength;
};
const indexOf = (buffer, needle, offsetValue, encoding, isForward, endValue, isString) => {
  const bytes = getBytes(buffer);
  const haystackLength = encoding === "ucs2" && isString ? getLength(bytes) & ~1 : getLength(bytes);
  const needleLength = needle.length;
  let searchEnd = MathMin(MathMax(MathTrunc(endValue), 0), haystackLength);
  if (encoding === "ucs2") searchEnd &= ~1;
  const optOffset = getOffset(haystackLength, MathTrunc(offsetValue), needleLength, isForward);
  if (needleLength === 0) return MathMin(optOffset, searchEnd);
  if (haystackLength === 0 || optOffset <= -1) return -1;
  let offset = optOffset;
  if (!isForward && offset >= searchEnd) {
    if (searchEnd === 0) return -1;
    offset = searchEnd - 1;
  } else if (isForward && offset >= searchEnd) return -1;
  if (encoding === "ucs2" && isForward) {
    offset += offset % 2;
    if (offset >= searchEnd) return -1;
  }
  if ((isForward && needleLength + offset > searchEnd) || needleLength > searchEnd) return -1;
  if (encoding === "ucs2") {
    if (searchEnd < 2 || needleLength < 2) return -1;
    const result = search(bytes, searchEnd / 2, getArray(needle, needleLength & ~1), MathFloor(offset / 2), isForward, 2) * 2;
    return result >= searchEnd ? -1 : result;
  }
  const result = search(bytes, searchEnd, needle, offset, isForward, 1);
  return result >= searchEnd ? -1 : result;
};
const getNeedle = (string, encoding) => {
  if (encoding === "utf8") return getUtf8(string);
  const bytes = new Uint8Array(encoding === "ucs2" ? string.length * 2 : string.length);
  writeEncoded(bytes, 0, getLength(bytes), string, encoding === "ucs2" ? "ucs2" : "latin1");
  return getArray(bytes, getLength(bytes));
};
const indexOfString = (buffer, string, offset, encoding, isForward, end) => {
  const name = ENCODINGS[encoding];
  if (name !== "utf8" && name !== "ucs2" && name !== "latin1" && name !== "ascii") leave();
  return indexOf(buffer, getNeedle(string, name === "ascii" ? "latin1" : name), offset, name, isForward, end, true);
};
const indexOfBuffer = (buffer, needle, offset, encoding, isForward, end) => {
  const bytes = getBytes(needle);
  return indexOf(buffer, getArray(bytes, getLength(bytes)), offset, ENCODINGS[encoding] === "ucs2" ? "ucs2" : "bytes", isForward, end);
};
const indexOfNumber = (buffer, needle, offsetValue, isForward, endValue) => {
  const bytes = getBytes(buffer);
  const optOffset = getOffset(getLength(bytes), MathTrunc(offsetValue), 1, isForward);
  if (optOffset <= -1 || getLength(bytes) === 0) return -1;
  const searchEnd = MathMin(MathMax(MathTrunc(endValue), 0), getLength(bytes));
  const byte = needle & 255;
  if (isForward) {
    for (let index = optOffset; index < searchEnd; index++) if (bytes[index] === byte) return index;
    return -1;
  }
  for (let index = MathMin(optOffset + 1, searchEnd) - 1; index >= 0; index--) if (bytes[index] === byte) return index;
  return -1;
};
const fill = (buffer, value, startValue, endValue, encoding) => {
  const bytes = getBytes(buffer);
  const start = getIndex(startValue, 0);
  const end = getIndex(endValue, 0);
  if (start > end || end > getLength(bytes)) return -2;
  const fillLength = end - start;
  let written;
  if (ArrayBufferIsView(value)) {
    const source = getBytes(value);
    written = getLength(source);
    TypedArrayPrototypeSet(bytes, getRange(source, 0, MathMin(written, fillLength)), start);
  } else if (typeof value !== "string") {
    TypedArrayPrototypeFill(bytes, Number(value) >>> 0 & 255, start, end);
    return undefined;
  } else {
    const name = encoding === undefined ? "utf8" : StringPrototypeToLowerCase(String(encoding));
    const kind = name === "utf8" || name === "utf-8" ? "utf8" : name === "ucs2" || name === "ucs-2" || name === "utf16le" || name === "utf-16le" ? "ucs2" : name === "latin1" || name === "binary" || name === "ascii" ? "latin1" : name === "hex" ? "hex" : leave();
    if (kind === "utf8") {
      const encoded = getUtf8(value);
      written = encoded.length;
      writeBytes(bytes, start, encoded, MathMin(written, fillLength));
    } else if (kind === "ucs2") {
      written = value.length * 2;
      const encoded = new Uint8Array(written);
      writeEncoded(encoded, 0, written, value, "ucs2");
      TypedArrayPrototypeSet(bytes, getRange(encoded, 0, MathMin(written, fillLength)), start);
    } else {
      written = writeEncoded(bytes, start, fillLength, value, kind);
    }
  }
  if (written >= fillLength) return undefined;
  if (written === 0) return -1;
  for (let index = written; index < fillLength; index++) bytes[start + index] = bytes[start + (index % written)];
  return undefined;
};
const swap = (size) => (buffer) => {
  const bytes = getBytes(buffer);
  if (getLength(bytes) % size !== 0) leave();
  for (let index = 0; index + size <= getLength(bytes); index += size) {
    for (let low = 0; low < size / 2; low++) {
      const temporary = bytes[index + low];
      bytes[index + low] = bytes[index + size - 1 - low];
      bytes[index + size - 1 - low] = temporary;
    }
  }
};
const btoa = (input) => {
  const codes = [];
  for (let index = 0; index < input.length; index++) {
    const code = StringPrototypeCharCodeAt(input, index);
    if (code > 255) return -1;
    ArrayPrototypePush(codes, code);
  }
  return encodeBase64(codes, 0, input.length, BASE64_ALPHABET, true);
};
const atob = (input) => {
  const decoded = decodeBase64(input, BASE64_ALPHABET);
  return decoded === undefined ? leave() : StringFromCharCodeApply(decoded);
};
const createUnsafeArrayBuffer = (size) => new ArrayBuffer(size);
const arrayBufferAlignedOffset = () => 0;
const isAscii = (view) => {
  const bytes = getBytes(view);
  for (let index = 0; index < getLength(bytes); index++) if (bytes[index] >= 128) return false;
  return true;
};
const binding = {
  byteLengthUtf8: getUtf8Length,
  byteLengthUtf8Fast: () => -1,
  compare,
  compareOffset,
  copy,
  fill,
  isAscii,
  isLatin1: (string) => RegExpPrototypeExec(/[^\\u0000-ÿ]/, string) === null,
  isUtf8: (view) => isValidUtf8(getBytes(view)),
  stringLengthUtf8: (view) => decodeUtf8(getBytes(view), 0, getLength(getBytes(view))).length,
  indexOfBuffer,
  indexOfNumber,
  indexOfString,
  swap16: swap(2),
  swap32: swap(4),
  swap64: swap(8),
  atob,
  btoa,
  asciiSlice: slice("ascii"),
  base64Slice: slice("base64"),
  base64urlSlice: slice("base64url"),
  latin1Slice: slice("latin1"),
  hexSlice: slice("hex"),
  ucs2Slice: slice("ucs2"),
  utf8Slice: slice("utf8"),
  base64Write: writeString("base64"),
  base64urlWrite: writeString("base64url"),
  hexWrite: writeString("hex"),
  ucs2Write: writeString("ucs2"),
  asciiWriteStatic: writeString("latin1"),
  latin1WriteStatic: writeString("latin1"),
  utf8WriteStatic: writeString("utf8"),
  createUnsafeArrayBuffer,
  arrayBufferAlignedOffset,
  setDetachKey: () => {},
};
const DECODER_ENCODINGS = ["ascii", "utf8", "base64", "ucs2", "latin1", "hex", "buffer", "base64url"];
const makeString = (bytes, start, end, encoding) => slice(encoding === "ucs2" ? "ucs2" : encoding)(bytes, start, end);
const decode = (stateBuffer, chunk) => {
  const state = getBytes(stateBuffer);
  const encoding = DECODER_ENCODINGS[state[6]];
  const data = getBytes(chunk);
  let offset = 0;
  let nread = getLength(data);
  if (encoding !== "utf8" && encoding !== "ucs2" && encoding !== "base64" && encoding !== "base64url") {
    return makeString(data, 0, nread, encoding);
  }
  let prepend;
  let body;
  if (state[4] > 0) {
    if (encoding === "utf8") {
      for (let index = 0; index < nread && index < state[4]; ++index) {
        if ((data[index] & 0xc0) !== 0x80) {
          state[4] = 0;
          TypedArrayPrototypeSet(state, getRange(data, 0, index), state[5]);
          state[5] += index;
          offset += index;
          nread -= index;
          break;
        }
      }
    }
    const found = MathMin(nread, state[4]);
    TypedArrayPrototypeSet(state, getRange(data, offset, offset + found), state[5]);
    offset += found;
    nread -= found;
    state[4] -= found;
    state[5] += found;
    if (state[4] === 0) {
      prepend = makeString(state, 0, state[5], encoding);
      state[5] = 0;
    }
  }
  if (nread === 0) {
    body = prepend ?? "";
    prepend = undefined;
  } else {
    if (encoding === "utf8" && data[offset + nread - 1] & 0x80) {
      for (let index = nread - 1; ; --index) {
        state[5]++;
        if ((data[offset + index] & 0xc0) === 0x80) {
          if (state[5] >= 4 || index === 0) {
            state[5] = 0;
            break;
          }
        } else {
          const lead = data[offset + index];
          if ((lead & 0xe0) === 0xc0) state[4] = 2;
          else if ((lead & 0xf0) === 0xe0) state[4] = 3;
          else if ((lead & 0xf8) === 0xf0) state[4] = 4;
          else {
            state[5] = 0;
            break;
          }
          if (state[5] >= state[4]) {
            state[4] = 0;
            state[5] = 0;
          }
          state[4] -= state[5];
          break;
        }
      }
    } else if (encoding === "ucs2") {
      if (nread % 2 === 1) {
        state[5] = 1;
        state[4] = 1;
      } else if ((data[offset + nread - 1] & 0xfc) === 0xd8) {
        state[5] = 2;
        state[4] = 2;
      }
    } else if (encoding === "base64" || encoding === "base64url") {
      state[5] = nread % 3;
      if (state[5] > 0) state[4] = 3 - state[5];
    }
    if (state[5] > 0) {
      nread -= state[5];
      TypedArrayPrototypeSet(state, getRange(data, offset + nread, offset + nread + state[5]), 0);
    }
    body = nread > 0 ? makeString(data, offset, offset + nread, encoding) : "";
  }
  return prepend === undefined ? body : prepend + body;
};
const flush = (stateBuffer) => {
  const state = getBytes(stateBuffer);
  const encoding = DECODER_ENCODINGS[state[6]];
  if (encoding === "ucs2" && state[5] % 2 === 1) {
    state[4]--;
    state[5]--;
  }
  if (state[5] === 0) return "";
  const text = makeString(state, 0, state[5], encoding);
  state[4] = 0;
  state[5] = 0;
  return text;
};
`;
