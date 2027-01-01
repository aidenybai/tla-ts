export interface VideoTables {
  readonly coefficients: Uint8Array;
  readonly coefficientUpdates: Uint8Array;
  readonly vectors: Uint8Array;
  readonly vectorUpdates: Uint8Array;
  readonly blockModes: Uint8Array;
  readonly steadyQuantizers: Int16Array;
  readonly otherQuantizers: Int16Array;
}

export interface VideoMemory {
  readonly width: number;
  readonly height: number;
  readonly coefficients: Uint8Array;
  readonly lumaModes: Uint8Array;
  readonly chromaModes: Uint8Array;
  readonly vectors: Uint8Array;
  readonly isAbsolute: boolean;
  readonly segmentQuantizers: Int16Array;
  readonly segmentLevels: Int16Array;
  readonly segments: Uint8Array;
  readonly deltas: Int16Array;
  readonly last: Uint8Array;
  readonly golden: Uint8Array;
  readonly other: Uint8Array;
}

export interface DecodedVideo {
  readonly memory: VideoMemory;
  readonly frame: Uint8Array;
  readonly isShown: boolean;
}

const DC_MODE = 0;
const VERTICAL_MODE = 1;
const HORIZONTAL_MODE = 2;
const BLOCKS_MODE = 4;
const NEAREST_MODE = 5;
const NEAR_MODE = 6;
const ZERO_MODE = 7;
const NEW_MODE = 8;
const SPLIT_MODE = 9;

const KEY_LUMA_TREE = [-4, 2, 4, 6, 0, -1, -2, -3];
const KEY_LUMA_ODDS = [145, 156, 163, 128];
const KEY_CHROMA_ODDS = [142, 114, 183];
const LUMA_TREE = [0, 2, 4, 6, -1, -2, -3, -4];
const LUMA_ODDS = [112, 86, 140, 37];
const CHROMA_TREE = [0, 2, -1, 4, -2, -3];
const CHROMA_ODDS = [162, 101, 204];
const BLOCK_TREE = [0, 2, -1, 4, -2, 6, 8, 12, -3, 10, -5, -6, -4, 14, -7, 16, -8, -9];
const BLOCK_ODDS = [120, 90, 79, 133, 87, 85, 80, 111, 151];
const SMALL_VECTOR_TREE = [2, 8, 4, 6, 0, -1, -2, -3, 10, 12, -4, -5, -6, -7];
const VECTOR_TREE = [-7, 2, -5, 4, -6, 6, -8, -9];
const VECTOR_ODDS = [
  [7, 1, 1, 143],
  [14, 18, 14, 107],
  [135, 64, 57, 68],
  [60, 56, 128, 65],
  [159, 134, 128, 34],
  [234, 188, 128, 28],
];
const PART_VECTOR_TREE = [0, 2, -1, 4, -2, -3];
const PART_VECTOR_ODDS = [
  [147, 136, 18],
  [106, 145, 1],
  [179, 121, 1],
  [223, 1, 34],
  [208, 1, 1],
];
const SPLIT_TREE = [-3, 2, -2, 4, 0, -1];
const SPLIT_ODDS = [110, 111, 150];
const SPLITS = [
  [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1],
  [0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1],
  [0, 0, 1, 1, 0, 0, 1, 1, 2, 2, 3, 3, 2, 2, 3, 3],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
];
const BANDS = [0, 1, 2, 3, 6, 4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 7];
const ZIGZAG = [0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15];
const EXTRA_ODDS = [
  [159],
  [165, 145],
  [173, 148, 140],
  [176, 155, 140, 135],
  [180, 157, 141, 134, 130],
  [254, 254, 243, 230, 196, 177, 153, 140, 133, 130, 129],
];
const EXTRA_STARTS = [5, 7, 11, 19, 35, 67];
const SMOOTH_FILTERS = [
  [0, 0, 128, 0, 0, 0],
  [0, -6, 123, 12, -1, 0],
  [2, -11, 108, 36, -8, 1],
  [0, -9, 93, 50, -6, 0],
  [3, -16, 77, 77, -16, 3],
  [0, -6, 50, 93, -9, 0],
  [1, -8, 36, 108, -11, 2],
  [0, -1, 12, 123, -6, 0],
];
const PLAIN_FILTERS = [
  [0, 0, 128, 0, 0, 0],
  [0, 0, 112, 16, 0, 0],
  [0, 0, 96, 32, 0, 0],
  [0, 0, 80, 48, 0, 0],
  [0, 0, 64, 64, 0, 0],
  [0, 0, 48, 80, 0, 0],
  [0, 0, 32, 96, 0, 0],
  [0, 0, 16, 112, 0, 0],
];
const VECTOR_SIZE = 19;
const COEFFICIENT_NODES = 11;
const BLOCK_VALUES = 16;
const PART_BLOCKS = 25;

const clampOctet = (value: number) => (value < 0 ? 0 : value > 255 ? 255 : value);
const clampSigned = (value: number) => (value < -128 ? -128 : value > 127 ? 127 : value);

class BoolReader {
  private readonly octets: Uint8Array;
  private readonly end: number;
  private spot: number;
  private value: number;
  private range = 255;
  private shifted = 0;

  constructor(octets: Uint8Array, from: number, end: number) {
    this.octets = octets;
    this.end = end;
    const hasStart = end - from >= 2;
    this.value = hasStart ? (octets[from] << 8) | octets[from + 1] : 0;
    this.spot = hasStart ? from + 2 : end;
  }

  readBool(odds: number): number {
    const split = 1 + (((this.range - 1) * odds) >> 8);
    const isSet = this.value >= split << 8;
    if (isSet) {
      this.range -= split;
      this.value -= split << 8;
    } else {
      this.range = split;
    }
    while (this.range < 128) {
      this.value <<= 1;
      this.range <<= 1;
      this.shifted += 1;
      if (this.shifted === 8) {
        this.shifted = 0;
        if (this.spot < this.end) this.value |= this.octets[this.spot++];
      }
    }
    return isSet ? 1 : 0;
  }

  readBits(count: number): number {
    let bits = 0;
    for (let index = 0; index < count; index++) bits = (bits << 1) | this.readBool(128);
    return bits;
  }

  readSigned(count: number): number {
    if (this.readBool(128) === 0) return 0;
    const size = this.readBits(count);
    return this.readBool(128) === 1 ? -size : size;
  }

  readTree(tree: readonly number[], odds: ArrayLike<number>, from: number): number {
    let index = 0;
    do {
      index = tree[index + this.readBool(odds[from + (index >> 1)])];
    } while (index > 0);
    return -index;
  }
}

const invertWalsh = (values: Int16Array, middle: Int16Array) => {
  const from = 24 * BLOCK_VALUES;
  for (let index = 0; index < 4; index++) {
    const outer = values[from + index] + values[from + index + 12];
    const inner = values[from + index + 4] + values[from + index + 8];
    const innerLess = values[from + index + 4] - values[from + index + 8];
    const outerLess = values[from + index] - values[from + index + 12];
    middle[index] = outer + inner;
    middle[index + 4] = innerLess + outerLess;
    middle[index + 8] = outer - inner;
    middle[index + 12] = outerLess - innerLess;
  }
  for (let row = 0; row < 16; row += 4) {
    const outer = middle[row] + middle[row + 3];
    const inner = middle[row + 1] + middle[row + 2];
    const innerLess = middle[row + 1] - middle[row + 2];
    const outerLess = middle[row] - middle[row + 3];
    values[row * 16] = (outer + inner + 3) >> 3;
    values[(row + 1) * 16] = (innerLess + outerLess + 3) >> 3;
    values[(row + 2) * 16] = (outer - inner + 3) >> 3;
    values[(row + 3) * 16] = (outerLess - innerLess + 3) >> 3;
  }
};

const COSINE = 20091;
const SINE = 35468;
const scaleBySine = (value: number) => (value * SINE) >> 16;
const scaleByCosine = (value: number) => value + ((value * COSINE) >> 16);

const addResidue = (
  values: Int16Array,
  from: number,
  frame: Uint8Array,
  spot: number,
  stride: number,
  residue: Int16Array,
) => {
  for (let index = 0; index < 4; index++) {
    const first = values[from + index];
    const second = values[from + index + 4];
    const third = values[from + index + 8];
    const fourth = values[from + index + 12];
    const lower = scaleBySine(second) - scaleByCosine(fourth);
    const upper = scaleByCosine(second) + scaleBySine(fourth);
    residue[index] = first + third + upper;
    residue[index + 12] = first + third - upper;
    residue[index + 4] = first - third + lower;
    residue[index + 8] = first - third - lower;
  }
  for (let row = 0; row < 4; row++) {
    const first = residue[4 * row];
    const second = residue[4 * row + 1];
    const third = residue[4 * row + 2];
    const fourth = residue[4 * row + 3];
    const lower = scaleBySine(second) - scaleByCosine(fourth);
    const upper = scaleByCosine(second) + scaleBySine(fourth);
    const place = spot + row * stride;
    frame[place] = clampOctet(frame[place] + ((first + third + upper + 4) >> 3));
    frame[place + 3] = clampOctet(frame[place + 3] + ((first + third - upper + 4) >> 3));
    frame[place + 1] = clampOctet(frame[place + 1] + ((first - third + lower + 4) >> 3));
    frame[place + 2] = clampOctet(frame[place + 2] + ((first - third - lower + 4) >> 3));
  }
};

