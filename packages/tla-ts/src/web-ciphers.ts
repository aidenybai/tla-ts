const BLOCK = 16;

const getDouble = (octet: number) => (octet < 128 ? 2 * octet : (2 * octet) ^ 0x11b);

const getBox = () => {
  const box = new Uint8Array(256);
  let power = 1;
  let inverse = 1;
  do {
    power ^= getDouble(power);
    inverse ^= inverse << 1;
    inverse ^= inverse << 2;
    inverse ^= inverse << 4;
    inverse &= 255;
    if (inverse & 128) inverse ^= 9;
    const turned = inverse * 257;
    box[power] = inverse ^ (turned >> 7) ^ (turned >> 6) ^ (turned >> 5) ^ (turned >> 4) ^ 99;
  } while (power !== 1);
  box[0] = 99;
  return box;
};

const BOX = getBox();
const UNBOX = new Uint8Array(256);
for (let octet = 0; octet < 256; octet++) UNBOX[BOX[octet]] = octet;
const DOUBLES = Uint8Array.from({ length: 256 }, (_value, octet) => getDouble(octet));
const PLACES = Uint8Array.from(
  { length: BLOCK },
  (_value, index) => (index + 4 * (index % 4)) % 16,
);

const addBlock = (state: Uint8Array, octets: Uint8Array, start: number) => {
  for (let index = 0; index < BLOCK; index++) state[index] ^= octets[start + index];
};

const mixColumns = (state: Uint8Array) => {
  for (let column = 0; column < BLOCK; column += 4) {
    const first = state[column];
    const second = state[column + 1];
    const third = state[column + 2];
    const fourth = state[column + 3];
    const sum = first ^ second ^ third ^ fourth;
    state[column] = first ^ sum ^ DOUBLES[first ^ second];
    state[column + 1] = second ^ sum ^ DOUBLES[second ^ third];
    state[column + 2] = third ^ sum ^ DOUBLES[third ^ fourth];
    state[column + 3] = fourth ^ sum ^ DOUBLES[fourth ^ first];
  }
};

const unmixColumns = (state: Uint8Array) => {
  for (let column = 0; column < BLOCK; column += 4) {
    const even = DOUBLES[DOUBLES[state[column] ^ state[column + 2]]];
    const odd = DOUBLES[DOUBLES[state[column + 1] ^ state[column + 3]]];
    state[column] ^= even;
    state[column + 1] ^= odd;
    state[column + 2] ^= even;
    state[column + 3] ^= odd;
  }
  mixColumns(state);
};

const sealBlock = (keys: Uint8Array, state: Uint8Array, moved: Uint8Array) => {
  addBlock(state, keys, 0);
  for (let start = BLOCK; start < keys.length; start += BLOCK) {
    for (let index = 0; index < BLOCK; index++) moved[index] = BOX[state[PLACES[index]]];
    state.set(moved);
    if (start + BLOCK < keys.length) mixColumns(state);
    addBlock(state, keys, start);
  }
};

const openBlock = (keys: Uint8Array, state: Uint8Array, moved: Uint8Array) => {
  addBlock(state, keys, keys.length - BLOCK);
  for (let start = keys.length - 2 * BLOCK; start >= 0; start -= BLOCK) {
    for (let index = 0; index < BLOCK; index++) moved[PLACES[index]] = UNBOX[state[index]];
    state.set(moved);
    addBlock(state, keys, start);
    if (start > 0) unmixColumns(state);
  }
};

const countBlock = (counter: Uint8Array, bits: number) => {
  let left = bits;
  for (let index = BLOCK - 1; index >= 0 && left > 0; index--) {
    const mask = left >= 8 ? 255 : 2 ** left - 1;
    const next = ((counter[index] & mask) + 1) & mask;
    counter[index] = (counter[index] & ~mask) | next;
    if (next !== 0) return;
    left -= 8;
  }
};

export const cipherBlock = (keys: Uint8Array, block: Uint8Array, isBack: boolean) => {
  const state = block.slice();
  const run = isBack ? openBlock : sealBlock;
  run(keys, state, new Uint8Array(BLOCK));
  return state;
};

