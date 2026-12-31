import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { getToolSequence, JAR_174, createCliHarness } from "./cli-harness";

const cli = createCliHarness();

const tlcArgs = ["tlc2.TLC", "-tool", "-workers", "1", "-fp", "0"];

describe("the CLI checks a spec like TLC 1.7.4 when its jar is on the class path", () => {
  const check174 = (name: string) =>
    cli.runCliWith("tlc-174", ["-cp", JAR_174, ...tlcArgs, "-lncheck", "final", `${name}.tla`]);

  const simulate174 = (directory: string, name: string, depth: string, ...args: string[]) =>
    cli.runCliWith(directory, [
      "-cp",
      JAR_174,
      ...tlcArgs,
      "-seed",
      "0",
      "-simulate",
      "num=1",
      "-depth",
      depth,
      ...args,
      `${name}.tla`,
    ]);

  it("checks and writes only the states visited within the simulation depth", () => {
    const result = cli.runCliWith("tlc-174", [
      "-cp",
      JAR_174,
      ...tlcArgs,
      "-seed",
      "0",
      "-simulate",
      "num=1,file=Path",
      "-depth",
      "2",
      "Cycle.tla",
    ]);
    expect(result.status).toBe(0);
    expect(readFileSync(join(cli.fixtures, "tlc-174", "Path_0_0"), "utf8")).toBe(
      "---------------- MODULE Path_0_0 -----------------\n" +
        "STATE_1 == \nx = 0\n\n\nSTATE_2 == \nx = 1\n\n\n" +
        "=================================================\n",
    );
  });

  it("checks the initial state at depth zero, where TLC 1.7.4 reads past the empty trace", () => {
    const result = simulate174("trace-spec", "Stuttering", "0");
    expect(result.status).toBe(13);
    expect(result.stdout).toContain("2: Stuttering\n");
  });

  it("checks liveness with -lncheck off, a strategy TLC 1.7.4 doesn't have", () => {
    const run = (args: string[]) =>
      cli.runCliWith("tlc-174", ["-cp", JAR_174, ...tlcArgs, ...args, "Cycle.tla"]);
    const result = run(["-lncheck", "off"]);
    expect(result.status).toBe(13);
    expect(getToolSequence(result.stdout)).toEqual(getToolSequence(run([]).stdout));
  });

  it.each([
    [
      "Continue",
      "32 states generated, 29 distinct states found, 0 states left on queue.\nThe depth of the complete state graph search is 29.\nThe average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).\n",
    ],
    [
      "ContinueSuccessors",
      "5 states generated, 5 distinct states found, 0 states left on queue.\nThe depth of the complete state graph search is 5.\nThe average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).\n",
    ],
    [
      "DoInitFunctorInvariantContinue",
      "21 states generated, 11 distinct states found, 0 states left on queue.\nThe depth of the complete state graph search is 2.\nThe average outdegree of the complete state graph is 0 (minimum is 0, the maximum 1 and the 95th percentile is 1).\n",
    ],
  ])("ends %s with the depth and the outdegree under -continue", (name, summary) => {
    const result = cli.runCliWith("tlc-continue", [
      "-cp",
      JAR_174,
      "tlc2.TLC",
      "-workers",
      "1",
      "-continue",
      `${name}.tla`,
    ]);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain(summary);
  });

  it("ends a trace outside a constraint without reporting a deadlock", () => {
    const result = simulate174("tlc-174", "Bounded", "6");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      "3 states generated, -1 distinct states found, -1 states left on queue.",
    );
  });

  it("checks invariants on every candidate and constraints on the states drawn by the worker", () => {
    const result = simulate174("tlc-constraint-order", "Order", "1");
    expect(result.status).toBe(0);
    expect(getToolSequence(result.stdout).filter((line) => line.startsWith("<<"))).toEqual([
      '<<"invariant", 0, 0>>',
      '<<"invariant", 1, 0>>',
      '<<"constraint", 0, 1>>',
      '<<"invariant", 0, 1>>',
      '<<"property", 0, 0>>',
      '<<"invariant", 1, 1>>',
      '<<"property", 0, 1>>',
      '<<"constraint", 0, 1>>',
      '<<"action constraint", 0, 0, 1>>',
    ]);
  });

  it.each(["Climb", "Cycle"])("starts a simulated %s trace with the initial predicate", (name) => {
    const result = simulate174("tlc-174", name, "6");
    expect(result.stdout).toContain(
      "@!@!@STARTMSG 2217:4 @!@!@\n1: <Initial predicate>\nx = 0\n\n@!@!@ENDMSG 2217 @!@!@\n",
    );
  });

  it("counts generated successors once in simulation coverage", () => {
    const result = simulate174("tlc-174", "Climb", "1", "-coverage", "1");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("<Step line 5, col 1 to line 5, col 7 of module Climb>: 0:1\n");
  });

  it("ends a successful simulation with one progress message and no trace statistics", () => {
    const args = ["-seed", "0", "-simulate", "num=1", "-depth", "1", "Climb.tla"];
    const result = cli.runCliWith("tlc-174", ["-cp", JAR_174, ...tlcArgs, ...args]);
    expect(result.status).toBe(0);
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2188",
      "2220",
      "2219",
      "2185",
      "2269",
      "2209",
      "2186",
    ]);
    expect(result.stdout).toContain("Progress(-1) at ");
    const text = cli.runCliWith("tlc-174", ["-cp", JAR_174, "tlc2.TLC", "-fp", "0", ...args]);
    expect(text.status).toBe(0);
    expect(text.stdout).toContain("Progress: 2 states checked.\nFinished in ");
  });

  it("prints a depth-first invariant trace with the same state messages as a runtime error", () => {
    const result = cli.runCliWith("tool-output", [
      "-cp",
      JAR_174,
      ...tlcArgs,
      "-dfid",
      "6",
      "-difftrace",
      "Steps.tla",
    ]);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain(
      "@!@!@STARTMSG 2216:4 @!@!@\n2:\nx = 1\n\n@!@!@ENDMSG 2216 @!@!@\n",
    );
  });

  it("reports the depth and outdegree after an invariant violation, labels actions without their parameters, and doesn't warn about a constant invariant", () => {
    const result = check174("Climb");
    expect(result.status).toBe(12);
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2187",
      "2220",
      "2219",
      "2185",
      "2189",
      "2190",
      "2110",
      "2121",
      "2217",
      "2217",
      "2217",
      "2200",
      "2199",
      "2194",
      "2268",
      "2186",
    ]);
    expect(result.stdout).toContain(
      "2: <Step line 5, col 12 to line 5, col 21 of module Climb>\nx = 1\n",
    );
  });

  it("reports a temporal violation without naming the properties or the depth", () => {
    const result = check174("Cycle");
    expect(result.status).toBe(13);
    expect(result.stdout).toContain(
      "@!@!@STARTMSG 2116:1 @!@!@\nTemporal properties were violated.\n\n@!@!@ENDMSG 2116 @!@!@",
    );
    expect(getToolSequence(result.stdout).slice(-4)).toEqual(["2267", "2200", "2199", "2186"]);
  });

  it("prints what rebuilding a counterexample prints after its heading, the prefix at once and the cycle state by state", () => {
    const result = check174("CyclePrint");
    expect(result.status).toBe(13);
    const states = [0, 1, 2, 3].map(
      (value) =>
        `@!@!@STARTMSG 2217:4 @!@!@\n${value === 0 ? "1: <Initial predicate>" : `${value + 1}: <Next line 5, col 9 to line 5, col 63 of module CyclePrint>`}\nx = ${value}\n\n@!@!@ENDMSG 2217 @!@!@\n`,
    );
    expect(result.stdout).toContain(
      [
        "@!@!@STARTMSG 2264:1 @!@!@\nThe following behavior constitutes a counter-example:\n\n@!@!@ENDMSG 2264 @!@!@\n",
        '"init"\n<<"n", 0>>\n<<"n", 1>>\n',
        states[0],
        states[1],
        states[2],
        '<<"n", 2>>\n',
        states[3],
        '<<"n", 3>>\n',
        "@!@!@STARTMSG 2122:4 @!@!@\n3: Back to state",
      ].join(""),
    );
  });

  it("prints the sources of the values it fails to fingerprint rather than the call stack", () => {
    const result = check174("Unfingerprinted");
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(
      "Fingerprint Stack Trace:\n0) line 8, col 18 to line 8, col 30 of module Unfingerprinted\n\nReason:\n",
    );
  });

  it("reports an error in building the liveness checker as an unexpected EvalException", () => {
    const result = check174("Undiameter");
    expect(result.status).toBe(255);
    expect(result.stdout).toContain(
      [
        "@!@!@STARTMSG 1000:1 @!@!@",
        "TLC threw an unexpected exception.",
        "This was probably caused by an error in the spec or model.",
        "See the User Output or TLC Console for clues to what happened.",
        "The exception was a tlc2.tool.EvalException",
        ": @!@!@STARTMSG 2145:0 @!@!@",
        "TLCGet(diameter) was undefined.",
        "@!@!@ENDMSG 2145 @!@!@",
        "@!@!@ENDMSG 1000 @!@!@",
      ].join("\n"),
    );
  });

  it("marks the message of a temporal formula it can't handle inside another", () => {
    const result = check174("Unhandled");
    expect(result.status).toBe(255);
    expect(result.stdout).toContain(
      [
        "@!@!@STARTMSG 2213:1 @!@!@",
        "TLC cannot handle the temporal formula line 7, col 9 to line 7, col 51 of module Unhandled:",
        "@!@!@STARTMSG 2213:0 @!@!@",
        "TLC cannot handle the temporal formula line 7, col 25 to line 7, col 51 of module Unhandled:",
        "Attempted to check if the value:",
        "2",
        "is an element of the integer 1",
        "@!@!@ENDMSG 2213 @!@!@",
        "@!@!@ENDMSG 2213 @!@!@",
      ].join("\n"),
    );
  });

  it("reports an error in the config as an unexpected exception", () => {
    const result = check174("Aliased");
    expect(result.status).toBe(255);
    expect(result.stdout).toContain(
      [
        "@!@!@STARTMSG 1000:1 @!@!@",
        "TLC threw an unexpected exception.",
        "This was probably caused by an error in the spec or model.",
        "See the User Output or TLC Console for clues to what happened.",
        "The exception was a tlc2.tool.ConfigFileException",
        ": @!@!@STARTMSG 5006:0 @!@!@",
        "TLC found an error in the configuration file at line 3",
        "It was expecting a keyword, but did not find it.",
        "@!@!@ENDMSG 5006 @!@!@",
      ].join("\n"),
    );
  });

  it("warns about the constraints of a liveness check and reports a depth of at least 1", () => {
    const bounded = check174("Bounded");
    expect(bounded.status).toBe(0);
    expect(getToolSequence(bounded.stdout).slice(4, 7)).toEqual(["2185", "2284", "2212"]);
    const unbounded = check174("Unbounded");
    expect(unbounded.status).toBe(0);
    expect(getToolSequence(unbounded.stdout).slice(4, 6)).toEqual(["2185", "2212"]);
    const empty = check174("Empty");
    expect(empty.status).toBe(0);
    expect(empty.stdout).toContain("The depth of the complete state graph search is 1.");
  });

  it("names the file it looked for a module in that it can't find", () => {
    const result = check174("Lost");
    expect(result.status).toBe(150);
    expect(result.stderr).toBe(
      `File does not exist: ${join(cli.fixtures, "tlc-174", "Gone.tla")} while looking in these directories: jar:file:${pathToFileURL(JAR_174).pathname}!/tla2sany/StandardModules/\n`,
    );
    expect(result.stdout).toContain(
      "Unknown location\n\nCannot find source file for module Gone imported in module Lost.\n",
    );
  });
});

