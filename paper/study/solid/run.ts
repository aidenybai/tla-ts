import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";

const checkout = process.argv[2];
const patch = join(import.meta.dirname, "fix.patch");
const cli = join(import.meta.dirname, "../../../packages/tla-ts/dist/cli.js");
const harness = readFileSync(join(import.meta.dirname, "harness.ts"), "utf8");
const drain = () => new Promise((resolve) => setImmediate(resolve));

const check = async (title: string) => {
  const directory = mkdtempSync(join(import.meta.dirname, "run-"));
  const bundle = await build({
    entryPoints: [join(checkout, "packages/solid/src/index.ts")],
    bundle: true,
    format: "esm",
    target: "esnext",
    write: false,
  });
  const library = bundle.outputFiles[0].text.replace(/export \{[^}]*\};\s*$/, "");
  const file = join(directory, "resource.ts");
  writeFileSync(
    file,
    harness.replace(
      /^import (\{.*\}) from "solid-js";/,
      (_match, names: string) => `const ${names} = (() => {\n${library}\nreturn ${names};\n})();`,
    ),
  );
  const run = spawnSync("node", [cli, file], { encoding: "utf8" });
  console.log(`== ${title}, exit ${run.status}`);
  console.log(run.stdout.slice(run.stdout.indexOf("Finished computing")));
  const module = await import(file);
  await drain();
  module.settle(0, true);
  await drain();
  module.set(1);
  await drain();
  console.log(
    `In Node.js, viewIsCurrent() after settle(0, true) and set(1): ${module.viewIsCurrent()}`,
  );
  rmSync(directory, { recursive: true });
};

await check("Solid at 1d3594c");
execFileSync("git", ["-C", checkout, "apply", patch]);
await check("Solid with fix.patch");
execFileSync("git", ["-C", checkout, "apply", "--reverse", patch]);
