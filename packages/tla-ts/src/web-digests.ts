const PRIME_COUNT = 80;
const HALF_BITS = 32n;

const getPrimes = () => {
  const primes: bigint[] = [];
  for (let candidate = 2n; primes.length < PRIME_COUNT; candidate++) {
    if (primes.every((prime) => candidate % prime !== 0n)) primes.push(candidate);
  }
  return primes;
};

const getRootBits = (prime: bigint, degree: bigint) => {
  const scaled = prime << (64n * degree);
  let root = 0n;
  for (let bit = 1n << 72n; bit > 0n; bit >>= 1n) {
    if ((root + bit) ** degree <= scaled) root += bit;
  }
  return BigInt.asUintN(64, root);
};

const splitWords = (words: bigint[]) =>
  Int32Array.from(
    words.flatMap((word) => [
      Number(BigInt.asIntN(32, word >> HALF_BITS)),
      Number(BigInt.asIntN(32, word)),
    ]),
  );

const PRIMES = getPrimes();
const ROOTS = splitWords(PRIMES.map((prime) => getRootBits(prime, 3n)));
const STARTS = splitWords(PRIMES.slice(0, 16).map((prime) => getRootBits(prime, 2n)));
const OLD_START = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0);

interface DigestKind {
  readonly blockSize: 64 | 128;
  readonly size: number;
  readonly start: Int32Array;
  readonly mix: (state: Int32Array, block: Uint8Array, offset: number, words: Int32Array) => void;
}

const readWord = (block: Uint8Array, offset: number) =>
  (block[offset] << 24) | (block[offset + 1] << 16) | (block[offset + 2] << 8) | block[offset + 3];

const rotate = (word: number, count: number) => (word >>> count) | (word << (32 - count));

const mixOld = (state: Int32Array, block: Uint8Array, offset: number, words: Int32Array) => {
  for (let index = 0; index < 16; index++) words[index] = readWord(block, offset + 4 * index);
  for (let index = 16; index < 80; index++) {
    words[index] = rotate(
      words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16],
      31,
    );
  }
  let wordA = state[0];
  let wordB = state[1];
  let wordC = state[2];
  let wordD = state[3];
  let wordE = state[4];
  for (let index = 0; index < 80; index++) {
    const mixed =
      index < 20
        ? ((wordB & wordC) | (~wordB & wordD)) + 0x5a827999
        : index < 40
          ? (wordB ^ wordC ^ wordD) + 0x6ed9eba1
          : index < 60
            ? ((wordB & wordC) | (wordB & wordD) | (wordC & wordD)) + 0x8f1bbcdc
            : (wordB ^ wordC ^ wordD) + 0xca62c1d6;
    const next = (rotate(wordA, 27) + mixed + wordE + words[index]) | 0;
    wordE = wordD;
    wordD = wordC;
    wordC = rotate(wordB, 2);
    wordB = wordA;
    wordA = next;
  }
  state[0] += wordA;
  state[1] += wordB;
  state[2] += wordC;
  state[3] += wordD;
  state[4] += wordE;
};

const mix32 = (state: Int32Array, block: Uint8Array, offset: number, words: Int32Array) => {
  for (let index = 0; index < 16; index++) words[index] = readWord(block, offset + 4 * index);
  for (let index = 16; index < 64; index++) {
    const near = words[index - 2];
    const far = words[index - 15];
    words[index] =
      (rotate(near, 17) ^ rotate(near, 19) ^ (near >>> 10)) +
      words[index - 7] +
      (rotate(far, 7) ^ rotate(far, 18) ^ (far >>> 3)) +
      words[index - 16];
  }
  let wordA = state[0];
  let wordB = state[1];
  let wordC = state[2];
  let wordD = state[3];
  let wordE = state[4];
  let wordF = state[5];
  let wordG = state[6];
  let wordH = state[7];
  for (let index = 0; index < 64; index++) {
    const first =
      (wordH +
        (rotate(wordE, 6) ^ rotate(wordE, 11) ^ rotate(wordE, 25)) +
        ((wordE & wordF) ^ (~wordE & wordG)) +
        ROOTS[2 * index] +
        words[index]) |
      0;
    const second =
      ((rotate(wordA, 2) ^ rotate(wordA, 13) ^ rotate(wordA, 22)) +
        ((wordA & wordB) ^ (wordA & wordC) ^ (wordB & wordC))) |
      0;
    wordH = wordG;
    wordG = wordF;
    wordF = wordE;
    wordE = (wordD + first) | 0;
    wordD = wordC;
    wordC = wordB;
    wordB = wordA;
    wordA = (first + second) | 0;
  }
  state[0] += wordA;
  state[1] += wordB;
  state[2] += wordC;
  state[3] += wordD;
  state[4] += wordE;
  state[5] += wordF;
  state[6] += wordG;
  state[7] += wordH;
};

