import { Session } from "node:inspector/promises";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { HARNESSES, readHarness } from "#lib";
const [directory, file, target] = process.argv.slice(2);
const harness = readHarness(join(HARNESSES, file));
const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
const model = await import(pathToFileURL(realpathSync(join(directory, file))).href);
let state = 1;
for (let step = 0; step < 300; step++) {
  state = (state * 48271) % 2147483647;
  const action = harness.actions[state % harness.actions.length];
  try {
    model[action.name](...action.args);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
  for (const name of harness.invariants) model[name]();
}
const coverage = await session.post("Profiler.takePreciseCoverage");
const root = `${realpathSync(join(directory, "node_modules", target))}/`;
const scripts = coverage.result
  .filter((script) => script.url.startsWith("file:") && fileURLToPath(script.url).startsWith(root))
  .map((script) => ({
    path: fileURLToPath(script.url),
    ranges: script.functions.flatMap((entry) =>
      entry.ranges.map((range) => [range.startOffset, range.endOffset, range.count]),
    ),
  }));
process.stdout.write(JSON.stringify(scripts));
process.exit(0);
