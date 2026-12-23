import * as counter from "./counter";
import { next, prove } from "tla-ts";

export const Init = () => counter.count === 0;
export const Increment = (n: number) =>
  n > 0 ? next(counter.count) === counter.count + n : next(counter.count) === counter.count;
export const Reset = () => next(counter.count) === 0;
export const NonNegative = () => counter.count >= 0;

prove(counter, {
  init: Init,
  actions: { increment: Increment, reset: Reset },
  invariants: [NonNegative],
});
