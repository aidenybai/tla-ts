import { describe, expect, it } from "vite-plus/test";
import { getNextSlot } from "../../src/state-slots";

describe("getNextSlot", () => {
  it.each([8, 64, 1024])("visits every one of %i slots once", (slotCount) => {
    const wrap = slotCount * 2 - 1;
    for (let first = 0; first < slotCount; first += 3) {
      const visited = new Set<number>();
      let base = first * 2;
      for (let step = 2; step <= slotCount * 2; step += 2) {
        visited.add(base);
        base = getNextSlot(base, step, wrap);
      }
      expect(visited.size).toBe(slotCount);
    }
  });

  it("looks at the 8 slots of a cache line first", () => {
    const lines: number[] = [];
    let base = 38;
    for (let step = 2; step <= 32; step += 2) {
      lines.push(base >> 4);
      base = getNextSlot(base, step, 1023);
    }
    expect(lines.join("")).toBe("2222222233333333");
  });
});
