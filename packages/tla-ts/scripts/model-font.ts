const EM_UNITS = 1000;
const ADVANCE = 500;
const ASCENT = 900;
const DESCENT = 200;
const BLANK = 1;
const BOX = 2;
const WIDE_BLANK = 3;
const WIDE_BOX = 4;
const GLYPH_RANGES = [
  [0x20, 0x20, BLANK],
  [0x21, 0x9f, BOX],
  [0xa0, 0xa0, BLANK],
  [0xa1, 0x2e7f, BOX],
  [0x2e80, 0x2fff, WIDE_BOX],
  [0x3000, 0x3000, WIDE_BLANK],
  [0x3001, 0xd7af, WIDE_BOX],
  [0xd7b0, 0xf8ff, BOX],
  [0xf900, 0xfaff, WIDE_BOX],
  [0xfb00, 0xfeff, BOX],
  [0xff00, 0xff60, WIDE_BOX],
  [0xff61, 0x1ffff, BOX],
  [0x20000, 0x3ffff, WIDE_BOX],
  [0x40000, 0x10ffff, BOX],
].flat();

const getBytes = (size: number, values: readonly number[]) => {
  const bytes = Buffer.alloc(values.length * size);
  for (const [index, value] of values.entries()) {
    if (size === 2) bytes.writeUInt16BE(value & 0xffff, index * 2);
    else bytes.writeUInt32BE(value >>> 0, index * 4);
  }
  return bytes;
};

const getShorts = (...values: number[]) => getBytes(2, values);
const getLongs = (...values: number[]) => getBytes(4, values);

const getBoxGlyph = (advance: number) =>
  Buffer.concat([
    getShorts(1, 0, -DESCENT, advance, ASCENT, 3, 0),
    Buffer.from([1, 1, 1, 1]),
    getShorts(0, 0, advance, 0),
    getShorts(-DESCENT, ASCENT + DESCENT, 0, -ASCENT - DESCENT),
  ]);

const getCharacterMap = () =>
  Buffer.concat([
    getShorts(0, 1, 3, 10),
    getLongs(12),
    getShorts(13, 0),
    getLongs(16 + GLYPH_RANGES.length * 4, 0, GLYPH_RANGES.length / 3, ...GLYPH_RANGES),
  ]);

const getNames = () => {
  const text = Buffer.from("ModelDefault", "utf16le").swap16();
  const ids = [1, 2, 4, 6];
  return Buffer.concat([
    getShorts(0, ids.length, 6 + 12 * ids.length),
    ...ids.map((id) => getShorts(3, 1, 0x409, id, text.length, 0)),
    text,
  ]);
};

const getChecksum = (bytes: Buffer) => {
  const padded = Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
  let sum = 0;
  for (let offset = 0; offset < padded.length; offset += 4) {
    sum = (sum + padded.readUInt32BE(offset)) >>> 0;
  }
  return sum;
};

export const getModelFont = () => {
  const box = getBoxGlyph(ADVANCE);
  const wideBox = getBoxGlyph(EM_UNITS);
  const metrics = getShorts(
    3,
    ADVANCE,
    400,
    5,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    0x40,
    0x20,
    0xffff,
    ASCENT,
    -DESCENT,
    0,
    ASCENT,
    DESCENT,
    0,
    0,
    0,
    0,
    EM_UNITS / 2,
    ASCENT,
    0,
    0x20,
    0,
  );
  const tables: [string, Buffer][] = [
    ["OS/2", metrics],
    ["cmap", getCharacterMap()],
    ["glyf", Buffer.concat([box, box, wideBox])],
    [
      "head",
      Buffer.concat([
        getLongs(0x10000, 0x10000, 0, 0x5f0f3cf5),
        getShorts(3, EM_UNITS),
        getLongs(0, 0, 0, 0),
        getShorts(0, -DESCENT, EM_UNITS, ASCENT, 0, 8, 2, 1, 0),
      ]),
    ],
    [
      "hhea",
      getShorts(1, 0, ASCENT, -DESCENT, 0, EM_UNITS, 0, 0, EM_UNITS, 1, 0, 0, 0, 0, 0, 0, 0, 5),
    ],
    ["hmtx", getShorts(ADVANCE, 0, ADVANCE, 0, ADVANCE, 0, EM_UNITS, 0, EM_UNITS, 0)],
    [
      "loca",
      getLongs(
        0,
        box.length,
        box.length,
        box.length * 2,
        box.length * 2,
        box.length * 2 + wideBox.length,
      ),
    ],
    [
      "maxp",
      Buffer.concat([getLongs(0x10000), getShorts(5, 4, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)]),
    ],
    ["name", getNames()],
    ["post", getLongs(0x30000, 0, 0, 0, 0, 0, 0, 0)],
  ];
  let offset = 12 + 16 * tables.length;
  const directory: Buffer[] = [getLongs(0x10000), getShorts(tables.length, 128, 3, 32)];
  const contents: Buffer[] = [];
  for (const [tag, bytes] of tables) {
    directory.push(Buffer.from(tag), getLongs(getChecksum(bytes), offset, bytes.length));
    const padding = Buffer.alloc((4 - (bytes.length % 4)) % 4);
    contents.push(bytes, padding);
    offset += bytes.length + padding.length;
  }
  return Buffer.concat([...directory, ...contents]);
};
