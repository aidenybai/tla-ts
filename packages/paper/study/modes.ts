import { execFile } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
const root = join(import.meta.dirname, "../..");
const queue = [];
for (const line of readFileSync(join(import.meta.dirname, "harnesses.txt"), "utf8")
  .trim()
  .split("\n"))
  for (const mode of ["on", "differential", "off"]) queue.push([line.split(" ")[0], mode]);
const work = async () => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const began = performance.now();
    await new Promise((resolve) =>
      execFile(
        process.execPath,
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
        {
          cwd: join(root, "conformance/tests/npm-packages"),
          env: { ...process.env, TLA_TS_STEP_ENGINE: job[1] },
          timeout: 100000,
          killSignal: "SIGKILL",
          maxBuffer: 1 << 28,
        },
        (error, stdout, stderr) => {
          const counts = stdout.match(/([\d,]+) states generated, ([\d,]+) distinct/);
          appendFileSync(
            "modes.jsonl",
            `${JSON.stringify({
              file: job[0],
              mode: job[1],
              exit: error ? (error.code ?? "timeout") : 0,
              ms: performance.now() - began,
              generated: counts?.[1],
              distinct: counts?.[2],
              error: error ? (stdout + stderr).slice(-400) : "",
            })}\n`,
          );
          resolve();
        },
      ),
    );
  }
};
await Promise.all([work(), work(), work(), work()]);
