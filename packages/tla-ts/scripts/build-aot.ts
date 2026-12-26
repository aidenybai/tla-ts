import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { hasClosures } from "../src/code-closures";
import { TlaError } from "../src/errors";
import { buildNative, readUnits } from "../src/native-build";
import { getBuildId } from "./build-id";

const FIXTURES = join(import.meta.dirname, "../tests/fixtures/typescript");
const PROGRAMS = ["library/plain.ts", "library/values.ts", "library/promises.ts"];

const recordLibrary = () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-units-"));
  const path = join(directory, "units.jsonl");
  try {
    for (const program of PROGRAMS) {
      const file = join(FIXTURES, program);
      const check = spawnSync(
        process.execPath,
        [join(import.meta.dirname, "../dist/cli.js"), "-workers", "1", basename(file)],
        {
          cwd: dirname(file),
          env: { ...process.env, TLA_TS_RECORD_UNITS: path, TLA_TS_UNIT_DIR: directory },
        },
      );
      if (check.status !== 0) {
        throw new TlaError(`${program} exited with ${check.status}: ${check.stderr}`);
      }
    }
    return new Map([...readUnits(path)].filter((entry) => hasClosures(entry[1])));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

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
  units: options.units === undefined ? recordLibrary() : readUnits(options.units),
  isModelCompiled: options.units !== undefined,
});