interface Plane {
  readonly start: number;
  readonly stride: number;
  readonly height: number;
}

const getPlanes = (columns: number, rows: number): Plane[] => {
  const size = columns * rows * 256;
  return [
    { start: 0, stride: columns * 16, height: rows * 16 },
    { start: size, stride: columns * 8, height: rows * 8 },
    { start: size + size / 4, stride: columns * 8, height: rows * 8 },
  ];
};

const predictWhole = (
  frame: Uint8Array,
  plane: Plane,
  left: number,
  top: number,
  size: number,
  mode: number,
) => {
  const stride = plane.stride;
  const spot = plane.start + top * stride + left;
  if (mode === DC_MODE) {
    let sum = 0;
    let count = 0;
    if (top > 0) {
      for (let index = 0; index < size; index++) sum += frame[spot - stride + index];
      count += size;
    }
    if (left > 0) {
      for (let index = 0; index < size; index++) sum += frame[spot + index * stride - 1];
      count += size;
    }
    const mean = count === 0 ? 128 : Math.floor((sum + count / 2) / count);
    for (let row = 0; row < size; row++) {
      frame.fill(mean, spot + row * stride, spot + row * stride + size);
    }
    return;
  }
  const corner = top === 0 ? 127 : left === 0 ? 129 : frame[spot - stride - 1];
  for (let row = 0; row < size; row++) {
    const beside = left === 0 ? 129 : frame[spot + row * stride - 1];
    for (let column = 0; column < size; column++) {
      const above = top === 0 ? 127 : frame[spot - stride + column];
      frame[spot + row * stride + column] =
        mode === VERTICAL_MODE
          ? above
          : mode === HORIZONTAL_MODE
            ? beside
            : clampOctet(beside + above - corner);
    }
  }
};

const smoothAt = (edge: Uint8Array, index: number) =>
  (edge[index - 1] + 2 * edge[index] + edge[index + 1] + 2) >> 2;
const meanAt = (edge: Uint8Array, index: number) => (edge[index] + edge[index + 1] + 1) >> 1;

const getBlockValue = (edge: Uint8Array, mode: number, row: number, column: number): number => {
  switch (mode) {
    case 1:
      return clampOctet(edge[3 - row] + edge[5 + column] - edge[4]);
    case 2:
      return smoothAt(edge, 5 + column);
    case 3:
      return row === 3 ? (edge[1] + 3 * edge[0] + 2) >> 2 : smoothAt(edge, 3 - row);
    case 4:
      return row + column === 6
        ? (edge[11] + 3 * edge[12] + 2) >> 2
        : smoothAt(edge, 6 + row + column);
    case 5:
      return smoothAt(edge, 4 - row + column);
    case 6: {
      const place = 2 * column - row;
      return place < 0
        ? smoothAt(edge, 5 + place)
        : place % 2 === 0
          ? meanAt(edge, 4 + place / 2)
          : smoothAt(edge, 4 + (place + 1) / 2);
    }
    case 7:
      return column === 3 && row > 1
        ? smoothAt(edge, 8 + row)
        : row % 2 === 0
          ? meanAt(edge, 5 + column + row / 2)
          : smoothAt(edge, 6 + column + (row - 1) / 2);
    case 8: {
      const place = 2 * row - column;
      return place < 0
        ? smoothAt(edge, 3 - place)
        : place % 2 === 0
          ? meanAt(edge, 3 - place / 2)
          : smoothAt(edge, 4 - (place + 1) / 2);
    }
    default: {
      const place = 2 * row + column;
      return place > 5
        ? edge[0]
        : place === 5
          ? (edge[1] + 3 * edge[0] + 2) >> 2
          : place % 2 === 0
            ? meanAt(edge, 2 - place / 2)
            : smoothAt(edge, 2 - (place - 1) / 2);
    }
  }
};

const predictBlock = (
  edge: Uint8Array,
  frame: Uint8Array,
  plane: Plane,
  left: number,
  top: number,
  mode: number,
) => {
  const stride = plane.stride;
  const spot = plane.start + top * stride + left;
  for (let index = 0; index < 4; index++) {
    edge[3 - index] = left === 0 ? 129 : frame[spot + index * stride - 1];
    edge[5 + index] = top === 0 ? 127 : frame[spot - stride + index];
  }
  edge[4] = top === 0 ? 127 : left === 0 ? 129 : frame[spot - stride - 1];
  const above = (left & 15) === 12 ? (top & ~15) - 1 : top - 1;
  for (let index = 0; index < 4; index++) {
    edge[9 + index] =
      above < 0
        ? 127
        : frame[plane.start + above * stride + Math.min(left + 4 + index, stride - 1)];
  }
  const mean =
    (edge[0] + edge[1] + edge[2] + edge[3] + edge[5] + edge[6] + edge[7] + edge[8] + 4) >> 3;
  for (let row = 0; row < 4; row++) {
    for (let column = 0; column < 4; column++) {
      frame[spot + row * stride + column] =
        mode === 0 ? mean : getBlockValue(edge, mode, row, column);
    }
  }
};

interface Motion {
  readonly frame: Uint8Array;
  readonly source: Uint8Array;
  readonly plane: Plane;
  readonly filters: number[][];
  readonly near: Uint8Array;
  readonly across: Uint8Array;
}

const predictMotion = (
  motion: Motion,
  left: number,
  top: number,
  size: number,
  moveX: number,
  moveY: number,
) => {
  const plane = motion.plane;
  const near = motion.near;
  const across = motion.across;
  const stride = plane.stride;
  const fromX = left + (moveX >> 3) - 2;
  const fromY = top + (moveY >> 3) - 2;
  const wide = size + 5;
  for (let row = 0; row < wide; row++) {
    const line = plane.start + Math.min(Math.max(fromY + row, 0), plane.height - 1) * stride;
    for (let column = 0; column < wide; column++) {
      near[row * wide + column] =
        motion.source[line + Math.min(Math.max(fromX + column, 0), stride - 1)];
    }
  }
  const flat = motion.filters[moveX & 7];
  const tall = motion.filters[moveY & 7];
  for (let row = 0; row < wide; row++) {
    for (let column = 0; column < size; column++) {
      const spot = row * wide + column;
      across[row * size + column] = clampOctet(
        (near[spot] * flat[0] +
          near[spot + 1] * flat[1] +
          near[spot + 2] * flat[2] +
          near[spot + 3] * flat[3] +
          near[spot + 4] * flat[4] +
          near[spot + 5] * flat[5] +
          64) >>
          7,
      );
    }
  }
  for (let row = 0; row < size; row++) {
    const line = plane.start + (top + row) * stride + left;
    for (let column = 0; column < size; column++) {
      const spot = row * size + column;
      motion.frame[line + column] = clampOctet(
        (across[spot] * tall[0] +
          across[spot + size] * tall[1] +
          across[spot + 2 * size] * tall[2] +
          across[spot + 3 * size] * tall[3] +
          across[spot + 4 * size] * tall[4] +
          across[spot + 5 * size] * tall[5] +
          64) >>
          7,
      );
    }
  }
};

const isCalm = (frame: Uint8Array, spot: number, step: number, limit: number) =>
  Math.abs(frame[spot - step] - frame[spot]) * 2 +
    (Math.abs(frame[spot - 2 * step] - frame[spot + step]) >> 1) <=
  limit;

const isEven = (
  frame: Uint8Array,
  spot: number,
  step: number,
  edgeLimit: number,
  innerLimit: number,
) =>
  isCalm(frame, spot, step, 2 * edgeLimit + innerLimit) &&
  Math.abs(frame[spot - 4 * step] - frame[spot - 3 * step]) <= innerLimit &&
  Math.abs(frame[spot - 3 * step] - frame[spot - 2 * step]) <= innerLimit &&
  Math.abs(frame[spot - 2 * step] - frame[spot - step]) <= innerLimit &&
  Math.abs(frame[spot + 3 * step] - frame[spot + 2 * step]) <= innerLimit &&
  Math.abs(frame[spot + 2 * step] - frame[spot + step]) <= innerLimit &&
  Math.abs(frame[spot + step] - frame[spot]) <= innerLimit;

const isSharp = (frame: Uint8Array, spot: number, step: number, limit: number) =>
  Math.abs(frame[spot - 2 * step] - frame[spot - step]) > limit ||
  Math.abs(frame[spot + step] - frame[spot]) > limit;

