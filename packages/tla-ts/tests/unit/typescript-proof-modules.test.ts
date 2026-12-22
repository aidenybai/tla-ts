import { describe, expect, it } from "vite-plus/test";
import { getObligations } from "../../src/obligations";
import { proveObligations } from "../../src/prover/prove";
import { TLAPM_LIBRARY } from "../../src/prover/tlapm-library";
import { SUMS_MODULE } from "../../src/typescript/spec/proof-callbacks";
import { HEAP_SEQUENCE_MODULE } from "../../src/typescript/spec/proof-heap";

describe("modules that the proofs of compiled specs extend", () => {
  it.each([
    ["JsHeapSeq", HEAP_SEQUENCE_MODULE],
    ["JsSums", SUMS_MODULE],
  ])("proves every lemma of %s", async (name, source) => {
    const obligations = getObligations([{ file: `${name}.tla`, source }], (library) => {
      const text = TLAPM_LIBRARY.get(library);
      return text === undefined ? undefined : { file: `${library}.tla`, source: text };
    }).flatMap((result) => result.obligations);
    const reports = await proveObligations(obligations, { isProofOmitted: true });
    expect(reports.length).toBeGreaterThan(0);
    expect(
      reports.filter((report) => !["proved", "trivial"].includes(report.obligation.status ?? "")),
    ).toEqual([]);
  });
});
