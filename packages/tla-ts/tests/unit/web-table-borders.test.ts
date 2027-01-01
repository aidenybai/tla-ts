import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const RIMS = {
  thin: `[node |-> 1, side |-> 1, style |-> N("double"), w |-> 64]`,
  thick: `[node |-> 2, side |-> 3, style |-> N("dotted"), w |-> 128]`,
  solid: `[node |-> 3, side |-> 1, style |-> N("solid"), w |-> 128]`,
  second: `[node |-> 4, side |-> 1, style |-> N("solid"), w |-> 128]`,
  hidden: `[node |-> 5, side |-> 1, style |-> N("hidden"), w |-> 0]`,
  none: `[node |-> 6, side |-> 1, style |-> N("none"), w |-> 0]`,
};

const getWinner = (...rims: readonly string[]) =>
  `LET won == TableWinner(<<${rims.join(", ")}>>) IN IF won = Absent THEN 0 ELSE won.node`;

describe.each([true, false])("collapsed borders, native: %s", (isNative) => {
  it("picks the border that wins (CSS 2 §17.6.2.1)", async () => {
    const winners = await print(
      [
        getWinner(RIMS.thin, RIMS.thick),
        getWinner(RIMS.thick, RIMS.solid),
        getWinner(RIMS.solid, RIMS.second),
        getWinner(RIMS.second, RIMS.solid),
        getWinner(RIMS.solid, RIMS.hidden),
        getWinner(RIMS.none, RIMS.thin),
        getWinner(RIMS.none),
        "TableWinner(<<>>) = Absent",
      ],
      { isNative },
    );
    expect(winners).toEqual(["2", "3", "3", "4", "0", "1", "0", "TRUE"]);
  });

  it("takes tracks that aren't visible away with their gaps", async () => {
    const places = await print(
      [
        "[i \\in 1..4 |-> TableBefore(<<10, 20, 30>>, {2}, i, 3)] \\o <<>>",
        "TableAcross(<<10, 20, 30>>, {}, 1, 3, 3)",
        "TableAcross(<<10, 20, 30>>, {2}, 1, 3, 3)",
        "TableAcross(<<10, 20, 30>>, {2, 3}, 1, 3, 3)",
        "TableAcross(<<10, 20, 30>>, {2}, 2, 1, 3)",
      ],
      { isNative },
    );
    expect(places).toEqual(["<<3, 16, 16, 49>>", "66", "43", "10", "0"]);
  });
});
