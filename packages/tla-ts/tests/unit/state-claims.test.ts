import { describe, expect, it } from "vite-plus/test";
import {
  claimState,
  createStateClaims,
  isClaimed,
  keepUnsent,
  MERGED,
  type SentStates,
} from "../../src/state-claims";
import { getNextSlot } from "../../src/state-slots";

const createSearch = (first: number, merged: number[][] = []): SentStates => {
  const slots = new Int32Array(16);
  for (const [low, high] of merged) {
    let slot = (low << 1) & 15;
    for (let step = 2; slots[slot] !== 0; step += 2) slot = getNextSlot(slot, step, 15);
    slots[slot] = low;
    slots[slot + 1] = high;
  }
  return {
    claims: createStateClaims(),
    first,
    coordHashes: merged.length === 0 ? undefined : slots,
    coordMask: 7,
    found: 0,
    sent: { hasZero: false },
  };
};

const keep = (search: SentStates, states: number[][]) => {
  const hashes = Int32Array.from(states.flat());
  const places = Int32Array.from(states.keys());
  const kept = keepUnsent(search, hashes, places, states.length);
  const left = Array.from({ length: kept }, (_state, index) => [
    hashes[2 * index],
    hashes[2 * index + 1],
  ]);
  return { left, places: [...places.subarray(0, kept)] };
};

describe("state claims", () => {
  it("tells a chunk what it or an earlier chunk sends", () => {
    const claims = createStateClaims();
    expect(isClaimed(claims, 5, 9, 100)).toBe(false);
    claimState(claims, 5, 9, 100);
    expect(isClaimed(claims, 5, 9, 100)).toBe(true);
    expect(isClaimed(claims, 5, 9, 612)).toBe(true);
    expect(isClaimed(claims, 5, 9, 99)).toBe(false);
    expect(isClaimed(claims, 6, 9, 612)).toBe(false);
    claimState(claims, 5, 9, 40);
    expect(isClaimed(claims, 5, 9, 99)).toBe(true);
    claimState(claims, 5, 9, MERGED);
    expect(isClaimed(claims, 5, 9, 1)).toBe(true);
  });

  it("forgets a claim when another state takes its place", () => {
    const claims = createStateClaims();
    claimState(claims, -7, 1 << 16, 1);
    claimState(claims, -7, 1 << 17, 1);
    expect(isClaimed(claims, -7, 1 << 16, 1)).toBe(false);
    expect(isClaimed(claims, -7, 1 << 17, 1)).toBe(true);
  });

  it("refuses the words of two claims that were written at once", () => {
    const states = [
      [5, 9],
      [-12, 9],
      [5, 9 + (1 << 16)],
    ];
    const positions = [MERGED, 1, 513, 70_000];
    const claims = createStateClaims();
    const writes = states.flatMap((state) =>
      positions.map((position) => {
        claimState(claims, state[0], state[1], position);
        return { low: state[0], high: state[1], position, words: claims.slice(36, 39) };
      }),
    );
    for (const first of writes) {
      for (const second of writes) {
        for (let mix = 1; mix < 7; mix++) {
          const isMixed = first.words.some((word, index) => word !== second.words[index]);
          for (let word = 0; word < 3; word++) {
            claims[36 + word] = (((mix >> word) & 1) === 1 ? first : second).words[word];
          }
          const accepted = states.filter((state) => isClaimed(claims, state[0], state[1], 1e6));
          for (const state of accepted) {
            const isWritten = [first, second].some(
              (write) =>
                write.low === state[0] &&
                write.high === state[1] &&
                write.words.every((word, index) => word === claims[36 + index]),
            );
            expect(isWritten || !isMixed).toBe(true);
          }
        }
      }
    }
  });

  it("keeps the states of a batch that no chunk sends", () => {
    const search = createSearch(100);
    const states = [
      [5, 9],
      [6, 10],
      [5, 9],
      [-7, 11],
    ];
    expect(keep(search, states)).toEqual({
      left: [
        [5, 9],
        [6, 10],
        [-7, 11],
      ],
      places: [0, 1, 3],
    });
    expect(keep(search, states).places).toEqual([]);
    expect(keep({ ...search, first: 612 }, states).places).toEqual([]);
    expect(keep({ ...search, first: 99 }, states).places).toEqual([0, 1, 3]);
    expect(search.found).toBe(0);
  });

  it.each([0, 1, 512])("counts the merged states that the chunk at %i finds", (first) => {
    const merged = [
      [3, 20],
      [11, 21],
      [19, 22],
    ];
    const search = createSearch(first, merged);
    expect(
      keep(search, [
        [19, 22],
        [4, 23],
        [3, 20],
        [11, 22],
        [11, 21],
      ]),
    ).toEqual({
      left: [
        [4, 23],
        [11, 22],
      ],
      places: [1, 3],
    });
    expect(search.found).toBe(3);
    expect(isClaimed(search.claims, 3, 20, 1)).toBe(true);
    expect(keep(search, merged).places).toEqual([]);
  });

  it("keeps states whose hash has a word that is zero", () => {
    const search = createSearch(1, [[3, 20]]);
    const states = [
      [0, 0],
      [0, 5],
      [5, 0],
      [0, 0],
    ];
    expect(keep(search, states).places).toEqual([0, 1, 2]);
    expect(search.sent.hasZero).toBe(true);
    expect(keep(search, states).places).toEqual([]);
  });
});
