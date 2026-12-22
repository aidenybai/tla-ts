import { reset, unstable_flushAllWithoutAsserting } from "scheduler";
import { createHost } from "./host.mjs";

export const runSession = async (session, createDriver) => {
  const trace = [];
  const host = createHost((name, fields = {}) => trace.push([name, fields]));
  const runSteps = async (steps) => {
    const runStep = createDriver(host);
    for (const step of steps) await runStep(step);
  };
  if (session.kind === "steps") {
    await runSteps(session.steps);
    return trace;
  }
  for (const [index, steps] of session.cases.entries()) {
    host.record("leaf-case", { index });
    host.container.children = [];
    unstable_flushAllWithoutAsserting();
    reset();
    await runSteps(steps);
    host.record("leaf-case-status", { index, ok: 1 });
  }
  return trace;
};
