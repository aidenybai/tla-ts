import { describe, expect, it } from "vite-plus/test";
import { createCliHarness } from "./cli-harness";

const cli = createCliHarness();

const runTlc = (classPath: string[], spec: string, environment?: Record<string, string>) =>
  cli.runCliWith(
    "community-overrides",
    [...classPath, "tlc2.TLC", "-workers", "1", spec],
    undefined,
    environment,
  ).stdout;

const COMMUNITY_MODULES = ["-cp", "CommunityModules.jar"];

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

describe("the CLI overrides IOUtils, UndirectedGraphs and VectorClocks in Java when CommunityModules is on the class path, as TLC does", () => {
  it("parses atoi's argument as Integer.parseInt does, digits of any script included", () => {
    expect(runTlc(COMMUNITY_MODULES, "Atoi.tla")).toContain(
      "<<42, -17, 5, 0, 2147483647, -2147483648, 32>>",
    );
    expect(runTlc([], "Atoi.tla")).toContain("form CHOOSE x \\in S: P, but S was not enumerable.");
  });

  it("rejects a number out of a Java int's range as atoi does", () => {
    expect(runTlc(COMMUNITY_MODULES, "AtoiOverflow.tla")).toContain(
      'The argument of atoi should be a string, but instead it is:\n"2147483648"',
    );
  });

  it("reads IOEnv from the environment the CLI runs in", () => {
    expect(runTlc(COMMUNITY_MODULES, "Env.tla", { TLA_TS_GRAPH: "G7" })).toContain(
      '<<"G7", FALSE>>',
    );
  });

  it("computes the components, simple paths and connections of a graph whose edges it skips when they join no two nodes", () => {
    expect(runTlc(COMMUNITY_MODULES, "Components.tla")).toContain(
      "{{3}, {4}, {1, 2}}\n{<<1>>, <<2>>, <<3>>, <<4>>, <<1, 2>>, <<2, 1>>}\n<<TRUE, FALSE, TRUE, FALSE>>",
    );
  });

  it("reports a graph whose node field isn't a set as AbstractGraphs does", () => {
    expect(runTlc(COMMUNITY_MODULES, "NotAGraph.tla")).toContain(
      "The third argument of AreConnectedIn should be a undirected graph record whose node field is a set, but instead it is:\n[node |-> 1, edge |-> {}]",
    );
  });

  it("orders a log by its vector clocks as CausalOrder's definition does", () => {
    const ordered =
      '<< [node |-> "a", vc |-> [a |-> 1]],\n   [node |-> "b", vc |-> [a |-> 1, b |-> 1]],\n   [node |-> "b", vc |-> [a |-> 1, b |-> 2]],\n   [node |-> "a", vc |-> [a |-> 2, b |-> 2]] >>';
    expect(runTlc(COMMUNITY_MODULES, "Causal.tla")).toContain(ordered);
    expect(runTlc([], "Causal.tla")).toContain(ordered);
  });
});
