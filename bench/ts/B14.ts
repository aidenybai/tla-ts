type Id = "a" | "b";
let x = 0; let y = 1; let xs: number[] = []; const m = new Map<Id, number>(); const s = new Set<number>(); let o = { n: 0, t: "" };
const mod = (v: number) => ((v % 4) + 4) % 4;
const help = (n: number): number => (n <= 0 ? y : 1 + help(n - 2));
export const act0 = (k: 0 | 1, id: Id) => { if (xs.length < 3) xs.push(mod(xs.reduce((t, v) => t + v * 2, k))); else xs = []; if ((o.t === "pq") && (!(m.has("b")) || (s.has(m.get(id) ?? 0)))) { xs = xs.map((v) => mod(v + (x))).slice(-2); } try { if (((k) === (o.t.length)) && ((1) <= (m.get("a") ?? 0))) throw new Error("no"); x = mod(x + 1); } catch { y = 0; } };
export const act1 = (id: Id, k: 0 | 1 | 2) => { if (m.has("b")) return; if (s.has(o.t.length)) { y = mod(xs[0] ?? 0); } xs.reverse(); if (xs.some((v, i) => v === i)) { m.set(id, mod(xs.filter((v) => v !== (x)).length)); } switch (mod(1)) { case 0: x = 0; break; case 1: y = mod(m.get("a") ?? 0); break; default: o.n = mod(x); } };
export const act2 = (k: 0 | 1, id: Id) => { if (s.size < 3) s.add(mod(Math.abs(s.size) % 3)); else s.clear(); xs.reverse(); };
export const act3 = (k: 0 | 1, id: Id) => { if ((x) === (xs[0] ?? 0)) return; if (xs.every((v) => v !== (xs.length))) { o = { ...o, n: mod(m.get("a") ?? 0) }; } m.set(id, mod(2)); };
export const bounded = () => xs.length <= 3 && s.size <= 3 && o.t.length <= 2;
