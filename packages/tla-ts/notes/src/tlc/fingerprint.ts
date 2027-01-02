import { FCN_RCD_VALUE, INT_VALUE, SET_ENUM_VALUE } from "./value-tags";
import { withRule } from "../rule-markers";
import type { CanonicalPage } from "../values";
import {
  convertAndCacheSet,
  createUnfingerprintableError,
  EDGE_STARTS,
  getIntervalSize,
  getPageRecord,
  getStringOrderEpoch,
  getStringRank,
  isCanonicalPage,
  isModelValue,
  isNormalizedSet,
  isSameFingerprintValue,
  setNormalized,
  TextUnits,
  toFiniteFunction,
  VALUE_PAGE,
  VALUE_TEXT_UNITS,
  VALUE_UNSORTED,
  type FunctionValue,
  type ModelValue,
  type ObjectValue,
  type Value,
} from "../values";

const IS_NOT_MODEL_DEPENDENT = false;
const IS_MODEL_DEPENDENT = true;
const IS_NORMALIZED = true;

// TLC's FP64.Polys, the irreducible polynomials that -fp picks from.
const POLYNOMIALS = [
  0x911498ae0e66bad6n,
  0xda8a0ba66dae0181n,
  0xc02f176b8f268d9fn,
  0xd617bb1220fc7812n,
  0xc6fd951ad34f9f74n,
  0xdd1897bd991704d4n,
  0xf5394c541cbfd343n,
  0xb1dded37b5c7b8f7n,
  0xb713ff61039dc632n,
  0xdfb340cb2fb03d43n,
  0xbc3e7e4c5ecb76a3n,
  0xdbb4b1349cd7058an,
  0xf53e9dcb9e915cdfn,
  0xca5f58e90dd01848n,
  0x80e7ff4406891aa1n,
  0xab541bf881fa8571n,
  0xbf274e07ac5499d5n,
  0x939b1ea933040a4en,
  0xb791a595448d75b1n,
  0x8bf88d6ef85563a2n,
  0xecb33ec339513a53n,
  0xfa2d3e722db5208an,
  0xb4e2058aac479d24n,
  0xafbd6474e7213b82n,
  0x98c1694d14ffaeefn,
  0xe188fb5c0a125e24n,
  0xfa71cc3865487d80n,
  0x891135f7c1c94569n,
  0xcf77cdd16d22e3e6n,
  0xeb5e3a1d2e2bb4b5n,
  0x92f7f5b69cd00c55n,
  0xa9fbbe40ca3b9ae9n,
  0x84a7b33d85295bden,
  0xebd4680dbb6fdee2n,
  0xa31fc46a0583b4d0n,
  0xa792c94f15de3e49n,
  0xd9d60a9feff4521an,
  0x9227ba31dfdda04bn,
  0xfb4c89c607ce162dn,
  0xa89b3b2e01479cc0n,
  0xb35a0c2a28b89f7dn,
  0x91d0b700b99d9ec2n,
  0xf0646bbda05020b0n,
  0xcb5d5f63ce043056n,
  0xd276b6a04f42a1b8n,
  0xbc1a7a7dbfeb47a3n,
  0xe138acff7a963036n,
  0xed860223c1557ee7n,
  0x9b2491e980150ab6n,
  0xe7e03dd8a5b4e59en,
  0xaaa3f5eac516783cn,
  0xfe78cc267a724180n,
  0xc22519a21edfac64n,
  0xcdb2941933fec60fn,
  0xc5f485551ef38aa1n,
  0xa19293d250bd3335n,
  0xa4d4c215a50b7afen,
  0xc1155176406a5070n,
  0xecadaa8200e123ecn,
  0xbacfe629d58b2f08n,
  0xded991082148cb42n,
  0x9a0ccbe5deaa88dbn,
  0x9a83246f342061bbn,
  0xb71482842297ab05n,
  0xf2407eeb997592bdn,
  0xb7b43d4b5c4c4bccn,
  0xb339a2568221ffe7n,
  0xdb4b6b379446ef9en,
  0xe43c205bb5c0b2b6n,
  0xe8e1d141f19d6db0n,
  0xd19e8710a4ea1c86n,
  0x9704cecfa8d6d07bn,
  0xb0a35716162c3f26n,
  0xa2a68c0cf56390acn,
  0xe4a74bc601c95b46n,
  0xe668fff675595e56n,
  0xe0ea77ebe06fabbbn,
  0xa8bb94f585279523n,
  0xbeb667b42b684f21n,
  0xd7b65410189e28afn,
  0x85722037beffc5b9n,
  0xe7e7c5f773426204n,
  0xa5fd0cc8e060c6f4n,
  0xb8f91ee9065dcf95n,
  0xb4047008040f8b50n,
  0xecb9ab6291c8cfccn,
  0xe08bb9b70caad6dfn,
  0xd6e086a301d95d56n,
  0xf6a808f5f3fb9da3n,
  0xfa74b8a8ef86fbc5n,
  0xa0b6b33ba9e6381cn,
  0x8c78703427873dbbn,
  0xc5516ea423011021n,
  0xb075cce8528ae7e2n,
  0x92e4a37979e2b13bn,
  0xafc9ab000ed81026n,
  0xf1873f2a861a518an,
  0xf885d6b35770192cn,
  0xd2a82f27f71f5f7en,
  0xd5e7a4dd8beb2d9fn,
  0xbab9e7e65dc23e0fn,
  0xd5fc877c0bdf5b85n,
  0xab428169b9f31c02n,
  0xb7b1351f9266d3ean,
  0xfad564914328f635n,
  0x9623ecb1000db9bdn,
  0x88d371ec6644c892n,
  0xd0a71270573e271cn,
  0xbd200d763f9d81b4n,
  0x8484fd96374bf2ean,
  0xe0d0810749432294n,
  0x8ebe9dadc88658ban,
  0xf6268c58993ae542n,
  0xd6cc88fed0d359c9n,
  0xbcaddb8d40a16690n,
  0x92817c6db421cbf6n,
  0xac63721120a371b5n,
  0xd6cc137fdced0820n,
  0xf1c5fbaebb617bd7n,
  0xac35d78c765237a5n,
  0xbd0a471fa9a23116n,
  0x943a7031b946a5aen,
  0xe4e83520cb1aaebbn,
  0xe92a4b73246dd124n,
  0xafc1e070787c4c86n,
  0xdfe84d42cf06286bn,
  0x8b29ec962e4b964bn,
  0x807eb5de812ede0fn,
  0xa3cd71299c8b3bfdn,
  0x845b8031ef886f35n,
  0x91f5a5fa9c5515a5n,
];

export const FINGERPRINT_POLYNOMIAL_COUNT = POLYNOMIALS.length;

const SLICE_HIGH_0 = new Int32Array(256);
const SLICE_HIGH_1 = new Int32Array(256);
const SLICE_HIGH_2 = new Int32Array(256);
const SLICE_HIGH_3 = new Int32Array(256);
const SLICE_LOW_0 = new Int32Array(256);
const SLICE_LOW_1 = new Int32Array(256);
const SLICE_LOW_2 = new Int32Array(256);
const SLICE_LOW_3 = new Int32Array(256);
const OBJ_REF_B0_HI = new Int32Array(256);
const OBJ_REF_B0_LO = new Int32Array(256);
const OBJ_REF_B1_HI = new Int32Array(256);
const OBJ_REF_B1_LO = new Int32Array(256);
const INT_NUM_B0_HI = new Int32Array(256);
const INT_NUM_B0_LO = new Int32Array(256);
const INT_NUM_B1_HI = new Int32Array(256);
const INT_NUM_B1_LO = new Int32Array(256);
const INT_NUM_B2_HI = new Int32Array(256);
const INT_NUM_B2_LO = new Int32Array(256);
const INT_NUM_B3_HI = new Int32Array(256);
const INT_NUM_B3_LO = new Int32Array(256);
const DESC_TAIL_HI = new Int32Array(8);
const DESC_TAIL_LO = new Int32Array(8);
const BINDING_TAIL_HI = new Int32Array(16);
const BINDING_TAIL_LO = new Int32Array(16);
let objRefZeroHi = 0;
let objRefZeroLo = 0;
let objRefTypeFirstZeroHi = 0;
let objRefTypeFirstZeroLo = 0;
let typeUndefinedHi = 0;
let typeUndefinedLo = 0;
let typeNullHi = 0;
let typeNullLo = 0;
let boolTrueHi = 0;
let boolTrueLo = 0;
let boolFalseHi = 0;
let boolFalseLo = 0;
let typeStringPrefixHi = 0;
let typeStringPrefixLo = 0;
let typeEmptyStringHi = 0;
let typeEmptyStringLo = 0;
let typeSymbolZeroHi = 0;
let typeSymbolZeroLo = 0;
let intNumZeroHi = 0;
let intNumZeroLo = 0;
let intNumNegZeroHi = 0;
let intNumNegZeroLo = 0;
let typedIntNumZeroHi = 0;
let typedIntNumZeroLo = 0;
let typedIntNumNegZeroHi = 0;
let typedIntNumNegZeroLo = 0;
let descPrefixHi = 0;
let descPrefixLo = 0;
let descTailLen = 0;
let descTailModelEpoch = -1;
let descTailPoly = -1;
let bindingPrefixHi = 0;
let bindingPrefixLo = 0;
let bindingTailLen = 0;
let noneTrueHi = 0;
let noneTrueLo = 0;
let shiftTable16: Int32Array | undefined;
let shiftTable23: Int32Array | undefined;
let shiftTable28: Int32Array | undefined;
let shiftTable35: Int32Array | undefined;
let shiftTable37: Int32Array | undefined;
let shiftTable38: Int32Array | undefined;
let shiftTable40: Int32Array | undefined;
let shiftTable62: Int32Array | undefined;
let shiftTable97: Int32Array | undefined;
let shiftTableBindingTail: Int32Array | undefined;
let shiftTableDescTail: Int32Array | undefined;
let precomputedRecordFpPoly = -1;
let cachedObjRefFpShape = 0;
let cachedObjRefTypeFirstFpShape = 0;
let cachedTypeOnlyFpShape = 0;
let cachedTypedFpShape = 0;
let cachedIntNumFpShape = 0;
let cachedDataDescFpShape = 0;
let cachedBindingFpShape = 0;
let cachedNoneFpShape = 0;
export const POLYNOMIAL_BYTE = 0x80;
let high = 0;
let low = 0;
let activePolynomialIndex = -1;
const zeroPowerTables: (Int32Array | undefined)[] = [];
const zeroRadix4Tables: (Int32Array | undefined)[] = [];
const smallRemTables: (Int32Array | undefined)[] = Array.from({ length: 8 });
const HOT_SHIFT_SLOTS = 256;
const hotShiftLens = new Int32Array(HOT_SHIFT_SLOTS);
const hotShiftHits = new Uint8Array(HOT_SHIFT_SLOTS);
const hotShiftTables: (Int32Array | undefined)[] = Array.from({ length: HOT_SHIFT_SLOTS });
const smallKeyShiftTables: (Int32Array | undefined)[] = Array.from({ length: 33 });

interface ShapeFpPlan {
  readonly headerLen: number;
  readonly headerHi: number;
  readonly headerLo: number;
  readonly headerTable: Int32Array | undefined;
  readonly keyLens: Int32Array;
  readonly keyHis: Int32Array;
  readonly keyLos: Int32Array;
  readonly keyTables: (Int32Array | undefined)[];
}

const shapeFpPlans: (ShapeFpPlan | undefined)[] = [];

const MIN_CACHED_BYTES = 80;
const MIN_CACHED_RECORD_BYTES = 24;
const MAX_CACHED_VALUES = 1 << 20;
const CACHE_SLOT_MASK = MAX_CACHED_VALUES - 1;
const PAGE_HASH_SIZE = 4096;
const PAGE_HASH_MASK = PAGE_HASH_SIZE - 1;
const SLOT_HASH_SIZE = 65536;
const SLOT_HASH_MASK = SLOT_HASH_SIZE - 1;
// 4 Int32 words per cached entry: [epoch, byteLen, subHigh, subLow]. Offset 0 is unused sentinel.
let cacheSlab = new Int32Array(4 * 4096);
let cacheCount = 1;
const pageHashKeys = new Int32Array(PAGE_HASH_SIZE);
const pageHashVals = new Array<CanonicalPage | undefined>(PAGE_HASH_SIZE);
const slotHashKeys = new Int32Array(SLOT_HASH_SIZE);
const slotHashVals = new Array<FunctionValue | undefined>(SLOT_HASH_SIZE);
const seenModelValueRanks = new Map<string, number>();
let lastStringOrderEpoch = -1;
let lastPolynomialIndex = -1;
let polyEpoch = 1;
let modelEpoch = 1;
let hasModelValue = false;

const invalidateAllFingerprintCache = () => {
  polyEpoch++;
  modelEpoch++;
  if (polyEpoch >= 0x7ffffffe || modelEpoch >= 0x7ffffffe) {
    cacheSlab.fill(0);
    polyEpoch = 1;
    modelEpoch = 1;
  }
  pageHashVals.fill(undefined);
  slotHashVals.fill(undefined);
  seenModelValueRanks.clear();
};

const invalidateModelFingerprintCache = () => {
  modelEpoch++;
  if (modelEpoch >= 0x7ffffffe) {
    invalidateAllFingerprintCache();
    return;
  }
  seenModelValueRanks.clear();
};

const syncFingerprintCache = () => {
  if (activePolynomialIndex !== lastPolynomialIndex) {
    lastPolynomialIndex = activePolynomialIndex;
    lastStringOrderEpoch = getStringOrderEpoch();
    invalidateAllFingerprintCache();
    ensurePrecomputedRecordFps();
    return;
  }
  const strEpoch = getStringOrderEpoch();
  if (strEpoch !== lastStringOrderEpoch) {
    lastStringOrderEpoch = strEpoch;
    for (const [name, prevRank] of seenModelValueRanks) {
      if (getStringRank(name) !== prevRank) {
        invalidateModelFingerprintCache();
        break;
      }
    }
  }
  if (precomputedRecordFpPoly !== activePolynomialIndex) ensurePrecomputedRecordFps();
};

const getCacheOffset = (id: number) =>
  id < cacheCount - MAX_CACHED_VALUES ? 0 : ((id & CACHE_SLOT_MASK) + 1) * 4;

const allocCacheSlot = (
  byteLen: number,
  subHigh: number,
  subLow: number,
  isModelDependent: boolean,
): number => {
  const id = cacheCount++;
  const offset = getCacheOffset(id);
  if (offset + 4 > cacheSlab.length) {
    const grown = new Int32Array(Math.min(cacheSlab.length * 2, (MAX_CACHED_VALUES + 1) * 4));
    grown.set(cacheSlab);
    cacheSlab = grown;
  }
  cacheSlab[offset] = isModelDependent ? modelEpoch : -polyEpoch;
  cacheSlab[offset + 1] = byteLen;
  cacheSlab[offset + 2] = subHigh;
  cacheSlab[offset + 3] = subLow;
  return id;
};

const storeCachedExtension = (
  target: { fpCache: number },
  byteLen: number,
  subHigh: number,
  subLow: number,
  isModelDependent: boolean,
) => {
  target.fpCache = allocCacheSlot(byteLen, subHigh, subLow, isModelDependent);
};

const interleaveZeroTable = (split: Int32Array): Int32Array => {
  const interleaved = new Int32Array(4096);
  for (let pos = 0; pos < 8; pos++) {
    const srcLo = pos << 8;
    const srcHi = 2048 | srcLo;
    const dstBase = pos << 9;
    for (let byte = 0; byte < 256; byte++) {
      const dst = dstBase | (byte << 1);
      interleaved[dst] = split[srcLo | byte];
      interleaved[dst | 1] = split[srcHi | byte];
    }
  }
  return interleaved;
};

