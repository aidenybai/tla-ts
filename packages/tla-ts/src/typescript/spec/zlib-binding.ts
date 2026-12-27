// Node's internalBinding('zlib') at v26.15.1: src/node_zlib.cc and deps/zlib's adler32.c, crc32.c, deflate.c, trees.c, inftrees.c, contrib/optimizations/inflate.c and inffast_chunk.c.
export const ZLIB_BINDING = String.raw`/* This is an altered version of zlib 1.4, ported to JavaScript. The original has this notice:

  Copyright (C) 1995-2026 Jean-loup Gailly and Mark Adler

  This software is provided 'as-is', without any express or implied
  warranty.  In no event will the authors be held liable for any damages
  arising from the use of this software.

  Permission is granted to anyone to use this software for any purpose,
  including commercial applications, and to alter it and redistribute it
  freely, subject to the following restrictions:

  1. The origin of this software must not be misrepresented; you must not
     claim that you wrote the original software. If you use this software
     in a product, an acknowledgment in the product documentation would be
     appreciated but is not required.
  2. Altered source versions must be plainly marked as such, and must not be
     misrepresented as being the original software.
  3. This notice may not be removed or altered from any source distribution.

  Jean-loup Gailly        Mark Adler
  jloup@gzip.org          madler@alumni.caltech.edu
*/
const Z_NO_FLUSH = 0, Z_PARTIAL_FLUSH = 1, Z_FULL_FLUSH = 3, Z_FINISH = 4, Z_BLOCK = 5;
const Z_OK = 0, Z_STREAM_END = 1, Z_NEED_DICT = 2, Z_STREAM_ERROR = -2, Z_DATA_ERROR = -3, Z_BUF_ERROR = -5;
const Z_FILTERED = 1, Z_HUFFMAN_ONLY = 2, Z_RLE = 3, Z_FIXED = 4;
const ERROR_NAMES = { __proto__: null, "0": "Z_OK", "1": "Z_STREAM_END", "2": "Z_NEED_DICT", "-2": "Z_STREAM_ERROR", "-3": "Z_DATA_ERROR", "-5": "Z_BUF_ERROR" };
const copyBytes = (target, targetStart, source, start, length) => {
  if (length > 0) TypedArrayPrototypeSet(target, TypedArrayPrototypeSubarray(source, start, start + length), targetStart);
};
const adler32 = (adler, bytes, start, length) => {
  let low = adler & 0xffff, high = adler >>> 16, index = start;
  const end = start + length;
  while (index < end) {
    const stop = index + 5552 < end ? index + 5552 : end;
    for (; index < stop; index++) {
      low += bytes[index];
      high += low;
    }
    low %= 65521;
    high %= 65521;
  }
  return ((high << 16) | low) >>> 0;
};
const buildCrcTable = (polynomial) => {
  const table = new Int32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ polynomial : value >>> 1;
    table[index] = value;
  }
  return table;
};
const CRC_TABLE = buildCrcTable(0xedb88320);
const CRC32C_TABLE = buildCrcTable(0x82f63b78);
const updateCrc = (table, crc, bytes, start, length) => {
  let value = ~crc;
  for (let index = start; index < start + length; index++) value = table[(value ^ bytes[index]) & 255] ^ (value >>> 8);
  return ~value >>> 0;
};

const MIN_MATCH = 3, MAX_MATCH = 258, MIN_LOOKAHEAD = 262, TOO_FAR = 4096, MAX_STORED = 65535;
const LITERALS = 256, L_CODES = 286, D_CODES = 30, BL_CODES = 19, HEAP_SIZE = 573, MAX_BITS = 15, END_BLOCK = 256;
const REP_3_6 = 16, REPZ_3_10 = 17, REPZ_11_138 = 18;
const EXTRA_LBITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const EXTRA_DBITS = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const EXTRA_BLBITS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 7];
const BL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const BASE_LENGTH = [], BASE_DIST = [];
const LENGTH_CODE = new Uint8Array(256), DIST_CODE = new Uint8Array(512);
const STATIC_LTREE = new Uint16Array(2 * (L_CODES + 2)), STATIC_DTREE = new Uint16Array(2 * D_CODES);

const reverseBits = (code, length) => {
  let result = 0;
  for (let rest = length; rest > 0; rest--) {
    result = (result << 1) | (code & 1);
    code >>>= 1;
  }
  return result;
};
const generateCodes = (tree, maxCode, blCount) => {
  const nextCode = new Uint16Array(MAX_BITS + 1);
  let code = 0;
  for (let bits = 1; bits <= MAX_BITS; bits++) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }
  for (let index = 0; index <= maxCode; index++) {
    const length = tree[2 * index + 1];
    if (length !== 0) tree[2 * index] = reverseBits(nextCode[length]++, length);
  }
};
const initStaticTrees = () => {
  let length = 0;
  for (let code = 0; code < 28; code++) {
    BASE_LENGTH[code] = length;
    for (let count = 0; count < 1 << EXTRA_LBITS[code]; count++) LENGTH_CODE[length++] = code;
  }
  BASE_LENGTH[28] = 0;
  LENGTH_CODE[255] = 28;
  let distance = 0;
  for (let code = 0; code < 16; code++) {
    BASE_DIST[code] = distance;
    for (let count = 0; count < 1 << EXTRA_DBITS[code]; count++) DIST_CODE[distance++] = code;
  }
  distance >>= 7;
  for (let code = 16; code < D_CODES; code++) {
    BASE_DIST[code] = distance << 7;
    for (let count = 0; count < 1 << (EXTRA_DBITS[code] - 7); count++) DIST_CODE[256 + distance++] = code;
  }
  const blCount = new Uint16Array(MAX_BITS + 1);
  for (let index = 0; index <= 287; index++) {
    const bits = index <= 143 ? 8 : index <= 255 ? 9 : index <= 279 ? 7 : 8;
    STATIC_LTREE[2 * index + 1] = bits;
    blCount[bits]++;
  }
  generateCodes(STATIC_LTREE, L_CODES + 1, blCount);
  for (let index = 0; index < D_CODES; index++) {
    STATIC_DTREE[2 * index + 1] = 5;
    STATIC_DTREE[2 * index] = reverseBits(index, 5);
  }
};
initStaticTrees();
const STATIC_L_DESC = { tree: STATIC_LTREE, extraBits: EXTRA_LBITS, extraBase: LITERALS + 1, elements: L_CODES, maxLength: MAX_BITS };
const STATIC_D_DESC = { tree: STATIC_DTREE, extraBits: EXTRA_DBITS, extraBase: 0, elements: D_CODES, maxLength: MAX_BITS };
const STATIC_BL_DESC = { tree: undefined, extraBits: EXTRA_BLBITS, extraBase: 0, elements: BL_CODES, maxLength: 7 };

const putByte = (state, value) => {
  state.pendingBuffer[state.pending++] = value;
};
const putShort = (state, value) => {
  state.pendingBuffer[state.pending++] = value;
  state.pendingBuffer[state.pending++] = value >>> 8;
};
const putShortMSB = (state, value) => {
  state.pendingBuffer[state.pending++] = value >>> 8;
  state.pendingBuffer[state.pending++] = value;
};
const flushBits = (state) => {
  if (state.bitCount === 16) {
    putShort(state, state.bitBuffer);
    state.bitBuffer = 0;
    state.bitCount = 0;
  } else if (state.bitCount >= 8) {
    putByte(state, state.bitBuffer);
    state.bitBuffer >>>= 8;
    state.bitCount -= 8;
  }
};
const alignBits = (state) => {
  if (state.bitCount > 8) putShort(state, state.bitBuffer);
  else if (state.bitCount > 0) putByte(state, state.bitBuffer);
  state.bitBuffer = 0;
  state.bitCount = 0;
};
const sendBits = (state, value, length) => {
  const filled = state.bitBuffer | (value << state.bitCount);
  if (state.bitCount > 16 - length) {
    putShort(state, filled);
    state.bitBuffer = value >>> (16 - state.bitCount);
    state.bitCount += length - 16;
  } else {
    state.bitBuffer = filled;
    state.bitCount += length;
  }
};
const sendCode = (state, code, tree) => sendBits(state, tree[2 * code], tree[2 * code + 1]);
const initBlock = (state) => {
  for (let index = 0; index < L_CODES; index++) state.dynLtree[2 * index] = 0;
  for (let index = 0; index < D_CODES; index++) state.dynDtree[2 * index] = 0;
  for (let index = 0; index < BL_CODES; index++) state.blTree[2 * index] = 0;
  state.dynLtree[2 * END_BLOCK] = 1;
  state.optLength = state.staticLength = 0;
  state.symbolNext = state.matches = 0;
};
const initTrees = (state) => {
  state.bitBuffer = 0;
  state.bitCount = 0;
  initBlock(state);
};
const isSmaller = (tree, left, right, depth) =>
  tree[2 * left] < tree[2 * right] || (tree[2 * left] === tree[2 * right] && depth[left] <= depth[right]);
const siftDown = (state, tree, start) => {
  const heap = state.heap, value = heap[start];
  let hole = start, child = start << 1;
  while (child <= state.heapLength) {
    if (child < state.heapLength && isSmaller(tree, heap[child + 1], heap[child], state.depth)) child++;
    if (isSmaller(tree, value, heap[child], state.depth)) break;
    heap[hole] = heap[child];
    hole = child;
    child <<= 1;
  }
  heap[hole] = value;
};
const generateBitLengths = (state, desc) => {
  const tree = desc.tree, maxCode = desc.maxCode, fixed = desc.fixed, blCount = state.blCount, heap = state.heap;
  let overflow = 0;
  for (let bits = 0; bits <= MAX_BITS; bits++) blCount[bits] = 0;
  tree[2 * heap[state.heapMax] + 1] = 0;
  let position = state.heapMax + 1;
  for (; position < HEAP_SIZE; position++) {
    const node = heap[position];
    let bits = tree[2 * tree[2 * node + 1] + 1] + 1;
    if (bits > fixed.maxLength) {
      bits = fixed.maxLength;
      overflow++;
    }
    tree[2 * node + 1] = bits;
    if (node > maxCode) continue;
    blCount[bits]++;
    const extra = node >= fixed.extraBase ? fixed.extraBits[node - fixed.extraBase] : 0;
    const frequency = tree[2 * node];
    state.optLength += frequency * (bits + extra);
    if (fixed.tree !== undefined) state.staticLength += frequency * (fixed.tree[2 * node + 1] + extra);
  }
  if (overflow === 0) return;
  do {
    let bits = fixed.maxLength - 1;
    while (blCount[bits] === 0) bits--;
    blCount[bits]--;
    blCount[bits + 1] += 2;
    blCount[fixed.maxLength]--;
    overflow -= 2;
  } while (overflow > 0);
  for (let bits = fixed.maxLength; bits !== 0; bits--) {
    let count = blCount[bits];
    while (count !== 0) {
      const node = heap[--position];
      if (node > maxCode) continue;
      if (tree[2 * node + 1] !== bits) {
        state.optLength += (bits - tree[2 * node + 1]) * tree[2 * node];
        tree[2 * node + 1] = bits;
      }
      count--;
    }
  }
};
const buildTree = (state, desc) => {
  const tree = desc.tree, fixed = desc.fixed, heap = state.heap, depth = state.depth;
  let maxCode = -1;
  state.heapLength = 0;
  state.heapMax = HEAP_SIZE;
  for (let index = 0; index < fixed.elements; index++) {
    if (tree[2 * index] !== 0) {
      heap[++state.heapLength] = maxCode = index;
      depth[index] = 0;
    } else {
      tree[2 * index + 1] = 0;
    }
  }
  while (state.heapLength < 2) {
    const forced = (heap[++state.heapLength] = maxCode < 2 ? ++maxCode : 0);
    tree[2 * forced] = 1;
    depth[forced] = 0;
    state.optLength--;
    if (fixed.tree !== undefined) state.staticLength -= fixed.tree[2 * forced + 1];
  }
  desc.maxCode = maxCode;
  for (let index = state.heapLength >> 1; index >= 1; index--) siftDown(state, tree, index);
  let node = fixed.elements;
  do {
    const least = heap[1];
    heap[1] = heap[state.heapLength--];
    siftDown(state, tree, 1);
    const next = heap[1];
    heap[--state.heapMax] = least;
    heap[--state.heapMax] = next;
    tree[2 * node] = tree[2 * least] + tree[2 * next];
    depth[node] = (depth[least] >= depth[next] ? depth[least] : depth[next]) + 1;
    tree[2 * least + 1] = tree[2 * next + 1] = node;
    heap[1] = node++;
    siftDown(state, tree, 1);
  } while (state.heapLength >= 2);
  heap[--state.heapMax] = heap[1];
  generateBitLengths(state, desc);
  generateCodes(tree, maxCode, state.blCount);
};
const scanTree = (state, tree, maxCode) => {
  const blTree = state.blTree;
  let previous = -1, next = tree[1], count = 0, maxCount = next === 0 ? 138 : 7, minCount = next === 0 ? 3 : 4;
  tree[2 * (maxCode + 1) + 1] = 0xffff;
  for (let index = 0; index <= maxCode; index++) {
    const current = next;
    next = tree[2 * (index + 1) + 1];
    if (++count < maxCount && current === next) continue;
    if (count < minCount) {
      blTree[2 * current] += count;
    } else if (current !== 0) {
      if (current !== previous) blTree[2 * current]++;
      blTree[2 * REP_3_6]++;
    } else if (count <= 10) {
      blTree[2 * REPZ_3_10]++;
    } else {
      blTree[2 * REPZ_11_138]++;
    }
    count = 0;
    previous = current;
    maxCount = next === 0 ? 138 : current === next ? 6 : 7;
    minCount = next === 0 || current === next ? 3 : 4;
  }
};
const sendTree = (state, tree, maxCode) => {
  const blTree = state.blTree;
  let previous = -1, next = tree[1], count = 0, maxCount = next === 0 ? 138 : 7, minCount = next === 0 ? 3 : 4;
  for (let index = 0; index <= maxCode; index++) {
    const current = next;
    next = tree[2 * (index + 1) + 1];
    if (++count < maxCount && current === next) continue;
    if (count < minCount) {
      do sendCode(state, current, blTree);
      while (--count !== 0);
    } else if (current !== 0) {
      if (current !== previous) {
        sendCode(state, current, blTree);
        count--;
      }
      sendCode(state, REP_3_6, blTree);
      sendBits(state, count - 3, 2);
    } else if (count <= 10) {
      sendCode(state, REPZ_3_10, blTree);
      sendBits(state, count - 3, 3);
    } else {
      sendCode(state, REPZ_11_138, blTree);
      sendBits(state, count - 11, 7);
    }
    count = 0;
    previous = current;
    maxCount = next === 0 ? 138 : current === next ? 6 : 7;
    minCount = next === 0 || current === next ? 3 : 4;
  }
};
const buildBlTree = (state) => {
  scanTree(state, state.dynLtree, state.lDesc.maxCode);
  scanTree(state, state.dynDtree, state.dDesc.maxCode);
  buildTree(state, state.blDesc);
  let maxBlIndex = BL_CODES - 1;
  for (; maxBlIndex >= 3; maxBlIndex--) {
    if (state.blTree[2 * BL_ORDER[maxBlIndex] + 1] !== 0) break;
  }
  state.optLength += 3 * (maxBlIndex + 1) + 14;
  return maxBlIndex;
};
const sendAllTrees = (state, lCodes, dCodes, blCodes) => {
  sendBits(state, lCodes - 257, 5);
  sendBits(state, dCodes - 1, 5);
  sendBits(state, blCodes - 4, 4);
  for (let rank = 0; rank < blCodes; rank++) sendBits(state, state.blTree[2 * BL_ORDER[rank] + 1], 3);
  sendTree(state, state.dynLtree, lCodes - 1);
  sendTree(state, state.dynDtree, dCodes - 1);
};
const sendStoredBlock = (state, start, length, last) => {
  sendBits(state, last, 3);
  alignBits(state);
  putShort(state, length);
  putShort(state, ~length);
  copyBytes(state.pendingBuffer, state.pending, state.window, start, length);
  state.pending += length;
};
const alignTrees = (state) => {
  sendBits(state, 2, 3);
  sendCode(state, END_BLOCK, STATIC_LTREE);
  flushBits(state);
};
const getDistanceCode = (distance) => (distance < 256 ? DIST_CODE[distance] : DIST_CODE[256 + (distance >> 7)]);
const compressBlock = (state, lTree, dTree) => {
  for (let index = 0; index < state.symbolNext; index++) {
    let distance = state.distances[index], length = state.lengths[index];
    if (distance === 0) {
      sendCode(state, length, lTree);
      continue;
    }
    const lengthCode = LENGTH_CODE[length];
    sendCode(state, lengthCode + LITERALS + 1, lTree);
    if (EXTRA_LBITS[lengthCode] !== 0) {
      length -= BASE_LENGTH[lengthCode];
      sendBits(state, length, EXTRA_LBITS[lengthCode]);
    }
    distance--;
    const distanceCode = getDistanceCode(distance);
    sendCode(state, distanceCode, dTree);
    if (EXTRA_DBITS[distanceCode] !== 0) {
      distance -= BASE_DIST[distanceCode];
      sendBits(state, distance, EXTRA_DBITS[distanceCode]);
    }
  }
  sendCode(state, END_BLOCK, lTree);
};
const flushTreeBlock = (state, start, storedLength, last) => {
  let maxBlIndex = 0, optBytes, staticBytes;
  if (state.level > 0) {
    buildTree(state, state.lDesc);
    buildTree(state, state.dDesc);
    maxBlIndex = buildBlTree(state);
    optBytes = (state.optLength + 10) >>> 3;
    staticBytes = (state.staticLength + 10) >>> 3;
    if (staticBytes <= optBytes || state.strategy === Z_FIXED) optBytes = staticBytes;
  } else {
    optBytes = staticBytes = storedLength + 5;
  }
  if (storedLength + 4 <= optBytes && start >= 0) {
    sendStoredBlock(state, start, storedLength, last);
  } else if (staticBytes === optBytes) {
    sendBits(state, 2 + last, 3);
    compressBlock(state, STATIC_LTREE, STATIC_DTREE);
  } else {
    sendBits(state, 4 + last, 3);
    sendAllTrees(state, state.lDesc.maxCode + 1, state.dDesc.maxCode + 1, maxBlIndex + 1);
    compressBlock(state, state.dynLtree, state.dynDtree);
  }
  initBlock(state);
  if (last) alignBits(state);
};
const tallyLiteral = (state, value) => {
  state.distances[state.symbolNext] = 0;
  state.lengths[state.symbolNext++] = value;
  state.dynLtree[2 * value]++;
  return state.symbolNext === state.symbolEnd;
};
const tallyDistance = (state, distance, length) => {
  state.distances[state.symbolNext] = distance;
  state.lengths[state.symbolNext++] = length;
  state.dynLtree[2 * (LENGTH_CODE[length] + LITERALS + 1)]++;
  state.dynDtree[2 * getDistanceCode(distance - 1)]++;
  return state.symbolNext === state.symbolEnd;
};

const clearHash = (state) => {
  TypedArrayPrototypeFill(state.head, 0);
};
const slideHash = (state) => {
  const size = state.windowSize;
  for (let index = 0; index < state.hashSize; index++) {
    const position = state.head[index];
    if (position !== 0) state.head[index] = position >= size ? position - size : 0;
  }
  for (let index = 0; index < size; index++) {
    const position = state.previous[index];
    if (position !== 0) state.previous[index] = position >= size ? position - size : 0;
  }
};
const readBuffer = (stream, target, start, size) => {
  const length = stream.availIn > size ? size : stream.availIn;
  if (length === 0) return 0;
  stream.availIn -= length;
  copyBytes(target, start, stream.input, stream.nextIn, length);
  if (stream.state.wrap === 2) stream.adler = updateCrc(CRC_TABLE, stream.adler, stream.input, stream.nextIn, length);
  else if (stream.state.wrap === 1) stream.adler = adler32(stream.adler, stream.input, stream.nextIn, length);
  stream.nextIn += length;
  stream.totalIn += length;
  return length;
};
const insertString = (state, position) => {
  const window = state.window;
  const value = window[position] | (window[position + 1] << 8) | (window[position + 2] << 16) | (window[position + 3] << 24);
  const hash = ((MathImul(value, 66521) + 66521) >>> 16) & state.hashMask;
  const head = (state.previous[position & state.windowMask] = state.head[hash]);
  state.head[hash] = position;
  return head;
};
const fillWindow = (state) => {
  const stream = state.stream, size = state.windowSize;
  do {
    let more = 2 * size - state.lookahead - state.start;
    if (state.start >= size + size - MIN_LOOKAHEAD) {
      TypedArrayPrototypeCopyWithin(state.window, 0, size, 2 * size - more);
      state.matchStart -= size;
      state.start -= size;
      state.blockStart -= size;
      if (state.insert > state.start) state.insert = state.start;
      slideHash(state);
      more += size;
    }
    if (stream.availIn === 0) break;
    state.lookahead += readBuffer(stream, state.window, state.start + state.lookahead, more);
    if (state.lookahead + state.insert > MIN_MATCH) {
      let position = state.start - state.insert;
      while (state.insert !== 0) {
        insertString(state, position);
        position++;
        state.insert--;
        if (state.lookahead + state.insert <= MIN_MATCH) break;
      }
    }
  } while (state.lookahead < MIN_LOOKAHEAD && stream.availIn !== 0);
};
const flushPending = (stream) => {
  const state = stream.state;
  flushBits(state);
  const length = state.pending > stream.availOut ? stream.availOut : state.pending;
  if (length === 0) return;
  copyBytes(stream.output, stream.nextOut, state.pendingBuffer, state.pendingOut, length);
  stream.nextOut += length;
  state.pendingOut += length;
  stream.availOut -= length;
  state.pending -= length;
  if (state.pending === 0) state.pendingOut = 0;
};
const flushBlockOnly = (state, last) => {
  flushTreeBlock(state, state.blockStart, state.start - state.blockStart, last);
  state.blockStart = state.start;
  flushPending(state.stream);
};
const NEED_MORE = 0, BLOCK_DONE = 1, FINISH_STARTED = 2, FINISH_DONE = 3;
const finishDeflate = (state, flush) => {
  if (flush === Z_FINISH) {
    flushBlockOnly(state, 1);
    return state.stream.availOut === 0 && (state.pending !== 0 || state.wrap !== 0) ? FINISH_STARTED : FINISH_DONE;
  }
  if (state.symbolNext !== 0) {
    flushBlockOnly(state, 0);
    if (state.stream.availOut === 0) return NEED_MORE;
  }
  return BLOCK_DONE;
};
const findLongestMatch = (state, first) => {
  const window = state.window, scan = state.start, previous = state.previous;
  const limit = scan > state.windowSize - MIN_LOOKAHEAD ? scan - (state.windowSize - MIN_LOOKAHEAD) : 0;
  const niceMatch = state.niceMatch > state.lookahead ? state.lookahead : state.niceMatch;
  let chainLength = state.previousLength >= state.goodMatch ? state.maxChainLength >> 2 : state.maxChainLength;
  let bestLength = state.previousLength, match = first;
  let scanEndBefore = window[scan + bestLength - 1], scanEnd = window[scan + bestLength];
  do {
    if (
      window[match + bestLength] === scanEnd &&
      window[match + bestLength - 1] === scanEndBefore &&
      window[match] === window[scan] &&
      window[match + 1] === window[scan + 1]
    ) {
      let length = 3;
      while (length < MAX_MATCH && window[scan + length] === window[match + length]) length++;
      if (length > bestLength) {
        state.matchStart = match;
        bestLength = length;
        if (length >= niceMatch) break;
        scanEndBefore = window[scan + bestLength - 1];
        scanEnd = window[scan + bestLength];
      }
    }
    match = previous[match & state.windowMask];
  } while (match > limit && --chainLength !== 0);
  return bestLength <= state.lookahead ? bestLength : state.lookahead;
};
const deflateStored = (state, flush) => {
  const stream = state.stream, size = state.windowSize;
  let last = 0, used = stream.availIn;
  do {
    let length = MAX_STORED, have = (state.bitCount + 42) >> 3;
    if (stream.availOut < have) break;
    have = stream.availOut - have;
    let left = state.start - state.blockStart;
    if (length > left + stream.availIn) length = left + stream.availIn;
    if (length > have) length = have;
    const isAll = length === left + stream.availIn;
    if (length < state.minBlock && ((length === 0 && flush !== Z_FINISH) || flush === Z_NO_FLUSH || !isAll)) break;
    last = flush === Z_FINISH && isAll ? 1 : 0;
    sendStoredBlock(state, 0, 0, last);
    state.pendingBuffer[state.pending - 4] = length;
    state.pendingBuffer[state.pending - 3] = length >> 8;
    state.pendingBuffer[state.pending - 2] = ~length;
    state.pendingBuffer[state.pending - 1] = ~length >> 8;
    flushPending(stream);
    if (left !== 0) {
      if (left > length) left = length;
      copyBytes(stream.output, stream.nextOut, state.window, state.blockStart, left);
      stream.nextOut += left;
      stream.availOut -= left;
      state.blockStart += left;
      length -= left;
    }
    if (length !== 0) {
      readBuffer(stream, stream.output, stream.nextOut, length);
      stream.nextOut += length;
      stream.availOut -= length;
    }
  } while (last === 0);
  used -= stream.availIn;
  if (used !== 0) {
    if (used >= size) {
      state.matches = 2;
      copyBytes(state.window, 0, stream.input, stream.nextIn - size, size);
      state.start = size;
      state.insert = state.start;
    } else {
      if (2 * size - state.start <= used) {
        state.start -= size;
        TypedArrayPrototypeCopyWithin(state.window, 0, size, size + state.start);
        if (state.matches < 2) state.matches++;
        if (state.insert > state.start) state.insert = state.start;
      }
      copyBytes(state.window, state.start, stream.input, stream.nextIn - used, used);
      state.start += used;
      state.insert += used > size - state.insert ? size - state.insert : used;
    }
    state.blockStart = state.start;
  }
  if (last !== 0) return FINISH_DONE;
  if (flush !== Z_NO_FLUSH && flush !== Z_FINISH && stream.availIn === 0 && state.start === state.blockStart) return BLOCK_DONE;
  let have = 2 * size - state.start;
  if (stream.availIn > have && state.blockStart >= size) {
    state.blockStart -= size;
    state.start -= size;
    TypedArrayPrototypeCopyWithin(state.window, 0, size, size + state.start);
    if (state.matches < 2) state.matches++;
    have += size;
    if (state.insert > state.start) state.insert = state.start;
  }
  if (have > stream.availIn) have = stream.availIn;
  if (have !== 0) {
    readBuffer(stream, state.window, state.start, have);
    state.start += have;
    state.insert += have > size - state.insert ? size - state.insert : have;
  }
  have = state.pendingBufferSize - ((state.bitCount + 42) >> 3);
  if (have > MAX_STORED) have = MAX_STORED;
  const left = state.start - state.blockStart;
  if (left >= (have > size ? size : have) || ((left !== 0 || flush === Z_FINISH) && flush !== Z_NO_FLUSH && stream.availIn === 0 && left <= have)) {
    const length = left > have ? have : left;
    last = flush === Z_FINISH && stream.availIn === 0 && length === left ? 1 : 0;
    sendStoredBlock(state, state.blockStart, length, last);
    state.blockStart += length;
    flushPending(stream);
  }
  return last !== 0 ? FINISH_STARTED : NEED_MORE;
};
const deflateFast = (state, flush) => {
  for (;;) {
    if (state.lookahead < MIN_LOOKAHEAD) {
      fillWindow(state);
      if (state.lookahead < MIN_LOOKAHEAD && flush === Z_NO_FLUSH) return NEED_MORE;
      if (state.lookahead === 0) break;
    }
    const head = state.lookahead >= MIN_MATCH ? insertString(state, state.start) : 0;
    if (head !== 0 && state.start - head <= state.windowSize - MIN_LOOKAHEAD) state.matchLength = findLongestMatch(state, head);
    let isFull;
    if (state.matchLength >= MIN_MATCH) {
      isFull = tallyDistance(state, state.start - state.matchStart, state.matchLength - MIN_MATCH);
      state.lookahead -= state.matchLength;
      if (state.matchLength <= state.maxLazyMatch && state.lookahead >= MIN_MATCH) {
        state.matchLength--;
        do {
          state.start++;
          insertString(state, state.start);
        } while (--state.matchLength !== 0);
        state.start++;
      } else {
        state.start += state.matchLength;
        state.matchLength = 0;
      }
    } else {
      isFull = tallyLiteral(state, state.window[state.start]);
      state.lookahead--;
      state.start++;
    }
    if (isFull) {
      flushBlockOnly(state, 0);
      if (state.stream.availOut === 0) return NEED_MORE;
    }
  }
  state.insert = state.start < MIN_MATCH - 1 ? state.start : MIN_MATCH - 1;
  return finishDeflate(state, flush);
};
const deflateSlow = (state, flush) => {
  for (;;) {
    if (state.lookahead < MIN_LOOKAHEAD) {
      fillWindow(state);
      if (state.lookahead < MIN_LOOKAHEAD && flush === Z_NO_FLUSH) return NEED_MORE;
      if (state.lookahead === 0) break;
    }
    const head = state.lookahead >= MIN_MATCH ? insertString(state, state.start) : 0;
    state.previousLength = state.matchLength;
    const previousMatch = state.matchStart;
    state.matchLength = MIN_MATCH - 1;
    if (head !== 0 && state.previousLength < state.maxLazyMatch && state.start - head <= state.windowSize - MIN_LOOKAHEAD) {
      state.matchLength = findLongestMatch(state, head);
      if (state.matchLength <= 5 && (state.strategy === Z_FILTERED || (state.matchLength === MIN_MATCH && state.start - state.matchStart > TOO_FAR)))
        state.matchLength = MIN_MATCH - 1;
    }
    if (state.previousLength >= MIN_MATCH && state.matchLength <= state.previousLength) {
      const maxInsert = state.start + state.lookahead - MIN_MATCH;
      const isFull = tallyDistance(state, state.start - 1 - previousMatch, state.previousLength - MIN_MATCH);
      state.lookahead -= state.previousLength - 1;
      state.previousLength -= 2;
      do {
        if (++state.start <= maxInsert) insertString(state, state.start);
      } while (--state.previousLength !== 0);
      state.isMatchAvailable = false;
      state.matchLength = MIN_MATCH - 1;
      state.start++;
      if (isFull) {
        flushBlockOnly(state, 0);
        if (state.stream.availOut === 0) return NEED_MORE;
      }
    } else if (state.isMatchAvailable) {
      if (tallyLiteral(state, state.window[state.start - 1])) flushBlockOnly(state, 0);
      state.start++;
      state.lookahead--;
      if (state.stream.availOut === 0) return NEED_MORE;
    } else {
      state.isMatchAvailable = true;
      state.start++;
      state.lookahead--;
    }
  }
  if (state.isMatchAvailable) {
    tallyLiteral(state, state.window[state.start - 1]);
    state.isMatchAvailable = false;
  }
  state.insert = state.start < MIN_MATCH - 1 ? state.start : MIN_MATCH - 1;
  return finishDeflate(state, flush);
};
const deflateRle = (state, flush) => {
  const window = state.window;
  for (;;) {
    if (state.lookahead <= MAX_MATCH) {
      fillWindow(state);
      if (state.lookahead <= MAX_MATCH && flush === Z_NO_FLUSH) return NEED_MORE;
      if (state.lookahead === 0) break;
    }
    state.matchLength = 0;
    if (state.lookahead >= MIN_MATCH && state.start > 0) {
      const previous = window[state.start - 1];
      let length = 0;
      while (length < MAX_MATCH && window[state.start + length] === previous) length++;
      if (length >= MIN_MATCH) state.matchLength = length > state.lookahead ? state.lookahead : length;
    }
    let isFull;
    if (state.matchLength >= MIN_MATCH) {
      isFull = tallyDistance(state, 1, state.matchLength - MIN_MATCH);
      state.lookahead -= state.matchLength;
      state.start += state.matchLength;
      state.matchLength = 0;
    } else {
      isFull = tallyLiteral(state, window[state.start]);
      state.lookahead--;
      state.start++;
    }
    if (isFull) {
      flushBlockOnly(state, 0);
      if (state.stream.availOut === 0) return NEED_MORE;
    }
  }
  state.insert = 0;
  return finishDeflate(state, flush);
};
const deflateHuffman = (state, flush) => {
  for (;;) {
    if (state.lookahead === 0) {
      fillWindow(state);
      if (state.lookahead === 0) {
        if (flush === Z_NO_FLUSH) return NEED_MORE;
        break;
      }
    }
    state.matchLength = 0;
    const isFull = tallyLiteral(state, state.window[state.start]);
    state.lookahead--;
    state.start++;
    if (isFull) {
      flushBlockOnly(state, 0);
      if (state.stream.availOut === 0) return NEED_MORE;
    }
  }
  state.insert = 0;
  return finishDeflate(state, flush);
};
const CONFIGURATIONS = [
  [0, 0, 0, 0, deflateStored],
  [4, 4, 8, 4, deflateFast],
  [4, 5, 16, 8, deflateFast],
  [4, 6, 32, 32, deflateFast],
  [4, 4, 16, 16, deflateSlow],
  [8, 16, 32, 32, deflateSlow],
  [8, 16, 128, 128, deflateSlow],
  [8, 32, 128, 256, deflateSlow],
  [32, 128, 258, 1024, deflateSlow],
  [32, 258, 258, 4096, deflateSlow],
];
const setLevel = (state, level) => {
  const configuration = CONFIGURATIONS[level];
  state.level = level;
  state.goodMatch = configuration[0];
  state.maxLazyMatch = configuration[1];
  state.niceMatch = configuration[2];
  state.maxChainLength = configuration[3];
};
const INIT_STATE = 42, GZIP_STATE = 57, BUSY_STATE = 113, FINISH_STATE = 666;
const deflateReset = (stream) => {
  const state = stream.state;
  stream.totalIn = 0;
  stream.message = undefined;
  state.pending = 0;
  state.pendingOut = 0;
  if (state.wrap < 0) state.wrap = -state.wrap;
  state.status = state.wrap === 2 ? GZIP_STATE : INIT_STATE;
  stream.adler = state.wrap === 2 ? 0 : 1;
  state.lastFlush = -2;
  initTrees(state);
  clearHash(state);
  setLevel(state, state.level);
  state.start = 0;
  state.blockStart = 0;
  state.lookahead = 0;
  state.insert = 0;
  state.matchLength = state.previousLength = MIN_MATCH - 1;
  state.isMatchAvailable = false;
  return Z_OK;
};
const deflateInit = (stream, requestedLevel, requestedBits, memoryLevel, strategy) => {
  const wrap = requestedBits < 0 ? 0 : requestedBits > 15 ? 2 : 1;
  const bits = wrap === 0 ? -requestedBits : wrap === 2 ? requestedBits - 16 : requestedBits;
  stream.message = undefined;
  if (bits === 8 && wrap !== 1) return Z_STREAM_ERROR;
  const windowSize = 1 << (bits === 8 ? 9 : bits);
  const hashSize = 1 << (memoryLevel + 7 < 15 ? 15 : memoryLevel + 7);
  const symbolSize = 1 << (memoryLevel + 6);
  const dynLtree = new Uint16Array(2 * HEAP_SIZE), dynDtree = new Uint16Array(2 * (2 * D_CODES + 1)), blTree = new Uint16Array(2 * (2 * BL_CODES + 1));
  const pendingBufferSize = 4 * symbolSize;
  stream.state = {
    stream,
    status: INIT_STATE,
    pendingBuffer: new Uint8Array(pendingBufferSize),
    pendingBufferSize,
    pendingOut: 0,
    pending: 0,
    wrap,
    lastFlush: -2,
    windowSize,
    windowBits: bits === 8 ? 9 : bits,
    windowMask: windowSize - 1,
    window: new Uint8Array(2 * (windowSize + 8)),
    previous: new Uint16Array(windowSize),
    head: new Uint16Array(hashSize),
    hashSize,
    hashMask: hashSize - 1,
    minBlock: pendingBufferSize - 5 > windowSize ? windowSize : pendingBufferSize - 5,
    blockStart: 0,
    matchLength: 0,
    isMatchAvailable: false,
    start: 0,
    matchStart: 0,
    lookahead: 0,
    previousLength: 0,
    maxChainLength: 0,
    maxLazyMatch: 0,
    level: requestedLevel === -1 ? 6 : requestedLevel,
    strategy,
    goodMatch: 0,
    niceMatch: 0,
    dynLtree,
    dynDtree,
    blTree,
    lDesc: { tree: dynLtree, maxCode: 0, fixed: STATIC_L_DESC },
    dDesc: { tree: dynDtree, maxCode: 0, fixed: STATIC_D_DESC },
    blDesc: { tree: blTree, maxCode: 0, fixed: STATIC_BL_DESC },
    blCount: new Uint16Array(MAX_BITS + 1),
    heap: new Uint16Array(HEAP_SIZE),
    heapLength: 0,
    heapMax: 0,
    depth: new Uint8Array(HEAP_SIZE),
    distances: new Uint16Array(symbolSize),
    lengths: new Uint8Array(symbolSize),
    symbolNext: 0,
    symbolEnd: symbolSize - 1,
    optLength: 0,
    staticLength: 0,
    matches: 0,
    insert: 0,
    bitBuffer: 0,
    bitCount: 0,
  };
  return deflateReset(stream);
};
const deflateSetDictionary = (stream, dictionary) => {
  const state = stream.state, wrap = state.wrap;
  if (wrap === 2 || (wrap === 1 && state.status !== INIT_STATE) || state.lookahead !== 0 || (wrap === 0 && state.start !== state.blockStart)) return Z_STREAM_ERROR;
  const length = TypedArrayPrototypeGetLength(dictionary);
  if (wrap === 1) stream.adler = adler32(stream.adler, dictionary, 0, length);
  state.wrap = 0;
  if (length >= state.windowSize && wrap === 0) {
    clearHash(state);
    state.start = 0;
    state.blockStart = 0;
    state.insert = 0;
  }
  const used = length > state.windowSize ? state.windowSize : length;
  const input = stream.input, nextIn = stream.nextIn, availIn = stream.availIn;
  stream.input = dictionary;
  stream.nextIn = length - used;
  stream.availIn = used;
  fillWindow(state);
  while (state.lookahead >= MIN_MATCH) {
    let position = state.start;
    for (let count = state.lookahead - (MIN_MATCH - 1); count !== 0; count--) {
      insertString(state, position);
      position++;
    }
    state.start = position;
    state.lookahead = MIN_MATCH - 1;
    fillWindow(state);
  }
  state.start += state.lookahead;
  state.blockStart = state.start;
  state.insert = state.lookahead;
  state.lookahead = 0;
  state.matchLength = state.previousLength = MIN_MATCH - 1;
  state.isMatchAvailable = false;
  stream.input = input;
  stream.nextIn = nextIn;
  stream.availIn = availIn;
  state.wrap = wrap;
  return Z_OK;
};
const failStream = (stream, error) => {
  stream.message = error === Z_BUF_ERROR ? "buffer error" : "stream error";
  return error;
};
const rankFlush = (flush) => flush * 2 - (flush > 4 ? 9 : 0);
const deflate = (stream, flush) => {
  const state = stream.state;
  if (state.status === FINISH_STATE && flush !== Z_FINISH) return failStream(stream, Z_STREAM_ERROR);
  if (stream.availOut === 0) return failStream(stream, Z_BUF_ERROR);
  const oldFlush = state.lastFlush;
  state.lastFlush = flush;
  if (state.pending !== 0) {
    flushPending(stream);
    if (stream.availOut === 0) {
      state.lastFlush = -1;
      return Z_OK;
    }
  } else if (stream.availIn === 0 && rankFlush(flush) <= rankFlush(oldFlush) && flush !== Z_FINISH) {
    return failStream(stream, Z_BUF_ERROR);
  }
  if (state.status === FINISH_STATE && stream.availIn !== 0) return failStream(stream, Z_BUF_ERROR);
  if (state.status === INIT_STATE && state.wrap === 0) state.status = BUSY_STATE;
  if (state.status === INIT_STATE) {
    const levelFlags = state.strategy >= Z_HUFFMAN_ONLY || state.level < 2 ? 0 : state.level < 6 ? 1 : state.level === 6 ? 2 : 3;
    const header = ((8 + ((state.windowBits - 8) << 4)) << 8) | (levelFlags << 6) | (state.start !== 0 ? 0x20 : 0);
    putShortMSB(state, header + 31 - (header % 31));
    if (state.start !== 0) {
      putShortMSB(state, stream.adler >>> 16);
      putShortMSB(state, stream.adler & 0xffff);
    }
    stream.adler = 1;
    state.status = BUSY_STATE;
    flushPending(stream);
    if (state.pending !== 0) {
      state.lastFlush = -1;
      return Z_OK;
    }
  }
  if (state.status === GZIP_STATE) {
    stream.adler = 0;
    putByte(state, 31);
    putByte(state, 139);
    putByte(state, 8);
    for (let count = 0; count < 5; count++) putByte(state, 0);
    putByte(state, state.level === 9 ? 2 : state.strategy >= Z_HUFFMAN_ONLY || state.level < 2 ? 4 : 0);
    putByte(state, OS_CODE);
    state.status = BUSY_STATE;
    flushPending(stream);
    if (state.pending !== 0) {
      state.lastFlush = -1;
      return Z_OK;
    }
  }
  if (stream.availIn !== 0 || state.lookahead !== 0 || (flush !== Z_NO_FLUSH && state.status !== FINISH_STATE)) {
    const run = state.level === 0 ? deflateStored : state.strategy === Z_HUFFMAN_ONLY ? deflateHuffman : state.strategy === Z_RLE ? deflateRle : CONFIGURATIONS[state.level][4];
    const result = run(state, flush);
    if (result === FINISH_STARTED || result === FINISH_DONE) state.status = FINISH_STATE;
    if (result === NEED_MORE || result === FINISH_STARTED) {
      if (stream.availOut === 0) state.lastFlush = -1;
      return Z_OK;
    }
    if (result === BLOCK_DONE) {
      if (flush === Z_PARTIAL_FLUSH) {
        alignTrees(state);
      } else if (flush !== Z_BLOCK) {
        sendStoredBlock(state, 0, 0, 0);
        if (flush === Z_FULL_FLUSH) {
          clearHash(state);
          if (state.lookahead === 0) {
            state.start = 0;
            state.blockStart = 0;
            state.insert = 0;
          }
        }
      }
      flushPending(stream);
      if (stream.availOut === 0) {
        state.lastFlush = -1;
        return Z_OK;
      }
    }
  }
  if (flush !== Z_FINISH) return Z_OK;
  if (state.wrap <= 0) return Z_STREAM_END;
  if (state.wrap === 2) {
    putShort(state, stream.adler);
    putShort(state, stream.adler >>> 16);
    putShort(state, stream.totalIn);
    putShort(state, stream.totalIn >>> 16);
  } else {
    putShortMSB(state, stream.adler >>> 16);
    putShortMSB(state, stream.adler & 0xffff);
  }
  flushPending(stream);
  if (state.wrap > 0) state.wrap = -state.wrap;
  return state.pending !== 0 ? Z_OK : Z_STREAM_END;
};
const deflateParams = (stream, requestedLevel, strategy) => {
  const state = stream.state, level = requestedLevel === -1 ? 6 : requestedLevel;
  if (level < 0 || level > 9 || strategy < 0 || strategy > Z_FIXED) return Z_STREAM_ERROR;
  if ((strategy !== state.strategy || CONFIGURATIONS[state.level][4] !== CONFIGURATIONS[level][4]) && state.lastFlush !== -2) {
    const error = deflate(stream, Z_BLOCK);
    if (error === Z_STREAM_ERROR) return error;
    if (stream.availIn !== 0 || state.start - state.blockStart + state.lookahead !== 0) return Z_BUF_ERROR;
  }
  if (state.level !== level) {
    if (state.level === 0 && state.matches !== 0) {
      if (state.matches === 1) slideHash(state);
      else clearHash(state);
      state.matches = 0;
    }
    setLevel(state, level);
  }
  state.strategy = strategy;
  return Z_OK;
};

const CODES = 0, LENS = 1, DISTS = 2, ENOUGH_LENS = 1332, ENOUGH_DISTS = 592;
const LENGTH_BASES = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258, 0, 0];
const LENGTH_EXTRAS = [16, 16, 16, 16, 16, 16, 16, 16, 17, 17, 17, 17, 18, 18, 18, 18, 19, 19, 19, 19, 20, 20, 20, 20, 21, 21, 21, 21, 16, 71, 77];
const DISTANCE_BASES = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 0, 0];
const DISTANCE_EXTRAS = [16, 16, 16, 16, 17, 17, 18, 18, 19, 19, 20, 20, 21, 21, 22, 22, 23, 23, 24, 24, 25, 25, 26, 26, 27, 27, 28, 28, 29, 29, 64, 64];
const buildInflateTable = (type, lengths, lengthsStart, codes, table, tableStart, rootBits, work) => {
  const counts = new Uint16Array(MAX_BITS + 1), offsets = new Uint16Array(MAX_BITS + 1);
  for (let index = 0; index < codes; index++) counts[lengths[lengthsStart + index]]++;
  let max = MAX_BITS;
  for (; max >= 1; max--) if (counts[max] !== 0) break;
  if (max === 0) {
    table[tableStart] = table[tableStart + 1] = (64 << 24) | (1 << 16);
    return { bits: 1, used: 2 };
  }
  let min = 1;
  for (; min < max; min++) if (counts[min] !== 0) break;
  const root = rootBits > max ? max : rootBits < min ? min : rootBits;
  let left = 1;
  for (let length = 1; length <= MAX_BITS; length++) {
    left = (left << 1) - counts[length];
    if (left < 0) return undefined;
  }
  if (left > 0 && (type === CODES || max !== 1)) return undefined;
  for (let length = 1; length < MAX_BITS; length++) offsets[length + 1] = offsets[length] + counts[length];
  for (let index = 0; index < codes; index++) {
    const length = lengths[lengthsStart + index];
    if (length !== 0) work[offsets[length]++] = index;
  }
  const bases = type === LENS ? LENGTH_BASES : DISTANCE_BASES, extras = type === LENS ? LENGTH_EXTRAS : DISTANCE_EXTRAS;
  const match = type === CODES ? 20 : type === LENS ? 257 : 0;
  const mask = (1 << root) - 1;
  let huffman = 0, symbol = 0, length = min, next = tableStart, current = root, drop = 0, low = -1, used = 1 << root;
  if ((type === LENS && used > ENOUGH_LENS) || (type === DISTS && used > ENOUGH_DISTS)) return undefined;
  for (;;) {
    const value = work[symbol];
    const entry =
      ((length - drop) << 16) |
      (value + 1 < match ? value : value >= match ? (extras[value - match] << 24) | bases[value - match] : 96 << 24);
    const step = 1 << (length - drop), size = 1 << current;
    for (let fill = size - step; fill >= 0; fill -= step) table[next + (huffman >> drop) + fill] = entry;
    let increment = 1 << (length - 1);
    while (huffman & increment) increment >>= 1;
    huffman = increment !== 0 ? (huffman & (increment - 1)) + increment : 0;
    symbol++;
    if (--counts[length] === 0) {
      if (length === max) break;
      length = lengths[lengthsStart + work[symbol]];
    }
    if (length > root && (huffman & mask) !== low) {
      if (drop === 0) drop = root;
      next += size;
      current = length - drop;
      let remaining = 1 << current;
      while (current + drop < max) {
        remaining -= counts[current + drop];
        if (remaining <= 0) break;
        current++;
        remaining <<= 1;
      }
      used += 1 << current;
      if ((type === LENS && used > ENOUGH_LENS) || (type === DISTS && used > ENOUGH_DISTS)) return undefined;
      low = huffman & mask;
      table[tableStart + low] = (current << 24) | (root << 16) | (next - tableStart);
    }
  }
  if (huffman !== 0) table[next + huffman] = (64 << 24) | ((length - drop) << 16);
  return { bits: root, used };
};
const FIXED_CODES = new Int32Array(544);
const initFixedCodes = () => {
  const lengths = new Uint16Array(288), work = new Uint16Array(288);
  for (let index = 0; index < 288; index++) lengths[index] = STATIC_LTREE[2 * index + 1];
  buildInflateTable(LENS, lengths, 0, 288, FIXED_CODES, 0, 9, work);
  TypedArrayPrototypeFill(lengths, 5, 0, 32);
  buildInflateTable(DISTS, lengths, 0, 32, FIXED_CODES, 512, 5, work);
};
initFixedCodes();

const HEAD = 0, FLAGS = 1, TIME = 2, OS = 3, EXLEN = 4, EXTRA = 5, NAME = 6, COMMENT = 7, HCRC = 8, DICTID = 9, DICT = 10, TYPE = 11, TYPEDO = 12, STORED = 13, COPY = 15, TABLE = 16;
const LENLENS = 17, CODELENS = 18, LEN = 20, LENEXT = 21, DIST = 22, DISTEXT = 23, MATCH = 24, LIT = 25, CHECK = 26, LENGTH = 27, DONE = 28, BAD = 29;
const inflateReset = (stream) => {
  const state = stream.state;
  if (state.windowBits !== state.requestedBits) {
    state.window = undefined;
    state.windowBits = state.requestedBits;
  } else if (state.window !== undefined) {
    TypedArrayPrototypeFill(state.window, 0);
  }
  state.windowSize = 0;
  state.windowHave = 0;
  state.windowNext = 0;
  stream.totalIn = 0;
  state.total = 0;
  stream.message = undefined;
  if (state.wrap !== 0) stream.adler = state.wrap & 1;
  state.mode = HEAD;
  state.isLast = false;
  state.hasDictionary = false;
  state.flags = -1;
  state.hold = 0;
  state.bits = 0;
  state.lengthTable = state.distanceTable = state.codes;
  state.lengthStart = state.distanceStart = 0;
  return Z_OK;
};
const inflateInit = (stream, requestedBits) => {
  const wrap = requestedBits < 0 ? 0 : (requestedBits >> 4) + 5;
  const bits = requestedBits < 0 ? -requestedBits : requestedBits & 15;
  stream.message = undefined;
  if (bits !== 0 && bits < 8) return Z_STREAM_ERROR;
  const codes = new Int32Array(ENOUGH_LENS + ENOUGH_DISTS);
  stream.state = {
    mode: HEAD,
    isLast: false,
    wrap,
    hasDictionary: false,
    flags: -1,
    check: 1,
    total: 0,
    requestedBits: bits,
    windowBits: bits,
    windowSize: 0,
    windowHave: 0,
    windowNext: 0,
    window: undefined,
    hold: 0,
    bits: 0,
    length: 0,
    offset: 0,
    extra: 0,
    lengthTable: codes,
    lengthStart: 0,
    lengthBits: 0,
    distanceTable: codes,
    distanceStart: 0,
    distanceBits: 0,
    codeCount: 0,
    lengthCount: 0,
    distanceCount: 0,
    have: 0,
    lengths: new Uint16Array(320),
    work: new Uint16Array(288),
    codes,
  };
  return inflateReset(stream);
};
const updateWindow = (state, bytes, end, length) => {
  if (state.window === undefined) state.window = new Uint8Array(1 << state.windowBits);
  if (state.windowSize === 0) {
    state.windowSize = 1 << state.windowBits;
    state.windowNext = 0;
    state.windowHave = 0;
  }
  const size = state.windowSize;
  if (length >= size) {
    copyBytes(state.window, 0, bytes, end - size, size);
    state.windowNext = 0;
    state.windowHave = size;
    return;
  }
  const first = size - state.windowNext > length ? length : size - state.windowNext;
  copyBytes(state.window, state.windowNext, bytes, end - length, first);
  const rest = length - first;
  if (rest !== 0) {
    copyBytes(state.window, 0, bytes, end - rest, rest);
    state.windowNext = rest;
    state.windowHave = size;
  } else {
    state.windowNext += first;
    if (state.windowNext === size) state.windowNext = 0;
    if (state.windowHave < size) state.windowHave += first;
  }
};
const updateCheck = (state, bytes, start, length) => (state.flags !== 0 ? updateCrc(CRC_TABLE, state.check, bytes, start, length) : adler32(state.check, bytes, start, length));
const updateCrcOfWord = (check, word, length) => updateCrc(CRC_TABLE, check, [word & 255, (word >>> 8) & 255, (word >>> 16) & 255, word >>> 24], 0, length);
const swapBytes = (word) => (((word & 255) << 24) | ((word & 0xff00) << 8) | ((word >>> 8) & 0xff00) | (word >>> 24)) >>> 0;
const failInflate = (stream, message) => {
  stream.message = message;
  stream.state.mode = BAD;
};
const copyMatch = (output, put, distance, length) => {
  for (let index = 0; index < length; index++) output[put + index] = output[put + index - distance];
};
const inflateFast = (stream, startOut) => {
  const state = stream.state, input = stream.input, output = stream.output;
  const lengthTable = state.lengthTable, distanceTable = state.distanceTable, lengthStart = state.lengthStart, distanceStart = state.distanceStart;
  const lengthMask = (1 << state.lengthBits) - 1, distanceMask = (1 << state.distanceBits) - 1;
  const lastIn = stream.nextIn + stream.availIn - 14, endOut = stream.nextOut + stream.availOut - 259;
  const beginOut = stream.nextOut - (startOut - stream.availOut);
  let next = stream.nextIn, put = stream.nextOut, hold = state.hold, bits = state.bits;
  decoding: do {
    if (bits < 15) {
      hold |= (input[next] | (input[next + 1] << 8)) << bits;
      next += 2;
      bits += 16;
    }
    let entry = lengthTable[lengthStart + (hold & lengthMask)];
    let operation = entry >>> 24;
    if (operation !== 0 && (operation & 0xf0) === 0) {
      hold >>>= (entry >>> 16) & 255;
      bits -= (entry >>> 16) & 255;
      entry = lengthTable[lengthStart + (entry & 0xffff) + (hold & ((1 << operation) - 1))];
      operation = entry >>> 24;
    }
    hold >>>= (entry >>> 16) & 255;
    bits -= (entry >>> 16) & 255;
    if (operation === 0) {
      output[put++] = entry;
      continue;
    }
    if ((operation & 16) === 0) {
      if ((operation & 32) !== 0) state.mode = TYPE;
      else failInflate(stream, "invalid literal/length code");
      break;
    }
    let length = entry & 0xffff;
    operation &= 15;
    if (operation !== 0) {
      if (bits < operation) {
        hold |= input[next++] << bits;
        bits += 8;
      }
      length += hold & ((1 << operation) - 1);
      hold >>>= operation;
      bits -= operation;
    }
    if (bits < 15) {
      hold |= (input[next] | (input[next + 1] << 8)) << bits;
      next += 2;
      bits += 16;
    }
    entry = distanceTable[distanceStart + (hold & distanceMask)];
    operation = entry >>> 24;
    if ((operation & 0xf0) === 0) {
      hold >>>= (entry >>> 16) & 255;
      bits -= (entry >>> 16) & 255;
      entry = distanceTable[distanceStart + (entry & 0xffff) + (hold & ((1 << operation) - 1))];
      operation = entry >>> 24;
    }
    hold >>>= (entry >>> 16) & 255;
    bits -= (entry >>> 16) & 255;
    if ((operation & 16) === 0) {
      failInflate(stream, "invalid distance code");
      break;
    }
    let distance = entry & 0xffff;
    operation &= 15;
    while (bits < operation) {
      hold |= input[next++] << bits;
      bits += 8;
    }
    distance += hold & ((1 << operation) - 1);
    hold >>>= operation;
    bits -= operation;
    let missing = distance - (put - beginOut);
    if (missing > 0) {
      if (missing > state.windowHave) {
        failInflate(stream, "invalid distance too far back");
        break;
      }
      const window = state.window;
      let from = state.windowNext - missing;
      if (from < 0) from += state.windowSize;
      while (missing !== 0 && length !== 0) {
        output[put++] = window[from++];
        if (from === state.windowSize) from = 0;
        missing--;
        length--;
      }
    }
    copyMatch(output, put, distance, length);
    put += length;
  } while (next < lastIn && put < endOut);
  next -= bits >> 3;
  bits &= 7;
  stream.availIn = lastIn + 14 - next;
  stream.availOut = endOut + 259 - put;
  stream.nextIn = next;
  stream.nextOut = put;
  state.hold = hold & ((1 << bits) - 1);
  state.bits = bits;
};
const inflate = (stream, flush) => {
  const state = stream.state, input = stream.input, output = stream.output;
  if (state.mode === TYPE) state.mode = TYPEDO;
  let put = stream.nextOut, left = stream.availOut, next = stream.nextIn, have = stream.availIn, hold = state.hold, bits = state.bits;
  let startIn = have, startOut = left, result = Z_OK;
  const pullBits = (count) => {
    while (bits < count) {
      if (have === 0) return false;
      have--;
      hold = (hold | (input[next++] << bits)) >>> 0;
      bits += 8;
    }
    return true;
  };
  const dropBits = (count) => {
    hold >>>= count;
    bits -= count;
  };
  const clearBits = () => {
    hold = 0;
    bits = 0;
  };
  const pullCode = (table, start, rootBits) => {
    for (;;) {
      const entry = table[start + (hold & ((1 << rootBits) - 1))];
      if (((entry >>> 16) & 255) <= bits) return entry;
      if (!pullBits(bits + 1)) return undefined;
    }
  };
  const pullSecondCode = (table, start, first) => {
    const firstBits = (first >>> 16) & 255, mask = (1 << (firstBits + (first >>> 24))) - 1;
    for (;;) {
      const entry = table[start + (first & 0xffff) + ((hold & mask) >>> firstBits)];
      if (firstBits + ((entry >>> 16) & 255) <= bits) {
        dropBits(firstBits);
        return entry;
      }
      if (!pullBits(bits + 1)) return undefined;
    }
  };
  const skipText = () => {
    let count = 0, value;
    do value = input[next + count++];
    while (value !== 0 && count < have);
    if ((state.flags & 0x0200) !== 0 && (state.wrap & 4) !== 0) state.check = updateCrc(CRC_TABLE, state.check, input, next, count);
    have -= count;
    next += count;
    return value === 0;
  };
  const checkWord = (length) => {
    if ((state.flags & 0x0200) !== 0 && (state.wrap & 4) !== 0) state.check = updateCrcOfWord(state.check, hold, length);
  };
  leaving: for (;;) {
    switch (state.mode) {
      case HEAD: {
        if (state.wrap === 0) {
          state.mode = TYPEDO;
          break;
        }
        if (!pullBits(16)) break leaving;
        if ((state.wrap & 2) !== 0 && hold === 0x8b1f) {
          if (state.windowBits === 0) state.windowBits = 15;
          state.check = updateCrcOfWord(0, hold, 2);
          clearBits();
          state.mode = FLAGS;
          break;
        }
        if ((state.wrap & 1) === 0 || (((hold & 255) << 8) + (hold >>> 8)) % 31 !== 0) {
          failInflate(stream, "incorrect header check");
          break;
        }
        if ((hold & 15) !== 8) {
          failInflate(stream, "unknown compression method");
          break;
        }
        dropBits(4);
        const length = (hold & 15) + 8;
        if (length > 15 || (state.windowBits !== 0 && length > state.windowBits)) {
          failInflate(stream, "invalid window size");
          break;
        }
        if (state.windowBits === 0) state.windowBits = length;
        state.flags = 0;
        stream.adler = state.check = 1;
        state.mode = (hold & 0x200) !== 0 ? DICTID : TYPE;
        clearBits();
        break;
      }
      case FLAGS:
        if (!pullBits(16)) break leaving;
        state.flags = hold;
        if ((state.flags & 0xff) !== 8) {
          failInflate(stream, "unknown compression method");
          break;
        }
        if ((state.flags & 0xe000) !== 0) {
          failInflate(stream, "unknown header flags set");
          break;
        }
        checkWord(2);
        clearBits();
        state.mode = TIME;
      case TIME:
        if (!pullBits(32)) break leaving;
        checkWord(4);
        clearBits();
        state.mode = OS;
      case OS:
        if (!pullBits(16)) break leaving;
        checkWord(2);
        clearBits();
        state.mode = EXLEN;
      case EXLEN:
        if ((state.flags & 0x0400) !== 0) {
          if (!pullBits(16)) break leaving;
          state.length = hold;
          checkWord(2);
          clearBits();
        }
        state.mode = EXTRA;
      case EXTRA:
        if ((state.flags & 0x0400) !== 0) {
          const count = state.length > have ? have : state.length;
          if (count !== 0) {
            if ((state.flags & 0x0200) !== 0 && (state.wrap & 4) !== 0) state.check = updateCrc(CRC_TABLE, state.check, input, next, count);
            have -= count;
            next += count;
            state.length -= count;
          }
          if (state.length !== 0) break leaving;
        }
        state.length = 0;
        state.mode = NAME;
      case NAME:
        if ((state.flags & 0x0800) !== 0) {
          if (have === 0) break leaving;
          if (!skipText()) break leaving;
        }
        state.length = 0;
        state.mode = COMMENT;
      case COMMENT:
        if ((state.flags & 0x1000) !== 0) {
          if (have === 0) break leaving;
          if (!skipText()) break leaving;
        }
        state.mode = HCRC;
      case HCRC:
        if ((state.flags & 0x0200) !== 0) {
          if (!pullBits(16)) break leaving;
          if ((state.wrap & 4) !== 0 && hold !== (state.check & 0xffff)) {
            failInflate(stream, "header crc mismatch");
            break;
          }
          clearBits();
        }
        stream.adler = state.check = 0;
        state.mode = TYPE;
        break;
      case DICTID:
        if (!pullBits(32)) break leaving;
        stream.adler = state.check = swapBytes(hold);
        clearBits();
        state.mode = DICT;
      case DICT:
        if (!state.hasDictionary) {
          stream.nextOut = put;
          stream.availOut = left;
          stream.nextIn = next;
          stream.availIn = have;
          state.hold = hold;
          state.bits = bits;
          stream.totalIn += startIn - have;
          return Z_NEED_DICT;
        }
        stream.adler = state.check = 1;
        state.mode = TYPE;
      case TYPE:
        if (flush === Z_BLOCK) break leaving;
      case TYPEDO: {
        if (state.isLast) {
          dropBits(bits & 7);
          state.mode = CHECK;
          break;
        }
        if (!pullBits(3)) break leaving;
        state.isLast = (hold & 1) === 1;
        dropBits(1);
        const type = hold & 3;
        if (type === 0) {
          state.mode = STORED;
        } else if (type === 1) {
          state.lengthTable = state.distanceTable = FIXED_CODES;
          state.lengthStart = 0;
          state.lengthBits = 9;
          state.distanceStart = 512;
          state.distanceBits = 5;
          state.mode = LEN;
        } else if (type === 2) {
          state.mode = TABLE;
        } else {
          failInflate(stream, "invalid block type");
        }
        dropBits(2);
        break;
      }
      case STORED:
        dropBits(bits & 7);
        if (!pullBits(32)) break leaving;
        if ((hold & 0xffff) !== ((hold >>> 16) ^ 0xffff)) {
          failInflate(stream, "invalid stored block lengths");
          break;
        }
        state.length = hold & 0xffff;
        clearBits();
        state.mode = COPY;
      case COPY: {
        if (state.length === 0) {
          state.mode = TYPE;
          break;
        }
        const wanted = state.length > have ? have : state.length;
        const count = wanted > left ? left : wanted;
        if (count === 0) break leaving;
        copyBytes(output, put, input, next, count);
        have -= count;
        next += count;
        left -= count;
        put += count;
        state.length -= count;
        break;
      }
      case TABLE:
        if (!pullBits(14)) break leaving;
        state.lengthCount = (hold & 31) + 257;
        state.distanceCount = ((hold >>> 5) & 31) + 1;
        state.codeCount = ((hold >>> 10) & 15) + 4;
        dropBits(14);
        if (state.lengthCount > 286 || state.distanceCount > 30) {
          failInflate(stream, "too many length or distance symbols");
          break;
        }
        state.have = 0;
        state.mode = LENLENS;
      case LENLENS: {
        while (state.have < state.codeCount) {
          if (!pullBits(3)) break leaving;
          state.lengths[BL_ORDER[state.have++]] = hold & 7;
          dropBits(3);
        }
        while (state.have < 19) state.lengths[BL_ORDER[state.have++]] = 0;
        const built = buildInflateTable(CODES, state.lengths, 0, 19, state.codes, 0, 7, state.work);
        if (built === undefined) {
          failInflate(stream, "invalid code lengths set");
          break;
        }
        state.lengthTable = state.distanceTable = state.codes;
        state.lengthStart = state.distanceStart = 0;
        state.lengthBits = built.bits;
        state.have = 0;
        state.mode = CODELENS;
      }
      case CODELENS: {
        const total = state.lengthCount + state.distanceCount;
        while (state.have < total) {
          const entry = pullCode(state.lengthTable, state.lengthStart, state.lengthBits);
          if (entry === undefined) break leaving;
          const value = entry & 0xffff, size = (entry >>> 16) & 255;
          if (value < 16) {
            dropBits(size);
            state.lengths[state.have++] = value;
            continue;
          }
          const extra = value === 16 ? 2 : value === 17 ? 3 : 7;
          if (!pullBits(size + extra)) break leaving;
          dropBits(size);
          if (value === 16 && state.have === 0) {
            failInflate(stream, "invalid bit length repeat");
            break;
          }
          const length = value === 16 ? state.lengths[state.have - 1] : 0;
          const count = (value === 18 ? 11 : 3) + (hold & ((1 << extra) - 1));
          dropBits(extra);
          if (state.have + count > total) {
            failInflate(stream, "invalid bit length repeat");
            break;
          }
          for (let index = 0; index < count; index++) state.lengths[state.have++] = length;
        }
        if (state.mode === BAD) break;
        if (state.lengths[256] === 0) {
          failInflate(stream, "invalid code -- missing end-of-block");
          break;
        }
        const lengthTable = buildInflateTable(LENS, state.lengths, 0, state.lengthCount, state.codes, 0, 10, state.work);
        if (lengthTable === undefined) {
          failInflate(stream, "invalid literal/lengths set");
          break;
        }
        const distanceTable = buildInflateTable(DISTS, state.lengths, state.lengthCount, state.distanceCount, state.codes, lengthTable.used, 9, state.work);
        if (distanceTable === undefined) {
          failInflate(stream, "invalid distances set");
          break;
        }
        state.lengthBits = lengthTable.bits;
        state.distanceStart = lengthTable.used;
        state.distanceBits = distanceTable.bits;
        state.mode = LEN;
      }
      case LEN: {
        if (have >= 15 && left >= 260 && bits < 8) {
          stream.nextOut = put;
          stream.availOut = left;
          stream.nextIn = next;
          stream.availIn = have;
          state.hold = hold;
          state.bits = bits;
          inflateFast(stream, startOut);
          put = stream.nextOut;
          left = stream.availOut;
          next = stream.nextIn;
          have = stream.availIn;
          hold = state.hold;
          bits = state.bits;
          break;
        }
        let entry = pullCode(state.lengthTable, state.lengthStart, state.lengthBits);
        if (entry === undefined) break leaving;
        if (entry >>> 24 !== 0 && ((entry >>> 24) & 0xf0) === 0) {
          entry = pullSecondCode(state.lengthTable, state.lengthStart, entry);
          if (entry === undefined) break leaving;
        }
        dropBits((entry >>> 16) & 255);
        const operation = entry >>> 24;
        state.length = entry & 0xffff;
        if (operation === 0) {
          state.mode = LIT;
          break;
        }
        if ((operation & 32) !== 0) {
          state.mode = TYPE;
          break;
        }
        if ((operation & 64) !== 0) {
          failInflate(stream, "invalid literal/length code");
          break;
        }
        state.extra = operation & 15;
        state.mode = LENEXT;
      }
      case LENEXT:
        if (state.extra !== 0) {
          if (!pullBits(state.extra)) break leaving;
          state.length += hold & ((1 << state.extra) - 1);
          dropBits(state.extra);
        }
        state.mode = DIST;
      case DIST: {
        let entry = pullCode(state.distanceTable, state.distanceStart, state.distanceBits);
        if (entry === undefined) break leaving;
        if (((entry >>> 24) & 0xf0) === 0) {
          entry = pullSecondCode(state.distanceTable, state.distanceStart, entry);
          if (entry === undefined) break leaving;
        }
        dropBits((entry >>> 16) & 255);
        if (((entry >>> 24) & 64) !== 0) {
          failInflate(stream, "invalid distance code");
          break;
        }
        state.offset = entry & 0xffff;
        state.extra = (entry >>> 24) & 15;
        state.mode = DISTEXT;
      }
      case DISTEXT:
        if (state.extra !== 0) {
          if (!pullBits(state.extra)) break leaving;
          state.offset += hold & ((1 << state.extra) - 1);
          dropBits(state.extra);
        }
        state.mode = MATCH;
      case MATCH: {
        if (left === 0) break leaving;
        const missing = state.offset - (startOut - left);
        let count = state.length;
        if (missing > 0) {
          if (missing > state.windowHave) {
            failInflate(stream, "invalid distance too far back");
            break;
          }
          const isWrapped = missing > state.windowNext;
          const from = isWrapped ? state.windowSize - (missing - state.windowNext) : state.windowNext - missing;
          const contiguous = isWrapped ? missing - state.windowNext : missing;
          if (count > contiguous) count = contiguous;
          if (count > left) count = left;
          copyBytes(output, put, state.window, from, count);
        } else {
          if (count > left) count = left;
          copyMatch(output, put, state.offset, count);
        }
        put += count;
        left -= count;
        state.length -= count;
        if (state.length === 0) state.mode = LEN;
        break;
      }
      case LIT:
        if (left === 0) break leaving;
        output[put++] = state.length;
        left--;
        state.mode = LEN;
        break;
      case CHECK:
        if (state.wrap !== 0) {
          if (!pullBits(32)) break leaving;
          startOut -= left;
          state.total += startOut;
          if ((state.wrap & 4) !== 0 && startOut !== 0) stream.adler = state.check = updateCheck(state, output, put - startOut, startOut);
          startOut = left;
          if ((state.wrap & 4) !== 0 && (state.flags !== 0 ? hold : swapBytes(hold)) !== state.check) {
            failInflate(stream, "incorrect data check");
            break;
          }
          clearBits();
        }
        state.mode = LENGTH;
      case LENGTH:
        if (state.wrap !== 0 && state.flags !== 0) {
          if (!pullBits(32)) break leaving;
          if ((state.wrap & 4) !== 0 && hold !== state.total >>> 0) {
            failInflate(stream, "incorrect length check");
            break;
          }
          clearBits();
        }
        state.mode = DONE;
      case DONE:
        result = Z_STREAM_END;
        break leaving;
      default:
        result = Z_DATA_ERROR;
        break leaving;
    }
  }
  stream.nextOut = put;
  stream.availOut = left;
  stream.nextIn = next;
  stream.availIn = have;
  state.hold = hold;
  state.bits = bits;
  startIn -= have;
  startOut -= left;
  if (state.windowSize !== 0 || (startOut !== 0 && state.mode < BAD && (state.mode < CHECK || flush !== Z_FINISH))) updateWindow(state, output, put, startOut);
  stream.totalIn += startIn;
  state.total += startOut;
  if ((state.wrap & 4) !== 0 && startOut !== 0) stream.adler = state.check = updateCheck(state, output, put - startOut, startOut);
  return ((startIn === 0 && startOut === 0) || flush === Z_FINISH) && result === Z_OK ? Z_BUF_ERROR : result;
};
const inflateSetDictionary = (stream, dictionary) => {
  const state = stream.state, length = TypedArrayPrototypeGetLength(dictionary);
  if (state.wrap !== 0 && state.mode !== DICT) return Z_STREAM_ERROR;
  if (state.mode === DICT && adler32(1, dictionary, 0, length) !== state.check) return Z_DATA_ERROR;
  updateWindow(state, dictionary, length, length);
  state.hasDictionary = true;
  return Z_OK;
};

const NONE = 0, DEFLATE = 1, INFLATE = 2, GZIP = 3, GUNZIP = 4, DEFLATERAW = 5, INFLATERAW = 6, UNZIP = 7;
const isDeflating = (mode) => mode === DEFLATE || mode === GZIP || mode === DEFLATERAW;
class ZlibContext {
  mode;
  error = Z_OK;
  flush = Z_NO_FLUSH;
  gzipIdBytesRead = 0;
  isInitialized = false;
  isComplete = true;
  isOutputEmitted = false;
  isUnzip;
  level = 0;
  windowBits = 0;
  memoryLevel = 0;
  strategy = 0;
  isGarbageRejected = false;
  dictionary;
  stream = { input: undefined, nextIn: 0, availIn: 0, totalIn: 0, output: undefined, nextOut: 0, availOut: 0, message: undefined, state: undefined, adler: 0 };
  constructor(mode) {
    this.mode = mode;
    this.isUnzip = mode === UNZIP;
  }
  init(level, windowBits, memoryLevel, strategy, isGarbageRejected, dictionary) {
    const mode = this.mode;
    this.level = level;
    this.windowBits = mode === GZIP || mode === GUNZIP ? windowBits + 16 : mode === UNZIP ? windowBits + 32 : mode === DEFLATERAW || mode === INFLATERAW ? -windowBits : windowBits;
    this.memoryLevel = memoryLevel;
    this.strategy = strategy;
    this.isGarbageRejected = isGarbageRejected;
    this.dictionary = dictionary;
    return false;
  }
  initStream() {
    if (this.isInitialized) return false;
    this.stream.message = undefined;
    this.error = isDeflating(this.mode) ? deflateInit(this.stream, this.level, this.windowBits, this.memoryLevel, this.strategy) : inflateInit(this.stream, this.windowBits);
    if (this.error !== Z_OK) {
      this.dictionary = undefined;
      this.mode = NONE;
      return true;
    }
    this.setDictionary();
    this.isInitialized = true;
    return true;
  }
  setDictionary() {
    if (this.dictionary === undefined) return undefined;
    this.error = Z_OK;
    if (this.mode === DEFLATE || this.mode === DEFLATERAW) this.error = deflateSetDictionary(this.stream, this.dictionary);
    else if (this.mode === INFLATERAW) this.error = inflateSetDictionary(this.stream, this.dictionary);
    return this.error !== Z_OK ? this.getErrorFor("Failed to set dictionary") : undefined;
  }
  setParams(level, strategy) {
    if (this.initStream() && this.error !== Z_OK) return this.getErrorFor("Failed to init stream before set parameters");
    this.error = this.mode === DEFLATE || this.mode === DEFLATERAW ? deflateParams(this.stream, level, strategy) : Z_OK;
    return this.error !== Z_OK && this.error !== Z_BUF_ERROR ? this.getErrorFor("Failed to set parameters") : undefined;
  }
  reset() {
    if (this.mode === GZIP && !this.isComplete && this.isOutputEmitted)
      return { message: "Cannot reset a gzip stream with an incomplete member; end the stream or start a new gzip compressor", code: "ERR_ZLIB_INCOMPLETE_FRAME", error: Z_STREAM_ERROR };
    if (this.isUnzip) {
      this.mode = UNZIP;
      this.gzipIdBytesRead = 0;
    }
    return this.resetStream();
  }
  resetStream() {
    if (this.initStream() && this.error !== Z_OK) return this.getErrorFor("Failed to init stream before reset");
    this.error = isDeflating(this.mode) ? deflateReset(this.stream) : inflateReset(this.stream);
    this.isComplete = true;
    this.isOutputEmitted = false;
    return this.setDictionary();
  }
  getErrorFor(message) {
    return { message: this.stream.message ?? message, code: ERROR_NAMES[this.error], error: this.error };
  }
  getError() {
    if (this.error === Z_OK || this.error === Z_BUF_ERROR) return this.stream.availOut !== 0 && this.flush === Z_FINISH ? this.getErrorFor("unexpected end of file") : undefined;
    if (this.error === Z_STREAM_END) return undefined;
    return this.getErrorFor(this.error === Z_NEED_DICT ? (this.dictionary === undefined ? "Missing dictionary" : "Bad dictionary") : "Zlib error");
  }
  detectFormat() {
    const stream = this.stream;
    if (stream.availIn === 0) return;
    let position = stream.nextIn;
    if (this.gzipIdBytesRead === 0) {
      if (stream.input[position] !== 0x1f) {
        this.mode = INFLATE;
        return;
      }
      this.gzipIdBytesRead = 1;
      position++;
      if (stream.availIn === 1) return;
    }
    if (stream.input[position] === 0x8b) {
      this.gzipIdBytesRead = 2;
      this.mode = GUNZIP;
    } else {
      this.mode = INFLATE;
    }
  }
  run() {
    if (this.initStream() && this.error !== Z_OK) return;
    const stream = this.stream;
    if (isDeflating(this.mode)) {
      const availOut = stream.availOut;
      this.error = deflate(stream, this.flush);
      if (availOut > stream.availOut) this.isOutputEmitted = true;
      if (this.error === Z_STREAM_END) {
        this.isComplete = true;
        this.isOutputEmitted = false;
      } else if (this.error === Z_OK || this.error === Z_BUF_ERROR) {
        this.isComplete = false;
      }
      return;
    }
    if (this.mode === UNZIP) this.detectFormat();
    this.error = inflate(stream, this.flush);
    if (this.mode !== INFLATERAW && this.error === Z_NEED_DICT && this.dictionary !== undefined) {
      this.error = inflateSetDictionary(stream, this.dictionary);
      if (this.error === Z_OK) this.error = inflate(stream, this.flush);
      else if (this.error === Z_DATA_ERROR) this.error = Z_NEED_DICT;
    }
    while (stream.availIn > 0 && this.mode === GUNZIP && this.error === Z_STREAM_END && !this.isGarbageRejected && stream.input[stream.nextIn] !== 0) {
      this.resetStream();
      this.error = inflate(stream, this.flush);
    }
  }
}
const getBytes = (view) =>
  new Uint8Array(libViewGet(view, "buffer"), libViewGet(view, "byteOffset"), TypedArrayPrototypeGetSymbolToStringTag(view) === undefined ? DataViewPrototypeGetByteLength(view) : TypedArrayPrototypeGetByteLength(view));
const getRange = (view, start, length, name) => {
  const bytes = getBytes(view), byteLength = TypedArrayPrototypeGetLength(bytes);
  if (start >>> 0 > byteLength || length >>> 0 > byteLength - (start >>> 0)) throwNodeError(RangeError, "ERR_OUT_OF_RANGE", name + " buffer is out of bounds");
  return TypedArrayPrototypeSubarray(bytes, start, start + length);
};
const copyDictionary = (dictionary) => (dictionary === undefined || getBytes(dictionary).length === 0 ? undefined : TypedArrayPrototypeSlice(getBytes(dictionary)));
class CompressionStream {
  #context;
  #result;
  #callback;
  #isWriting = false;
  #isClosing = false;
  #isClosed = false;
  #frame = getFrame();
  constructor(context) {
    this.#context = context;
  }
  init(result, callback, settings) {
    this.#result = result;
    this.#callback = callback;
    if (ReflectApply(this.#context.init, this.#context, settings)) throwNodeError(Error, "ERR_ZLIB_INITIALIZATION_FAILED", "Initialization failed");
  }
  #start(flush, input, inputStart, inputLength, output, outputStart, outputLength) {
    const source = getRange(input, inputStart, inputLength, "input"), target = getRange(output, outputStart, outputLength, "output");
    if (this.#isClosed || this.#isWriting || this.#isClosing) unmodeled("zlib write that aborts Node");
    const stream = this.#context.stream;
    this.#isWriting = true;
    stream.input = source;
    stream.nextIn = 0;
    stream.availIn = inputLength;
    stream.output = target;
    stream.nextOut = 0;
    stream.availOut = outputLength;
    this.#context.flush = flush;
  }
  #emitError(error) {
    this.onerror(error.message, error.error, error.code);
    this.#isWriting = false;
    if (this.#isClosing) this.close();
  }
  #setResult() {
    this.#result[0] = this.#context.stream.availOut;
    this.#result[1] = this.#context.stream.availIn;
  }
  #run() {
    this.#context.run();
    this.#context.stream.input = this.#context.stream.output = undefined;
    const error = this.#context.getError();
    if (error !== undefined) {
      this.#emitError(error);
      return false;
    }
    this.#setResult();
    this.#isWriting = false;
    return true;
  }
  writeSync(flush, input, inputStart, inputLength, output, outputStart, outputLength) {
    this.#start(flush, input, inputStart, inputLength, output, outputStart, outputLength);
    this.#run();
  }
  write(flush, input, inputStart, inputLength, output, outputStart, outputLength) {
    this.#start(flush, input, inputStart, inputLength, output, outputStart, outputLength);
    const source = this.#context.stream.input;
    queueWork(() => {
      releaseInput(source);
      if (TypedArrayPrototypeGetLength(source) !== inputLength) unmodeled("zlib input that changes before its callback");
      this.#finishWrite();
    }, this.#frame, source, this, this.#context.mode);
  }
  #finishWrite() {
    this.#isWriting = false;
    if (!this.#run()) return;
    ReflectApply(this.#callback, this, []);
    if (this.#isClosing) this.close();
  }
  params(level, strategy) {
    const error = this.#context.setParams(level, strategy);
    if (error !== undefined) this.#emitError(error);
  }
  reset() {
    if (this.#isWriting) throw new Error("Cannot reset zlib stream while a write is in progress");
    const error = this.#context.reset();
    if (error !== undefined) this.#emitError(error);
  }
  close() {
    if (this.#isWriting) {
      this.#isClosing = true;
      return;
    }
    this.#isClosing = false;
    this.#isClosed = true;
    this.#context = undefined;
  }
}
class Zlib extends CompressionStream {
  constructor(mode) {
    super(new ZlibContext(mode));
  }
  init(windowBits, level, memoryLevel, strategy, result, callback, dictionary, isGarbageRejected) {
    super.init(result, callback, [level, windowBits, memoryLevel, strategy, isGarbageRejected, copyDictionary(dictionary)]);
  }
}
const updateCrcOf = (table, data, value) => {
  const bytes = getBytes(typeof data === "string" ? Buffer.from(data) : data);
  return updateCrc(table, value, bytes, 0, TypedArrayPrototypeGetLength(bytes));
};
const crc32 = (data, value) => updateCrcOf(CRC_TABLE, data, value);
const crc32c = (data, value) => updateCrcOf(CRC32C_TABLE, data, value);
`;
