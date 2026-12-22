export const ARGON_HALVES = 256;

const LOW_PART = 0xffff;

const getHighProduct = (one: number, other: number) => {
  const oneLow = one & LOW_PART;
  const oneHigh = one >>> 16;
  const otherLow = other & LOW_PART;
  const otherHigh = other >>> 16;
  const middle = oneHigh * otherLow + ((oneLow * otherLow) >>> 16);
  const cross = oneLow * otherHigh + (middle & LOW_PART);
  return (oneHigh * otherHigh + Math.floor(middle / 65536) + (cross >>> 16)) >>> 0;
};

const addProduct = (words: Uint32Array, target: number, from: number) => {
  const one = words[target];
  const other = words[from];
  const productLow = Math.imul(one, other) >>> 0;
  const productHigh = getHighProduct(one, other);
  const low = one + other + 2 * productLow;
  words[target] = low;
  words[target + 1] =
    words[target + 1] + words[from + 1] + 2 * productHigh + Math.floor(low / 2 ** 32);
};

const turnXor = (words: Uint32Array, target: number, from: number, count: number) => {
  const low = words[target] ^ words[from];
  const high = words[target + 1] ^ words[from + 1];
  if (count === 32) {
    words[target] = high;
    words[target + 1] = low;
    return;
  }
  const isSwapped = count > 32;
  const first = isSwapped ? high : low;
  const second = isSwapped ? low : high;
  const shift = count % 32;
  words[target] = (first >>> shift) | (second << (32 - shift));
  words[target + 1] = (second >>> shift) | (first << (32 - shift));
};

const mixWords = (
  words: Uint32Array,
  wordA: number,
  wordB: number,
  wordC: number,
  wordD: number,
) => {
  addProduct(words, wordA, wordB);
  turnXor(words, wordD, wordA, 32);
  addProduct(words, wordC, wordD);
  turnXor(words, wordB, wordC, 24);
  addProduct(words, wordA, wordB);
  turnXor(words, wordD, wordA, 16);
  addProduct(words, wordC, wordD);
  turnXor(words, wordB, wordC, 63);
};

const mixRound = (words: Uint32Array, start: number, step: number) => {
  const getPlace = (word: number) => start + step * (word >> 1) + 2 * (word & 1);
  mixWords(words, getPlace(0), getPlace(4), getPlace(8), getPlace(12));
  mixWords(words, getPlace(1), getPlace(5), getPlace(9), getPlace(13));
  mixWords(words, getPlace(2), getPlace(6), getPlace(10), getPlace(14));
  mixWords(words, getPlace(3), getPlace(7), getPlace(11), getPlace(15));
  mixWords(words, getPlace(0), getPlace(5), getPlace(10), getPlace(15));
  mixWords(words, getPlace(1), getPlace(6), getPlace(11), getPlace(12));
  mixWords(words, getPlace(2), getPlace(7), getPlace(8), getPlace(13));
  mixWords(words, getPlace(3), getPlace(4), getPlace(9), getPlace(14));
};

const mixBlocks = (one: Uint32Array, other: Uint32Array) => {
  const joined = new Uint32Array(ARGON_HALVES);
  for (let index = 0; index < ARGON_HALVES; index++) joined[index] = one[index] ^ other[index];
  const words = Uint32Array.from(joined);
  for (let row = 0; row < 8; row++) mixRound(words, 32 * row, 4);
  for (let column = 0; column < 8; column++) mixRound(words, 4 * column, 32);
  for (let index = 0; index < ARGON_HALVES; index++) words[index] ^= joined[index];
  return words;
};

interface ArgonSizes {
  lanes: number;
  columns: number;
  passes: number;
  type: number;
}

export const fillArgon = (memory: Uint32Array, sizes: ArgonSizes) => {
  const lanes = sizes.lanes;
  const columns = sizes.columns;
  const passes = sizes.passes;
  const type = sizes.type;
  const span = columns / 4;
  const none = new Uint32Array(ARGON_HALVES);
  const getBlock = (lane: number, column: number) => {
    const start = (lane * columns + column) * ARGON_HALVES;
    return memory.subarray(start, start + ARGON_HALVES);
  };
  for (let pass = 0; pass < passes; pass++) {
    for (let slice = 0; slice < 4; slice++) {
      const isBlind = type === 1 || (type === 2 && pass === 0 && slice < 2);
      for (let lane = 0; lane < lanes; lane++) {
        const counter = new Uint32Array(ARGON_HALVES);
        counter.set([pass, 0, lane, 0, slice, 0, lanes * columns, 0, passes, 0, type]);
        let choices = none;
        for (let index = 0; index < span; index++) {
          if (isBlind && index % 128 === 0) {
            counter[12]++;
            choices = mixBlocks(none, mixBlocks(none, counter));
          }
          if (pass === 0 && slice === 0 && index < 2) continue;
          const column = slice * span + index;
          const before = getBlock(lane, (column + columns - 1) % columns);
          const source = isBlind ? choices : before;
          const offset = isBlind ? 2 * (index % 128) : 0;
          const chosen = pass === 0 && slice === 0 ? lane : source[offset + 1] % lanes;
          const known =
            (pass === 0 ? slice * span : columns - span) +
            (chosen === lane ? index - 1 : index === 0 ? -1 : 0);
          const back = getHighProduct(known, getHighProduct(source[offset], source[offset]));
          const start = pass === 0 || slice === 3 ? 0 : (slice + 1) * span;
          const made = mixBlocks(before, getBlock(chosen, (start + known - 1 - back) % columns));
          const block = getBlock(lane, column);
          if (pass > 0) for (let half = 0; half < ARGON_HALVES; half++) made[half] ^= block[half];
          block.set(made);
        }
      }
    }
  }
  const sum = Uint32Array.from(getBlock(0, columns - 1));
  for (let lane = 1; lane < lanes; lane++) {
    const last = getBlock(lane, columns - 1);
    for (let half = 0; half < ARGON_HALVES; half++) sum[half] ^= last[half];
  }
  return sum;
};

