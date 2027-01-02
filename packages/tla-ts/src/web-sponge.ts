const LANES = 25;
const ROUNDS = 24;

const getRoundConstants = () => {
  const constants = new Int32Array(2 * ROUNDS);
  let register = 1;
  for (let round = 0; round < ROUNDS; round++) {
    for (let power = 0; power < 7; power++) {
      if ((register & 1) === 1) {
        const bit = 2 ** power - 1;
        constants[2 * round + (bit < 32 ? 1 : 0)] ^= 1 << (bit % 32);
      }
      register = register & 0x80 ? ((register << 1) ^ 0x171) & 0xff : register << 1;
    }
  }
  return constants;
};

const getMoves = () => {
  const moves: number[] = [];
  let column = 1;
  let row = 0;
  for (let step = 0; step < LANES - 1; step++) {
    const nextRow = (2 * column + 3 * row) % 5;
    column = row;
    row = nextRow;
    moves.push(column + 5 * row, (((step + 1) * (step + 2)) / 2) % 64);
  }
  return Int32Array.from(moves);
};

const ROUND_CONSTANTS = getRoundConstants();
const MOVES = getMoves();

const mixLanes = (state: Int32Array, sums: Int32Array, rounds: number) => {
  for (let round = ROUNDS - rounds; round < ROUNDS; round++) {
    for (let column = 0; column < 10; column++) {
      sums[column] =
        state[column] ^
        state[column + 10] ^
        state[column + 20] ^
        state[column + 30] ^
        state[column + 40];
    }
    for (let column = 0; column < 10; column += 2) {
      const before = (column + 8) % 10;
      const after = (column + 2) % 10;
      const high = sums[before] ^ ((sums[after] << 1) | (sums[after + 1] >>> 31));
      const low = sums[before + 1] ^ ((sums[after + 1] << 1) | (sums[after] >>> 31));
      for (let lane = column; lane < 2 * LANES; lane += 10) {
        state[lane] ^= high;
        state[lane + 1] ^= low;
      }
    }
    let high = state[2];
    let low = state[3];
    for (let move = 0; move < MOVES.length; move += 2) {
      const target = 2 * MOVES[move];
      const count = MOVES[move + 1];
      const isSwapped = count >= 32;
      const first = isSwapped ? low : high;
      const second = isSwapped ? high : low;
      const shift = count % 32;
      high = state[target];
      low = state[target + 1];
      state[target] = shift === 0 ? first : (first << shift) | (second >>> (32 - shift));
      state[target + 1] = shift === 0 ? second : (second << shift) | (first >>> (32 - shift));
    }
    for (let row = 0; row < 2 * LANES; row += 10) {
      for (let column = 0; column < 10; column++) sums[column] = state[row + column];
      for (let column = 0; column < 10; column++) {
        state[row + column] ^= ~sums[(column + 2) % 10] & sums[(column + 4) % 10];
      }
    }
    state[0] ^= ROUND_CONSTANTS[2 * round];
    state[1] ^= ROUND_CONSTANTS[2 * round + 1];
  }
};

const getHalf = (octet: number) => 2 * (octet >>> 3) + ((octet & 4) === 0 ? 1 : 0);

export const runSponge = (
  octets: Uint8Array,
  rate: number,
  suffix: number,
  rounds: number,
  size: number,
) => {
  const state = new Int32Array(2 * LANES);
  const sums = new Int32Array(10);
  let offset = 0;
  for (let index = 0; index < octets.length; index++) {
    state[getHalf(offset)] ^= octets[index] << (8 * (offset & 3));
    if (++offset === rate) {
      mixLanes(state, sums, rounds);
      offset = 0;
    }
  }
  state[getHalf(offset)] ^= suffix << (8 * (offset & 3));
  state[getHalf(rate - 1)] ^= 0x80 << 24;
  mixLanes(state, sums, rounds);
  const output = new Uint8Array(size);
  offset = 0;
  for (let index = 0; index < size; index++) {
    if (offset === rate) {
      mixLanes(state, sums, rounds);
      offset = 0;
    }
    output[index] = state[getHalf(offset)] >>> (8 * (offset & 3));
    offset++;
  }
  return output;
};
