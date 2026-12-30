import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const checkAll = async (rows: string[]) => {
  const shown = await print(rows, false);
  expect(rows.map((row, index) => [row, shown[index]])).toEqual(rows.map((row) => [row, "TRUE"]));
};

const getFace = (isAhem: boolean, size: string) =>
  `[face |-> Null, font |-> Absent, isOwn |-> FALSE, isAhem |-> ${isAhem ? "TRUE" : "FALSE"}, lookups |-> <<>>, scale |-> ${size}, ranges |-> ${isAhem ? "<<<<65, 90>>>>" : "<<>>"}, ascent |-> NumDiv(NumFromInt(8), NumFromInt(10)), descent |-> NumDiv(NumFromInt(2), NumFromInt(10)), gap |-> PosZero]`;

const FACES = `<<${getFace(true, "NumFromInt(2)")}, ${getFace(false, "OneNum")}>>`;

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
