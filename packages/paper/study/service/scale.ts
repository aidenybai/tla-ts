import { appendFileSync, cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool } from "#run-tool";

const CLI = process.env.TLA_CLI ?? join(import.meta.dirname, "../../../tla-ts/dist/cli.js");
const name = process.argv[2];
const directory = realpathSync(mkdtempSync(join(tmpdir(), "scale-")));
cpSync(join(import.meta.dirname, "cases", name), directory, { recursive: true });
symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
for (let calls = 1; calls <= 4; calls++) {
  const run = await runTool(
    [CLI, "-noTE", "-workers", "1", "-calls", String(calls), "src"],
    directory,
    120_000,
  );
  appendFileSync(
    join(import.meta.dirname, "../data/scale.jsonl"),
    `${JSON.stringify({
      name,
      calls,
      exit: run.exit,
      ms: Math.round(run.ms),
      states: Number(
        [...run.text.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1].replaceAll(",", "") ??
          0,
      ),
    })}\n`,
  );
  if (run.exit === "timeout") break;
}
rmSync(directory, { recursive: true });
