import { describe, expect, it } from "vite-plus/test";
import { TlaConfigError } from "../../src/errors";
import { verifyStudy } from "../../../conformance/measurements/proof";
import { PERFORMANCE_STUDIES } from "../../../conformance/measurements/performance";
import { MEASURED_STUDIES } from "../../../conformance/measurements/model";

describe("measured npm studies", () => {
  it("uses distinct source locations, examples, patches and URLs", () => {
    const locations = MEASURED_STUDIES.map((study) => `${study.name}:${study.file}:${study.line}`);
    expect(PERFORMANCE_STUDIES).toHaveLength(200);
    expect(MEASURED_STUDIES).toHaveLength(350);
    expect(new Set(locations).size).toBe(MEASURED_STUDIES.length);
    for (const field of ["action", "example", "patch", "slug"] as const)
      expect(new Set(MEASURED_STUDIES.map((study) => study[field])).size).toBe(
        MEASURED_STUDIES.length,
      );
  });

  it.each(MEASURED_STUDIES)(
    "checks the counterexample and proves the proposed result for $slug",
    async (study) => {
      await verifyStudy(study);
    },
  );

  it("rejects a wrong original count after the first counterexample", async () => {
    const study = PERFORMANCE_STUDIES[0];
    const samples = structuredClone(study.samples);
    samples[1][0]++;
    await expect(verifyStudy({ ...study, samples })).rejects.toThrow(TlaConfigError);
  });

  it("rejects a loop that misses an operation even when both formulas match the readings", async () => {
    const study = PERFORMANCE_STUDIES[0];
    await expect(verifyStudy({ ...study, step: ["n + 1", study.step[1]] })).rejects.toThrow(
      TlaConfigError,
    );
  });

  it("rejects a formula that stops saving work beyond the measured sizes", async () => {
    const study = PERFORMANCE_STUDIES[0];
    const proposed = `IF n = 65 THEN Original(n) ELSE (${study.proposed})`;
    await expect(verifyStudy({ ...study, proposed })).rejects.toThrow("Could not prove LessWork");
  });

  it("rejects a study that proves a second theorem", async () => {
    const study = PERFORMANCE_STUDIES[0];
    const proposed = `${study.proposed}\nTHEOREM \\A n \\in Nat : n + 1 > n OBVIOUS`;
    await expect(verifyStudy({ ...study, proposed })).rejects.toThrow("Could not prove LessWork");
  });

  it("rejects savings for two points when D3 returns before building a hull", async () => {
    const study = PERFORMANCE_STUDIES.find((entry) => entry.slug === "d3-polygon-mirrored-hull");
    if (!study) throw new TlaConfigError("Missing hull study");
    await expect(verifyStudy({ ...study, minimum: 2 })).rejects.toThrow("Could not prove LessWork");
  });

  it("rejects a regression without a counterexample and a patch that misses the last input", async () => {
    const study = MEASURED_STUDIES.find((entry) => entry.slug === "jstat-pareto-scale");
    if (study?.kind !== "correctness") throw new TlaConfigError("Missing Pareto study");
    const clean = structuredClone(study.samples);
    for (const sample of clean) sample[0] = sample[1];
    await expect(verifyStudy({ ...study, samples: clean })).rejects.toThrow("did not violate");
    const broken = structuredClone(study.samples);
    broken[broken.length - 1][1]++;
    await expect(verifyStudy({ ...study, samples: broken })).rejects.toThrow("failed to check");
  });
});