describe("the CLI reproduces the TLC that -Dtla-ts.tlc names without a jar", () => {
  it.each(["Climb", "Cycle", "Aliased"])(
    "checks %s like TLC 1.7.4 with its jar on the class path",
    (name) => {
      const withJar = cli.runCliWith("tlc-174", ["-cp", JAR_174, ...tlcArgs, `${name}.tla`]);
      const withProperty = cli.runCliWith("tlc-174", [
        "-Dtla-ts.tlc=1.7.4",
        ...tlcArgs,
        `${name}.tla`,
      ]);
      expect(withProperty.status).toBe(withJar.status);
      expect(getToolSequence(withProperty.stdout)).toEqual(getToolSequence(withJar.stdout));
    },
  );

  it("leaves the jar out of the directories it looked for a missing module in", () => {
    const result = cli.runCliWith("tlc-174", ["-Dtla-ts.tlc=1.7.4", ...tlcArgs, "Lost.tla"]);
    expect(result.status).toBe(150);
    expect(result.stderr).toBe(
      `File does not exist: ${join(cli.fixtures, "tlc-174", "Gone.tla")} while looking in these directories: \n`,
    );
  });

  it("exports XML like TLC 1.7.4's XMLExporter", () => {
    const result = cli.runCliWith("xml-export", [
      "-Dtla-ts.tlc=1.7.4",
      "tla2sany.xml.XMLExporter",
      "-o",
      "Counted.tla",
    ]);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      readFileSync(join(cli.fixtures, "xml-export", "Counted.1.7.4.xml"), "utf8"),
    );
  });

  it("takes the TLC it names over that of the jar", () => {
    const run = (args: string[]) => cli.runCliWith("tlc-174", [...args, ...tlcArgs, "Cycle.tla"]);
    const master = run(["-cp", JAR_174, "-Dtla-ts.tlc=master"]);
    expect(getToolSequence(master.stdout)).toEqual(getToolSequence(run([]).stdout));
    expect(getToolSequence(master.stdout)).not.toEqual(
      getToolSequence(run(["-cp", JAR_174]).stdout),
    );
  });
});