const squareZeroTable = (source: Int32Array): Int32Array => {
  const next = new Int32Array(4096);
  for (let pos = 0; pos < 8; pos++) {
    const base = pos << 9;
    for (let bit = 1; bit < 256; bit <<= 1) {
      const idx = base | (bit << 1);
      const m = source[idx];
      const g = source[idx | 1];
      const i0 = (m & 255) << 1;
      const i1 = 512 | (((m >>> 8) & 255) << 1);
      const i2 = 1024 | (((m >>> 16) & 255) << 1);
      const i3 = 1536 | ((m >>> 24) << 1);
      const i4 = 2048 | ((g & 255) << 1);
      const i5 = 2560 | (((g >>> 8) & 255) << 1);
      const i6 = 3072 | (((g >>> 16) & 255) << 1);
      const i7 = 3584 | ((g >>> 24) << 1);
      next[idx] =
        source[i0] ^
        source[i1] ^
        source[i2] ^
        source[i3] ^
        source[i4] ^
        source[i5] ^
        source[i6] ^
        source[i7];
      next[idx | 1] =
        source[i0 | 1] ^
        source[i1 | 1] ^
        source[i2 | 1] ^
        source[i3 | 1] ^
        source[i4 | 1] ^
        source[i5 | 1] ^
        source[i6 | 1] ^
        source[i7 | 1];
    }
    for (let byte = 3; byte < 256; byte++) {
      const lowBit = byte & -byte;
      const rest = byte ^ lowBit;
      if (rest === 0) continue;
      const dst = base | (byte << 1);
      const rIdx = base | (rest << 1);
      const lIdx = base | (lowBit << 1);
      next[dst] = next[rIdx] ^ next[lIdx];
      next[dst | 1] = next[rIdx | 1] ^ next[lIdx | 1];
    }
  }
  return next;
};

const composeZeroTablesInto = (
  first: Int32Array,
  second: Int32Array,
  next: Int32Array,
): Int32Array => {
  for (let pos = 0; pos < 8; pos++) {
    const base = pos << 9;
    for (let bit = 1; bit < 256; bit <<= 1) {
      const idx = base | (bit << 1);
      const m = first[idx];
      const g = first[idx | 1];
      const i0 = (m & 255) << 1;
      const i1 = 512 | (((m >>> 8) & 255) << 1);
      const i2 = 1024 | (((m >>> 16) & 255) << 1);
      const i3 = 1536 | ((m >>> 24) << 1);
      const i4 = 2048 | ((g & 255) << 1);
      const i5 = 2560 | (((g >>> 8) & 255) << 1);
      const i6 = 3072 | (((g >>> 16) & 255) << 1);
      const i7 = 3584 | ((g >>> 24) << 1);
      next[idx] =
        second[i0] ^
        second[i1] ^
        second[i2] ^
        second[i3] ^
        second[i4] ^
        second[i5] ^
        second[i6] ^
        second[i7];
      next[idx | 1] =
        second[i0 | 1] ^
        second[i1 | 1] ^
        second[i2 | 1] ^
        second[i3 | 1] ^
        second[i4 | 1] ^
        second[i5 | 1] ^
        second[i6 | 1] ^
        second[i7 | 1];
    }
    for (let byte = 3; byte < 256; byte++) {
      const lowBit = byte & -byte;
      const rest = byte ^ lowBit;
      if (rest === 0) continue;
      const dst = base | (byte << 1);
      const rIdx = base | (rest << 1);
      const lIdx = base | (lowBit << 1);
      next[dst] = next[rIdx] ^ next[lIdx];
      next[dst | 1] = next[rIdx | 1] ^ next[lIdx | 1];
    }
  }
  return next;
};

const composeZeroTables = (first: Int32Array, second: Int32Array): Int32Array =>
  composeZeroTablesInto(first, second, new Int32Array(4096));

const composeScratch = new Int32Array(4096);

const getZeroPowerTable = (power: number): Int32Array => {
  let table = zeroPowerTables[power];
  if (table !== undefined) return table;
  table =
    power === 3
      ? interleaveZeroTable(getZeroRunTable(8))
      : squareZeroTable(getZeroPowerTable(power - 1));
  zeroPowerTables[power] = table;
  return table;
};

const getZeroRadix4Table = (slot: number): Int32Array => {
  let table = zeroRadix4Tables[slot];
  if (table !== undefined) return table;
  const group = (slot / 3) | 0;
  const rem = slot - group * 3;
  const basePower = 3 + (group << 1);
  if (rem === 0) {
    table = getZeroPowerTable(basePower);
  } else if (rem === 1) {
    table = getZeroPowerTable(basePower + 1);
  } else {
    table = composeZeroTables(getZeroPowerTable(basePower), getZeroPowerTable(basePower + 1));
  }
  zeroRadix4Tables[slot] = table;
  return table;
};

const shiftByInterleavedTable = (table: Int32Array) => {
  const g = high;
  const m = low;
  if (g === 0 && m === 0) return;
  const i0 = (m & 255) << 1;
  const i1 = 512 | (((m >>> 8) & 255) << 1);
  const i2 = 1024 | (((m >>> 16) & 255) << 1);
  const i3 = 1536 | ((m >>> 24) << 1);
  const i4 = 2048 | ((g & 255) << 1);
  const i5 = 2560 | (((g >>> 8) & 255) << 1);
  const i6 = 3072 | (((g >>> 16) & 255) << 1);
  const i7 = 3584 | ((g >>> 24) << 1);
  low =
    table[i0] ^ table[i1] ^ table[i2] ^ table[i3] ^ table[i4] ^ table[i5] ^ table[i6] ^ table[i7];
  high =
    table[i0 | 1] ^
    table[i1 | 1] ^
    table[i2 | 1] ^
    table[i3 | 1] ^
    table[i4 | 1] ^
    table[i5 | 1] ^
    table[i6 | 1] ^
    table[i7 | 1];
};

const getSmallRemTable = (rem: number): Int32Array => {
  const existing = smallRemTables[rem];
  if (existing !== undefined) return existing;
  const next = new Int32Array(4096);
  for (let pos = 0; pos < 8; pos++) {
    const base = pos << 9;
    const shift = (pos & 3) * 8;
    const isHigh = pos >= 4;
    for (let bit = 1; bit < 256; bit <<= 1) {
      let h = isHigh ? bit << shift : 0;
      let l = isHigh ? 0 : bit << shift;
      let r = rem;
      if (r >= 4) {
        const b0 = l & 0xff;
        const b1 = (l >>> 8) & 0xff;
        const b2 = (l >>> 16) & 0xff;
        const b3 = l >>> 24;
        l = h ^ SLICE_LOW_3[b0] ^ SLICE_LOW_2[b1] ^ SLICE_LOW_1[b2] ^ SLICE_LOW_0[b3];
        h = SLICE_HIGH_3[b0] ^ SLICE_HIGH_2[b1] ^ SLICE_HIGH_1[b2] ^ SLICE_HIGH_0[b3];
        r -= 4;
      }
      for (; r > 0; r--) {
        const b0 = l & 0xff;
        l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[b0];
        h = (h >>> 8) ^ SLICE_HIGH_0[b0];
      }
      const idx = base | (bit << 1);
      next[idx] = l;
      next[idx | 1] = h;
    }
    for (let byte = 3; byte < 256; byte++) {
      const lowBit = byte & -byte;
      const rest = byte ^ lowBit;
      if (rest === 0) continue;
      const dst = base | (byte << 1);
      const rIdx = base | (rest << 1);
      const lIdx = base | (lowBit << 1);
      next[dst] = next[rIdx] ^ next[lIdx];
      next[dst | 1] = next[rIdx | 1] ^ next[lIdx | 1];
    }
  }
  smallRemTables[rem] = next;
  return next;
};

const buildExactShiftTable = (length: number): Int32Array => {
  const rem = length & 7;
  let table: Int32Array | undefined = rem !== 0 ? getSmallRemTable(rem) : undefined;
  let out: Int32Array | undefined;
  let blocks = length >>> 3;
  for (let group = 0; blocks !== 0; blocks >>>= 2, group += 3) {
    const digit = blocks & 3;
    if (digit !== 0) {
      const step = getZeroRadix4Table(group + digit - 1);
      if (table === undefined) {
        table = step;
      } else {
        const dst = table === composeScratch ? (out ??= new Int32Array(4096)) : composeScratch;
        table = composeZeroTablesInto(table, step, dst);
      }
    }
  }
  if (table === composeScratch) {
    out ??= new Int32Array(4096);
    out.set(composeScratch);
    return out;
  }
  return table!;
};

const shiftHighLowByBytes = (length: number) => {
  let h = high;
  let l = low;
  if (h === 0 && l === 0) return;
  if (length >= 8) {
    const slot = Math.imul(length, 2654435761) >>> 24;
    if (hotShiftLens[slot] === length) {
      let tbl = hotShiftTables[slot];
      if (tbl === undefined) {
        const hits = hotShiftHits[slot] + 1;
        if (hits >= 24) {
          tbl = buildExactShiftTable(length);
          hotShiftTables[slot] = tbl;
          hotShiftHits[slot] = 128;
        } else {
          hotShiftHits[slot] = hits;
        }
      } else if (hotShiftHits[slot] < 255) {
        hotShiftHits[slot]++;
      }
      if (tbl !== undefined) {
        const i0 = (l & 255) << 1;
        const i1 = 512 | (((l >>> 8) & 255) << 1);
        const i2 = 1024 | (((l >>> 16) & 255) << 1);
        const i3 = 1536 | ((l >>> 24) << 1);
        const i4 = 2048 | ((h & 255) << 1);
        const i5 = 2560 | (((h >>> 8) & 255) << 1);
        const i6 = 3072 | (((h >>> 16) & 255) << 1);
        const i7 = 3584 | ((h >>> 24) << 1);
        low = tbl[i0] ^ tbl[i1] ^ tbl[i2] ^ tbl[i3] ^ tbl[i4] ^ tbl[i5] ^ tbl[i6] ^ tbl[i7];
        high =
          tbl[i0 | 1] ^
          tbl[i1 | 1] ^
          tbl[i2 | 1] ^
          tbl[i3 | 1] ^
          tbl[i4 | 1] ^
          tbl[i5 | 1] ^
          tbl[i6 | 1] ^
          tbl[i7 | 1];
        return;
      }
    } else if (hotShiftTables[slot] === undefined) {
      const remHits = hotShiftHits[slot];
      if (remHits <= 1) {
        hotShiftLens[slot] = length;
        hotShiftHits[slot] = 1;
      } else {
        hotShiftHits[slot] = remHits - 1;
      }
    }
  }
  let remaining = length & 7;
  if (remaining !== 0) {
    if (remaining >= 4) {
      const first = l & 0xff;
      const second = (l >>> 8) & 0xff;
      const third = (l >>> 16) & 0xff;
      const fourth = l >>> 24;
      l = h ^ SLICE_LOW_3[first] ^ SLICE_LOW_2[second] ^ SLICE_LOW_1[third] ^ SLICE_LOW_0[fourth];
      h = SLICE_HIGH_3[first] ^ SLICE_HIGH_2[second] ^ SLICE_HIGH_1[third] ^ SLICE_HIGH_0[fourth];
      remaining -= 4;
    }
    if (remaining === 1) {
      const b0 = l & 0xff;
      l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[b0];
      h = (h >>> 8) ^ SLICE_HIGH_0[b0];
    } else if (remaining === 2) {
      const b0 = l & 0xff;
      const b1 = (l >>> 8) & 0xff;
      l = ((l >>> 16) | (h << 16)) ^ SLICE_LOW_1[b0] ^ SLICE_LOW_0[b1];
      h = (h >>> 16) ^ SLICE_HIGH_1[b0] ^ SLICE_HIGH_0[b1];
    } else if (remaining === 3) {
      const b0 = l & 0xff;
      const b1 = (l >>> 8) & 0xff;
      const b2 = (l >>> 16) & 0xff;
      l = ((l >>> 24) | (h << 8)) ^ SLICE_LOW_2[b0] ^ SLICE_LOW_1[b1] ^ SLICE_LOW_0[b2];
      h = (h >>> 24) ^ SLICE_HIGH_2[b0] ^ SLICE_HIGH_1[b1] ^ SLICE_HIGH_0[b2];
    }
  }
  let blocks = length >>> 3;
  if (blocks !== 0) {
    for (let group = 0; blocks !== 0; blocks >>>= 2, group += 3) {
      const digit = blocks & 3;
      if (digit !== 0) {
        const slot = group + digit - 1;
        let table = zeroRadix4Tables[slot];
        if (table === undefined) table = getZeroRadix4Table(slot);
        const m = l;
        const g = h;
        const i0 = (m & 255) << 1;
        const i1 = 512 | (((m >>> 8) & 255) << 1);
        const i2 = 1024 | (((m >>> 16) & 255) << 1);
        const i3 = 1536 | ((m >>> 24) << 1);
        const i4 = 2048 | ((g & 255) << 1);
        const i5 = 2560 | (((g >>> 8) & 255) << 1);
        const i6 = 3072 | (((g >>> 16) & 255) << 1);
        const i7 = 3584 | ((g >>> 24) << 1);
        l =
          table[i0] ^
          table[i1] ^
          table[i2] ^
          table[i3] ^
          table[i4] ^
          table[i5] ^
          table[i6] ^
          table[i7];
        h =
          table[i0 | 1] ^
          table[i1 | 1] ^
          table[i2 | 1] ^
          table[i3 | 1] ^
          table[i4 | 1] ^
          table[i5 | 1] ^
          table[i6 | 1] ^
          table[i7 | 1];
      }
    }
  }
  high = h;
  low = l;
};

export const getFingerprintPolynomial = () =>
  (BigInt(SLICE_HIGH_0[POLYNOMIAL_BYTE] >>> 0) << 32n) | BigInt(SLICE_LOW_0[POLYNOMIAL_BYTE] >>> 0);

const extendByte = (byte: number) => {
  const index = (byte ^ low) & 0xff;
  low = ((low >>> 8) | (high << 24)) ^ SLICE_LOW_0[index];
  high = (high >>> 8) ^ SLICE_HIGH_0[index];
};

const extendSlice = (
  previousLow: Int32Array,
  previousHigh: Int32Array,
  nextLow: Int32Array,
  nextHigh: Int32Array,
) => {
  for (let byte = 0; byte < 256; byte++) {
    const index = previousLow[byte] & 0xff;
    nextLow[byte] = ((previousLow[byte] >>> 8) | (previousHigh[byte] << 24)) ^ SLICE_LOW_0[index];
    nextHigh[byte] = (previousHigh[byte] >>> 8) ^ SLICE_HIGH_0[index];
  }
};