const LOW = 2 ** 32;

const addWord = (state: Int32Array, offset: number, high: number, low: number) => {
  const sum = (state[offset + 1] >>> 0) + (low >>> 0);
  state[offset] += high + ((sum / LOW) | 0);
  state[offset + 1] = sum;
};

const mix64 = (state: Int32Array, block: Uint8Array, offset: number, words: Int32Array) => {
  for (let index = 0; index < 32; index++) words[index] = readWord(block, offset + 4 * index);
  for (let index = 32; index < 160; index += 2) {
    const nearHigh = words[index - 4];
    const nearLow = words[index - 3];
    const farHigh = words[index - 30];
    const farLow = words[index - 29];
    const low =
      (((nearLow >>> 19) | (nearHigh << 13)) ^
        ((nearHigh >>> 29) | (nearLow << 3)) ^
        ((nearLow >>> 6) | (nearHigh << 26))) >>>
      0;
    const farSum =
      (((farLow >>> 1) | (farHigh << 31)) ^
        ((farLow >>> 8) | (farHigh << 24)) ^
        ((farLow >>> 7) | (farHigh << 25))) >>>
      0;
    const sum = low + farSum + (words[index - 13] >>> 0) + (words[index - 31] >>> 0);
    words[index + 1] = sum;
    words[index] =
      (((nearHigh >>> 19) | (nearLow << 13)) ^
        ((nearLow >>> 29) | (nearHigh << 3)) ^
        (nearHigh >>> 6)) +
      (((farHigh >>> 1) | (farLow << 31)) ^ ((farHigh >>> 8) | (farLow << 24)) ^ (farHigh >>> 7)) +
      words[index - 14] +
      words[index - 32] +
      ((sum / LOW) | 0);
  }
  let aHigh = state[0];
  let aLow = state[1];
  let bHigh = state[2];
  let bLow = state[3];
  let cHigh = state[4];
  let cLow = state[5];
  let dHigh = state[6];
  let dLow = state[7];
  let eHigh = state[8];
  let eLow = state[9];
  let fHigh = state[10];
  let fLow = state[11];
  let gHigh = state[12];
  let gLow = state[13];
  let hHigh = state[14];
  let hLow = state[15];
  for (let index = 0; index < 160; index += 2) {
    const firstLow =
      (hLow >>> 0) +
      ((((eLow >>> 14) | (eHigh << 18)) ^
        ((eLow >>> 18) | (eHigh << 14)) ^
        ((eHigh >>> 9) | (eLow << 23))) >>>
        0) +
      (((eLow & fLow) ^ (~eLow & gLow)) >>> 0) +
      (ROOTS[index + 1] >>> 0) +
      (words[index + 1] >>> 0);
    const firstHigh =
      (hHigh +
        (((eHigh >>> 14) | (eLow << 18)) ^
          ((eHigh >>> 18) | (eLow << 14)) ^
          ((eLow >>> 9) | (eHigh << 23))) +
        ((eHigh & fHigh) ^ (~eHigh & gHigh)) +
        ROOTS[index] +
        words[index] +
        ((firstLow / LOW) | 0)) |
      0;
    const secondLow =
      ((((aLow >>> 28) | (aHigh << 4)) ^
        ((aHigh >>> 2) | (aLow << 30)) ^
        ((aHigh >>> 7) | (aLow << 25))) >>>
        0) +
      (((aLow & bLow) ^ (aLow & cLow) ^ (bLow & cLow)) >>> 0);
    const secondHigh =
      (((aHigh >>> 28) | (aLow << 4)) ^
        ((aLow >>> 2) | (aHigh << 30)) ^
        ((aLow >>> 7) | (aHigh << 25))) +
      ((aHigh & bHigh) ^ (aHigh & cHigh) ^ (bHigh & cHigh)) +
      ((secondLow / LOW) | 0);
    hHigh = gHigh;
    hLow = gLow;
    gHigh = fHigh;
    gLow = fLow;
    fHigh = eHigh;
    fLow = eLow;
    const nextE = (dLow >>> 0) + (firstLow >>> 0);
    eHigh = (dHigh + firstHigh + ((nextE / LOW) | 0)) | 0;
    eLow = nextE | 0;
    dHigh = cHigh;
    dLow = cLow;
    cHigh = bHigh;
    cLow = bLow;
    bHigh = aHigh;
    bLow = aLow;
    const nextA = (firstLow >>> 0) + (secondLow >>> 0);
    aHigh = (firstHigh + secondHigh + ((nextA / LOW) | 0)) | 0;
    aLow = nextA | 0;
  }
  addWord(state, 0, aHigh, aLow);
  addWord(state, 2, bHigh, bLow);
  addWord(state, 4, cHigh, cLow);
  addWord(state, 6, dHigh, dLow);
  addWord(state, 8, eHigh, eLow);
  addWord(state, 10, fHigh, fLow);
  addWord(state, 12, gHigh, gLow);
  addWord(state, 14, hHigh, hLow);
};

