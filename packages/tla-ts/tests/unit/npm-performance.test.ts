import { describe, expect, it } from "vite-plus/test";
import { TlaConfigError } from "../../src/errors";
import { verifyWorkModel } from "../../../conformance/performance/proof";
import { PERFORMANCE_STUDIES } from "../../../conformance/performance/studies";

describe("npm performance studies", () => {
  it("uses distinct source locations, examples, patches and URLs", () => {
    const locations = PERFORMANCE_STUDIES.map(
      (study) => `${study.name}:${study.file}:${study.line}`,
    );
    expect(PERFORMANCE_STUDIES).toHaveLength(100);
    expect(new Set(locations).size).toBe(PERFORMANCE_STUDIES.length);
    for (const field of ["action", "example", "patch", "slug"] as const)
      expect(new Set(PERFORMANCE_STUDIES.map((study) => study[field])).size).toBe(
        PERFORMANCE_STUDIES.length,
      );
  });

  it.each(PERFORMANCE_STUDIES)(
    "checks both counts and proves LessWork for $slug",
    async (study) => {
      await verifyWorkModel(study);
    },
  );

  it("rejects a wrong original count after the first counterexample", async () => {
    const study = PERFORMANCE_STUDIES[0];
    const samples = structuredClone(study.samples);
    samples[1][0]++;
    await expect(verifyWorkModel({ ...study, samples })).rejects.toThrow(TlaConfigError);
  });

  it("rejects a loop that misses an operation even when both formulas match the readings", async () => {
    const study = PERFORMANCE_STUDIES[0];
    await expect(verifyWorkModel({ ...study, step: ["n + 1", study.step[1]] })).rejects.toThrow(
      TlaConfigError,
    );
  });

  it("rejects a formula that stops saving work beyond the measured sizes", async () => {
    const study = PERFORMANCE_STUDIES[0];
    const proposed = `IF n = 65 THEN Original(n) ELSE (${study.proposed})`;
    await expect(verifyWorkModel({ ...study, proposed })).rejects.toThrow(
      "Could not prove LessWork",
    );
  });
});
