import type { Value } from "../values";
import { getNumber } from "./heap";

export const MOST_NATIVE_LIMBS = 71_000_000;
const LIMB_DIGITS = 3;
const LIMBS_IN_NUMBER = 3;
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

const joinRange = (limbs: readonly Value[], start: number, end: number): bigint => {
  if (end - start <= LIMBS_IN_NUMBER) {
    let low = 0;
    for (let index = end - 1; index >= start; index--) low = low * 32768 + getNumber(limbs[index]);
    return BigInt(low);
  }
  const middle = start + ((end - start) >> 1);
  return (
    (joinRange(limbs, middle, end) << BigInt((middle - start) * 15)) +
    joinRange(limbs, start, middle)
  );
};

export const joinLimbs = (limbs: readonly Value[]) =>
  limbs.length === 0 ? 0n : joinRange(limbs, 0, limbs.length);
