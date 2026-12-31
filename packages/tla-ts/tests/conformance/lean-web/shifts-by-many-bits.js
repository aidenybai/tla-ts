// A BigInt can be shifted by any number of bits (§6.1.6.2.9, §6.1.6.2.10): to the right nothing is left but the sign, and 0 stays 0.
// A run must not write out the power of 2, which would have more bits than any BigInt.
const far = 10000000000n;
log(1n >> far, -1n >> far, 0n >> far, 0n << far, 1n << -far, -5n << -far, 5n >> 1n, -5n >> 1n, -5n << 3n);
log(1n >> 1024n, -1n >> 1025n, (1n << 2000n) >> 1999n, (1n << 2000n) >> 2001n, -(1n << 2000n) >> 2001n);
/* all:
0n -1n 0n 0n 0n -1n 2n -3n -40n
0n -1n 2n 0n -1n
*/
