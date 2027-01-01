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
const clean = (text: string) => text.split("\n").filter((line) => /distinct states found,|^The number of states|depth|outdegree|val =|rror|iolat/.test(line) && !line.startsWith("Progress")).join("\n");
const deadline = Date.now() + Number(process.env.MINUTES) * 60_000;
for (const job of (process.env.JOBS ?? "").split(" ")) {
  const [path = "", workers = "", ...extra] = job.split(":");
  const slash = path.lastIndexOf("/");
  const cwd = join(import.meta.dirname, "specs", path.slice(0, slash));
  const rows = commands.map(() => ({ cpu: [] as number[], mem: [] as number[], real: [] as number[], text: "" }));
  let rounds = 0;
  for (; rounds < Number(process.env.ROUNDS) && Date.now() < deadline; rounds++) {
    for (const [index, [, command, settings]] of (rounds % 2 === 0 ? [...commands.entries()] : [...commands.entries()].reverse())) {
      const started = performance.now();
      const result = spawnSync("/usr/bin/time", ["-f", "user %U\nsys %S\nmem %M", ...command, "-workers", workers, "-fp", "0", "-seed", "0", "-noTE", ...extra, `${path.slice(slash + 1)}.tla`], { cwd, encoding: "utf8", timeout: 420_000, env: { ...process.env, ...settings } });
      const row = rows[index]!;
      for (const line of result.stderr.split("\n")) if (line.startsWith("PROBE")) console.log(`${line} ${commands[index]![0]} ${path} ${((performance.now() - started) / 1000).toFixed(2)}`);
      row.real.push((performance.now() - started) / 1000);
      row.cpu.push(Number(/^user +([\d.]+)/m.exec(result.stderr)?.[1]) + Number(/^sys +([\d.]+)/m.exec(result.stderr)?.[1]));
      row.mem.push(Number(/^mem +(\d+)/m.exec(result.stderr)?.[1]) / 1024);
      row.text = clean(result.stdout) || `FAILED ${result.stdout.slice(-300)}${result.stderr.slice(-300)}`;
    }
  }
  if (rounds === 0) break;
  console.log(`RESULT ${path} w${workers} ${rounds} rounds, ${rows.every((row) => row.text === rows[0]!.text) ? "same" : "DIFFERENT"}`);
  for (const [index, row] of rows.entries()) console.log(`RESULT    ${commands[index]![0].padEnd(34)} real ${median(row.real).toFixed(2)} best ${Math.min(...row.real).toFixed(2)} x${median(row.real.map((time, round) => time / rows[0]!.real[round]!)).toFixed(3)} cpu ${median(row.cpu).toFixed(2)} mem ${median(row.mem).toFixed(0)}${row.text === rows[0]!.text ? "" : ` | ${row.text.slice(0, 300).replaceAll("\n", " ; ")}`}`);
  for (const [index, row] of rows.entries()) console.log(`RESULT      runs ${commands[index]![0].padEnd(10)} ${row.real.map((time, round) => `${time.toFixed(2)}/${row.cpu[round]!.toFixed(1)}`).join(" ")}`);
}
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
for (const job of (process.env.PROFILES ?? "").split(" ").filter(Boolean)) {
  const [path = "", workers = "", ...extra] = job.split(":");
  const slash = path.lastIndexOf("/");
  const folder = mkdtempSync(join(tmpdir(), "prof-"));
  const [name, command] = variants.at(-1)!;
  spawnSync(command[0]!, ["-workers", workers, "-fp", "0", "-seed", "0", "-noTE", ...extra, `${path.slice(slash + 1)}.tla`], { cwd: join(import.meta.dirname, "specs", path.slice(0, slash)), encoding: "utf8", env: { ...process.env, BUN_OPTIONS: `--cpu-prof --cpu-prof-dir=${folder} --cpu-prof-interval 250` } });
  const profile = JSON.parse(readFileSync(join(folder, readdirSync(folder)[0]!), "utf8"));
  const frames = new Map(profile.nodes.map((node: any) => [node.id, `${node.callFrame.url.split("/").at(-1) || node.callFrame.functionName}:${node.callFrame.lineNumber + 1}`]));
  const total = new Map<string, number>();
  const bins: Map<string, number>[] = [];
  let now = 0;
  for (const [index, sample] of profile.samples.entries()) {
    const spent = profile.timeDeltas[index] / 1000;
    now += spent;
    const frame = String(frames.get(sample));
    const bin = (bins[Math.floor(now / 50)] ??= new Map());
    bin.set(frame, (bin.get(frame) ?? 0) + spent);
    total.set(frame, (total.get(frame) ?? 0) + spent);
  }
  const top = (map: Map<string, number>, count: number) => [...map].sort((left, right) => right[1] - left[1]).slice(0, count).map(([frame, time]) => `${frame} ${time.toFixed(0)}`).join(", ");
  console.log(`PROF ${path} ${name} ${now.toFixed(0)} ms: ${top(total, 40)}`);
  for (const [index, bin] of bins.entries()) if (bin) console.log(`PROF   ${index * 50} ${top(bin, 7)}`);
}
for (const job of (process.env.TIMELINES ?? "").split(" ").filter(Boolean)) {
  const [path = "", workers = "", ...extra] = job.split(":");
  const slash = path.lastIndexOf("/");
  for (const [name, command, settings] of variants) {
    const folder = mkdtempSync(join(tmpdir(), "notes-"));
    spawnSync(command[0]!, ["-workers", workers, "-fp", "0", "-seed", "0", "-noTE", ...extra, `${path.slice(slash + 1)}.tla`], { cwd: join(import.meta.dirname, "specs", path.slice(0, slash)), encoding: "utf8", env: { ...process.env, ...settings, X_NOTES: folder } });
    const files = readdirSync(folder).filter((file) => file !== "main.txt");
    const main = readFileSync(join(folder, "main.txt"), "utf8").trim().split("\n");
    const [from = 0, to = 0] = main[0]!.split(" ").map(Number);
    const step = 100;
    const size = Math.ceil((to - from) / step);
    const add = (row: number[], start: number, end: number) => {
      for (let at = start; at < end; ) {
        const bin = Math.floor((at - from) / step);
        const next = Math.min(end, from + (bin + 1) * step);
        row[bin] = (row[bin] ?? 0) + next - at;
        at = Math.max(next, at + 1e-6);
      }
    };
    const show = (row: number[], scale: number) => Array.from({ length: size }, (_, index) => String(Math.round((100 * (row[index] ?? 0)) / (step * scale))).padStart(3)).join(" ");
    const busy: number[] = [];
    let chunks = 0;
    let states = 0;
    for (const file of files) for (const line of readFileSync(join(folder, file), "utf8").split("\n")) {
      const [start = 0, end = 0, count = 0] = line.split(" ").map(Number);
      add(busy, start, end);
      chunks++;
      states += count;
    }
    const kinds: Record<string, number[]> = { o: [], m: [], h: [] };
    const events = main.slice(1).map((line) => line.split(" "));
    for (const [index, [kind = "", at]] of events.entries()) add(kinds[kind]!, Number(at), Number(events[index + 1]?.[1] ?? at));
    console.log(`TIME ${path} ${name} ${(to - from).toFixed(0)} ms, ${chunks} chunks of ${(states / chunks).toFixed(0)}`);
    console.log(`TIME   workers ${show(busy, files.length)}`);
    for (const kind of ["o", "h", "m"]) console.log(`TIME   main ${kind}  ${show(kinds[kind]!, 1)}`);
  }
}
