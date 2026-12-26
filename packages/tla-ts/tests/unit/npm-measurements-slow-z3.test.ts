import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";
import { TlaConfigError } from "../../src/errors";
import { findSolvers } from "../../src/prover/find-solvers";
import { getStudyModel, MEASURED_STUDIES } from "../../../conformance/measurements/model";
import { runTlapmIn } from "./cli-harness";

const proveWithSlowZ3 = (source: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-slow-z3-"));
  onTestFinished(() => rmSync(directory, { recursive: true }));
  const lookup = findSolvers(process.env).z3;
  if (lookup.kind !== "installed") throw new TlaConfigError("Missing z3");
  writeFileSync(join(directory, "z3"), `#!/bin/sh\nsleep 6\nexec '${lookup.paths[0]}' "$@"\n`, {
    mode: 0o755,
  });
  const moduleName = source.match(/MODULE (\w+)/)?.[1];
  writeFileSync(join(directory, `${moduleName}.tla`), source.split("\n---- CONFIG")[0]);
  return runTlapmIn(directory, [`${moduleName}.tla`], { PATH: `${directory}:/usr/bin:/bin` });
};

it.each(["performance", "correctness"])(
  "proves a %s study when Z3 takes longer than the default time limit",
  (kind) => {
    const study = MEASURED_STUDIES.find((entry) => entry.kind === kind);
    if (!study) throw new TlaConfigError(`Missing ${kind} study`);
    const source = getStudyModel(study);
    expect(proveWithSlowZ3(source).status).toBe(0);
    const timed = proveWithSlowZ3(source.replace("BY StepLimit DEF", "BY DEF"));
    expect(timed.stderr).toContain("1/1 obligation failed");
  },
);
