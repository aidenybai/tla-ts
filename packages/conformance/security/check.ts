import { spawnSync } from "node:child_process";
import { join } from "node:path";

const proofs: Array<[string, string]> = [
  ["dequal", "equalContentMatches"],
  ["fast-equals", "equalContentMatches"],
  ["underscore", "equalContentMatches"],
  ["rfdc", "keepsOwnProto"],
  ["klona", "keepsHoles"],
];
const cli = join(import.meta.dirname, "../../tla-ts/dist/cli.js");

for (const [name, invariant] of proofs) {
  const result = spawnSync(
    process.execPath,
    [cli, join(import.meta.dirname, "proofs", `${name}.ts`)],
    {
      encoding: "utf8",
      env: { ...process.env, TZ: "UTC" },
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  if (!output.includes(`Invariant ${invariant} is violated.`)) {
    console.error(output);
    throw new Error(`${name}: TLA-ts did not violate ${invariant}`);
  }
  console.log(`${name}: TLA-ts violates ${invariant}`);
}
