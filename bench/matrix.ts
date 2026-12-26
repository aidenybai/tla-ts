import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dirname, "..");
const PACKAGE = join(ROOT, "packages/tla-ts");
const CLI = join(PACKAGE, "dist/cli.js");
const RUNS = 9;
const NATIVE = join(PACKAGE, "dist-aot/native/tla");
const COMPILED = join(PACKAGE, "dist-aot/compiled/tla");
const RUNTIMES: [string, string[]][] = [
  ["node", ["node", "--max-old-space-size=6144", join(PACKAGE, "dist-53e8e78/cli.js")]],
  ["node-5/8", ["node", "--max-old-space-size=6144", join(PACKAGE, "dist-0354c05/cli.js")]],
  ["node-1/2", ["node", "--max-old-space-size=6144", join(PACKAGE, "dist-df637dc/cli.js")]],
  ...(process.env.VERSIONS ?? "").split(" ").filter(Boolean).map((name): [string, string[]] => [name, [join(ROOT, "native", name, "tla")]]),
];
const programs = join(ROOT, "bench/programs");
mkdirSync(programs, { recursive: true });
writeFileSync(join(programs, "Tiny.tla"), "---- MODULE Tiny ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\n====\n");
writeFileSync(join(programs, "Tiny.cfg"), "SPECIFICATION Spec\nCHECK_DEADLOCK FALSE\n");
writeFileSync(join(programs, "counter.ts"), "let count = 0;\nexport const increment = () => { count = Math.min(200, count + 1); };\nexport const small = () => count <= 200;\n");
writeFileSync(join(programs, "pair.ts"), "let left = 0;\nlet right = 0;\nexport const stepLeft = () => { left = Math.min(250, left + 1); };\nexport const stepRight = () => { right = Math.min(250, right + 1); };\nexport const small = () => left <= 250 && right <= 250;\n");
const enlarge = (name: string, file: string, from: string, to: string) => {
  const directory = join(PACKAGE, "benchmarks", name);
  const config = readFileSync(join(directory, `${file}.cfg`), "utf8");
  if (!config.includes(from)) throw new Error(`${file}.cfg has no ${from}`);
  writeFileSync(join(programs, `${file}.tla`), readFileSync(join(directory, `${file}.tla`)));
  writeFileSync(join(programs, `${file}.cfg`), config.replace(from, to));
};
enlarge("commit", "Commit", "p7}", "p7, p8}");
enlarge("philosophers", "Philosophers", "Count = 5", "Count = 6");
const large = (name: string, file: string, workers: string) => ({ name, directory: programs, args: ["-workers", workers, "-fp", "0", "-seed", "0", file] });
const model = (name: string, file: string) => ({ name, directory: join(PACKAGE, "benchmarks", name), args: ["-workers", "1", "-fp", "0", "-seed", "0", file] });
const cases = [
  { name: "startup-tla", directory: programs, args: ["-workers", "1", "-fp", "0", "Tiny.tla"] },
  { name: "typescript", directory: programs, args: ["-workers", "1", "counter.ts"] },
  { name: "typescript-63k", directory: programs, args: ["-workers", "1", "pair.ts"] },
  large("commit-8", "Commit.tla", "1"),
  large("commit-8-4w", "Commit.tla", "4"),
  large("philosophers-6", "Philosophers.tla", "1"),
  large("philosophers-6-4w", "Philosophers.tla", "4"),
  model("queue", "Queue.tla"),
  model("commit", "Commit.tla"),
  model("philosophers", "Philosophers.tla"),
  { ...model("philosophers", "Philosophers.tla"), name: "philosophers-4w", args: ["-workers", "4", "-fp", "0", "-seed", "0", "Philosophers.tla"] },
];
const run = (command: string[], item: (typeof cases)[number]) => {
  const started = performance.now();
  const result = spawnSync("/usr/bin/time", ["-f", "TIME %e %U %S %M", ...command, ...item.args], { cwd: item.directory, encoding: "utf8", timeout: 240_000 });
  const elapsed = Math.round(performance.now() - started) / 1000;
  const time = /TIME ([\d.]+) ([\d.]+) ([\d.]+) (\d+)/.exec(result.stderr ?? "");
  const states = [...`${result.stdout}`.matchAll(/(\d+) states generated, (\d+) distinct/g)].at(-1);
  return { status: result.status, wall: elapsed, cpu: Number(time?.[2]) + Number(time?.[3]), rss: Number(time?.[4]) / 1024, states: states ? `${states[1]}/${states[2]}` : "none", tail: states ? "" : `${result.stdout}${result.stderr}`.slice(-600) };
};
if (process.argv[2] === "record") {
  for (const item of cases) {
    const result = spawnSync("bun", [CLI, ...item.args], { cwd: item.directory, encoding: "utf8", env: { ...process.env, TLA_TS_RECORD_UNITS: process.argv[3] } });
    console.log(item.name, result.status, /(\d+) states generated, (\d+) distinct/.exec(result.stdout)?.[0]);
  }
  process.exit(0);
}
const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
console.log(cpus()[0].model, cpus().length, "cores");
const rows = [];
for (const item of cases) {
  const samples = new Map(RUNTIMES.map(([name]) => [name, [] as ReturnType<typeof run>[]]));
  for (let count = 0; count <= RUNS; count++)
    for (const [name, command] of RUNTIMES) {
      if (command[0].startsWith("/") && !existsSync(command[0])) continue;
      const spent = (samples.get(name) ?? []).reduce((sum, sample) => sum + sample.wall, 0);
      if (spent > 60) continue;
      const sample = run(command, item);
      if (count > 0) samples.get(name)?.push(sample);
    }
  for (const [name, list] of samples) {
    if (list.length === 0) continue;
    const row = { case: item.name, runtime: name, wall: median(list.map((s) => s.wall)), min: Math.min(...list.map((s) => s.wall)), max: Math.max(...list.map((s) => s.wall)), cpu: median(list.map((s) => s.cpu)), rss: Math.round(median(list.map((s) => s.rss))), states: [...new Set(list.map((s) => s.states))].join(" "), status: [...new Set(list.map((s) => s.status))].join(",") };
    rows.push(row);
    console.log(JSON.stringify(row), list.find((s) => s.tail)?.tail ?? "");
  }
}
console.table(rows);
writeFileSync(process.argv[2], JSON.stringify(rows, null, 2));
