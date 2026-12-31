// Startup, program creation, per-query, batched and memoized costs for one transport on one real file.
import { performance } from "node:perf_hooks"; import { readFileSync } from "node:fs"; import { load, openApi } from "./transports.mjs";
const [kind, file] = process.argv.slice(2); const t0 = performance.now(); const lap = []; let last = t0; const mark = (n) => { const now = performance.now(); lap.push(`${n} ${(now - last).toFixed(1)}`); last = performance.now(); };
const options = { module: 99, moduleResolution: 100, target: 99, strict: true, noEmit: true, types: [] };
const report = (name, n, ms) => console.log(`  ${name.padEnd(34)} n=${String(n).padStart(5)}  ${((ms * 1000) / n).toFixed(2).padStart(8)} us each`);
if (kind === "ts6") {
  const { createRequire } = await import("node:module"); const ts = createRequire(import.meta.url)(process.env.TS6_REAL); mark("import");
  const program = ts.createProgram([file], options); mark("program"); const checker = program.getTypeChecker(); const sf = program.getSourceFile(file); program.getSemanticDiagnostics(sf); mark("diagnostics"); console.log(kind, lap.join(" ms, ") + " ms");
  const ids = []; const visit = (n) => { if (ts.isIdentifier(n)) ids.push(n); ts.forEachChild(n, visit); }; visit(sf);
  for (const round of ["cold", "repeat"]) for (const m of ["getSymbolAtLocation", "getTypeAtLocation"]) { const s = performance.now(); for (const n of ids) checker[m](n); report(`${m} ${round}`, ids.length, performance.now() - s); }
} else {
  const api = await openApi(kind, {}); mark("import+open"); const program = api.createProgram([file], options); mark("program"); const checker = program.getProject().checker; const sf = program.getSourceFile(file); mark("fetch tree"); program.getSemanticDiagnostics(file); mark("diagnostics"); console.log(kind, lap.join(" ms, ") + " ms");
  const { isIdentifier } = await load("ast/is.js"); const ids = []; const visit = (n) => { if (isIdentifier(n)) ids.push(n); n.forEachChild(visit); }; visit(sf);
  for (const round of ["cold", "repeat", "warm JIT"]) for (const m of ["getSymbolAtLocation", "getTypeAtLocation"]) { const s = performance.now(); for (const n of ids) checker[m](n); report(`${m} ${round}`, ids.length, performance.now() - s); }
  for (const m of ["getSymbolAtLocation", "getTypeAtLocation"]) { const s = performance.now(); checker[m](ids); report(`${m} one array request`, ids.length, performance.now() - s); }
  { const s = performance.now(); api.batch(...ids.flatMap((n) => [checker.getSymbolAtLocation.gen(n), checker.getTypeAtLocation.gen(n)])); report("both, api.batch(gen...)", ids.length * 2, performance.now() - s); }
  { const memo = new Map(); checker.getTypeAtLocation(ids).forEach((t, i) => memo.set(ids[i], t)); const s = performance.now(); let k = 0; for (let r = 0; r < 100; r++) for (const n of ids) k += memo.get(n).flags & 1; report("memo hit", ids.length * 100, performance.now() - s); }
  { const types = checker.getTypeAtLocation(ids); const pairs = types.slice(0, 200).map((t, i) => [t, types[(i * 7) % types.length]]); const s = performance.now(); for (const [a, b] of pairs) checker.isTypeAssignableTo(a, b); report("isTypeAssignableTo", pairs.length, performance.now() - s); }
  api.close();
}
