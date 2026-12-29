import { spawnSync } from "node:child_process";
import { availableParallelism, cpus } from "node:os";
import { join } from "node:path";
const PACKAGE = join(import.meta.dirname, "../packages/tla-ts");
const node: [string, string[], Record<string, string>] = ["node", ["node", join(PACKAGE, "dist-main/cli.js")], {}];
const variants = (process.env.VARIANTS ?? "").split(" ").map((text): [string, string[], Record<string, string>] => {
  const [ref = "", ...settings] = text.split(",");
  return [text, [join(PACKAGE, `tla-${ref}`)], Object.fromEntries(settings.map((setting) => setting.split("=")))];
});
const commands = [node, ...variants];
console.log("CPU:", cpus()[0]!.model, availableParallelism());
const median = (list: number[]) => list.toSorted((left, right) => left - right)[list.length >> 1]!;
const clean = (text: string) => text.split("\n").filter((line) => /distinct states found,|depth|outdegree|val =|rror|iolat/.test(line) && !line.startsWith("Progress")).join("\n");
const deadline = Date.now() + Number(process.env.MINUTES) * 60_000;
for (const job of (process.env.JOBS ?? "").split(" ")) {
  const [path = "", workers = "", ...extra] = job.split(":");
  const slash = path.lastIndexOf("/");
  const cwd = join(import.meta.dirname, "specs", path.slice(0, slash));
  const rows = commands.map(() => ({ cpu: [] as number[], real: [] as number[], text: "" }));
  let rounds = 0;
  for (; rounds < Number(process.env.ROUNDS) && Date.now() < deadline; rounds++) {
    for (const [index, [, command, settings]] of (rounds % 2 === 0 ? [...commands.entries()] : [...commands.entries()].reverse())) {
      const started = performance.now();
      const result = spawnSync("/usr/bin/time", ["-p", ...command, "-workers", workers, "-fp", "0", "-seed", "0", "-noTE", ...extra, `${path.slice(slash + 1)}.tla`], { cwd, encoding: "utf8", timeout: 90_000, env: { ...process.env, ...settings } });
      const row = rows[index]!;
      row.real.push((performance.now() - started) / 1000);
      row.cpu.push(Number(/^user +([\d.]+)/m.exec(result.stderr)?.[1]) + Number(/^sys +([\d.]+)/m.exec(result.stderr)?.[1]));
      row.text = clean(result.stdout) || `FAILED ${result.stdout.slice(-300)}${result.stderr.slice(-300)}`;
    }
  }
  if (rounds === 0) break;
  console.log(`RESULT ${path} w${workers} ${rounds} rounds, ${rows.every((row) => row.text === rows[0]!.text) ? "same" : "DIFFERENT"}`);
  for (const [index, row] of rows.entries()) console.log(`RESULT    ${commands[index]![0].padEnd(34)} real ${median(row.real).toFixed(2)} best ${Math.min(...row.real).toFixed(2)} x${median(row.real.map((time, round) => time / rows[0]!.real[round]!)).toFixed(3)} cpu ${median(row.cpu).toFixed(2)}${row.text === rows[0]!.text ? "" : ` | ${row.text.slice(0, 300).replaceAll("\n", " ; ")}`}`);
}
