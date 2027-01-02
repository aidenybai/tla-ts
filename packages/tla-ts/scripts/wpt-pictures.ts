import { inflateSync } from "node:zlib";
import { decodeJpeg } from "./wpt-jpegs";
import { applyDisplayP3, applyProfile } from "./wpt-profiles";
import { getTurned, readTurn } from "./wpt-turns";
import type { Picture } from "./wpt-turns";

const PNG_SIGNATURE = "\x89PNG\r\n\x1a\n";
interface Pass {
  left: number;
  top: number;
  across: number;
  down: number;
}

const WHOLE_PASS: readonly Pass[] = [{ left: 0, top: 0, across: 1, down: 1 }];
// https://www.w3.org/TR/png-3/#8Interlace
const LACED_PASSES: readonly Pass[] = [
  { left: 0, top: 0, across: 8, down: 8 },
  { left: 4, top: 0, across: 8, down: 8 },
  { left: 0, top: 4, across: 4, down: 8 },
  { left: 2, top: 0, across: 4, down: 4 },
  { left: 0, top: 2, across: 2, down: 4 },
  { left: 1, top: 0, across: 2, down: 2 },
  { left: 0, top: 1, across: 1, down: 2 },
];
// https://www.w3.org/TR/png-3/#cICP-chunk
const DISPLAY_P3_CODES = "12,13,0,1";
const PNG_CHANNELS = new Map([
  [0, 1],
  [2, 3],
  [3, 1],
  [4, 2],
  [6, 4],
]);

const getPaeth = (left: number, above: number, corner: number) => {
  const estimate = left + above - corner;
  const offLeft = Math.abs(estimate - left);
  const offAbove = Math.abs(estimate - above);
  const offCorner = Math.abs(estimate - corner);
  if (offLeft <= offAbove && offLeft <= offCorner) return left;
  return offAbove <= offCorner ? above : corner;
};

const decodePng = (png: Buffer): Picture | undefined => {
  if (png.toString("latin1", 0, 8) !== PNG_SIGNATURE) return undefined;
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const depth = png[24];
  const kind = png[25];
  const channels = PNG_CHANNELS.get(kind);
  if (channels === undefined) return undefined;
  const parts: Buffer[] = [];
  let palette: Buffer = Buffer.alloc(0);
  let clearness: Buffer | undefined;
  let profile: Buffer | undefined;
  let codes = "";
  let turn = 1;
  let offset = 8;
  while (offset + 8 < png.length) {
    const size = png.readUInt32BE(offset);
    const name = png.toString("latin1", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + size);
    if (name === "IDAT") parts.push(data);
    if (name === "PLTE") palette = data;
    if (name === "tRNS") clearness = data;
    if (name === "iCCP") profile = data;
    if (name === "cICP") codes = [...data].join();
    if (name === "eXIf" && parts.length === 0) turn = readTurn(data);
    offset += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const step = Math.max(1, (channels * depth) >> 3);
  const most = 2 ** depth - 1;
  const octets = new Uint8Array(width * height * 4);
  let start = 0;
  for (const pass of png[28] === 0 ? WHOLE_PASS : LACED_PASSES) {
    const columns = Math.ceil((width - pass.left) / pass.across);
    const lines = columns > 0 ? Math.max(0, Math.ceil((height - pass.top) / pass.down)) : 0;
    const stride = Math.ceil((columns * channels * depth) / 8);
    const rows = new Uint8Array(stride * lines);
    for (let row = 0; row < lines; row += 1) {
      const filter = raw[start + row * (stride + 1)];
      for (let index = 0; index < stride; index += 1) {
        const spot = row * stride + index;
        const left = index >= step ? rows[spot - step] : 0;
        const above = row > 0 ? rows[spot - stride] : 0;
        const corner = index >= step && row > 0 ? rows[spot - stride - step] : 0;
        const guess = [0, left, above, (left + above) >> 1, getPaeth(left, above, corner)][filter];
        rows[spot] = raw[start + row * (stride + 1) + 1 + index] + guess;
      }
    }
    const getSample = (row: number, index: number) => {
      const bit = index * depth;
      const spot = row * stride + (bit >> 3);
      if (depth === 16) return rows[spot] * 256 + rows[spot + 1];
      return (rows[spot] >> (8 - depth - (bit % 8))) & most;
    };
    for (let row = 0; row < lines; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const samples = Array.from({ length: channels }, (_value, index) =>
          getSample(row, column * channels + index),
        );
        const spot = ((pass.top + row * pass.down) * width + pass.left + column * pass.across) * 4;
        if (kind === 3) {
          octets.set(palette.subarray(samples[0] * 3, samples[0] * 3 + 3), spot);
          octets[spot + 3] = clearness?.[samples[0]] ?? 255;
          continue;
        }
        const isGray = channels < 3;
        const isClear =
          clearness !== undefined &&
          samples.every((sample, index) => sample === clearness.readUInt16BE(index * 2));
        const levels = samples.map((sample) => Math.round((sample / most) * 255));
        octets[spot] = levels[0];
        octets[spot + 1] = isGray ? levels[0] : levels[1];
        octets[spot + 2] = isGray ? levels[0] : levels[2];
        octets[spot + 3] = isClear ? 0 : channels % 2 === 0 ? levels[channels - 1] : 255;
      }
    }
    start += lines * (stride + 1);
  }
  if (codes === DISPLAY_P3_CODES) applyDisplayP3(octets);
  if (codes === "" && profile !== undefined && (channels > 2 || kind === 3))
    applyProfile(octets, profile);
  return getTurned({ width, height, octets }, turn);
};

