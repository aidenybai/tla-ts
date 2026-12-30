import { getTurned, readTurn } from "./wpt-turns";
import type { Picture } from "./wpt-turns";

interface Component {
  id: number;
  across: number;
  down: number;
  table: number;
  /** How many blocks a row holds, with those that only fill up the last unit. */
  stride: number;
  blocks: Int32Array;
  last: number;
}

interface Frame {
  width: number;
  height: number;
  isProgressive: boolean;
  across: number;
  down: number;
  unitsWide: number;
  unitsTall: number;
  components: Component[];
}

interface Codes {
  /** The first code of each length, one past the last one, and where their symbols start. */
  firsts: number[];
  ends: number[];
  starts: number[];
  symbols: Buffer;
}

interface Scan {
  first: number;
  end: number;
  high: number;
  low: number;
}

const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
  13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
  45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

const readCodes = (lengths: Buffer, symbols: Buffer): Codes => {
  const codes: Codes = { firsts: [], ends: [], starts: [], symbols };
  let code = 0;
  let start = 0;
  for (const count of lengths) {
    codes.firsts.push(code);
    codes.ends.push(code + count);
    codes.starts.push(start);
    code = (code + count) * 2;
    start += count;
  }
  return codes;
};

const createReader = (bytes: Buffer, start: number) => {
  let offset = start;
  let held = 0;
  let count = 0;
  const readBit = () => {
    if (count === 0) {
      const isMarker = bytes[offset] === 0xff && bytes[offset + 1] !== 0;
      held = isMarker || offset >= bytes.length ? 0 : bytes[offset];
      if (!isMarker) offset += held === 0xff ? 2 : 1;
      count = 8;
    }
    count -= 1;
    return (held >> count) & 1;
  };
  const readBits = (size: number) => {
    let value = 0;
    for (let index = 0; index < size; index += 1) value = value * 2 + readBit();
    return value;
  };
  return {
    readBit,
    readBits,
    readSigned: (size: number) => {
      const value = readBits(size);
      return size > 0 && value < 2 ** (size - 1) ? value - 2 ** size + 1 : value;
    },
    readSymbol: (codes: Codes) => {
      let code = 0;
      for (let length = 0; length < 16; length += 1) {
        code = code * 2 + readBit();
        if (code < codes.ends[length]) {
          return codes.symbols[codes.starts[length] + code - codes.firsts[length]];
        }
      }
      return 0;
    },
    restart: () => {
      count = 0;
      while (offset < bytes.length && !(bytes[offset] === 0xff && bytes[offset + 1] >= 0xd0)) {
        offset += 1;
      }
      if (bytes[offset + 1] <= 0xd7) offset += 2;
    },
  };
};

type Reader = ReturnType<typeof createReader>;

// https://www.w3.org/Graphics/JPEG/itu-t81.pdf
const refineBlock = (
  reader: Reader,
  codes: Codes,
  scan: Scan,
  blocks: Int32Array,
  base: number,
  skipped: number,
) => {
  const step = 1 << scan.low;
  const refine = (spot: number) => {
    if (reader.readBit() === 1 && (blocks[spot] & step) === 0) {
      blocks[spot] += blocks[spot] > 0 ? step : -step;
    }
  };
  let left = skipped;
  let index = scan.first;
  while (left === 0 && index <= scan.end) {
    const symbol = reader.readSymbol(codes);
    const run = symbol >> 4;
    if ((symbol & 15) === 0 && run < 15) {
      left = (1 << run) + reader.readBits(run);
      break;
    }
    const value = (symbol & 15) === 0 ? 0 : reader.readBit() === 1 ? step : -step;
    let zeros = run;
    while (index <= scan.end) {
      const spot = base + ZIGZAG[index];
      if (blocks[spot] === 0) {
        if (zeros === 0) break;
        zeros -= 1;
      } else refine(spot);
      index += 1;
    }
    if (value !== 0 && index <= scan.end) blocks[base + ZIGZAG[index]] = value;
    index += 1;
  }
  if (left === 0) return 0;
  for (; index <= scan.end; index += 1) {
    if (blocks[base + ZIGZAG[index]] !== 0) refine(base + ZIGZAG[index]);
  }
  return left - 1;
};

