import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

// https://www.unicode.org/Public/17.0.0/ucd/auxiliary/LineBreakTest.txt
const CASES: readonly string[] = [
  "0066 0069 006E 0061 006C",
  "0063 0061 006E 0020 ÷ 0027 006E 006F 0074 0027",
  "0061 0062 00AD ÷ 0062 0079",
  "0066 0069 006E 0064 0020 002E 0063 006F 006D",
  "02C8 0073 0049 006C 0259 0062 0028 0259 0029 006C",
  "0063 006F 0064 0065 0028 0073 0029 0021",
  "0063 006F 0064 0065 007B 0073 007D",
  "0063 006F 0064 0065 007B 0020 0073 0020 007D",
  "007B 0063 006F 0064 007B 0065 007D 2026 007D ÷ 0073",
  "0028 0063 006F 006E 0029 002D ÷ 006C 0061 006E 0067",
  "007B 0063 006F 006E 00AD 007D ÷ 006C 0061 006E 0067",
  "007B 0063 006F 006E 007D 2011 006C 0061 006E 0067",
  "0061 006D 0062 0069 0067 0075 0028 0308 0029 ÷ 0028 0065 0308 0029",
  "0061 006D 0062 0069 0067 0075 00AB 202F 0028 0020 0308 0020 0029 202F 00BB 0028 0065 0308 0029",
  "0061 006D 0062 0069 0067 0075 00AB 0020 ÷ 007B 0020 0308 0020 007D 0020 ÷ 00BB 0028 0065 0308 0029",
  "0028 0063 007A 0065 0072 0077 006F 006E 006F 0029 00AD ÷ 2011 006E 0069 0065 0062 0069 0065 0073 006B 0061",
  "006F 0070 0065 0072 0061 0074 006F 0072 005B 005D ÷ 0028 0030 0029 003B",
  "672C ÷ 300C 0028 3092 0029 300D ÷ 8AAD ÷ 3080",
  "0028 30CB 30E5 30FC 30FB 0029 ÷ 30E8 30FC ÷ 30AF",
  "0028 1850 1846 1851 1846 ÷ 1806 0029 182A 1822 1834 1822 182D 180C",
  "0028 0068 0074 0074 0070 003A 002F 002F 0029 0078 006E 002D 002D ÷ 0061",
  "0939 093F 0928 094D 0926 0940 0020",
  "308B 0020 ÷ C740 ÷ C601 0020 ÷ 306B",
  "0061 002E 0032 0020 ÷ 672C",
  "0061 0062 002E 0020 ÷ 0032",
  "C694 002E 0020 ÷ 0041 002E 0034 0020 ÷ BABB",
  "306F 3001 ÷ 300C 003D 0072 0061 006E 0064 0028 0029 300D ÷ 3068",
  "304F 3001 ÷ 300C D3C9 ÷ C591 ÷ C740",
  "0028 0073 0029 0020 ÷ 307E",
  "0061 0028 0073 0029 0020",
  "0072 006B 0029 300D ÷ 3082",
  "30AC ÷ 30EF 300D 3002 ÷ 3053",
  "540D 0029 ÷ C740 0020 ÷ C54C ÷ C544 ÷ C694 003F 300D ÷ 3068",
  "0061 0062 0022 FF08 307E",
  "0039 0030 0022 0020 ÷ 3068",
  "30A4 ÷ 30B8 30FC 30FB ÷ 30C9 30C3 ÷ 30B0 3001 ÷ 548C",
  "51FA ÷ 5178 003A 0020 ÷ 30D5 ÷ 30EA 30FC ÷ 767E",
  "305F 3001 2049 ÷ 0028 0021 003F 0029 ÷ 306E",
  "4F8B FF1A ÷ 00A3 0032 0033",
  "30AC ÷ 30EF 300D 3002 ÷ 3053 ÷ 308C",
  "1F1F7 1F1FA 200B ÷ 1F1F8 1F1EA",
  "0065 25CC 0302 25CC 0323",
  "54EA ÷ 4E00 ÷ 6240 ÷ 4E2D ÷ 56FD ÷ 5B66 ÷ 6821 ÷ 4E43 ÷ 201C 4E3A ÷ 5404 ÷ 7701 ÷ 6D3E ÷ 5F80 ÷ 65E5 ÷ 672C ÷ 6E38 ÷ 5B66 ÷ 4E4B ÷ 9996 ÷ 5021 201D FF1F",
  "0074 0068 0065 0020 ÷ 0041 006B 006B 0061 0064 0069 0061 006E 0020 ÷ 0073 0075 0066 0066 0069 0078 0020 ÷ 002D 0069 0304",
  "0074 0068 0065 0020 ÷ 0048 0065 0062 0072 0065 0077 0020 ÷ 0073 0075 0066 0066 0069 0078 0020 ÷ 05BE 05B4 05D9",
  "2757 2757",
  "00A7 1F8FF",
  "2630 0022",
  "0023 0030",
  "1B50 2024",
  "3000 ÷ AC00",
  "000B ÷ 232A",
  "232A ÷ 25CC",
  "007D ÷ 1F1E6",
  "302A 0020",
  "FE56 ÷ 0025",
  "16FE4 1160",
  "AC00 002D",
  "05BE 0000",
  "002D ÷ 2014",
  "231A 200D",
  "2600 FEFF",
  "2024 00BB",
  "1100 203C",
  "1160 FE19",
  "0085 ÷ 00A0",
  "203C ÷ FFFC",
  "2329 2630",
  "0028 3041",
  "0025 0E01",
  "0024 ÷ FE6A",
  "00BB 11A8",
  "0E31 05D0",
  "0E01 302A",
  "002F ÷ 1B50",
  "1BF2 ÷ 1F3FB",
  "FEFF 1B44",
  "EFFFD 00AB",
  "3041 3005",
  "270A ÷ 2600",
  "1F3FB 16FE4",
  "4F4D 3002 ÷ 8A18",
];

