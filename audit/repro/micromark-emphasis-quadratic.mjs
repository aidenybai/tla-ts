import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const { micromark } = require("micromark");

for (const markers of [1000, 2000, 4000]) {
  const input = `${"*".repeat(markers)}x${"*".repeat(markers)}`;
  const started = performance.now();
  const output = micromark(input);
  console.log(
    `emphasis markers=${markers}: ${(performance.now() - started).toFixed(1)} ms, output=${output.length} bytes`,
  );
}