const smoothNear = (frame: Uint8Array, spot: number, step: number, hasOuter: boolean) => {
  const before = frame[spot - 2 * step];
  const after = frame[spot + step];
  const base = 3 * (frame[spot] - frame[spot - step]);
  const change = clampSigned(hasOuter ? base + clampSigned(before - after) : base);
  const down = Math.min(change + 4, 127) >> 3;
  const above = Math.min(change + 3, 127) >> 3;
  frame[spot - step] = clampOctet(frame[spot - step] + above);
  frame[spot] = clampOctet(frame[spot] - down);
  if (hasOuter) return;
  const outer = (down + 1) >> 1;
  frame[spot - 2 * step] = clampOctet(before + outer);
  frame[spot + step] = clampOctet(after - outer);
};

const smoothWide = (frame: Uint8Array, spot: number, step: number) => {
  const weight = clampSigned(
    clampSigned(frame[spot - 2 * step] - frame[spot + step]) +
      3 * (frame[spot] - frame[spot - step]),
  );
  for (let distance = 0; distance < 3; distance++) {
    const change = ((27 - 9 * distance) * weight + 63) >> 7;
    const before = spot - (distance + 1) * step;
    const after = spot + distance * step;
    frame[before] = clampOctet(frame[before] + change);
    frame[after] = clampOctet(frame[after] - change);
  }
};

const HAS_PEAK = true;
const IS_OUTER = true;
const IS_INNER = false;

interface Limits {
  edge: number;
  inner: number;
  sharp: number;
}

const smoothEdge = (
  frame: Uint8Array,
  from: number,
  step: number,
  along: number,
  count: number,
  limits: Limits,
  isOuter: boolean,
) => {
  const edgeLimit = isOuter ? limits.edge + 2 : limits.edge;
  for (let index = 0; index < count; index++) {
    const spot = from + index * along;
    if (!isEven(frame, spot, step, edgeLimit, limits.inner)) continue;
    const hasPeak = isSharp(frame, spot, step, limits.sharp);
    if (isOuter && !hasPeak) smoothWide(frame, spot, step);
    else smoothNear(frame, spot, step, hasPeak);
  }
};

const smoothEdgePlainly = (
  frame: Uint8Array,
  from: number,
  step: number,
  along: number,
  limits: Limits,
  isOuter: boolean,
) => {
  const limit = (isOuter ? limits.edge + 2 : limits.edge) * 2 + limits.inner;
  for (let index = 0; index < 16; index++) {
    const spot = from + index * along;
    if (isCalm(frame, spot, step, limit)) smoothNear(frame, spot, step, HAS_PEAK);
  }
};

const readVector = (reader: BoolReader, odds: Uint8Array, from: number) => {
  let size = 0;
  if (reader.readBool(odds[from]) === 1) {
    for (let bit = 0; bit < 3; bit++) size += reader.readBool(odds[from + 9 + bit]) << bit;
    for (let bit = 9; bit > 3; bit--) size += reader.readBool(odds[from + 9 + bit]) << bit;
    if ((size & 0xfff0) === 0 || reader.readBool(odds[from + 12]) === 1) size += 8;
  } else {
    size = reader.readTree(SMALL_VECTOR_TREE, odds, from + 2);
  }
  return 2 * (size !== 0 && reader.readBool(odds[from + 1]) === 1 ? -size : size);
};

class FrameDecoder {
  private readonly tables: VideoTables;
  private readonly octets: Uint8Array;
  private readonly isKey: boolean;
  private readonly version: number;
  private readonly columns: number;
  private readonly rows: number;
  private readonly planes: Plane[];
  private readonly frame: Uint8Array;
  private readonly modes: Uint8Array;
  private readonly tints: Uint8Array;
  private readonly sources: Uint8Array;
  private readonly blockModes: Uint8Array;
  private readonly moves: Int16Array;
  private readonly segments: Uint8Array;
  private readonly aboveUsed: Uint8Array;
  private readonly leftUsed = new Uint8Array(9);
  private readonly values = new Int16Array(PART_BLOCKS * BLOCK_VALUES);
  private readonly hasDetail: Uint8Array;
  private readonly middle = new Int16Array(16);
  private readonly edge = new Uint8Array(13);
  private readonly near = new Uint8Array(21 * 21);
  private readonly across = new Uint8Array(16 * 21);
  private coefficients: Uint8Array;

  constructor(
    tables: VideoTables,
    memory: VideoMemory,
    octets: Uint8Array,
    isKey: boolean,
    version: number,
  ) {
    this.tables = tables;
    this.octets = octets;
    this.isKey = isKey;
    this.version = version;
    this.columns = (memory.width + 15) >> 4;
    this.rows = (memory.height + 15) >> 4;
    this.planes = getPlanes(this.columns, this.rows);
    const count = this.columns * this.rows;
    this.frame = new Uint8Array(count * 384);
    this.modes = new Uint8Array(count);
    this.tints = new Uint8Array(count);
    this.sources = new Uint8Array(count);
    this.blockModes = new Uint8Array(count * 16);
    this.moves = new Int16Array(count * 32);
    this.segments = isKey ? new Uint8Array(count) : memory.segments.slice();
    this.aboveUsed = new Uint8Array(this.columns * 9);
    this.hasDetail = new Uint8Array(count);
    this.coefficients = memory.coefficients;
  }

  private readBlock(
    reader: BoolReader,
    type: number,
    block: number,
    context: number,
    steady: number,
    other: number,
  ): boolean {
    const odds = this.coefficients;
    const base = type * 264;
    const first = type === 0 ? 1 : 0;
    let index = first;
    let spot = base + BANDS[index] * 33 + context * COEFFICIENT_NODES;
    while (reader.readBool(odds[spot]) === 1) {
      while (reader.readBool(odds[spot + 1]) === 0) {
        if (index === 15) return true;
        index += 1;
        spot = base + BANDS[index] * 33;
      }
      let size = 1;
      if (reader.readBool(odds[spot + 2]) === 1) size = this.readSize(reader, spot);
      const value = reader.readBool(128) === 1 ? -size : size;
      this.values[block * BLOCK_VALUES + ZIGZAG[index]] = value * (index > 0 ? other : steady);
      if (index === 15) return true;
      index += 1;
      spot = base + BANDS[index] * 33 + (size === 1 ? 1 : 2) * COEFFICIENT_NODES;
    }
    return index !== first;
  }

  private readSize(reader: BoolReader, spot: number): number {
    const odds = this.coefficients;
    if (reader.readBool(odds[spot + 3]) === 0) {
      return reader.readBool(odds[spot + 4]) === 0 ? 2 : 3 + reader.readBool(odds[spot + 5]);
    }
    const kind =
      reader.readBool(odds[spot + 6]) === 0
        ? reader.readBool(odds[spot + 7])
        : reader.readBool(odds[spot + 8]) === 0
          ? 2 + reader.readBool(odds[spot + 9])
          : 4 + reader.readBool(odds[spot + 10]);
    const extra = EXTRA_ODDS[kind];
    let bits = 0;
    for (let index = 0; index < extra.length; index++) {
      bits = (bits << 1) | reader.readBool(extra[index]);
    }
    return EXTRA_STARTS[kind] + bits;
  }

  private readValues(reader: BoolReader, column: number, mode: number, scales: Int32Array) {
    const above = this.aboveUsed;
    const left = this.leftUsed;
    const from = column * 9;
    let hasValues = false;
    let type = 3;
    if (mode !== BLOCKS_MODE && mode !== SPLIT_MODE) {
      const isUsed = this.readBlock(reader, 1, 24, left[8] + above[from + 8], scales[2], scales[3]);
      left[8] = above[from + 8] = isUsed ? 1 : 0;
      hasValues = isUsed;
      type = 0;
    }
    for (let block = 0; block < 24; block++) {
      const isLuma = block < 16;
      const row = isLuma ? block >> 2 : 4 + ((block - 16) >> 1);
      const place = isLuma ? from + (block & 3) : from + 4 + (block & 1) + ((block - 16) >> 2) * 2;
      const isUsed = this.readBlock(
        reader,
        isLuma ? type : 2,
        block,
        left[row] + above[place],
        scales[isLuma ? 0 : 4],
        scales[isLuma ? 1 : 5],
      );
      left[row] = above[place] = isUsed ? 1 : 0;
      hasValues ||= isUsed;
    }
    return hasValues;
  }

  private clearUsed(column: number, mode: number) {
    const count = mode === BLOCKS_MODE || mode === SPLIT_MODE ? 8 : 9;
    this.leftUsed.fill(0, 0, count);
    this.aboveUsed.fill(0, column * 9, column * 9 + count);
  }

