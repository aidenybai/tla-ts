import { compileRule } from "./src/rule-program";
import { createRuleRunner } from "./src/rule-engine";
import { HELPERS } from "./src/typed-tier-runtime";
import * as compiled from "./compiled";
import { readFileSync } from "node:fs";
const sources = JSON.parse(readFileSync(process.argv[2], "utf8"));
const pool: any = { fast2: new Int32Array(128), fast3: new Int32Array(1024), bit2: (a: number, b: number) => 1 << (b === 11 ? 0 : 9), bit3: (_a: number, q: number) => 1 << q };
pool.fast2[11] = 1; pool.fast2[12] = 512; for (let q = 1; q <= 8; q++) pool.fast3[269 | (q << 4)] = 1 << q;
const bench = (file: "p2" | "c0", width: number, start: number[]) => {
  const C = new Int32Array(1), G = new Int32Array(1), RP = [pool], K = [[0, 1, 2, 3, 4, 5]];
  let t = performance.now();
  const program = compileRule(sources[file], { constants: { H: HELPERS, C, G, RP, K }, states: ["state"], areWordsBooleans: new Array(width).fill(false) });
  const translate = performance.now() - t;
  const seen = new Set([start.join()]); const queue: Int32Array[] = [new Int32Array(start)]; const emitted = new Int32Array(width);
  const walk = createRuleRunner(program, emitted, () => { const key = emitted.join(); if (!seen.has(key)) { seen.add(key); queue.push(new Int32Array(emitted)); } });
  for (let i = 0; i < queue.length && queue.length < 40000; i++) { walk.registers.set(queue[i]!); walk.run(); }
  let count = 0;
  const runner = createRuleRunner(program, emitted, () => { count++; });
  const { registers } = runner;
  const emit = width === 3 ? (_a: number, _b: number, _c: number, _u: boolean) => { count++; } : (_a: number, _b: number, _c: number, _d: number, _u: boolean) => { count++; };
  const plain = new Function("H", "C", "G", "RP", "K", "emit", process.argv[3] + `let t; return (state) => {${sources[file]}}`)(HELPERS, C, G, RP, K, emit);
  const built = compiled[file](HELPERS, C, G, RP, K, emit as any);
  const time = (name: string, run: (state: Int32Array) => void) => { let best = 1e9; const s0 = performance.now(); for (const s of queue) run(s); const first = performance.now() - s0; count = 0; for (let round = 0; round < 7; round++) { const s = performance.now(); for (let i = 0; i < queue.length; i++) run(queue[i]!); best = Math.min(best, performance.now() - s); } return `${name} ${(best * 1e6 / queue.length).toFixed(0)} ns (first ${(first * 1e6 / queue.length).toFixed(0)}, ${count / 7})`; };
  console.log(typeof Bun === "undefined" ? "node" : "AOT ", file, queue.length, "states", program.code.length / 6, "ops, translate", translate.toFixed(1), "ms |", time("program", (state) => { for (let w = 0; w < width; w++) registers[w] = state[w]! | 0; runner.run(); }), "|", time("new Function", plain), "|", time("compiled in", built));
};
bench("p2", 3, [0, 207820998, 0]); bench("c0", 4, [0, 9, 0, 0]);
