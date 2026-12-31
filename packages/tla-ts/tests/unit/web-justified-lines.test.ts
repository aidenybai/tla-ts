import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getText = (letters: string, how: string) =>
  `[k |-> "text", told |-> N("${letters}"), from |-> 1, to |-> ${letters.length + 1}, w |-> 640, isWide |-> FALSE, rest |-> "stay", v |-> (N("text-justify") :> N("${how}"))]`;

const getWidths = (letters: readonly string[], how: string) => {
  const line = letters.map((letter) => getText(letter, how)).join(", ");
  return `LET made == LayoutSpread(<<${line}>>, 1280, FALSE).line IN [at \\in DOMAIN made |-> made[at].w] \\o <<>>`;
};

it("widens a no-break space of a justified line, but no letter", async () => {
  expect(
    await print(
      ["auto", "none"].map((how) => getWidths(["ab", "\u00a0", "cd"], how)),
      false,
    ),
  ).toEqual(["<<640, 1920, 640>>", "<<640, 640, 640>>"]);
});

it("keeps the letters of a cursive script together where others move apart", async () => {
  expect(
    await print([getWidths(["\u0645", "\u0631", "f", "o"], "inter-character")], false),
  ).toEqual(["<<640, 1280, 1280, 640>>"]);
});