  private getModeAt(index: number, block: number): number {
    const mode = this.modes[index];
    return mode === BLOCKS_MODE
      ? this.blockModes[index * 16 + block]
      : mode === DC_MODE
        ? 0
        : mode === VERTICAL_MODE
          ? 2
          : mode === HORIZONTAL_MODE
            ? 3
            : 1;
  }

  private readKeyModes(reader: BoolReader, index: number, column: number, row: number) {
    const mode = reader.readTree(KEY_LUMA_TREE, KEY_LUMA_ODDS, 0);
    this.modes[index] = mode;
    if (mode === BLOCKS_MODE) {
      for (let block = 0; block < 16; block++) {
        const above =
          block > 3
            ? this.blockModes[index * 16 + block - 4]
            : row === 0
              ? 0
              : this.getModeAt(index - this.columns, block + 12);
        const left =
          (block & 3) > 0
            ? this.blockModes[index * 16 + block - 1]
            : column === 0
              ? 0
              : this.getModeAt(index - 1, block + 3);
        this.blockModes[index * 16 + block] = reader.readTree(
          BLOCK_TREE,
          this.tables.blockModes,
          (above * 10 + left) * 9,
        );
      }
    }
    this.tints[index] = reader.readTree(CHROMA_TREE, KEY_CHROMA_ODDS, 0);
  }

  private readPlainModes(
    reader: BoolReader,
    index: number,
    lumaOdds: Uint8Array,
    chromaOdds: Uint8Array,
  ) {
    const mode = reader.readTree(LUMA_TREE, lumaOdds, 0);
    this.modes[index] = mode;
    if (mode === BLOCKS_MODE) {
      for (let block = 0; block < 16; block++) {
        this.blockModes[index * 16 + block] = reader.readTree(BLOCK_TREE, BLOCK_ODDS, 0);
      }
    }
    this.tints[index] = reader.readTree(CHROMA_TREE, chromaOdds, 0);
  }

  private readMoves(
    reader: BoolReader,
    index: number,
    column: number,
    row: number,
    odds: Uint8Array,
    signs: readonly number[],
  ) {
    const columns = this.columns;
    const moves = this.moves;
    const source = this.sources[index];
    const near = [0, 0, 0, 0, 0, 0, 0, 0];
    const counts = [0, 0, 0, 0];
    const aboveAt = row > 0 ? index - columns : -1;
    const leftAt = column > 0 ? index - 1 : -1;
    const cornerAt = row > 0 && column > 0 ? index - columns - 1 : -1;
    let found = 0;
    for (let place = 0; place < 3; place++) {
      const other = place === 0 ? aboveAt : place === 1 ? leftAt : cornerAt;
      if (other < 0 || this.sources[other] === 0) continue;
      const weight = place === 2 ? 1 : 2;
      const rawX = moves[other * 32 + 30];
      const rawY = moves[other * 32 + 31];
      if (rawX === 0 && rawY === 0) {
        counts[0] += weight;
        continue;
      }
      const isTurned = signs[this.sources[other]] !== signs[source];
      const moveX = isTurned ? -rawX : rawX;
      const moveY = isTurned ? -rawY : rawY;
      if (found === 0 || moveX !== near[2 * found] || moveY !== near[2 * found + 1]) {
        found += 1;
        near[2 * found] = moveX;
        near[2 * found + 1] = moveY;
      }
      counts[found] += weight;
    }
    if (counts[3] > 0 && near[6] === near[2] && near[7] === near[3]) counts[1] += 1;
    counts[3] =
      (aboveAt >= 0 && this.modes[aboveAt] === SPLIT_MODE ? 2 : 0) +
      (leftAt >= 0 && this.modes[leftAt] === SPLIT_MODE ? 2 : 0) +
      (cornerAt >= 0 && this.modes[cornerAt] === SPLIT_MODE ? 1 : 0);
    const isSwapped = counts[2] > counts[1];
    const nearest = isSwapped ? 2 : 1;
    const second = isSwapped ? 1 : 2;
    const best = counts[nearest] >= counts[0] ? nearest : 0;
    const mode = reader.readTree(
      VECTOR_TREE,
      [
        VECTOR_ODDS[counts[0]][0],
        VECTOR_ODDS[counts[nearest]][1],
        VECTOR_ODDS[counts[second]][2],
        VECTOR_ODDS[counts[3]][3],
      ],
      0,
    );
    this.modes[index] = mode;
    if (mode === ZERO_MODE) return;
    const lowX = -((column + 1) << 7);
    const highX = (columns - column) << 7;
    const lowY = -((row + 1) << 7);
    const highY = (this.rows - row) << 7;
    const chosen = mode === NEAREST_MODE ? nearest : mode === NEAR_MODE ? second : best;
    const startX = Math.min(Math.max(near[2 * chosen], lowX), highX);
    const startY = Math.min(Math.max(near[2 * chosen + 1], lowY), highY);
    if (mode === SPLIT_MODE) {
      this.readSplit(reader, index, leftAt, aboveAt, odds, startX, startY);
      return;
    }
    const addY = mode === NEW_MODE ? readVector(reader, odds, 0) : 0;
    const addX = mode === NEW_MODE ? readVector(reader, odds, VECTOR_SIZE) : 0;
    for (let block = 0; block < 16; block++) {
      moves[index * 32 + 2 * block] = startX + addX;
      moves[index * 32 + 2 * block + 1] = startY + addY;
    }
  }

  private readSplit(
    reader: BoolReader,
    index: number,
    leftAt: number,
    aboveAt: number,
    odds: Uint8Array,
    startX: number,
    startY: number,
  ) {
    const moves = this.moves;
    const split = SPLITS[reader.readTree(SPLIT_TREE, SPLIT_ODDS, 0)];
    const parts = split[15] + 1;
    for (let part = 0; part < parts; part++) {
      const block = split.indexOf(part);
      const left =
        (block & 3) > 0
          ? index * 32 + 2 * (block - 1)
          : leftAt < 0
            ? -1
            : leftAt * 32 + 2 * (block + 3);
      const above =
        block > 3
          ? index * 32 + 2 * (block - 4)
          : aboveAt < 0
            ? -1
            : aboveAt * 32 + 2 * (block + 12);
      const leftX = left < 0 ? 0 : moves[left];
      const leftY = left < 0 ? 0 : moves[left + 1];
      const aboveX = above < 0 ? 0 : moves[above];
      const aboveY = above < 0 ? 0 : moves[above + 1];
      const isSame = leftX === aboveX && leftY === aboveY;
      const isLeftZero = leftX === 0 && leftY === 0;
      const isAboveZero = aboveX === 0 && aboveY === 0;
      const context = isSame ? (isLeftZero ? 4 : 3) : isAboveZero ? 2 : isLeftZero ? 1 : 0;
      const kind = reader.readTree(PART_VECTOR_TREE, PART_VECTOR_ODDS[context], 0);
      const addY = kind === 3 ? readVector(reader, odds, 0) : 0;
      const addX = kind === 3 ? readVector(reader, odds, VECTOR_SIZE) : 0;
      const moveX = kind === 0 ? leftX : kind === 1 ? aboveX : kind === 2 ? 0 : startX + addX;
      const moveY = kind === 0 ? leftY : kind === 1 ? aboveY : kind === 2 ? 0 : startY + addY;
      for (let place = block; place < 16; place++) {
        if (split[place] !== part) continue;
        moves[index * 32 + 2 * place] = moveX;
        moves[index * 32 + 2 * place + 1] = moveY;
      }
    }
  }

  private predictInter(index: number, column: number, row: number, source: Uint8Array) {
    const moves = this.moves;
    const filters = this.version === 0 ? SMOOTH_FILTERS : PLAIN_FILTERS;
    const mask = this.version === 3 ? ~7 : ~0;
    const from = index * 32;
    const shared = { frame: this.frame, source, filters, near: this.near, across: this.across };
    const luma = { ...shared, plane: this.planes[0] };
    const isSplit = this.modes[index] === SPLIT_MODE;
    if (isSplit) {
      for (let block = 0; block < 16; block++) {
        predictMotion(
          luma,
          column * 16 + (block & 3) * 4,
          row * 16 + (block >> 2) * 4,
          4,
          moves[from + 2 * block],
          moves[from + 2 * block + 1],
        );
      }
    } else {
      predictMotion(luma, column * 16, row * 16, 16, moves[from], moves[from + 1]);
    }
    for (let tint = 1; tint < 3; tint++) {
      const motion = { ...shared, plane: this.planes[tint] };
      if (!isSplit) {
        const moveX = (moves[from] / 2) & mask;
        const moveY = (moves[from + 1] / 2) & mask;
        predictMotion(motion, column * 8, row * 8, 8, moveX, moveY);
        continue;
      }
      for (let block = 0; block < 4; block++) {
        const first = from + 2 * ((block & 1) * 2 + (block >> 1) * 8);
        const sumX = moves[first] + moves[first + 2] + moves[first + 8] + moves[first + 10];
        const sumY = moves[first + 1] + moves[first + 3] + moves[first + 9] + moves[first + 11];
        predictMotion(
          motion,
          column * 8 + (block & 1) * 4,
          row * 8 + (block >> 1) * 4,
          4,
          Math.trunc((sumX < 0 ? sumX - 4 : sumX + 4) / 8) & mask,
          Math.trunc((sumY < 0 ? sumY - 4 : sumY + 4) / 8) & mask,
        );
      }
    }
  }

