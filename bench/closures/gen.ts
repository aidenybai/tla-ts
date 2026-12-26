const OPS = ["+","-","*","|","&","^","<<",">>",">>>","<",">","<=",">=","===","!=="];
const L: string[] = ["type E = (f: any[]) => any;", "type B = (l: E, r: E, a: any, b: any) => E;", "export const BINARY: Record<string, Record<string, B>> = {"];
const INT = new Set(["|","&","^","<<",">>",">>>"]);
for (const op of OPS) {
  const w = (x: string, y: string) => INT.has(op) ? `(${x} | 0) ${op} (${y} | 0)` : `${x} ${op} ${y}`;
  L.push(`  ${JSON.stringify(op)}: {
    ee: (l, r) => (f) => ${w("l(f)", "r(f)")},
    ec: (l, _r, _a, b: number) => (f) => ${w("l(f)", "b")},
    el: (l, _r, _a, b: number) => (f) => ${w("l(f)", "f[b]")},
    le: (_l, r, a: number) => (f) => ${w("f[a]", "r(f)")},
    ll: (_l, _r, a: number, b: number) => (f) => ${w("f[a]", "f[b]")},
    lc: (_l, _r, a: number, b: number) => (f) => ${w("f[a]", "b")},
    oc: (_l, _r, a: number, b: number) => (f) => ${w("f[0][a]", "b")},
  },`);
}
L.push("};");
await Bun.write("ops.ts", L.join("\n"));
