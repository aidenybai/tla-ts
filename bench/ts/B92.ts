type Id = "a" | "b" | "c";
let x = 0; let y = 2; let xs: number[] = []; const m = new Map<Id, number>(); const s = new Set<number>(); let o = { n: 0, t: "" };
const mod = (v: number) => ((v % 5) + 5) % 5;
const help = (n: number): number => (n <= 0 ? y : 1 + help(n - 2));
export const act0 = (id: Id, k: 0 | 1 | 2) => { if (xs.includes(x)) return; if (xs.every((v) => v !== (s.size))) { xs.sort((p, q) => p - q); } try { if (((m.has("a")) && (o.t === "")) && ((o.n) !== (y))) throw new Error("no"); x = mod(x + 1); } catch { y = 0; } };
export const act1 = (id: Id, k: 0 | 1 | 2) => { if (xs.some((v, i) => v === i)) return; if (xs.includes(y)) { if (s.size < 3) s.add(mod(y)); else s.clear(); } m.set(id, mod((s.has(o.n) ? m.get("a") ?? 0 : x))); };
export const act2 = (k: 0 | 1, id: Id) => { if (!(xs.every((v) => v !== (m.get(id) ?? 0))) || (xs.every((v) => v !== (x)))) { m.delete(id); } o.t = o.t.length > 1 ? "" : o.t + "q"; };
export const bounded = () => xs.length <= 3 && s.size <= 3 && o.t.length <= 2;