const getEveryOther = (halves: Int32Array, first: number) =>
  halves.filter((_half, index) => index % 2 === first);

const DIGESTS = new Map<string, DigestKind>([
  ["SHA-1", { blockSize: 64, size: 20, start: OLD_START, mix: mixOld }],
  [
    "SHA-224",
    { blockSize: 64, size: 28, start: getEveryOther(STARTS.subarray(16), 1), mix: mix32 },
  ],
  [
    "SHA-256",
    { blockSize: 64, size: 32, start: getEveryOther(STARTS.subarray(0, 16), 0), mix: mix32 },
  ],
  ["SHA-384", { blockSize: 128, size: 48, start: STARTS.subarray(16), mix: mix64 }],
  ["SHA-512", { blockSize: 128, size: 64, start: STARTS.subarray(0, 16), mix: mix64 }],
]);

const WORDS = 160;

const writeWord = (block: Uint8Array, offset: number, word: number) => {
  block[offset] = word >>> 24;
  block[offset + 1] = word >>> 16;
  block[offset + 2] = word >>> 8;
  block[offset + 3] = word;
};

const writeSize = (block: Uint8Array, size: number) => {
  writeWord(block, block.length - 8, Math.floor((size * 8) / LOW));
  writeWord(block, block.length - 4, (size * 8) % LOW);
};

const writeState = (block: Uint8Array, state: Int32Array, size: number) => {
  for (let offset = 0; offset < size; offset += 4) writeWord(block, offset, state[offset / 4]);
};

export const getDigest = (name: string, octets: Uint8Array) => {
  const kind = DIGESTS.get(name);
  if (kind === undefined) return undefined;
  const blockSize = kind.blockSize;
  const words = new Int32Array(WORDS);
  const state = Int32Array.from(kind.start);
  let offset = 0;
  for (; offset + blockSize <= octets.length; offset += blockSize)
    kind.mix(state, octets, offset, words);
  const rest = octets.length - offset;
  const last = new Uint8Array(rest + 1 + blockSize / 8 > blockSize ? 2 * blockSize : blockSize);
  last.set(octets.subarray(offset));
  last[rest] = 128;
  writeSize(last, octets.length);
  for (let block = 0; block < last.length; block += blockSize) kind.mix(state, last, block, words);
  const digest = new Uint8Array(kind.size);
  writeState(digest, state, kind.size);
  return digest;
};

const mixKey = (kind: DigestKind, padded: Uint8Array, mask: number, words: Int32Array) => {
  const state = Int32Array.from(kind.start);
  kind.mix(
    state,
    padded.map((octet) => octet ^ mask),
    0,
    words,
  );
  return state;
};

export const stretchDigest = (
  name: string,
  padded: Uint8Array,
  last: Uint8Array,
  sum: Uint8Array,
  count: number,
) => {
  const kind = DIGESTS.get(name);
  if (kind === undefined || padded.length !== kind.blockSize) return undefined;
  if (last.length !== kind.size || sum.length !== kind.size) return undefined;
  const words = new Int32Array(WORDS);
  const inner = mixKey(kind, padded, 0x36, words);
  const outer = mixKey(kind, padded, 0x5c, words);
  const state = new Int32Array(inner.length);
  const total = Uint8Array.from(sum);
  const block = new Uint8Array(kind.blockSize);
  block.set(last);
  block[kind.size] = 128;
  writeSize(block, kind.blockSize + kind.size);
  for (let round = 0; round < count; round++) {
    state.set(inner);
    kind.mix(state, block, 0, words);
    writeState(block, state, kind.size);
    state.set(outer);
    kind.mix(state, block, 0, words);
    writeState(block, state, kind.size);
    for (let index = 0; index < kind.size; index++) total[index] ^= block[index];
  }
  return total;
};
