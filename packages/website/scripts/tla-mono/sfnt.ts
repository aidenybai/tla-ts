import { FontBuildError } from "../../src/lib/errors";

const HEADER_LENGTH = 12;
const RECORD_LENGTH = 16;
const WINDOWS = [3, 1, 0x409];

export interface Glyph {
  outline: Buffer;
  advance: number;
  bearing: number;
}

export interface TintedGlyph {
  glyph: number;
  source: number;
  color: number;
}

export type Tables = Map<string, Buffer>;

export const packWords = (words: readonly number[]) => {
  const packed = Buffer.alloc(2 * words.length);
  for (let index = 0; index < words.length; index++)
    packed.writeUInt16BE(words[index] & 0xffff, 2 * index);
  return packed;
};

export const getTable = (tables: Tables, tag: string) => {
  const table = tables.get(tag);
  if (!table) throw new FontBuildError(`The base font has no ${tag} table.`);
  return table;
};

export const readTables = (font: Buffer): Tables =>
  new Map(
    Array.from({ length: font.readUInt16BE(4) }, (_table, index) => {
      const record = HEADER_LENGTH + RECORD_LENGTH * index;
      const start = font.readUInt32BE(record + 8);
      return [
        font.toString("latin1", record, record + 4),
        Buffer.from(font.subarray(start, start + font.readUInt32BE(record + 12))),
      ];
    }),
  );

// The WOFF2 encoder computes the checksums and the binary search fields.
export const writeTables = (tables: Tables) => {
  const entries = [...tables].sort((left, right) => (left[0] < right[0] ? -1 : 1));
  const directory = Buffer.alloc(HEADER_LENGTH + RECORD_LENGTH * entries.length);
  directory.writeUInt32BE(0x00010000, 0);
  directory.writeUInt16BE(entries.length, 4);
  const contents: Buffer[] = [];
  let end = directory.length;
  for (let index = 0; index < entries.length; index++) {
    const table = entries[index][1];
    const record = HEADER_LENGTH + RECORD_LENGTH * index;
    directory.write(entries[index][0], record, "latin1");
    directory.writeUInt32BE(end, record + 8);
    directory.writeUInt32BE(table.length, record + 12);
    const padding = -table.length & 3;
    contents.push(table, Buffer.alloc(padding));
    end += table.length + padding;
  }
  return Buffer.concat([directory, ...contents]);
};

export const readGlyphs = (tables: Tables): Glyph[] => {
  const locations = getTable(tables, "loca");
  const outlines = getTable(tables, "glyf");
  const metrics = getTable(tables, "hmtx");
  const isLong = getTable(tables, "head").readUInt16BE(50) === 1;
  const metricCount = getTable(tables, "hhea").readUInt16BE(34);
  const getLocation = (index: number) =>
    isLong ? locations.readUInt32BE(4 * index) : 2 * locations.readUInt16BE(2 * index);
  return Array.from({ length: getTable(tables, "maxp").readUInt16BE(4) }, (_glyph, index) => ({
    outline: outlines.subarray(getLocation(index), getLocation(index + 1)),
    advance: metrics.readUInt16BE(4 * Math.min(index, metricCount - 1)),
    bearing: metrics.readInt16BE(
      index < metricCount ? 4 * index + 2 : 4 * metricCount + 2 * (index - metricCount),
    ),
  }));
};

export const writeGlyphs = (tables: Tables, glyphs: readonly Glyph[]) => {
  const locations = Buffer.alloc(4 * (glyphs.length + 1));
  const outlines: Buffer[] = [];
  let end = 0;
  for (let index = 0; index < glyphs.length; index++) {
    const outline = glyphs[index].outline;
    const padding = -outline.length & 3;
    outlines.push(outline, Buffer.alloc(padding));
    end += outline.length + padding;
    locations.writeUInt32BE(end, 4 * (index + 1));
  }
  tables.set("loca", locations);
  tables.set("glyf", Buffer.concat(outlines));
  tables.set("hmtx", packWords(glyphs.flatMap((glyph) => [glyph.advance, glyph.bearing])));
  getTable(tables, "head").writeUInt16BE(1, 50);
  getTable(tables, "hhea").writeUInt16BE(glyphs.length, 34);
  const profile = getTable(tables, "maxp");
  profile.writeUInt16BE(glyphs.length, 4);
  for (const offset of [6, 8]) profile.copyWithin(offset + 4, offset, offset + 2);
  profile.writeUInt16BE(1, 28);
  profile.writeUInt16BE(1, 30);
};

export const drawPolygon = (points: readonly number[][]): Buffer => {
  const horizontal = points.map((point) => point[0]);
  const vertical = points.map((point) => point[1]);
  const getSteps = (values: number[]) =>
    values.map((value, index) => value - (values[index - 1] ?? 0));
  return Buffer.concat([
    packWords([
      1,
      Math.min(...horizontal),
      Math.min(...vertical),
      Math.max(...horizontal),
      Math.max(...vertical),
      points.length - 1,
      0,
    ]),
    Buffer.alloc(points.length, 1),
    packWords([...getSteps(horizontal), ...getSteps(vertical)]),
  ]);
};

export const createReference = (glyphs: readonly Glyph[], source: number): Glyph => {
  const glyph = glyphs[source];
  if (glyph.outline.length === 0) return glyph;
  return {
    ...glyph,
    outline: Buffer.concat([
      packWords([-1]),
      glyph.outline.subarray(2, 10),
      packWords([2, source, 0]),
    ]),
  };
};

export const encodeTints = (tinted: readonly TintedGlyph[]) =>
  Buffer.concat([
    packWords([0, tinted.length, 0, 14, 0, 14 + 6 * tinted.length, tinted.length]),
    packWords(tinted.flatMap((entry, index) => [entry.glyph, index, 1])),
    packWords(tinted.flatMap((entry) => [entry.source, entry.color])),
  ]);

export const encodePalettes = (light: readonly string[], dark: readonly string[]) => {
  const colors = [...light, ...dark];
  const end = 28 + 4 * colors.length;
  return Buffer.concat([
    packWords([1, light.length, 2, colors.length, 0, 28, 0, light.length, 0, end, 0, 0, 0, 0]),
    ...colors.map((color) => Buffer.from([...Buffer.from(color, "hex").reverse(), 0xff])),
    packWords([0, 1, 0, 2]),
  ]);
};

export const encodeNames = (names: readonly [number, string][]) => {
  const records: number[] = [];
  const texts: Buffer[] = [];
  let end = 0;
  for (const [nameId, name] of names) {
    const text = Buffer.from(name, "utf16le").swap16();
    records.push(...WINDOWS, nameId, text.length, end);
    texts.push(text);
    end += text.length;
  }
  return Buffer.concat([packWords([0, names.length, 6 + 12 * names.length, ...records]), ...texts]);
};
