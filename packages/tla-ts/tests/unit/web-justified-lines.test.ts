import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getStyle = (how: string) => `(N("text-justify") :> N("${how}"))`;

const getText = (letters: string, how: string) =>
  `[k |-> "text", told |-> N("${letters}"), from |-> 1, to |-> ${letters.length + 1}, w |-> 640, isWide |-> FALSE, rest |-> "stay", v |-> ${getStyle(how)}]`;

const getWidths = (items: readonly string[], how: string) =>
  `LET made == LayoutSpread(<<${items.join(", ")}>>, 1280, <<${getStyle(how)}>>, FALSE).line IN [at \\in DOMAIN made |-> made[at].w] \\o <<>>`;

it("widens a separator of a justified line, but no letter", async () => {
  const getLine = (separator: string, how: string) =>
    getWidths(
      ["ab", separator, "cd"].map((letters) => getText(letters, how)),
      how,
    );
  expect(
    await print(
      [getLine("\u00a0", "auto"), getLine("\u{10100}", "auto"), getLine("\u00a0", "none")],
      { isNative: false },
    ),
  ).toEqual(["<<640, 1920, 640>>", "<<640, 1920, 640>>", "<<640, 640, 640>>"]);
});

it("keeps the letters of a cursive script together where others move apart", async () => {
  const letters = ["\u0645", "\u0631", "f", "o"].map((letter) =>
    getText(letter, "inter-character"),
  );
  expect(await print([getWidths(letters, "inter-character")], { isNative: false })).toEqual([
    "<<640, 1280, 1280, 640>>",
  ]);
});

it("moves letters apart by the style of the innermost box around both", async () => {
  const getLine = (outer: string, inner: string) => {
    const open = `[k |-> "open", w |-> 0, box |-> [v |-> ${getStyle(inner)}]]`;
    const texts = [getText("a", outer), open, getText("b", inner), getText("c", inner)];
    return getWidths(texts, outer);
  };
  expect(
    await print([getLine("inter-character", "none"), getLine("none", "inter-character")], {
      isNative: false,
    }),
  ).toEqual(["<<1920, 0, 640, 640>>", "<<640, 0, 1920, 640>>"]);
});
