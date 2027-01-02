import { expect, it } from "vite-plus/test";
import { createJavaRandom } from "../../src/tlc/random";

const MULTIPLIER = 0x5deece66dn;
const MASK = (1n << 48n) - 1n;

it.each([0n, 1n, -1n, 42n, 0x5deece66dn, (1n << 63n) - 1n, -(1n << 63n)])(
  "steps the state of java.util.Random from seed %s",
  (seed) => {
    const random = createJavaRandom(seed);
    let state = (seed ^ MULTIPLIER) & MASK;
    expect(random.getState()).toBe(state);
    for (let step = 0; step < 200; step++) {
      state = (state * MULTIPLIER + 0xbn) & MASK;
      const high = state >> 22n;
      state = (state * MULTIPLIER + 0xbn) & MASK;
      const low = state >> 21n;
      expect(random.nextDouble()).toBe(Number((high << 27n) + low) / 2 ** 53);
      expect(random.getState()).toBe(state);
    }
  },
);

it("goes back to a state it is given", () => {
  const random = createJavaRandom(7n);
  random.nextLong();
  const state = random.getState();
  const drawn = [random.nextDouble(), random.nextLong(), random.nextDouble()];
  random.setState(state);
  expect([random.nextDouble(), random.nextLong(), random.nextDouble()]).toEqual(drawn);
});
