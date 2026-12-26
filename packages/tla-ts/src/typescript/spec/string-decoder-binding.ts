export const STRING_DECODER_BINDING_PRIMORDIALS = [
  "ArrayBufferIsView",
  "MathMin",
  "ObjectAssign",
  "ObjectGetPrototypeOf",
];

// src/string_decoder.cc, whose encodings the enum of src/node.h numbers.
export const STRING_DECODER_BINDING = `const encodings = ["ascii", "utf8", "base64", "utf16le", "latin1", "hex", "buffer", "base64url"];
const kIncompleteCharactersStart = 0;
const kIncompleteCharactersEnd = 4;
const kMissingBytes = 4;
const kBufferedBytes = 5;
const kEncodingField = 6;
const kNumFields = 7;
const bufferToString = uncurryThis(Buffer.prototype.toString);
const decode = (state, view) => {
  const encoding = encodings[state[kEncodingField]];
  const data = new FastBuffer(libViewGet(view, "buffer"), libViewGet(view, "byteOffset"), view.byteLength);
  let end = data.length;
  if (encoding !== "utf8" && encoding !== "utf16le" && encoding !== "base64" && encoding !== "base64url") {
    return bufferToString(data, encoding, 0, end);
  }
  const fill = (start, count) => {
    for (let index = 0; index < count; index++) state[state[kBufferedBytes] + index] = data[start + index];
  };
  let start = 0;
  let prepend = "";
  if (state[kMissingBytes] > 0) {
    if (encoding === "utf8") {
      for (let index = 0; index < end && index < state[kMissingBytes]; index++) {
        if ((data[index] & 0xc0) !== 0x80) {
          state[kMissingBytes] = 0;
          fill(0, index);
          state[kBufferedBytes] += index;
          start = index;
          break;
        }
      }
    }
    const foundBytes = MathMin(end - start, state[kMissingBytes]);
    fill(start, foundBytes);
    start += foundBytes;
    state[kMissingBytes] -= foundBytes;
    state[kBufferedBytes] += foundBytes;
    if (state[kMissingBytes] === 0) {
      prepend = bufferToString(state, encoding, 0, state[kBufferedBytes]);
      state[kBufferedBytes] = 0;
    }
  }
  if (start === end) return prepend;
  if (encoding === "utf8" && data[end - 1] & 0x80) {
    for (let index = end - 1; ; index--) {
      state[kBufferedBytes]++;
      if ((data[index] & 0xc0) === 0x80) {
        if (state[kBufferedBytes] >= 4 || index === start) {
          state[kBufferedBytes] = 0;
          break;
        }
      } else {
        if ((data[index] & 0xe0) === 0xc0) {
          state[kMissingBytes] = 2;
        } else if ((data[index] & 0xf0) === 0xe0) {
          state[kMissingBytes] = 3;
        } else if ((data[index] & 0xf8) === 0xf0) {
          state[kMissingBytes] = 4;
        } else {
          state[kBufferedBytes] = 0;
          break;
        }
        if (state[kBufferedBytes] >= state[kMissingBytes]) {
          state[kMissingBytes] = 0;
          state[kBufferedBytes] = 0;
        }
        state[kMissingBytes] -= state[kBufferedBytes];
        break;
      }
    }
  } else if (encoding === "utf16le") {
    if ((end - start) % 2 === 1) {
      state[kBufferedBytes] = 1;
      state[kMissingBytes] = 1;
    } else if ((data[end - 1] & 0xfc) === 0xd8) {
      state[kBufferedBytes] = 2;
      state[kMissingBytes] = 2;
    }
  } else if (encoding === "base64" || encoding === "base64url") {
    state[kBufferedBytes] = (end - start) % 3;
    if (state[kBufferedBytes] > 0) state[kMissingBytes] = 3 - state[kBufferedBytes];
  }
  if (state[kBufferedBytes] > 0) {
    end -= state[kBufferedBytes];
    for (let index = 0; index < state[kBufferedBytes]; index++) state[index] = data[end + index];
  }
  return prepend + bufferToString(data, encoding, start, end);
};
const flush = (state) => {
  const encoding = encodings[state[kEncodingField]];
  if (encoding === "utf16le" && state[kBufferedBytes] % 2 === 1) {
    state[kMissingBytes]--;
    state[kBufferedBytes]--;
  }
  if (state[kBufferedBytes] === 0) return "";
  const text = bufferToString(state, encoding, 0, state[kBufferedBytes]);
  state[kMissingBytes] = 0;
  state[kBufferedBytes] = 0;
  return text;
};
const stringDecoderBinding = {
  encodings,
  kIncompleteCharactersStart,
  kIncompleteCharactersEnd,
  kMissingBytes,
  kBufferedBytes,
  kEncodingField,
  kSize: kNumFields,
  decode,
  flush,
};
`;
