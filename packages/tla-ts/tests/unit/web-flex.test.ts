import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const WAYS: readonly (readonly [string, string, string, boolean, string])[] = [
  ["left", "horizontal-tb", "ltr", true, "start"],
  ["left", "horizontal-tb", "rtl", true, "end"],
  ["right", "horizontal-tb", "ltr", true, "end"],
  ["right", "horizontal-tb", "ltr", false, "start"],
  ["right", "vertical-rl", "ltr", false, "start"],
  ["left", "vertical-rl", "ltr", false, "end"],
  ["left", "vertical-lr", "ltr", false, "start"],
  ["center", "vertical-rl", "rtl", true, "center"],
];

it("turns left and right into the sides of a flex container", async () => {
  const printed = await print(
    WAYS.map(
      (way) =>
        `FlexMain((N("justify-content") :> N("${way[0]}")) @@ (N("writing-mode") :> N("${way[1]}")) @@ (N("direction") :> N("${way[2]}")), ${way[3] ? "TRUE" : "FALSE"}) = N("${way[4]}")`,
    ),
    false,
  );
  expect(printed).toEqual(WAYS.map(() => "TRUE"));
});

const EXPANDED: readonly (readonly [string, readonly string[]])[] = [
  ["none", ["0", "0", "auto"]],
  ["auto", ["1", "1", "auto"]],
  ["2", ["2", "1", "0%"]],
  ["2 3", ["2", "3", "0%"]],
  ["10px", ["1", "1", "10px"]],
  ["2 3 10px", ["2", "3", "10px"]],
  ["0 0 0", ["0", "0", "0px"]],
];

it("expands the flex shorthand", async () => {
  const printed = await print(
    EXPANDED.map(
      (one) =>
        `LET got == CssFlex(N("flex"), CssNoSpace(CssTokensOf(N("${one[0]}")))) IN [i \\in DOMAIN got |-> got[i].value]`,
    ),
    false,
  );
  expect(
    printed.map((text) =>
      [...text.matchAll(/<<([\d, ]+)>>/g)].map((codes) =>
        String.fromCharCode(...codes[1].split(",").map(Number)),
      ),
    ),
  ).toEqual(EXPANDED.map((one) => one[1]));
});
