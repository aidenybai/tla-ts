import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

// https://drafts.csswg.org/selectors-4/#visited-privacy
it("gives a visited link's color the alpha of an unvisited one", async () => {
  const getMixed = (now: string, was: string) => `VisitMixed(N("${now}"), N("${was}"), N("lime"))`;
  expect(
    await print(
      [
        `${getMixed("rgb(255, 0, 0)", "rgba(0, 0, 255, 0.5)")} = N("rgba(255, 0, 0, 0.5)")`,
        `${getMixed("rgba(255, 0, 0, 0.2)", "rgb(0, 0, 255)")} = N("rgb(255, 0, 0)")`,
        `${getMixed("red, lime", "rgb(0, 0, 255)")} = N("lime")`,
        `${getMixed("red", "blue, lime")} = N("blue, lime")`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE"]);
});

it("takes nothing but colors from the rules of a visited link", async () => {
  const usual = '[block |-> <<[name |-> N("width")]>>]';
  const visited = '[block |-> <<[name |-> N("height")], [name |-> N("color")]>>]';
  expect(
    await print(
      [
        `VisitMatches(<<${usual}>>, <<${usual}, ${visited}>>) = <<${usual}, [block |-> <<[name |-> N("color")]>>]>>`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE"]);
});
