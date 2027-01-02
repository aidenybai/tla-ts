import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const HEADER = "<<137, 80, 78, 71, 13, 10, 26, 10>>";
const TAGS = "<<73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0>>";
const getChunk = (name: string, data: string) =>
  `(<<0, 0, 0, Len(${data})>> \\o N("${name}") \\o ${data} \\o <<0, 0, 0, 0>>)`;
const SIZE = getChunk("IHDR", "<<0, 0, 0, 3, 0, 0, 0, 2, 8, 6, 0, 0, 0>>");
const PIXELS = getChunk("IDAT", "<<0>>");
const TURN = getChunk("eXIf", TAGS);

// https://drafts.csswg.org/css-images-3/#url-metadata
it("reads the EXIF tags of a PNG that come before its pixels", async () => {
  const getTurn = (chunks: string[]) =>
    `ImagePngTags(${[HEADER, ...chunks].join(" \\o ")}, 9).turn`;
  const files = [
    [SIZE, PIXELS],
    [SIZE, TURN, PIXELS],
    [SIZE, PIXELS, TURN],
  ];
  expect(await print(files.map(getTurn), { isNative: false })).toEqual(["1", "6", "1"]);
});

// https://drafts.csswg.org/css-images-3/#url-metadata
it("keeps the sides that a JPEG has without its orientation", async () => {
  const getSides = (turn: number) =>
    `LET data == ImageTurned(3, 2, [ImageNoTags EXCEPT !.turn = ${turn}]) IN IF "plain" \\in DOMAIN data THEN <<NumToInt(data.width), NumToInt(data.plain.width)>> ELSE <<NumToInt(data.width)>>`;
  expect(await print([1, 3, 6].map(getSides), { isNative: false })).toEqual([
    "<<3>>",
    "<<3, 3>>",
    "<<2, 3>>",
  ]);
});
