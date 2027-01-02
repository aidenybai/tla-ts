const LENGTH_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
const CODES_PER_GROUP = 5;
const LITERAL_COUNT = 256;
const LENGTH_COUNT = 24;
const DISTANCE_COUNT = 40;
const NEAR_COUNT = 120;
const HASH_FACTOR = 0x1e35a7bd;
const BLACK = 0xff000000;

interface PrefixCode {
  readonly only: number;
  readonly counts: Uint16Array;
  readonly symbols: Uint16Array;
}

interface ColorTurn {
  readonly kind: number;
  readonly bits: number;
  readonly width: number;
  readonly pixels: Uint32Array;
}

const getRoundedUp = (count: number, bits: number) => (count + (1 << bits) - 1) >> bits;

const EMPTY_CODE: PrefixCode = {
  only: 0,
  counts: new Uint16Array(0),
  symbols: new Uint16Array(0),
};

class LosslessDecoder {
  private readonly octets: Uint8Array;
  private readonly offsets: ArrayLike<number>;
  private place = 0;
  isDamaged = false;

  constructor(octets: Uint8Array, offsets: ArrayLike<number>) {
    this.octets = octets;
    this.offsets = offsets;
  }

  private readBits(count: number): number {
    let value = 0;
    for (let index = 0; index < count; index++) {
      const octet = this.octets[this.place >> 3] ?? 0;
      value |= ((octet >> (this.place & 7)) & 1) << index;
      this.place++;
    }
    return value;
  }

