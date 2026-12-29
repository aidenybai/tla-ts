let left = 0;
let right = 0;

export const goLeft = () => {
  if (left < 5) left += 1;
};

export const goRight = () => {
  if (right < 5) right += 1;
};

export const leave = () => {
  if (left === 3 && right > 3) process.exit(0);
};

export const fail = () => {
  if (left === 5 && right === 5) process.exit(3);
};
