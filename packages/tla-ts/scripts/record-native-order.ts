import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TlaError } from "../src/errors";
import { buildNative } from "../src/native-build";
import { getBuildId } from "./build-id";

const FIXTURES = join(import.meta.dirname, "../tests/fixtures/typed-tier");
const ORDERS = join(import.meta.dirname, "../src/native-order");
const SPECS = ["FairDisjuncts", "RecordBounds", "SymmetricCounters"];

if (process.platform !== "linux") throw new TlaError("Bun records the order of code on Linux only");

const directory = mkdtempSync(join(tmpdir(), "tla-order-"));
try {
  const executable = join(directory, "tla");
  const status = buildNative({
    bun: process.execPath,
    buildId: getBuildId(),
    outfile: executable,
    units: new Map(),
    isModelCompiled: false,
    isOrderRecorded: true,
  });
  if (status !== 0) throw new TlaError(`The build exited with ${status}`);
  mkdirSync(ORDERS, { recursive: true });
  for (const spec of SPECS) {
    const order = join(directory, `${spec}.order`);
    const check = spawnSync(
      executable,
      ["-workers", "1", "-noTE", "-metadir", join(directory, spec), `${spec}.tla`],
      { cwd: FIXTURES, env: { ...process.env, BUN_AOT_ORDER_OUT: order }, encoding: "utf8" },
    );
    if (check.status !== 0) {
      throw new TlaError(`${spec} exited with ${check.status}: ${check.stdout}${check.stderr}`);
    }
    copyFileSync(order, join(ORDERS, `${spec}.order`));
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
