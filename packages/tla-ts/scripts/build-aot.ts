import { join } from "node:path";
import { parseArgs } from "node:util";
import { buildNative, readUnits } from "../src/native-build";
import { getBuildId } from "./build-id";

const options = parseArgs({
  options: {
    outfile: { type: "string", default: join(import.meta.dirname, "../dist-aot/tla") },
    units: { type: "string" },
  },
}).values;

process.exitCode = buildNative({
  bun: process.execPath,
  buildId: getBuildId(),
  outfile: options.outfile,
  units: options.units === undefined ? undefined : readUnits(options.units),
});
