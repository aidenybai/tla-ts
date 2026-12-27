type Id = "a" | "b";
let x = 0; let y = 1; let xs: number[] = []; const m = new Map<Id, number>(); const s = new Set<number>(); let o = { n: 0, t: "" };
const mod = (v: number) => ((v % 5) + 5) % 5;
const help = (n: number): number => (n <= 0 ? y : 1 + help(n - 2));
export const act0 = (k: 0 | 1, id: Id) => { if (xs.every((v) => v !== (xs.length))) { xs = xs.map((v) => mod(v + (2))).slice(-2); } if (xs.length < 3) xs.push(mod(k)); else xs = []; };
export const act1 = (id: Id, k: 0 | 1 | 2) => { if (!(s.has(k)) || (xs.every((v) => v !== (xs[0] ?? 0)))) { if (s.size < 3) s.add(mod(Math.abs(help(m.get(id) ?? 0)) % 3)); else s.clear(); } x = mod(m.get(id) ?? 0); };
export const act2 = (k: 0 | 1, id: Id) => { if (s.has(m.get("a") ?? 0)) { o.t = o.t.length > 1 ? "" : o.t + "p"; } xs.reverse(); };
export const act3 = (k: 0 | 1, id: Id) => { m.set(id, mod(Math.max(s.size, (2) * 3 - (o.t.length)))); };
export const bounded = () => xs.length <= 3 && s.size <= 3 && o.t.length <= 2;
