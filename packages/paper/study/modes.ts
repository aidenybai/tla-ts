import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runTool } from "#run-tool";
const root = join(import.meta.dirname, "../..");
const queue = [];
for (const line of readFileSync(join(import.meta.dirname, "harnesses.txt"), "utf8")
  .trim()
  .split("\n"))
  for (const mode of ["on", "differential", "off"]) queue.push([line.split(" ")[0], mode]);
const work = async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const result = await runTool(
      [
        join(root, "tla-ts/dist/cli.js"),
        "-noTE",
        "-workers",
        "1",
        "-fp",
        "0",
        "-seed",
        "0",
        job[0],
      ],
      join(root, "conformance/tests/npm-packages"),
      100000,
      { ...process.env, TLA_TS_STEP_ENGINE: job[1] },
    );
    const counts = result.stdout.match(/([\d,]+) states generated, ([\d,]+) distinct/);
    appendFileSync(
      "modes.jsonl",
      `${JSON.stringify({
        file: job[0],
        mode: job[1],
        exit: result.exit,
        ms: result.ms,
        generated: counts?.[1],
        distinct: counts?.[2],
        error: result.exit === 0 ? "" : result.text.slice(-400),
      })}\n`,
    );
  }
};
await Promise.all([work(), work(), work(), work()]);