const MOST_CODES = 4096;

/** The places in the palette that the codes of a GIF's image stand for (https://www.w3.org/Graphics/GIF/spec-gif89a.txt, appendix F). */
const unpackGif = (data: Buffer, least: number, count: number) => {
  const reset = 2 ** least;
  const places = new Uint8Array(count);
  const befores = new Uint16Array(MOST_CODES);
  const lasts = new Uint8Array(MOST_CODES);
  const sizes = new Uint16Array(MOST_CODES);
  for (let code = 0; code < reset; code += 1) {
    lasts[code] = code;
    sizes[code] = 1;
  }
  const writeCode = (code: number, end: number) => {
    let rest = code;
    for (let spot = end - 1; spot >= end - sizes[code]; spot -= 1) {
      if (spot < count) places[spot] = lasts[rest];
      rest = befores[rest];
    }
    return places[end - sizes[code]];
  };
  let next = reset + 2;
  let width = least + 1;
  let prior = -1;
  let filled = 0;
  for (let bit = 0; bit + width <= data.length * 8 && filled < count;) {
    let code = 0;
    for (let index = 0; index < width; index += 1) {
      code += ((data[(bit + index) >> 3] >> ((bit + index) & 7)) & 1) << index;
    }
    bit += width;
    if (code === reset + 1) break;
    if (code === reset) {
      next = reset + 2;
      width = least + 1;
      prior = -1;
      continue;
    }
    const isNew = prior >= 0 && next < MOST_CODES;
    if (isNew) {
      befores[next] = prior;
      sizes[next] = sizes[prior] + 1;
    }
    if (isNew && code === next) lasts[next] = places[filled - sizes[prior]];
    const first = writeCode(code, filled + sizes[code]);
    if (isNew) {
      lasts[next] = first;
      next += 1;
    }
    if (next === 2 ** width && width < 12) width += 1;
    filled += sizes[code];
    prior = code;
  }
  return places;
};

const GIF_ROWS: readonly Pass[] = [
  { left: 0, top: 0, across: 1, down: 8 },
  { left: 0, top: 4, across: 1, down: 8 },
  { left: 0, top: 2, across: 1, down: 4 },
  { left: 0, top: 1, across: 1, down: 2 },
];

const decodeGif = (gif: Buffer): Picture | undefined => {
  if (gif.toString("latin1", 0, 4) !== "GIF8") return undefined;
  const width = gif.readUInt16LE(6);
  const height = gif.readUInt16LE(8);
  const getTableSize = (flags: number) => (flags & 128 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  const octets = new Uint8Array(width * height * 4);
  let offset = 13 + getTableSize(gif[10]);
  const shared = gif.subarray(13, offset);
  let clear = -1;
  let isDone = false;
  const readBlocks = () => {
    const blocks: Buffer[] = [];
    while (offset < gif.length && gif[offset] !== 0) {
      blocks.push(gif.subarray(offset + 1, offset + 1 + gif[offset]));
      offset += gif[offset] + 1;
    }
    offset += 1;
    return Buffer.concat(blocks);
  };
  while (offset < gif.length && gif[offset] !== 0x3b) {
    if (gif[offset] === 0x21) {
      const isControl = gif[offset + 1] === 0xf9;
      offset += 2;
      const block = readBlocks();
      if (isControl) clear = block[0] & 1 ? block[3] : -1;
      continue;
    }
    if (gif[offset] !== 0x2c) break;
    if (isDone) return undefined;
    const left = gif.readUInt16LE(offset + 1);
    const top = gif.readUInt16LE(offset + 3);
    const columns = gif.readUInt16LE(offset + 5);
    const lines = gif.readUInt16LE(offset + 7);
    const flags = gif[offset + 9];
    const size = getTableSize(flags);
    const colors = size > 0 ? gif.subarray(offset + 10, offset + 10 + size) : shared;
    const least = gif[offset + 10 + size];
    offset += 11 + size;
    const places = unpackGif(readBlocks(), least, columns * lines);
    let line = 0;
    for (const pass of flags & 64 ? GIF_ROWS : WHOLE_PASS) {
      for (let row = pass.top; row < lines; row += pass.down) {
        for (let column = 0; column < columns; column += 1) {
          const place = places[line * columns + column];
          if (place === clear || top + row >= height || left + column >= width) continue;
          const spot = ((top + row) * width + left + column) * 4;
          octets.set(colors.subarray(place * 3, place * 3 + 3), spot);
          octets[spot + 3] = 255;
        }
        line += 1;
      }
    }
    isDone = true;
  }
  return isDone ? { width, height, octets } : undefined;
};

export const decodePicture = (bytes: Buffer) =>
  decodePng(bytes) ?? decodeGif(bytes) ?? decodeJpeg(bytes);
