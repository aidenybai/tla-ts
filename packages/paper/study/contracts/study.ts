import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { applyMutant, listMutants } from "#lib";
import { runTool } from "#run-tool";

const PACKAGE = join(import.meta.dirname, "../../../tla-ts");
const FIXTURES = join(PACKAGE, "tests/fixtures/contracts");
const [output, shard, shards] = process.argv.slice(2);
const NAMES = ["counter", "ledger", "lock", "job", "largest", "triangle"];
const jobs = NAMES.flatMap((name) => {
  const path = join(FIXTURES, `${name}.ts`);
  return [null, ...listMutants(path, readFileSync(path, "utf8"))].map((mutant, index) => ({
    name,
    mutant,
    index,
  }));
}).filter((_job, index) => index % Number(shards) === Number(shard));
for (const job of jobs) {
  const directory = realpathSync(mkdtempSync(join(FIXTURES, "study-")));
  for (const file of [`${job.name}.ts`, `${job.name}.tla.ts`])
    cpSync(join(FIXTURES, file), join(directory, file));
  const path = join(directory, `${job.name}.ts`);
  const original = readFileSync(path, "utf8");
  if (job.mutant) writeFileSync(path, applyMutant(original, job.mutant));
  const proof = await runTool(
    [join(PACKAGE, "dist/cli.js"), `${job.name}.tla.ts`],
    directory,
    100000,
  );
  const node = await runTool(
    [join(import.meta.dirname, "evaluate.ts"), directory, job.name],
    import.meta.dirname,
    10000,
  );
  rmSync(directory, { recursive: true });
  appendFileSync(
    output,
    `${JSON.stringify({
      name: job.name,
      index: job.index,
      mutant: job.mutant && {
        at: job.mutant[0],
        from: original.slice(job.mutant[0], job.mutant[1]),
        to: job.mutant[2],
        kind: job.mutant[3],
      },
      proof: {
        exit: proof.exit,
        ms: proof.ms,
        proved: [...proof.text.matchAll(/^proved (\S+)/gm)].map((match) => match[1]),
        failed: [...proof.text.matchAll(/^failed (\S+)/gm)].map((match) => match[1]),
        hasRun: proof.text.includes("A run of the module breaks"),
        text: proof.exit === 0 ? "" : proof.text.slice(0, 900).replaceAll(`${directory}/`, ""),
      },
      node:
        node.exit === 0
          ? JSON.parse(node.text)
          : {
              verdict: "none",
              reason: node.exit === "timeout" ? "timeout" : node.text.slice(-300),
            },
    })}\n`,
  );
}
