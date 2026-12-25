import difference from "lodash-es/difference.js";
import intersection from "lodash-es/intersection.js";
import union from "lodash-es/union.js";

let left: number[] = [];
let right: number[] = [];

export const addLeft = (value: 1 | 2) => {
  left = union(left, [value]);
};

export const addRight = (value: 1 | 2) => {
  right = union([value], right);
};

export const areUnionsUnique = () =>
  new Set(left).size === left.length && new Set(right).size === right.length;

export const isEveryValueCountedOnce = () =>
  union(left, right).length === left.length + right.length - intersection(left, right).length;

export const isLeftSplitInTwo = () =>
  difference(left, right).length + intersection(left, right).length === left.length &&
  difference(left, right).every((value) => !right.includes(value));
