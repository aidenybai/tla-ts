import { clamp, sortBy, union } from "lodash-es";

let levels: number[] = [];

export const addLevel = (value: 1 | 9) => {
  levels = sortBy(union(levels, [clamp(value, 0, 5)]));
};

export const isSortedAndUnique = () =>
  levels.every((level, index) => index === 0 || levels[index - 1] < level);

export const isEveryLevelClamped = () => levels.every((level) => level <= 5);