  private rebuild(index: number, column: number, row: number, source: Uint8Array | undefined) {
    const values = this.values;
    const luma = this.planes[0];
    const mode = this.modes[index];
    if (mode !== BLOCKS_MODE && mode !== SPLIT_MODE) invertWalsh(values, this.middle);
    if (source === undefined) {
      if (mode !== BLOCKS_MODE) predictWhole(this.frame, luma, column * 16, row * 16, 16, mode);
      for (let tint = 1; tint < 3; tint++) {
        predictWhole(this.frame, this.planes[tint], column * 8, row * 8, 8, this.tints[index]);
      }
    } else {
      this.predictInter(index, column, row, source);
    }
    for (let block = 0; block < 16; block++) {
      const left = column * 16 + (block & 3) * 4;
      const top = row * 16 + (block >> 2) * 4;
      if (mode === BLOCKS_MODE) {
        predictBlock(this.edge, this.frame, luma, left, top, this.blockModes[index * 16 + block]);
      }
      addResidue(
        values,
        block * 16,
        this.frame,
        top * luma.stride + left,
        luma.stride,
        this.middle,
      );
    }
    for (let block = 16; block < 24; block++) {
      const plane = this.planes[block < 20 ? 1 : 2];
      const left = column * 8 + (block & 1) * 4;
      const top = row * 8 + ((block >> 1) & 1) * 4;
      const spot = plane.start + top * plane.stride + left;
      addResidue(values, block * 16, this.frame, spot, plane.stride, this.middle);
    }
  }

  private smoothPart(column: number, row: number, limits: Limits, isPlain: boolean) {
    const frame = this.frame;
    const hasInner = this.hasDetail[row * this.columns + column] === 1;
    const luma = this.planes[0];
    const lumaAt = (row * luma.stride + column) * 16;
    for (let turn = 0; turn < 2; turn++) {
      const isAcross = turn === 0;
      const hasOuter = isAcross ? column > 0 : row > 0;
      for (let place = hasOuter ? 0 : 4; place < (hasInner ? 16 : 4); place += 4) {
        const step = isAcross ? 1 : luma.stride;
        const along = isAcross ? luma.stride : 1;
        const isOuter = place === 0;
        if (isPlain) {
          smoothEdgePlainly(frame, lumaAt + place * step, step, along, limits, isOuter);
        } else {
          smoothEdge(frame, lumaAt + place * step, step, along, 16, limits, isOuter);
        }
      }
      if (isPlain) continue;
      for (let tint = 1; tint < 3; tint++) {
        const plane = this.planes[tint];
        const step = isAcross ? 1 : plane.stride;
        const along = isAcross ? plane.stride : 1;
        const spot = plane.start + (row * plane.stride + column) * 8;
        if (hasOuter) smoothEdge(frame, spot, step, along, 8, limits, IS_OUTER);
        if (hasInner) smoothEdge(frame, spot + 4 * step, step, along, 8, limits, IS_INNER);
      }
    }
  }

  run(memory: VideoMemory, start: number, firstSize: number): VideoMemory | undefined {
    const isKey = this.isKey;
    const octets = this.octets;
    const reader = new BoolReader(octets, start, start + firstSize);
    if (isKey) reader.readBits(2);

    const hasSegments = reader.readBits(1) === 1;
    const hasMap = hasSegments && reader.readBits(1) === 1;
    const hasSegmentData = hasSegments && reader.readBits(1) === 1;
    const isAbsolute = hasSegmentData ? reader.readBits(1) === 1 : !isKey && memory.isAbsolute;
    const segmentQuantizers = isKey ? new Int16Array(4) : memory.segmentQuantizers.slice();
    const segmentLevels = isKey ? new Int16Array(4) : memory.segmentLevels.slice();
    if (hasSegmentData) {
      for (let index = 0; index < 4; index++) segmentQuantizers[index] = reader.readSigned(7);
      for (let index = 0; index < 4; index++) segmentLevels[index] = reader.readSigned(6);
    }
    const mapOdds = [255, 255, 255];
    for (let index = 0; hasMap && index < 3; index++) {
      if (reader.readBits(1) === 1) mapOdds[index] = reader.readBits(8);
    }

    const isPlain = reader.readBits(1) === 1;
    const level = reader.readBits(6);
    const sharpness = reader.readBits(3);
    const hasDeltas = reader.readBits(1) === 1;
    const deltas = isKey ? new Int16Array(8) : memory.deltas.slice();
    if (hasDeltas && reader.readBits(1) === 1) {
      for (let index = 0; index < 8; index++) {
        if (reader.readBits(1) === 0) continue;
        const size = reader.readBits(6);
        deltas[index] = reader.readBits(1) === 1 ? -size : size;
      }
    }

    const partCount = 1 << reader.readBits(2);
    const sizesAt = start + firstSize;
    let partAt = sizesAt + 3 * (partCount - 1);
    if (partAt > octets.length) return undefined;
    const parts: BoolReader[] = [];
    for (let index = 0; index < partCount; index++) {
      const sizeAt = sizesAt + 3 * index;
      const end =
        index === partCount - 1
          ? octets.length
          : partAt + (octets[sizeAt] | (octets[sizeAt + 1] << 8) | (octets[sizeAt + 2] << 16));
      if (end > octets.length) return undefined;
      parts.push(new BoolReader(octets, partAt, end));
      partAt = end;
    }

    const quantizer = reader.readBits(7);
    const lumaSteady = reader.readSigned(4);
    const wholeSteady = reader.readSigned(4);
    const wholeOther = reader.readSigned(4);
    const chromaSteady = reader.readSigned(4);
    const chromaOther = reader.readSigned(4);
    const scales: Int32Array[] = [];
    const getSteady = (index: number) =>
      this.tables.steadyQuantizers[Math.min(Math.max(index, 0), 127)];
    const getOther = (index: number) =>
      this.tables.otherQuantizers[Math.min(Math.max(index, 0), 127)];
    for (let index = 0; index < 4; index++) {
      const base = !hasSegments
        ? quantizer
        : isAbsolute
          ? segmentQuantizers[index]
          : quantizer + segmentQuantizers[index];
      scales.push(
        new Int32Array([
          getSteady(base + lumaSteady),
          getOther(base),
          getSteady(base + wholeSteady) * 2,
          Math.max(Math.floor((getOther(base + wholeOther) * 155) / 100), 8),
          Math.min(getSteady(base + chromaSteady), 132),
          getOther(base + chromaOther),
        ]),
      );
    }

    const hasNewGolden = isKey || reader.readBits(1) === 1;
    const hasNewOther = isKey || reader.readBits(1) === 1;
    const goldenFrom = hasNewGolden ? 0 : reader.readBits(2);
    const otherFrom = hasNewOther ? 0 : reader.readBits(2);
    const goldenSign = isKey ? 0 : reader.readBits(1);
    const otherSign = isKey ? 0 : reader.readBits(1);
    const signs = [0, 0, goldenSign, otherSign];
    const isKept = reader.readBits(1) === 1;
    const hasNewLast = isKey || reader.readBits(1) === 1;

    const oldCoefficients = isKey ? this.tables.coefficients : memory.coefficients;
    const oldVectors = isKey ? this.tables.vectors : memory.vectors;
    const oldLuma = isKey ? Uint8Array.from(LUMA_ODDS) : memory.lumaModes;
    const oldChroma = isKey ? Uint8Array.from(CHROMA_ODDS) : memory.chromaModes;
    const coefficients = oldCoefficients.slice();
    const vectors = oldVectors.slice();
    const lumaModes = oldLuma.slice();
    const chromaModes = oldChroma.slice();
    for (let index = 0; index < coefficients.length; index++) {
      if (reader.readBool(this.tables.coefficientUpdates[index]) === 1) {
        coefficients[index] = reader.readBits(8);
      }
    }
    this.coefficients = coefficients;
    const hasSkips = reader.readBits(1) === 1;
    const skipOdds = hasSkips ? reader.readBits(8) : 0;
    const interOdds = isKey ? 0 : reader.readBits(8);
    const lastOdds = isKey ? 0 : reader.readBits(8);
    const goldenOdds = isKey ? 0 : reader.readBits(8);
    if (!isKey) {
      if (reader.readBits(1) === 1) {
        for (let index = 0; index < 4; index++) lumaModes[index] = reader.readBits(8);
      }
      if (reader.readBits(1) === 1) {
        for (let index = 0; index < 3; index++) chromaModes[index] = reader.readBits(8);
      }
      for (let index = 0; index < vectors.length; index++) {
        if (reader.readBool(this.tables.vectorUpdates[index]) === 1) {
          const bits = reader.readBits(7);
          vectors[index] = bits === 0 ? 1 : bits << 1;
        }
      }
    }

    const references = [undefined, memory.last, memory.golden, memory.other];
    for (let row = 0; row < this.rows; row++) {
      this.leftUsed.fill(0);
      const part = parts[row % partCount];
      for (let column = 0; column < this.columns; column++) {
        const index = row * this.columns + column;
        if (hasMap) {
          this.segments[index] =
            reader.readBool(mapOdds[0]) === 1
              ? 2 + reader.readBool(mapOdds[2])
              : reader.readBool(mapOdds[1]);
        }
        const isSkipped = hasSkips && reader.readBool(skipOdds) === 1;
        if (isKey) {
          this.readKeyModes(reader, index, column, row);
        } else if (reader.readBool(interOdds) === 1) {
          this.sources[index] =
            reader.readBool(lastOdds) === 1 ? 2 + reader.readBool(goldenOdds) : 1;
          this.readMoves(reader, index, column, row, vectors, signs);
        } else {
          this.readPlainModes(reader, index, lumaModes, chromaModes);
        }
        const mode = this.modes[index];
        this.values.fill(0);
        let hasValues = false;
        if (isSkipped) {
          this.clearUsed(column, mode);
        } else {
          hasValues = this.readValues(part, column, mode, scales[this.segments[index]]);
        }
        this.hasDetail[index] = hasValues || mode === BLOCKS_MODE || mode === SPLIT_MODE ? 1 : 0;
        this.rebuild(index, column, row, references[this.sources[index]]);
      }
    }

    for (let index = 0; level > 0 && index < this.modes.length; index++) {
      const segment = this.segments[index];
      const source = this.sources[index];
      const mode = this.modes[index];
      const base = !hasSegments
        ? level
        : isAbsolute
          ? segmentLevels[segment]
          : level + segmentLevels[segment];
      const modeDelta =
        source === 0
          ? mode === BLOCKS_MODE
            ? deltas[4]
            : 0
          : mode === ZERO_MODE
            ? deltas[5]
            : mode === SPLIT_MODE
              ? deltas[7]
              : deltas[6];
      const clamped = Math.min(Math.max(base, 0), 63);
      const own = hasDeltas
        ? Math.min(Math.max(clamped + deltas[source] + modeDelta, 0), 63)
        : clamped;
      if (own === 0) continue;
      const inner = sharpness === 0 ? own : Math.min(own >> (sharpness > 4 ? 2 : 1), 9 - sharpness);
      const limits = {
        edge: own,
        inner: Math.max(inner, 1),
        sharp: (own >= 15 ? 1 : 0) + (own >= 40 ? 1 : 0) + (own >= 20 && !isKey ? 1 : 0),
      };
      this.smoothPart(index % this.columns, Math.floor(index / this.columns), limits, isPlain);
    }

    const oldOther = otherFrom === 1 ? memory.last : otherFrom === 2 ? memory.golden : memory.other;
    const oldGolden = goldenFrom === 1 ? memory.last : goldenFrom === 2 ? oldOther : memory.golden;
    return {
      width: memory.width,
      height: memory.height,
      coefficients: isKept ? coefficients : oldCoefficients,
      lumaModes: isKept ? lumaModes : oldLuma,
      chromaModes: isKept ? chromaModes : oldChroma,
      vectors: isKept ? vectors : oldVectors,
      isAbsolute,
      segmentQuantizers,
      segmentLevels,
      segments: this.segments,
      deltas,
      last: hasNewLast ? this.frame : memory.last,
      golden: hasNewGolden ? this.frame : oldGolden,
      other: hasNewOther ? this.frame : oldOther,
    };
  }

