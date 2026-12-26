import { translate } from "./translate";
const round = (shift: number) => `{ const key = (seed >>> ${shift}) & 255; const start = keys[key];
const a = table[start | (low & 255)] ^ table[start | 256 | ((low >>> 8) & 255)] ^ table[start | 512 | ((low >>> 16) & 255)] ^ table[start | 768 | (low >>> 24)] ^ table[start | (high & 255)] ^ table[start | 256 | ((high >>> 8) & 255)];
const b = table[start | 512 | (low & 255)] ^ table[start | 768 | ((low >>> 8) & 255)] ^ table[start | ((low >>> 16) & 255)] ^ table[start | 256 | (low >>> 24)] ^ table[start | 512 | (high & 255)] ^ table[start | 768 | ((high >>> 8) & 255)];
low = a ^ keys[key + 256]; high = b ^ keys[key + 512]; }`;
const HASH = `return (seed) => { let low = 1; let high = 2; ${[0, 8, 16, 24].map(round).join("\n")} out[0] = low; out[1] = high; };`;
const SEARCH = `
const queue = new Int32Array(limit); const slots = new Int32Array(1 << 18); const mask = (1 << 18) - 1;
let count = 0; let generated = 0;
const insert = (state) => { generated++; let at = Math.imul(state ^ (state >>> 15), 0x9e3779b1) >>> 14;
  for (;;) { const found = slots[at]; if (found === 0) break; if (queue[found - 1] === state) return; at = (at + 1) & mask; }
  queue[count] = state; count++; slots[at] = count; };
const next = (state) => { for (let index = 0; index < 6; index++) { const own = (state >>> (index * 2)) & 3;
  if (own === 3) insert(state & ~(3 << (index * 2))); else if (own < 3) insert(state + (1 << (index * 2)));
  const other = (index + 1) % 6; if (((state >>> (other * 2)) & 3) === 0 && own > 0) insert(state ^ (1 << (12 + index))); } };
return () => { slots.fill(0); count = 0; generated = 0; insert(0); for (let index = 0; index < count; index++) next(queue[index]); return generated * 1000003 + count; };`.replace("% 6", "- (index === 5 ? 6 : 0)");
const keys = Int32Array.from({ length: 1024 }, (_v, i) => (i < 256 ? (i & 3) << 10 : Math.imul(i, 0x9e3779b1)));
const table = Int32Array.from({ length: 4096 }, (_v, i) => Math.imul(i + 7, 0x85ebca6b));
const makers: [string, (p: string, s: string) => (...x: any[]) => any][] = [["new Function", (p, s) => new Function(p, s) as any], ["closures", translate]];
const best = new Map<string, number>(), answers = new Map<string, unknown>();
const runs = makers.map(([name, make]) => {
  const out = new Int32Array(2); const hash = make("keys, table, out", HASH)(keys, table, out); const search = make("limit", SEARCH)(1 << 18);
  return { name, hash: () => { let sum = 0; for (let i = 0; i < 40000; i++) { hash(Math.imul(i, 77777)); sum = (sum + out[0] + out[1]) | 0; } return sum; }, search };
});
for (let r = 0; r < 12; r++) for (const run of runs) for (const kind of ["hash", "search"] as const) {
  const start = process.cpuUsage(); const answer = run[kind](); const used = process.cpuUsage(start); const ms = (used.user + used.system) / 1000; const key = `${kind} ${run.name}`;
  best.set(key, Math.min(best.get(key) ?? 1e9, ms)); answers.set(key, answer);
}
for (const [key, ms] of [...best].sort()) console.log(key.padEnd(22), ms.toFixed(1).padStart(8), "ms", answers.get(key));
