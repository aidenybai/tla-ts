import inRange from "lodash-es/inRange.js";

let end = 5;

export const moveEnd = (nextEnd: number) => {
  end = nextEnd;
};

export const isEveryMemberPositive = (value: number) => !inRange(value, 0, end) || value >= 0;