  getFrame(): Uint8Array {
    return this.frame;
  }
}

const EMPTY_OCTETS = new Uint8Array(0);
const EMPTY_DELTAS = new Int16Array(0);

const createMemory = (width: number, height: number): VideoMemory => ({
  width,
  height,
  coefficients: EMPTY_OCTETS,
  lumaModes: EMPTY_OCTETS,
  chromaModes: EMPTY_OCTETS,
  vectors: EMPTY_OCTETS,
  isAbsolute: false,
  segmentQuantizers: EMPTY_DELTAS,
  segmentLevels: EMPTY_DELTAS,
  segments: EMPTY_OCTETS,
  deltas: EMPTY_DELTAS,
  last: EMPTY_OCTETS,
  golden: EMPTY_OCTETS,
  other: EMPTY_OCTETS,
});

export const decodeVideo = (
  tables: VideoTables,
  memory: VideoMemory | undefined,
  octets: Uint8Array,
): DecodedVideo | undefined => {
  if (octets.length < 3) return undefined;
  const isKey = (octets[0] & 1) === 0;
  const version = (octets[0] >> 1) & 7;
  const firstSize = (octets[0] | (octets[1] << 8) | (octets[2] << 16)) >> 5;
  const start = isKey ? 10 : 3;
  if (version > 3 || start + firstSize > octets.length) return undefined;
  if (isKey && (octets[3] !== 0x9d || octets[4] !== 0x01 || octets[5] !== 0x2a)) return undefined;
  const used = isKey
    ? createMemory((octets[6] | (octets[7] << 8)) & 0x3fff, (octets[8] | (octets[9] << 8)) & 0x3fff)
    : memory;
  if (used === undefined || used.width === 0 || used.height === 0) return undefined;
  const decoder = new FrameDecoder(tables, used, octets, isKey, version);
  const next = decoder.run(used, start, firstSize);
  return next && { memory: next, frame: decoder.getFrame(), isShown: (octets[0] & 16) !== 0 };
};

class BoolWriter {
  private readonly octets: number[] = [];
  private low = 0;
  private range = 255;
  private shifted = 0;

  private push(value: number) {
    const octets = this.octets;
    if (value > 255) {
      let index = octets.length - 1;
      while (octets[index] === 255) octets[index--] = 0;
      octets[index] += 1;
    }
    octets.push(value & 255);
  }

  writeBool(odds: number, bit: number) {
    const split = 1 + (((this.range - 1) * odds) >> 8);
    if (bit === 1) this.low += split;
    this.range = bit === 1 ? this.range - split : split;
    while (this.range < 128) {
      this.range <<= 1;
      this.low <<= 1;
      this.shifted += 1;
      if (this.shifted === 8) {
        this.push(this.low >> 8);
        this.low &= 255;
        this.shifted = 0;
      }
    }
  }

  writeBits(value: number, count: number) {
    for (let index = count - 1; index >= 0; index--) this.writeBool(128, (value >> index) & 1);
  }

  writeTree(tree: readonly number[], odds: ArrayLike<number>, value: number) {
    const places: number[] = [];
    for (let place = tree.indexOf(value === 0 ? 0 : -value); place >= 0;) {
      places.push(place);
      place = place < 2 ? -1 : tree.indexOf(place & ~1);
    }
    for (let index = places.length - 1; index >= 0; index--) {
      this.writeBool(odds[places[index] >> 1], places[index] & 1);
    }
  }

  finish(): number[] {
    const low = this.low << (8 - this.shifted);
    this.push(low >> 8);
    this.push(low & 255);
    return this.octets;
  }
}

const transformBlock = (values: Int32Array, from: number) => {
  for (let turn = 0; turn < 2; turn++) {
    const step = turn === 0 ? 1 : 4;
    const along = turn === 0 ? 4 : 1;
    for (let index = 0; index < 4; index++) {
      const spot = from + index * along;
      const scale = turn === 0 ? 8 : 1;
      const outer = (values[spot] + values[spot + 3 * step]) * scale;
      const inner = (values[spot + step] + values[spot + 2 * step]) * scale;
      const innerLess = (values[spot + step] - values[spot + 2 * step]) * scale;
      const outerLess = (values[spot] - values[spot + 3 * step]) * scale;
      values[spot] = outer + inner;
      values[spot + step] = scaleByCosine(outerLess) + scaleBySine(innerLess);
      values[spot + 2 * step] = outer - inner;
      values[spot + 3 * step] = scaleBySine(outerLess) - scaleByCosine(innerLess);
    }
  }
  for (let index = from; index < from + 16; index++) values[index] = (values[index] + 8) >> 4;
};

