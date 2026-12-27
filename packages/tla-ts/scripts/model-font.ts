const EM_UNITS = 1000;
const ADVANCE = 500;
const ASCENT = 1000;
const DESCENT = 200;
const LAST_CODE_POINT = 0x10ffff;
const BLANKS = [0x20, 0xa0, 0x3000];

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

const getBoxGlyph = () =>
  Buffer.concat([
    getShorts(1, 0, -DESCENT, ADVANCE, ASCENT, 3, 0),
    Buffer.from([1, 1, 1, 1]),
    getShorts(0, 0, ADVANCE, 0),
    getShorts(-DESCENT, ASCENT + DESCENT, 0, -ASCENT - DESCENT),
  ]);

const getCharacterMap = () => {
  const groups: number[] = [];
  let start = 0x21;
  for (const blank of [...BLANKS.slice(1), LAST_CODE_POINT + 1]) {
    groups.push(start, blank - 1, 2);
    if (blank <= LAST_CODE_POINT) groups.push(blank, blank, 1);
    start = blank + 1;
  }
  const all = [BLANKS[0], BLANKS[0], 1, ...groups];
  return Buffer.concat([
    getShorts(0, 1, 3, 10),
    getLongs(12),
    getShorts(13, 0),
    getLongs(16 + all.length * 4, 0, all.length / 3, ...all),
  ]);
};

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
  const box = getBoxGlyph();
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
    ASCENT / 2,
    ASCENT,
    0,
    0x20,
    0,
  );
  const tables: [string, Buffer][] = [
    ["OS/2", metrics],
    ["cmap", getCharacterMap()],
    ["glyf", Buffer.concat([box, box])],
    [
      "head",
      Buffer.concat([
        getLongs(0x10000, 0x10000, 0, 0x5f0f3cf5),
        getShorts(3, EM_UNITS),
        getLongs(0, 0, 0, 0),
        getShorts(0, -DESCENT, ADVANCE, ASCENT, 0, 8, 2, 1, 0),
      ]),
    ],
    [
      "hhea",
      getShorts(1, 0, ASCENT, -DESCENT, 0, ADVANCE, 0, 0, ADVANCE, 1, 0, 0, 0, 0, 0, 0, 0, 3),
    ],
    ["hmtx", getShorts(ADVANCE, 0, ADVANCE, 0, ADVANCE, 0)],
    ["loca", getLongs(0, box.length, box.length, box.length * 2)],
    [
      "maxp",
      Buffer.concat([getLongs(0x10000), getShorts(3, 4, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)]),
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
