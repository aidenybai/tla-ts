import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool } from "#run-tool";
const root = join(import.meta.dirname, "../..");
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
  const result = await runTool(
    [join(root, "tla-ts/dist/cli.js"), "tlapm", "--cache-dir", cache, file],
    join(root, "conformance/tests/npm-packages"),
    110000,
  );
  appendFileSync(
    "proofs.jsonl",
    `${JSON.stringify({
      file,
      expected,
      exit: result.exit,
      ms: result.ms,
      summary: result.text.match(/\[(INFO|ERROR)\]: .*(proved|failed)\./g),
    })}\n`,
  );
  rmSync(cache, { recursive: true });
}
