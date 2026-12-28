import { describe, expect, it } from "vite-plus/test";
import { createNames, getFreshName } from "../../src/typescript/names";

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

  it("numbers a base that ends in a number past the names its prefix took", () => {
    const names = createNames(new Set());
    const bases = ["x", "x", "x", "x", "x_5", "x_5", "x_5", "x_5", "x_5_2", "x_3"];
    expect(bases.map((base) => names.getFresh(base))).toEqual([
      "x",
      "x_1",
      "x_2",
      "x_3",
      "x_5",
      "x_5_1",
      "x_5_2",
      "x_5_3",
      "x_5_2_1",
      "x_3_1",
    ]);
  });

  it("numbers a base past the reserved names that end in a number", () => {
    const names = createNames(new Set(["x_1", "x_3", "x_1_1"]));
    const bases = ["x", "x", "x", "x", "x_1", "x_1"];
    expect(bases.map((base) => names.getFresh(base))).toEqual([
      "x",
      "x_2",
      "x_4",
      "x_5",
      "x_1_2",
      "x_1_3",
    ]);
  });

  it("spells an index the way getFresh spells the same name", () => {
    const bases = ["value", "value", "value_1", "x_2", "x", "x", "x", "kept", "Perms", "1"];
    const names = createNames(new Set(["kept"]));
    const spelled = createNames(new Set(["kept"]));
    expect(bases.map((base) => getFreshName(base, names.getFreshIndex(base)))).toEqual(
      bases.map((base) => spelled.getFresh(base)),
    );
  });
});