const readRuns = (
  reader: Reader,
  codes: Codes,
  scan: Scan,
  blocks: Int32Array,
  base: number,
  skipped: number,
) => {
  if (skipped > 0) return skipped - 1;
  let index = Math.max(1, scan.first);
  while (index <= scan.end) {
    const symbol = reader.readSymbol(codes);
    const run = symbol >> 4;
    const size = symbol & 15;
    if (size === 0 && run < 15) return (1 << run) - 1 + reader.readBits(run);
    index += run;
    if (size > 0) blocks[base + ZIGZAG[index]] = reader.readSigned(size) * (1 << scan.low);
    index += 1;
  }
  return 0;
};

const readScan = (
  frame: Frame,
  reader: Reader,
  scan: Scan,
  parts: { component: Component; direct: Codes; runs: Codes }[],
  interval: number,
) => {
  let skipped = 0;
  const readBlock = (part: (typeof parts)[number], row: number, column: number) => {
    const component = part.component;
    const base = (row * component.stride + column) * 64;
    if (scan.first === 0) {
      if (scan.high === 0) {
        component.last += reader.readSigned(reader.readSymbol(part.direct));
        component.blocks[base] = component.last * (1 << scan.low);
      } else if (reader.readBit() === 1) component.blocks[base] |= 1 << scan.low;
    }
    if (scan.end === 0) return;
    const read = scan.high === 0 ? readRuns : refineBlock;
    skipped = read(reader, part.runs, scan, component.blocks, base, skipped);
  };
  const isAlone = parts.length === 1;
  const only = parts[0].component;
  const wide = isAlone
    ? Math.ceil((frame.width * only.across) / frame.across / 8)
    : frame.unitsWide;
  const tall = isAlone ? Math.ceil((frame.height * only.down) / frame.down / 8) : frame.unitsTall;
  for (let unit = 0; unit < wide * tall; unit += 1) {
    if (interval > 0 && unit > 0 && unit % interval === 0) {
      reader.restart();
      skipped = 0;
      for (const part of parts) part.component.last = 0;
    }
    const row = Math.floor(unit / wide);
    const column = unit % wide;
    if (isAlone) {
      readBlock(parts[0], row, column);
      continue;
    }
    for (const part of parts) {
      const component = part.component;
      for (let block = 0; block < component.across * component.down; block += 1) {
        const inRow = Math.floor(block / component.across);
        const inColumn = block % component.across;
        readBlock(part, row * component.down + inRow, column * component.across + inColumn);
      }
    }
  }
};

