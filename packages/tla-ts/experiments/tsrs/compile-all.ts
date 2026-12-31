// Compiles each listed program to its TLA+ spec in one process, and records the spec's text, for comparing two bundles.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { compileTypeScriptFile } from "../../src/cli/typescript";

const [list, output, shard = "0/1", seconds = "50"] = process.argv.slice(2);
const [index, count] = shard.split("/").map(Number);
// The modules named Program... hold the code generated for the program; the rest are tla's own runtime.
const getText = (compiled: Awaited<ReturnType<typeof compileTypeScriptFile>>) => {
  const seen = new Map([["", compiled.source]]);
  const visit = (text: string) => {
    for (const [name] of text.matchAll(/\bProgram\w*/g)) {
      if (seen.has(name)) continue;
      const module = compiled.loadModule(name);
      seen.set(name, module ?? "");
      if (module !== undefined) visit(module.slice(0, 2000));
    }
  };
  visit(compiled.source);
  return [...seen.values(), compiled.config].join("\n").replaceAll(output, "OUTPUT").replaceAll(process.argv[1], "SCRIPT");
};

const start = performance.now();
const results = [];
for (const path of readFileSync(list, "utf8").split("\n").filter((line, at) => line !== "" && at % count === index)) {
  if (performance.now() - start > Number(seconds) * 1000) break;
  const before = process.cpuUsage();
  const result = await compileTypeScriptFile(path, { isLowerable: true }).then(
    (compiled) => ({ text: getText(compiled), notes: compiled.notes }),
    (error: unknown) => ({ text: process.env.STACK === undefined ? String(error) : String((error as Error).stack), notes: ["error"] }),
  );
  const used = process.cpuUsage(before);
  results.push({ path, hash: createHash("sha1").update(result.text).digest("hex"), length: result.text.length, notes: result.notes, error: result.notes[0] === "error" ? result.text : undefined, cpu: (used.user + used.system) / 1000 });
  if (process.env.DUMP !== undefined) writeFileSync(process.env.DUMP.replace("%", String(results.length)), result.text);
}
writeFileSync(output, JSON.stringify(results));
process.exit(0);
