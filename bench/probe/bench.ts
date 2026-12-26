const STATES = Number(process.argv[2] ?? 1_700_000), WIDTH = 9, bits = Math.ceil(Math.log2(STATES * 2));
const mask = (1 << bits) - 1, wrap = (mask << 1) | 1;
const words = new Int32Array(STATES * 4);
for (let i = 0; i < STATES; i++) { words[i * 4] = i; words[i * 4 + 1] = i >>> 7; words[i * 4 + 2] = Math.imul(i, 77) & 0xffff; words[i * 4 + 3] = i & 15; }
const lane = (seed: number, w: number, m1: number, r1: number, m2: number, r2: number, times: number, add: number): number => { const h = Math.imul(w, m1); let a = seed ^ Math.imul((h << r1) | (h >>> (32 - r1)), m2); a = (a << r2) | (a >>> (32 - r2)); return (Math.imul(a, times) + add) | 0; };
const hashA = (p: number): number => { let a: number = -2128831035; for (let k: number = 0; k < 4; k++) a = lane(a, words[p + k] | 0, -862048943, 15, 461845907, 13, 5, -430675100); a ^= a >>> 16; a = Math.imul(a, -2048144789); return a ^ (a >>> 13); };
const hashB = (p: number): number => { let b: number = -1756908916; for (let k: number = 0; k < 4; k++) b = lane(b, words[p + k] | 0, -2048144777, 13, -1028477379, 17, 9, 668265263); b ^= b >>> 15; b = Math.imul(b, -1640531535); return b ^ (b >>> 16); };
let seedState = 1;
const pick = (count: number): number => { seedState = (Math.imul(seedState, 1664525) + 1013904223) | 0; return Math.floor(((seedState >>> 0) / 4294967296) * count) | 0; };
const direct = () => {
  const slots = new Int32Array(2 << bits); let distinct: number = 0; seedState = 1;
  for (let from: number = 0; from < STATES; from++) for (let j: number = 0; j < WIDTH; j++) {
    const at: number = j === 0 ? from : pick(from + 1); const p: number = at << 2; const a = hashA(p), b = hashB(p);
    for (let base: number = (a & mask) << 1; ; base = (base + 2) & wrap) { const low = slots[base] | 0, high = slots[base + 1] | 0; if (low === a && high === b) break; if ((low | high) === 0) { slots[base] = a; slots[base + 1] = b; distinct++; break; } }
  }
  return distinct;
};
const batched = (touch: boolean) => {
  const slots = new Int32Array(2 << bits), pending = new Int32Array(64); let distinct: number = 0, sink: number = 0; seedState = 1;
  for (let from: number = 0; from < STATES; from++) {
    for (let j: number = 0; j < WIDTH; j++) { const at: number = j === 0 ? from : pick(from + 1); const p: number = at << 2; const a = hashA(p); pending[j * 2] = a; pending[j * 2 + 1] = hashB(p); if (touch) sink ^= slots[(a & mask) << 1] | 0; }
    for (let j: number = 0; j < WIDTH; j++) { const a = pending[j * 2] | 0, b = pending[j * 2 + 1] | 0;
      for (let base: number = (a & mask) << 1; ; base = (base + 2) & wrap) { const low = slots[base] | 0, high = slots[base + 1] | 0; if (low === a && high === b) break; if ((low | high) === 0) { slots[base] = a; slots[base + 1] = b; distinct++; break; } } }
  }
  return distinct + (sink === 12345 ? 1 : 0);
};
const hashOnly = () => { let sum: number = 0; seedState = 1; for (let from: number = 0; from < STATES; from++) for (let j: number = 0; j < WIDTH; j++) { const p: number = (j === 0 ? from : pick(from + 1)) << 2; sum ^= hashA(p) ^ hashB(p); } return sum; };
const cases: [string, () => number][] = [["direct", direct], ["batched", () => batched(false)], ["batched+touch", () => batched(true)], ["hash only", hashOnly]];
const best = new Map<string, number>(), answers = new Map<string, number>();
for (let round = 0; round < 5; round++) for (const [name, run] of cases) { const start = performance.now(); answers.set(name, run()); best.set(name, Math.min(best.get(name) ?? 1e9, performance.now() - start)); }
for (const [name, ms] of best) console.log(`${STATES} ${name.padEnd(14)} ${ms.toFixed(0).padStart(5)} ms ${answers.get(name)}`);