  private buildCode(lengths: Uint8Array): PrefixCode {
    const counts = new Uint16Array(16);
    let used = 0;
    let only = -1;
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      if (lengths[symbol] === 0) continue;
      counts[lengths[symbol]]++;
      only = symbol;
      used++;
    }
    let space = 1 << 15;
    for (let length = 1; length < 16; length++) space -= counts[length] << (15 - length);
    if (used === 0 || (used > 1 && space !== 0)) {
      this.isDamaged = true;
      return EMPTY_CODE;
    }
    const symbols = new Uint16Array(used);
    let next = 0;
    for (let length = 1; length < 16; length++) {
      for (let symbol = 0; symbol < lengths.length; symbol++) {
        if (lengths[symbol] === length) symbols[next++] = symbol;
      }
    }
    return { only: used === 1 ? only : -1, counts, symbols };
  }

  private readSymbol(code: PrefixCode): number {
    if (code.only >= 0) return code.only;
    let value = 0;
    let first = 0;
    let start = 0;
    for (let length = 1; ; length++) {
      value = value * 2 + this.readBits(1);
      const count = code.counts[length];
      if (value - first < count) return code.symbols[start + value - first];
      start += count;
      first = (first + count) * 2;
    }
  }

  private readCode(size: number): PrefixCode {
    const lengths = new Uint8Array(size);
    if (this.readBits(1) === 1) {
      const hasTwo = this.readBits(1) === 1;
      lengths[this.readBits(this.readBits(1) === 1 ? 8 : 1)] = 1;
      if (hasTwo) lengths[this.readBits(8)] = 1;
      return this.buildCode(lengths);
    }
    const lengthLengths = new Uint8Array(LENGTH_ORDER.length);
    const given = this.readBits(4) + 4;
    for (let index = 0; index < given; index++) {
      lengthLengths[LENGTH_ORDER[index]] = this.readBits(3);
    }
    const lengthCode = this.buildCode(lengthLengths);
    let left = this.readBits(1) === 1 ? this.readBits(2 + 2 * this.readBits(3)) + 2 : size;
    this.isDamaged ||= left > size;
    let previous = 8;
    let symbol = 0;
    for (; symbol < size && left > 0 && !this.isDamaged; left--) {
      const length = this.readSymbol(lengthCode);
      if (length < 16) {
        lengths[symbol++] = length;
        if (length > 0) previous = length;
        continue;
      }
      const repeat =
        length === 16
          ? this.readBits(2) + 3
          : length === 17
            ? this.readBits(3) + 3
            : this.readBits(7) + 11;
      this.isDamaged ||= symbol + repeat > size;
      if (length === 16) lengths.fill(previous, symbol, symbol + repeat);
      symbol += repeat;
    }
    return this.buildCode(lengths);
  }

  private readAmount(prefix: number): number {
    if (prefix < 4) return prefix + 1;
    const extra = (prefix - 2) >> 1;
    return ((2 + (prefix & 1)) << extra) + this.readBits(extra) + 1;
  }

  private getDistance(code: number, width: number): number {
    if (code > NEAR_COUNT) return code - NEAR_COUNT;
    return Math.max(this.offsets[code * 2 - 2] + this.offsets[code * 2 - 1] * width, 1);
  }

  private readPixels(width: number, height: number, isMain: boolean): Uint32Array {
    const cacheBits = this.readBits(1) === 1 ? this.readBits(4) : -1;
    this.isDamaged ||= cacheBits === 0 || cacheBits > 11;
    const cache = new Uint32Array(cacheBits < 0 ? 0 : 1 << cacheBits);
    const hasGroups = isMain && this.readBits(1) === 1;
    const groupBits = hasGroups ? this.readBits(3) + 2 : 0;
    const groupWidth = getRoundedUp(width, groupBits);
    const groups = hasGroups
      ? this.readPixels(groupWidth, getRoundedUp(height, groupBits), false)
      : new Uint32Array(0);
    let groupCount = 1;
    for (let index = 0; index < groups.length; index++) {
      groups[index] = (groups[index] >> 8) & 0xffff;
      groupCount = Math.max(groupCount, groups[index] + 1);
    }
    const codes: PrefixCode[] = [];
    for (let index = 0; index < groupCount * CODES_PER_GROUP && !this.isDamaged; index++) {
      const role = index % CODES_PER_GROUP;
      const size =
        role === 0
          ? LITERAL_COUNT + LENGTH_COUNT + cache.length
          : role === 4
            ? DISTANCE_COUNT
            : LITERAL_COUNT;
      codes.push(this.readCode(size));
    }
    const pixels = new Uint32Array(width * height);
    const end = this.octets.length * 8;
    let index = 0;
    let cached = 0;
    while (index < pixels.length && !this.isDamaged) {
      this.isDamaged = this.place > end;
      const column = index % width;
      const row = (index - column) / width;
      const group = hasGroups
        ? groups[(row >> groupBits) * groupWidth + (column >> groupBits)] * CODES_PER_GROUP
        : 0;
      const symbol = this.readSymbol(codes[group]);
      if (symbol < LITERAL_COUNT) {
        const red = this.readSymbol(codes[group + 1]);
        const blue = this.readSymbol(codes[group + 2]);
        const alpha = this.readSymbol(codes[group + 3]);
        pixels[index++] = (alpha << 24) | (red << 16) | (symbol << 8) | blue;
        continue;
      }
      if (symbol < LITERAL_COUNT + LENGTH_COUNT) {
        const count = this.readAmount(symbol - LITERAL_COUNT);
        const code = this.readAmount(this.readSymbol(codes[group + 4]));
        const distance = this.getDistance(code, width);
        if (distance > index || index + count > pixels.length) {
          this.isDamaged = true;
          break;
        }
        for (const last = index + count; index < last; index++) {
          pixels[index] = pixels[index - distance];
        }
        continue;
      }
      for (; cached < index; cached++) {
        cache[Math.imul(HASH_FACTOR, pixels[cached]) >>> (32 - cacheBits)] = pixels[cached];
      }
      pixels[index++] = cache[symbol - LITERAL_COUNT - LENGTH_COUNT];
    }
    return pixels;
  }

  decode(width: number, height: number): Uint32Array {
    const turns: ColorTurn[] = [];
    let inner = width;
    while (!this.isDamaged && this.readBits(1) === 1) {
      const kind = this.readBits(2);
      this.isDamaged = turns.some((turn) => turn.kind === kind);
      if (kind === 2) {
        turns.push({ kind, bits: 0, width: inner, pixels: new Uint32Array(0) });
      } else if (kind === 3) {
        const count = this.readBits(8) + 1;
        const pixels = this.readPixels(count, 1, false);
        for (let index = 1; index < count; index++) {
          pixels[index] = addPixels(pixels[index], pixels[index - 1]);
        }
        const bits = count > 16 ? 0 : count > 4 ? 1 : count > 2 ? 2 : 3;
        turns.push({ kind, bits, width: inner, pixels });
        inner = getRoundedUp(inner, bits);
      } else {
        const bits = this.readBits(3) + 2;
        const size = getRoundedUp(inner, bits);
        const pixels = this.readPixels(size, getRoundedUp(height, bits), false);
        turns.push({ kind, bits, width: inner, pixels });
      }
    }
    let pixels = this.readPixels(inner, height, true);
    this.isDamaged ||= this.place > this.octets.length * 8;
    if (this.isDamaged) return pixels;
    for (let index = turns.length - 1; index >= 0; index--) {
      pixels = undoTurn(turns[index], pixels, height);
    }
    return pixels;
  }
}

