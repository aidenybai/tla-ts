import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const getShorts = (...values: number[]) =>
  values.flatMap((value) => [(value >> 8) & 255, value & 255]);

const getBytes = (octets: number[]) => getSequence(Uint8Array.from(octets));

const getLongs = (...values: number[]) => values.flatMap((value) => getShorts(0, value));

const getNumbers = (...values: number[]) => values.map((value) => value + 139);

const getTold = (pieces: string) =>
  `ConcatMap(${pieces}, LAMBDA piece : ConcatMap(piece.points, LAMBDA p : CssNumberText(p[1]) \\o <<44>> \\o CssNumberText(p[2]) \\o <<32>>))`;

const checkPieces = async (pieces: string, expected: string) =>
  expect(await print([`${getTold(pieces)} = N("${expected} ")`], { isNative: false })).toEqual([
    "TRUE",
  ]);

const getScript = (script: number[], subroutine: number[]) => {
  const index = [...getShorts(1), 1, 1, subroutine.length + 1, ...subroutine];
  const bytes = getBytes([...script, ...index]);
  return `FontScriptRun(${bytes}, ${script.length}, ${script.length}, [frames |-> <<<<0, ${script.length}>>>>, stack |-> <<>>, hints |-> 0, p |-> <<PosZero, PosZero>>, pieces |-> <<>>, isDone |-> FALSE]).pieces`;
};

it("draws the lines and curves of a PostScript glyph", () =>
  checkPieces(
    getScript(
      [...getNumbers(10, 20), 21, ...getNumbers(50, 40), 6, ...getNumbers(1, 2, 3, 4), 30, 14],
      [],
    ),
    "10,20 60,20 60,60 60,61 62,64 66,64",
  ));

it("calls subroutines and skips the masks of hints", () =>
  checkPieces(
    getScript(
      [
        ...getNumbers(5, 5, 5, 5),
        18,
        ...getNumbers(5, 5),
        19,
        255,
        ...getNumbers(7),
        22,
        ...getNumbers(-107),
        10,
        14,
      ],
      [...getNumbers(1, 2), 5, 11],
    ),
    "7,0 8,2",
  ));

it("flexes a curve back to its start", () =>
  checkPieces(
    getScript([...getNumbers(0), 22, ...getNumbers(10, 20, 5, 30, 40, 50, 60), 12, 34, 14], []),
    "0,0 10,0 30,5 60,5 100,5 150,0 210,0",
  ));

const TRIANGLE_FLAGS = [11, 1, 20 + 0b110000 + 2];

const getTransformed = (boxes: number) => {
  const contours = getShorts(0, 1, -1);
  const points = [3];
  const hops = [100, 50, 0x5f, 0];
  const parts = [...getShorts(0x0002, 1), 4, 252];
  const streams = [
    contours,
    points,
    TRIANGLE_FLAGS,
    hops,
    parts,
    [boxes, 0, 0, 0, ...getShorts(0, 0, 0, 0)],
    [],
  ];
  return [
    ...getShorts(0, 0, 3, 0),
    ...getLongs(...streams.map((stream) => stream.length)),
    ...streams.flat(),
  ];
};

it("restores the glyphs of a WOFF 2 table", async () => {
  const table = getBytes(getTransformed(0b00100000));
  const font = `[bytes |-> Repeat(0, 50) \\o <<0, 1, 0, 0>> \\o FoldLeftSeq(list) \\o ConcatMap(<<0, 0, Len(list[2]), Len(list[2]) + Len(list[3])>>, LAMBDA at : <<0, 0>> \\o FontBytes(at)), tables |-> (N("head") :> [at |-> 0]) @@ (N("glyf") :> [at |-> 54]) @@ (N("loca") :> [at |-> 54 + Len(list[2]) + Len(list[3])])]`;
  const getGlyph = (glyph: number) =>
    `LET list == FontGlyphsOf(${table}, 0) IN GlyphPieces(${font}, ${glyph}, 0)`;
  await checkPieces(getGlyph(1), "100,0 100,50 46,66 100,0");
  await checkPieces(getGlyph(2), "104,-4 104,46 50,62 104,-4");
});

it("refuses a composite glyph without a box, and an empty one with one", async () => {
  const outcomes = await print(
    [0, 0b10100000, 0b00100000].map(
      (boxes) => `FontGlyphsOf(${getBytes(getTransformed(boxes))}, 0) = Absent`,
    ),
    { isNative: false },
  );
  expect(outcomes).toEqual(["TRUE", "TRUE", "FALSE"]);
});

it("refuses numbers with leading zeros, or of more than 32 bits", async () => {
  const numbers = [
    [0x3f],
    [0x81, 0],
    [0x80, 0x3f],
    [0x90, 0x80, 0x80, 0x80, 0],
    [0x81, 0x80, 0x80, 0x80, 0x80, 0],
  ];
  const outcomes = await print(
    numbers.map(
      (bytes) =>
        `LET got == FontBase128(${getBytes(bytes)}, 0) IN IF got = Absent THEN 0 - 1 ELSE got.v`,
    ),
    { isNative: false },
  );
  expect(outcomes).toEqual(["63", "128", "-1", "-1", "-1"]);
});
