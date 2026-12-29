import { execFile } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = join(process.env.HOME, "Developer/tla-ts-cav-paper/packages");
const [shard, shards] = process.argv.slice(2).map(Number);
const test = readFileSync(join(root, "conformance/tests/npm-packages.test.ts"), "utf8");
const end = test.indexOf("proves every obligation of %s");
const block = test.slice(test.lastIndexOf("it.each", end), end);
const files = [...block.matchAll(/\["([\w-]+\.ts)", (\d+)\]/g)].map((match) => [
  match[1],
  Number(match[2]),
]);
const names = [...new Map(files)];
for (const [file, expected] of names.filter((_value, index) => index % shards === shard)) {
  const cache = mkdtempSync(join(tmpdir(), "proof-"));
  const began = performance.now();
  await new Promise((resolve) =>
    execFile(
      process.execPath,
      [join(root, "tla-ts/dist/cli.js"), "tlapm", "--cache-dir", cache, file],
      {
        cwd: join(root, "conformance/tests/npm-packages"),
        timeout: 110000,
        killSignal: "SIGKILL",
        maxBuffer: 1 << 28,
      },
      (error, stdout, stderr) => {
        const text = stdout + stderr;
        appendFileSync(
          "proofs.jsonl",
          `${JSON.stringify({
            file,
            expected,
            exit: error ? (error.code ?? "timeout") : 0,
            ms: performance.now() - began,
            summary: text.match(/\[(INFO|ERROR)\]: .*(proved|failed)\./g),
          })}\n`,
        );
        resolve();
      },
    ),
  );
  rmSync(cache, { recursive: true });
}
