import type { Place } from "./bug-map";

const PIECES_PER_LEG = 60;
const LEG_SECONDS = 1.9;
const WAIT = 0.45;
const START_SECONDS = 1.4;

const getCurve = (before: number, from: number, to: number, after: number, amount: number) =>
  0.5 *
  (2 * from +
    (to - before) * amount +
    (2 * before - 5 * from + 4 * to - after) * amount ** 2 +
    (3 * from - before - 3 * to + after) * amount ** 3);
export const createLight = (stops: Place[]) => {
  const route = stops.flatMap((from, leg) => {
    const before = stops[(leg - 1 + stops.length) % stops.length];
    const to = stops[(leg + 1) % stops.length];
    const after = stops[(leg + 2) % stops.length];
    return Array.from({ length: PIECES_PER_LEG }, (_piece, index): Place => {
      const amount = index / PIECES_PER_LEG;
      const [across, down, depth] = from.map((value, axis) =>
        getCurve(before[axis], value, to[axis], after[axis], amount),
      );
      return [across, down, depth];
    });
  });

  const getLight = (clock: number) => {
    const time = Math.max(0, clock - START_SECONDS) / LEG_SECONDS;
    const leg = Math.floor(time);
    const amount = time - leg;
    const moved = Math.max(0, (amount - WAIT) / (1 - WAIT)) ** 1.7;
    const at = ((leg % stops.length) + moved) * PIECES_PER_LEG;
    const piece = Math.floor(at);
    const from = route[piece % route.length];
    const to = route[(piece + 1) % route.length];
    const [across, down, depth] = from.map(
      (value, axis) => value + (to[axis] - value) * (at - piece),
    );
    const place: Place = [across, down, depth];
    return {
      head: { place, at, power: Math.min(1, Math.max(0, clock - START_SECONDS) * 2) },
      ripple: { place: stops[leg % stops.length], age: amount * LEG_SECONDS },
    };
  };

  return { route, getLight };
};
