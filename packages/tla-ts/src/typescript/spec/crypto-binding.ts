export const CRYPTO_BINDING_PRIMORDIALS = [
  "ArrayBufferIsView",
  "MathFloor",
  "ObjectAssign",
  "ObjectDefineProperty",
  "ReflectConstruct",
  "RegExpPrototypeExec",
  "StringPrototypeToLowerCase",
];

// Node's internalBinding('crypto') at v26.15.1: src/crypto/crypto_hash.cc, crypto_hmac.cc, crypto_keys.cc and crypto_timing.cc.
export const CRYPTO_BINDING = String.raw`const SHA2_HIGH = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  0xca273ece, 0xd186b8c7, 0xeada7dd6, 0xf57d4f7f, 0x06f067aa, 0x0a637dc5, 0x113f9804, 0x1b710b35,
  0x28db77f5, 0x32caab7b, 0x3c9ebe0a, 0x431d67c4, 0x4cc5d4be, 0x597f299c, 0x5fcb6fab, 0x6c44198c,
];
const SHA2_LOW = [
  0xd728ae22, 0x23ef65cd, 0xec4d3b2f, 0x8189dbbc, 0xf348b538, 0xb605d019, 0xaf194f9b, 0xda6d8118,
  0xa3030242, 0x45706fbe, 0x4ee4b28c, 0xd5ffb4e2, 0xf27b896f, 0x3b1696b1, 0x25c71235, 0xcf692694,
  0x9ef14ad2, 0x384f25e3, 0x8b8cd5b5, 0x77ac9c65, 0x592b0275, 0x6ea6e483, 0xbd41fbd4, 0x831153b5,
  0xee66dfab, 0x2db43210, 0x98fb213f, 0xbeef0ee4, 0x3da88fc2, 0x930aa725, 0xe003826f, 0x0a0e6e70,
  0x46d22ffc, 0x5c26c926, 0x5ac42aed, 0x9d95b3df, 0x8baf63de, 0x3c77b2a8, 0x47edaee6, 0x1482353b,
  0x4cf10364, 0xbc423001, 0xd0f89791, 0x0654be30, 0xd6ef5218, 0x5565a910, 0x5771202a, 0x32bbd1b8,
  0xb8d2d0c8, 0x5141ab53, 0xdf8eeb99, 0xe19b48a8, 0xc5c95a63, 0xe3418acb, 0x7763e373, 0xd6b2b8a3,
  0x5defb2fc, 0x43172f60, 0xa1f0ab72, 0x1a6439ec, 0x23631e28, 0xde82bde9, 0xb2c67915, 0xe372532b,
  0xea26619c, 0x21c0c207, 0xcde0eb1e, 0xee6ed178, 0x72176fba, 0xa2c898a6, 0xbef90dae, 0x131c471b,
  0x23047d84, 0x40c72493, 0x15c9bebc, 0x9c100d4c, 0xcb3e42b6, 0xfc657e2a, 0x3ad6faec, 0x4a475817,
];
const MD5_ADDENDS = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];
const MD5_SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const rotateRight = (word, count) => (word >>> count) | (word << (32 - count));
const rotateLeft = (word, count) => (word << count) | (word >>> (32 - count));
const compressMd5 = (state, words) => {
  let a = state[0], b = state[1], c = state[2], d = state[3];
  for (let index = 0; index < 64; index++) {
    const round = index >> 4;
    const mix = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
    const word = words[(round === 0 ? index : round === 1 ? 5 * index + 1 : round === 2 ? 3 * index + 5 : 7 * index) & 15];
    const sum = (a + mix + MD5_ADDENDS[index] + word) | 0;
    a = d;
    d = c;
    c = b;
    b = (b + rotateLeft(sum, MD5_SHIFTS[round * 4 + (index & 3)])) | 0;
  }
  state[0] += a;
  state[1] += b;
  state[2] += c;
  state[3] += d;
};
const compressSha1 = (state, words) => {
  let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4];
  for (let index = 0; index < 80; index++) {
    if (index >= 16) words[index] = rotateLeft(words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16], 1);
    const mix = index < 20 ? ((b & c) | (~b & d)) + 0x5a827999 : index < 40 ? (b ^ c ^ d) + 0x6ed9eba1 : index < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc : (b ^ c ^ d) + 0xca62c1d6;
    const sum = (rotateLeft(a, 5) + mix + e + words[index]) | 0;
    e = d;
    d = c;
    c = rotateLeft(b, 30);
    b = a;
    a = sum;
  }
  state[0] += a;
  state[1] += b;
  state[2] += c;
  state[3] += d;
  state[4] += e;
};
const compressSha256 = (state, words) => {
  let a = state[0], b = state[1], c = state[2], d = state[3], e = state[4], f = state[5], g = state[6], h = state[7];
  for (let index = 0; index < 64; index++) {
    if (index >= 16) {
      const early = words[index - 15];
      const late = words[index - 2];
      words[index] = words[index - 16] + (rotateRight(early, 7) ^ rotateRight(early, 18) ^ (early >>> 3)) + words[index - 7] + (rotateRight(late, 17) ^ rotateRight(late, 19) ^ (late >>> 10));
    }
    const first = (h + (rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25)) + ((e & f) ^ (~e & g)) + SHA2_HIGH[index] + words[index]) | 0;
    const second = ((rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g;
    g = f;
    f = e;
    e = (d + first) | 0;
    d = c;
    c = b;
    b = a;
    a = (first + second) | 0;
  }
  state[0] += a;
  state[1] += b;
  state[2] += c;
  state[3] += d;
  state[4] += e;
  state[5] += f;
  state[6] += g;
  state[7] += h;
};
// A 64-bit word is a high and a low half, so rotateHigh(high, low, count) is the high half of its rotation.
const rotateHigh = (high, low, count) => (count < 32 ? (high >>> count) | (low << (32 - count)) : (low >>> (count - 32)) | (high << (64 - count)));
const compressSha512 = (state, words) => {
  const work = new Uint32Array(state);
  for (let index = 0; index < 160; index += 2) {
    if (index >= 32) {
      const earlyHigh = words[index - 30], earlyLow = words[index - 29], lateHigh = words[index - 4], lateLow = words[index - 3];
      const low =
        words[index - 31] +
        ((rotateHigh(earlyLow, earlyHigh, 1) ^ rotateHigh(earlyLow, earlyHigh, 8) ^ ((earlyLow >>> 7) | (earlyHigh << 25))) >>> 0) +
        words[index - 13] +
        ((rotateHigh(lateLow, lateHigh, 19) ^ rotateHigh(lateLow, lateHigh, 61) ^ ((lateLow >>> 6) | (lateHigh << 26))) >>> 0);
      words[index + 1] = low;
      words[index] =
        words[index - 32] +
        (rotateHigh(earlyHigh, earlyLow, 1) ^ rotateHigh(earlyHigh, earlyLow, 8) ^ (earlyHigh >>> 7)) +
        words[index - 14] +
        (rotateHigh(lateHigh, lateLow, 19) ^ rotateHigh(lateHigh, lateLow, 61) ^ (lateHigh >>> 6)) +
        MathFloor(low / 4294967296);
    }
    const aHigh = work[0], aLow = work[1], bHigh = work[2], bLow = work[3], cHigh = work[4], cLow = work[5];
    const eHigh = work[8], eLow = work[9], fHigh = work[10], fLow = work[11], gHigh = work[12], gLow = work[13];
    const firstLow =
      work[15] +
      ((rotateHigh(eLow, eHigh, 14) ^ rotateHigh(eLow, eHigh, 18) ^ rotateHigh(eLow, eHigh, 41)) >>> 0) +
      (((eLow & fLow) ^ (~eLow & gLow)) >>> 0) +
      SHA2_LOW[index >> 1] +
      words[index + 1];
    const firstHigh =
      work[14] +
      (rotateHigh(eHigh, eLow, 14) ^ rotateHigh(eHigh, eLow, 18) ^ rotateHigh(eHigh, eLow, 41)) +
      ((eHigh & fHigh) ^ (~eHigh & gHigh)) +
      SHA2_HIGH[index >> 1] +
      words[index] +
      MathFloor(firstLow / 4294967296);
    const secondLow =
      ((rotateHigh(aLow, aHigh, 28) ^ rotateHigh(aLow, aHigh, 34) ^ rotateHigh(aLow, aHigh, 39)) >>> 0) +
      (((aLow & bLow) ^ (aLow & cLow) ^ (bLow & cLow)) >>> 0);
    const secondHigh =
      (rotateHigh(aHigh, aLow, 28) ^ rotateHigh(aHigh, aLow, 34) ^ rotateHigh(aHigh, aLow, 39)) +
      ((aHigh & bHigh) ^ (aHigh & cHigh) ^ (bHigh & cHigh)) +
      MathFloor(secondLow / 4294967296);
    for (let place = 15; place > 1; place--) work[place] = work[place - 2];
    const fifthLow = work[9] + (firstLow >>> 0);
    work[9] = fifthLow;
    work[8] += firstHigh + MathFloor(fifthLow / 4294967296);
    const sumLow = (firstLow >>> 0) + (secondLow >>> 0);
    work[1] = sumLow;
    work[0] = firstHigh + secondHigh + MathFloor(sumLow / 4294967296);
  }
  for (let index = 0; index < 16; index += 2) {
    const low = state[index + 1] + work[index + 1];
    state[index + 1] = low;
    state[index] += work[index] + MathFloor(low / 4294967296);
  }
};
const digests = {
  __proto__: null,
  md5: { size: 16, blockSize: 64, isLittleEndian: true, compress: compressMd5, start: [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476] },
  sha1: { size: 20, blockSize: 64, isLittleEndian: false, compress: compressSha1, start: [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0] },
  sha224: { size: 28, blockSize: 64, isLittleEndian: false, compress: compressSha256, start: [0xc1059ed8, 0x367cd507, 0x3070dd17, 0xf70e5939, 0xffc00b31, 0x68581511, 0x64f98fa7, 0xbefa4fa4] },
  sha256: { size: 32, blockSize: 64, isLittleEndian: false, compress: compressSha256, start: [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19] },
  sha384: { size: 48, blockSize: 128, isLittleEndian: false, compress: compressSha512, start: [0xcbbb9d5d, 0xc1059ed8, 0x629a292a, 0x367cd507, 0x9159015a, 0x3070dd17, 0x152fecd8, 0xf70e5939, 0x67332667, 0xffc00b31, 0x8eb44a87, 0x68581511, 0xdb0c2e0d, 0x64f98fa7, 0x47b5481d, 0xbefa4fa4] },
  sha512: { size: 64, blockSize: 128, isLittleEndian: false, compress: compressSha512, start: [0x6a09e667, 0xf3bcc908, 0xbb67ae85, 0x84caa73b, 0x3c6ef372, 0xfe94f82b, 0xa54ff53a, 0x5f1d36f1, 0x510e527f, 0xade682d1, 0x9b05688c, 0x2b3e6c1f, 0x1f83d9ab, 0xfb41bd6b, 0x5be0cd19, 0x137e2179] },
};
const createContext = (digest) => ({
  digest,
  state: new Uint32Array(digests[digest].start),
  block: new Uint8Array(digests[digest].blockSize),
  length: 0,
});
const copyContext = (context) => ({ ...context, state: new Uint32Array(context.state), block: new Uint8Array(context.block) });
const compressBlock = (context, bytes, offset) => {
  const { blockSize, isLittleEndian, compress } = digests[context.digest];
  const words = new Uint32Array(blockSize === 128 ? 160 : 80);
  for (let index = 0; index < blockSize; index += 4) {
    const start = offset + index;
    words[index >> 2] = isLittleEndian
      ? bytes[start] | (bytes[start + 1] << 8) | (bytes[start + 2] << 16) | (bytes[start + 3] << 24)
      : (bytes[start] << 24) | (bytes[start + 1] << 16) | (bytes[start + 2] << 8) | bytes[start + 3];
  }
  compress(context.state, words);
};
const updateContext = (context, bytes) => {
  const { blockSize } = digests[context.digest];
  let used = context.length % blockSize;
  context.length += bytes.length;
  let offset = 0;
  if (used > 0) {
    while (used < blockSize && offset < bytes.length) context.block[used++] = bytes[offset++];
    if (used < blockSize) return;
    compressBlock(context, context.block, 0);
    used = 0;
  }
  for (; offset + blockSize <= bytes.length; offset += blockSize) compressBlock(context, bytes, offset);
  while (offset < bytes.length) context.block[used++] = bytes[offset++];
};
const finalizeContext = (context) => {
  const { size, blockSize, isLittleEndian } = digests[context.digest];
  const lengthSize = blockSize / 8;
  let used = context.length % blockSize;
  context.block[used++] = 0x80;
  if (used > blockSize - lengthSize) {
    while (used < blockSize) context.block[used++] = 0;
    compressBlock(context, context.block, 0);
    used = 0;
  }
  while (used < blockSize) context.block[used++] = 0;
  let bits = context.length * 8;
  for (let index = 0; index < 8; index++) {
    context.block[isLittleEndian ? blockSize - 8 + index : blockSize - 1 - index] = bits;
    bits = MathFloor(bits / 256);
  }
  compressBlock(context, context.block, 0);
  const digest = new Uint8Array(size);
  for (let index = 0; index < size; index++) {
    digest[index] = context.state[index >> 2] >>> (isLittleEndian ? (index & 3) * 8 : 24 - (index & 3) * 8);
  }
  return digest;
};
const hashBytes = (digest, bytes) => {
  const context = createContext(digest);
  updateContext(context, bytes);
  return finalizeContext(context);
};

const DIGEST_NAMES = {
  __proto__: null,
  "1.2.840.113549.2.5": "md5",
  "1.3.14.3.2.26": "sha1",
  "2.16.840.1.101.3.4.2.4": "sha224",
  "2.16.840.1.101.3.4.2.1": "sha256",
  "2.16.840.1.101.3.4.2.2": "sha384",
  "2.16.840.1.101.3.4.2.3": "sha512",
  dss1: "sha1",
  md5: "md5",
  md5withrsaencryption: "md5",
  "rsa-md5": "md5",
  "rsa-sha1": "sha1",
  "rsa-sha1-2": "sha1",
  "rsa-sha224": "sha224",
  "rsa-sha256": "sha256",
  "rsa-sha384": "sha384",
  "rsa-sha512": "sha512",
  "sha-1": "sha1",
  "sha-224": "sha224",
  "sha-256": "sha256",
  "sha-384": "sha384",
  "sha-512": "sha512",
  sha1: "sha1",
  sha1withrsaencryption: "sha1",
  "sha2-224": "sha224",
  "sha2-256": "sha256",
  "sha2-384": "sha384",
  "sha2-512": "sha512",
  sha224: "sha224",
  sha224withrsaencryption: "sha224",
  sha256: "sha256",
  sha256withrsaencryption: "sha256",
  sha384: "sha384",
  sha384withrsaencryption: "sha384",
  sha512: "sha512",
  sha512withrsaencryption: "sha512",
  "ssl3-md5": "md5",
  "ssl3-sha1": "sha1",
};
// OpenSSL finds a digest by names that getHashes doesn't list, so only a name of letters that none of its digests has is unknown here.
const getDigest = (name) => {
  const key = StringPrototypeToLowerCase(name);
  if (DIGEST_NAMES[key] !== undefined) return DIGEST_NAMES[key];
  if (key === "ripemd" || key === "whirlpool" || RegExpPrototypeExec(/^[a-z]*$/, key) === null) unmodeled("crypto digest " + name);
  return undefined;
};

const throwCryptoError = (message, details) => {
  const error = new Error(message);
  ObjectAssign(error, details);
  throw error;
};
const throwUnsupportedKey = () => {
  const message = "error:1E08010C:DECODER routines::unsupported";
  throwCryptoError(message, { opensslErrorStack: [message], library: "DECODER routines", reason: "unsupported", code: "ERR_OSSL_UNSUPPORTED" });
};
const throwInvalidLength = () =>
  throwCryptoError("error:030000B2:digital envelope routines::not XOF or invalid length", {
    library: "digital envelope routines",
    reason: "not XOF or invalid length",
    code: "ERR_OSSL_EVP_NOT_XOF_OR_INVALID_LENGTH",
  });
const isBufferSource = (value) => ArrayBufferIsView(value) || isAnyArrayBuffer(value);
const readBytes = (value) =>
  ArrayBufferIsView(value)
    ? new Uint8Array(libViewGet(value, "buffer"), libViewGet(value, "byteOffset"), value.byteLength)
    : new Uint8Array(value);
const decodeBytes = (data, encoding) =>
  typeof data === "string"
    ? readBytes(Buffer.from(data, (typeof encoding === "string" ? normalizeEncoding(encoding) : undefined) ?? "utf8"))
    : readBytes(data);
const encodeBytes = (bytes, encoding) => {
  const buffer = new FastBuffer(bytes.buffer, 0, bytes.length);
  const normalized = typeof encoding === "string" && encoding !== "" ? normalizeEncoding(encoding) : undefined;
  return normalized === undefined ? buffer : bufferToString(buffer, normalized);
};
const bufferToString = uncurryThis(Buffer.prototype.toString);
const isEqual = (left, right) => {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) if (left[index] !== right[index]) return false;
  return true;
};

class Hash {
  #context;
  #digest;
  constructor(algorithm, outputLength, _algorithmId, _cache, functionName, customization) {
    if (typeof algorithm === "object") {
      if (algorithm.#digest !== undefined) unmodeled("crypto copy of a finished hash");
      this.#context = copyContext(algorithm.#context);
    } else {
      const digest = getDigest(algorithm);
      if (digest === undefined || functionName !== undefined || customization !== undefined) {
        throwCryptoError("Digest method not supported");
      }
      this.#context = createContext(digest);
    }
    if (outputLength !== undefined && outputLength !== digests[this.#context.digest].size) throwInvalidLength();
  }
  update(data, encoding) {
    if (this.#digest !== undefined) unmodeled("crypto update of a finished hash");
    updateContext(this.#context, decodeBytes(data, encoding));
    return true;
  }
  digest(encoding) {
    this.#digest ??= finalizeContext(this.#context);
    return encodeBytes(new Uint8Array(this.#digest), encoding);
  }
}

class Hmac {
  #inner;
  #outer;
  init(name, key) {
    const digest = getDigest(name);
    if (digest === undefined) throwNodeError(TypeError, "ERR_CRYPTO_INVALID_DIGEST", "Invalid digest: " + name);
    const { blockSize } = digests[digest];
    const bytes = key instanceof KeyObjectHandle ? key.getBytes() : readBytes(key);
    const pad = new Uint8Array(blockSize);
    pad.set(bytes.length > blockSize ? hashBytes(digest, bytes) : bytes);
    for (let index = 0; index < blockSize; index++) pad[index] ^= 0x36;
    this.#inner = createContext(digest);
    updateContext(this.#inner, pad);
    for (let index = 0; index < blockSize; index++) pad[index] ^= 0x36 ^ 0x5c;
    this.#outer = createContext(digest);
    updateContext(this.#outer, pad);
  }
  update(data, encoding) {
    if (this.#inner === undefined) return false;
    updateContext(this.#inner, decodeBytes(data, encoding));
    return true;
  }
  digest(encoding) {
    if (this.#inner === undefined) return encodeBytes(new Uint8Array(0), encoding);
    updateContext(this.#outer, finalizeContext(this.#inner));
    const digest = finalizeContext(this.#outer);
    this.#inner = undefined;
    this.#outer = undefined;
    return encodeBytes(digest, encoding);
  }
}

const oneShotDigest = (algorithm, _algorithmId, _cache, input, encoding, _encodingId, outputLength, functionName, customization) => {
  const digest = getDigest(algorithm);
  if (digest === undefined) throwCryptoError("Digest method " + algorithm + " is not supported");
  if (outputLength !== undefined && outputLength !== digests[digest].size) {
    throwCryptoError("Output length " + outputLength + " is invalid for " + algorithm + ", which does not support XOF");
  }
  if (functionName !== undefined || customization !== undefined) throwCryptoError("Digest options are not supported");
  return encodeBytes(hashBytes(digest, decodeBytes(input)), encoding);
};

const timingSafeEqual = (left, right) => {
  if (!isBufferSource(left)) throwNodeError(TypeError, "ERR_INVALID_ARG_TYPE", 'The "buf1" argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView.');
  if (!isBufferSource(right)) throwNodeError(TypeError, "ERR_INVALID_ARG_TYPE", 'The "buf2" argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView.');
  const leftBytes = readBytes(left);
  const rightBytes = readBytes(right);
  if (leftBytes.length !== rightBytes.length) throwNodeError(RangeError, "ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH", "Input buffers must have the same byte length");
  return isEqual(leftBytes, rightBytes);
};

const kKeyTypeSecret = 0;
const kKeyFormatPEM = 1;
class KeyObjectHandle {
  #bytes;
  init(type, data, format) {
    if (type === kKeyTypeSecret) {
      this.#bytes = new Uint8Array(readBytes(data));
      return;
    }
    if (format !== kKeyFormatPEM) unmodeled("crypto key that isn't PEM");
    if (bufferIncludes(Buffer.from(readBytes(data)), "-----BEGIN")) unmodeled("crypto PEM key");
    throwUnsupportedKey();
  }
  getBytes() {
    return this.#bytes;
  }
  getSymmetricKeySize() {
    return this.#bytes.length;
  }
  export() {
    return encodeBytes(new Uint8Array(this.#bytes));
  }
  exportJwk(target) {
    ObjectDefineProperty(target, "kty", { __proto__: null, value: "oct", writable: true, configurable: true, enumerable: true });
    ObjectDefineProperty(target, "k", { __proto__: null, value: encodeBytes(this.#bytes, "base64url"), writable: true, configurable: true, enumerable: true });
    return target;
  }
  equals(other) {
    return isEqual(this.#bytes, other.#bytes);
  }
}
const bufferIncludes = uncurryThis(Buffer.prototype.includes);

let isKeyObject;
let getKeyObjectSlots;
class HandleHolder extends (function (key) { return key; }) {
  #handle;
  constructor(key, handle) {
    super(key);
    this.#handle = handle;
  }
  static {
    isKeyObject = (value) => typeof value === "object" && value !== null && #handle in value;
    getKeyObjectSlots = (value) => {
      if (!isKeyObject(value)) throwNodeError(TypeError, "ERR_INVALID_THIS", 'Value of "this" must be of type KeyObject');
      return [kKeyTypeSecret, value.#handle];
    };
  }
}
// structuredClone copies a KeyObject in Node. A FinalizationRegistry stops it here, where a plain object would lose the key.
const createNativeKeyObjectClass = (create) =>
  create(
    class {
      constructor(handle) {
        return new HandleHolder(ReflectConstruct(FinalizationRegistry, [() => {}], new.target), handle);
      }
    },
  );
const createCryptoKeyClass = (create) => create(class {});
`;
