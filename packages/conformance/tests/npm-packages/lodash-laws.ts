import clamp from "lodash-es/clamp.js";
import inRange from "lodash-es/inRange.js";
import memoize from "lodash-es/memoize.js";
import { TLA } from "tla";

const double = memoize((value: number) => value * 2);

TLA.forall(
  (value: number, lower: number, upper: number) =>
    clamp(clamp(value, lower, upper), lower, upper) === clamp(value, lower, upper),
);

TLA.forall(
  (value: number, start: number, end: number) =>
    start > end || inRange(value, start, end) === (start <= value && value < end),
);

TLA.forall((value: 0 | 1 | 2) => double(value) === value * 2 && double.cache.has(value));
