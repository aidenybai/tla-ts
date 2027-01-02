import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const checkAll = async (rows: string[]) => {
  const shown = await print(rows, { isNative: false });
  expect(rows.map((row, index) => [row, shown[index]])).toEqual(rows.map((row) => [row, "TRUE"]));
};

const getFace = (options: { isAhem: boolean }, size: string) =>
  `[face |-> Null, font |-> Absent, isOwn |-> FALSE, isAhem |-> ${options.isAhem ? "TRUE" : "FALSE"}, lookups |-> <<>>, scale |-> ${size}, ranges |-> ${options.isAhem ? "<<<<65, 90>>>>" : "<<>>"}, ascent |-> NumDiv(NumFromInt(8), NumFromInt(10)), descent |-> NumDiv(NumFromInt(2), NumFromInt(10)), gap |-> PosZero]`;

const FACES = `<<${getFace({ isAhem: true }, "NumFromInt(2)")}, ${getFace({ isAhem: false }, "OneNum")}>>`;

const getSides = (lineHeight: string, text: string) =>
  `LayoutGlyphSides(N("line-height") :> N("${lineHeight}"), [faces |-> ${FACES}, up |-> "none", size |-> 640], N("${text}"))`;

const getRuns = (text: string) =>
  `LET runs == SketchRuns([objs |-> <<>>], [told |-> N("${text}"), from |-> 1, to |-> ${text.length + 1}, isBack |-> FALSE, hyphen |-> 0, mode |-> N("horizontal-tb"), x |-> 64, y |-> 0, w |-> ${text.length * 64}, h |-> 640, line |-> <<0, 0, 0, 0>>, font |-> [faces |-> ${FACES}, up |-> "none", size |-> 64]]) IN [i \\in DOMAIN runs |-> <<runs[i].from, runs[i].to>>]`;

// https://drafts.csswg.org/css-fonts-4/#font-prop-desc
it("reads a range that goes down as one that goes up", () =>
  checkAll([
    `FontSpan(N("900 100"), FontWeightIn) = FontSpan(N("100 900"), FontWeightIn)`,
    `FontSlope(N("oblique 30deg 20deg")) = FontSlope(N("oblique 20deg 30deg"))`,
  ]));

it("uses Ahem only where no generic family comes first", () =>
  checkAll([
    `FontHasAhem(N("Ahem, serif"))`,
    `FontHasAhem(N("nothing, Ahem"))`,
    `~FontHasAhem(N("system-ui, Ahem"))`,
    `~FontHasAhem(N("generic(fangsong), Ahem"))`,
    `FontHasAhem(N("fangsong, Ahem"))`,
    `~FontHasAhem(N("ahem-large"))`,
  ]));

// https://drafts.csswg.org/css-inline-3/#inline-height
it("counts every font of a text in a normal line height", () =>
  checkAll([
    `${getSides("normal", "A")} = <<1024, 256>>`,
    `${getSides("normal", "a")} = <<512, 128>>`,
    `${getSides("normal", "aA")} = <<1024, 256>>`,
    `${getSides("20px", "aA")} = <<>>`,
  ]));

it("paints the letters of different fonts apart", () =>
  checkAll([
    `(${getRuns("AAa")}) = <<<<1, 3>>, <<3, 4>>>>`,
    `(${getRuns("A Aa a")}) = <<<<1, 4>>, <<4, 7>>>>`,
    `(${getRuns("AAA")}) = <<<<1, 4>>>>`,
  ]));

// https://drafts.csswg.org/css-fonts-4/#font-style-matching
it.each([
  ["normal", ["normal", "oblique 10deg 40deg", "oblique 20deg 30deg", "oblique -50deg -20deg"]],
  ["italic", ["italic", "oblique 20deg", "oblique 30deg 60deg", "oblique 5deg 10deg", "normal"]],
  ["oblique 11deg", ["oblique 40deg 50deg", "oblique 10deg", "oblique 0deg", "italic"]],
  ["oblique 10deg", ["oblique 5deg", "oblique 15deg 20deg", "oblique 0deg", "oblique -5deg"]],
  ["oblique -10deg", ["oblique -5deg", "oblique -20deg -15deg", "oblique 0deg 10deg", "italic"]],
  ["oblique -20deg", ["oblique -60deg -40deg", "oblique -10deg", "oblique 30deg", "italic"]],
])("prefers the styles of a family for %s in the order of the draft", (wish, styles) => {
  const getAway = (style: string) =>
    `FontSlopeAway(FontSlope(N("${style}")), FontSlope(N("${wish}")))`;
  return checkAll(
    styles
      .slice(1)
      .map((style, index) => `FontIsNearer(${getAway(styles[index])}, ${getAway(style)})`),
  );
});

// https://www.w3.org/TR/WOFF/#TableDirectory
it("keeps the tables of a packed font that tell how tall its letters are", async () => {
  const getLong = (value: number) => [0, 0, value >> 8, value & 255];
  const getEntry = (tag: string, place: number) => [
    ...Buffer.from(tag),
    ...getLong(place),
    ...getLong(4),
    ...getLong(4),
    ...getLong(0),
  ];
  const tags = ["gasp", "vhea", "vmtx"];
  const start = 44 + 20 * tags.length;
  const font = Uint8Array.from([
    ...Buffer.from("wOFF"),
    ...Array<number>(8).fill(0),
    0,
    tags.length,
    ...Array<number>(30).fill(0),
    ...tags.flatMap((tag, index) => getEntry(tag, start + 4 * index)),
    ...tags.flatMap((_tag, index) => getLong(index)),
  ]);
  const packed = `FontWoff(${getSequence(font)})`;
  expect(
    await print(
      [
        `LET font == ${packed} IN <<Cardinality(DOMAIN font.tables), FontLong(font.bytes, font.tables[N("vhea")].at), FontLong(font.bytes, font.tables[N("vmtx")].at)>>`,
      ],
      { isNative: true },
    ),
  ).toEqual(["<<2, 1, 2>>"]);
});
