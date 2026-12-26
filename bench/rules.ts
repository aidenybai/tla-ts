import { spawnSync } from "node:child_process";
import { cpus } from "node:os";
import { join } from "node:path";
const PACKAGE = join(import.meta.dirname, "../packages/tla-ts");
const node = ["node", "--max-old-space-size=6144", join(PACKAGE, "dist/cli.js")];
const native = [join(PACKAGE, "tla-native")];
const runtimes: [string, string[], Record<string, string>][] = [["node", node, {}], ["native", native, {}], ["native, no engine", native, { TLA_TS_RULES: "0" }]];
const models = (process.env.MODELS ?? "commit/Commit philosophers/Philosophers queue/Queue").split(" ");
const cases = models.flatMap((model) => (process.env.WORKERS ?? "1").split(" ").map((workers) => ({ model, workers })));
const median = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1]!;
console.log("CPU:", cpus()[0]!.model, cpus().length);
for (const { model, workers } of cases) {
  const [path = "", config] = model.split(":");
  const slash = path.lastIndexOf("/");
  const name = config ?? path.slice(slash + 1);
  const cwd = path.startsWith("@") ? join(import.meta.dirname, "../models", path.slice(1, slash)) : join(PACKAGE, "benchmarks", path.slice(0, slash));
  const rows = runtimes.map(() => ({ wall: [] as number[], cpu: [] as number[], rss: 0, states: "" }));
  for (let round = 0; round < Number(process.env.ROUNDS ?? 5); round++) {
    for (const [index, [, command, env]] of runtimes.entries()) {
      if (index === 2 && round > 0) continue;
      const started = performance.now();
      const result = spawnSync("/usr/bin/time", ["-f", "TIME %U %S %M", ...command, "-workers", workers, "-fp", "0", "-seed", "0", "-noTE", "-lncheck", "final", ...(config === undefined ? [] : ["-config", `${config}.cfg`]), `${path.slice(slash + 1)}.tla`], { cwd, encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 });
      const row = rows[index]!;
      row.wall.push((performance.now() - started) / 1000);
      const phase = result.stderr.match(/PHASE.*/g)?.join(" ## "); if (phase !== undefined && round === 1) console.log(`RESULT ${name} ${runtimes[index]![0]} ${phase}`);
      const time = /TIME ([\d.]+) ([\d.]+) (\d+)/.exec(result.stderr);
      row.cpu.push(Number(time?.[1]) + Number(time?.[2]));
      row.rss = Math.round(Number(time?.[3]) / 1024);
      row.states = /(\d+) states generated, (\d+) distinct/.exec(result.stdout)?.[0] ?? `FAILED ${result.status} ${`${result.stdout}${result.stderr}`.slice(-300)}`;
    }
  }
  const same = rows.every((row) => row.states === rows[0]!.states);
  console.log(`RESULT ${name} ${workers}w: ${rows.map((row, index) => `${runtimes[index]![0]} ${median(row.wall).toFixed(2)}s (cpu ${median(row.cpu).toFixed(2)}, ${row.rss} MB)`).join(" | ")} | native/node ${(median(rows[1]!.wall) / median(rows[0]!.wall)).toFixed(2)} | ${same ? "same" : JSON.stringify(rows.map((row) => row.states))}`);
}
