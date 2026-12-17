// A walk along a line, whose program the plain check accepts, so a check's workers replay that check.
let x = 0;
let label = "start";

export const step = (by: 1 | 2) => {
  if (x + by > 9) return;
  x += by;
  label = `at ${x}`;
};

export const isNamed = () => label.startsWith(x === 0 ? "start" : "at");
