import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const ELLIPSIS = "<<8230>>";

const getUnits = (text: string) => `<<${[...text].map((unit) => unit.codePointAt(0)).join(", ")}>>`;

const getOverflow = (value: string) => `(N("text-overflow") :> ${getUnits(value)})`;

const CASES: readonly (readonly [string, string])[] = [
  [`EllipsisUnits(${getOverflow("ellipsis")}, FALSE, 1)`, "<<>>"],
  [`EllipsisUnits(${getOverflow("ellipsis")}, FALSE, 2)`, ELLIPSIS],
  [`EllipsisUnits(${getOverflow("ellipsis")}, TRUE, 1)`, ELLIPSIS],
  [`EllipsisUnits(${getOverflow("ellipsis")}, TRUE, 2)`, "<<>>"],
  [`EllipsisUnits(${getOverflow('"ab" clip')}, TRUE, 1)`, getUnits("ab")],
  [`EllipsisUnits(${getOverflow('"ab" clip')}, FALSE, 2)`, "<<>>"],
  [`EllipsisJoined(<<97, 10, 8232, 133, 98>>)`, getUnits("a b")],
  [`EllipsisJoined(<<32, 32, 11>>)`, getUnits("   ")],
  [`ClampLines([v |-> N("max-lines") :> N("3")])`, "3"],
  [`ClampLines([v |-> N("max-lines") :> N("none")])`, "Absent"],
  [`ClampText([v |-> N("block-ellipsis") :> N("no-ellipsis")])`, "<<>>"],
  [`ClampText([v |-> N("block-ellipsis") :> N("ellipsis")])`, ELLIPSIS],
  [`ClampText([v |-> N("block-ellipsis") :> ${getUnits('"a"')}])`, getUnits("a")],
  [`LayoutGlyphs(<<101, 769, 101, 769, 98>>, 1, 6)`, "3"],
];

it("finds what stands for the content that a line has no room for", async () => {
  const printed = await print(
    CASES.map((one) => one[0]),
    { isNative: false },
  );
  expect(printed).toEqual(CASES.map((one) => one[1]));
});

const getOrder = (base: number, before: number, inside: number, isolate: string) =>
  `LET v == N("direction") :> N("rtl")
  edges == [margin |-> <<0, 0, 0, 0>>, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>]
  Text(name, level) == [k |-> "text", name |-> name, base |-> ${base}, isRight |-> ${base} = 1, level |-> level]
  Edge(kind) == [k |-> kind, box |-> [v |-> v], edges |-> edges, isEdge |-> TRUE, w |-> 0]${isolate}
  line == BidiVisual(<<Text("before", ${before}), Edge("open"), Text("inside", ${inside}), Edge("close")>>, <<>>)
  texts == SelectSeq(line, LAMBDA item : item.k = "text")
IN [i \\in DOMAIN texts |-> texts[i].name] \\o <<>>`;

it("lays an isolate at the end of a line out as Chromium does", async () => {
  expect(
    await print(
      [
        getOrder(1, 2, 4, " @@ [level |-> 1]"),
        getOrder(0, 1, 2, " @@ [level |-> 0]"),
        getOrder(1, 2, 2, ""),
      ],
      { isNative: false },
    ),
  ).toEqual(['<<"inside", "before">>', '<<"before", "inside">>', '<<"before", "inside">>']);
});

it("leaves only the spaces that the end of a line drops out of an isolate's box", async () => {
  const getKinds = (stop: number) =>
    `LET edges == [margin |-> <<0, 0, 0, 0>>, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>]
  Item(kind, rest, end) == [k |-> kind, rest |-> rest, from |-> 1, to |-> end, base |-> 0, isRight |-> FALSE, level |-> 2]
  Edge(kind) == [k |-> kind, box |-> [v |-> N("direction") :> N("ltr")], edges |-> edges, isEdge |-> TRUE, w |-> 0]
  line == BidiVisual(<<Edge("open"), Item("text", "stay", 2), Item("space", "drop", ${stop}), Edge("close")>>, <<>>)
IN [i \\in DOMAIN line |-> line[i].k] \\o <<>>`;
  expect(await print([getKinds(1), getKinds(2)], { isNative: false })).toEqual([
    '<<"open", "text", "close", "space">>',
    '<<"open", "text", "space", "close">>',
  ]);
});

const getIsolated = (text: string, base: number) =>
  `LET v == (N("font-size") :> N("16px")) @@ (N("font-family") :> N("Ahem")) @@ (N("writing-mode") :> N("horizontal-tb")) @@ (N("line-height") :> N("1")) @@ (N("unicode-bidi") :> N("normal")) @@ (N("text-transform") :> N("none")) @@ (N("letter-spacing") :> N("normal")) @@ (N("word-spacing") :> N("0px")) @@ (N("border-collapse") :> N("separate")) @@ LayoutBare
  mark == [k |-> "text", node |-> LayoutPseudo([type |-> "object", id |-> 1], <<>>), v |-> v, told |-> ${getUnits(text)}, from |-> 1, to |-> ${text.length + 1}, isEnd |-> FALSE, hyphen |-> 0, w |-> 0]
  line == ClampIsolated([s |-> [objs |-> <<>>]], v, mark, ${base})
IN [i \\in DOMAIN line |-> <<line[i].k, line[i].level>>] \\o <<>>`;

it("isolates a clamped line's ellipsis from the text before it", async () => {
  expect(
    await print([getIsolated("…\u0627", 0), getIsolated("…\u0627", 1)], { isNative: false }),
  ).toEqual([
    '<<<<"open", 0>>, <<"text", 2>>, <<"text", 3>>, <<"close", 0>>>>',
    '<<<<"open", 1>>, <<"text", 3>>, <<"close", 1>>>>',
  ]);
});
