import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getUnits = (text: string) =>
  `<<${Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)).join(", ")}>>`;

const getLine = (words: string, texts: readonly string[], result: string) =>
  `LET v == (N("hanging-punctuation") :> N("${words}")) @@ (N("font-size") :> N("10px")) @@ (N("font-family") :> N("Ahem")) @@ (N("writing-mode") :> N("horizontal-tb")) @@ (N("line-height") :> N("1")) @@ (N("text-transform") :> N("none")) @@ (N("letter-spacing") :> N("normal")) @@ (N("word-spacing") :> N("0px")) @@ LayoutBare
  g == [s |-> [objs |-> <<>>]]
  Text(units) == [k |-> "text", node |-> LayoutPseudo([type |-> "object", id |-> 1], <<>>), v |-> v, told |-> units, from |-> 1, to |-> Len(units) + 1, isEnd |-> TRUE, isKept |-> TRUE, rest |-> "stay", hyphen |-> 0, w |-> 640 * Len(units)]
  line == HangMarked(g, <<${texts.map((text) => `Text(${getUnits(text)})`).join(", ")}>>)
IN ${result}`;

const getRests = (words: string, ...texts: readonly string[]) =>
  getLine(
    words,
    texts,
    "[i \\in DOMAIN line |-> <<line[i].to - line[i].from, line[i].rest>>] \\o <<>>",
  );

// https://drafts.csswg.org/css-text-4/#hanging-punctuation-property
it("parts the marks that can hang from the text before them", async () => {
  expect(
    await print(
      [
        getRests("force-end", "ab,", "c."),
        getRests("allow-end", "ab,", "c"),
        getRests("last", 'a"', 'b"'),
        getRests("last", "a,"),
        getRests("force-end", "a)"),
      ],
      { isNative: false },
    ),
  ).toEqual([
    '<<<<2, "stay">>, <<1, "mark">>, <<1, "stay">>, <<1, "mark">>>>',
    '<<<<2, "stay">>, <<1, "allow">>, <<1, "stay">>>>',
    '<<<<2, "stay">>, <<1, "stay">>, <<1, "mark">>>>',
    '<<<<2, "stay">>>>',
    '<<<<2, "stay">>>>',
  ]);
});

it("measures a line without the mark that hangs at its end", async () => {
  const getWidths = (words: string, ...texts: readonly string[]) =>
    getLine(
      words,
      texts,
      "<<LayoutTight(line, FALSE) \\div 640, LayoutTight(line, TRUE) \\div 640>>",
    );
  expect(
    await print(
      [
        getWidths("force-end", "ab,", "c."),
        getWidths("allow-end", "ab,"),
        getWidths("none", "ab,"),
      ],
      { isNative: false },
    ),
  ).toEqual(["<<4, 4>>", "<<2, 3>>", "<<3, 3>>"]);
});

it("hangs only the last mark of a line", async () => {
  expect(
    await print(
      [
        getLine(
          "force-end",
          ["ab,", "c."],
          "LET done == LayoutHung(HangSettled(line)) IN [i \\in DOMAIN done |-> LayoutIsHung(done[i])] \\o <<>>",
        ),
        getLine(
          "force-end",
          ["ab,", "c"],
          "LET done == LayoutHung(HangSettled(line)) IN [i \\in DOMAIN done |-> LayoutIsHung(done[i])] \\o <<>>",
        ),
      ],
      { isNative: false },
    ),
  ).toEqual(["<<FALSE, FALSE, FALSE, TRUE>>", "<<FALSE, FALSE, FALSE>>"]);
});

it("hangs an opening mark at the start of a block's first line", async () => {
  const getLead = (words: string, text: string, later = "") =>
    getLine(words, [text], `HangLead(g, [k |-> "block"${later}], line) \\div 64`);
  expect(
    await print(
      [
        getLead("first", "(a"),
        getLead("first", "\u3000a"),
        getLead("first", "a("),
        getLead("last", "(a"),
        getLead("first", "(a", ", isLater |-> TRUE"),
      ],
      { isNative: false },
    ),
  ).toEqual(["10", "10", "0", "0", "0"]);
});
