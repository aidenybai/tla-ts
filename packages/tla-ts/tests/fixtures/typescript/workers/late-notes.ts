let left = 0;
let right = 0;

export const goLeft = () => {
  if (left < 3) left += 1;
  if (left === 3 && right === 3) setImmediate(() => {});
};

export const goRight = () => {
  if (right < 3) right += 1;
};

export const refuse = () => {
  if (left === 1 && right === 3) throw new Error("refused");
};

export const swap = () => {
  if (left === 1 && right === 2) throw new Error("swapped");
};