export const setFingerprintPolynomial = (index: number) => {
  if (index === activePolynomialIndex) {
    // Release cross-run strong references to CanonicalPages/FunctionValues while preserving
    // polyEpoch/modelEpoch/cacheSlab and zeroPowerTables so shared objects stay cached.
    pageHashVals.fill(undefined);
    slotHashVals.fill(undefined);
    return;
  }
  activePolynomialIndex = index;
  zeroPowerTables.length = 0;
  zeroRadix4Tables.length = 0;
  smallRemTables.fill(undefined);
  hotShiftLens.fill(0);
  hotShiftHits.fill(0);
  hotShiftTables.fill(undefined);
  smallKeyShiftTables.fill(undefined);
  shapeFpPlans.length = 0;
  lastPolynomialIndex = -1;
  const polynomial = POLYNOMIALS[index];
  const powers: bigint[] = [];
  for (let power = 1n << 63n; powers.length < 72;) {
    powers.push(power);
    power = (power >> 1n) ^ ((power & 1n) === 0n ? 0n : polynomial);
  }
  const bytePowers = powers.slice(64, 72).reverse();
  for (let byte = 0; byte < 256; byte++) {
    const entry = bytePowers.reduce(
      (value, power, bit) => ((byte >> bit) & 1 ? value ^ power : value),
      0n,
    );
    SLICE_HIGH_0[byte] = Number(BigInt.asIntN(32, entry >> 32n));
    SLICE_LOW_0[byte] = Number(BigInt.asIntN(32, entry));
  }
  const highs = [SLICE_HIGH_0, SLICE_HIGH_1, SLICE_HIGH_2, SLICE_HIGH_3];
  const lows = [SLICE_LOW_0, SLICE_LOW_1, SLICE_LOW_2, SLICE_LOW_3];
  for (let zeros = 1; zeros < 4; zeros++) {
    extendSlice(lows[zeros - 1], highs[zeros - 1], lows[zeros], highs[zeros]);
  }
  precomputedRecordFpPoly = -1;
};

setFingerprintPolynomial(0);

const extendInt = (word: number) => {
  const mixed = low ^ word;
  const first = mixed & 0xff;
  const second = (mixed >>> 8) & 0xff;
  const third = (mixed >>> 16) & 0xff;
  const fourth = mixed >>> 24;
  low = high ^ SLICE_LOW_3[first] ^ SLICE_LOW_2[second] ^ SLICE_LOW_1[third] ^ SLICE_LOW_0[fourth];
  high = SLICE_HIGH_3[first] ^ SLICE_HIGH_2[second] ^ SLICE_HIGH_1[third] ^ SLICE_HIGH_0[fourth];
};

const BOOL_VALUE = 0;
const STRING_VALUE = 3;
const MODEL_VALUE = 21;

const extendStringScalar = (value: string) => {
  let l = low;
  let h = high;
  const len = value.length;
  let idx = (STRING_VALUE ^ l) & 0xff;
  l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
  h = (h >>> 8) ^ SLICE_HIGH_0[idx];
  let mixed = l ^ len;
  l =
    h ^
    SLICE_LOW_3[mixed & 0xff] ^
    SLICE_LOW_2[(mixed >>> 8) & 0xff] ^
    SLICE_LOW_1[(mixed >>> 16) & 0xff] ^
    SLICE_LOW_0[mixed >>> 24];
  h =
    SLICE_HIGH_3[mixed & 0xff] ^
    SLICE_HIGH_2[(mixed >>> 8) & 0xff] ^
    SLICE_HIGH_1[(mixed >>> 16) & 0xff] ^
    SLICE_HIGH_0[mixed >>> 24];
  const whole = len & ~3;
  for (let index = 0; index < whole; index += 4) {
    mixed =
      l ^
      ((value.charCodeAt(index) & 0xff) |
        ((value.charCodeAt(index + 1) & 0xff) << 8) |
        ((value.charCodeAt(index + 2) & 0xff) << 16) |
        ((value.charCodeAt(index + 3) & 0xff) << 24));
    l =
      h ^
      SLICE_LOW_3[mixed & 0xff] ^
      SLICE_LOW_2[(mixed >>> 8) & 0xff] ^
      SLICE_LOW_1[(mixed >>> 16) & 0xff] ^
      SLICE_LOW_0[mixed >>> 24];
    h =
      SLICE_HIGH_3[mixed & 0xff] ^
      SLICE_HIGH_2[(mixed >>> 8) & 0xff] ^
      SLICE_HIGH_1[(mixed >>> 16) & 0xff] ^
      SLICE_HIGH_0[mixed >>> 24];
  }
  for (let index = whole; index < len; index++) {
    idx = (value.charCodeAt(index) ^ l) & 0xff;
    l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
    h = (h >>> 8) ^ SLICE_HIGH_0[idx];
  }
  low = l;
  high = h;
  return 5 + len;
};

const extendIntScalar = (value: number) => {
  const l = low;
  const h = high;
  const idx = (INT_VALUE ^ l) & 0xff;
  const l1 = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
  const h1 = (h >>> 8) ^ SLICE_HIGH_0[idx];
  const mixed = l1 ^ value;
  const first = mixed & 0xff;
  const second = (mixed >>> 8) & 0xff;
  const third = (mixed >>> 16) & 0xff;
  const fourth = mixed >>> 24;
  low = h1 ^ SLICE_LOW_3[first] ^ SLICE_LOW_2[second] ^ SLICE_LOW_1[third] ^ SLICE_LOW_0[fourth];
  high = SLICE_HIGH_3[first] ^ SLICE_HIGH_2[second] ^ SLICE_HIGH_1[third] ^ SLICE_HIGH_0[fourth];
  return 5;
};

const extendScalar = (value: boolean | number | string | ModelValue) => {
  let l = low;
  let h = high;
  if (typeof value === "number") {
    const idx = (INT_VALUE ^ l) & 0xff;
    l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
    h = (h >>> 8) ^ SLICE_HIGH_0[idx];
    const mixed = l ^ value;
    const first = mixed & 0xff;
    const second = (mixed >>> 8) & 0xff;
    const third = (mixed >>> 16) & 0xff;
    const fourth = mixed >>> 24;
    low = h ^ SLICE_LOW_3[first] ^ SLICE_LOW_2[second] ^ SLICE_LOW_1[third] ^ SLICE_LOW_0[fourth];
    high = SLICE_HIGH_3[first] ^ SLICE_HIGH_2[second] ^ SLICE_HIGH_1[third] ^ SLICE_HIGH_0[fourth];
    return 5;
  }
  if (typeof value === "string") {
    const len = value.length;
    let idx = (STRING_VALUE ^ l) & 0xff;
    l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
    h = (h >>> 8) ^ SLICE_HIGH_0[idx];
    let mixed = l ^ len;
    l =
      h ^
      SLICE_LOW_3[mixed & 0xff] ^
      SLICE_LOW_2[(mixed >>> 8) & 0xff] ^
      SLICE_LOW_1[(mixed >>> 16) & 0xff] ^
      SLICE_LOW_0[mixed >>> 24];
    h =
      SLICE_HIGH_3[mixed & 0xff] ^
      SLICE_HIGH_2[(mixed >>> 8) & 0xff] ^
      SLICE_HIGH_1[(mixed >>> 16) & 0xff] ^
      SLICE_HIGH_0[mixed >>> 24];
    const whole = len & ~3;
    for (let index = 0; index < whole; index += 4) {
      mixed =
        l ^
        ((value.charCodeAt(index) & 0xff) |
          ((value.charCodeAt(index + 1) & 0xff) << 8) |
          ((value.charCodeAt(index + 2) & 0xff) << 16) |
          ((value.charCodeAt(index + 3) & 0xff) << 24));
      l =
        h ^
        SLICE_LOW_3[mixed & 0xff] ^
        SLICE_LOW_2[(mixed >>> 8) & 0xff] ^
        SLICE_LOW_1[(mixed >>> 16) & 0xff] ^
        SLICE_LOW_0[mixed >>> 24];
      h =
        SLICE_HIGH_3[mixed & 0xff] ^
        SLICE_HIGH_2[(mixed >>> 8) & 0xff] ^
        SLICE_HIGH_1[(mixed >>> 16) & 0xff] ^
        SLICE_HIGH_0[mixed >>> 24];
    }
    for (let index = whole; index < len; index++) {
      idx = (value.charCodeAt(index) ^ l) & 0xff;
      l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
      h = (h >>> 8) ^ SLICE_HIGH_0[idx];
    }
    low = l;
    high = h;
    return 5 + len;
  }
  if (typeof value === "boolean") {
    let idx = (BOOL_VALUE ^ l) & 0xff;
    l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
    h = (h >>> 8) ^ SLICE_HIGH_0[idx];
    idx = ((value ? 116 : 102) ^ l) & 0xff;
    low = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
    high = (h >>> 8) ^ SLICE_HIGH_0[idx];
    return 2;
  }
  hasModelValue = true;
  const rank = getStringRank(value.name);
  if (!seenModelValueRanks.has(value.name)) {
    seenModelValueRanks.set(value.name, rank);
  }
  const idx = (MODEL_VALUE ^ l) & 0xff;
  l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
  h = (h >>> 8) ^ SLICE_HIGH_0[idx];
  const mixed = l ^ (rank + 1);
  low =
    h ^
    SLICE_LOW_3[mixed & 0xff] ^
    SLICE_LOW_2[(mixed >>> 8) & 0xff] ^
    SLICE_LOW_1[(mixed >>> 16) & 0xff] ^
    SLICE_LOW_0[mixed >>> 24];
  high =
    SLICE_HIGH_3[mixed & 0xff] ^
    SLICE_HIGH_2[(mixed >>> 8) & 0xff] ^
    SLICE_HIGH_1[(mixed >>> 16) & 0xff] ^
    SLICE_HIGH_0[mixed >>> 24];
  return 5;
};

export const getExtension = (value: Value) => {
  syncFingerprintCache();
  const outerHigh = high;
  const outerLow = low;
  high = 0;
  low = 0;
  const extension = [extendValue(value), high, low];
  high = outerHigh;
  low = outerLow;
  return extension;
};

export const getPairExtension = (first: Value, second: Value) => {
  syncFingerprintCache();
  const outerHigh = high;
  const outerLow = low;
  high = 0;
  low = 0;
  const length = extendValue(first) + extendValue(second);
  const extension = [length, high, low];
  high = outerHigh;
  low = outerLow;
  return extension;
};

export const getRecordHeaderExtension = (fieldCount: number, firstFieldName: string) => {
  const outerHigh = high;
  const outerLow = low;
  high = 0;
  low = 0;
  extendByte(FCN_RCD_VALUE);
  extendInt(fieldCount);
  const length = 5 + extendScalar(firstFieldName);
  const extension = [length, high, low];
  high = outerHigh;
  low = outerLow;
  return extension;
};

export const getRecordHeaderValueExtension = (
  fieldCount: number,
  firstFieldName: string,
  firstValue: Value,
) => {
  syncFingerprintCache();
  const outerHigh = high;
  const outerLow = low;
  high = 0;
  low = 0;
  extendByte(FCN_RCD_VALUE);
  extendInt(fieldCount);
  const length = 5 + extendScalar(firstFieldName) + extendValue(firstValue);
  const extension = [length, high, low];
  high = outerHigh;
  low = outerLow;
  return extension;
};

export const getRecordTwoFieldExtension = (
  fieldCount: number,
  firstFieldName: string,
  firstValue: Value,
  secondFieldName: string,
  secondValue: Value,
) => {
  syncFingerprintCache();
  const outerHigh = high;
  const outerLow = low;
  high = 0;
  low = 0;
  extendByte(FCN_RCD_VALUE);
  extendInt(fieldCount);
  const length =
    5 +
    extendScalar(firstFieldName) +
    extendValue(firstValue) +
    extendScalar(secondFieldName) +
    extendValue(secondValue);
  const extension = [length, high, low];
  high = outerHigh;
  low = outerLow;
  return extension;
};

export const getQuadExtension = (
  firstKey: Value,
  firstValue: Value,
  secondKey: Value,
  secondValue: Value,
) => {
  syncFingerprintCache();
  const outerHigh = high;
  const outerLow = low;
  high = 0;
  low = 0;
  const length =
    extendValue(firstKey) +
    extendValue(firstValue) +
    extendValue(secondKey) +
    extendValue(secondValue);
  const extension = [length, high, low];
  high = outerHigh;
  low = outerLow;
  return extension;
};

export const getSetHeaderExtension = (length: number): [number, number, number] => {
  const outerHigh = high;
  const outerLow = low;
  high = 0;
  low = 0;
  extendSet(length);
  const extension: [number, number, number] = [5, high, low];
  high = outerHigh;
  low = outerLow;
  return extension;
};

export const getFunctionHeaderExtension = (length: number): [number, number, number] => {
  const outerHigh = high;
  const outerLow = low;
  high = 0;
  low = 0;
  extendFunction(length);
  const extension: [number, number, number] = [5, high, low];
  high = outerHigh;
  low = outerLow;
  return extension;
};

export const extendZeros = (
  startHigh: number,
  startLow: number,
  length: number,
): [number, number] => {
  if (length >= 8) {
    const outerHigh = high;
    const outerLow = low;
    high = startHigh;
    low = startLow;
    shiftHighLowByBytes(length);
    const result: [number, number] = [high, low];
    high = outerHigh;
    low = outerLow;
    return result;
  }
  let h = startHigh;
  let l = startLow;
  let remaining = length;
  for (; remaining >= 4; remaining -= 4) {
    const first = l & 0xff;
    const second = (l >>> 8) & 0xff;
    const third = (l >>> 16) & 0xff;
    const fourth = l >>> 24;
    l = h ^ SLICE_LOW_3[first] ^ SLICE_LOW_2[second] ^ SLICE_LOW_1[third] ^ SLICE_LOW_0[fourth];
    h = SLICE_HIGH_3[first] ^ SLICE_HIGH_2[second] ^ SLICE_HIGH_1[third] ^ SLICE_HIGH_0[fourth];
  }
  for (; remaining > 0; remaining--) {
    const index = l & 0xff;
    l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[index];
    h = (h >>> 8) ^ SLICE_HIGH_0[index];
  }
  return [h, l];
};

export const combineExtensions = (
  firstLen: number,
  firstHigh: number,
  firstLow: number,
  secondLen: number,
  secondHigh: number,
  secondLow: number,
): [number, number, number] => {
  const [h, l] = extendZeros(firstHigh, firstLow, secondLen);
  return [firstLen + secondLen, h ^ secondHigh, l ^ secondLow];
};

const getByteCode = (byte: string) =>
  withRule(
    `F.byte(${byte});`,
    `m = (${byte} ^ l) & 255; l = ((l >>> 8) | (h << 24)) ^ S[m]; h = (h >>> 8) ^ S[1024 | m];`,
  );
const getWordCode = (word: string) =>
  withRule(
    `F.word(${word});`,
    `m = l ^ ${word}; l = h ^ S[768 | (m & 255)] ^ S[512 | ((m >>> 8) & 255)] ^ S[256 | ((m >>> 16) & 255)] ^ S[m >>> 24]; h = S[1792 | (m & 255)] ^ S[1536 | ((m >>> 8) & 255)] ^ S[1280 | ((m >>> 16) & 255)] ^ S[1024 | (m >>> 24)];`,
  );

const getZeroRunCode = (read: (index: string) => string) =>
  `m = l; g = h; l = ${read("0 | (m & 255)")} ^ ${read("256 | ((m >>> 8) & 255)")} ^ ${read("512 | ((m >>> 16) & 255)")} ^ ${read("768 | (m >>> 24)")} ^ ${read("1024 | (g & 255)")} ^ ${read("1280 | ((g >>> 8) & 255)")} ^ ${read("1536 | ((g >>> 16) & 255)")} ^ ${read("1792 | (g >>> 24)")}; h = ${read("2048 | (m & 255)")} ^ ${read("2304 | ((m >>> 8) & 255)")} ^ ${read("2560 | ((m >>> 16) & 255)")} ^ ${read("2816 | (m >>> 24)")} ^ ${read("3072 | (g & 255)")} ^ ${read("3328 | ((g >>> 8) & 255)")} ^ ${read("3584 | ((g >>> 16) & 255)")} ^ ${read("3840 | (g >>> 24)")};`;
const SHARED_RUN_CODE = withRule(
  "F.run(z);",
  getZeroRunCode((index) => `Z[z | ${index}]`),
);
const getZeroBytesCode = (length: string) =>
  `{ let r = ${length}; if (r === 5) { ${getFixedZeroBytesCode(5)} } else { for (; r >= 4; r -= 4) { ${getWordCode("0")} } for (; r > 0; r--) { ${getByteCode("0")} } } }`;

