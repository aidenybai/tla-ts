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
    false,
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
    false,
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
       IN EmphasisPlaces(frag, <<97, 32, 37, 33, 98>>)`,
    ],
    false,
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
      false,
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
    false,
  );
  expect(printed).toEqual(["<<512, 512, 512, 512, 0>>"]);
});