const transformWalsh = (values: Int32Array) => {
  const from = 24 * BLOCK_VALUES;
  for (let block = 0; block < 16; block++) {
    values[from + block] = values[block * BLOCK_VALUES];
    values[block * BLOCK_VALUES] = 0;
  }
  for (let turn = 0; turn < 2; turn++) {
    const step = turn === 0 ? 1 : 4;
    const along = turn === 0 ? 4 : 1;
    for (let index = 0; index < 4; index++) {
      const spot = from + index * along;
      const first = values[spot];
      const second = values[spot + step];
      const third = values[spot + 2 * step];
      const fourth = values[spot + 3 * step];
      values[spot] = first + second + third + fourth;
      values[spot + step] = first + second - third - fourth;
      values[spot + 2 * step] = first - second - third + fourth;
      values[spot + 3 * step] = first - second + third - fourth;
    }
  }
  for (let index = from; index < from + 16; index++) values[index] = (values[index] + 1) >> 1;
};

const writeSize = (writer: BoolWriter, odds: Uint8Array, spot: number, size: number) => {
  writer.writeBool(odds[spot + 2], size > 1 ? 1 : 0);
  if (size === 1) return;
  writer.writeBool(odds[spot + 3], size > 4 ? 1 : 0);
  if (size < 5) {
    writer.writeBool(odds[spot + 4], size > 2 ? 1 : 0);
    if (size > 2) writer.writeBool(odds[spot + 5], size - 3);
    return;
  }
  let kind = 5;
  while (EXTRA_STARTS[kind] > size) kind -= 1;
  writer.writeBool(odds[spot + 6], kind > 1 ? 1 : 0);
  if (kind < 2) {
    writer.writeBool(odds[spot + 7], kind);
  } else {
    writer.writeBool(odds[spot + 8], kind > 3 ? 1 : 0);
    writer.writeBool(odds[spot + (kind > 3 ? 10 : 9)], kind & 1);
  }
  const extra = EXTRA_ODDS[kind];
  const rest = size - EXTRA_STARTS[kind];
  for (let index = 0; index < extra.length; index++) {
    writer.writeBool(extra[index], (rest >> (extra.length - 1 - index)) & 1);
  }
};

const writeBlock = (
  writer: BoolWriter,
  odds: Uint8Array,
  values: Int32Array,
  from: number,
  type: number,
  context: number,
): boolean => {
  const base = type * 264;
  const first = type === 0 ? 1 : 0;
  let last = 15;
  while (last >= first && values[from + ZIGZAG[last]] === 0) last -= 1;
  let spot = base + BANDS[first] * 33 + context * COEFFICIENT_NODES;
  let isAfterZero = false;
  for (let index = first; index <= last; index++) {
    const value = values[from + ZIGZAG[index]];
    const size = Math.abs(value);
    if (!isAfterZero) writer.writeBool(odds[spot], 1);
    writer.writeBool(odds[spot + 1], size > 0 ? 1 : 0);
    if (size > 0) {
      writeSize(writer, odds, spot, size);
      writer.writeBool(128, value < 0 ? 1 : 0);
    }
    isAfterZero = size === 0;
    if (index < 15) spot = base + BANDS[index + 1] * 33 + Math.min(size, 2) * COEFFICIENT_NODES;
  }
  if (last < 15) writer.writeBool(odds[spot], 0);
  return last >= first;
};

export interface VideoSource {
  readonly width: number;
  readonly height: number;
  readonly quantizer: number;
  readonly frame: Uint8Array;
  readonly isKept: boolean;
}

export interface VideoPlane {
  readonly width: number;
  readonly height: number;
  readonly octets: Uint8Array;
}

export interface EncodedVideo {
  readonly octets: number[];
  readonly frame: Uint8Array;
}

class FrameEncoder {
  private readonly tables: VideoTables;
  private readonly source: VideoSource;
  private readonly last: Uint8Array | undefined;
  private readonly columns: number;
  private readonly rows: number;
  private readonly planes: Plane[];
  private readonly frame: Uint8Array;
  private readonly modes: Uint8Array;
  private readonly tints: Uint8Array;
  private readonly isEmpty: Uint8Array;
  private readonly scales: Int32Array;
  private readonly values = new Int32Array(PART_BLOCKS * BLOCK_VALUES);
  private readonly rebuilt = new Int16Array(PART_BLOCKS * BLOCK_VALUES);
  private readonly middle = new Int16Array(16);
  private readonly aboveUsed: Uint8Array;
  private readonly leftUsed = new Uint8Array(9);

  constructor(tables: VideoTables, source: VideoSource, last: Uint8Array | undefined) {
    this.tables = tables;
    this.source = source;
    this.last = last;
    this.columns = (source.width + 15) >> 4;
    this.rows = (source.height + 15) >> 4;
    this.planes = getPlanes(this.columns, this.rows);
    const count = this.columns * this.rows;
    this.frame = new Uint8Array(count * 384);
    this.modes = new Uint8Array(count);
    this.tints = new Uint8Array(count);
    this.isEmpty = new Uint8Array(count);
    this.aboveUsed = new Uint8Array(this.columns * 9);
    const steady = tables.steadyQuantizers[source.quantizer];
    const other = tables.otherQuantizers[source.quantizer];
    this.scales = new Int32Array([
      steady,
      other,
      steady * 2,
      Math.max(Math.floor((other * 155) / 100), 8),
      Math.min(steady, 132),
      other,
    ]);
  }

  private getError(tint: number, left: number, top: number, size: number): number {
    const plane = this.planes[tint];
    let error = 0;
    for (let row = 0; row < size; row++) {
      const spot = plane.start + (top + row) * plane.stride + left;
      for (let place = spot; place < spot + size; place++) {
        error += Math.abs(this.frame[place] - this.source.frame[place]);
      }
    }
    return error;
  }

  private copyLast(last: Uint8Array, tint: number, left: number, top: number, size: number) {
    const plane = this.planes[tint];
    for (let row = 0; row < size; row++) {
      const spot = plane.start + (top + row) * plane.stride + left;
      this.frame.set(last.subarray(spot, spot + size), spot);
    }
  }

  private chooseMode(column: number, row: number): number {
    const plane = this.planes[0];
    const left = column * 16;
    const top = row * 16;
    let best = ZERO_MODE;
    let least = Infinity;
    if (this.last !== undefined) {
      this.copyLast(this.last, 0, left, top, 16);
      least = this.getError(0, left, top, 16);
    }
    for (let mode = DC_MODE; mode < BLOCKS_MODE; mode++) {
      predictWhole(this.frame, plane, left, top, 16, mode);
      const error = this.getError(0, left, top, 16);
      if (error < least) {
        least = error;
        best = mode;
      }
    }
    if (best === ZERO_MODE && this.last !== undefined) {
      for (let tint = 0; tint < 3; tint++) {
        const size = tint === 0 ? 16 : 8;
        this.copyLast(this.last, tint, column * size, row * size, size);
      }
    } else {
      predictWhole(this.frame, plane, left, top, 16, best);
    }
    return best;
  }

  private chooseTint(column: number, row: number): number {
    let best = DC_MODE;
    let least = Infinity;
    for (let mode = DC_MODE; mode < BLOCKS_MODE; mode++) {
      let error = 0;
      for (let tint = 1; tint < 3; tint++) {
        predictWhole(this.frame, this.planes[tint], column * 8, row * 8, 8, mode);
        error += this.getError(tint, column * 8, row * 8, 8);
      }
      if (error < least) {
        least = error;
        best = mode;
      }
    }
    for (let tint = 1; tint < 3; tint++) {
      predictWhole(this.frame, this.planes[tint], column * 8, row * 8, 8, best);
    }
    return best;
  }

  private getBlockPlace(column: number, row: number, block: number) {
    const isLuma = block < 16;
    const plane = this.planes[isLuma ? 0 : block < 20 ? 1 : 2];
    const left = isLuma ? column * 16 + (block & 3) * 4 : column * 8 + (block & 1) * 4;
    const top = isLuma ? row * 16 + (block >> 2) * 4 : row * 8 + ((block >> 1) & 1) * 4;
    return { spot: plane.start + top * plane.stride + left, stride: plane.stride };
  }

  private code(column: number, row: number): boolean {
    const values = this.values;
    for (let block = 0; block < 24; block++) {
      const place = this.getBlockPlace(column, row, block);
      for (let index = 0; index < 16; index++) {
        const spot = place.spot + (index >> 2) * place.stride + (index & 3);
        values[block * BLOCK_VALUES + index] = this.source.frame[spot] - this.frame[spot];
      }
      transformBlock(values, block * BLOCK_VALUES);
    }
    transformWalsh(values);
    let hasValues = false;
    for (let index = 0; index < values.length; index++) {
      const block = index >> 4;
      const kind = block === 24 ? 2 : block < 16 ? 0 : 4;
      const scale = this.scales[(index & 15) === 0 ? kind : kind + 1];
      const size = Math.min(Math.floor((Math.abs(values[index]) + (scale >> 1)) / scale), 2047);
      values[index] = values[index] < 0 ? -size : size;
      this.rebuilt[index] = values[index] * scale;
      hasValues ||= size > 0;
    }
    invertWalsh(this.rebuilt, this.middle);
    for (let block = 0; block < 24; block++) {
      const place = this.getBlockPlace(column, row, block);
      const from = block * BLOCK_VALUES;
      addResidue(this.rebuilt, from, this.frame, place.spot, place.stride, this.middle);
    }
    return hasValues;
  }

