import { describe, expect, it } from "vite-plus/test";
import { isMaglevBuilt } from "../../src/cli/tlc";

describe("isMaglevBuilt", () => {
  it.each([
    ["22.24.0", 0, false],
    ["24.24.0", 1, true],
    ["26.15.1", 1, true],
  ])(
    "reads Node %s's v8_enable_maglev of %i as %s, so the CLI keeps TurboFan where V8 has no Maglev",
    (_version, isEnabled, expected) => {
      expect(isMaglevBuilt({ v8_enable_maglev: isEnabled })).toBe(expected);
    },
  );

  it("finds Maglev in the Node that runs the tests", () => {
    expect(isMaglevBuilt(process.config.variables)).toBe(true);
  });
});
