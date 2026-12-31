import { describe, expect, it } from "vite-plus/test";
import { RepeatedSteps } from "../../src/repeated-steps";

const findRepeats = (steps: number[][]) => {
  const hashes = Int32Array.from(steps.flatMap((step) => step.slice(0, 2)));
  const actions = Int32Array.from(steps, (step) => step[2]);
  const repeats = new RepeatedSteps();
  repeats.start(steps.length);
  return steps.map((_step, index) => repeats.has(hashes, actions, index));
};

describe("RepeatedSteps", () => {
  it("finds a step whose hash and action an earlier one has", () => {
    const steps = [
      [1, 2, 0],
      [1, 2, 1],
      [1, 3, 0],
      [1, 2, 0],
      [0, 0, 0],
      [0, 0, 0],
      [-1, -2, 1],
      [-1, -2, 1],
    ];
    expect(findRepeats(steps)).toEqual([false, false, false, true, false, true, false, true]);
  });

  it("tells apart the steps of different states", () => {
    const hashes = Int32Array.of(5, 6);
    const actions = Int32Array.of(0);
    const repeats = new RepeatedSteps();
    repeats.start(2);
    expect(repeats.has(hashes, actions, 0)).toBe(false);
    expect(repeats.has(hashes, actions, 0)).toBe(true);
    repeats.start(2);
    expect(repeats.has(hashes, actions, 0)).toBe(false);
  });

  it("keeps every step of a state with many", () => {
    const steps = Array.from({ length: 1000 }, () => [7, 7, 0]);
    expect(findRepeats(steps)).not.toContain(true);
  });

  it("agrees with a set on random steps", () => {
    let state = 17;
    const getRandom = (limit: number) => {
      state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
      return (state >>> 8) % limit;
    };
    for (let round = 0; round < 500; round++) {
      const steps = Array.from({ length: 1 + getRandom(128) }, () => [
        getRandom(4) << getRandom(12),
        getRandom(3),
        getRandom(2),
      ]);
      const known = new Set<string>();
      const expected = steps.map((step) => {
        const isKnown = steps.length > 1 && known.has(step.join());
        known.add(step.join());
        return isKnown;
      });
      expect(findRepeats(steps)).toEqual(expected);
    }
  });
});
