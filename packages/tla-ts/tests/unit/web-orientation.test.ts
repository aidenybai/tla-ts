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
  expect(await print(files.map(getTurn), false)).toEqual(["1", "6", "1"]);
});
