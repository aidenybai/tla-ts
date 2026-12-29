import { describe, expect, it } from "vite-plus/test";
import { TlaComparisonError } from "../../src/errors";
import { FAULTS } from "./same-faults";
import { createSameHarness } from "./same-harness";

describe("functions that the comparison must not call the same", () => {
  const harness = createSameHarness();

  for (const fault of FAULTS) {
    it(fault.title, async () => {
      const outcome = await harness.compare(fault.source, "first", "second").then(
        (comparison) => comparison.kind,
        (error: unknown) => (error instanceof TlaComparisonError ? error.message : "crashed"),
      );
      expect(outcome).toContain(fault.reason ?? "different");
    });
  }
});
