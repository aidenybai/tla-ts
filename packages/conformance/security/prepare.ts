import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { getAllNpmRepositories } from "../scripts/npm-corpus";

const directories = new Map(
  getAllNpmRepositories().map((repository) => [repository.packages[0], repository.directory]),
);
const modules = join(import.meta.dirname, "modules");
mkdirSync(modules, { recursive: true });

const entries: Array<[string, string, string[]]> = [
  ["dequal", "src/index.js", []],
  ["fast-equals", "src/index.ts", []],
  ["underscore", "underscore-esm.js", []],
  ["rfdc", "index.js", []],
  ["klona", "src/index.js", []],
  ["lodash", "lodash.js", ["--target=browser", "--define=process:undefined"]],
];

for (const [name, file, extra] of entries) {
  const directory = directories.get(name);
  if (!directory) throw new Error(`Unknown security package: ${name}`);
  execFileSync("bun", [
    "build",
    join(directory, file),
    "--target=node",
    ...extra,
    "--format=esm",
    "--outfile",
    join(modules, `${name}.mjs`),
  ]);
}
console.log(`bundled ${entries.length} packages for the security proofs`);
