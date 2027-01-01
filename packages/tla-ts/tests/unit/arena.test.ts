import { expect, it } from "vite-plus/test";
import { addPage, type Arena, createArena, RESERVED_BYTES } from "../../src/typed-tier-runtime";

const write = (arena: Arena, length: number, mark: number) => {
  arena.start = arena.size;
  if (arena.size + length > arena.data.length) addPage(arena, length);
  arena.data.fill(mark, arena.size, arena.size + length);
  arena.size += length;
};

it("starts with a small page and adds larger ones", () => {
  const arena = createArena();
  const first = arena.data.length;
  expect(first).toBeGreaterThanOrEqual(2 * RESERVED_BYTES);
  expect(first).toBeLessThan(1 << 22);
  while (arena.pages.length < 9) write(arena, RESERVED_BYTES, 1);
  const lengths = arena.pages.map((page) => page.length);
  expect(lengths[1]).toBe(2 * first);
  expect(lengths.at(-1)).toBe(lengths.at(-2));
  expect(arena.words.length * 4).toBe(arena.data.length);
});

it("adds a page that holds the state it is writing", () => {
  const arena = createArena();
  const length = 5 << 20;
  write(arena, 100, 1);
  write(arena, length, 2);
  expect(arena.pages).toHaveLength(2);
  expect(arena.ends).toEqual([100]);
  expect(arena.data.subarray(0, length).every((byte) => byte === 2)).toBe(true);
  expect(() => write(arena, 1 << 25, 3)).toThrow();
});

it("uses a spare page only if the state fits in it", () => {
  const arena = createArena();
  const small = arena.data;
  write(arena, small.length, 1);
  arena.spares.push(small);
  write(arena, 2 * small.length, 2);
  expect(arena.data).not.toBe(small);
  const large = arena.data;
  arena.spares.push(large);
  write(arena, large.length, 3);
  expect(arena.data).toBe(large);
});