const addPixels = (one: number, other: number) =>
  ((((one & 0xff00ff00) >>> 0) + ((other & 0xff00ff00) >>> 0)) & 0xff00ff00) |
  (((one & 0x00ff00ff) + (other & 0x00ff00ff)) & 0x00ff00ff);

const getAverage = (one: number, other: number) =>
  ((((one ^ other) & 0xfefefefe) >>> 1) + (one & other)) >>> 0;

const getChannel = (pixel: number, shift: number) => (pixel >>> shift) & 255;

const selectPixel = (left: number, above: number, corner: number) => {
  let difference = 0;
  for (let shift = 0; shift < 32; shift += 8) {
    const middle = getChannel(corner, shift);
    difference +=
      Math.abs(getChannel(above, shift) - middle) - Math.abs(getChannel(left, shift) - middle);
  }
  return difference < 0 ? left : above;
};

const clampChannel = (value: number) => (value < 0 ? 0 : value > 255 ? 255 : value);

const addDifference = (left: number, above: number, corner: number) => {
  let pixel = 0;
  for (let shift = 0; shift < 32; shift += 8) {
    const channel = getChannel(left, shift) + getChannel(above, shift) - getChannel(corner, shift);
    pixel |= clampChannel(channel) << shift;
  }
  return pixel;
};

const addHalfDifference = (middle: number, corner: number) => {
  let pixel = 0;
  for (let shift = 0; shift < 32; shift += 8) {
    const channel = getChannel(middle, shift);
    const difference = Math.trunc((channel - getChannel(corner, shift)) / 2);
    pixel |= clampChannel(channel + difference) << shift;
  }
  return pixel;
};

const predictPixel = (
  mode: number,
  left: number,
  above: number,
  right: number,
  corner: number,
): number => {
  switch (mode) {
    case 1:
      return left;
    case 2:
      return above;
    case 3:
      return right;
    case 4:
      return corner;
    case 5:
      return getAverage(getAverage(left, right), above);
    case 6:
      return getAverage(left, corner);
    case 7:
      return getAverage(left, above);
    case 8:
      return getAverage(corner, above);
    case 9:
      return getAverage(above, right);
    case 10:
      return getAverage(getAverage(left, corner), getAverage(above, right));
    case 11:
      return selectPixel(left, above, corner);
    case 12:
      return addDifference(left, above, corner);
    case 13:
      return addHalfDifference(getAverage(left, above), corner);
    default:
      return BLACK;
  }
};

const undoPrediction = (turn: ColorTurn, pixels: Uint32Array): Uint32Array => {
  const width = turn.width;
  const blocks = getRoundedUp(width, turn.bits);
  for (let index = 0; index < pixels.length; index++) {
    const column = index % width;
    const row = (index - column) / width;
    const mode = (turn.pixels[(row >> turn.bits) * blocks + (column >> turn.bits)] >> 8) & 15;
    const predicted =
      index === 0
        ? BLACK
        : row === 0
          ? pixels[index - 1]
          : column === 0
            ? pixels[index - width]
            : predictPixel(
                mode,
                pixels[index - 1],
                pixels[index - width],
                pixels[index - width + 1],
                pixels[index - width - 1],
              );
    pixels[index] = addPixels(pixels[index], predicted);
  }
  return pixels;
};

const getColorDelta = (factor: number, channel: number) =>
  (((factor << 24) >> 24) * ((channel << 24) >> 24)) >> 5;

const undoColorTurn = (turn: ColorTurn, pixels: Uint32Array): Uint32Array => {
  const width = turn.width;
  const blocks = getRoundedUp(width, turn.bits);
  for (let index = 0; index < pixels.length; index++) {
    const column = index % width;
    const row = (index - column) / width;
    const factors = turn.pixels[(row >> turn.bits) * blocks + (column >> turn.bits)];
    const pixel = pixels[index];
    const green = getChannel(pixel, 8);
    const red = (getChannel(pixel, 16) + getColorDelta(factors & 255, green)) & 255;
    const blue =
      (getChannel(pixel, 0) +
        getColorDelta(getChannel(factors, 8), green) +
        getColorDelta(getChannel(factors, 16), red)) &
      255;
    pixels[index] = (pixel & 0xff00ff00) | (red << 16) | blue;
  }
  return pixels;
};

