import { describe, expect, it } from "vite-plus/test";
import { runCliWith } from "./cli-harness";

const runTlc = (classPath: string[], spec: string) =>
  runCliWith("community-overrides", [...classPath, "tlc2.TLC", "-workers", "1", spec]).stdout;

describe("the CLI overrides Bitwise in Java when CommunityModules is on the class path, as TLC does", () => {
  it("computes Bitwise's operators on Java ints with the jar and by their definitions without it", () => {
    expect(runTlc(["-cp", "CommunityModules.jar"], "Bits.tla")).toContain(
      "<<2147483647, 3, 8, 14, 6, 6>>",
    );
    expect(runTlc([], "Bits.tla")).toContain("<<-1, 3, 8, 14, 6, 6>>");
  });

  it("explores the states the overridden operators lead to", () => {
    expect(runTlc(["-cp", "CommunityModules.jar"], "BitsSpec.tla")).toContain(
      "4 states generated, 3 distinct states found, 0 states left on queue.",
    );
    expect(runTlc([], "BitsSpec.tla")).toContain(
      "2 states generated, 1 distinct states found, 0 states left on queue.",
    );
  });
});
