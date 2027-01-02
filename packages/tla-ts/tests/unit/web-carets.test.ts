import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const HOST = `[type |-> "object", id |-> 1]`;
const TEXT = `[type |-> "object", id |-> 2]`;

const getCaretBox = (shape: string, offset: number, mode: string, options: { isBack: boolean }) => {
  const isTall = mode !== "horizontal-tb";
  const styles = `(N("font-size") :> N("20px")) @@ (N("font-family") :> N("Ahem")) @@ (N("line-height") :> N("normal")) @@ (N("writing-mode") :> N("${mode}")) @@ (N("text-transform") :> N("none")) @@ (N("letter-spacing") :> N("normal")) @@ (N("word-spacing") :> N("0px")) @@ (N("direction") :> N("ltr")) @@ (N("-zoom") :> OneNum) @@ LayoutBare`;
  const objects = [
    `[slots |-> [iface |-> "HTMLElement", ns |-> WebHtmlNamespace, local |-> N("div"), attrs |-> <<>>, parent |-> Null, next |-> Null, first |-> ${TEXT}]]`,
    `[slots |-> [iface |-> "Text", data |-> N("abcd"), parent |-> ${HOST}, next |-> Null, first |-> Null]]`,
    `[slots |-> [hasOverlays |-> FALSE, morphs |-> <<>>]]`,
  ];
  const length = 4 * 20 * 64;
  return `LET v == ${styles}
      s == [realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 3]]>>, objs |-> PackHeap(<<${objects.join(", ")}>>)]
      frag == [k |-> "text", node |-> ${TEXT}, case |-> N("none"), isShut |-> FALSE, x |-> 0, y |-> 0, w |-> ${isTall ? 1280 : length}, h |-> ${isTall ? length : 1280}, from |-> 1, to |-> 5, told |-> N("abcd"), hyphen |-> 0,
               mode |-> N("${mode}"), isBack |-> ${options.isBack ? "TRUE" : "FALSE"}, font |-> LayoutFont(v), clip |-> <<>>]
      got == [s |-> s, frags |-> <<frag>>, cx |-> [known |-> LayoutTarget(${HOST}) :> [used |-> v]]]
      caret == [element |-> ${HOST}, shape |-> N("${shape}"), point |-> WebPoint(${TEXT}, ${offset})]
      box == CaretBox(got, caret, CaretCover(got, caret), frag)
  IN [i \\in 1..4 |-> box[i] \\div 64] \\o <<>>`;
};

// https://drafts.csswg.org/css-ui-4/#caret-shape
it("shapes a caret by the letter after it, and by a zero at a line's end", async () => {
  expect(
    await print(
      [
        getCaretBox("bar", 1, "horizontal-tb", { isBack: false }),
        getCaretBox("underscore", 1, "horizontal-tb", { isBack: false }),
        getCaretBox("block", 4, "horizontal-tb", { isBack: false }),
      ],
      { isNative: true },
    ),
  ).toEqual(["<<20, 0, 1, 20>>", "<<20, 18, 20, 2>>", "<<80, 0, 20, 20>>"]);
});

it("puts a caret before its place where lines run backwards", async () => {
  expect(
    await print(
      [
        getCaretBox("block", 4, "horizontal-tb", { isBack: true }),
        getCaretBox("block", 4, "vertical-rl", { isBack: false }),
        getCaretBox("underscore", 4, "sideways-lr", { isBack: false }),
      ],
      { isNative: true },
    ),
  ).toEqual(["<<-20, 0, 20, 20>>", "<<0, 80, 20, 20>>", "<<18, -20, 2, 20>>"]);
});

// https://html.spec.whatwg.org/multipage/interaction.html#attr-contenteditable
it("breaks the line on Enter in a host for plain text", async () => {
  const hosts = ["", "true", "plaintext-only", "Plaintext-Only"];
  expect(
    await print(
      hosts.map(
        (word) =>
          `<<EditEnters(N("${word}"), FALSE) = N("insertLineBreak"), EditEnters(N("${word}"), TRUE) = N("insertLineBreak")>>`,
      ),
      { isNative: false },
    ),
  ).toEqual(["<<FALSE, TRUE>>", "<<FALSE, TRUE>>", "<<TRUE, TRUE>>", "<<TRUE, TRUE>>"]);
});
