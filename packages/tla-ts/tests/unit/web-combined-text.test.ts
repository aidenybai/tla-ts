import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getText = (style: string, text: string) =>
  `[k |-> "text", node |-> 1, v |-> ${style}, start |-> 1, units |-> N("${text}")]`;

const getInline = (style: string, kids: string) =>
  `[k |-> "inline", node |-> 1, v |-> ${style}, kids |-> <<${kids}>>]`;

const getParts = (combined: string, kids: readonly string[]) => `LET plain == LayoutBare
        @@ (N("text-transform") :> N("none")) @@ (N("font-size") :> N("16px"))
        @@ (N("white-space-collapse") :> N("collapse")) @@ (N("writing-mode") :> N("vertical-rl"))
      own == (N("-combine") :> N("${combined}")) @@ plain
      Part(kid) == IF CombineIs(kid) THEN <<"combined", kid.whole.start, Len(kid.whole.units)>>
                   ELSE <<"plain", kid.start, Len(kid.units)>>
      Parts(list) == ConcatMap(list, LAMBDA kid :
        IF kid.k = "inline" THEN [i \\in DOMAIN kid.kids |-> Part(kid.kids[i])] \\o <<>> ELSE <<Part(kid)>>)
  IN Parts(CombineKids(<<${kids.join(", ")}>>, own, Absent, Absent))`;

it("combines a text, but no part of a longer one that the edge of a box cuts", async () => {
  expect(
    await print(
      [
        getParts("all", [getText("own", "1234")]),
        getParts("all", [getText("own", "12"), getInline("own", getText("own", "34"))]),
        getParts("all", [getInline("own", ""), getText("own", "34"), getInline("own", "")]),
        getParts("all", [getText("own", " "), getInline("plain", getText("plain", "34"))]),
      ],
      { isNative: false },
    ),
  ).toEqual([
    '<<<<"combined", 1, 4>>>>',
    '<<<<"plain", 1, 2>>, <<"plain", 1, 2>>>>',
    '<<<<"combined", 1, 2>>>>',
    '<<<<"combined", 1, 1>>, <<"plain", 1, 2>>>>',
  ]);
});

it("combines each run of digits that isn't too long", async () => {
  expect(
    await print(
      [
        getParts("digits 2", [getText("own", "a12b345")]),
        getParts("digits 4", [getText("own", "12"), getInline("own", getText("own", "34a5"))]),
      ],
      { isNative: false },
    ),
  ).toEqual([
    '<<<<"plain", 1, 1>>, <<"combined", 2, 3>>, <<"plain", 4, 7>>>>',
    '<<<<"plain", 1, 2>>, <<"plain", 1, 3>>, <<"combined", 4, 4>>>>',
  ]);
});

it("gives combined full-width characters their plain forms", async () => {
  const narrow = (code: number) => `CasingOf(<<${code}>>, N("-narrow"), N("ja"), TRUE)[1][1]`;
  expect(await print([65298, 65313, 12288, 65505, 26376].map(narrow), { isNative: false })).toEqual(
    ["50", "65", "32", "163", "26376"],
  );
});

it("reads the glyph that a font has for vertical text", async () => {
  const table = [
    [1, 0, 0, 10, 24],
    [1, 0x7665, 0x7274, 8],
    [0, 1, 0],
    [1, 4, 1, 0, 1, 8],
    [2, 8, 1, 9],
    [1, 1, 7],
  ].flatMap((row) => row.flatMap((short) => [Math.floor(short / 256), short % 256]));
  const font = `[bytes |-> <<${table.join(", ")}>>, tables |-> N("GSUB") :> [at |-> 0]]`;
  expect(
    await print([`FontSwapped(${font}, N("vert"), 7)`, `FontSwapped(${font}, N("vert"), 8)`], {
      isNative: false,
    }),
  ).toEqual(["9", "8"]);
});

// https://drafts.csswg.org/css-text-3/#valdef-text-transform-capitalize
it("capitalizes no letter in the middle of a word that started in another text", async () => {
  const getShown = (text: string, words: string) =>
    `LET drawn == CasingOf(N("${text}"), N("${words}"), N("en"), TRUE) IN CasingJoined(drawn, 1, Len(drawn))`;
  const holds = [
    `${getShown("his text", "capitalize")} = N("His Text")`,
    `${getShown("his text", "capitalize -within")} = N("his Text")`,
    `${getShown(" his text", "capitalize -within")} = N(" His Text")`,
  ];
  expect(await print(holds, { isNative: true })).toEqual(holds.map(() => "TRUE"));
});
