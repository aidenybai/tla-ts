import { describe, expect, it } from "vite-plus/test";
import { createWordGrower, growSlots, reserveSlots, spreadSlots } from "../../src/shared-slots";
import { getNextSlot } from "../../src/state-slots";

const createRandom = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    return (state ^ (state >>> 13)) | 0;
  };
};

const findSlot = (slots: Int32Array, mask: number, low: number, high: number) => {
  const wrap = (mask << 1) | 1;
  let base = (low & mask) << 1;
  for (let step = 2; ; step += 2) {
    if (slots[base] === low && slots[base + 1] === high) return base;
    if (slots[base] === 0 && slots[base + 1] === 0) return -1 - base;
    base = getNextSlot(base, step, wrap);
  }
};

const fill = (slots: Int32Array, mask: number, count: number, getHash: () => [number, number]) => {
  const hashes: [number, number][] = [];
  while (hashes.length < count) {
    const [low, high] = getHash();
    if (low === 0 && high === 0) continue;
    const base = findSlot(slots, mask, low, high);
    if (base >= 0) continue;
    slots[-1 - base] = low;
    slots[-base] = high;
    hashes.push([low, high]);
  }
  return hashes;
};

const expectHashes = (slots: Int32Array, mask: number, hashes: [number, number][]) => {
  for (const [low, high] of hashes) {
    expect(findSlot(slots, mask, low, high)).toBeGreaterThanOrEqual(0);
  }
  let used = 0;
  for (let base = 0; base < slots.length; base += 2) {
    if (slots[base] !== 0 || slots[base + 1] !== 0) used++;
  }
  expect(used).toBe(hashes.length);
};

describe("a table that grows where it is", () => {
  it.each([64, 256, 4096])("keeps every hash of %i slots", (count) => {
    for (let seed = 1; seed <= 20; seed++) {
      const random = createRandom(seed);
      const slots = new Int32Array(4 * count);
      const hashes = fill(slots, count - 1, (count * 7) / 8, () => [
        seed % 3 === 0 ? random() & 31 : random(),
        seed % 3 === 1 ? random() & 1 : random(),
      ]);
      spreadSlots(slots, 2 * count - 1);
      expectHashes(slots, 2 * count - 1, hashes);
    }
  });

  it("doubles shared memory and keeps older views of it", () => {
    const count = 1 << 14;
    const memory = reserveSlots(count);
    if (memory === undefined) throw new Error("memory");
    const older = new Int32Array(memory.buffer);
    const random = createRandom(7);
    const hashes = fill(older, count - 1, (count * 7) / 8, () => [random(), random()]);
    const once = growSlots(memory, count - 1);
    if (once === undefined) throw new Error("growth");
    expect(once.length).toBe(2 * older.length);
    expectHashes(once, 2 * count - 1, hashes);
    const twice = growSlots(memory, 2 * count - 1);
    if (twice === undefined) throw new Error("growth");
    expectHashes(twice, 4 * count - 1, hashes);
    expect(older).toEqual(twice.subarray(0, older.length));
  });

  it("refuses a table that doesn't fit in the memory", () => {
    expect(reserveSlots(2 ** 30)).toBeUndefined();
  });
});

describe("an array that grows where it is", () => {
  it("keeps its words and adds zeros", () => {
    const grow = createWordGrower();
    expect(grow(1000).buffer).toBeInstanceOf(ArrayBuffer);
    const first = grow((1 << 20) + 5);
    expect(first.length).toBeGreaterThanOrEqual((1 << 20) + 5);
    first[0] = 7;
    first[1 << 20] = -3;
    const second = grow((1 << 21) + 9);
    expect(second.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(second.length).toBeGreaterThanOrEqual((1 << 21) + 9);
    expect([second[0], second[1 << 20], second[1 << 21]]).toEqual([7, -3, 0]);
  });

  it("gives each grower its own words", () => {
    const first = createWordGrower()(1 << 20);
    const second = createWordGrower()(1 << 20);
    first[3] = 1;
    expect(second[3]).toBe(0);
  });
});
