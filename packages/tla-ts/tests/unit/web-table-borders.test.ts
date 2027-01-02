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

const LAPPED_RIMS = `LET tr == [type |-> "element"]
      sides == {N("top"), N("right"), N("bottom"), N("left")}
      v == [name \\in {N("margin-") \\o side : side \\in sides} \\cup {N("padding-") \\o side : side \\in sides} \\cup {N("border-") \\o side \\o N("-width") : side \\in sides} |-> N("1px")]
        @@ [name \\in {N("border-") \\o side \\o N("-style") : side \\in sides} |-> N("solid")] @@ (N("direction") :> N("ltr"))
      Row(node) == [node |-> node, v |-> v, display |-> N("table-row")]
      Cell(row, rows, cols) == [box |-> Row(Null), row |-> row, col |-> 1, rows |-> rows, cols |-> cols]
      Section == [box |-> Row(tr), rows |-> <<Row(tr)>>]
      rims == TableRims(Row(Null), [rows |-> <<Row(tr), Row(tr)>>, count |-> 2, cells |-> <<Cell(1, 2, 1), Cell(2, 1, 2)>>, ends |-> <<1, 2>>, sections |-> <<Section, Section>>, strips |-> <<>>])
  IN [col \\in 1..2 |-> rims.across[<<1, col>>] = Absent] \\o <<>>`;

const CORNER_RIMS = `LET Rim(name, rank) == name :> [node |-> name, rank |-> rank, side |-> 1, style |-> N("solid"), w |-> 384]
      Of(at, name, rank) == [spot \\in {at} |-> Rim(name, rank)[name]]
      Line(n) == n * 640
      lines == TableRimLines([rims |-> [across |-> Of(<<1, 2>>, "cell", 1), along |-> Of(<<1, 1>>, "column", 5)]], Line, Line)
  IN [i \\in DOMAIN lines |-> lines[i].node] \\o <<>>`;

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

  // https://drafts.csswg.org/css-tables-3/#border-collapsing
  it("draws no border through a cell that another one covers a part of", async () => {
    expect(await print([LAPPED_RIMS], { isNative })).toEqual(["<<TRUE, FALSE>>"]);
  });

  // https://drafts.csswg.org/css2/#border-conflict-resolution
  it("gives a corner to the cell's border among equally wide ones", async () => {
    expect(await print([CORNER_RIMS], { isNative })).toEqual(['<<"column", "cell">>']);
  });
});
