import { readFileSync } from "node:fs";
import { join } from "node:path";
import { array, assert, constantFrom, property } from "fast-check";
import { bundleHarness, callAction, explore, HARNESSES, readHarness, watchErrors } from "#lib";

const [directory, file, tracePath] = process.argv.slice(2);
const harness = readHarness(join(HARNESSES, file));
const row = { actions: harness.actions.length, invariants: harness.invariants.length };
watchErrors();
const bundle = await bundleHarness(join(directory, file), harness);
let began = performance.now();
const result = explore(bundle.create, harness);
row.node = {
  ...result,
  path: result.path.map(
    (step) => `${step.name}(${step.args.map((value) => JSON.stringify(value)).join()})`,
  ),
  ms: performance.now() - began,
};
const isBrokenAt = (instance) =>
  harness.invariants.find((name) => {
    try {
      return instance[name]() === false;
    } catch {
      // HACK: an invariant that throws any error is broken
      return true;
    }
  });
const runSequence = (steps) => {
  let instance;
  try {
    instance = bundle.create();
  } catch {
    // HACK: a constructor that throws any error fails the sequence
    return 1;
  }
  if (isBrokenAt(instance)) return 1;
  for (const [index, step] of steps.entries()) {
    try {
      callAction(instance, step);
    } catch {
      // HACK: callAction throws only the errors that fail the sequence
      return index + 2;
    }
    if (isBrokenAt(instance)) return index + 2;
  }
  return 0;
};
if (tracePath) {
  const labels = JSON.parse(readFileSync(tracePath, "utf8"));
  try {
    const steps = labels.map((label) => {
      const [, name, args] = label.match(/^(\w+)(?:\((.*)\))?$/s);
      return {
        name,
        args: args
          ? new Function("TRUE", "FALSE", "Undefined", "Null", `return [${args}];`)(
              true,
              false,
              undefined,
              null,
            )
          : [],
      };
    });
    row.replay = runSequence(steps);
  } catch (error) {
    row.replay = String(error);
  }
}
if (["violation", "error"].includes(result.verdict) || (tracePath && row.replay > 0)) {
  for (const runs of [100, 1000]) {
    began = performance.now();
    let found = 0;
    for (let seed = 1; seed <= 20; seed++) {
      let isFailing = false;
      try {
        assert(
          property(array(constantFrom(...harness.actions)), (steps) => {
            if (runSequence(steps) > 0) isFailing = true;
            return !isFailing;
          }),
          { numRuns: runs, seed, endOnFailure: true },
        );
      } catch (error) {
        if (!isFailing) throw error;
      }
      if (isFailing) found += 1;
    }
    row[`random${runs}`] = found;
    row[`random${runs}Ms`] = (performance.now() - began) / 20;
  }
}
process.stdout.write(JSON.stringify(row));
process.exit(0);