export const coverCounter = (
  keys: Uint8Array,
  first: Uint8Array,
  bits: number,
  octets: Uint8Array,
) => {
  const counter = first.slice();
  const mask = new Uint8Array(BLOCK);
  const moved = new Uint8Array(BLOCK);
  const covered = octets.slice();
  for (let start = 0; start < octets.length; start += BLOCK) {
    mask.set(counter);
    sealBlock(keys, mask, moved);
    const count = Math.min(BLOCK, octets.length - start);
    for (let index = 0; index < count; index++) covered[start + index] ^= mask[index];
    countBlock(counter, bits);
  }
  return covered;
};

export const chainBlocks = (keys: Uint8Array, vector: Uint8Array, octets: Uint8Array) => {
  const state = vector.slice();
  const moved = new Uint8Array(BLOCK);
  const chained = new Uint8Array(octets.length);
  for (let start = 0; start < octets.length; start += BLOCK) {
    addBlock(state, octets, start);
    sealBlock(keys, state, moved);
    chained.set(state, start);
  }
  return chained;
};

export const unchainBlocks = (keys: Uint8Array, vector: Uint8Array, octets: Uint8Array) => {
  const state = new Uint8Array(BLOCK);
  const moved = new Uint8Array(BLOCK);
  const opened = new Uint8Array(octets.length);
  for (let start = 0; start < octets.length; start += BLOCK) {
    state.set(octets.subarray(start, start + BLOCK));
    openBlock(keys, state, moved);
    addBlock(state, start === 0 ? vector : octets, start === 0 ? 0 : start - BLOCK);
    opened.set(state, start);
  }
  return opened;
};

const REDUCTION = 0xe1000000;

const getProducts = (key: Uint32Array) => {
  const products = new Uint32Array(64);
  products.set(key, 32);
  for (let digit = 8; digit > 1; digit >>= 1) {
    const from = 4 * digit;
    const carry = products[from + 3] & 1;
    for (let word = 3; word > 0; word--) {
      products[from / 2 + word] = (products[from + word] >>> 1) | (products[from + word - 1] << 31);
    }
    products[from / 2] = (products[from] >>> 1) ^ (carry ? REDUCTION : 0);
  }
  for (let digit = 3; digit < 16; digit++) {
    const top = 2 ** (31 - Math.clz32(digit));
    if (digit === top) continue;
    for (let word = 0; word < 4; word++) {
      products[4 * digit + word] = products[4 * top + word] ^ products[4 * (digit - top) + word];
    }
  }
  return products;
};

const RESTS = Uint32Array.from({ length: 16 }, (_value, rest) => {
  let sum = 0;
  for (let bit = 0; bit < 4; bit++) if (rest & (1 << bit)) sum ^= REDUCTION >>> (3 - bit);
  return sum;
});

const timesKey = (sum: Uint32Array, products: Uint32Array) => {
  let first = 0;
  let second = 0;
  let third = 0;
  let fourth = 0;
  for (let digit = 31; digit >= 0; digit--) {
    const rest = RESTS[fourth & 15];
    fourth = (fourth >>> 4) | (third << 28);
    third = (third >>> 4) | (second << 28);
    second = (second >>> 4) | (first << 28);
    first = (first >>> 4) ^ rest;
    const from = 4 * ((sum[digit >> 3] >>> (28 - 4 * (digit & 7))) & 15);
    first ^= products[from];
    second ^= products[from + 1];
    third ^= products[from + 2];
    fourth ^= products[from + 3];
  }
  sum[0] = first;
  sum[1] = second;
  sum[2] = third;
  sum[3] = fourth;
};

const hashBlocks = (sum: Uint32Array, products: Uint32Array, octets: Uint8Array) => {
  for (let start = 0; start < octets.length; start += BLOCK) {
    const count = Math.min(BLOCK, octets.length - start);
    for (let index = 0; index < count; index++) {
      sum[index >> 2] ^= octets[start + index] << (24 - 8 * (index & 3));
    }
    timesKey(sum, products);
  }
};

export const hashGalois = (key: Uint32Array, extra: Uint8Array, octets: Uint8Array) => {
  const products = getProducts(key);
  const sum = new Uint32Array(4);
  hashBlocks(sum, products, extra);
  hashBlocks(sum, products, octets);
  sum[1] ^= extra.length * 8;
  sum[3] ^= octets.length * 8;
  timesKey(sum, products);
  return sum;
};
