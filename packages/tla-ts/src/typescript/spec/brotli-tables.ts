import { WORD_BITS, WORD_OFFSETS } from "./brotli-common";

const HASH_FACTOR = 0x1e35a7bd;
const CAPITALIZED = 1 << 6;
const UPPERCASE = 2 << 6;
const LAST_IN_BUCKET = 32;

interface BucketWord {
  id: number;
  kind: number;
}

const encodeTable = (values: Iterable<number>) =>
  Array.from(values, (value) => String.fromCharCode(value + 32)).join("");

const hashWord = (word: Buffer, bits: number) =>
  Math.imul(word.readInt32LE(0), HASH_FACTOR) >>> (32 - bits);

const isLowercase = (byte: number) => byte >= 97 && byte <= 122;

const getWord = (words: Buffer, length: number, id: number) => {
  const start = WORD_OFFSETS[length] + length * id;
  return words.subarray(start, start + length);
};

const getHashTables = (words: Buffer, frozenWords: Buffer) => {
  const lengths = new Uint8Array(32_768);
  const ids = new Uint16Array(32_768);
  const isFrozen = new Uint8Array(32_768);
  let position = 0;
  for (let length = 24; length >= 4; length--) {
    for (let id = (1 << WORD_BITS[length]) - 1; id >= 0; id--, position++) {
      const key = hashWord(getWord(words, length, id), 14) * 2 + (length < 8 ? 1 : 0);
      if (isFrozen[key] === 1) continue;
      ids[key] = id;
      lengths[key] = length;
      isFrozen[key] = (frozenWords[position >> 3] >> (position & 7)) & 1;
    }
  }
  return { lengths, ids };
};

const getBuckets = (words: Buffer) => {
  const buckets = Array.from({ length: 32_768 }, (): BucketWord[] => []);
  for (let length = 4; length <= 24; length++) {
    const plain = Array.from({ length: 1 << WORD_BITS[length] }, (_value, id) =>
      getWord(words, length, id),
    );
    const seen = new Set(plain.map((word) => word.toString("latin1")));
    const addWord = (word: Buffer, id: number, form: number) =>
      buckets[hashWord(word, 15)].push({ id, kind: length | form });
    const addForm = (word: Buffer, id: number, form: number) => {
      const text = word.toString("latin1");
      if (seen.has(text)) return;
      seen.add(text);
      addWord(word, id, form);
    };
    for (const [id, word] of plain.entries()) addWord(word, id, 0);
    for (const [id, word] of plain.entries()) {
      if (isLowercase(word[0])) {
        addForm(Buffer.from([word[0] - 32, ...word.subarray(1)]), id, CAPITALIZED);
      }
    }
    for (const [id, word] of plain.entries()) {
      if (word.every((byte) => byte < 128) && word.subarray(1).some(isLowercase)) {
        addForm(
          Buffer.from(word.map((byte) => (isLowercase(byte) ? byte - 32 : byte))),
          id,
          UPPERCASE,
        );
      }
    }
  }
  return buckets;
};

export const getStaticTables = (words: Buffer, frozenWords: Buffer) => {
  const hashes = getHashTables(words, frozenWords);
  const starts: number[] = [];
  const ids = [0];
  const kinds = [0];
  for (const bucket of getBuckets(words)) {
    starts.push(bucket.length === 0 ? 0 : ids.length);
    for (const [index, word] of bucket.entries()) {
      ids.push(word.id);
      kinds.push(word.kind | (index === bucket.length - 1 ? LAST_IN_BUCKET : 0));
    }
  }
  return {
    STATIC_HASH_LENGTHS: encodeTable(hashes.lengths),
    STATIC_HASH_WORDS: encodeTable(hashes.ids),
    STATIC_BUCKETS: encodeTable(starts),
    STATIC_WORDS: encodeTable(ids),
    STATIC_KINDS: encodeTable(kinds),
  };
};