const getUnits = (points: string): string =>
  `CodePointsToUnits(<<${points
    .split(" ")
    .map((point) => Number.parseInt(point, 16))
    .join(", ")}>>)`;

const getStyle = (word: string, line: string): string =>
  `[word |-> N("${word}"), line |-> N("${line}"), isAsian |-> FALSE]`;

const getPieces = (units: string, style: string): string => `
  LET units == ${units}
      cells == BreakCells(units, N("white-space-collapse") :> N("preserve-breaks"), ${style}, 1, 1, <<>>)
      pasts == BreakPasts(cells)
  IN {cells[at].at : at \\in {one \\in 1..(Len(cells) - 1) : cells[one].c \\in BreakHard \\/ BreakAllows(cells, pasts, one, FALSE)}}`;

describe.each([
  { title: "native operators", isNative: true },
  { title: "the specification", isNative: false },
])("line breaks with $title", (mode) => {
  it("follows Unicode's cases", async () => {
    expect(
      await print(
        CASES.map((innerCase) => {
          const pieces = innerCase.split(" ÷ ");
          const ends = pieces
            .slice(0, -1)
            .map((_piece, index) => `Len(${getUnits(pieces.slice(0, index + 1).join(" "))})`);
          return `(${getPieces(getUnits(innerCase.replaceAll(" ÷", "")), getStyle("normal", "auto"))}) = {${ends.join(", ")}}`;
        }),
        { isNative: mode.isNative },
      ),
    ).toEqual(CASES.map(() => "TRUE"));
  });

  // https://drafts.csswg.org/css-text-4/#word-break-property
  it("breaks between all letters for break-all", async () => {
    expect(
      await print([`(${getPieces('N("ab, c")', getStyle("break-all", "auto"))}) = {1, 4}`], {
        isNative: mode.isNative,
      }),
    ).toEqual(["TRUE"]);
  });

  // https://drafts.csswg.org/css-text-4/#line-break-property
  it("keeps small kana with the letter before them unless breaks are loose", async () => {
    expect(
      await print(
        [
          `(${getPieces("<<12363, 12353>>", getStyle("normal", "strict"))}) = {}`,
          `(${getPieces("<<12363, 12353>>", getStyle("normal", "loose"))}) = {1}`,
        ],
        { isNative: mode.isNative },
      ),
    ).toEqual(["TRUE", "TRUE"]);
  });
});

it("counts the spaces before a character that has no width", async () => {
  const getItem = (kind: string, end: number, width: number, rest: string) =>
    `[k |-> "${kind}", from |-> 1, to |-> ${end}, w |-> ${width}, rest |-> "${rest}"]`;
  const getTight = (last: string) =>
    `LayoutTight(<<${getItem("text", 2, 512, "stay")}, ${getItem("space", 2, 256, "drop")}, ${last}>>, FALSE)`;
  expect(
    await print(
      [getTight(getItem("text", 2, 0, "stay")), getTight(getItem("text", 1, 0, "stay"))],
      { isNative: false },
    ),
  ).toEqual(["768", "512"]);
});