const undoTurn = (turn: ColorTurn, pixels: Uint32Array, height: number): Uint32Array => {
  if (turn.kind === 0) return undoPrediction(turn, pixels);
  if (turn.kind === 1) return undoColorTurn(turn, pixels);
  if (turn.kind === 2) {
    for (let index = 0; index < pixels.length; index++) {
      const green = getChannel(pixels[index], 8);
      pixels[index] = addPixels(pixels[index], (green << 16) | green);
    }
    return pixels;
  }
  const width = turn.width;
  const packed = getRoundedUp(width, turn.bits);
  const size = 8 >> turn.bits;
  const mask = (1 << size) - 1;
  const shown = new Uint32Array(width * height);
  for (let index = 0; index < shown.length; index++) {
    const column = index % width;
    const row = (index - column) / width;
    const green = getChannel(pixels[row * packed + (column >> turn.bits)], 8);
    const entry = (green >> ((column & ((1 << turn.bits) - 1)) * size)) & mask;
    shown[index] = turn.pixels[entry] ?? 0;
  }
  return shown;
};

export const decodeLossless = (
  offsets: ArrayLike<number>,
  octets: Uint8Array,
  width: number,
  height: number,
): Uint8Array | undefined => {
  const decoder = new LosslessDecoder(octets, offsets);
  const pixels = decoder.decode(width, height);
  if (decoder.isDamaged) return undefined;
  const shown = new Uint8Array(pixels.length * 4);
  for (let index = 0; index < pixels.length; index++) {
    shown[index * 4] = getChannel(pixels[index], 16);
    shown[index * 4 + 1] = getChannel(pixels[index], 8);
    shown[index * 4 + 2] = getChannel(pixels[index], 0);
    shown[index * 4 + 3] = getChannel(pixels[index], 24);
  }
  return shown;
};

export const decodeAlpha = (
  offsets: ArrayLike<number>,
  octets: Uint8Array,
  width: number,
  height: number,
): Uint8Array | undefined => {
  if (octets.length === 0) return undefined;
  const method = octets[0] & 3;
  const filter = (octets[0] >> 2) & 3;
  const count = width * height;
  const plain = octets.subarray(1);
  const packed = method === 1 ? decodeLossless(offsets, plain, width, height) : undefined;
  if (method > 1 || (method === 1 ? packed === undefined : plain.length < count)) return undefined;
  const alphas = new Uint8Array(count);
  for (let index = 0; index < count; index++) {
    const column = index % width;
    const isTop = index < width;
    const left = column === 0 ? 0 : alphas[index - 1];
    const above = isTop ? 0 : alphas[index - width];
    const corner = isTop || column === 0 ? 0 : alphas[index - width - 1];
    const predicted =
      filter === 0
        ? 0
        : isTop
          ? left
          : column === 0 || filter === 2
            ? above
            : filter === 1
              ? left
              : clampChannel(left + above - corner);
    alphas[index] = predicted + (packed === undefined ? plain[index] : packed[index * 4 + 1]);
  }
  return alphas;
};

const clampColor = (value: number) => clampChannel(value >> 6);

export const colorFrame = (
  frame: Uint8Array,
  alphas: Uint8Array | undefined,
  width: number,
  height: number,
): Uint8Array => {
  const columns = (width + 15) >> 4;
  const rows = (height + 15) >> 4;
  const right = (width - 1) >> 1;
  const bottom = (height - 1) >> 1;
  const getTint = (plane: number, column: number, row: number) => {
    const near = column >> 1;
    const level = row >> 1;
    const beside = Math.min(right, Math.max(0, near + ((column & 1) === 1 ? 1 : -1)));
    const beyond = Math.min(bottom, Math.max(0, level + ((row & 1) === 1 ? 1 : -1)));
    const start = plane + level * columns * 8;
    const other = plane + beyond * columns * 8;
    const closest = frame[start + near];
    const across = frame[start + beside];
    const down = frame[other + near];
    const middle = (closest + 3 * (across + down) + frame[other + beside] + 8) >> 3;
    return (middle + closest) >> 1;
  };
  const shown = new Uint8Array(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    const column = index % width;
    const row = (index - column) / width;
    const luma = (frame[row * columns * 16 + column] * 19077) >> 8;
    const blueness = getTint(256 * columns * rows, column, row);
    const redness = getTint(320 * columns * rows, column, row);
    shown[index * 4] = clampColor(luma + ((redness * 26149) >> 8) - 14234);
    shown[index * 4 + 1] = clampColor(
      luma - ((blueness * 6419) >> 8) - ((redness * 13320) >> 8) + 8708,
    );
    shown[index * 4 + 2] = clampColor(luma + ((blueness * 33050) >> 8) - 17685);
    shown[index * 4 + 3] = alphas === undefined ? 255 : alphas[index];
  }
  return shown;
};
