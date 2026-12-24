const RUN_WORDS = 16;
const RUN_OCTETS = 4 * RUN_WORDS;

const turnLeft = (word: number, count: number) => (word << count) | (word >>> (32 - count));

const mixQuarter = (
  words: Int32Array,
  first: number,
  second: number,
  third: number,
  fourth: number,
) => {
  words[second] ^= turnLeft((words[first] + words[fourth]) | 0, 7);
  words[third] ^= turnLeft((words[second] + words[first]) | 0, 9);
  words[fourth] ^= turnLeft((words[third] + words[second]) | 0, 13);
  words[first] ^= turnLeft((words[fourth] + words[third]) | 0, 18);
};

const mixRun = (sum: Int32Array, words: Int32Array) => {
  words.set(sum);
  for (let round = 0; round < 4; round++) {
    mixQuarter(words, 0, 4, 8, 12);
    mixQuarter(words, 5, 9, 13, 1);
    mixQuarter(words, 10, 14, 2, 6);
    mixQuarter(words, 15, 3, 7, 11);
    mixQuarter(words, 0, 1, 2, 3);
    mixQuarter(words, 5, 6, 7, 4);
    mixQuarter(words, 10, 11, 8, 9);
    mixQuarter(words, 15, 12, 13, 14);
  }
  for (let index = 0; index < RUN_WORDS; index++) sum[index] += words[index];
};

export const fillScrypt = (octets: Uint8Array, count: number) => {
  const size = octets.length / 4;
  const runs = size / RUN_WORDS;
  const view = new DataView(octets.buffer, octets.byteOffset, octets.length);
  const kept = new Int32Array(size * count);
  const sum = new Int32Array(RUN_WORDS);
  const words = new Int32Array(RUN_WORDS);
  let block = new Int32Array(size);
  let mixed = new Int32Array(size);
  for (let index = 0; index < size; index++) block[index] = view.getInt32(4 * index, true);
  for (let round = 0; round < 2 * count; round++) {
    if (round < count) kept.set(block, size * round);
    else {
      const start = size * ((block[size - RUN_WORDS] >>> 0) % count);
      for (let index = 0; index < size; index++) block[index] ^= kept[start + index];
    }
    sum.set(block.subarray(size - RUN_WORDS));
    for (let run = 0; run < runs; run++) {
      for (let index = 0; index < RUN_WORDS; index++) sum[index] ^= block[RUN_WORDS * run + index];
      mixRun(sum, words);
      mixed.set(sum, RUN_WORDS * ((run >> 1) + (run % 2 === 0 ? 0 : runs / 2)));
    }
    const other = block;
    block = mixed;
    mixed = other;
  }
  const filled = new Uint8Array(runs * RUN_OCTETS);
  const target = new DataView(filled.buffer);
  for (let index = 0; index < size; index++) target.setInt32(4 * index, block[index], true);
  return filled;
};
