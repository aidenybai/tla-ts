import { build } from "esbuild";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { applyMutant, listMutants } from "#lib";
import { runTool } from "#run-tool";

const CASES = join(import.meta.dirname, "cases");
const MODULES = join(import.meta.dirname, "../../node_modules");
const CLI = process.env.TLA_CLI ?? join(import.meta.dirname, "../../../tla-ts/dist/cli.js");
const RESULTS = join(import.meta.dirname, "../data/services.jsonl");
const [name, limit] = process.argv.slice(2);

const directory = realpathSync(mkdtempSync(join(tmpdir(), "service-")));
cpSync(join(CASES, name), directory, { recursive: true });
const source = join(directory, "src", readdirSync(join(directory, "src"))[0]);
const library = /from "((?:@[^/"]+\/)?[^#./"][^/"]*)/.exec(readFileSync(source, "utf8"))?.[1];
if (library !== undefined) {
  const real = realpathSync(join(MODULES, library));
  mkdirSync(dirname(join(directory, "node_modules", library)), { recursive: true });
  cpSync(real, join(directory, "node_modules", library), { recursive: true });
  const siblings = library.startsWith("@") ? dirname(dirname(real)) : dirname(real);
  for (const sibling of readdirSync(siblings)) {
    if (!existsSync(join(directory, "node_modules", sibling)))
      symlinkSync(realpathSync(join(siblings, sibling)), join(directory, "node_modules", sibling));
  }
}

const explore = async () => {
  const run = await runTool(
    [join(import.meta.dirname, "explore.ts"), directory],
    directory,
    45_000,
  );
  return run.exit === 0
    ? JSON.parse(run.stdout)
    : { verdict: "none", reason: run.exit === "timeout" ? "timeout" : run.stderr.slice(-300) };
};

const check = async () => {
  const run = await runTool([CLI, "-noTE", "-workers", "1", "src"], directory, 60_000);
  return {
    exit: run.exit,
    ms: Math.round(run.ms),
    states: Number(run.text.match(/([\d,]+) distinct states found/)?.[1].replaceAll(",", "") ?? 0),
    broken: run.text.match(/Invariant ([\w.]+) is violated/)?.[1] ?? null,
    length: [...run.text.matchAll(/^State \d+: </gm)].length,
    message:
      run.exit === 0
        ? ""
        : run.text
            .slice(Math.max(0, run.text.search(/^(Error:|Tla\w+Error|tla-ts can't)/m)))
            .slice(0, 600),
  };
};

const bundled = await build({
  entryPoints: [source],
  bundle: true,
  metafile: true,
  write: false,
  platform: "node",
  format: "esm",
  external: ["tla-ts:io"],
  logLevel: "silent",
  absWorkingDir: directory,
});
const files = Object.keys(bundled.metafile.inputs)
  .map((path) => join(directory, path))
  .filter((path) => path === source || path.startsWith(join(directory, "node_modules")));
const original = { index: 0, mutant: null, tla: await check(), node: await explore() };
const walked = await runTool([join(import.meta.dirname, "coverage.ts"), source], directory, 45_000);
const covered: Record<string, [number, number, number][]> = JSON.parse(walked.stdout);
const candidates = files.flatMap((path) =>
  listMutants(path, readFileSync(path, "utf8"))
    .filter((mutant) => {
      const around = (covered[path] ?? []).filter(
        (range) => range[0] <= mutant[0] && mutant[1] <= range[1],
      );
      around.sort((left, right) => left[1] - left[0] - (right[1] - right[0]));
      return around.length > 0 && around[0][2] > 0;
    })
    .map((mutant) => ({ path, mutant })),
);
const count = candidates.length;
const record = (row: object) =>
  appendFileSync(RESULTS, `${JSON.stringify({ name, library, candidates: count, ...row })}\n`);
record(original);
let state = 20270120;
for (let index = 1; index <= Number(limit) && candidates.length > 0; index++) {
  state = (state * 48271) % 2147483647;
  const [chosen] = candidates.splice(state % candidates.length, 1);
  const text = readFileSync(chosen.path, "utf8");
  writeFileSync(chosen.path, applyMutant(text, chosen.mutant));
  const [tla, node] = await Promise.all([check(), explore()]);
  writeFileSync(chosen.path, text);
  record({
    index,
    mutant: {
      path: chosen.path.slice(directory.length + 1),
      at: chosen.mutant[0],
      from: text.slice(chosen.mutant[0], chosen.mutant[1]).slice(0, 120),
      to: chosen.mutant[2].slice(0, 120),
      kind: chosen.mutant[3],
    },
    tla,
    node,
  });
}
rmSync(directory, { recursive: true });