const getFixedZeroBytesCode = (length: number) => {
  const parts: string[] = [];
  let remaining = length;
  for (; remaining >= 4; remaining -= 4) parts.push(getWordCode("0"));
  for (; remaining > 0; remaining--) parts.push(getByteCode("0"));
  return parts.join(" ");
};

const TABLE_ENTRY = /^(\w+)\[(.+) \+ 1\]$/u;

const withScalarRule = (scalarHigh: string, scalarLow: string, zeros: string) => {
  const code = `${zeros} h ^= ${scalarHigh}; l ^= ${scalarLow};`;
  const entry = TABLE_ENTRY.exec(scalarHigh);
  return entry !== null && scalarLow === `${entry[1]}[${entry[2]} + 2]`
    ? withRule(`F.scalar(${entry[1]}, ${entry[2]});`, code)
    : code;
};

export const FINGERPRINT_CODE = {
  integer: (value: string) => `${getByteCode(String(INT_VALUE))} ${getWordCode(value)}`,
  boolean: (value: string) =>
    `${getByteCode(String(BOOL_VALUE))} ${getByteCode(`(${value} ? 116 : 102)`)}`,
  set: (length: string) => `${getByteCode(String(SET_ENUM_VALUE))} ${getWordCode(length)}`,
  function: (length: string) => `${getByteCode(String(FCN_RCD_VALUE))} ${getWordCode(length)}`,
  scalar: (length: string, scalarHigh: string, scalarLow: string) =>
    withScalarRule(scalarHigh, scalarLow, getZeroBytesCode(length)),
  scalarFixed: (length: number, scalarHigh: string, scalarLow: string) =>
    withScalarRule(scalarHigh, scalarLow, getFixedZeroBytesCode(length)),
  scalarRun: (start: string, scalarHigh: string, scalarLow: string) =>
    withScalarRule(scalarHigh, scalarLow, `{ const z = ${start}; ${SHARED_RUN_CODE} }`),
  scalarLookupRun: (length: string, scalarHigh: string, scalarLow: string) =>
    withScalarRule(scalarHigh, scalarLow, `{ const z = Q[${length}]; ${SHARED_RUN_CODE} }`),
  scalarLookup: (length: string, scalarHigh: string, scalarLow: string) =>
    withScalarRule(
      scalarHigh,
      scalarLow,
      `{ const z = Q[${length}]; if (z >= 0) { ${SHARED_RUN_CODE} } else ${getZeroBytesCode(length)} }`,
    ),
  scalarMaybeRun: (
    words: string,
    start: string,
    length: string,
    scalarHigh: string,
    scalarLow: string,
  ) =>
    `{ const z = ${start}; if (z >= 0) { ${getZeroRunCode((index) => `${words}[z | ${index}]`)} } else ${getZeroBytesCode(length)} } h ^= ${scalarHigh}; l ^= ${scalarLow};`,
};

const fillZeroRunTables = (tables: Int32Array[], firstLength: number, lastLength: number) => {
  const sliceLow = new Int32Array(SLICE_LOW_0);
  const sliceHigh = new Int32Array(SLICE_HIGH_0);
  for (let length = 1; length <= lastLength; length++) {
    if (length > 1) extendSlice(sliceLow, sliceHigh, sliceLow, sliceHigh);
    const end = Math.min(length + 7, lastLength);
    for (let run = Math.max(length, firstLength); run <= end; run++) {
      const table = tables[run - firstLength];
      if (table.length === 0) continue;
      const offset = (run - length) * 256;
      table.set(sliceLow, offset);
      table.set(sliceHigh, 2048 + offset);
    }
  }
};

export const getZeroRunTable = (length: number): Int32Array => {
  const table = new Int32Array(4096);
  fillZeroRunTables([table], length, length);
  return table;
};

const RUN_TABLE_SIZE = 4096;

export const getZeroRunTables = (runs: ReadonlyMap<number, number>, longest: number) => {
  const empty = new Int32Array(0);
  const tables = Array.from({ length: longest + 1 }, () => empty);
  const zeroRuns = new Int32Array(runs.size * RUN_TABLE_SIZE);
  const zeroRunStarts = new Int32Array(longest + 1).fill(-1);
  let lastLength = 0;
  for (const [length, start] of runs) {
    tables[length] = zeroRuns.subarray(start, start + RUN_TABLE_SIZE);
    zeroRunStarts[length] = start;
    if (length > lastLength) lastLength = length;
  }
  if (lastLength > 0) fillZeroRunTables(tables, 0, lastLength);
  return { zeroRuns, zeroRunStarts };
};

export const getZeroRunTableBatch = (lengths: readonly number[]): Map<number, Int32Array> => {
  const result = new Map<number, Int32Array>();
  let maxLength = 0;
  for (let index = 0; index < lengths.length; index++) {
    const length = lengths[index];
    if (length >= 8 && length > maxLength) maxLength = length;
  }
  if (maxLength < 8) return result;
  const lows = [SLICE_LOW_0];
  const highs = [SLICE_HIGH_0];
  while (lows.length < maxLength) {
    const previousLow = lows[lows.length - 1];
    const previousHigh = highs[highs.length - 1];
    const innerLow = new Int32Array(256);
    const innerHigh = new Int32Array(256);
    for (let byte = 0; byte < 256; byte++) {
      const index = previousLow[byte] & 0xff;
      innerLow[byte] =
        ((previousLow[byte] >>> 8) | (previousHigh[byte] << 24)) ^ SLICE_LOW_0[index];
      innerHigh[byte] = (previousHigh[byte] >>> 8) ^ SLICE_HIGH_0[index];
    }
    lows.push(innerLow);
    highs.push(innerHigh);
  }
  for (let index = 0; index < lengths.length; index++) {
    const length = lengths[index];
    if (length < 8 || result.has(length)) continue;
    const table = new Int32Array(4096);
    for (let position = 0; position < 8; position++) {
      table.set(lows[length - 1 - position], position * 256);
      table.set(highs[length - 1 - position], 2048 + position * 256);
    }
    result.set(length, table);
  }
  return result;
};

export const getFingerprintTables = () => {
  const slices = new Int32Array(2048);
  const tables = [
    SLICE_LOW_0,
    SLICE_LOW_1,
    SLICE_LOW_2,
    SLICE_LOW_3,
    SLICE_HIGH_0,
    SLICE_HIGH_1,
    SLICE_HIGH_2,
    SLICE_HIGH_3,
  ];
  for (let index = 0; index < tables.length; index++) slices.set(tables[index], index * 256);
  return {
    slices,
    initialHigh: SLICE_HIGH_0[POLYNOMIAL_BYTE],
    initialLow: SLICE_LOW_0[POLYNOMIAL_BYTE],
  };
};

export const extendFingerprint = (state: Int32Array, value: Value) => {
  syncFingerprintCache();
  const outerHigh = high;
  const outerLow = low;
  low = state[0];
  high = state[1];
  extendValue(value);
  state[0] = low;
  state[1] = high;
  high = outerHigh;
  low = outerLow;
};

const extendSet = (length: number) => {
  extendByte(SET_ENUM_VALUE);
  extendInt(length);
};

const extendFunction = (length: number) => {
  extendByte(FCN_RCD_VALUE);
  extendInt(length);
};

const toFingerprintedSet = (value: ObjectValue) => {
  if (value.kind === "InfiniteSet" || value.kind === "SequenceSet") {
    throw createUnfingerprintableError(value);
  }
  return convertAndCacheSet(value);
};

interface FpSlotPlan {
  readonly located: Int32Array;
  readonly count: number;
  // Flat 5-int stride per entry: [edgeOffset, isObjRef, oldInt, tailBytes, lastTarget]
  readonly data: Int32Array;
  lastEpoch: number;
  lastHigh: number;
  lastLow: number;
}

