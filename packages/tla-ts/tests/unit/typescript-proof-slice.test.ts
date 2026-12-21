import { describe, expect, it } from "vite-plus/test";
import { getSlice } from "../../src/typescript/spec/proof-slice";

describe("proof slices of replaced constants", () => {
  it("forwards a replaced constant's arguments to its replacement", () => {
    const slice = getSlice(
      [
        {
          name: "Hooks",
          text: "---- MODULE Hooks ----\nCONSTANT Slots(_, _)\nStubSlots(a, b) == a\nUse == Slots(1, 2)\n====\n",
        },
      ],
      {
        roots: ["Use"],
        isCut: () => false,
        isLifted: () => false,
        replaced: new Map([["Slots", "StubSlots"]]),
      },
    );
    expect(slice.units).toEqual([
      "StubSlots(a, b) == a",
      "Slots(p1, p2) == StubSlots(p1, p2)",
      "Use == Slots(1, 2)",
    ]);
  });
});
