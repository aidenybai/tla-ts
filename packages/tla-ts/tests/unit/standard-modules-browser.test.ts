import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vite-plus/test";

const DIST_INDEX = pathToFileURL(join(import.meta.dirname, "../../dist/index.js")).href;

it("checks specs that extend each standard module without Node's process, as a browser does", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `globalThis.process = undefined;
const { check, parseModule } = await import(${JSON.stringify(DIST_INDEX)});
parseModule("---- MODULE Bags ----------------------------------\\nA == 1\\n====");
for (const name of ["Bags", "Reals", "Json", "TLCExt", "Sequences"]) {
  const result = await check({
    source: \`---- MODULE M ----\\nEXTENDS \${name}\\nVARIABLE x\\nInit == x = 0\\nNext == UNCHANGED x\\n====\`,
    config: "INIT Init\\nNEXT Next",
  });
  console.log(name, result.status, result.distinctStates);
}`,
    ],
    { encoding: "utf8" },
  );
  expect([result.stderr, result.stdout]).toEqual([
    "",
    "Bags success 1\nReals success 1\nJson success 1\nTLCExt success 1\nSequences success 1\n",
  ]);
});