const areSameLocatedArr = (left: Int32Array, right: Int32Array): boolean => {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

const fpSlotPlanCache = new WeakMap<FunctionValue, FpSlotPlan | null>();

const getNormalizedByteLen = (value: Value): number => {
  if (typeof value === "number") return 5;
  if (typeof value === "string") return 5 + value.length;
  if (typeof value === "boolean") return 2;
  if (isModelValue(value)) return 5;
  if (value.kind === "Function") {
    if ((value.flags & VALUE_UNSORTED) !== 0) return -1;
    if ((value.flags & VALUE_TEXT_UNITS) !== 0 && value instanceof TextUnits) {
      return 5 + value.text.length * 10;
    }
    if (isCanonicalPage(value)) return -1;
    const cached = getCacheOffset(value.fpCache);
    if (cached > 0) {
      const ep = cacheSlab[cached];
      if (ep === -polyEpoch || ep === modelEpoch) return cacheSlab[cached + 1];
    }
    const domain = value.domain;
    const range = value.range;
    let total = 5;
    for (let i = 0; i < domain.length; i++) {
      const dk = getNormalizedByteLen(domain[i]);
      if (dk < 0) return -1;
      const dv = getNormalizedByteLen(range[i]);
      if (dv < 0) return -1;
      total += dk + dv;
    }
    return total;
  }
  if (value.kind === "Interval") {
    return 5 + getIntervalSize(value.low, value.high) * 5;
  }
  if (value.kind === "Set") {
    const cached = getCacheOffset(value.fpCache);
    if (cached > 0) {
      const ep = cacheSlab[cached];
      if (ep === -polyEpoch || ep === modelEpoch) return cacheSlab[cached + 1];
    }
    const elements = value.elements;
    let total = 5;
    for (let i = 0; i < elements.length; i++) {
      const el = getNormalizedByteLen(elements[i]);
      if (el < 0) return -1;
      total += el;
    }
    return total;
  }
  return -1;
};

const PLAN_WALK_HOLDERS: (FunctionValue | undefined)[] = [];
const PLAN_WALK_STEPS = new Int32Array(64);
const PLAN_WALK_LAST_POS = new Int32Array(64);
const PLAN_WALK_BYTE_POS = new Int32Array(64);
const PLAN_WALK_BASE_POS = new Int32Array(64);

const buildFpSlotPlan = (
  src: FunctionValue,
  srcByteLen: number,
  located: Int32Array,
): FpSlotPlan | null => {
  let entryCount = 0;
  for (let offset = 0; offset < located.length; offset += 2 + located[offset + 1]) {
    entryCount++;
  }
  if (entryCount === 0) return null;
  if ((src.flags & VALUE_UNSORTED) !== 0 || isCanonicalPage(src) || src instanceof TextUnits) {
    return null;
  }
  const data = new Int32Array(entryCount * 5);
  let outIdx = 0;
  PLAN_WALK_HOLDERS[0] = src;
  PLAN_WALK_LAST_POS[0] = 0;
  PLAN_WALK_BYTE_POS[0] = 5;
  PLAN_WALK_BASE_POS[0] = 5;
  let open = 0;
  let maxOpen = 0;
  const clearWalk = () => {
    for (let i = 0; i <= maxOpen; i++) PLAN_WALK_HOLDERS[i] = undefined;
  };
  for (let offset = 0; offset < located.length; offset += 2 + located[offset + 1]) {
    const edgeOff = located[offset];
    const stepCount = located[offset + 1];
    if (stepCount <= 0 || stepCount >= 64) {
      clearWalk();
      return null;
    }
    const depth = stepCount - 1;
    let common = 0;
    while (
      common < open &&
      common < depth &&
      PLAN_WALK_STEPS[common] === located[offset + 2 + common]
    ) {
      common++;
    }
    open = common;
    let holder = PLAN_WALK_HOLDERS[open]!;
    let bytePos = PLAN_WALK_BYTE_POS[open];
    let lastPos = PLAN_WALK_LAST_POS[open];
    for (let level = open; level <= depth; level++) {
      const step = located[offset + 2 + level];
      const pos = step >> 1;
      const domain = holder.domain;
      const range = holder.range;
      if (pos < 0 || pos >= domain.length) {
        clearWalk();
        return null;
      }
      if (pos < lastPos) {
        lastPos = 0;
        bytePos = PLAN_WALK_BASE_POS[level];
      }
      for (let j = lastPos; j < pos; j++) {
        const dk = getNormalizedByteLen(domain[j]);
        if (dk < 0) {
          clearWalk();
          return null;
        }
        const dv = getNormalizedByteLen(range[j]);
        if (dv < 0) {
          clearWalk();
          return null;
        }
        bytePos += dk + dv;
      }
      PLAN_WALK_LAST_POS[level] = pos;
      PLAN_WALK_BYTE_POS[level] = bytePos;
      const keyLen = getNormalizedByteLen(domain[pos]);
      if (keyLen < 0) {
        clearWalk();
        return null;
      }
      const childStart = bytePos + keyLen;
      const child = range[pos];
      if (level < depth) {
        if (
          typeof child !== "object" ||
          child.kind !== "Function" ||
          (child.flags & VALUE_UNSORTED) !== 0 ||
          isCanonicalPage(child) ||
          child instanceof TextUnits
        ) {
          clearWalk();
          return null;
        }
        PLAN_WALK_STEPS[level] = step;
        const next = level + 1;
        PLAN_WALK_HOLDERS[next] = child;
        PLAN_WALK_LAST_POS[next] = 0;
        PLAN_WALK_BYTE_POS[next] = childStart + 5;
        PLAN_WALK_BASE_POS[next] = childStart + 5;
        if (next > maxOpen) maxOpen = next;
        open = next;
        holder = child;
        lastPos = 0;
        bytePos = childStart + 5;
      } else if (typeof child === "number") {
        const tail = srcByteLen - (childStart + 5);
        if (tail < 0) {
          clearWalk();
          return null;
        }
        const base = outIdx * 5;
        data[base] = edgeOff;
        data[base + 1] = 0;
        data[base + 2] = child;
        data[base + 3] = tail;
        outIdx++;
      } else if (
        typeof child === "object" &&
        child.kind === "Function" &&
        (child.flags & VALUE_UNSORTED) === 0 &&
        child.functionClass === "record" &&
        child.domain.length === 2
      ) {
        const idPos = child.domain[0] === "id" ? 0 : child.domain[1] === "id" ? 1 : -1;
        if (idPos === -1) {
          clearWalk();
          return null;
        }
        const idVal = child.range[idPos];
        if (typeof idVal !== "number") {
          clearWalk();
          return null;
        }
        let idBytePos = childStart + 5;
        if (idPos === 1) {
          const dk0 = getNormalizedByteLen(child.domain[0]);
          if (dk0 < 0) {
            clearWalk();
            return null;
          }
          const dv0 = getNormalizedByteLen(child.range[0]);
          if (dv0 < 0) {
            clearWalk();
            return null;
          }
          idBytePos += dk0 + dv0;
        }
        idBytePos += 7; // STRING_VALUE (1) + Int32(2) (4) + "id" (2)
        const tail = srcByteLen - (idBytePos + 5);
        if (tail < 0) {
          clearWalk();
          return null;
        }
        const base = outIdx * 5;
        data[base] = edgeOff;
        data[base + 1] = 1;
        data[base + 2] = idVal;
        data[base + 3] = tail;
        outIdx++;
      } else {
        clearWalk();
        return null;
      }
    }
  }
  clearWalk();
  for (let i = 0; i < outIdx; i++) {
    const ti = data[i * 5 + 3];
    for (let j = i + 1; j < outIdx; j++) {
      if (data[j * 5 + 3] === ti) return null;
    }
  }
  return {
    located,
    count: outIdx,
    data,
    lastEpoch: 0,
    lastHigh: 0,
    lastLow: 0,
  };
};

const getSmallKeyShiftTable = (len: number): Int32Array => {
  if (len < 8) return getSmallRemTable(len);
  let tbl = smallKeyShiftTables[len];
  if (tbl === undefined) {
    tbl = buildExactShiftTable(len);
    smallKeyShiftTables[len] = tbl;
  }
  return tbl;
};

const getShapeFpPlan = (shape: number, domain: Value[]): ShapeFpPlan => {
  const existing = shapeFpPlans[shape];
  if (existing !== undefined) return existing;
  const savedH = high;
  const savedL = low;
  const count = domain.length;
  high = 0;
  low = 0;
  extendFunction(count);
  const headerLen = 5 + extendStringScalar(domain[0] as string);
  const headerHi = high;
  const headerLo = low;
  const headerTable = headerLen <= 32 ? getSmallKeyShiftTable(headerLen) : undefined;
  const keyLens = new Int32Array(count);
  const keyHis = new Int32Array(count);
  const keyLos = new Int32Array(count);
  const keyTables: (Int32Array | undefined)[] = Array.from({ length: count });
  for (let i = 1; i < count; i++) {
    high = 0;
    low = 0;
    const kLen = extendStringScalar(domain[i] as string);
    keyLens[i] = kLen;
    keyHis[i] = high;
    keyLos[i] = low;
    keyTables[i] = kLen <= 32 ? getSmallKeyShiftTable(kLen) : undefined;
  }
  high = savedH;
  low = savedL;
  const plan: ShapeFpPlan = {
    headerLen,
    headerHi,
    headerLo,
    headerTable,
    keyLens,
    keyHis,
    keyLos,
    keyTables,
  };
  shapeFpPlans[shape] = plan;
  return plan;
};

const extendFunctionAlwaysCached = (functionValue: FunctionValue): number => {
  const cached = getCacheOffset(functionValue.fpCache);
  if (cached > 0) {
    const ep = cacheSlab[cached];
    if (ep === -polyEpoch || ep === modelEpoch) {
      if (ep > 0) hasModelValue = true;
      const byteLen = cacheSlab[cached + 1];
      shiftHighLowByBytes(byteLen);
      high ^= cacheSlab[cached + 2];
      low ^= cacheSlab[cached + 3];
      return byteLen;
    }
  }
  const domain = functionValue.domain;
  const count = domain.length;
  if (count === 0) {
    extendFunction(0);
    return 5;
  }
  const outerHigh = high;
  const outerLow = low;
  const outerHasModel = hasModelValue;
  const range = functionValue.range;
  const shape = functionValue.shape;
  let byteLen: number;
  if (shape > 0) {
    const plan = shapeFpPlans[shape] ?? getShapeFpPlan(shape, domain);
    high = plan.headerHi;
    low = plan.headerLo;
    hasModelValue = false;
    byteLen = plan.headerLen;
    const rv0 = range[0];
    byteLen +=
      typeof rv0 !== "object" || rv0.kind === "ModelValue" ? extendScalar(rv0) : extendValue(rv0);
    const keyLens = plan.keyLens;
    const keyHis = plan.keyHis;
    const keyLos = plan.keyLos;
    const keyTables = plan.keyTables;
    for (let index = 1; index < count; index++) {
      const kt = keyTables[index];
      if (kt !== undefined) shiftByInterleavedTable(kt);
      else shiftHighLowByBytes(keyLens[index]);
      high ^= keyHis[index];
      low ^= keyLos[index];
      byteLen += keyLens[index];
      const rv = range[index];
      byteLen +=
        typeof rv !== "object" || rv.kind === "ModelValue" ? extendScalar(rv) : extendValue(rv);
    }
  } else {
    high = 0;
    low = 0;
    hasModelValue = false;
    extendFunction(count);
    byteLen = 5;
    for (let index = 0; index < count; index++) {
      const dk = domain[index];
      byteLen +=
        typeof dk !== "object" || dk.kind === "ModelValue" ? extendScalar(dk) : extendValue(dk);
      const rv = range[index];
      byteLen +=
        typeof rv !== "object" || rv.kind === "ModelValue" ? extendScalar(rv) : extendValue(rv);
    }
  }
  const subHigh = high;
  const subLow = low;
  const subHasModel = hasModelValue;
  hasModelValue = outerHasModel || subHasModel;
  storeCachedExtension(functionValue, byteLen, subHigh, subLow, subHasModel);
  high = outerHigh;
  low = outerLow;
  shiftHighLowByBytes(byteLen);
  high ^= subHigh;
  low ^= subLow;
  return byteLen;
};

const extendTextUnits = (functionValue: TextUnits): number => {
  const text = functionValue.text;
  const count = text.length;
  if (count === 0) {
    extendFunction(0);
    return 5;
  }
  if (count >= 4) {
    const cached = getCacheOffset(functionValue.fpCache);
    if (cached > 0 && cacheSlab[cached] === -polyEpoch) {
      const byteLen = cacheSlab[cached + 1];
      shiftHighLowByBytes(byteLen);
      high ^= cacheSlab[cached + 2];
      low ^= cacheSlab[cached + 3];
      return byteLen;
    }
    const outerHigh = high;
    const outerLow = low;
    let l = SLICE_LOW_0[FCN_RCD_VALUE];
    let h = SLICE_HIGH_0[FCN_RCD_VALUE];
    {
      const m = l ^ count;
      l =
        h ^
        SLICE_LOW_3[m & 0xff] ^
        SLICE_LOW_2[(m >>> 8) & 0xff] ^
        SLICE_LOW_1[(m >>> 16) & 0xff] ^
        SLICE_LOW_0[m >>> 24];
      h =
        SLICE_HIGH_3[m & 0xff] ^
        SLICE_HIGH_2[(m >>> 8) & 0xff] ^
        SLICE_HIGH_1[(m >>> 16) & 0xff] ^
        SLICE_HIGH_0[m >>> 24];
    }
    for (let index = 0; index < count; index++) {
      let idx = (INT_VALUE ^ l) & 0xff;
      l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
      h = (h >>> 8) ^ SLICE_HIGH_0[idx];
      let m = l ^ (index + 1);
      l =
        h ^
        SLICE_LOW_3[m & 0xff] ^
        SLICE_LOW_2[(m >>> 8) & 0xff] ^
        SLICE_LOW_1[(m >>> 16) & 0xff] ^
        SLICE_LOW_0[m >>> 24];
      h =
        SLICE_HIGH_3[m & 0xff] ^
        SLICE_HIGH_2[(m >>> 8) & 0xff] ^
        SLICE_HIGH_1[(m >>> 16) & 0xff] ^
        SLICE_HIGH_0[m >>> 24];
      idx = (INT_VALUE ^ l) & 0xff;
      l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
      h = (h >>> 8) ^ SLICE_HIGH_0[idx];
      m = l ^ text.charCodeAt(index);
      l =
        h ^
        SLICE_LOW_3[m & 0xff] ^
        SLICE_LOW_2[(m >>> 8) & 0xff] ^
        SLICE_LOW_1[(m >>> 16) & 0xff] ^
        SLICE_LOW_0[m >>> 24];
      h =
        SLICE_HIGH_3[m & 0xff] ^
        SLICE_HIGH_2[(m >>> 8) & 0xff] ^
        SLICE_HIGH_1[(m >>> 16) & 0xff] ^
        SLICE_HIGH_0[m >>> 24];
    }
    const byteLen = 5 + count * 10;
    const subHigh = h;
    const subLow = l;
    storeCachedExtension(functionValue, byteLen, subHigh, subLow, IS_NOT_MODEL_DEPENDENT);
    high = outerHigh;
    low = outerLow;
    shiftHighLowByBytes(byteLen);
    high ^= subHigh;
    low ^= subLow;
    return byteLen;
  }
  let l = low;
  let h = high;
  {
    const idx = (FCN_RCD_VALUE ^ l) & 0xff;
    l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
    h = (h >>> 8) ^ SLICE_HIGH_0[idx];
    const m = l ^ count;
    l =
      h ^
      SLICE_LOW_3[m & 0xff] ^
      SLICE_LOW_2[(m >>> 8) & 0xff] ^
      SLICE_LOW_1[(m >>> 16) & 0xff] ^
      SLICE_LOW_0[m >>> 24];
    h =
      SLICE_HIGH_3[m & 0xff] ^
      SLICE_HIGH_2[(m >>> 8) & 0xff] ^
      SLICE_HIGH_1[(m >>> 16) & 0xff] ^
      SLICE_HIGH_0[m >>> 24];
  }
  for (let index = 0; index < count; index++) {
    let idx = (INT_VALUE ^ l) & 0xff;
    l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
    h = (h >>> 8) ^ SLICE_HIGH_0[idx];
    let m = l ^ (index + 1);
    l =
      h ^
      SLICE_LOW_3[m & 0xff] ^
      SLICE_LOW_2[(m >>> 8) & 0xff] ^
      SLICE_LOW_1[(m >>> 16) & 0xff] ^
      SLICE_LOW_0[m >>> 24];
    h =
      SLICE_HIGH_3[m & 0xff] ^
      SLICE_HIGH_2[(m >>> 8) & 0xff] ^
      SLICE_HIGH_1[(m >>> 16) & 0xff] ^
      SLICE_HIGH_0[m >>> 24];
    idx = (INT_VALUE ^ l) & 0xff;
    l = ((l >>> 8) | (h << 24)) ^ SLICE_LOW_0[idx];
    h = (h >>> 8) ^ SLICE_HIGH_0[idx];
    m = l ^ text.charCodeAt(index);
    l =
      h ^
      SLICE_LOW_3[m & 0xff] ^
      SLICE_LOW_2[(m >>> 8) & 0xff] ^
      SLICE_LOW_1[(m >>> 16) & 0xff] ^
      SLICE_LOW_0[m >>> 24];
    h =
      SLICE_HIGH_3[m & 0xff] ^
      SLICE_HIGH_2[(m >>> 8) & 0xff] ^
      SLICE_HIGH_1[(m >>> 16) & 0xff] ^
      SLICE_HIGH_0[m >>> 24];
  }
  low = l;
  high = h;
  return 5 + count * 10;
};

const extendCanonicalPage = (functionValue: CanonicalPage): number => {
  const cached = getCacheOffset(functionValue.fpCache);
  if (cached > 0) {
    const ep = cacheSlab[cached];
    if (ep === -polyEpoch || ep === modelEpoch) {
      if (ep > 0) hasModelValue = true;
      const byteLen = cacheSlab[cached + 1];
      shiftHighLowByBytes(byteLen);
      high ^= cacheSlab[cached + 2];
      low ^= cacheSlab[cached + 3];
      return byteLen;
    }
  }
  const pageHash = functionValue.hash;
  if (pageHash !== 0 && pageHash !== -1) {
    const pIdx = pageHash & PAGE_HASH_MASK;
    if (pageHashKeys[pIdx] === pageHash) {
      const prevPage = pageHashVals[pIdx];
      if (prevPage !== undefined) {
        const prevOff = getCacheOffset(prevPage.fpCache);
        if (prevOff > 0) {
          const ep = cacheSlab[prevOff];
          if (
            (ep === -polyEpoch || ep === modelEpoch) &&
            isSameFingerprintValue(functionValue, prevPage)
          ) {
            if (ep > 0) hasModelValue = true;
            functionValue.fpCache = prevPage.fpCache;
            const byteLen = cacheSlab[prevOff + 1];
            shiftHighLowByBytes(byteLen);
            high ^= cacheSlab[prevOff + 2];
            low ^= cacheSlab[prevOff + 3];
            return byteLen;
          }
        }
      }
    }
  }
  const outerHigh = high;
  const outerLow = low;
  const outerHasModel = hasModelValue;
  high = 0;
  low = 0;
  hasModelValue = false;
  const recordCount = functionValue.records.length;
  const hashes = functionValue.hashes;
  const locations = functionValue.locations;
  const sources = functionValue.sources;
  const edges = functionValue.edges;
  const pageRecords = functionValue.records;
  const writtenSlots = functionValue.writtenSlots;
  extendFunction(recordCount);
  let byteLen = 5;
  for (let slot = 0; slot < recordCount; slot++) {
    {
      const idx = (INT_VALUE ^ low) & 0xff;
      const l1 = ((low >>> 8) | (high << 24)) ^ SLICE_LOW_0[idx];
      const h1 = (high >>> 8) ^ SLICE_HIGH_0[idx];
      const mixed = l1 ^ (slot + 1);
      low =
        h1 ^
        SLICE_LOW_3[mixed & 0xff] ^
        SLICE_LOW_2[(mixed >>> 8) & 0xff] ^
        SLICE_LOW_1[(mixed >>> 16) & 0xff] ^
        SLICE_LOW_0[mixed >>> 24];
      high =
        SLICE_HIGH_3[mixed & 0xff] ^
        SLICE_HIGH_2[(mixed >>> 8) & 0xff] ^
        SLICE_HIGH_1[(mixed >>> 16) & 0xff] ^
        SLICE_HIGH_0[mixed >>> 24];
    }
    byteLen += 5;
    const written =
      writtenSlots !== undefined && ((writtenSlots[slot >>> 5] >>> (slot & 31)) & 1) !== 0;
    if (!written) {
      const loc = locations[slot];
      if (loc === undefined) {
        const src = sources[slot];
        if (
          typeof src === "object" &&
          src.kind === "Function" &&
          (src.flags & VALUE_UNSORTED) === 0
        ) {
          if (src.writtenKeys !== undefined) src.writtenKeys = undefined;
          const srcOff = getCacheOffset(src.fpCache);
          if (srcOff > 0) {
            const ep = cacheSlab[srcOff];
            if (ep === -polyEpoch || ep === modelEpoch) {
              if (ep > 0) hasModelValue = true;
              const sLen = cacheSlab[srcOff + 1];
              shiftHighLowByBytes(sLen);
              high ^= cacheSlab[srcOff + 2];
              low ^= cacheSlab[srcOff + 3];
              byteLen += sLen;
              continue;
            }
          }
          const slotHash = hashes[slot];
          if (slotHash !== 0 && slotHash !== -1) {
            const sIdx = slotHash & SLOT_HASH_MASK;
            if (slotHashKeys[sIdx] === slotHash) {
              const prevSlot = slotHashVals[sIdx];
              if (prevSlot !== undefined) {
                const prevOff = getCacheOffset(prevSlot.fpCache);
                if (prevOff > 0) {
                  const ep = cacheSlab[prevOff];
                  if (
                    (ep === -polyEpoch || ep === modelEpoch) &&
                    isSameFingerprintValue(src, prevSlot)
                  ) {
                    if (ep > 0) hasModelValue = true;
                    src.fpCache = prevSlot.fpCache;
                    const sLen = cacheSlab[prevOff + 1];
                    shiftHighLowByBytes(sLen);
                    high ^= cacheSlab[prevOff + 2];
                    low ^= cacheSlab[prevOff + 3];
                    byteLen += sLen;
                    continue;
                  }
                }
              }
            }
          }
          const sLen = extendFunctionAlwaysCached(src);
          byteLen += sLen;
          if (slotHash !== 0 && slotHash !== -1 && src.fpCache > 0) {
            const sIdx = slotHash & SLOT_HASH_MASK;
            slotHashKeys[sIdx] = slotHash;
            slotHashVals[sIdx] = src;
          }
          continue;
        }
      } else {
        const existingRec = pageRecords[slot];
        if (
          existingRec !== undefined &&
          typeof existingRec === "object" &&
          existingRec.kind === "Function" &&
          (existingRec.flags & VALUE_UNSORTED) === 0
        ) {
          const cachedSlot = getCacheOffset(existingRec.fpCache);
          if (cachedSlot > 0) {
            const ep = cacheSlab[cachedSlot];
            if (ep === -polyEpoch || ep === modelEpoch) {
              if (ep > 0) hasModelValue = true;
              const sLen = cacheSlab[cachedSlot + 1];
              shiftHighLowByBytes(sLen);
              high ^= cacheSlab[cachedSlot + 2];
              low ^= cacheSlab[cachedSlot + 3];
              byteLen += sLen;
              continue;
            }
          }
        }
        const src = sources[slot];
        if (
          typeof src === "object" &&
          src.kind === "Function" &&
          (src.flags & VALUE_UNSORTED) === 0 &&
          !isCanonicalPage(src) &&
          !(src instanceof TextUnits)
        ) {
          if (src.writtenKeys !== undefined) src.writtenKeys = undefined;
          let srcOff = getCacheOffset(src.fpCache);
          let srcEp = srcOff > 0 ? cacheSlab[srcOff] : 0;
          if (srcEp !== -polyEpoch && srcEp !== modelEpoch) {
            const savedH = high;
            const savedL = low;
            const savedM: boolean = hasModelValue;
            high = 0;
            low = 0;
            hasModelValue = false;
            extendFunctionAlwaysCached(src);
            high = savedH;
            low = savedL;
            hasModelValue = savedM;
            srcOff = getCacheOffset(src.fpCache);
            srcEp = srcOff > 0 ? cacheSlab[srcOff] : 0;
          }
          if (srcEp === -polyEpoch || srcEp === modelEpoch) {
            const sLen = cacheSlab[srcOff + 1];
            let plan = fpSlotPlanCache.get(src);
            if (
              plan === undefined ||
              (plan !== null && plan.located !== loc && !areSameLocatedArr(plan.located, loc))
            ) {
              plan = buildFpSlotPlan(src, sLen, loc);
              fpSlotPlanCache.set(src, plan);
            }
            if (plan !== null) {
              const edgeStart = edges[EDGE_STARTS + slot];
              const planEnd = plan.count * 5;
              const data = plan.data;
              if (plan.lastEpoch !== srcEp) {
                plan.lastEpoch = srcEp;
                plan.lastHigh = cacheSlab[srcOff + 2];
                plan.lastLow = cacheSlab[srcOff + 3];
                for (let base = 0; base < planEnd; base += 5) {
                  data[base + 4] = data[base + 1] === 1 ? data[base + 2] : -data[base + 2];
                }
              }
              let sHigh = plan.lastHigh;
              let sLow = plan.lastLow;
              let planValid = true;
              let mutated = false;
              for (let base = 0; base < planEnd; base += 5) {
                const target = edges[edgeStart + data[base]];
                const prevTarget = data[base + 4];
                if (target === prevTarget) continue;
                const wantObj = data[base + 1] === 1;
                if (target > 0 !== wantObj) {
                  planValid = false;
                  break;
                }
                const oldInt = wantObj ? prevTarget : -prevTarget;
                const newInt = wantObj ? target : -target;
                const diff = oldInt ^ newInt;
                let dl: number;
                let dh: number;
                if (diff >>> 16 === 0) {
                  const b0 = diff & 0xff;
                  const b1 = diff >>> 8;
                  dl = SLICE_LOW_3[b0] ^ SLICE_LOW_2[b1];
                  dh = SLICE_HIGH_3[b0] ^ SLICE_HIGH_2[b1];
                } else {
                  dl =
                    SLICE_LOW_3[diff & 0xff] ^
                    SLICE_LOW_2[(diff >>> 8) & 0xff] ^
                    SLICE_LOW_1[(diff >>> 16) & 0xff] ^
                    SLICE_LOW_0[diff >>> 24];
                  dh =
                    SLICE_HIGH_3[diff & 0xff] ^
                    SLICE_HIGH_2[(diff >>> 8) & 0xff] ^
                    SLICE_HIGH_1[(diff >>> 16) & 0xff] ^
                    SLICE_HIGH_0[diff >>> 24];
                }
                const dist = data[base + 3];
                if (dist > 0) {
                  let distTbl: Int32Array | undefined;
                  if (dist >= 8) {
                    const hSlot = Math.imul(dist, 2654435761) >>> 24;
                    if (hotShiftLens[hSlot] === dist) {
                      distTbl = hotShiftTables[hSlot];
                      if (distTbl === undefined) {
                        const hits = hotShiftHits[hSlot] + 1;
                        if (hits >= 24) {
                          distTbl = buildExactShiftTable(dist);
                          hotShiftTables[hSlot] = distTbl;
                          hotShiftHits[hSlot] = 128;
                        } else {
                          hotShiftHits[hSlot] = hits;
                        }
                      }
                    } else if (hotShiftTables[hSlot] === undefined) {
                      const remHits = hotShiftHits[hSlot];
                      if (remHits <= 1) {
                        hotShiftLens[hSlot] = dist;
                        hotShiftHits[hSlot] = 1;
                      } else {
                        hotShiftHits[hSlot] = remHits - 1;
                      }
                    }
                  }
                  if (distTbl !== undefined) {
                    const m = dl;
                    const g = dh;
                    const i0 = (m & 255) << 1;
                    const i1 = 512 | (((m >>> 8) & 255) << 1);
                    const i2 = 1024 | (((m >>> 16) & 255) << 1);
                    const i3 = 1536 | ((m >>> 24) << 1);
                    const i4 = 2048 | ((g & 255) << 1);
                    const i5 = 2560 | (((g >>> 8) & 255) << 1);
                    const i6 = 3072 | (((g >>> 16) & 255) << 1);
                    const i7 = 3584 | ((g >>> 24) << 1);
                    dl =
                      distTbl[i0] ^
                      distTbl[i1] ^
                      distTbl[i2] ^
                      distTbl[i3] ^
                      distTbl[i4] ^
                      distTbl[i5] ^
                      distTbl[i6] ^
                      distTbl[i7];
                    dh =
                      distTbl[i0 | 1] ^
                      distTbl[i1 | 1] ^
                      distTbl[i2 | 1] ^
                      distTbl[i3 | 1] ^
                      distTbl[i4 | 1] ^
                      distTbl[i5 | 1] ^
                      distTbl[i6 | 1] ^
                      distTbl[i7 | 1];
                  } else {
                    let rem = dist & 7;
                    if (rem >= 4) {
                      const b0 = dl & 0xff;
                      const b1 = (dl >>> 8) & 0xff;
                      const b2 = (dl >>> 16) & 0xff;
                      const b3 = dl >>> 24;
                      dl =
                        dh ^ SLICE_LOW_3[b0] ^ SLICE_LOW_2[b1] ^ SLICE_LOW_1[b2] ^ SLICE_LOW_0[b3];
                      dh =
                        SLICE_HIGH_3[b0] ^ SLICE_HIGH_2[b1] ^ SLICE_HIGH_1[b2] ^ SLICE_HIGH_0[b3];
                      rem -= 4;
                    }
                    if (rem === 1) {
                      const b0 = dl & 0xff;
                      dl = ((dl >>> 8) | (dh << 24)) ^ SLICE_LOW_0[b0];
                      dh = (dh >>> 8) ^ SLICE_HIGH_0[b0];
                    } else if (rem === 2) {
                      const b0 = dl & 0xff;
                      const b1 = (dl >>> 8) & 0xff;
                      dl = ((dl >>> 16) | (dh << 16)) ^ SLICE_LOW_1[b0] ^ SLICE_LOW_0[b1];
                      dh = (dh >>> 16) ^ SLICE_HIGH_1[b0] ^ SLICE_HIGH_0[b1];
                    } else if (rem === 3) {
                      const b0 = dl & 0xff;
                      const b1 = (dl >>> 8) & 0xff;
                      const b2 = (dl >>> 16) & 0xff;
                      dl =
                        ((dl >>> 24) | (dh << 8)) ^
                        SLICE_LOW_2[b0] ^
                        SLICE_LOW_1[b1] ^
                        SLICE_LOW_0[b2];
                      dh = (dh >>> 24) ^ SLICE_HIGH_2[b0] ^ SLICE_HIGH_1[b1] ^ SLICE_HIGH_0[b2];
                    }
                    let blocks = dist >>> 3;
                    for (let group = 0; blocks !== 0; blocks >>>= 2, group += 3) {
                      const digit = blocks & 3;
                      if (digit !== 0) {
                        const slot = group + digit - 1;
                        let table = zeroRadix4Tables[slot];
                        if (table === undefined) table = getZeroRadix4Table(slot);
                        const m = dl;
                        const g = dh;
                        const i0 = (m & 255) << 1;
                        const i1 = 512 | (((m >>> 8) & 255) << 1);
                        const i2 = 1024 | (((m >>> 16) & 255) << 1);
                        const i3 = 1536 | ((m >>> 24) << 1);
                        const i4 = 2048 | ((g & 255) << 1);
                        const i5 = 2560 | (((g >>> 8) & 255) << 1);
                        const i6 = 3072 | (((g >>> 16) & 255) << 1);
                        const i7 = 3584 | ((g >>> 24) << 1);
                        dl =
                          table[i0] ^
                          table[i1] ^
                          table[i2] ^
                          table[i3] ^
                          table[i4] ^
                          table[i5] ^
                          table[i6] ^
                          table[i7];
                        dh =
                          table[i0 | 1] ^
                          table[i1 | 1] ^
                          table[i2 | 1] ^
                          table[i3 | 1] ^
                          table[i4 | 1] ^
                          table[i5 | 1] ^
                          table[i6 | 1] ^
                          table[i7 | 1];
                      }
                    }
                  }
                }
                sHigh ^= dh;
                sLow ^= dl;
                data[base + 4] = target;
                mutated = true;
              }
              if (planValid) {
                if (mutated) {
                  plan.lastHigh = sHigh;
                  plan.lastLow = sLow;
                }
                const slotModelDep = srcEp > 0;
                if (slotModelDep) hasModelValue = true;
                if (
                  existingRec !== undefined &&
                  typeof existingRec === "object" &&
                  existingRec.kind === "Function" &&
                  (existingRec.flags & VALUE_UNSORTED) === 0
                ) {
                  storeCachedExtension(existingRec, sLen, sHigh, sLow, slotModelDep);
                }
                shiftHighLowByBytes(sLen);
                high ^= sHigh;
                low ^= sLow;
                byteLen += sLen;
                continue;
              }
              if (mutated) plan.lastEpoch = 0;
            }
          }
        }
      }
    }
    const record = getPageRecord(functionValue, slot);
    if (
      typeof record === "object" &&
      record.kind === "Function" &&
      (record.flags & VALUE_UNSORTED) === 0
    ) {
      if (record.writtenKeys !== undefined) record.writtenKeys = undefined;
      const cachedSlot = getCacheOffset(record.fpCache);
      if (cachedSlot > 0) {
        const ep = cacheSlab[cachedSlot];
        if (ep === -polyEpoch || ep === modelEpoch) {
          if (ep > 0) hasModelValue = true;
          const sLen = cacheSlab[cachedSlot + 1];
          shiftHighLowByBytes(sLen);
          high ^= cacheSlab[cachedSlot + 2];
          low ^= cacheSlab[cachedSlot + 3];
          byteLen += sLen;
          continue;
        }
      }
      const slotHash = written ? record.hash : hashes[slot];
      if (slotHash !== 0 && slotHash !== -1) {
        const sIdx = slotHash & SLOT_HASH_MASK;
        if (slotHashKeys[sIdx] === slotHash) {
          const prevSlot = slotHashVals[sIdx];
          if (prevSlot !== undefined) {
            const prevOff = getCacheOffset(prevSlot.fpCache);
            if (prevOff > 0) {
              const ep = cacheSlab[prevOff];
              if (
                (ep === -polyEpoch || ep === modelEpoch) &&
                isSameFingerprintValue(record, prevSlot)
              ) {
                if (ep > 0) hasModelValue = true;
                record.fpCache = prevSlot.fpCache;
                const sLen = cacheSlab[prevOff + 1];
                shiftHighLowByBytes(sLen);
                high ^= cacheSlab[prevOff + 2];
                low ^= cacheSlab[prevOff + 3];
                byteLen += sLen;
                continue;
              }
            }
          }
        }
      }
      const sLen = extendFunctionAlwaysCached(record);
      byteLen += sLen;
      if (slotHash !== 0 && slotHash !== -1 && record.fpCache > 0) {
        const sIdx = slotHash & SLOT_HASH_MASK;
        slotHashKeys[sIdx] = slotHash;
        slotHashVals[sIdx] = record;
      }
      continue;
    }
    byteLen += extendValue(record);
  }
  const subHigh = high;
  const subLow = low;
  const subHasModel = hasModelValue;
  hasModelValue = outerHasModel || subHasModel;
  storeCachedExtension(functionValue, byteLen, subHigh, subLow, subHasModel);
  if (pageHash !== 0 && pageHash !== -1) {
    const pIdx = pageHash & PAGE_HASH_MASK;
    pageHashKeys[pIdx] = pageHash;
    pageHashVals[pIdx] = functionValue;
  }
  high = outerHigh;
  low = outerLow;
  shiftHighLowByBytes(byteLen);
  high ^= subHigh;
  low ^= subLow;
  return byteLen;
};

// TLC's Value#fingerPrint normalizes the value in place, which sorts the fields of its records.
const extendValue = (value: Value): number => {
  if (typeof value !== "object" || value.kind === "ModelValue") return extendScalar(value);
  if (value.kind === "Function" || value.kind === "LazyFunction") {
    const functionValue = value.kind === "Function" ? value : toFiniteFunction(value);
    if (functionValue.writtenKeys !== undefined) functionValue.writtenKeys = undefined;
    const flags = functionValue.flags;
    if ((flags & VALUE_UNSORTED) === 0) {
      if ((flags & VALUE_TEXT_UNITS) !== 0) {
        return extendTextUnits(functionValue as TextUnits);
      }
      if ((flags & VALUE_PAGE) !== 0) {
        return extendCanonicalPage(functionValue as CanonicalPage);
      }
      const cached = getCacheOffset(functionValue.fpCache);
      if (cached > 0) {
        const ep = cacheSlab[cached];
        if (ep === -polyEpoch || ep === modelEpoch) {
          if (ep > 0) hasModelValue = true;
          const byteLen = cacheSlab[cached + 1];
          shiftHighLowByBytes(byteLen);
          high ^= cacheSlab[cached + 2];
          low ^= cacheSlab[cached + 3];
          return byteLen;
        }
      }
      const domain = functionValue.domain;
      const count = domain.length;
      if (count === 0) {
        extendFunction(0);
        return 5;
      }
      const range = functionValue.range;
      const shape = functionValue.shape;
      const isRecordShape = shape > 0;
      if (isRecordShape) {
        if (shape === cachedTypedFpShape) {
          const kind = range[0];
          const rv = range[1];
          if (kind === "string") {
            if (rv instanceof TextUnits) {
              shiftByInterleavedTable(shiftTable35!);
              high ^= typeStringPrefixHi;
              low ^= typeStringPrefixLo;
              return 35 + extendTextUnits(rv);
            }
            if (typeof rv === "object" && rv.kind === "Function" && rv.domain.length === 0) {
              if (rv.writtenKeys !== undefined) rv.writtenKeys = undefined;
              shiftByInterleavedTable(shiftTable40!);
              high ^= typeEmptyStringHi;
              low ^= typeEmptyStringLo;
              return 40;
            }
          } else if (kind === "number") {
            if (
              typeof rv === "object" &&
              rv.kind === "Function" &&
              (rv.flags & VALUE_UNSORTED) === 0
            ) {
              const rShape = rv.shape;
              if (
                rShape === cachedIntNumFpShape ||
                (cachedIntNumFpShape === 0 &&
                  rShape > 0 &&
                  rv.domain.length === 5 &&
                  rv.domain[0] === "i" &&
                  rv.domain[1] === "e" &&
                  rv.domain[2] === "m" &&
                  rv.domain[3] === "k" &&
                  rv.domain[4] === "neg" &&
                  ((cachedIntNumFpShape = rShape), true))
              ) {
                const nr = rv.range;
                const iv = nr[0];
                const mv = nr[2];
                const neg = nr[4];
                if (
                  nr[3] === "int" &&
                  nr[1] === 0 &&
                  typeof mv === "object" &&
                  mv.kind === "Function" &&
                  mv.domain.length === 0 &&
                  typeof neg === "boolean" &&
                  typeof iv === "number" &&
                  (iv | 0) === iv
                ) {
                  if (rv.writtenKeys !== undefined) rv.writtenKeys = undefined;
                  if (mv.writtenKeys !== undefined) mv.writtenKeys = undefined;
                  shiftByInterleavedTable(shiftTable97!);
                  if (!neg && (iv & 0xffff) === iv) {
                    high ^= typedIntNumZeroHi ^ INT_NUM_B0_HI[iv & 255] ^ INT_NUM_B1_HI[iv >>> 8];
                    low ^= typedIntNumZeroLo ^ INT_NUM_B0_LO[iv & 255] ^ INT_NUM_B1_LO[iv >>> 8];
                  } else {
                    const b0 = iv & 255;
                    const b1 = (iv >>> 8) & 255;
                    const b2 = (iv >>> 16) & 255;
                    const b3 = iv >>> 24;
                    high ^=
                      (neg ? typedIntNumNegZeroHi : typedIntNumZeroHi) ^
                      INT_NUM_B0_HI[b0] ^
                      INT_NUM_B1_HI[b1] ^
                      INT_NUM_B2_HI[b2] ^
                      INT_NUM_B3_HI[b3];
                    low ^=
                      (neg ? typedIntNumNegZeroLo : typedIntNumZeroLo) ^
                      INT_NUM_B0_LO[b0] ^
                      INT_NUM_B1_LO[b1] ^
                      INT_NUM_B2_LO[b2] ^
                      INT_NUM_B3_LO[b3];
                  }
                  return 97;
                }
              }
            }
          } else if (kind === "boolean") {
            if (typeof rv === "boolean") {
              shiftByInterleavedTable(shiftTable38!);
              if (rv) {
                high ^= boolTrueHi;
                low ^= boolTrueLo;
              } else {
                high ^= boolFalseHi;
                low ^= boolFalseLo;
              }
              return 38;
            }
          } else if (kind === "symbol") {
            if (typeof rv === "number" && (rv & 0xffff) === rv) {
              shiftByInterleavedTable(shiftTable40!);
              high ^= typeSymbolZeroHi ^ SLICE_HIGH_3[rv & 255] ^ SLICE_HIGH_2[rv >>> 8];
              low ^= typeSymbolZeroLo ^ SLICE_LOW_3[rv & 255] ^ SLICE_LOW_2[rv >>> 8];
              return 40;
            }
          }
        } else if (shape === cachedObjRefTypeFirstFpShape) {
          const id = range[1];
          if (range[0] === "object" && typeof id === "number" && (id & 0xffff) === id) {
            shiftByInterleavedTable(shiftTable37!);
            high ^= objRefTypeFirstZeroHi ^ SLICE_HIGH_3[id & 255] ^ SLICE_HIGH_2[id >>> 8];
            low ^= objRefTypeFirstZeroLo ^ SLICE_LOW_3[id & 255] ^ SLICE_LOW_2[id >>> 8];
            return 37;
          }
        } else if (shape === cachedDataDescFpShape) {
          const w = range[1];
          const g = range[2];
          const s = range[3];
          const e = range[4];
          const c = range[5];
          if (
            g === s &&
            typeof g === "object" &&
            g.kind === "ModelValue" &&
            g.name === "Absent" &&
            typeof w === "object" &&
            w.kind === "Function" &&
            typeof e === "object" &&
            e.kind === "Function" &&
            typeof c === "object" &&
            c.kind === "Function"
          ) {
            if (
              cachedTypedFpShape === 0 &&
              w.shape > 0 &&
              (w.flags & VALUE_UNSORTED) === 0 &&
              w.domain.length === 2 &&
              w.domain[0] === "type" &&
              w.domain[1] === "value"
            ) {
              cachedTypedFpShape = w.shape;
            }
            if (
              cachedTypedFpShape !== 0 &&
              w.shape === cachedTypedFpShape &&
              e.shape === cachedTypedFpShape &&
              c.shape === cachedTypedFpShape &&
              (w.flags & VALUE_UNSORTED) === 0 &&
              (e.flags & VALUE_UNSORTED) === 0 &&
              (c.flags & VALUE_UNSORTED) === 0 &&
              w.range[0] === "boolean" &&
              e.range[0] === "boolean" &&
              c.range[0] === "boolean" &&
              typeof w.range[1] === "boolean" &&
              typeof e.range[1] === "boolean" &&
              typeof c.range[1] === "boolean"
            ) {
              if (w.writtenKeys !== undefined) w.writtenKeys = undefined;
              if (e.writtenKeys !== undefined) e.writtenKeys = undefined;
              if (c.writtenKeys !== undefined) c.writtenKeys = undefined;
              if (descTailModelEpoch !== modelEpoch || descTailPoly !== activePolynomialIndex) {
                ensureDescTails(g);
              }
              const flags = (w.range[1] ? 4 : 0) | (e.range[1] ? 2 : 0) | (c.range[1] ? 1 : 0);
              const outerHigh = high;
              const outerLow = low;
              high = descPrefixHi;
              low = descPrefixLo;
              hasModelValue = true;
              const rv = range[0];
              const valLen =
                typeof rv !== "object" || rv.kind === "ModelValue"
                  ? extendScalar(rv)
                  : extendValue(rv);
              shiftByInterleavedTable(shiftTableDescTail!);
              const subHigh = high ^ DESC_TAIL_HI[flags];
              const subLow = low ^ DESC_TAIL_LO[flags];
              const byteLen = 15 + valLen + descTailLen;
              storeCachedExtension(functionValue, byteLen, subHigh, subLow, IS_MODEL_DEPENDENT);
              high = outerHigh;
              low = outerLow;
              shiftHighLowByBytes(byteLen);
              high ^= subHigh;
              low ^= subLow;
              return byteLen;
            }
          }
        } else if (shape === cachedBindingFpShape) {
          const m = range[1];
          const ini = range[2];
          const st = range[3];
          const del = range[4];
          if (
            typeof m === "boolean" &&
            typeof ini === "boolean" &&
            typeof st === "boolean" &&
            typeof del === "boolean"
          ) {
            const flags = (m ? 8 : 0) | (ini ? 4 : 0) | (st ? 2 : 0) | (del ? 1 : 0);
            const outerHigh = high;
            const outerLow = low;
            const outerHasModel = hasModelValue;
            high = bindingPrefixHi;
            low = bindingPrefixLo;
            hasModelValue = false;
            const rv = range[0];
            const valLen =
              typeof rv !== "object" || rv.kind === "ModelValue"
                ? extendScalar(rv)
                : extendValue(rv);
            shiftByInterleavedTable(shiftTableBindingTail!);
            const subHigh = high ^ BINDING_TAIL_HI[flags];
            const subLow = low ^ BINDING_TAIL_LO[flags];
            const subHasModel = hasModelValue;
            hasModelValue = outerHasModel || subHasModel;
            const byteLen = 15 + valLen + bindingTailLen;
            storeCachedExtension(functionValue, byteLen, subHigh, subLow, subHasModel);
            high = outerHigh;
            low = outerLow;
            shiftHighLowByBytes(byteLen);
            high ^= subHigh;
            low ^= subLow;
            return byteLen;
          }
        } else if (shape === cachedNoneFpShape) {
          if (range[0] === true) {
            shiftByInterleavedTable(shiftTable16!);
            high ^= noneTrueHi;
            low ^= noneTrueLo;
            return 16;
          }
        } else if (shape === cachedObjRefFpShape) {
          const id = range[0];
          if (range[1] === "object" && typeof id === "number" && (id & 0xffff) === id) {
            shiftByInterleavedTable(shiftTable37!);
            high ^= objRefZeroHi ^ OBJ_REF_B0_HI[id & 255] ^ OBJ_REF_B1_HI[id >>> 8];
            low ^= objRefZeroLo ^ OBJ_REF_B0_LO[id & 255] ^ OBJ_REF_B1_LO[id >>> 8];
            return 37;
          }
        } else if (shape === cachedTypeOnlyFpShape) {
          const t = range[0];
          if (t === "undefined") {
            shiftByInterleavedTable(shiftTable28!);
            high ^= typeUndefinedHi;
            low ^= typeUndefinedLo;
            return 28;
          }
          if (t === "null") {
            shiftByInterleavedTable(shiftTable23!);
            high ^= typeNullHi;
            low ^= typeNullLo;
            return 23;
          }
        } else if (shape === cachedIntNumFpShape) {
          const iv = range[0];
          const mv = range[2];
          const neg = range[4];
          if (
            range[3] === "int" &&
            range[1] === 0 &&
            typeof mv === "object" &&
            mv.kind === "Function" &&
            mv.domain.length === 0 &&
            typeof neg === "boolean" &&
            typeof iv === "number" &&
            (iv | 0) === iv
          ) {
            if (mv.writtenKeys !== undefined) mv.writtenKeys = undefined;
            shiftByInterleavedTable(shiftTable62!);
            if (!neg && (iv & 0xffff) === iv) {
              high ^= intNumZeroHi ^ INT_NUM_B0_HI[iv & 255] ^ INT_NUM_B1_HI[iv >>> 8];
              low ^= intNumZeroLo ^ INT_NUM_B0_LO[iv & 255] ^ INT_NUM_B1_LO[iv >>> 8];
            } else {
              const b0 = iv & 255;
              const b1 = (iv >>> 8) & 255;
              const b2 = (iv >>> 16) & 255;
              const b3 = iv >>> 24;
              high ^=
                (neg ? intNumNegZeroHi : intNumZeroHi) ^
                INT_NUM_B0_HI[b0] ^
                INT_NUM_B1_HI[b1] ^
                INT_NUM_B2_HI[b2] ^
                INT_NUM_B3_HI[b3];
              low ^=
                (neg ? intNumNegZeroLo : intNumZeroLo) ^
                INT_NUM_B0_LO[b0] ^
                INT_NUM_B1_LO[b1] ^
                INT_NUM_B2_LO[b2] ^
                INT_NUM_B3_LO[b3];
            }
            return 62;
          }
        } else if (count === 2 && domain[0] === "type" && domain[1] === "value") {
          cachedTypedFpShape = shape;
          const kind = range[0];
          const rv = range[1];
          if (kind === "boolean" && typeof rv === "boolean") {
            shiftHighLowByBytes(38);
            if (rv) {
              high ^= boolTrueHi;
              low ^= boolTrueLo;
            } else {
              high ^= boolFalseHi;
              low ^= boolFalseLo;
            }
            return 38;
          }
          if (kind === "string" && rv instanceof TextUnits) {
            shiftHighLowByBytes(35);
            high ^= typeStringPrefixHi;
            low ^= typeStringPrefixLo;
            return 35 + extendTextUnits(rv);
          }
        } else if (count === 2 && domain[0] === "type" && domain[1] === "id") {
          cachedObjRefTypeFirstFpShape = shape;
          const id = range[1];
          if (range[0] === "object" && typeof id === "number" && (id & 0xffff) === id) {
            shiftHighLowByBytes(37);
            high ^= objRefTypeFirstZeroHi ^ SLICE_HIGH_3[id & 255] ^ SLICE_HIGH_2[id >>> 8];
            low ^= objRefTypeFirstZeroLo ^ SLICE_LOW_3[id & 255] ^ SLICE_LOW_2[id >>> 8];
            return 37;
          }
        } else if (
          count === 6 &&
          domain[0] === "value" &&
          domain[1] === "writable" &&
          domain[2] === "get" &&
          domain[3] === "set" &&
          domain[4] === "enumerable" &&
          domain[5] === "configurable"
        ) {
          cachedDataDescFpShape = shape;
        } else if (
          count === 5 &&
          domain[0] === "value" &&
          domain[1] === "mutable" &&
          domain[2] === "init" &&
          domain[3] === "strict" &&
          domain[4] === "deletable"
        ) {
          cachedBindingFpShape = shape;
        } else if (count === 1 && domain[0] === "none") {
          cachedNoneFpShape = shape;
          if (range[0] === true) {
            shiftHighLowByBytes(16);
            high ^= noneTrueHi;
            low ^= noneTrueLo;
            return 16;
          }
        } else if (count === 2 && domain[0] === "id" && domain[1] === "type") {
          cachedObjRefFpShape = shape;
          const id = range[0];
          if (range[1] === "object" && typeof id === "number" && (id & 0xffff) === id) {
            shiftHighLowByBytes(37);
            high ^= objRefZeroHi ^ OBJ_REF_B0_HI[id & 255] ^ OBJ_REF_B1_HI[id >>> 8];
            low ^= objRefZeroLo ^ OBJ_REF_B0_LO[id & 255] ^ OBJ_REF_B1_LO[id >>> 8];
            return 37;
          }
        } else if (count === 1 && domain[0] === "type") {
          cachedTypeOnlyFpShape = shape;
          const t = range[0];
          if (t === "undefined") {
            shiftHighLowByBytes(28);
            high ^= typeUndefinedHi;
            low ^= typeUndefinedLo;
            return 28;
          }
          if (t === "null") {
            shiftHighLowByBytes(23);
            high ^= typeNullHi;
            low ^= typeNullLo;
            return 23;
          }
        } else if (
          count === 5 &&
          domain[0] === "i" &&
          domain[1] === "e" &&
          domain[2] === "m" &&
          domain[3] === "k" &&
          domain[4] === "neg"
        ) {
          cachedIntNumFpShape = shape;
        }
      }
      const isTupleClass = !isRecordShape && functionValue.functionClass === "tuple";
      if (count <= 6) {
        let hasComplex = false;
        if (isRecordShape || isTupleClass) {
          for (let i = 0; i < count; i++) {
            const r = range[i];
            if (typeof r === "object" && r.kind !== "ModelValue") {
              hasComplex = true;
              break;
            }
          }
        } else {
          for (let i = 0; i < count; i++) {
            const r = range[i];
            const d = domain[i];
            if (
              (typeof r === "object" && r.kind !== "ModelValue") ||
              (typeof d === "object" && d.kind !== "ModelValue")
            ) {
              hasComplex = true;
              break;
            }
          }
        }
        if (!hasComplex) {
          if (isRecordShape) {
            const plan = shapeFpPlans[shape] ?? getShapeFpPlan(shape, domain);
            if (plan.headerTable !== undefined) shiftByInterleavedTable(plan.headerTable);
            else shiftHighLowByBytes(plan.headerLen);
            high ^= plan.headerHi;
            low ^= plan.headerLo;
            let byteLen =
              plan.headerLen + extendScalar(range[0] as boolean | number | string | ModelValue);
            const keyLens = plan.keyLens;
            const keyHis = plan.keyHis;
            const keyLos = plan.keyLos;
            const keyTables = plan.keyTables;
            for (let index = 1; index < count; index++) {
              const kt = keyTables[index];
              if (kt !== undefined) shiftByInterleavedTable(kt);
              else shiftHighLowByBytes(keyLens[index]);
              high ^= keyHis[index];
              low ^= keyLos[index];
              byteLen +=
                keyLens[index] +
                extendScalar(range[index] as boolean | number | string | ModelValue);
            }
            return byteLen;
          }
          extendFunction(count);
          let byteLen = 5;
          if (isTupleClass) {
            for (let index = 0; index < count; index++) {
              byteLen += extendIntScalar(index + 1);
              byteLen += extendScalar(range[index] as boolean | number | string | ModelValue);
            }
          } else {
            for (let index = 0; index < count; index++) {
              byteLen += extendScalar(domain[index] as boolean | number | string | ModelValue);
              byteLen += extendScalar(range[index] as boolean | number | string | ModelValue);
            }
          }
          return byteLen;
        }
      }
      const outerHigh = high;
      const outerLow = low;
      const outerHasModel = hasModelValue;
      let byteLen: number;
      if (isRecordShape) {
        const plan = shapeFpPlans[shape] ?? getShapeFpPlan(shape, domain);
        high = plan.headerHi;
        low = plan.headerLo;
        hasModelValue = false;
        byteLen = plan.headerLen;
        const rv0 = range[0];
        byteLen +=
          typeof rv0 !== "object" || rv0.kind === "ModelValue"
            ? extendScalar(rv0)
            : extendValue(rv0);
        const keyLens = plan.keyLens;
        const keyHis = plan.keyHis;
        const keyLos = plan.keyLos;
        const keyTables = plan.keyTables;
        for (let index = 1; index < count; index++) {
          const kt = keyTables[index];
          if (kt !== undefined) shiftByInterleavedTable(kt);
          else shiftHighLowByBytes(keyLens[index]);
          high ^= keyHis[index];
          low ^= keyLos[index];
          byteLen += keyLens[index];
          const rv = range[index];
          byteLen +=
            typeof rv !== "object" || rv.kind === "ModelValue" ? extendScalar(rv) : extendValue(rv);
        }
      } else if (isTupleClass) {
        high = 0;
        low = 0;
        hasModelValue = false;
        extendFunction(count);
        byteLen = 5;
        for (let index = 0; index < count; index++) {
          byteLen += extendIntScalar(index + 1);
          const rv = range[index];
          byteLen +=
            typeof rv !== "object" || rv.kind === "ModelValue" ? extendScalar(rv) : extendValue(rv);
        }
      } else {
        high = 0;
        low = 0;
        hasModelValue = false;
        extendFunction(count);
        byteLen = 5;
        for (let index = 0; index < count; index++) {
          const dk = domain[index];
          byteLen +=
            typeof dk !== "object" || dk.kind === "ModelValue" ? extendScalar(dk) : extendValue(dk);
          const rv = range[index];
          byteLen +=
            typeof rv !== "object" || rv.kind === "ModelValue" ? extendScalar(rv) : extendValue(rv);
        }
      }
      const subHigh = high;
      const subLow = low;
      const subHasModel = hasModelValue;
      hasModelValue = outerHasModel || subHasModel;
      if (
        byteLen >=
        (functionValue.functionClass === "record" ? MIN_CACHED_RECORD_BYTES : MIN_CACHED_BYTES)
      ) {
        storeCachedExtension(functionValue, byteLen, subHigh, subLow, subHasModel);
      }
      high = outerHigh;
      low = outerLow;
      shiftHighLowByBytes(byteLen);
      high ^= subHigh;
      low ^= subLow;
      return byteLen;
    }
    extendFunction(functionValue.domain.length);
    let length = 5;
    for (let index = 0; index < functionValue.domain.length; index++) {
      length += extendValue(functionValue.domain[index]);
      length += extendValue(functionValue.range[index]);
    }
    return length;
  }
  if (value.kind === "Interval") {
    const size = getIntervalSize(value.low, value.high);
    extendSet(size);
    const end = value.low + size;
    let length = 5;
    for (let element = value.low; element < end; element++) length += extendScalar(element);
    return length;
  }
  const set = value.kind === "Set" ? value : toFingerprintedSet(value);
  if (!isNormalizedSet(set)) setNormalized(set, IS_NORMALIZED);
  const elements = set.elements;
  const count = elements.length;
  if (count === 0) {
    extendSet(0);
    return 5;
  }
  const cached = getCacheOffset(set.fpCache);
  if (cached > 0) {
    const ep = cacheSlab[cached];
    if (ep === -polyEpoch || ep === modelEpoch) {
      if (ep > 0) hasModelValue = true;
      const byteLen = cacheSlab[cached + 1];
      shiftHighLowByBytes(byteLen);
      high ^= cacheSlab[cached + 2];
      low ^= cacheSlab[cached + 3];
      return byteLen;
    }
  }
  if (count <= 3) {
    let hasObject = false;
    for (let i = 0; i < count; i++) {
      if (typeof elements[i] === "object") {
        hasObject = true;
        break;
      }
    }
    if (!hasObject) {
      extendSet(count);
      let byteLen = 5;
      for (let index = 0; index < count; index++) {
        byteLen += extendScalar(elements[index] as boolean | number | string);
      }
      return byteLen;
    }
  }
  const outerHigh = high;
  const outerLow = low;
  const outerHasModel = hasModelValue;
  high = 0;
  low = 0;
  hasModelValue = false;
  extendSet(count);
  let byteLen = 5;
  for (let index = 0; index < count; index++) byteLen += extendValue(elements[index]);
  const subHigh = high;
  const subLow = low;
  const subHasModel = hasModelValue;
  hasModelValue = outerHasModel || subHasModel;
  if (byteLen >= MIN_CACHED_BYTES) {
    storeCachedExtension(set, byteLen, subHigh, subLow, subHasModel);
  }
  high = outerHigh;
  low = outerLow;
  shiftHighLowByBytes(byteLen);
  high ^= subHigh;
  low ^= subLow;
  return byteLen;
};

const ensureDescTails = (absentVal: ModelValue) => {
  descTailModelEpoch = modelEpoch;
  descTailPoly = activePolynomialIndex;
  const savedH = high;
  const savedL = low;
  const savedHasModel = hasModelValue;
  for (let flags = 0; flags < 8; flags++) {
    const w = (flags & 4) !== 0;
    const e = (flags & 2) !== 0;
    const c = (flags & 1) !== 0;
    high = 0;
    low = 0;
    let len = extendStringScalar("writable");
    shiftHighLowByBytes(38);
    high ^= w ? boolTrueHi : boolFalseHi;
    low ^= w ? boolTrueLo : boolFalseLo;
    len += 38;
    len +=
      extendStringScalar("get") +
      extendScalar(absentVal) +
      extendStringScalar("set") +
      extendScalar(absentVal) +
      extendStringScalar("enumerable");
    shiftHighLowByBytes(38);
    high ^= e ? boolTrueHi : boolFalseHi;
    low ^= e ? boolTrueLo : boolFalseLo;
    len += 38;
    len += extendStringScalar("configurable");
    shiftHighLowByBytes(38);
    high ^= c ? boolTrueHi : boolFalseHi;
    low ^= c ? boolTrueLo : boolFalseLo;
    len += 38;
    DESC_TAIL_HI[flags] = high;
    DESC_TAIL_LO[flags] = low;
    if (flags === 0) descTailLen = len;
  }
  shiftTableDescTail = interleaveZeroTable(getZeroRunTable(descTailLen));
  high = savedH;
  low = savedL;
  hasModelValue = savedHasModel;
};

const ensurePrecomputedRecordFps = () => {
  if (precomputedRecordFpPoly === activePolynomialIndex) return;
  precomputedRecordFpPoly = activePolynomialIndex;
  const savedH = high;
  const savedL = low;
  high = 0;
  low = 0;
  extendFunction(2);
  extendStringScalar("id");
  extendIntScalar(0);
  extendStringScalar("type");
  extendStringScalar("object");
  objRefZeroHi = high;
  objRefZeroLo = low;
  for (let b = 0; b < 256; b++) {
    high = SLICE_HIGH_3[b];
    low = SLICE_LOW_3[b];
    shiftHighLowByBytes(20);
    OBJ_REF_B0_HI[b] = high;
    OBJ_REF_B0_LO[b] = low;
    high = SLICE_HIGH_2[b];
    low = SLICE_LOW_2[b];
    shiftHighLowByBytes(20);
    OBJ_REF_B1_HI[b] = high;
    OBJ_REF_B1_LO[b] = low;
  }
  high = 0;
  low = 0;
  extendFunction(2);
  extendStringScalar("type");
  extendStringScalar("object");
  extendStringScalar("id");
  extendIntScalar(0);
  objRefTypeFirstZeroHi = high;
  objRefTypeFirstZeroLo = low;
  high = 0;
  low = 0;
  extendFunction(1);
  extendStringScalar("type");
  extendStringScalar("undefined");
  typeUndefinedHi = high;
  typeUndefinedLo = low;
  high = 0;
  low = 0;
  extendFunction(1);
  extendStringScalar("type");
  extendStringScalar("null");
  typeNullHi = high;
  typeNullLo = low;
  high = 0;
  low = 0;
  extendFunction(2);
  extendStringScalar("type");
  extendStringScalar("boolean");
  extendStringScalar("value");
  extendScalar(true);
  boolTrueHi = high;
  boolTrueLo = low;
  high = 0;
  low = 0;
  extendFunction(2);
  extendStringScalar("type");
  extendStringScalar("boolean");
  extendStringScalar("value");
  extendScalar(false);
  boolFalseHi = high;
  boolFalseLo = low;
  high = 0;
  low = 0;
  extendFunction(2);
  extendStringScalar("type");
  extendStringScalar("string");
  extendStringScalar("value");
  typeStringPrefixHi = high;
  typeStringPrefixLo = low;
  extendFunction(0);
  typeEmptyStringHi = high;
  typeEmptyStringLo = low;
  high = 0;
  low = 0;
  extendFunction(2);
  extendStringScalar("type");
  extendStringScalar("symbol");
  extendStringScalar("value");
  extendIntScalar(0);
  typeSymbolZeroHi = high;
  typeSymbolZeroLo = low;
  high = 0;
  low = 0;
  extendFunction(5);
  extendStringScalar("i");
  extendIntScalar(0);
  const intNumTailLen =
    extendStringScalar("e") +
    extendIntScalar(0) +
    extendStringScalar("m") +
    (extendFunction(0), 5) +
    extendStringScalar("k") +
    extendStringScalar("int") +
    extendStringScalar("neg") +
    extendScalar(false);
  intNumZeroHi = high;
  intNumZeroLo = low;
  high = 0;
  low = 0;
  extendFunction(5);
  extendStringScalar("i");
  extendIntScalar(0);
  extendStringScalar("e");
  extendIntScalar(0);
  extendStringScalar("m");
  extendFunction(0);
  extendStringScalar("k");
  extendStringScalar("int");
  extendStringScalar("neg");
  extendScalar(true);
  intNumNegZeroHi = high;
  intNumNegZeroLo = low;
  for (let b = 0; b < 256; b++) {
    high = SLICE_HIGH_3[b];
    low = SLICE_LOW_3[b];
    shiftHighLowByBytes(intNumTailLen);
    INT_NUM_B0_HI[b] = high;
    INT_NUM_B0_LO[b] = low;
    high = SLICE_HIGH_2[b];
    low = SLICE_LOW_2[b];
    shiftHighLowByBytes(intNumTailLen);
    INT_NUM_B1_HI[b] = high;
    INT_NUM_B1_LO[b] = low;
    high = SLICE_HIGH_1[b];
    low = SLICE_LOW_1[b];
    shiftHighLowByBytes(intNumTailLen);
    INT_NUM_B2_HI[b] = high;
    INT_NUM_B2_LO[b] = low;
    high = SLICE_HIGH_0[b];
    low = SLICE_LOW_0[b];
    shiftHighLowByBytes(intNumTailLen);
    INT_NUM_B3_HI[b] = high;
    INT_NUM_B3_LO[b] = low;
  }
  high = 0;
  low = 0;
  extendFunction(2);
  extendStringScalar("type");
  extendStringScalar("number");
  extendStringScalar("value");
  shiftHighLowByBytes(62);
  typedIntNumZeroHi = high ^ intNumZeroHi;
  typedIntNumZeroLo = low ^ intNumZeroLo;
  typedIntNumNegZeroHi = high ^ intNumNegZeroHi;
  typedIntNumNegZeroLo = low ^ intNumNegZeroLo;
  high = 0;
  low = 0;
  extendFunction(6);
  extendStringScalar("value");
  descPrefixHi = high;
  descPrefixLo = low;
  high = 0;
  low = 0;
  extendFunction(5);
  extendStringScalar("value");
  bindingPrefixHi = high;
  bindingPrefixLo = low;
  for (let flags = 0; flags < 16; flags++) {
    high = 0;
    low = 0;
    const len =
      extendStringScalar("mutable") +
      extendScalar((flags & 8) !== 0) +
      extendStringScalar("init") +
      extendScalar((flags & 4) !== 0) +
      extendStringScalar("strict") +
      extendScalar((flags & 2) !== 0) +
      extendStringScalar("deletable") +
      extendScalar((flags & 1) !== 0);
    BINDING_TAIL_HI[flags] = high;
    BINDING_TAIL_LO[flags] = low;
    if (flags === 0) bindingTailLen = len;
  }
  high = 0;
  low = 0;
  extendFunction(1);
  extendStringScalar("none");
  extendScalar(true);
  noneTrueHi = high;
  noneTrueLo = low;
  shiftTable16 = getZeroRadix4Table(1);
  const fixedShiftBatch = getZeroRunTableBatch([23, 28, 35, 37, 38, 40, 62, 97, bindingTailLen]);
  shiftTable23 = interleaveZeroTable(fixedShiftBatch.get(23)!);
  shiftTable28 = interleaveZeroTable(fixedShiftBatch.get(28)!);
  shiftTable35 = interleaveZeroTable(fixedShiftBatch.get(35)!);
  shiftTable37 = interleaveZeroTable(fixedShiftBatch.get(37)!);
  shiftTable38 = interleaveZeroTable(fixedShiftBatch.get(38)!);
  shiftTable40 = interleaveZeroTable(fixedShiftBatch.get(40)!);
  shiftTable62 = interleaveZeroTable(fixedShiftBatch.get(62)!);
  shiftTable97 = interleaveZeroTable(fixedShiftBatch.get(97)!);
  shiftTableBindingTail = interleaveZeroTable(fixedShiftBatch.get(bindingTailLen)!);
  high = savedH;
  low = savedL;
};

export const getTlcFingerprint = (state: Value[]) => {
  syncFingerprintCache();
  ensurePrecomputedRecordFps();
  const outerHigh = high;
  const outerLow = low;
  high = SLICE_HIGH_0[POLYNOMIAL_BYTE];
  low = SLICE_LOW_0[POLYNOMIAL_BYTE];
  for (const value of state) extendValue(value);
  const fingerprint = (BigInt(high >>> 0) << 32n) | BigInt(low >>> 0);
  high = outerHigh;
  low = outerLow;
  return fingerprint;
};

const getExtendedFingerprints = (count: number, extend: (position: number) => void) => {
  syncFingerprintCache();
  ensurePrecomputedRecordFps();
  const fingerprints = new BigInt64Array(count);
  const words = new Int32Array(fingerprints.buffer);
  const outerHigh = high;
  const outerLow = low;
  for (let position = 0; position < count; position++) {
    high = SLICE_HIGH_0[POLYNOMIAL_BYTE];
    low = SLICE_LOW_0[POLYNOMIAL_BYTE];
    extend(position);
    words[2 * position] = low;
    words[2 * position + 1] = high;
  }
  high = outerHigh;
  low = outerLow;
  return fingerprints;
};

export const getTlcFingerprints = (states: Value[][], order: number[]) =>
  getExtendedFingerprints(states.length, (position) => {
    for (const index of order) extendValue(states[position][index]);
  });