describe("the CLI prints the first step of a -difftrace trace like TLC 1.7.4", () => {
  const getFirstStep = (next: string, check: string, config: string) => {
    const directory = mkdtempSync(join(tmpdir(), "first-step-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Integers, Sequences\nVARIABLES x, y\nInit == x = 0 /\\ y = 7\nNext == (${next}) /\\ y' = y\nCheck == ${check}\nSpec == Init /\\ [][Next]_<<x, y>>\n====\n`,
    );
    writeFileSync(join(directory, "M.cfg"), `SPECIFICATION Spec\n${config}\n`);
    const result = cli.runCliWith(directory, [
      "-Dtla-ts.tlc=1.7.4",
      "tlc2.TLC",
      "-workers",
      "1",
      "-difftrace",
      "M.tla",
    ]);
    return [result.status, result.stdout.match(/^(?:State \d+|\/\\ .*)/gm)];
  };

  it.each([
    ["a violated invariant", "x < 1", "INVARIANT Check", 12],
    ["a failing invariant", "<<1>>[x + 1] > 0", "INVARIANT Check", 76],
    ["a violated action property", "[][x' < 1]_x", "PROPERTY Check", 13],
  ])("prints only what changed in the second state for %s", (_name, check, config, status) => {
    expect(getFirstStep("x' = x + 1", check, config)).toEqual([
      status,
      ["State 1", "/\\ x = 0", "/\\ y = 7", "State 2", "/\\ x = 1"],
    ]);
  });

  // Deviation from TLC: 1.7.4 leaves State 2 out.
  it("prints an incomplete second state in full, unlike TLC 1.7.4", () => {
    expect(getFirstStep("IF x < 0 THEN x' = 1 ELSE TRUE", "TRUE", "")).toEqual([
      75,
      ["State 1", "/\\ x = 0", "/\\ y = 7", "State 2", "/\\ x = null", "/\\ y = 7"],
    ]);
  });
});
