import { spawnSync } from "node:child_process";
import { cpus } from "node:os";
import { join } from "node:path";
const PACKAGE = join(import.meta.dirname, "../packages/tla-ts");
const refs = (process.env.REFS ?? "").split(" ");
const commands = [["node", "--max-old-space-size=6144", join(PACKAGE, "dist/cli.js")], ...refs.map((ref) => [join(PACKAGE, `tla-${ref}`)])];
const names = ["node", ...refs.map((ref) => ref.slice(0, 7))];
if (process.env.TOPO === "1") {
  const last = commands[commands.length - 1]!;
  commands.length = 1; names.length = 1;
  for (const [name, prefix] of [["one", ["env", "TLA_TS_SECOND_THREAD=0"]], ["two", ["env", "TLA_TS_SECOND_THREAD=1"]], ["two01", ["taskset", "-c", "0,1"]], ["two02", ["taskset", "-c", "0,2"]]] as [string, string[]][]) { commands.push([...prefix, ...last]); names.push(name); }
  console.log("RESULT", spawnSync("lscpu", ["-e"], { encoding: "utf8" }).stdout.replaceAll("\n", " ; "));
}
const PERF = ["perf", "stat", "-x,", "-e", "instructions:u,cycles:u,branch-misses:u,L1-icache-load-misses:u"];
const prefix = spawnSync("perf", [...PERF.slice(1), "true"]).status === 0 ? PERF : [];
console.log("CPU:", cpus()[0]!.model);
for (const model of (process.env.MODELS ?? "").split(" ")) {
  const [path = "", config] = model.split(":");
  const slash = path.lastIndexOf("/");
  const cwd = path.startsWith("@") ? join(import.meta.dirname, "../models", path.slice(1, slash)) : join(PACKAGE, "benchmarks", path.slice(0, slash));
  const rows = commands.map(() => ({ user: [] as number[], real: [] as number[], instructions: 0, cycles: 0, misses: 0, icache: 0, states: "" }));
  for (let round = 0; round < Number(process.env.ROUNDS); round++) {
    for (const [index, command] of commands.entries()) {
      const result = spawnSync(prefix[0] ?? "/usr/bin/time", [...prefix.slice(1), ...(prefix.length > 0 ? ["/usr/bin/time"] : []), "-f", "TIME %U %S %e", ...command, "-workers", "1", "-fp", "0", "-seed", "0", "-noTE", "-lncheck", "final", ...(config === undefined ? [] : ["-config", `${config}.cfg`]), `${path.slice(slash + 1)}.tla`], { cwd, encoding: "utf8", timeout: 60_000 });
      const row = rows[index]!;
      if (round === 1) for (const line of result.stderr.split("\n")) if (line.startsWith("THR")) console.log(`RESULT THR ${config ?? path.slice(slash + 1)} ${line}`);
      const time = /TIME ([\d.]+) ([\d.]+) ([\d.]+)/.exec(result.stderr);
      row.user.push(Number(time?.[1]) + Number(time?.[2]));
      row.real.push(Number(time?.[3]));
      const get = (name: string) => Number(new RegExp(`^(\\d+),[^\\n]*${name}`, "m").exec(result.stderr)?.[1] ?? 0);
      row.instructions = get("instructions"); row.cycles = get("cycles"); row.misses = get("branch-misses"); row.icache = get("icache");
      row.states = /(\d+) states generated, (\d+) distinct/.exec(result.stdout)?.[0] ?? "FAILED";
    }
  }
  const best = rows.map((row) => Math.min(...row.user));
  const real = rows.map((row) => Math.min(...row.real));
  console.log(`RESULT ${config ?? path.slice(slash + 1)} ${rows.map((row, index) => `${names[index]} ${best[index]!.toFixed(2)}s cpu x${(best[index]! / best[0]!).toFixed(2)} ${real[index]!.toFixed(2)}s real x${(real[index]! / real[0]!).toFixed(2)} ${(row.instructions / 1e9).toFixed(1)}Gi ${(row.cycles / 1e9).toFixed(1)}Gc ${(row.misses / 1e6).toFixed(0)}Mb ${(row.icache / 1e6).toFixed(0)}Mic`).join(" | ")} ${rows.every((row) => row.states === rows[0]!.states) ? "same" : JSON.stringify(rows.map((row) => row.states))}`);
}
