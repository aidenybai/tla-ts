import { describe, expect, it } from "vite-plus/test";
import { claimState, createStateClaims, isClaimed, MERGED } from "../../src/state-claims";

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
});
