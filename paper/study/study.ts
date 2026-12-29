import { execFile } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyMutant, HARNESSES, listMutants, prepareDirectory } from "#lib";

const CLI = join(HARNESSES, "../../../tla-ts/dist/cli.js");
const [file, target, limit] = process.argv.slice(2);
const directory = realpathSync(mkdtempSync(join(tmpdir(), "mutants-")));
prepareDirectory(directory, file, target);
const run = (args, cwd, timeout) =>
  new Promise((resolve) => {
    const began = performance.now();
    execFile(
      process.execPath,
      args,
      { cwd, timeout, killSignal: "SIGKILL", maxBuffer: 1 << 28 },
      (error, stdout, stderr) =>
        resolve({
          exit: error ? (error.code ?? "timeout") : 0,
          stdout,
          stderr,
          ms: performance.now() - began,
        }),
    );
  });
const covered = await run(["coverage.ts", directory, file, target], import.meta.dirname, 60000);
const candidates = JSON.parse(covered.stdout).flatMap((script) => {
  const text = readFileSync(script.path, "utf8");
  return listMutants(script.path, text)
    .filter((mutant) => {
      const around = script.ranges.filter(
        (range) => range[0] <= mutant[0] && mutant[1] <= range[1],
      );
      around.sort((left, right) => left[1] - left[0] - (right[1] - right[0]));
      return around.length > 0 && around[0][2] > 0;
    })
    .map((mutant) => ({ path: script.path, mutant }));
});
let state = 20270120;
const draw = (count) => {
  state = (state * 48271) % 2147483647;
  return state % count;
};
const chosen = [];
while (chosen.length < Number(limit) && candidates.length > 0)
  chosen.push(...candidates.splice(draw(candidates.length), 1));
const check = async () => {
  const result = await run(
    [CLI, "-noTE", "-workers", "1", "-fp", "0", "-seed", "0", file],
    directory,
    60000,
  );
  const text = result.stdout + result.stderr;
  const counts = text.match(/([\d,]+) states generated, ([\d,]+) distinct/);
  return {
    exit: result.exit,
    ms: result.ms,
    distinct: counts && Number(counts[2].replaceAll(",", "")),
    depth: Number(text.match(/state graph search is (\d+)/)?.[1] ?? 0),
    broken: text.match(/Invariant (\w+) is violated/)?.[1] ?? null,
    steps: [...text.matchAll(/^State \d+: <(.*?)(?: line \d+, col [^>]*)?>\s*$/gm)]
      .map((match) => match[1])
      .slice(1),
    thrower:
      text
        .match(/^"(\w+) throws: [\s\S]*?\(arguments <<(.*)>>, at /m)
        ?.slice(1, 3)
        .map((part) => part.replaceAll('\\"', '"')) ?? null,
    message:
      result.exit === 0
        ? ""
        : text.slice(Math.max(0, text.search(/^(Error:|Tla\w+Error|tla-ts can't)/m))).slice(0, 900),
  };
};
const tracePath = join(directory, "trace.json");
const only = process.env.ONLY?.split(",").map(Number);
for (const [index, item] of [null, ...chosen].entries()) {
  if (only && !only.includes(index)) continue;
  const original = item && readFileSync(item.path, "utf8");
  if (item) writeFileSync(item.path, applyMutant(original, item.mutant));
  const tla = await check();
  const calls = tla.thrower ? [...tla.steps, `${tla.thrower[0]}(${tla.thrower[1]})`] : tla.steps;
  const hasTrace = tla.exit !== 0 && calls.length > 0;
  if (hasTrace) writeFileSync(tracePath, JSON.stringify(calls));
  const node = await run(
    ["node-one.ts", directory, file, ...(hasTrace ? [tracePath] : [])],
    import.meta.dirname,
    60000,
  );
  if (item) writeFileSync(item.path, original);
  let parsed;
  try {
    parsed = JSON.parse(node.stdout);
  } catch {
    parsed = { failed: node.exit === "timeout" ? "timeout" : node.stderr.slice(-300) };
  }
  appendFileSync(
    "study.jsonl",
    `${JSON.stringify({
      file,
      target,
      index,
      candidates: candidates.length + chosen.length,
      mutant: item && {
        path: item.path.split("/node_modules/").at(-1),
        at: item.mutant[0],
        from: original.slice(item.mutant[0], item.mutant[1]).slice(0, 120),
        to: item.mutant[2].slice(0, 120),
        kind: item.mutant[3],
      },
      tla,
      ...parsed,
    })}\n`,
  );
}
rmSync(directory, { recursive: true });
process.exit(0);
