import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getStyle = (values: Record<string, string>) =>
  Object.entries({
    "font-size": "16px",
    "font-family": "serif",
    "line-height": "normal",
    "writing-mode": "horizontal-tb",
    "text-orientation": "mixed",
    "text-autospace": "normal",
    "text-autospace-size": "0.125",
    "text-emphasis-style": "none",
    "text-emphasis-position": "over",
    ...values,
  })
    .map((entry) => `(N("${entry[0]}") :> N("${entry[1]}"))`)
    .join(" @@ ");

it("spaces ideographs from letters and digits, but not from punctuation", async () => {
  const printed = await print(
    [
      "[i \\in 1..5 |-> AutoKind(<<27700, 97, 53, 12290, 768>>[i])] \\o <<>>",
      `AutoGap(${getStyle({})}, "ideograph", "letter")`,
      `AutoGap(${getStyle({ "text-autospace": "ideograph-numeric" })}, "ideograph", "letter")`,
      `AutoGap(${getStyle({ "text-autospace": "no-autospace" })}, "digit", "ideograph")`,
    ],
    { isNative: false },
  );
  expect(printed).toEqual(['<<"ideograph", "letter", "digit", "other", "mark">>', "128", "0", "0"]);
});

it("draws an emphasis mark at half the size on the side its line asks for", async () => {
  const getMark = (values: Record<string, string>) =>
    `LET dot == EmphasisOf(${getStyle(values)}) IN <<dot.units, dot.isUnder, dot.tall>>`;
  const printed = await print(
    [
      `EmphasisOf(${getStyle({})}) = Absent`,
      getMark({ "text-emphasis-style": "open dot" }),
      getMark({ "text-emphasis-style": "sesame", "text-emphasis-position": "under" }),
      getMark({
        "text-emphasis-style": "circle",
        "text-emphasis-position": "over left",
        "writing-mode": "vertical-rl",
      }),
    ],
    { isNative: false },
  );
  expect(printed).toEqual([
    "TRUE",
    "<<<<9702>>, FALSE, 576>>",
    "<<<<65093>>, TRUE, 576>>",
    "<<<<9679>>, TRUE, 576>>",
  ]);
});

it("marks letters and symbols, but no spaces and no other punctuation", async () => {
  const printed = await print(
    [
      `LET style == ${getStyle({ "text-emphasis-style": "circle" })}
           frag == [x |-> 0, y |-> 640, w |-> 2560, h |-> 1216, mode |-> N("horizontal-tb"), font |-> LayoutFont(style), dot |-> EmphasisOf(style)]
       IN EmphasisPlaces(frag, <<97, 32, 37, 33, 98>>, 0)`,
    ],
    { isNative: false },
  );
  expect(printed).toEqual([
    "<<<<128, 64, 256, 576>>, <<1152, 64, 256, 576>>, <<2176, 64, 256, 576>>>>",
  ]);
});

it("adds room to a line only where its height is too small for a mark", async () => {
  expect(
    await print(
      [
        "RubySpare(<<1664, 192>>, <<1024, 192>>, 1216)",
        "RubySpare(<<1664, 192>>, <<2048, 1216>>, 3264)",
      ],
      { isNative: false },
    ),
  ).toEqual(["<<640, 0>>", "<<0, 0>>"]);
});

it("keeps spaces between separators that hang, and drops the ones after them", async () => {
  const getItem = (kind: string, rest: string) =>
    `[k |-> "${kind}", rest |-> "${rest}", w |-> 512, from |-> 1, to |-> 2]`;
  const line = [
    getItem("text", "stay"),
    getItem("text", "hung"),
    getItem("space", "drop"),
    getItem("text", "hung"),
    getItem("space", "drop"),
  ];
  const printed = await print(
    [`LET line == LayoutHung(<<${line.join(", ")}>>) IN [i \\in 1..5 |-> line[i].w] \\o <<>>`],
    { isNative: false },
  );
  expect(printed).toEqual(["<<512, 512, 512, 512, 0>>"]);
});

// https://drafts.csswg.org/css-text-4/#cursive-tracking
it("counts the letters that have space after them", async () => {
  const cases: readonly (readonly [string, readonly number[], number])[] = [
    ["Latin letters and a space", [97, 32, 98], 3],
    ["a letter with an accent", [101, 769], 1],
    ["Khmer syllables", [6047, 6070, 6048, 6070], 2],
    ["joined Arabic letters", [1578, 1601, 1575], 0],
    ["Arabic digits", [1633, 1634], 2],
    ["a zero width space", [97, 8203, 98], 2],
  ];
  const printed = await print(
    cases.map((entry) => `LayoutSpots(<<${entry[1].join(", ")}>>, 1, ${entry[1].length + 1})`),
    { isNative: true },
  );
  expect(printed).toEqual(cases.map((entry) => String(entry[2])));
});

it("centers an emphasis mark on its letter, without the space after it", async () => {
  const getPlaces = (gap: number) =>
    `LET font == LayoutFont(${getStyle({ "font-family": "Ahem", "font-size": "20px" })})
         dot == EmphasisOf(${getStyle({ "font-size": "20px", "text-emphasis-style": "dot" })})
         frag == [x |-> 0, y |-> 0, w |-> 2 * (1280 + ${gap}), h |-> 1280, mode |-> N("horizontal-tb"), font |-> font, dot |-> dot]
     IN [i \\in 1..2 |-> EmphasisPlaces(frag, <<97, 98>>, ${gap})[i][1]] \\o <<>>`;
  expect(await print([getPlaces(0), getPlaces(1280)], { isNative: true })).toEqual([
    "<<480, 1760>>",
    "<<480, 3040>>",
  ]);
});
