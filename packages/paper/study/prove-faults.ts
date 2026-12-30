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
import { runTool } from "#run-tool";

const CLI = join(HARNESSES, "../../../tla-ts/dist/cli.js");
const readRows = (name) =>
  readFileSync(join(import.meta.dirname, "data", name), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
const [output, shard, shards] = process.argv.slice(2);
const proved = new Set(readRows("proofs.jsonl").map((row) => row.file));
const rows = [
  ...new Map(readRows("study.jsonl").map((row) => [`${row.file} ${row.index}`, row])).values(),
].filter((row) => proved.has(row.file));
const files = [...new Set(rows.map((row) => row.file))].sort();
const jobs = rows
  .sort(
    (left, right) =>
      left.index - right.index || files.indexOf(left.file) - files.indexOf(right.file),
  )
  .filter((_row, index) => index % Number(shards) === Number(shard));
const directories = new Map();
for (const row of jobs) {
  if (!directories.has(row.file)) {
    const created = realpathSync(mkdtempSync(join(tmpdir(), "proofs-")));
    prepareDirectory(created, row.file, row.target);
    directories.set(row.file, created);
  }
  const directory = directories.get(row.file);
  const path = row.mutant && join(directory, "node_modules", row.mutant.path);
  const original = path && readFileSync(path, "utf8");
  if (path) {
    const matches = listMutants(path, original).filter(
      (mutant) =>
        mutant[0] === row.mutant.at &&
        mutant[3] === row.mutant.kind &&
        mutant[2].slice(0, 120) === row.mutant.to,
    );
    if (matches.length !== 1)
      throw new Error(`${row.file} ${row.index}: ${matches.length} matches`);
    writeFileSync(path, applyMutant(original, matches[0]));
  }
  const cache = mkdtempSync(join(tmpdir(), "cache-"));
  const result = await runTool([CLI, "tlapm", "--cache-dir", cache, row.file], directory, 60000);
  rmSync(cache, { recursive: true });
  if (path) writeFileSync(path, original);
  const errorAt = result.text.search(/^(Tla\w+Error|Error|\[ERROR\]|.*tla-ts can't)/m);
  appendFileSync(
    output,
    `${JSON.stringify({
      file: row.file,
      index: row.index,
      exit: result.exit,
      ms: result.ms,
      summary: result.text.match(/\[(?:INFO|ERROR)\]: .*(?:proved|failed)\./)?.[0] ?? null,
      message:
        result.exit === 0
          ? ""
          : result.text.slice(Math.max(0, errorAt)).slice(0, 300).replaceAll(`${directory}/`, ""),
    })}\n`,
  );
}
for (const directory of directories.values()) rmSync(directory, { recursive: true });
