import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getUnits = (text: string) => `<<${[...text].map((unit) => unit.codePointAt(0)).join(", ")}>>`;

const getStyle = (size: number, overhang: string) =>
  `(N("font-size") :> N("${size}px")) @@ (N("font-family") :> N("monospace")) @@ (N("writing-mode") :> N("horizontal-tb")) @@ (N("line-height") :> N("1")) @@ (N("text-transform") :> N("none")) @@ (N("letter-spacing") :> N("normal")) @@ (N("word-spacing") :> N("0px")) @@ (N("ruby-overhang") :> N("${overhang}")) @@ (N("display") :> N("ruby"))`;

const getItems = (texts: readonly string[], overhang: string) =>
  `LET v == ${getStyle(20, overhang)}
  Text(units) == [k |-> "text", node |-> LayoutPseudo([type |-> "object", id |-> 1], <<>>), v |-> v, told |-> units, from |-> 1, to |-> Len(units) + 1, w |-> 1280 * Len(units)]
  Gap(w) == [Text(<<32>>) EXCEPT !.to = 1, !.w = w]
  Shut == [k |-> "close", w |-> 0, box |-> [v |-> v]]
  Open == [k |-> "open", w |-> 0, box |-> [v |-> v]]
  group == [v |-> v, levels |-> <<[v |-> v, boxes |-> <<[v |-> ${getStyle(10, overhang)}]>>]>>]
IN `.concat(`RubyLap([s |-> [objs |-> <<>>]], group, <<${texts.join(", ")}>>, FALSE)`);

const getText = (text: string) => `Text(${getUnits(text)})`;

it("finds the room that annotations have over what follows their base", async () => {
  expect(
    await print(
      [
        getItems(["Shut", getText("\u3000"), getText("\u3000"), getText("あ")], "spaces"),
        getItems(["Shut", getText("（"), getText("\u3000")], "spaces"),
        getItems(["Shut", getText("・")], "spaces"),
        getItems(["Shut", getText("あ")], "spaces"),
        getItems([getText("\u3000")], "spaces"),
        getItems(["Shut", getText("あ")], "auto"),
        getItems(["Shut", "Open", getText("あ")], "auto"),
        getItems(["Shut", getText("あ"), "Gap(0 - 1200)"], "auto"),
      ].map((one) => `LET lap == ${one} IN <<lap.w, lap.at>>`),
      { isNative: false },
    ),
  ).toEqual([
    "<<2560, 2>>",
    "<<640, 2>>",
    "<<320, 2>>",
    "<<0, 2>>",
    "<<0, 0>>",
    "<<320, 2>>",
    "<<0, 0>>",
    "<<80, 2>>",
  ]);
});

it("turns the forced line breaks of an annotation into spaces", async () => {
  const kids = `RubyUnbroken(<<[k |-> "text", units |-> ${getUnits("a\nb")}], [k |-> "inline", kids |-> <<[k |-> "break", node |-> [type |-> "object", id |-> 1], v |-> <<>>]>>]>>)`;
  expect(
    await print([`${kids}[1].units`, `${kids}[2].kids[1].units`], { isNative: false }),
  ).toEqual(["<<97, 32, 98>>", "<<32>>"]);
});
