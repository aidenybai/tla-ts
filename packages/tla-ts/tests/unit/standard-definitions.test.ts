import { describe, expect, it } from "vite-plus/test";
import { parseModule } from "../../src/parser";
import { getSanyStandardModules } from "../../src/sany/modules";
import { getStandardRange } from "../../src/standard-definitions";

describe("getStandardRange", () => {
  it.each([
    ["Bags", "1.7.4"],
    ["Bags", "master"],
    ["Randomization", "1.7.4"],
    ["Randomization", "master"],
    ["TLC", "1.7.4"],
    ["TLC", "master"],
  ] as const)("gives the place of each operator in %s of TLC %s", (module, version) => {
    const text = getSanyStandardModules(version).get(module) ?? "";
    const found = parseModule(text).definitions.flatMap((definition) => {
      const range = getStandardRange(module, definition.name, version);
      return range === undefined ? [] : [[range, definition.location.range]];
    });
    expect(found.length).toBeGreaterThan(0);
    for (const entry of found) expect(entry[0]).toMatchObject({ ...entry[1] });
  });
});