const BLAKE_BLOCK = 128;

const BLAKE_START = Uint32Array.of(
  0xf3bcc908,
  0x6a09e667,
  0x84caa73b,
  0xbb67ae85,
  0xfe94f82b,
  0x3c6ef372,
  0x5f1d36f1,
  0xa54ff53a,
  0xade682d1,
  0x510e527f,
  0x2b3e6c1f,
  0x9b05688c,
  0xfb41bd6b,
  0x1f83d9ab,
  0x137e2179,
  0x5be0cd19,
);

const BLAKE_ORDERS = [
  "0123456789abcdef",
  "ea489fd61c02b753",
  "b8c052fdae367194",
  "7931dcbe265a40f8",
  "905724afe1bc683d",
  "2c6a0b834d75fe19",
  "c51fed4a0763928b",
  "db7ec13950f4862a",
  "6fe9b308c2d714a5",
  "a2847615fb9e3cd0",
].map((order) => Array.from(order, (digit) => Number.parseInt(digit, 16)));

const BLAKE_PLACES = [
  [0, 4, 8, 12],
  [1, 5, 9, 13],
  [2, 6, 10, 14],
  [3, 7, 11, 15],
  [0, 5, 10, 15],
  [1, 6, 11, 12],
  [2, 7, 8, 13],
  [3, 4, 9, 14],
].map((places) => places.map((place) => 2 * place));

const addWord = (words: Uint32Array, target: number, other: Uint32Array, from: number) => {
  const low = words[target] + other[from];
  words[target] = low;
  words[target + 1] += other[from + 1] + (low >= 2 ** 32 ? 1 : 0);
};

const mixBlake = (sums: Uint32Array, words: Uint32Array, count: number, isLast: boolean) => {
  const mixed = new Uint32Array(32);
  mixed.set(sums);
  mixed.set(BLAKE_START, 16);
  mixed[24] ^= count;
  mixed[25] ^= Math.floor(count / 2 ** 32);
  if (isLast) {
    mixed[28] = ~mixed[28];
    mixed[29] = ~mixed[29];
  }
  for (let round = 0; round < 12; round++) {
    const order = BLAKE_ORDERS[round % 10];
    for (let step = 0; step < 8; step++) {
      const [wordA, wordB, wordC, wordD] = BLAKE_PLACES[step];
      addWord(mixed, wordA, mixed, wordB);
      addWord(mixed, wordA, words, 2 * order[2 * step]);
      turnXor(mixed, wordD, wordA, 32);
      addWord(mixed, wordC, mixed, wordD);
      turnXor(mixed, wordB, wordC, 24);
      addWord(mixed, wordA, mixed, wordB);
      addWord(mixed, wordA, words, 2 * order[2 * step + 1]);
      turnXor(mixed, wordD, wordA, 16);
      addWord(mixed, wordC, mixed, wordD);
      turnXor(mixed, wordB, wordC, 63);
    }
  }
  for (let index = 0; index < 16; index++) sums[index] ^= mixed[index] ^ mixed[index + 16];
};

export const getBlake = (octets: Uint8Array, size: number) => {
  const sums = Uint32Array.from(BLAKE_START);
  sums[0] ^= 0x01010000 ^ size;
  const words = new Uint32Array(32);
  for (let start = 0; start === 0 || start < octets.length; start += BLAKE_BLOCK) {
    words.fill(0);
    const end = Math.min(start + BLAKE_BLOCK, octets.length);
    for (let index = start; index < end; index++) {
      const offset = index - start;
      words[offset >> 2] |= octets[index] << (8 * (offset & 3));
    }
    mixBlake(sums, words, end, end === octets.length);
  }
  return Uint8Array.from(
    { length: size },
    (_value, index) => sums[index >> 2] >>> (8 * (index & 3)),
  );
};
