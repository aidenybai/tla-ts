const LIMB_DIGITS = 3;
const ZERO = 48;
const LETTER = 87;

const getDigit = (digits: string, index: number) => {
  const code = index < 0 ? ZERO : digits.charCodeAt(index);
  return code < LETTER ? code - ZERO : code - LETTER;
};

export const splitLimbs = (magnitude: bigint) => {
  if (magnitude === 0n) return [];
  const digits = magnitude.toString(32);
  // eslint-disable-next-line unicorn/no-new-array
  const limbs = new Array<number>(Math.ceil(digits.length / LIMB_DIGITS));
  for (let index = 0; index < limbs.length; index++) {
    const last = digits.length - 1 - index * LIMB_DIGITS;
    limbs[index] =
      getDigit(digits, last) + getDigit(digits, last - 1) * 32 + getDigit(digits, last - 2) * 1024;
  }
  return limbs;
};
