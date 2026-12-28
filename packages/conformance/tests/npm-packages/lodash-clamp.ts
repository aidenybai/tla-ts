import clamp from "lodash-es/clamp.js";
import inRange from "lodash-es/inRange.js";

let level = 5;

export const change = (amount: number) => {
  level = clamp(level + amount, 0, 10);
};

export const isLevelKept = () => inRange(level, 11);

export const isClampedOnce = (value: number, lower: number, upper: number) =>
  clamp(clamp(value, lower, upper), lower, upper) === clamp(value, lower, upper);

export const isRangeHalfOpen = (value: number, start: number, end: number) =>
  start > end || inRange(value, start, end) === (start <= value && value < end);