  private writeValues(writer: BoolWriter, column: number) {
    const odds = this.tables.coefficients;
    for (let index = 0; index < PART_BLOCKS; index++) {
      const block = index === 0 ? 24 : index - 1;
      const isLuma = block < 16;
      const row = block === 24 ? 8 : isLuma ? block >> 2 : 4 + ((block - 16) >> 1);
      const place =
        column * 9 +
        (block === 24 ? 8 : isLuma ? block & 3 : 4 + (block & 1) + ((block - 16) >> 2) * 2);
      const isUsed = writeBlock(
        writer,
        odds,
        this.values,
        block * BLOCK_VALUES,
        block === 24 ? 1 : isLuma ? 0 : 2,
        this.leftUsed[row] + this.aboveUsed[place],
      );
      this.leftUsed[row] = this.aboveUsed[place] = isUsed ? 1 : 0;
    }
  }

  private isInter(column: number, row: number): boolean {
    return column >= 0 && row >= 0 && this.modes[row * this.columns + column] === ZERO_MODE;
  }

  private writeHead(partSize: number): number[] {
    const isKey = this.last === undefined;
    const writer = new BoolWriter();
    const count = this.modes.length;
    let emptyCount = 0;
    let interCount = 0;
    for (let index = 0; index < count; index++) {
      emptyCount += this.isEmpty[index];
      if (this.modes[index] === ZERO_MODE) interCount += 1;
    }
    const getOdds = (part: number) => Math.min(Math.max(Math.floor((part * 256) / count), 1), 255);
    if (isKey) writer.writeBits(0, 2);
    writer.writeBits(0, 14);
    writer.writeBits(this.source.quantizer, 7);
    writer.writeBits(0, 5);
    if (!isKey) writer.writeBits(0, 8);
    writer.writeBits(isKey ? 1 : this.source.isKept ? 3 : 2, isKey ? 1 : 2);
    for (let index = 0; index < this.tables.coefficientUpdates.length; index++) {
      writer.writeBool(this.tables.coefficientUpdates[index], 0);
    }
    const skipOdds = getOdds(count - emptyCount);
    const interOdds = getOdds(count - interCount);
    writer.writeBits(1, 1);
    writer.writeBits(skipOdds, 8);
    if (!isKey) {
      writer.writeBits(interOdds, 8);
      writer.writeBits(255, 8);
      writer.writeBits(128, 8);
      writer.writeBits(0, 2);
      for (let index = 0; index < this.tables.vectorUpdates.length; index++) {
        writer.writeBool(this.tables.vectorUpdates[index], 0);
      }
    }
    for (let index = 0; index < count; index++) {
      const mode = this.modes[index];
      writer.writeBool(skipOdds, this.isEmpty[index]);
      if (mode === ZERO_MODE) {
        const column = index % this.columns;
        const row = Math.floor(index / this.columns);
        const weight =
          (this.isInter(column, row - 1) ? 2 : 0) +
          (this.isInter(column - 1, row) ? 2 : 0) +
          (this.isInter(column - 1, row - 1) ? 1 : 0);
        writer.writeBool(interOdds, 1);
        writer.writeBool(255, 0);
        writer.writeBool(VECTOR_ODDS[weight][0], 0);
        continue;
      }
      if (!isKey) writer.writeBool(interOdds, 0);
      writer.writeTree(isKey ? KEY_LUMA_TREE : LUMA_TREE, isKey ? KEY_LUMA_ODDS : LUMA_ODDS, mode);
      writer.writeTree(CHROMA_TREE, isKey ? KEY_CHROMA_ODDS : CHROMA_ODDS, this.tints[index]);
    }
    const first = writer.finish();
    const tag = (isKey ? 0 : 1) + 16 + first.length * 32;
    const width = this.source.width;
    const height = this.source.height;
    const size = isKey
      ? [0x9d, 0x01, 0x2a, width & 255, width >> 8, height & 255, height >> 8]
      : [];
    const octets = [tag & 255, (tag >> 8) & 255, tag >> 16, ...size];
    octets.length += first.length + partSize;
    for (let index = 0; index < first.length; index++) {
      octets[3 + size.length + index] = first[index];
    }
    return octets;
  }

  run(): EncodedVideo {
    const writer = new BoolWriter();
    for (let row = 0; row < this.rows; row++) {
      this.leftUsed.fill(0);
      for (let column = 0; column < this.columns; column++) {
        const index = row * this.columns + column;
        const mode = this.chooseMode(column, row);
        this.modes[index] = mode;
        if (mode !== ZERO_MODE) this.tints[index] = this.chooseTint(column, row);
        if (this.code(column, row)) {
          this.writeValues(writer, column);
        } else {
          this.isEmpty[index] = 1;
          this.leftUsed.fill(0);
          this.aboveUsed.fill(0, column * 9, column * 9 + 9);
        }
      }
    }
    const part = writer.finish();
    const octets = this.writeHead(part.length);
    const from = octets.length - part.length;
    for (let index = 0; index < part.length; index++) octets[from + index] = part[index];
    return { octets, frame: this.frame };
  }
}

export const encodeVideo = (
  tables: VideoTables,
  source: VideoSource,
  last: Uint8Array | undefined,
): EncodedVideo => new FrameEncoder(tables, source, last).run();

export const shadeVideo = (octets: Uint8Array, width: number, height: number): VideoPlane[] => {
  const across = (width + 1) >> 1;
  const down = (height + 1) >> 1;
  const luma = new Uint8Array(width * height);
  const blueTint = new Uint8Array(across * down);
  const redTint = new Uint8Array(across * down);
  for (let index = 0; index < luma.length; index++) {
    const spot = index * 4;
    luma[index] = (66 * octets[spot] + 129 * octets[spot + 1] + 25 * octets[spot + 2] + 4224) >> 8;
  }
  for (let row = 0; row < down; row++) {
    const high = row * 2 * width;
    const low = Math.min(row * 2 + 1, height - 1) * width;
    for (let column = 0; column < across; column++) {
      const left = column * 2;
      const right = Math.min(left + 1, width - 1);
      const getMean = (channel: number) =>
        (octets[4 * (high + left) + channel] +
          octets[4 * (high + right) + channel] +
          octets[4 * (low + left) + channel] +
          octets[4 * (low + right) + channel] +
          2) >>
        2;
      const red = getMean(0);
      const green = getMean(1);
      const blue = getMean(2);
      const index = row * across + column;
      blueTint[index] = (-38 * red - 74 * green + 112 * blue + 32896) >> 8;
      redTint[index] = (112 * red - 94 * green - 18 * blue + 32896) >> 8;
    }
  }
  return [
    { width, height, octets: luma },
    { width: across, height: down, octets: blueTint },
    { width: across, height: down, octets: redTint },
  ];
};

const getPlaces = (count: number, from: number, until: number) => {
  const places = new Int32Array(count);
  for (let index = 0; index < count; index++) {
    const place = Math.floor(((2 * Math.min(index, until - 1) + 1) * from * 8) / until) - 8;
    places[index] = Math.min(Math.max(place, 0), 16 * (from - 1));
  }
  return places;
};

export const fitVideo = (sources: readonly VideoPlane[], width: number, height: number) => {
  const columns = (width + 15) >> 4;
  const rows = (height + 15) >> 4;
  const planes = getPlanes(columns, rows);
  const frame = new Uint8Array(columns * rows * 384);
  for (let tint = 0; tint < planes.length; tint++) {
    const source = sources[tint];
    const size = tint === 0 ? 16 : 8;
    const across = getPlaces(columns * size, source.width, tint === 0 ? width : (width + 1) >> 1);
    const down = getPlaces(rows * size, source.height, tint === 0 ? height : (height + 1) >> 1);
    for (let row = 0; row < down.length; row++) {
      const top = down[row] >> 4;
      const high = top * source.width;
      const low = Math.min(top + 1, source.height - 1) * source.width;
      const lowShare = down[row] & 15;
      const spot = planes[tint].start + row * planes[tint].stride;
      for (let column = 0; column < across.length; column++) {
        const left = across[column] >> 4;
        const right = Math.min(left + 1, source.width - 1);
        const share = across[column] & 15;
        const upper =
          source.octets[high + left] * (16 - share) + source.octets[high + right] * share;
        const lower = source.octets[low + left] * (16 - share) + source.octets[low + right] * share;
        frame[spot + column] = (upper * (16 - lowShare) + lower * lowShare + 128) >> 8;
      }
    }
  }
  return frame;
};
