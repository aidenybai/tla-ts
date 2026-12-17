import { describe, expect, it } from "vite-plus/test";
import { parseConfig } from "../../src/config";
import {
  hasReplayedConstant,
  hasReplayedDefinition,
  hasReplayedStartupValue,
} from "../../src/evaluate";
import { createCheckEnvironment, reportStartup } from "../../src/search";

const getReplays = (definitions: string) => {
  const config = parseConfig("INIT Init\nNEXT Next");
  const specification = createCheckEnvironment(
    config,
    {
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\n${definitions}\nInit == x = 0\nNext == x' = (x + 1) % 3\n====`,
    },
    () => {},
  ).specification;
  reportStartup(specification, config, undefined);
  const environment = specification.environment;
  return [
    hasReplayedDefinition(environment),
    hasReplayedConstant(environment),
    hasReplayedStartupValue(environment),
  ];
};

describe("definitions whose effects a check replays", () => {
  it("replays an operator that draws or prints, but not a pure one", () => {
    expect(getReplays("Pick(s) == RandomElement(s)")).toEqual([true, false, false]);
    expect(getReplays("Show(v) == PrintT(v)")).toEqual([true, false, false]);
    expect(getReplays("Succ(v) == v + 1")).toEqual([false, false, false]);
  });

  it("replays a random constant without a startup value, but not a failed assertion", () => {
    expect(getReplays("Broken == RandomElement({1 \\div 0})")).toEqual([true, true, false]);
    expect(getReplays('Broken == Assert(1 \\div 0 = 1, "never")')).toEqual([false, false, false]);
  });

  it("replays a random constant whose startup value is a lazy set, but not a number or a pure set", () => {
    expect(getReplays("Bounds == SUBSET (1 .. RandomElement({3}))")).toEqual([false, false, true]);
    expect(getReplays("Bound == RandomElement({3})")).toEqual([false, false, false]);
    expect(getReplays("Bounds == SUBSET (1 .. 3)")).toEqual([false, false, false]);
  });
});
