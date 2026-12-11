import { describe, expect, it } from "vite-plus/test";
import { createNames } from "../../src/typescript/names";

describe("gives each base a name that no earlier name or reserved word takes", () => {
  it("numbers a base past the names that earlier bases took", () => {
    const names = createNames(new Set(["kept"]));
    const bases = ["value", "value", "value_1", "x_2", "x", "x", "x", "kept", "Perms", "1"];
    expect(bases.map((base) => names.getFresh(base))).toEqual([
      "value",
      "value_1",
      "value_1_1",
      "x_2",
      "x",
      "x_1",
      "x_3",
      "kept_1",
      "Perms_1",
      "v1",
    ]);
  });
});
