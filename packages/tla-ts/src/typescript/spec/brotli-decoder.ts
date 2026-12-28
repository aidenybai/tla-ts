// Node's binding to brotli's decoder at v26.15.1: src/node_zlib.cc and deps/brotli's c/dec/decode.c, huffman.c, bit_reader.c and c/common/transform.c, context.c.
export const BROTLI_DECODER = String.raw`const BROTLI_OPERATION_FINISH = 2, BROTLI_DECODER_PARAM_LARGE_WINDOW = 1;
const BROTLI_SUCCESS = 1, NEEDS_MORE_INPUT = 2, NEEDS_MORE_OUTPUT = 3;
const EXUBERANT_NIBBLE = -1, RESERVED = -2, EXUBERANT_META_NIBBLE = -3, SIMPLE_HUFFMAN_ALPHABET = -4, SIMPLE_HUFFMAN_SAME = -5, CL_SPACE = -6, HUFFMAN_SPACE = -7, CONTEXT_MAP_REPEAT = -8;
const BLOCK_LENGTH_1 = -9, BLOCK_LENGTH_2 = -10, TRANSFORM = -11, DICTIONARY = -12, WINDOW_BITS = -13, PADDING_1 = -14, PADDING_2 = -15, DISTANCE = -16, BLOCK_SWITCH = -17, COMPOUND_DICTIONARY = -18;
const BROTLI_ERROR_NAMES = [, "FORMAT_EXUBERANT_NIBBLE", "FORMAT_RESERVED", "FORMAT_EXUBERANT_META_NIBBLE", "FORMAT_SIMPLE_HUFFMAN_ALPHABET", "FORMAT_SIMPLE_HUFFMAN_SAME", "FORMAT_CL_SPACE", "FORMAT_HUFFMAN_SPACE", "FORMAT_CONTEXT_MAP_REPEAT", "FORMAT_BLOCK_LENGTH_1", "FORMAT_BLOCK_LENGTH_2", "FORMAT_TRANSFORM", "FORMAT_DICTIONARY", "FORMAT_WINDOW_BITS", "FORMAT_PADDING_1", "FORMAT_PADDING_2", "FORMAT_DISTANCE", "FORMAT_BLOCK_SWITCH", "COMPOUND_DICTIONARY"];
const UNINITED = 0, LARGE_WINDOW_BITS = 1, INITIALIZE = 2, METABLOCK_BEGIN = 3, METABLOCK_HEADER = 4, METABLOCK_HEADER_2 = 5, CONTEXT_MODES = 6, COMMAND_BEGIN = 7, COMMAND_INNER = 8, COMMAND_POST_DECODE_LITERALS = 9, COMMAND_POST_WRAP_COPY = 10;
const UNCOMPRESSED = 11, METADATA = 12, COMMAND_INNER_WRITE = 13, METABLOCK_DONE = 14, COMMAND_POST_WRITE_1 = 15, COMMAND_POST_WRITE_2 = 16, BEFORE_COMPRESSED_METABLOCK_HEADER = 17, HUFFMAN_CODE_0 = 18, HUFFMAN_CODE_1 = 19, HUFFMAN_CODE_2 = 20, HUFFMAN_CODE_3 = 21;
const CONTEXT_MAP_1 = 22, CONTEXT_MAP_2 = 23, TREE_GROUP = 24, BEFORE_COMPRESSED_METABLOCK_BODY = 25, BROTLI_DONE = 26;
const HEADER_NONE = 0, HEADER_EMPTY = 1, HEADER_NIBBLES = 2, HEADER_SIZE = 3, HEADER_UNCOMPRESSED = 4, HEADER_RESERVED = 5, HEADER_BYTES = 6, HEADER_METADATA = 7;
const MAP_NONE = 0, MAP_READ_PREFIX = 1, MAP_HUFFMAN = 2, MAP_DECODE = 3, MAP_TRANSFORM = 4;
const HUFFMAN_NONE = 0, HUFFMAN_SIMPLE_SIZE = 1, HUFFMAN_SIMPLE_READ = 2, HUFFMAN_SIMPLE_BUILD = 3, HUFFMAN_COMPLEX = 4, HUFFMAN_LENGTH_SYMBOLS = 5;
const UINT8_NONE = 0, UINT8_SHORT = 1, UINT8_LONG = 2;
const HUFFMAN_TABLE_BITS = 8, MAX_CODE_LENGTH = 15, CODE_LENGTH_CODES = 18, RING_BUFFER_SLACK = 542, MAX_ALLOWED_DISTANCE = 0x7ffffffc, BLOCK_SIZE_CAP = 1 << 24;
const MAX_SIZE_258 = 632, MAX_SIZE_26 = 396, MAX_SIZE_272 = 646;
const CODE_LENGTH_ORDER = [1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const CODE_LENGTH_PREFIX_LENGTH = [2, 2, 2, 3, 2, 2, 2, 4, 2, 2, 2, 3, 2, 2, 2, 4];
const CODE_LENGTH_PREFIX_VALUE = [0, 4, 3, 2, 0, 4, 3, 1, 0, 4, 3, 2, 0, 4, 3, 5];
const BLOCK_LENGTH_OFFSET = [1, 5, 9, 13, 17, 25, 33, 41, 49, 65, 81, 97, 113, 145, 177, 209, 241, 305, 369, 497, 753, 1265, 2289, 4337, 8433, 16625];
const BLOCK_LENGTH_BITS = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 24];
const INSERT_LENGTH_BITS = [0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 12, 14, 24];
const INSERT_LENGTH_OFFSET = [0, 1, 2, 3, 4, 5, 6, 8, 10, 14, 18, 26, 34, 50, 66, 98, 130, 194, 322, 578, 1090, 2114, 6210, 22594];
const COPY_LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10, 24];
const COPY_LENGTH_OFFSET = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 18, 22, 30, 38, 54, 70, 102, 134, 198, 326, 582, 1094, 2118];
const COMMAND_CELLS = [0, 1, 0, 1, 8, 9, 2, 16, 10, 17, 18];
const AFFIXES = [" ", ", ", " of the ", " of ", "s ", ".", " and ", " in ", "\"", " to ", "\">", "\n", ". ", "]", " for ", " a ", " that ", "'", " with ", " from ", " by ", "(", ". The ", " on ", " as ", " is ", "ing ", "\n\t", ":", "ed ", "=\"", " at ", "ly ", ",", "='", ".com/", ". This ", " not ", "er ", "al ", "ful ", "ive ", "less ", "est ", "ize ", "\xc2\xa0", "ous ", " the ", "e ", ""];
const UPPERCASE_FIRST = 10, UPPERCASE_ALL = 11, OMIT_LAST_9 = 9, OMIT_FIRST_1 = 12;
const TRANSFORMS = [49, 0, 49, 49, 0, 0, 0, 0, 0, 49, 12, 49, 49, 10, 0, 49, 0, 47, 0, 0, 49, 4, 0, 0, 49, 0, 3, 49, 10, 49, 49, 0, 6, 49, 13, 49, 49, 1, 49, 1, 0, 0, 49, 0, 1, 0, 10, 0, 49, 0, 7, 49, 0, 9, 48, 0, 0, 49, 0, 8, 49, 0, 5, 49, 0, 10, 49, 0, 11, 49, 3, 49, 49, 0, 13, 49, 0, 14, 49, 14, 49, 49, 2, 49, 49, 0, 15, 49, 0, 16, 0, 10, 49, 49, 0, 12, 5, 0, 49, 0, 0, 1, 49, 15, 49, 49, 0, 18, 49, 0, 17, 49, 0, 19, 49, 0, 20, 49, 16, 49, 49, 17, 49, 47, 0, 49, 49, 4, 49, 49, 0, 22, 49, 11, 49, 49, 0, 23, 49, 0, 24, 49, 0, 25, 49, 7, 49, 49, 1, 26, 49, 0, 27, 49, 0, 28, 0, 0, 12, 49, 0, 29, 49, 20, 49, 49, 18, 49, 49, 6, 49, 49, 0, 21, 49, 10, 1, 49, 8, 49, 49, 0, 31, 49, 0, 32, 47, 0, 3, 49, 5, 49, 49, 9, 49, 0, 10, 1, 49, 10, 8, 5, 0, 21, 49, 11, 0, 49, 10, 10, 49, 0, 30, 0, 0, 5, 35, 0, 49, 47, 0, 2, 49, 10, 17, 49, 0, 36, 49, 0, 33, 5, 0, 0, 49, 10, 21, 49, 10, 5, 49, 0, 37, 0, 0, 30, 49, 0, 38, 0, 11, 0, 49, 0, 39, 0, 11, 49, 49, 0, 34, 49, 11, 8, 49, 10, 12, 0, 0, 21, 49, 0, 40, 0, 10, 12, 49, 0, 41, 49, 0, 42, 49, 11, 17, 49, 0, 43, 0, 10, 5, 49, 11, 10, 0, 0, 34, 49, 10, 33, 49, 0, 44, 49, 11, 5, 45, 0, 49, 0, 0, 33, 49, 10, 30, 49, 11, 30, 49, 0, 46, 49, 11, 1, 49, 10, 34, 0, 10, 33, 0, 11, 30, 0, 11, 1, 49, 11, 33, 49, 11, 21, 49, 11, 12, 0, 11, 5, 49, 11, 34, 0, 11, 12, 0, 10, 30, 0, 11, 34, 0, 10, 34];


const setInput = (state, input, nextIn, availIn) => {
  state.input = input;
  state.nextIn = nextIn;
  state.lastIn = nextIn + availIn;
};
const pullByte = (state) => {
  if (state.nextIn === state.lastIn) return false;
  state.hold |= state.input[state.nextIn++] << state.bitCount;
  state.bitCount += 8;
  return true;
};
const warmupBitReader = (state) => {
  if (state.bitCount !== 0) return true;
  state.hold = 0;
  return pullByte(state);
};
const dropBits = (state, count) => {
  state.bitCount -= count;
  state.hold >>>= count;
};
const takeBits = (state, count) => {
  const value = state.hold & ((1 << count) - 1);
  dropBits(state, count);
  return value;
};
const safeGetBits = (state, count) => {
  while (state.bitCount < count) if (!pullByte(state)) return -1;
  return state.hold & ((1 << count) - 1);
};
const safeReadBits = (state, count) => {
  while (state.bitCount < count) if (!pullByte(state)) return -1;
  return takeBits(state, count);
};
const saveBitReader = (state) => {
  state.savedHold = state.hold;
  state.savedBitCount = state.bitCount;
  state.savedNextIn = state.nextIn;
};
const restoreBitReader = (state) => {
  state.hold = state.savedHold;
  state.bitCount = state.savedBitCount;
  state.nextIn = state.savedNextIn;
};
const safeReadBits32 = (state, count) => {
  if (count <= 24) return safeReadBits(state, count);
  const hold = state.hold, bitCount = state.bitCount, nextIn = state.nextIn;
  const low = safeReadBits(state, 16), high = low < 0 ? -1 : safeReadBits(state, count - 16);
  if (high >= 0) return low + high * 65536;
  state.hold = hold;
  state.bitCount = bitCount;
  state.nextIn = nextIn;
  return -1;
};
const unloadBitReader = (state) => {
  const unused = state.bitCount >> 3;
  state.nextIn -= unused;
  state.bitCount -= unused << 3;
  state.hold &= (1 << state.bitCount) - 1;
};
const jumpToByteBoundary = (state) => takeBits(state, state.bitCount & 7) === 0;
const getRemainingBytes = (state) => state.lastIn - state.nextIn + (state.bitCount >> 3);
const copyInput = (state, target, targetStart, count) => {
  let position = targetStart, left = count;
  for (; state.bitCount >= 8 && left > 0; left--) target[position++] = takeBits(state, 8);
  copyBytes(target, position, state.input, state.nextIn, left);
  state.nextIn += left;
};

const reverseByte = (byte) => {
  const pairs = ((byte & 0x55) << 1) | ((byte >> 1) & 0x55);
  const nibbles = ((pairs & 0x33) << 2) | ((pairs >> 2) & 0x33);
  return ((nibbles & 15) << 4) | (nibbles >> 4);
};
const replicateValue = (table, start, step, size, code) => {
  let end = size;
  do {
    end -= step;
    table[start + end] = code;
  } while (end > 0);
};
const getNextTableBits = (counts, length) => {
  let bits = length, left = 1 << (length - HUFFMAN_TABLE_BITS);
  while (bits < MAX_CODE_LENGTH) {
    left -= counts[bits];
    if (left <= 0) break;
    bits++;
    left <<= 1;
  }
  return bits - HUFFMAN_TABLE_BITS;
};
const repeatTable = (table, start, size, goal) => {
  for (let length = size; length !== goal; length <<= 1) TypedArrayPrototypeCopyWithin(table, start + length, start, start + length);
};
const buildCodeLengthsTable = (table, codeLengths, counts) => {
  const sorted = [], offsets = [CODE_LENGTH_CODES - 1];
  let symbol = -1;
  for (let bits = 1; bits <= 5; bits++) {
    symbol += counts[bits];
    offsets[bits] = symbol;
  }
  for (symbol = CODE_LENGTH_CODES - 1; symbol >= 0; symbol--) sorted[offsets[codeLengths[symbol]]--] = symbol;
  if (offsets[0] === 0) {
    TypedArrayPrototypeFill(table, sorted[0] << 4);
    return;
  }
  let key = 0;
  symbol = 0;
  for (let bits = 1; bits <= 5; bits++) {
    for (let count = counts[bits]; count !== 0; count--) {
      replicateValue(table, reverseByte(key), 1 << bits, 32, (sorted[symbol++] << 4) | bits);
      key += 256 >> bits;
    }
  }
};
const buildHuffmanTable = (codes, root, symbolLists, counts) => {
  let maxLength = MAX_CODE_LENGTH;
  while (symbolLists[maxLength] === 0xffff) maxLength--;
  let tableBits = maxLength < HUFFMAN_TABLE_BITS ? maxLength : HUFFMAN_TABLE_BITS, tableSize = 1 << tableBits, key = 0;
  for (let bits = 1; bits <= tableBits; bits++) {
    let symbol = bits;
    for (let count = counts[bits]; count !== 0; count--) {
      const next = symbolLists[symbol];
      symbol = next + 16;
      replicateValue(codes, root + reverseByte(key), 1 << bits, tableSize, (next << 4) | bits);
      key += 256 >> bits;
    }
  }
  repeatTable(codes, root, tableSize, 256);
  tableSize = 256;
  let table = root, totalSize = 256, subKey = 256;
  for (let length = HUFFMAN_TABLE_BITS + 1; length <= maxLength; length++) {
    const bits = length - HUFFMAN_TABLE_BITS;
    let symbol = length;
    for (; counts[length] !== 0; counts[length]--) {
      if (subKey === 256) {
        table += tableSize;
        tableBits = getNextTableBits(counts, length);
        tableSize = 1 << tableBits;
        totalSize += tableSize;
        subKey = reverseByte(key++);
        codes[root + subKey] = ((table - root - subKey) << 4) | (tableBits + HUFFMAN_TABLE_BITS);
        subKey = 0;
      }
      const next = symbolLists[symbol];
      symbol = next + 16;
      replicateValue(codes, table + reverseByte(subKey), 1 << bits, tableSize, (next << 4) | bits);
      subKey += 256 >> bits;
    }
  }
  return totalSize;
};
const buildSimpleHuffmanTable = (codes, start, values, lastSymbol) => {
  const swapUnsorted = (first, second) => {
    const value = values[first];
    if (values[second] >= value) return;
    values[first] = values[second];
    values[second] = value;
  };
  let lengths = [0];
  let order = [0];
  switch (lastSymbol) {
    case 1:
      swapUnsorted(0, 1);
      lengths = [1, 1];
      order = [0, 1];
      break;
    case 2:
      swapUnsorted(1, 2);
      lengths = [1, 2, 1, 2];
      order = [0, 1, 0, 2];
      break;
    case 3:
      for (let first = 0; first < 3; first++) for (let second = first + 1; second < 4; second++) swapUnsorted(first, second);
      lengths = [2, 2, 2, 2];
      order = [0, 2, 1, 3];
      break;
    case 4:
      swapUnsorted(2, 3);
      lengths = [1, 2, 1, 3, 1, 2, 1, 3];
      order = [0, 1, 0, 2, 0, 1, 0, 3];
      break;
  }
  for (let index = 0; index < lengths.length; index++) codes[start + index] = (values[order[index]] << 4) | lengths[index];
  repeatTable(codes, start, lengths.length, 256);
  return 256;
};

const safeReadSymbol = (state, codes, start) => {
  while (state.bitCount < 15) if (!pullByte(state)) return safeDecodeSymbol(state, codes, start);
  let index = start + (state.hold & 255), code = codes[index], bits = code & 15;
  if (bits > HUFFMAN_TABLE_BITS) {
    dropBits(state, HUFFMAN_TABLE_BITS);
    index += (code >> 4) + (state.hold & ((1 << (bits - HUFFMAN_TABLE_BITS)) - 1));
    code = codes[index];
    bits = code & 15;
  }
  dropBits(state, bits);
  return code >> 4;
};
const safeDecodeSymbol = (state, codes, start) => {
  const available = state.bitCount;
  if (available === 0) return (codes[start] & 15) === 0 ? codes[start] >> 4 : -1;
  const index = start + (state.hold & 255), code = codes[index], bits = code & 15;
  if (bits <= HUFFMAN_TABLE_BITS) {
    if (bits > available) return -1;
    dropBits(state, bits);
    return code >> 4;
  }
  if (available <= HUFFMAN_TABLE_BITS) return -1;
  const longer = codes[index + (code >> 4) + ((state.hold & ((1 << bits) - 1)) >> HUFFMAN_TABLE_BITS)];
  if (available - HUFFMAN_TABLE_BITS < (longer & 15)) return -1;
  dropBits(state, HUFFMAN_TABLE_BITS + (longer & 15));
  return longer >> 4;
};

const decodeWindowBits = (state) => {
  const isLarge = state.isLargeWindow;
  state.isLargeWindow = false;
  state.windowBits = 16;
  if (takeBits(state, 1) === 0) return BROTLI_SUCCESS;
  let bits = takeBits(state, 3);
  if (bits !== 0) {
    state.windowBits = 17 + bits;
    return BROTLI_SUCCESS;
  }
  bits = takeBits(state, 3);
  if (bits === 1) {
    if (!isLarge || takeBits(state, 1) === 1) return WINDOW_BITS;
    state.isLargeWindow = true;
    return BROTLI_SUCCESS;
  }
  state.windowBits = bits !== 0 ? 8 + bits : 17;
  return BROTLI_SUCCESS;
};
const decodeVarLenUint8 = (state) => {
  let bits = 0;
  switch (state.uint8Step) {
    case UINT8_NONE:
      bits = safeReadBits(state, 1);
      if (bits < 0) return NEEDS_MORE_INPUT;
      if (bits === 0) {
        state.decoded = 0;
        return BROTLI_SUCCESS;
      }
    case UINT8_SHORT:
      bits = safeReadBits(state, 3);
      if (bits < 0) {
        state.uint8Step = UINT8_SHORT;
        return NEEDS_MORE_INPUT;
      }
      if (bits === 0) {
        state.decoded = 1;
        state.uint8Step = UINT8_NONE;
        return BROTLI_SUCCESS;
      }
      state.decoded = bits;
    default:
      bits = safeReadBits(state, state.decoded);
      if (bits < 0) {
        state.uint8Step = UINT8_LONG;
        return NEEDS_MORE_INPUT;
      }
      state.decoded = (1 << state.decoded) + bits;
      state.uint8Step = UINT8_NONE;
      return BROTLI_SUCCESS;
  }
};
const readMetaBlockSize = (state, width, minimum, error) => {
  for (let index = state.loopCounter; index < state.sizeNibbles; index++) {
    const bits = safeReadBits(state, width);
    if (bits < 0) {
      state.loopCounter = index;
      return NEEDS_MORE_INPUT;
    }
    if (index + 1 === state.sizeNibbles && state.sizeNibbles > minimum && bits === 0) return error;
    state.metaBlockRemaining |= bits << (index * width);
  }
  return BROTLI_SUCCESS;
};
const decodeMetaBlockLength = (state) => {
  let bits = 0;
  for (;;) {
    switch (state.headerStep) {
      case HEADER_NONE:
        bits = safeReadBits(state, 1);
        if (bits < 0) return NEEDS_MORE_INPUT;
        state.isLastMetaBlock = bits === 1;
        state.metaBlockRemaining = 0;
        state.isUncompressed = false;
        state.isMetadata = false;
        if (!state.isLastMetaBlock) {
          state.headerStep = HEADER_NIBBLES;
          break;
        }
        state.headerStep = HEADER_EMPTY;
      case HEADER_EMPTY:
        bits = safeReadBits(state, 1);
        if (bits < 0) return NEEDS_MORE_INPUT;
        if (bits === 1) {
          state.headerStep = HEADER_NONE;
          return BROTLI_SUCCESS;
        }
        state.headerStep = HEADER_NIBBLES;
      case HEADER_NIBBLES:
        bits = safeReadBits(state, 2);
        if (bits < 0) return NEEDS_MORE_INPUT;
        state.sizeNibbles = bits + 4;
        state.loopCounter = 0;
        if (bits === 3) {
          state.isMetadata = true;
          state.headerStep = HEADER_RESERVED;
          break;
        }
        state.headerStep = HEADER_SIZE;
      case HEADER_SIZE: {
        const result = readMetaBlockSize(state, 4, 4, EXUBERANT_NIBBLE);
        if (result !== BROTLI_SUCCESS) return result;
        state.headerStep = HEADER_UNCOMPRESSED;
      }
      case HEADER_UNCOMPRESSED:
        if (!state.isLastMetaBlock) {
          bits = safeReadBits(state, 1);
          if (bits < 0) return NEEDS_MORE_INPUT;
          state.isUncompressed = bits === 1;
        }
        state.metaBlockRemaining++;
        state.headerStep = HEADER_NONE;
        return BROTLI_SUCCESS;
      case HEADER_RESERVED:
        bits = safeReadBits(state, 1);
        if (bits < 0) return NEEDS_MORE_INPUT;
        if (bits !== 0) return RESERVED;
        state.headerStep = HEADER_BYTES;
      case HEADER_BYTES:
        bits = safeReadBits(state, 2);
        if (bits < 0) return NEEDS_MORE_INPUT;
        if (bits === 0) {
          state.headerStep = HEADER_NONE;
          return BROTLI_SUCCESS;
        }
        state.sizeNibbles = bits;
        state.headerStep = HEADER_METADATA;
      case HEADER_METADATA: {
        const result = readMetaBlockSize(state, 8, 1, EXUBERANT_META_NIBBLE);
        if (result !== BROTLI_SUCCESS) return result;
        state.metaBlockRemaining++;
        state.headerStep = HEADER_NONE;
        return BROTLI_SUCCESS;
      }
    }
  }
};

const readSimpleHuffmanSymbols = (state, maxSize, sizeLimit) => {
  const width = maxSize === 1 ? 0 : 32 - MathClz32(maxSize - 1), last = state.symbol, symbols = state.symbolLists;
  for (let index = state.subLoopCounter; index <= last; index++) {
    const value = safeReadBits(state, width);
    if (value < 0) {
      state.subLoopCounter = index;
      state.huffmanStep = HUFFMAN_SIMPLE_READ;
      return NEEDS_MORE_INPUT;
    }
    if (value >= sizeLimit) return SIMPLE_HUFFMAN_ALPHABET;
    symbols[index] = value;
  }
  for (let index = 0; index < last; index++) for (let other = index + 1; other <= last; other++) if (symbols[index] === symbols[other]) return SIMPLE_HUFFMAN_SAME;
  return BROTLI_SUCCESS;
};
const processSingleCodeLength = (state, length) => {
  state.repeat = 0;
  if (length !== 0) {
    state.symbolLists[state.nextSymbol[length]] = state.symbol;
    state.nextSymbol[length] = state.symbol + 16;
    state.previousCodeLength = length;
    state.space -= 32768 >> length;
    state.codeLengthCounts[length]++;
  }
  state.symbol++;
};
const processRepeatedCodeLength = (state, length, delta, alphabetSize) => {
  const isPrevious = length === 16, newLength = isPrevious ? state.previousCodeLength : 0;
  if (state.repeatCodeLength !== newLength) {
    state.repeat = 0;
    state.repeatCodeLength = newLength;
  }
  const oldRepeat = state.repeat;
  if (oldRepeat > 0) state.repeat = (oldRepeat - 2) << (isPrevious ? 2 : 3);
  state.repeat += delta + 3;
  const count = state.repeat - oldRepeat;
  if (state.symbol + count > alphabetSize) {
    state.symbol = alphabetSize;
    state.space = 0xfffff;
    return;
  }
  if (newLength === 0) {
    state.symbol += count;
    return;
  }
  const last = state.symbol + count;
  let next = state.nextSymbol[newLength];
  for (let symbol = state.symbol; symbol < last; symbol++) {
    state.symbolLists[next] = symbol;
    next = symbol + 16;
  }
  state.symbol = last;
  state.nextSymbol[newLength] = next;
  state.space -= count << (15 - newLength);
  state.codeLengthCounts[newLength] += count;
};
const safeReadSymbolCodeLengths = (state, alphabetSize) => {
  let isByteNeeded = false;
  while (state.symbol < alphabetSize && state.space !== 0) {
    if (isByteNeeded && !pullByte(state)) return NEEDS_MORE_INPUT;
    isByteNeeded = false;
    const available = state.bitCount, code = state.codeLengthTable[available === 0 ? 0 : state.hold & 31], bits = code & 15, length = code >> 4;
    if (bits > available) {
      isByteNeeded = true;
    } else if (length < 16) {
      dropBits(state, bits);
      processSingleCodeLength(state, length);
    } else {
      const extraBits = length - 14;
      if (available < bits + extraBits) {
        isByteNeeded = true;
        continue;
      }
      const delta = (state.hold >> bits) & ((1 << extraBits) - 1);
      dropBits(state, bits + extraBits);
      processRepeatedCodeLength(state, length, delta, alphabetSize);
    }
  }
  return BROTLI_SUCCESS;
};
const readCodeLengthCodeLengths = (state) => {
  let count = state.repeat, space = state.space;
  for (let index = state.subLoopCounter; index < CODE_LENGTH_CODES; index++) {
    let bits = safeGetBits(state, 4);
    if (bits < 0) {
      bits = state.bitCount === 0 ? 0 : state.hold & 15;
      if (CODE_LENGTH_PREFIX_LENGTH[bits] > state.bitCount) {
        state.subLoopCounter = index;
        state.repeat = count;
        state.space = space;
        state.huffmanStep = HUFFMAN_COMPLEX;
        return NEEDS_MORE_INPUT;
      }
    }
    const value = CODE_LENGTH_PREFIX_VALUE[bits];
    dropBits(state, CODE_LENGTH_PREFIX_LENGTH[bits]);
    state.codeLengths[CODE_LENGTH_ORDER[index]] = value;
    if (value !== 0) {
      space -= 32 >> value;
      count++;
      state.codeLengthCounts[value]++;
      if (space <= 0) break;
    }
  }
  return count === 1 || space === 0 ? BROTLI_SUCCESS : CL_SPACE;
};
const readHuffmanCode = (state, maxSize, sizeLimit, codes, start) => {
  for (;;) {
    switch (state.huffmanStep) {
      case HUFFMAN_NONE:
        state.subLoopCounter = safeReadBits(state, 2);
        if (state.subLoopCounter < 0) return NEEDS_MORE_INPUT;
        if (state.subLoopCounter !== 1) {
          state.space = 32;
          state.repeat = 0;
          TypedArrayPrototypeFill(state.codeLengthCounts, 0);
          TypedArrayPrototypeFill(state.codeLengths, 0);
          state.huffmanStep = HUFFMAN_COMPLEX;
          continue;
        }
      case HUFFMAN_SIMPLE_SIZE:
        state.symbol = safeReadBits(state, 2);
        if (state.symbol < 0) {
          state.huffmanStep = HUFFMAN_SIMPLE_SIZE;
          return NEEDS_MORE_INPUT;
        }
        state.subLoopCounter = 0;
      case HUFFMAN_SIMPLE_READ: {
        const result = readSimpleHuffmanSymbols(state, maxSize, sizeLimit);
        if (result !== BROTLI_SUCCESS) return result;
      }
      case HUFFMAN_SIMPLE_BUILD:
        if (state.symbol === 3) {
          const bits = safeReadBits(state, 1);
          if (bits < 0) {
            state.huffmanStep = HUFFMAN_SIMPLE_BUILD;
            return NEEDS_MORE_INPUT;
          }
          state.symbol += bits;
        }
        state.tableSize = buildSimpleHuffmanTable(codes, start, state.symbolLists, state.symbol);
        state.huffmanStep = HUFFMAN_NONE;
        return BROTLI_SUCCESS;
      case HUFFMAN_COMPLEX: {
        const result = readCodeLengthCodeLengths(state);
        if (result !== BROTLI_SUCCESS) return result;
        buildCodeLengthsTable(state.codeLengthTable, state.codeLengths, state.codeLengthCounts);
        TypedArrayPrototypeFill(state.codeLengthCounts, 0);
        for (let index = 0; index <= MAX_CODE_LENGTH; index++) {
          state.nextSymbol[index] = index;
          state.symbolLists[index] = 0xffff;
        }
        state.symbol = 0;
        state.previousCodeLength = 8;
        state.repeat = 0;
        state.repeatCodeLength = 0;
        state.space = 32768;
        state.huffmanStep = HUFFMAN_LENGTH_SYMBOLS;
      }
      case HUFFMAN_LENGTH_SYMBOLS: {
        const result = safeReadSymbolCodeLengths(state, sizeLimit);
        if (result !== BROTLI_SUCCESS) return result;
        if (state.space !== 0) return HUFFMAN_SPACE;
        state.tableSize = buildHuffmanTable(codes, start, state.symbolLists, state.codeLengthCounts);
        state.huffmanStep = HUFFMAN_NONE;
        return BROTLI_SUCCESS;
      }
    }
  }
};
const readBlockLength = (state, treeType) => {
  const index = state.isBlockLengthRead ? state.blockLengthIndex : safeReadSymbol(state, state.blockTrees, 3 * MAX_SIZE_258 + treeType * MAX_SIZE_26);
  if (index < 0) return false;
  const bits = safeReadBits(state, BLOCK_LENGTH_BITS[index]);
  if (bits < 0) {
    state.blockLengthIndex = index;
    state.isBlockLengthRead = true;
    return false;
  }
  state.blockLength[treeType] = BLOCK_LENGTH_OFFSET[index] + bits;
  state.isBlockLengthRead = false;
  return true;
};
const inverseMoveToFront = (values, length) => {
  const order = new Uint8Array(256);
  for (let index = 0; index < 256; index++) order[index] = index;
  for (let index = 0; index < length; index++) {
    const position = values[index], value = order[position];
    values[index] = value;
    TypedArrayPrototypeCopyWithin(order, 1, 0, position);
    order[0] = value;
  }
};
const createTreeGroup = (alphabetSizeMax, alphabetSizeLimit, count) => ({ alphabetSizeMax, alphabetSizeLimit, count, codes: new Int32Array(count * (alphabetSizeLimit + 376)), trees: new Int32Array(count) });
const decodeTreeGroup = (state, group) => {
  if (!state.isTreeGroupStarted) {
    state.nextTree = 0;
    state.treeIndex = 0;
    state.isTreeGroupStarted = true;
  }
  while (state.treeIndex < group.count) {
    const result = readHuffmanCode(state, group.alphabetSizeMax, group.alphabetSizeLimit, group.codes, state.nextTree);
    if (result !== BROTLI_SUCCESS) return result;
    group.trees[state.treeIndex++] = state.nextTree;
    state.nextTree += state.tableSize;
  }
  state.isTreeGroupStarted = false;
  return BROTLI_SUCCESS;
};
const decodeContextMap = (state, which, size) => {
  switch (state.mapStep) {
    case MAP_NONE: {
      const result = decodeVarLenUint8(state);
      if (result !== BROTLI_SUCCESS) return result;
      state.treeCounts[which] = state.decoded + 1;
      state.contextIndex = 0;
      state.contextMaps[which] = new Uint8Array(size);
      if (state.treeCounts[which] <= 1) return BROTLI_SUCCESS;
      state.mapStep = MAP_READ_PREFIX;
    }
    case MAP_READ_PREFIX: {
      const bits = safeGetBits(state, 5);
      if (bits < 0) return NEEDS_MORE_INPUT;
      state.maxRunLengthPrefix = (bits & 1) !== 0 ? (bits >> 1) + 1 : 0;
      dropBits(state, (bits & 1) !== 0 ? 5 : 1);
      state.mapStep = MAP_HUFFMAN;
    }
    case MAP_HUFFMAN: {
      const alphabetSize = state.treeCounts[which] + state.maxRunLengthPrefix;
      const result = readHuffmanCode(state, alphabetSize, alphabetSize, state.contextMapTable, 0);
      if (result !== BROTLI_SUCCESS) return result;
      state.mapCode = -1;
      state.mapStep = MAP_DECODE;
    }
    case MAP_DECODE: {
      const map = state.contextMaps[which];
      while (state.contextIndex < size || state.mapCode >= 0) {
        if (state.mapCode < 0) {
          const code = safeReadSymbol(state, state.contextMapTable, 0);
          if (code < 0) return NEEDS_MORE_INPUT;
          if (code === 0 || code > state.maxRunLengthPrefix) {
            map[state.contextIndex++] = code === 0 ? 0 : code - state.maxRunLengthPrefix;
            continue;
          }
          state.mapCode = code;
        }
        const bits = safeReadBits(state, state.mapCode);
        if (bits < 0) return NEEDS_MORE_INPUT;
        state.contextIndex += (1 << state.mapCode) + bits;
        state.mapCode = -1;
        if (state.contextIndex > size) return CONTEXT_MAP_REPEAT;
      }
      state.mapStep = MAP_TRANSFORM;
    }
    default: {
      const bits = safeReadBits(state, 1);
      if (bits < 0) return NEEDS_MORE_INPUT;
      if (bits !== 0) inverseMoveToFront(state.contextMaps[which], size);
      state.mapStep = MAP_NONE;
      return BROTLI_SUCCESS;
    }
  }
};
const decodeBlockTypeAndLength = (state, treeType) => {
  const maxType = state.blockTypeCounts[treeType], ring = state.blockTypeRing, first = treeType * 2;
  if (maxType <= 1) return BLOCK_SWITCH;
  saveBitReader(state);
  const code = safeReadSymbol(state, state.blockTrees, treeType * MAX_SIZE_258);
  if (code < 0) return NEEDS_MORE_INPUT;
  if (!readBlockLength(state, treeType)) {
    state.isBlockLengthRead = false;
    restoreBitReader(state);
    return NEEDS_MORE_INPUT;
  }
  const type = code === 1 ? ring[first + 1] + 1 : code === 0 ? ring[first] : code - 2;
  ring[first] = ring[first + 1];
  ring[first + 1] = type >= maxType ? type - maxType : type;
  return BROTLI_SUCCESS;
};
const detectTrivialLiteralBlockTypes = (state) => {
  const map = state.contextMaps[0];
  state.trivialLiteralContexts = [];
  for (let type = 0; type < state.blockTypeCounts[0]; type++) {
    let isTrivial = true;
    for (let index = 1; index < 64 && isTrivial; index++) isTrivial = map[type * 64 + index] === map[type * 64];
    state.trivialLiteralContexts[type] = isTrivial;
  }
};
const prepareLiteralDecoding = (state) => {
  const type = state.blockTypeRing[1];
  state.contextMapStart = type * 64;
  state.isTrivialLiteralContext = state.trivialLiteralContexts[type];
  state.literalTree = state.literalGroup.trees[state.contextMaps[0][state.contextMapStart]];
  state.contextMode = state.contextModes[type] & 3;
};

const getUnwrittenBytes = (state) => state.roundTrips * state.ringBufferSize + (state.position > state.ringBufferSize ? state.ringBufferSize : state.position) - state.partialPositionOut;
const writeRingBuffer = (state, stream, isForced) => {
  const unwritten = getUnwrittenBytes(state), count = stream.availOut > unwritten ? unwritten : stream.availOut;
  if (state.metaBlockRemaining < 0) return BLOCK_LENGTH_1;
  copyBytes(stream.output, stream.nextOut, state.ringBuffer, state.partialPositionOut & (state.ringBufferSize - 1), count);
  stream.nextOut += count;
  stream.availOut -= count;
  state.partialPositionOut += count;
  const isFullSize = state.ringBufferSize === 1 << state.windowBits;
  if (count < unwritten) return isFullSize || isForced ? NEEDS_MORE_OUTPUT : BROTLI_SUCCESS;
  if (isFullSize && state.position >= state.ringBufferSize) {
    state.position -= state.ringBufferSize;
    state.roundTrips++;
    state.isWrapNeeded = state.position !== 0;
  }
  return BROTLI_SUCCESS;
};
const wrapRingBuffer = (state) => {
  if (!state.isWrapNeeded) return;
  TypedArrayPrototypeCopyWithin(state.ringBuffer, 0, state.ringBufferSize, state.ringBufferSize + state.position);
  state.isWrapNeeded = false;
};
const ensureRingBuffer = (state) => {
  if (state.ringBufferSize === state.newRingBufferSize) return;
  const old = state.ringBuffer;
  state.ringBuffer = new Uint8Array(state.newRingBufferSize + RING_BUFFER_SLACK);
  if (old !== undefined) copyBytes(state.ringBuffer, 0, old, 0, state.position);
  state.ringBufferSize = state.newRingBufferSize;
};
const skipMetadataBlock = (state) => {
  const available = getRemainingBytes(state), count = available < state.metaBlockRemaining ? available : state.metaBlockRemaining;
  for (let left = count; left > 0; left--) {
    if (state.bitCount >= 8) dropBits(state, 8);
    else state.nextIn++;
  }
  state.metaBlockRemaining -= count;
  return state.metaBlockRemaining === 0 ? BROTLI_SUCCESS : NEEDS_MORE_INPUT;
};
const copyUncompressedBlock = (state, stream) => {
  ensureRingBuffer(state);
  for (;;) {
    if (!state.isUncompressedWriting) {
      let count = getRemainingBytes(state);
      if (count > state.metaBlockRemaining) count = state.metaBlockRemaining;
      if (state.position + count > state.ringBufferSize) count = state.ringBufferSize - state.position;
      copyInput(state, state.ringBuffer, state.position, count);
      state.position += count;
      state.metaBlockRemaining -= count;
      if (state.position < 1 << state.windowBits) return state.metaBlockRemaining === 0 ? BROTLI_SUCCESS : NEEDS_MORE_INPUT;
      state.isUncompressedWriting = true;
    }
    const result = writeRingBuffer(state, stream, false);
    if (result !== BROTLI_SUCCESS) return result;
    if (state.ringBufferSize === 1 << state.windowBits) state.maxDistance = state.maxBackwardDistance;
    state.isUncompressedWriting = false;
  }
};
const startCompoundCopy = (state, address, length) => {
  if (state.dictionary.length < address + length) return false;
  state.distanceRing[state.distanceRingIndex++ & 3] = state.distanceCode;
  state.metaBlockRemaining -= length;
  state.compoundOffset = address;
  state.compoundLeft = length;
  return true;
};
const copyFromCompoundDictionary = (state, position) => {
  const space = state.ringBufferSize - position, count = state.compoundLeft < space ? state.compoundLeft : space;
  copyBytes(state.ringBuffer, position, state.dictionary, state.compoundOffset, count);
  state.compoundOffset += count;
  state.compoundLeft -= count;
  return count;
};
const calculateRingBufferSize = (state) => {
  const windowSize = 1 << state.windowBits;
  if (state.ringBufferSize === windowSize) return;
  const outputSize = (state.ringBuffer === undefined ? 0 : state.position) + state.metaBlockRemaining;
  const smallest = state.ringBufferSize === 0 ? 1024 : state.ringBufferSize, needed = smallest < outputSize ? outputSize : smallest;
  let size = windowSize;
  if (state.isRingBufferCanny) while (size >> 1 >= needed) size >>= 1;
  state.newRingBufferSize = size;
};
const takeDistanceFromRing = (state) => {
  const code = state.distanceCode, ring = state.distanceRing;
  if (code <= 3) {
    state.distanceContext = 1 >> code;
    state.distanceCode = ring[(state.distanceRingIndex - code + 3) & 3];
    state.distanceRingIndex -= state.distanceContext;
    return;
  }
  const base = code < 10 ? code - 4 : code - 10, delta = ((0x605142 >> (4 * base)) & 15) - 3;
  const distance = (ring[(state.distanceRingIndex + (code < 10 ? 3 : 2)) & 3] + delta) | 0;
  state.distanceCode = distance <= 0 ? 0x7fffffff : distance;
};
const calculateDistanceTable = (state) => {
  const extraBits = [], offsets = [], postfix = state.distancePostfixBits, direct = state.directDistanceCount, limit = state.distanceGroup.alphabetSizeLimit;
  let index = 16, bits = 1, half = 0;
  for (let distance = 1; distance <= direct; distance++) {
    extraBits[index] = 0;
    offsets[index++] = distance;
  }
  while (index < limit) {
    const base = direct + ((2 + half) * 2 ** bits - 4) * 2 ** postfix + 1;
    for (let offset = 0; offset < 1 << postfix; offset++) {
      extraBits[index] = bits;
      offsets[index++] = base + offset;
    }
    bits += half;
    half ^= 1;
  }
  state.distanceExtraBits = extraBits;
  state.distanceOffsets = offsets;
};
const safeReadDistance = (state) => {
  saveBitReader(state);
  const code = safeReadSymbol(state, state.distanceGroup.codes, state.distanceGroup.trees[state.distanceTreeIndex]);
  if (code < 0) return false;
  state.blockLength[2]--;
  state.distanceContext = 0;
  if (code < 16) {
    state.distanceCode = code;
    takeDistanceFromRing(state);
    return true;
  }
  const bits = safeReadBits32(state, state.distanceExtraBits[code]);
  if (bits < 0) {
    state.blockLength[2]++;
    restoreBitReader(state);
    return false;
  }
  state.distanceCode = (state.distanceOffsets[code] + bits * 2 ** state.distancePostfixBits) | 0;
  return true;
};
const safeReadCommand = (state) => {
  saveBitReader(state);
  const code = safeReadSymbol(state, state.commandGroup.codes, state.commandTree);
  if (code < 0) return -1;
  const cell = COMMAND_CELLS[code >> 6], copyCode = ((cell << 3) & 24) + (code & 7), insertCode = (cell & 24) + ((code >> 3) & 7);
  const copyOffset = COPY_LENGTH_OFFSET[copyCode];
  state.distanceCode = code >= 128 ? -1 : 0;
  state.distanceContext = copyOffset > 4 ? 3 : copyOffset - 2;
  state.distanceTreeIndex = state.contextMaps[1][state.distanceMapStart + state.distanceContext];
  const insertExtra = safeReadBits(state, INSERT_LENGTH_BITS[insertCode]), copyExtra = insertExtra < 0 ? -1 : safeReadBits(state, COPY_LENGTH_BITS[copyCode]);
  if (copyExtra < 0) {
    restoreBitReader(state);
    return -1;
  }
  state.copyLength = copyExtra + copyOffset;
  state.blockLength[1]--;
  return INSERT_LENGTH_OFFSET[insertCode] + insertExtra;
};
const toUpperCase = (bytes, position) => {
  const byte = bytes[position];
  if (byte < 0xc0) {
    if (byte >= 97 && byte <= 122) bytes[position] = byte ^ 32;
    return 1;
  }
  if (byte < 0xe0) {
    bytes[position + 1] ^= 32;
    return 2;
  }
  bytes[position + 2] ^= 5;
  return 3;
};
const transformDictionaryWord = (target, start, wordOffset, wordLength, transform) => {
  const prefix = AFFIXES[TRANSFORMS[transform * 3]], type = TRANSFORMS[transform * 3 + 1], suffix = AFFIXES[TRANSFORMS[transform * 3 + 2]];
  const skip = type >= OMIT_FIRST_1 ? type - OMIT_FIRST_1 + 1 : 0, length = wordLength - (type <= OMIT_LAST_9 ? type : skip);
  let position = start;
  for (let index = 0; index < prefix.length; index++) target[position++] = StringPrototypeCharCodeAt(prefix, index);
  const word = position;
  for (let index = 0; index < length; index++) target[position++] = StringPrototypeCharCodeAt(WORDS, wordOffset + skip + index);
  if (type === UPPERCASE_FIRST) toUpperCase(target, word);
  else if (type === UPPERCASE_ALL) for (let index = word; index < word + length; ) index += toUpperCase(target, index);
  for (let index = 0; index < suffix.length; index++) target[position++] = StringPrototypeCharCodeAt(suffix, index);
  return position - start;
};
const copyDictionaryWord = (state, position) => {
  const length = state.copyLength, bits = length < 25 ? WORD_BITS[length] : 0;
  if (bits === 0) return DICTIONARY;
  const address = state.distanceCode - state.maxDistance - 1 - state.dictionary.length, transform = address >> bits;
  state.distanceRingIndex += state.distanceContext;
  if (transform >= TRANSFORMS.length / 3) return TRANSFORM;
  const count = transformDictionaryWord(state.ringBuffer, position, WORD_OFFSETS[length] + (address & ((1 << bits) - 1)) * length, length, transform);
  if (count === 0 && state.distanceCode <= 120) return TRANSFORM;
  state.metaBlockRemaining -= count;
  return count;
};
const readLiterals = (state, start, limit) => {
  const ring = state.ringBuffer, mask = state.ringBufferSize - 1, group = state.literalGroup, map = state.contextMaps[0];
  let position = start;
  if (state.isTrivialLiteralContext) {
    for (; position < limit; position++) {
      const literal = safeReadSymbol(state, group.codes, state.literalTree);
      if (literal < 0) return position;
      ring[position] = literal;
    }
    return position;
  }
  let last = ring[(position - 1) & mask], second = ring[(position - 2) & mask];
  for (; position < limit; position++) {
    const literal = safeReadSymbol(state, group.codes, group.trees[map[state.contextMapStart + getContext(state.contextMode, last, second)]]);
    if (literal < 0) return position;
    second = last;
    last = ring[position] = literal;
  }
  return position;
};
const processCommands = (state) => {
  let position = state.position, left = state.loopCounter, result = BROTLI_SUCCESS;
  leaving: for (;;) {
    switch (state.state) {
      case COMMAND_BEGIN:
        if (state.blockLength[1] === 0) {
          result = decodeBlockTypeAndLength(state, 1);
          if (result !== BROTLI_SUCCESS) break leaving;
          state.commandTree = state.commandGroup.trees[state.blockTypeRing[3]];
          continue;
        }
        left = safeReadCommand(state);
        if (left < 0) {
          left = 0;
          result = NEEDS_MORE_INPUT;
          break leaving;
        }
        if (left === 0) {
          state.state = COMMAND_POST_DECODE_LITERALS;
          continue;
        }
        state.metaBlockRemaining -= left;
        state.state = COMMAND_INNER;
      case COMMAND_INNER: {
        if (state.blockLength[0] === 0) {
          result = decodeBlockTypeAndLength(state, 0);
          if (result !== BROTLI_SUCCESS) break leaving;
          prepareLiteralDecoding(state);
        }
        const space = state.ringBufferSize - position, count = left < space ? left : space;
        const limit = position + (count < state.blockLength[0] ? count : state.blockLength[0]), end = readLiterals(state, position, limit);
        left -= end - position;
        state.blockLength[0] -= end - position;
        position = end;
        if (end < limit) {
          result = NEEDS_MORE_INPUT;
          break leaving;
        }
        if (position === state.ringBufferSize) {
          state.state = COMMAND_INNER_WRITE;
          break leaving;
        }
        if (left !== 0) continue;
        if (state.metaBlockRemaining <= 0) {
          state.state = METABLOCK_DONE;
          break leaving;
        }
        state.state = COMMAND_POST_DECODE_LITERALS;
      }
      case COMMAND_POST_DECODE_LITERALS: {
        if (state.distanceCode >= 0) {
          state.distanceContext = state.distanceCode === 0 ? 1 : 0;
          state.distanceCode = state.distanceRing[--state.distanceRingIndex & 3];
        } else {
          if (state.blockLength[2] === 0) {
            result = decodeBlockTypeAndLength(state, 2);
            if (result !== BROTLI_SUCCESS) break leaving;
            state.distanceMapStart = state.blockTypeRing[5] << 2;
            state.distanceTreeIndex = state.contextMaps[1][state.distanceMapStart + state.distanceContext];
          }
          if (!safeReadDistance(state)) {
            result = NEEDS_MORE_INPUT;
            break leaving;
          }
        }
        if (state.maxDistance !== state.maxBackwardDistance) state.maxDistance = position < state.maxBackwardDistance ? position : state.maxBackwardDistance;
        left = state.copyLength;
        const distance = state.distanceCode;
        if (distance > state.maxDistance) {
          if (distance > MAX_ALLOWED_DISTANCE) return DISTANCE;
          if (distance - state.maxDistance - 1 < state.dictionary.length) {
            if (!startCompoundCopy(state, state.dictionary.length - (distance - state.maxDistance), left)) return COMPOUND_DICTIONARY;
            position += copyFromCompoundDictionary(state, position);
          } else {
            const count = copyDictionaryWord(state, position);
            if (count < 0) return count;
            position += count;
          }
          if (position >= state.ringBufferSize) {
            state.state = COMMAND_POST_WRITE_1;
            break leaving;
          }
        } else {
          const from = (position - distance) & (state.ringBufferSize - 1), target = position + left, end = from + left;
          state.distanceRing[state.distanceRingIndex++ & 3] = distance;
          state.metaBlockRemaining -= left;
          if ((end > position && target > from) || target >= state.ringBufferSize || end >= state.ringBufferSize) {
            state.state = COMMAND_POST_WRAP_COPY;
            continue;
          }
          TypedArrayPrototypeCopyWithin(state.ringBuffer, position, from, end);
          position = target;
        }
        if (state.metaBlockRemaining <= 0) {
          state.state = METABLOCK_DONE;
          break leaving;
        }
        state.state = COMMAND_BEGIN;
        continue;
      }
      case COMMAND_POST_WRAP_COPY: {
        const ring = state.ringBuffer, mask = state.ringBufferSize - 1;
        while (left > 0) {
          ring[position] = ring[(position - state.distanceCode) & mask];
          position++;
          left--;
          if (position === state.ringBufferSize) {
            state.state = COMMAND_POST_WRITE_2;
            break leaving;
          }
        }
        if (state.metaBlockRemaining <= 0) {
          state.state = METABLOCK_DONE;
          break leaving;
        }
        state.state = COMMAND_BEGIN;
      }
    }
  }
  state.position = position;
  state.loopCounter = left;
  return result;
};

const calculateDistanceCodeLimit = (postfixBits, direct) => {
  const offset = MathFloor((MAX_ALLOWED_DISTANCE - direct) / 2 ** postfixBits) + 4, bits = 30 - MathClz32(offset >>> 1) + 1;
  const group = (((bits - 1) << 1) | ((offset >>> bits) & 1)) - 1;
  return ((group << postfixBits) | ((1 << postfixBits) - 1)) + direct + 17;
};
const createBrotliDecoder = (dictionary) => ({
  state: UNINITED,
  loopCounter: 0,
  input: undefined,
  nextIn: 0,
  lastIn: 0,
  hold: 0,
  bitCount: 0,
  savedHold: 0,
  savedBitCount: 0,
  savedNextIn: 0,
  buffer: new Uint8Array(8),
  bufferLength: 0,
  position: 0,
  maxBackwardDistance: 0,
  maxDistance: 0,
  ringBuffer: undefined,
  ringBufferSize: 0,
  newRingBufferSize: 0,
  distanceRing: [16, 15, 11, 4],
  distanceRingIndex: 0,
  errorCode: 0,
  metaBlockRemaining: 0,
  blockTrees: undefined,
  blockLength: undefined,
  blockLengthIndex: 0,
  isBlockLengthRead: false,
  blockTypeCounts: undefined,
  blockTypeRing: undefined,
  contextMaps: undefined,
  contextMapStart: 0,
  contextModes: undefined,
  contextMode: 0,
  distanceMapStart: 0,
  distanceTreeIndex: 0,
  literalGroup: undefined,
  commandGroup: undefined,
  distanceGroup: undefined,
  literalTree: 0,
  commandTree: 0,
  trivialLiteralContexts: undefined,
  isTrivialLiteralContext: false,
  distanceContext: 0,
  distanceCode: 0,
  distancePostfixBits: 0,
  directDistanceCount: 0,
  distanceExtraBits: undefined,
  distanceOffsets: undefined,
  copyLength: 0,
  roundTrips: 0,
  partialPositionOut: 0,
  isWrapNeeded: false,
  isUncompressedWriting: false,
  isRingBufferCanny: true,
  isLargeWindow: false,
  windowBits: 0,
  headerStep: HEADER_NONE,
  isLastMetaBlock: false,
  isUncompressed: false,
  isMetadata: false,
  sizeNibbles: 0,
  uint8Step: UINT8_NONE,
  decoded: 0,
  huffmanStep: HUFFMAN_NONE,
  subLoopCounter: 0,
  symbol: 0,
  repeat: 0,
  space: 0,
  previousCodeLength: 0,
  repeatCodeLength: 0,
  tableSize: 0,
  codeLengthTable: new Int32Array(32),
  symbolLists: new Uint16Array(720),
  nextSymbol: new Int32Array(16),
  codeLengths: new Uint8Array(CODE_LENGTH_CODES),
  codeLengthCounts: new Uint16Array(16),
  isTreeGroupStarted: false,
  nextTree: 0,
  treeIndex: 0,
  mapStep: MAP_NONE,
  treeCounts: [0, 0],
  contextIndex: 0,
  maxRunLengthPrefix: 0,
  mapCode: -1,
  contextMapTable: new Int32Array(MAX_SIZE_272),
  dictionary,
  compoundOffset: 0,
  compoundLeft: 0,
});
const beginMetaBlock = (state) => {
  state.metaBlockRemaining = 0;
  state.blockLength = [BLOCK_SIZE_CAP, BLOCK_SIZE_CAP, BLOCK_SIZE_CAP];
  state.blockTypeCounts = [1, 1, 1];
  state.blockTypeRing = [1, 0, 1, 0, 1, 0];
  state.contextMaps = [undefined, undefined];
  state.distanceMapStart = 0;
  state.distanceTreeIndex = 0;
};
const saveErrorCode = (state, code) => {
  state.errorCode = code;
  if (state.bufferLength !== 0 && state.nextIn === state.lastIn) state.bufferLength = 0;
  state.input = undefined;
  return code;
};
const unloadInput = (state, stream) => {
  unloadBitReader(state);
  stream.availIn = state.lastIn - state.nextIn;
  stream.nextIn = state.nextIn;
};
const runBrotliDecoder = (state, stream) => {
  let result = BROTLI_SUCCESS;
  if (state.errorCode < 0) return state.errorCode;
  if (state.bufferLength === 0) {
    setInput(state, stream.input, stream.nextIn, stream.availIn);
  } else {
    result = NEEDS_MORE_INPUT;
    setInput(state, state.buffer, 0, state.bufferLength);
  }
  for (;;) {
    if (result !== BROTLI_SUCCESS) {
      if (result === NEEDS_MORE_INPUT) {
        if (state.ringBuffer !== undefined) {
          const written = writeRingBuffer(state, stream, true);
          if (written < 0) {
            result = written;
            break;
          }
        }
        if (state.bufferLength !== 0) {
          if (state.nextIn === state.lastIn) {
            state.bufferLength = 0;
            result = BROTLI_SUCCESS;
            setInput(state, stream.input, stream.nextIn, stream.availIn);
            continue;
          }
          if (stream.availIn !== 0) {
            result = BROTLI_SUCCESS;
            state.buffer[state.bufferLength++] = stream.input[stream.nextIn++];
            stream.availIn--;
            setInput(state, state.buffer, 0, state.bufferLength);
            continue;
          }
          break;
        }
        stream.nextIn = state.lastIn;
        stream.availIn = 0;
        while (state.nextIn < state.lastIn) state.buffer[state.bufferLength++] = state.input[state.nextIn++];
        setInput(state, state.buffer, 0, state.bufferLength);
        break;
      }
      if (state.bufferLength !== 0) state.bufferLength = 0;
      else unloadInput(state, stream);
      break;
    }
    switch (state.state) {
      case UNINITED:
        if (!warmupBitReader(state)) {
          result = NEEDS_MORE_INPUT;
          break;
        }
        result = decodeWindowBits(state);
        if (result !== BROTLI_SUCCESS) break;
        state.state = state.isLargeWindow ? LARGE_WINDOW_BITS : INITIALIZE;
        break;
      case LARGE_WINDOW_BITS: {
        const bits = safeReadBits(state, 6);
        if (bits < 0) {
          result = NEEDS_MORE_INPUT;
          break;
        }
        state.windowBits = bits;
        if (bits < 10 || bits > 30) {
          result = WINDOW_BITS;
          break;
        }
        state.state = INITIALIZE;
      }
      case INITIALIZE:
        state.maxBackwardDistance = (1 << state.windowBits) - 16;
        state.blockTrees = new Int32Array(3 * (MAX_SIZE_258 + MAX_SIZE_26));
        state.state = METABLOCK_BEGIN;
      case METABLOCK_BEGIN:
        beginMetaBlock(state);
        state.state = METABLOCK_HEADER;
      case METABLOCK_HEADER:
        result = decodeMetaBlockLength(state);
        if (result !== BROTLI_SUCCESS) break;
        if ((state.isMetadata || state.isUncompressed) && !jumpToByteBoundary(state)) {
          result = PADDING_1;
          break;
        }
        if (state.isMetadata) {
          state.state = METADATA;
          break;
        }
        if (state.metaBlockRemaining === 0) {
          state.state = METABLOCK_DONE;
          break;
        }
        calculateRingBufferSize(state);
        if (state.isUncompressed) {
          state.state = UNCOMPRESSED;
          break;
        }
        state.state = BEFORE_COMPRESSED_METABLOCK_HEADER;
      case BEFORE_COMPRESSED_METABLOCK_HEADER:
        state.loopCounter = 0;
        state.subLoopCounter = 0;
        state.huffmanStep = HUFFMAN_NONE;
        state.isTreeGroupStarted = false;
        state.mapStep = MAP_NONE;
        state.state = HUFFMAN_CODE_0;
      case HUFFMAN_CODE_0:
        if (state.loopCounter >= 3) {
          state.state = METABLOCK_HEADER_2;
          break;
        }
        result = decodeVarLenUint8(state);
        if (result !== BROTLI_SUCCESS) break;
        state.blockTypeCounts[state.loopCounter] = state.decoded + 1;
        if (state.decoded === 0) {
          state.loopCounter++;
          break;
        }
        state.state = HUFFMAN_CODE_1;
      case HUFFMAN_CODE_1: {
        const alphabetSize = state.blockTypeCounts[state.loopCounter] + 2;
        result = readHuffmanCode(state, alphabetSize, alphabetSize, state.blockTrees, state.loopCounter * MAX_SIZE_258);
        if (result !== BROTLI_SUCCESS) break;
        state.state = HUFFMAN_CODE_2;
      }
      case HUFFMAN_CODE_2:
        result = readHuffmanCode(state, 26, 26, state.blockTrees, 3 * MAX_SIZE_258 + state.loopCounter * MAX_SIZE_26);
        if (result !== BROTLI_SUCCESS) break;
        state.state = HUFFMAN_CODE_3;
      case HUFFMAN_CODE_3:
        if (!readBlockLength(state, state.loopCounter)) {
          result = NEEDS_MORE_INPUT;
          break;
        }
        state.loopCounter++;
        state.state = HUFFMAN_CODE_0;
        break;
      case UNCOMPRESSED:
        result = copyUncompressedBlock(state, stream);
        if (result === BROTLI_SUCCESS) state.state = METABLOCK_DONE;
        break;
      case METADATA:
        result = skipMetadataBlock(state);
        if (result === BROTLI_SUCCESS) state.state = METABLOCK_DONE;
        break;
      case METABLOCK_HEADER_2: {
        const bits = safeReadBits(state, 6);
        if (bits < 0) {
          result = NEEDS_MORE_INPUT;
          break;
        }
        state.distancePostfixBits = bits & 3;
        state.directDistanceCount = (bits >> 2) << state.distancePostfixBits;
        state.contextModes = new Uint8Array(state.blockTypeCounts[0]);
        state.loopCounter = 0;
        state.state = CONTEXT_MODES;
      }
      case CONTEXT_MODES:
        while (state.loopCounter < state.blockTypeCounts[0]) {
          const bits = safeReadBits(state, 2);
          if (bits < 0) {
            result = NEEDS_MORE_INPUT;
            break;
          }
          state.contextModes[state.loopCounter++] = bits;
        }
        if (result !== BROTLI_SUCCESS) break;
        state.state = CONTEXT_MAP_1;
      case CONTEXT_MAP_1:
        result = decodeContextMap(state, 0, state.blockTypeCounts[0] << 6);
        if (result !== BROTLI_SUCCESS) break;
        detectTrivialLiteralBlockTypes(state);
        state.state = CONTEXT_MAP_2;
      case CONTEXT_MAP_2: {
        result = decodeContextMap(state, 1, state.blockTypeCounts[2] << 2);
        if (result !== BROTLI_SUCCESS) break;
        const postfix = state.distancePostfixBits, direct = state.directDistanceCount;
        const alphabetSize = 16 + direct + ((state.isLargeWindow ? 62 : 24) << (postfix + 1));
        state.literalGroup = createTreeGroup(256, 256, state.treeCounts[0]);
        state.commandGroup = createTreeGroup(704, 704, state.blockTypeCounts[1]);
        state.distanceGroup = createTreeGroup(alphabetSize, state.isLargeWindow ? calculateDistanceCodeLimit(postfix, direct) : alphabetSize, state.treeCounts[1]);
        state.loopCounter = 0;
        state.state = TREE_GROUP;
      }
      case TREE_GROUP:
        result = decodeTreeGroup(state, state.loopCounter === 0 ? state.literalGroup : state.loopCounter === 1 ? state.commandGroup : state.distanceGroup);
        if (result !== BROTLI_SUCCESS) break;
        if (++state.loopCounter < 3) break;
        state.state = BEFORE_COMPRESSED_METABLOCK_BODY;
      case BEFORE_COMPRESSED_METABLOCK_BODY:
        prepareLiteralDecoding(state);
        state.commandTree = state.commandGroup.trees[0];
        ensureRingBuffer(state);
        calculateDistanceTable(state);
        state.state = COMMAND_BEGIN;
      case COMMAND_BEGIN:
      case COMMAND_INNER:
      case COMMAND_POST_DECODE_LITERALS:
      case COMMAND_POST_WRAP_COPY:
        result = processCommands(state);
        break;
      case COMMAND_INNER_WRITE:
      case COMMAND_POST_WRITE_1:
      case COMMAND_POST_WRITE_2:
        result = writeRingBuffer(state, stream, false);
        if (result !== BROTLI_SUCCESS) break;
        wrapRingBuffer(state);
        if (state.ringBufferSize === 1 << state.windowBits) state.maxDistance = state.maxBackwardDistance;
        if (state.state === COMMAND_POST_WRITE_1) {
          if (state.compoundLeft !== 0) {
            state.position += copyFromCompoundDictionary(state, state.position);
            if (state.position >= state.ringBufferSize) continue;
          }
          state.state = state.metaBlockRemaining === 0 ? METABLOCK_DONE : COMMAND_BEGIN;
        } else if (state.state === COMMAND_POST_WRITE_2) {
          state.state = COMMAND_POST_WRAP_COPY;
        } else if (state.loopCounter === 0) {
          state.state = state.metaBlockRemaining === 0 ? METABLOCK_DONE : COMMAND_POST_DECODE_LITERALS;
        } else {
          state.state = COMMAND_INNER;
        }
        break;
      case METABLOCK_DONE:
        if (state.metaBlockRemaining < 0) {
          result = BLOCK_LENGTH_2;
          break;
        }
        state.contextModes = state.contextMaps = state.literalGroup = state.commandGroup = state.distanceGroup = undefined;
        if (!state.isLastMetaBlock) {
          state.state = METABLOCK_BEGIN;
          break;
        }
        if (!jumpToByteBoundary(state)) {
          result = PADDING_2;
          break;
        }
        if (state.bufferLength === 0) unloadInput(state, stream);
        state.state = BROTLI_DONE;
      case BROTLI_DONE:
        if (state.ringBuffer !== undefined) {
          result = writeRingBuffer(state, stream, true);
          if (result !== BROTLI_SUCCESS) break;
        }
        return saveErrorCode(state, result);
    }
  }
  return saveErrorCode(state, result);
};

class BrotliDecoderContext {
  mode;
  error = 0;
  result = BROTLI_SUCCESS;
  flush = 0;
  params = [];
  dictionary;
  decoder;
  stream = { input: undefined, nextIn: 0, availIn: 0, output: undefined, nextOut: 0, availOut: 0 };
  constructor(mode) {
    this.mode = mode;
  }
  init(params, dictionary) {
    this.dictionary = dictionary;
    this.decoder = createBrotliDecoder(dictionary ?? new Uint8Array(0));
    for (let key = 0; key < TypedArrayPrototypeGetLength(params); key++) {
      if (params[key] === 0xffffffff) continue;
      if (key > BROTLI_DECODER_PARAM_LARGE_WINDOW) return true;
      this.setParameter(key, params[key]);
      this.params[this.params.length] = { key, value: params[key] };
    }
    return false;
  }
  setParameter(key, value) {
    if (key === BROTLI_DECODER_PARAM_LARGE_WINDOW) this.decoder.isLargeWindow = value !== 0;
    else this.decoder.isRingBufferCanny = value === 0;
  }
  setParams() {}
  reset() {
    this.decoder = createBrotliDecoder(this.dictionary ?? new Uint8Array(0));
    for (let index = 0; index < this.params.length; index++) this.setParameter(this.params[index].key, this.params[index].value);
  }
  getError() {
    if (this.error !== 0) return { message: "Decompression failed", code: "ERR__ERROR_" + BROTLI_ERROR_NAMES[-this.error], error: this.error };
    return this.flush === BROTLI_OPERATION_FINISH && this.result === NEEDS_MORE_INPUT ? { message: "unexpected end of file", code: "Z_BUF_ERROR", error: Z_BUF_ERROR } : undefined;
  }
  run() {
    this.result = runBrotliDecoder(this.decoder, this.stream);
    if (this.result < 0) this.error = this.result;
  }
}
class BrotliDecoder extends CompressionStream {
  constructor(mode) {
    super(new BrotliDecoderContext(mode));
  }
  init(params, result, callback, dictionary) {
    super.init(result, callback, [params, copyDictionary(dictionary)]);
  }
}
`;
