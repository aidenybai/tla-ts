import { compileRule } from "./src/rule-program";
import { HELPERS } from "./src/typed-tier-runtime";
import { readFileSync } from "node:fs";
const names = [...readFileSync("src/rule-program.ts", "utf8").split("const enum Op {")[1]!.split("}")[0]!.matchAll(/(\w+) = \d+/g)].map((m) => m[1]!);
const sources = JSON.parse(readFileSync("sources.json", "utf8"));
const pool: any = { fast2: new Int32Array(128), fast3: new Int32Array(1024), bit2: (a: number, b: number) => 1 << (b === 11 ? 0 : 9), bit3: (_a: number, q: number) => 1 << q };
pool.fast2[11] = 1; pool.fast2[12] = 512; for (let q = 1; q <= 8; q++) pool.fast3[269 | (q << 4)] = 1 << q;
// Counts the operations by adding a counter to a copy of the loop.
const engine = readFileSync("src/rule-engine.ts", "utf8").replace("switch (code[at] | 0) {", "(globalThis as any).tick(at, code);\n switch (code[at] | 0) {");
await Bun.write("src/rule-engine-count.ts", engine);
const { createRuleRunner } = await import("./src/rule-engine-count");
for (const [file, width, start] of [["p2", 3, [0, 207820998, 0]], ["c0", 4, [0, 9, 0, 0]]] as [string, number, number[]][]) {
  const program = compileRule(sources[file], { constants: { H: HELPERS, C: new Int32Array(1), G: new Int32Array(1), RP: [pool], K: [[0, 1, 2, 3, 4, 5]] }, states: ["state"], areWordsBooleans: new Array(width).fill(false) });
  const ops = new Map<string, number>(), pairs = new Map<string, number>(), hits = new Map<number, number>(); let last = "", total = 0;
  (globalThis as any).tick = (at: number, code: Int32Array) => { const n = names[code[at]!]!; total++; ops.set(n, (ops.get(n) ?? 0) + 1); pairs.set(last + ">" + n, (pairs.get(last + ">" + n) ?? 0) + 1); hits.set(at, (hits.get(at) ?? 0) + 1); last = n; };
  const seen = new Set([start.join()]), queue = [start], emitted = new Int32Array(width);
  const runner = createRuleRunner(program, emitted, () => { const k = emitted.join(); if (!seen.has(k)) { seen.add(k); queue.push([...emitted]); } });
  let i = 0; for (; i < queue.length && i < 5000; i++) { runner.registers.set(queue[i]!); runner.run(); }
  const top = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${(v / i).toFixed(1)}`).join(", ");
  console.log(`\n${file}: ${(total / i).toFixed(0)} per state\n ${top(ops, 14)}\n pairs: ${top(pairs, 16)}`);
  console.log(Array.from({ length: Math.min(70, program.code.length / 6) }, (_, n) => { const at = n * 6; return `${at} ${names[program.code[at]!]} ${program.code.slice(at + 1, at + 6).join(" ")}  x${((hits.get(at) ?? 0) / i).toFixed(2)}`; }).join("\n"));
}
