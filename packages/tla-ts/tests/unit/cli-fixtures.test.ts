import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { FIXTURES } from "./check-harness";
import { createCliHarness } from "./cli-harness";

describe("CLI fixture ownership", () => {
  const first = createCliHarness();
  const second = createCliHarness();

  it("keeps trace files in the harness that generated them", () => {
    const shared = join(FIXTURES, "counter");
    const sibling = join(second.fixtures, "counter");
    const sharedFiles = readdirSync(shared).toSorted();
    const siblingFiles = readdirSync(sibling).toSorted();
    const result = first.runCliWith("counter", ["Counter.tla"]);
    expect(result.status).toBe(11);
    const trace = /^Trace exploration spec path: \.\/(.+\.tla)$/m.exec(result.stdout)?.[1];
    if (trace === undefined) throw new Error("expected a trace spec");
    expect(readdirSync(join(first.fixtures, "counter"))).toContain(trace);
    expect(readdirSync(shared).toSorted()).toEqual(sharedFiles);
    expect(readdirSync(sibling).toSorted()).toEqual(siblingFiles);
    expect(first.fixtures).not.toBe(second.fixtures);
  });
});