const WAVES = Array.from({ length: 64 }, (_value, index) => {
  const place = index >> 3;
  const rate = index & 7;
  return (rate === 0 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos(((2 * place + 1) * rate * Math.PI) / 16);
});

const getPlane = (component: Component, table: readonly number[]) => {
  const width = component.stride * 8;
  const plane = new Uint8ClampedArray(component.blocks.length);
  const halves = new Float64Array(64);
  for (let base = 0; base < component.blocks.length; base += 64) {
    for (let row = 0; row < 8; row += 1) {
      for (let place = 0; place < 8; place += 1) {
        let sum = 0;
        for (let rate = 0; rate < 8; rate += 1) {
          const spot = row * 8 + rate;
          sum += component.blocks[base + spot] * table[spot] * WAVES[place * 8 + rate];
        }
        halves[row * 8 + place] = sum;
      }
    }
    const block = base / 64;
    const left = (block % component.stride) * 8;
    const top = Math.floor(block / component.stride) * 8;
    for (let row = 0; row < 8; row += 1) {
      for (let column = 0; column < 8; column += 1) {
        let sum = 128;
        for (let rate = 0; rate < 8; rate += 1) {
          sum += halves[rate * 8 + column] * WAVES[row * 8 + rate];
        }
        plane[(top + row) * width + left + column] = sum;
      }
    }
  }
  return plane;
};

const readFrame = (segment: Buffer, isProgressive: boolean): Frame => {
  const height = segment.readUInt16BE(1);
  const width = segment.readUInt16BE(3);
  const rows = Array.from({ length: segment[5] }, (_value, index) =>
    segment.subarray(6 + index * 3, 9 + index * 3),
  );
  const across = Math.max(...rows.map((row) => row[1] >> 4));
  const down = Math.max(...rows.map((row) => row[1] & 15));
  const unitsWide = Math.ceil(width / (8 * across));
  const unitsTall = Math.ceil(height / (8 * down));
  const components = rows.map((row) => {
    const stride = unitsWide * (row[1] >> 4);
    const blocks = new Int32Array(stride * unitsTall * (row[1] & 15) * 64);
    return {
      id: row[0],
      across: row[1] >> 4,
      down: row[1] & 15,
      table: row[2],
      stride,
      blocks,
      last: 0,
    };
  });
  return { width, height, isProgressive, across, down, unitsWide, unitsTall, components };
};

const getColors = (frame: Frame, tables: Map<number, number[]>, isMixed: boolean) => {
  const planes = frame.components.map((component) =>
    getPlane(component, tables.get(component.table) ?? []),
  );
  const octets = new Uint8ClampedArray(frame.width * frame.height * 4);
  for (let spot = 0; spot < frame.width * frame.height; spot += 1) {
    const row = Math.floor(spot / frame.width);
    const column = spot % frame.width;
    const values = frame.components.map((component, index) => {
      const inRow = Math.floor((row * component.down) / frame.down);
      const inColumn = Math.floor((column * component.across) / frame.across);
      return planes[index][inRow * component.stride * 8 + inColumn];
    });
    const light = values[0];
    const blue = (values[1] ?? 128) - 128;
    const red = (values[2] ?? 128) - 128;
    octets.set(
      isMixed
        ? [light + 1.402 * red, light - 0.344136 * blue - 0.714136 * red, light + 1.772 * blue, 255]
        : [...values, 255],
      spot * 4,
    );
  }
  return new Uint8Array(octets.buffer);
};

export const decodeJpeg = (jpeg: Buffer): Picture | undefined => {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) return undefined;
  const tables = new Map<number, number[]>();
  const codes = new Map<number, Codes>();
  let frame: Frame | undefined;
  let interval = 0;
  let turn = 1;
  let isMixed = true;
  let offset = 2;
  while (offset + 4 <= jpeg.length) {
    const marker = jpeg[offset + 1];
    if (jpeg[offset] !== 0xff || marker === 0 || marker === 0xff || (marker & 0xf8) === 0xd0) {
      offset += 1;
      continue;
    }
    if (marker === 0xd9) break;
    const end = offset + 2 + jpeg.readUInt16BE(offset + 2);
    const segment = jpeg.subarray(offset + 4, end);
    offset = end;
    if (marker === 0xe1 && segment.toString("latin1", 0, 6) === "Exif\0\0") {
      turn = readTurn(segment.subarray(6));
    }
    if (marker === 0xee && segment.toString("latin1", 0, 5) === "Adobe") isMixed = segment[11] > 0;
    if (marker === 0xdd) interval = segment.readUInt16BE(0);
    if (marker === 0xdb) {
      for (let place = 0; place < segment.length;) {
        const size = segment[place] >> 4 === 0 ? 1 : 2;
        const table = Array.from({ length: 64 }, () => 0);
        for (let index = 0; index < 64; index += 1) {
          table[ZIGZAG[index]] = segment.readUIntBE(place + 1 + index * size, size);
        }
        tables.set(segment[place] & 15, table);
        place += 1 + 64 * size;
      }
    }
    if (marker === 0xc4) {
      for (let place = 0; place < segment.length;) {
        const lengths = segment.subarray(place + 1, place + 17);
        const count = lengths.reduce((sum, length) => sum + length, 0);
        const symbols = segment.subarray(place + 17, place + 17 + count);
        codes.set(segment[place], readCodes(lengths, symbols));
        place += 17 + count;
      }
    }
    if (marker >= 0xc0 && marker <= 0xc2) frame = readFrame(segment, marker === 0xc2);
    if (marker === 0xda && frame !== undefined) {
      const count = segment[0];
      const none = readCodes(Buffer.alloc(16), Buffer.alloc(0));
      const parts = frame.components.flatMap((component) => {
        for (let index = 0; index < count; index += 1) {
          const choice = segment[2 + index * 2];
          if (segment[1 + index * 2] !== component.id) continue;
          component.last = 0;
          const direct = codes.get(choice >> 4) ?? none;
          return [{ component, direct, runs: codes.get(16 + (choice & 15)) ?? none }];
        }
        return [];
      });
      const tail = segment.subarray(1 + count * 2);
      const scan = frame.isProgressive
        ? { first: tail[0], end: tail[1], high: tail[2] >> 4, low: tail[2] & 15 }
        : { first: 0, end: 63, high: 0, low: 0 };
      readScan(frame, createReader(jpeg, offset), scan, parts, interval);
    }
  }
  if (frame === undefined || ![1, 3].includes(frame.components.length)) return undefined;
  const octets = getColors(frame, tables, isMixed || frame.components.length === 1);
  return getTurned({ width: frame.width, height: frame.height, octets }, turn);
};
