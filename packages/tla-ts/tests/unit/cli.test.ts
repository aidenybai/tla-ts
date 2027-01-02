import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { DIST_CLI, getToolSequence, createCliHarness } from "./cli-harness";

const cli = createCliHarness();

const runCli = (directory: string, name: string, args: string[] = []) =>
  cli.runCliWith(directory, [`${name}.tla`, ...args]);

const runCliWithUserFile = (directory: string, args: string[], input?: string) => {
  const userDirectory = mkdtempSync(join(tmpdir(), "user-file-"));
  onTestFinished(() => rmSync(userDirectory, { recursive: true }));
  const path = join(userDirectory, "user.txt");
  const result = cli.runCliWith(
    directory,
    [...args, "-noGenerateSpecTE", "-userFile", path],
    input,
  );
  const written = readFileSync(path, "utf8");
  return { result, written };
};

const getCheckedSpecs = (output: string) =>
  output.split("\n").filter((line) => /^Checking \S+\.tla with /.test(line));

const getStateLines = (output: string) =>
  output.split("\n").filter((line) => line.includes(" = ") && !line.startsWith("State"));

const getTraceLines = (output: string) =>
  output.split("\n").filter((line) => /^(State \d|Back to state |\/\\ )/.test(line));

describe("the CLI prints traces like TLC", () => {
  it("prints a state with one variable without a conjunction", () => {
    const result = runCli("counter", "Counter");
    expect(result.status).toBe(11);
    expect(getStateLines(result.stdout)).toEqual([
      "count = 0",
      "count = 1",
      "count = 2",
      "count = 3",
    ]);
  });

  it("prints a state with several variables as a conjunction", () => {
    const result = runCli("water-jugs", "WaterJugs");
    expect(result.status).toBe(12);
    expect(getStateLines(result.stdout).slice(0, 2)).toEqual(["/\\ large = 0", "/\\ small = 0"]);
  });
});

const STARTUP_LINE =
  /^(TLC2 Version |Running breadth-first search |Parsing file |Semantic processing of module |Linting of module )/;

const getSteadyLines = (output: string) =>
  output
    .replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "_")
    .replace(/_TTrace_\d+/g, "_TTrace__")
    .replace(/__Debugger(Expr|Module)__\d+/g, "__Debugger$1__")
    .replace(/ in \d\ds at /g, " in _ at ")
    .split("\n")
    .filter((line) => !STARTUP_LINE.test(line));

// TLC prints only the behavior here, since the FingerprintException it throws has no message.
const UNFINGERPRINTED_LIVE_SUBSCRIPT = [
  "Starting... (_)",
  "Implied-temporal checking--satisfiability problem has 1 branches.",
  "Computing initial states...",
  "Finished computing initial states: 1 distinct state generated at _.",
  "Error: TLC threw an unexpected exception.",
  "This was probably caused by an error in the spec or model.",
  "See the User Output or TLC Console for clues to what happened.",
  "The exception was a java.lang.RuntimeException",
  ": Attempted to check equality of integer 0 with non-integer:",
  "{1}",
  "Error: The behavior up to this point is:",
  "State 1: <Initial predicate>",
  "/\\ x = 0",
  "/\\ y = 0",
  "",
  "3 states generated, 3 distinct states found, 2 states left on queue.",
  "The depth of the complete state graph search is 2.",
  "The average outdegree of the complete state graph is 2 (minimum is 2, the maximum 2 and the 95th percentile is 2).",
  "Finished in _ at (_)",
];

const TLC_REPORTS = [
  [
    "AssumptionFalse",
    10,
    [
      "Starting... (_)",
      "Error: Assumption line 4, col 20 to line 4, col 24 of module AssumptionFalse is false.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "Success",
    0,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 2 distinct states generated at _.",
      "Model checking completed. No error has been found.",
      "  Estimates of the probability that TLC did not check all reachable states",
      "  because two distinct states had the same fingerprint:",
      "  calculated (optimistic):  val = 1.3E-18",
      "10 states generated, 6 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 1 and the 95th percentile is 1).",
      "Finished in _ at (_)",
    ],
  ],
  [
    "InitialInvariant",
    12,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: Invariant Inv is violated by the initial state:",
      "x = 0",
      "",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnprintableInitialState",
    255,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ': Attempted to compare string "a" with non-string:',
      "1",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnprintableInitialAlias",
    75,
    [
      "Starting... (_)",
      "1",
      "2",
      "Computing initial states...",
      "1",
      "2",
      'Error: Attempted to compare string "a" with non-string:',
      "1",
      "While working on the initial state:",
      "x = 1",
      "",
      "1",
      "2",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "1) line 7, col 66 to line 7, col 73 of module UnprintableInitialAlias",
      "0) line 7, col 65 to line 7, col 80 of module UnprintableInitialAlias",
      "",
      "Reason:",
      'Attempted to compare string "a" with non-string:',
      "1",
      "1 states generated, 1 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "Lasso",
    13,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Progress(2) at _: 3 states generated, 2 distinct states found, 0 states left on queue.",
      "Checking temporal properties for the complete state space with 2 total distinct states at (_)",
      "Error: Temporal property Prop was violated.",
      "",
      "Error: The following behavior constitutes a counter-example:",
      "",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "State 2: <Next line 5, col 9 to line 5, col 18 of module Lasso>",
      "x = 1",
      "",
      "Back to state 1: <Next line 5, col 9 to line 5, col 18 of module Lasso>",
      "",
      "Finished checking temporal properties in _ at _",
      "3 states generated, 2 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./Lasso_TTrace__.tla",
    ],
  ],
  [
    "Lassos",
    13,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 2 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Progress(3) at _: 4 states generated, 3 distinct states found, 0 states left on queue.",
      "Checking 2 branches of temporal properties for the complete state space with 6 total distinct states at (_)",
      "Error: Temporal properties Reach, Settle, and Stop were violated.",
      "",
      "Error: The following behavior constitutes a counter-example:",
      "",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "State 2: <Next line 5, col 9 to line 5, col 24 of module Lassos>",
      "x = 1",
      "",
      "State 3: <Next line 5, col 9 to line 5, col 24 of module Lassos>",
      "x = 2",
      "",
      "Back to state 1: <Next line 5, col 9 to line 5, col 24 of module Lassos>",
      "",
      "Finished checking temporal properties in _ at _",
      "4 states generated, 3 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./Lassos_TTrace__.tla",
    ],
  ],
  [
    "NonBooleanLasso",
    13,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 2 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Progress(3) at _: 4 states generated, 3 distinct states found, 0 states left on queue.",
      "Checking 2 branches of temporal properties for the complete state space with 6 total distinct states at (_)",
      "Error: A state predicate was evaluated to a non-boolean value.",
      "Error: Temporal properties Reach and Settle were violated.",
      "",
      "Error: The following behavior constitutes a counter-example:",
      "",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "State 2: <Next line 5, col 9 to line 5, col 24 of module NonBooleanLasso>",
      "x = 1",
      "",
      "State 3: <Next line 5, col 9 to line 5, col 24 of module NonBooleanLasso>",
      "x = 2",
      "",
      "Back to state 1: <Next line 5, col 9 to line 5, col 24 of module NonBooleanLasso>",
      "",
      "Finished checking temporal properties in _ at _",
      "4 states generated, 3 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./NonBooleanLasso_TTrace__.tla",
    ],
  ],
  [
    "NonBooleanSafety",
    12,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 2 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: A state predicate was evaluated to a non-boolean value.",
      "Error: Temporal properties Bounded and Settle were violated.",
      "",
      "Error: The following behavior constitutes a counter-example:",
      "",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "State 2: <Next line 5, col 9 to line 5, col 27 of module NonBooleanSafety>",
      "x = 1",
      "",
      "3 states generated, 3 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./NonBooleanSafety_TTrace__.tla",
    ],
  ],
  [
    "SafetyProperty",
    12,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: Temporal property Bounded was violated.",
      "",
      "Error: The following behavior constitutes a counter-example:",
      "",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "State 2: <Next line 5, col 9 to line 5, col 27 of module SafetyProperty>",
      "x = 1",
      "",
      "3 states generated, 3 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./SafetyProperty_TTrace__.tla",
    ],
  ],
  [
    "FailedInvariant",
    76,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: Evaluating invariant Inv failed.",
      "The second argument of \\div is 0.",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "State 2: <Next line 5, col 9 to line 5, col 27 of module FailedInvariant>",
      "x = 1",
      "",
      "State 3: <Next line 5, col 9 to line 5, col 27 of module FailedInvariant>",
      "x = 2",
      "",
      "3 states generated, 3 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "The average outdegree of the complete state graph is 1 (minimum is 1, the maximum 1 and the 95th percentile is 1).",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./FailedInvariant_TTrace__.tla",
    ],
  ],
  [
    "RebuildFailure",
    12,
    [
      "Starting... (_)",
      "Computing initial states...",
      '"i"',
      "Finished computing initial states: 1 distinct state generated at _.",
      '<<"n", 0>>',
      '<<"n", 1>>',
      "Error: Invariant Inv is violated.",
      '"i"',
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      '<<"n", 0>>',
      "State 2: <Next line 5, col 9 to line 5, col 83 of module RebuildFailure>",
      "x = 1",
      "",
      '<<"n", 1>>',
      '"b"',
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": In computing next states, TLC expected a boolean expression,",
      "but instead found 1.",
      "1",
      '"i"',
      '<<"n", 0>>',
      '<<"n", 1>>',
      '"b"',
      "3 states generated, 3 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./RebuildFailure_TTrace__.tla",
    ],
  ],
  [
    "EventualAction",
    255,
    [
      "Starting... (_)",
      "Warning: Declaring symmetry during liveness checking is dangerous. It might cause TLC to miss violations of the stated liveness properties. Please check liveness without symmetry defined.",
      "(Use the -nowarning option to disable this warning.)",
      "Error: Temporal formulas containing actions must be of forms <>[]A or []<>A.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "NoNext",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: No next state actions defined to generate successor states from.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "RecursiveSectionLevel",
    76,
    [
      "Starting... (_)",
      "Error: The invariant Inv is not a state predicate (one with no primes or temporal operators).",
      "Note that a bug can cause TLC to incorrectly report this error.",
      "If you believe your TLA+ or PlusCal specification to be correct,",
      "please check if this bug described in LevelNode.java starting at line 590ff affects you.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "FailedAssert",
    14,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: The first argument of Assert evaluated to FALSE; the second argument was:",
      '"x is 1"',
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "State 2: <Next line 6, col 5 to line 7, col 30 of module FailedAssert>",
      "x = 1",
      "",
      "Error: The error occurred when TLC was evaluating the nested",
      "expressions at the following positions:",
      "0. Line 6, column 5 to line 7, column 30 in FailedAssert",
      "1. Line 6, column 8 to line 6, column 17 in FailedAssert",
      "2. Line 7, column 8 to line 7, column 30 in FailedAssert",
      "",
      "",
      "2 states generated, 2 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./FailedAssert_TTrace__.tla",
    ],
  ],
  [
    "FailedInitialInvariant",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: The first argument of Assert evaluated to FALSE; the second argument was:",
      '"a is 1"',
      "Error: The error occurred when TLC was evaluating the nested",
      "expressions at the following positions:",
      "0. Line 5, column 5 to line 6, column 15 in FailedInitialInvariant",
      "1. Line 5, column 8 to line 5, column 17 in FailedInitialInvariant",
      "2. Line 6, column 8 to line 6, column 15 in FailedInitialInvariant",
      "3. Line 8, column 8 to line 8, column 30 in FailedInitialInvariant",
      "",
      "",
      "1 states generated, 1 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "IllegalInitialState",
    255,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: current state is not a legal state",
      "While working on the initial state:",
      "/\\ x = 1",
      "/\\ y = null",
      "",
      "Finished in _ at (_)",
    ],
  ],
  [
    "LivenessError",
    255,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: The error occurred when TLC was evaluating the nested",
      "expressions at the following positions:",
      "0. Line 9, column 14 to line 9, column 22 in LivenessError",
      "",
      "",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to check equality of integer 0 with non-integer:",
      '"abc"',
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ x = 0",
      "/\\ y = 0",
      "",
      "2 states generated, 2 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "The average outdegree of the complete state graph is 1 (minimum is 1, the maximum 1 and the 95th percentile is 1).",
      "Finished in _ at (_)",
    ],
  ],
  [
    "Undefined",
    150,
    [
      "*** Warnings: 1",
      "",
      "line 5, col 17 to line 5, col 20 of module Undefined",
      "",
      "Multiple declarations or definitions for symbol F.  ",
      "This duplicates the one at line 5, col 11 to line 5, col 14 of module Undefined.",
      "",
      "",
      "",
      "Semantic errors:",
      "",
      "*** Errors: 2",
      "",
      "line 5, col 11 to line 5, col 14 of module Undefined",
      "",
      "Symbol F declared in RECURSIVE statement but not defined.",
      "",
      "",
      "line 5, col 17 to line 5, col 20 of module Undefined",
      "",
      "Symbol F declared in RECURSIVE statement but not defined.",
      "",
      "",
      "Starting... (_)",
      "Error: Parsing or semantic analysis failed.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "PrefixProduct",
    0,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Model checking completed. No error has been found.",
      "  Estimates of the probability that TLC did not check all reachable states",
      "  because two distinct states had the same fingerprint:",
      "  calculated (optimistic):  val = 5.4E-20",
      "2 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).",
      "Finished in _ at (_)",
    ],
  ],
  [
    "Redefined",
    150,
    [
      "Semantic errors:",
      "",
      "*** Errors: 2",
      "",
      "line 7, col 1 to line 7, col 9 of module Redefined",
      "",
      "Operator [] already defined or declared.",
      "",
      "",
      "line 7, col 1 to line 7, col 9 of module Redefined",
      "",
      "Symbol [] is a built-in operator, and cannot be redefined.",
      "",
      "",
      "Starting... (_)",
      "Error: Parsing or semantic analysis failed.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedEquality",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to check equality of the set {1, 2} with the value:",
      "0",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 6, column 5 to line 7, column 43 in UnfingerprintedEquality",
      "1. Line 6, column 8 to line 6, column 12 in UnfingerprintedEquality",
      "2. Line 7, column 8 to line 7, column 43 in UnfingerprintedEquality",
      "3. Line 7, column 13 to line 7, column 43 in UnfingerprintedEquality",
      "4. Line 7, column 16 to line 7, column 25 in UnfingerprintedEquality",
      "5. Line 7, column 16 to line 7, column 21 in UnfingerprintedEquality",
      "",
      "",
      "Reason:",
      "Attempted to check equality of the set {1, 2} with the value:",
      "0",
      "1 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedConstraint",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to check equality of integer 0 with non-integer:",
      "{1}",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ x = 0",
      "/\\ y = 0",
      "",
      "State 2: <Next line 6, col 9 to line 6, col 26 of module UnfingerprintedConstraint>",
      "/\\ x = {1}",
      "/\\ y = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 8, column 6 to line 8, column 13 in UnfingerprintedConstraint",
      "1. Line 4, column 9 to line 4, column 16 in UnfingerprintedConstraint",
      "",
      "",
      "Reason:",
      "Attempted to check equality of integer 0 with non-integer:",
      "{1}",
      "2 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./UnfingerprintedConstraint_TTrace__.tla",
    ],
  ],
  [
    "UnfingerprintedImpliedAction",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: Evaluating action property P failed.",
      "Attempted to check equality of integer 0 with non-integer:",
      "{1}",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ x = 0",
      "/\\ y = 0",
      "",
      "State 2: <Next line 6, col 9 to line 6, col 26 of module UnfingerprintedImpliedAction>",
      "/\\ x = {1}",
      "/\\ y = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 8, column 8 to line 8, column 15 in UnfingerprintedImpliedAction",
      "1. Line 4, column 9 to line 4, column 16 in UnfingerprintedImpliedAction",
      "",
      "",
      "Reason:",
      "Attempted to check equality of integer 0 with non-integer:",
      "{1}",
      "2 states generated, 2 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./UnfingerprintedImpliedAction_TTrace__.tla",
    ],
  ],
  [
    "UnfingerprintedProduct",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: Shouldn't call isEmpty() on value <<3, 1, 2>>",
      "While working on the initial state:",
      "x = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 3, column 9 to line 3, column 13 in UnfingerprintedProduct",
      "1. Line 5, column 8 to line 5, column 49 in UnfingerprintedProduct",
      "2. Line 5, column 24 to line 5, column 41 in UnfingerprintedProduct",
      "3. Line 5, column 24 to line 5, column 34 in UnfingerprintedProduct",
      "",
      "",
      "Reason:",
      "Shouldn't call isEmpty() on value <<3, 1, 2>>",
      "1 states generated, 1 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedPrints",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "{}",
      "{1}",
      "Error: Shouldn't call isEmpty() on value 1",
      "While working on the initial state:",
      "/\\ a = (1 \\X 1)",
      "/\\ b = {{}, {1}}",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0) line 4, col 13 to line 4, col 18 of module UnfingerprintedPrints",
      "",
      "Reason:",
      "Shouldn't call isEmpty() on value 1",
      "1 states generated, 0 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedTupleBound",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      'Error: Attempted to compare string "a" with non-string:',
      "0",
      "While working on the initial state:",
      "x = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 3, column 9 to line 3, column 13 in UnfingerprintedTupleBound",
      "1. Line 5, column 8 to line 5, column 43 in UnfingerprintedTupleBound",
      "2. Line 5, column 17 to line 5, column 36 in UnfingerprintedTupleBound",
      "3. Line 5, column 19 to line 5, column 34 in UnfingerprintedTupleBound",
      "4. Line 5, column 26 to line 5, column 33 in UnfingerprintedTupleBound",
      "",
      "",
      "Reason:",
      'Attempted to compare string "a" with non-string:',
      "0",
      "1 states generated, 1 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedLazyArgument",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to compare the function <<1, 1>> with the value:",
      "2",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 5, column 9 to line 5, column 22 in UnfingerprintedLazyArgument",
      "1. Line 5, column 9 to line 5, column 12 in UnfingerprintedLazyArgument",
      "2. Line 3, column 20 to line 3, column 26 in UnfingerprintedLazyArgument",
      "3. Line 3, column 20 to line 3, column 26 in UnfingerprintedLazyArgument",
      "",
      "",
      "Reason:",
      "Attempted to compare the function <<1, 1>> with the value:",
      "2",
      "1 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedEnabledUnchanged",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: Attempted to check equality of the set {} with the value:",
      "0",
      "While working on the initial state:",
      "x = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 3, column 9 to line 3, column 13 in UnfingerprintedEnabledUnchanged",
      "1. Line 6, column 8 to line 6, column 17 in UnfingerprintedEnabledUnchanged",
      "2. Line 6, column 9 to line 6, column 17 in UnfingerprintedEnabledUnchanged",
      "3. Line 6, column 17 to line 6, column 17 in UnfingerprintedEnabledUnchanged",
      "4. Line 4, column 6 to line 4, column 27 in UnfingerprintedEnabledUnchanged",
      "5. Line 4, column 6 to line 4, column 12 in UnfingerprintedEnabledUnchanged",
      "6. Line 4, column 17 to line 4, column 27 in UnfingerprintedEnabledUnchanged",
      "7. Line 4, column 27 to line 4, column 27 in UnfingerprintedEnabledUnchanged",
      "8. Line 4, column 11 to line 4, column 12 in UnfingerprintedEnabledUnchanged",
      "",
      "",
      "Reason:",
      "Attempted to check equality of the set {} with the value:",
      "0",
      "1 states generated, 1 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedFairUnchanged",
    75,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to check equality of integer 0 with non-integer:",
      "{}",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "Error: The error occurred when TLC was evaluating the nested",
      "expressions at the following positions:",
      "0. Line 4, column 9 to line 4, column 30 in UnfingerprintedFairUnchanged",
      "1. Line 4, column 9 to line 4, column 15 in UnfingerprintedFairUnchanged",
      "2. Line 4, column 20 to line 4, column 30 in UnfingerprintedFairUnchanged",
      "",
      "",
      "1 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedConcat",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: Shouldn't call isEmpty() on value <<3, 1, 2>>",
      "While working on the initial state:",
      "x = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 4, column 9 to line 4, column 13 in UnfingerprintedConcat",
      "1. Line 6, column 8 to line 6, column 59 in UnfingerprintedConcat",
      "2. Line 6, column 24 to line 6, column 51 in UnfingerprintedConcat",
      "3. Line 6, column 33 to line 6, column 43 in UnfingerprintedConcat",
      "",
      "",
      "Reason:",
      "Shouldn't call isEmpty() on value <<3, 1, 2>>",
      "1 states generated, 1 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedDifference",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to check equality of integer 0 with non-integer:",
      "<<1, 2>>",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 4, column 9 to line 4, column 51 in UnfingerprintedDifference",
      "1. Line 4, column 40 to line 4, column 42 in UnfingerprintedDifference",
      "",
      "",
      "Reason:",
      "Attempted to check equality of integer 0 with non-integer:",
      "<<1, 2>>",
      "1 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedDifferenceStep",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to check equality of integer 0 with non-integer:",
      "<<1, 2>>",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 4, column 9 to line 4, column 33 in UnfingerprintedDifferenceStep",
      "1. Line 4, column 31 to line 4, column 33 in UnfingerprintedDifferenceStep",
      "",
      "",
      "Reason:",
      "Attempted to check equality of integer 0 with non-integer:",
      "<<1, 2>>",
      "1 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedState",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: Overflow when computing the number of elements in:",
      "SUBSET (1..36)",
      "While working on the initial state:",
      "x = SUBSET SUBSET (1..36)",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "1) line 4, col 20 to line 4, col 33 of module UnfingerprintedState",
      "0) line 4, col 13 to line 4, col 33 of module UnfingerprintedState",
      "",
      "Reason:",
      "Overflow when computing the number of elements in:",
      "SUBSET (1..36)",
      "1 states generated, 0 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "UnfingerprintedEnabled",
    255,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to check equality of integer 1 with non-integer:",
      '"a"',
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ x = 0",
      "/\\ pc = 0",
      "",
      "State 2: <A line 6, col 6 to line 6, col 32 of module UnfingerprintedEnabled>",
      "/\\ x = 1",
      "/\\ pc = 1",
      "",
      "3 states generated, 3 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "The average outdegree of the complete state graph is 1 (minimum is 1, the maximum 1 and the 95th percentile is 1).",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./UnfingerprintedEnabled_TTrace__.tla",
    ],
  ],
  [
    "UnspecifiedFairness",
    255,
    [
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: The error occurred when TLC was evaluating the nested",
      "expressions at the following positions:",
      "0. Line 9, column 14 to line 9, column 18 in UnspecifiedFairness",
      "1. Line 7, column 10 to line 7, column 15 in UnspecifiedFairness",
      "2. Line 9, column 12 to line 9, column 12 in UnspecifiedFairness",
      "",
      "",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": The action formula A appearing in a WF_v(A) or SF_v(A) operator does not specify the primed value of the variable y occurring in the state formula v.",
      "",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ x = 0",
      "/\\ y = 0",
      "",
      "2 states generated, 2 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "The average outdegree of the complete state graph is 1 (minimum is 1, the maximum 1 and the 95th percentile is 1).",
      "Finished in _ at (_)",
    ],
  ],
  [
    "Warned",
    0,
    [
      "*** Warnings: 1",
      "",
      "line 14, col 1 to line 14, col 16 of module Naturals",
      "",
      "Multiple declarations or definitions for symbol Nat.  ",
      "This duplicates the one at line 3, col 1 to line 3, col 10 of module Warned.",
      "",
      "",
      "",
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Model checking completed. No error has been found.",
      "  Estimates of the probability that TLC did not check all reachable states",
      "  because two distinct states had the same fingerprint:",
      "  calculated (optimistic):  val = 5.4E-20",
      "2 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).",
      "Finished in _ at (_)",
    ],
  ],
] as const;

const OUT_OF_MEMORY_REPORTS = [
  [
    "OutOfMemoryInit",
    75,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: Java heap space",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0. Line 4, column 9 to line 4, column 40 in OutOfMemoryInit",
      "1. Line 4, column 13 to line 4, column 40 in OutOfMemoryInit",
      "",
      "",
      "Reason:",
      "Java heap space",
      "0 states generated, 0 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 0.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "OutOfMemoryInitialStates",
    255,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Error: Out Of Memory. There are probably too many initial states.",
      "Error: Out Of Memory. There are probably too many initial states.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "OutOfMemoryNext",
    255,
    [
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: Java ran out of memory.  Running Java with a larger memory allocation",
      "pool (heap) may fix this.  But it won't help if some state has an enormous",
      "number of successor states, or if TLC must compute the value of a huge set.",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      "1 states generated, 1 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
    ],
  ],
  [
    "OutOfMemoryAssume",
    255,
    [
      "Starting... (_)",
      "Error: Java ran out of memory.  Running Java with a larger memory allocation",
      "pool (heap) may fix this.  But it won't help if some state has an enormous",
      "number of successor states, or if TLC must compute the value of a huge set.",
      "Finished in _ at (_)",
    ],
  ],
] as const;

describe("the CLI reports running out of memory like TLC under a -maxSetSize past V8's array limit, where tla-ts builds a function as eagerly as TLC", () => {
  it.each(OUT_OF_MEMORY_REPORTS)("reports %s", (name, code, lines) => {
    const result = runCli("out-of-memory", name, ["-maxSetSize", "134217729"]);
    expect(result.status).toBe(code);
    expect(getSteadyLines(result.stdout)).toEqual([...lines, ""]);
  });
});

describe("the CLI reports results like TLC", () => {
  it.each(TLC_REPORTS)("reports %s", (name, code, lines) => {
    const result = runCli("cli-output", name);
    expect(result.status).toBe(code);
    expect(getSteadyLines(result.stdout)).toEqual([...lines, ""]);
  });

  it.each([
    ["UnfingerprintedFairness", "0", 255, UNFINGERPRINTED_LIVE_SUBSCRIPT],
    ["UnfingerprintedLiveAction", "0", 255, UNFINGERPRINTED_LIVE_SUBSCRIPT],
    [
      "UnfingerprintedLiveAction",
      "5",
      75,
      [
        ...UNFINGERPRINTED_LIVE_SUBSCRIPT.slice(0, 15),
        "Error: TLC was unable to fingerprint.",
        "",
        "Fingerprint Stack Trace:",
        "0) line 7, col 20 to line 7, col 22 of module UnfingerprintedLiveAction",
        "",
        "Reason:",
        "Attempted to check equality of the set {1} with the value:",
        "0",
        "3 states generated, 3 distinct states found, 2 states left on queue.",
        "The depth of the complete state graph search is 2.",
        "Finished in _ at (_)",
      ],
    ],
  ])(
    "reports %s at fingerprint index %s, which orders the successors the replay of its failed liveness check compares",
    (name, index, code, lines) => {
      const result = runCli("cli-output", name, ["-fp", index]);
      expect(result.status).toBe(code);
      expect(getSteadyLines(result.stdout)).toEqual([...lines, ""]);
    },
  );

  it("reports the FingerprintException of the replay after a failed liveness check prints its call stack and trace", () => {
    const result = runCli("cli-output", "UnfingerprintedLiveReplay", [
      "-fp",
      "0",
      "-noGenerateSpecTE",
    ]);
    expect(result.status).toBe(75);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 2 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: The error occurred when TLC was evaluating the nested",
      "expressions at the following positions:",
      "0. Line 10, column 39 to line 10, column 42 in UnfingerprintedLiveReplay",
      "1. Line 9, column 9 to line 9, column 22 in UnfingerprintedLiveReplay",
      "2. Line 9, column 9 to line 9, column 16 in UnfingerprintedLiveReplay",
      "3. Line 9, column 15 to line 9, column 16 in UnfingerprintedLiveReplay",
      "4. Line 7, column 7 to line 7, column 209 in UnfingerprintedLiveReplay",
      "5. Line 7, column 37 to line 7, column 209 in UnfingerprintedLiveReplay",
      "6. Line 7, column 37 to line 7, column 190 in UnfingerprintedLiveReplay",
      "7. Line 7, column 37 to line 7, column 151 in UnfingerprintedLiveReplay",
      "8. Line 7, column 60 to line 7, column 151 in UnfingerprintedLiveReplay",
      "",
      "",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ": Attempted to check equality of the function <<>> with the value:",
      "{1}",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ a = [q |-> {1}, p |-> 2]",
      "/\\ b = {1, 2}",
      '/\\ c = "a"',
      "/\\ n = 0",
      "",
      "State 2: <A1 line 6, col 37 to line 6, col 99 of module UnfingerprintedLiveReplay>",
      "/\\ a = [q |-> {1}, p |-> 2]",
      "/\\ b = {1}",
      '/\\ c = "a"',
      "/\\ n = 1",
      "",
      "Error: TLC was unable to fingerprint.",
      "",
      "Fingerprint Stack Trace:",
      "0) line 8, col 96 to line 8, col 99 of module UnfingerprintedLiveReplay",
      "",
      "Reason:",
      "Attempted to check equality of the function <<>> with the value:",
      "{1}",
      "37 states generated, 7 distinct states found, 5 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "Finished in _ at (_)",
      "",
    ]);
  });

  it("reports a temporal property violation whose behavior a VIEW keeps it from rebuilding, where TLC reports no error", () => {
    const result = runCli("cli-output", "UnrecoveredViolation", ["-noGenerateSpecTE"]);
    expect(result.status).toBe(75);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: Failed to recover the next state from its fingerprint.",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ h = 0",
      "/\\ x = 0",
      "",
      "State 2: <Next line 8, col 12 to line 8, col 28 of module UnrecoveredViolation>",
      "/\\ h = 0",
      "/\\ x = 2",
      "",
      "6 states generated, 4 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 3 and the 95th percentile is 3).",
      "Finished in _ at (_)",
      "",
    ]);
  });

  it.each([
    [
      "SetBoundRecords",
      75,
      [
        "Starting... (_)",
        "Computing initial states...",
        "Error: Attempted to construct a set with too many elements (>100).",
        "While working on the initial state:",
        "x = [a: 1..11, b: 1..10]",
        "",
        "Error: TLC was unable to fingerprint.",
        "",
        "Fingerprint Stack Trace:",
        "0) line 4, col 13 to line 4, col 34 of module SetBoundRecords",
        "",
        "Reason:",
        "Attempted to construct a set with too many elements (>100).",
        "1 states generated, 0 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 1.",
        "Finished in _ at (_)",
      ],
    ],
    [
      "SetBoundFilter",
      75,
      [
        "Starting... (_)",
        "Computing initial states...",
        "Error: Attempted to construct a set with too many elements (>100).",
        "While working on the initial state:",
        "x = {r \\in [a: 1..11, b: 1..10] : <expression line 4, col 45 to line 4, col 48 of module SetBoundFilter> }",
        "",
        "Error: The error occurred when TLC was evaluating the nested",
        "expressions at the following positions:",
        "    The error call stack is empty.",
        "",
        "1 states generated, 0 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 1.",
        "Finished in _ at (_)",
      ],
    ],
    [
      "SetBoundSelection",
      0,
      [
        "Starting... (_)",
        "Computing initial states...",
        "Finished computing initial states: 1 distinct state generated at _.",
        "Model checking completed. No error has been found.",
        "  Estimates of the probability that TLC did not check all reachable states",
        "  because two distinct states had the same fingerprint:",
        "  calculated (optimistic):  val = 5.4E-20",
        "2 states generated, 1 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 1.",
        "The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).",
        "Finished in _ at (_)",
      ],
    ],
    [
      "SetBoundQuantifier",
      75,
      [
        "Starting... (_)",
        "Computing initial states...",
        "Error: Attempted to construct a set with too many elements (>100).",
        "Error: The error occurred when TLC was evaluating the nested",
        "expressions at the following positions:",
        "    The error call stack is empty.",
        "",
        "0 states generated, 0 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 0.",
        "Finished in _ at (_)",
      ],
    ],
    [
      "SetBoundUnion",
      75,
      // Deviation from TLC: it throws WrongInvocationException, where tla-ts prints the lazy form.
      [
        "Starting... (_)",
        "Computing initial states...",
        "Error: Attempted to construct a set with too many elements (>100).",
        "While working on the initial state:",
        "x = UNION({1..60, 61..120})",
        "",
        "Error: TLC was unable to fingerprint.",
        "",
        "Fingerprint Stack Trace:",
        "0) line 4, col 13 to line 4, col 34 of module SetBoundUnion",
        "",
        "Reason:",
        "Attempted to construct a set with too many elements (>100).",
        "1 states generated, 0 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 1.",
        "Finished in _ at (_)",
      ],
    ],
  ] as const)("stops %s at TLC's set bound as TLC does", (name, code, lines) => {
    const result = runCli("set-bound", name, ["-maxSetSize", "100"]);
    expect(result.status).toBe(code);
    expect(getSteadyLines(result.stdout)).toEqual([...lines, ""]);
  });

  it("names no temporal property when the counterexample a VIEW merges satisfies them all", () => {
    const result = runCli("cli-output", "ViewLasso");
    expect(result.status).toBe(13);
    expect(result.stdout).toContain("Error: Temporal properties were violated.\n");
  });

  it("lists an alias's evaluation error in every step with -difftrace, as TLC does", () => {
    const result = runCli("alias", "AliasErrors", ["-difftrace", "-noGenerateSpecTE"]);
    expect(result.status).toBe(12);
    const error = '/\\ _ALIASEvalError = "The second argument of \\\\div is 0."';
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: Invariant Inv is violated.",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ x = 0",
      "/\\ y = 0",
      error,
      "",
      "State 2: <Next line 5, col 9 to line 5, col 28 of module AliasErrors>",
      "/\\ y = 1",
      error,
      "",
      "State 3: <Next line 5, col 9 to line 5, col 28 of module AliasErrors>",
      "/\\ y = 2",
      error,
      "",
      "State 4: <Next line 5, col 9 to line 5, col 28 of module AliasErrors>",
      "/\\ x = 0",
      "/\\ y = 3",
      error,
      "",
      "4 states generated, 4 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 4.",
      "Finished in _ at (_)",
      "",
    ]);
  });

  it("diffs a step that the alias leaves as it is against the step before as it is with -difftrace, as TLC's StatePrinter does", () => {
    const result = runCli("alias", "PartialAlias", ["-difftrace", "-noGenerateSpecTE"]);
    const label = "<Next line 5, col 9 to line 5, col 28 of module PartialAlias>";
    expect([result.status, getSteadyLines(result.stdout).slice(4, 27)]).toEqual([
      12,
      [
        "Error: The behavior up to this point is:",
        "State 1: <Initial predicate>",
        "/\\ x = 0",
        "/\\ y = 100",
        "",
        `State 2: ${label}`,
        "/\\ x = 1",
        "/\\ y = 0",
        '/\\ _ALIASEvalError = "The second argument of \\\\div is 0."',
        "",
        `State 3: ${label}`,
        "/\\ x = 2",
        "",
        `State 4: ${label}`,
        "/\\ x = 3",
        "/\\ y = 100",
        "",
        `State 5: ${label}`,
        "/\\ x = 4",
        "",
        `State 6: ${label}`,
        "/\\ x = 5",
        "/\\ y = 0",
      ],
    ]);
  });

  it("prints the counterexample before it fails to rebuild the step back of a lasso under a VIEW like TLC", () => {
    const result = runCli("view", "Recover", ["-fp", "0"]);
    expect(result.status).toBe(1);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Progress(2) at _: 5 states generated, 3 distinct states found, 0 states left on queue.",
      "Checking temporal properties for the complete state space with 3 total distinct states at (_)",
      "Error: Temporal property Never was violated.",
      "",
      "Error: The following behavior constitutes a counter-example:",
      "",
      "State 1: <Initial predicate>",
      "/\\ x = 0",
      "/\\ y = 0",
      "",
      "State 2: <A line 6, col 6 to line 6, col 30 of module Recover>",
      "/\\ x = 1",
      "/\\ y = 0",
      "",
      "State 3: <B line 8, col 6 to line 8, col 30 of module Recover>",
      "/\\ x = 2",
      "/\\ y = 0",
      "",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a tlc2.tool.EvalException",
      ": Failed to recover the next state from its fingerprint.",
      "",
    ]);
  });

  it.each([
    ["", []],
    [" and coverage", ["-coverage", "1"]],
  ])(
    "reports its progress before it skips liveness with -lncheck off%s like TLC",
    (_title, args) => {
      const result = runCli("cli-output", "Lasso", ["-lncheck", "off", ...args]);
      expect(result.status).toBe(0);
      const lines = getSteadyLines(result.stdout);
      const start = lines.findIndex((line) => line.startsWith("Finished computing"));
      expect(lines.slice(start + 1, start + 3)).toEqual([
        "Progress(2) at _: 3 states generated, 2 distinct states found, 0 states left on queue.",
        "Model checking completed. No error has been found.",
      ]);
    },
  );

  it("checks liveness on the complete state graph with -lncheck final", () => {
    const [, code, lines] = TLC_REPORTS.find((report) => report[0] === "Lasso") ?? [];
    const result = runCli("cli-output", "Lasso", ["-lncheck", "final"]);
    expect(result.status).toBe(code);
    expect(getSteadyLines(result.stdout)).toEqual([...(lines ?? []), ""]);
  });

  it.each([
    "Continue",
    "DoInitFunctorInvariantContinue",
    "ContinueSuccessors",
    "ContinueAlias",
    "ContinueInitialPrint",
  ])("goes on past each violation in %s with -continue like TLC", (name) => {
    const result = runCli("tlc-continue", name, ["-continue"]);
    expect(result.status).toBe(12);
    expect(getSteadyLines(result.stdout)).toEqual(
      readFileSync(join(cli.fixtures, "tlc-continue", `${name}.out`), "utf8").split("\n"),
    );
  });

  it.each(["ContinueNextFailure", "ContinueNextFailureSuccessors"])(
    "reports the failure of the next-state relation in %s once with -continue, where TLC reports it twice",
    (name) => {
      const result = runCli("tlc-continue", name, ["-continue"]);
      expect(result.status).toBe(75);
      expect(getSteadyLines(result.stdout)).toEqual(
        readFileSync(join(cli.fixtures, "tlc-continue", `${name}.out`), "utf8").split("\n"),
      );
    },
  );

  it("reports the violations the replay of a failed invariant finds with -continue, where TLC also reports the failure twice", () => {
    const result = runCli("tlc-continue", "ContinueInvariantFailure", ["-continue"]);
    expect(result.status).toBe(76);
    expect(getSteadyLines(result.stdout)).toEqual(
      readFileSync(
        join(cli.fixtures, "tlc-continue", "ContinueInvariantFailure.out"),
        "utf8",
      ).split("\n"),
    );
  });

  it("rejects a spec whose file name differs from its module name like TLC", () => {
    const result = runCli("cli-module-name", "Renamed");
    const reason =
      "File name 'Renamed' does not match the name 'Other' of the top level module it contains.";
    expect(result.status).toBe(150);
    expect(getSteadyLines(result.stdout)).toEqual([
      "",
      "Fatal errors while parsing TLA+ spec in file Renamed",
      "",
      "Unknown location",
      "",
      reason,
      "*** Errors: 1",
      "",
      "Unknown location",
      "",
      reason,
      "",
      "",
      "",
      "Starting... (_)",
      "Error: Parsing or semantic analysis failed.",
      "Finished in _ at (_)",
      "",
    ]);
  });

  it("prints SANY's message for an extended module it cannot parse like TLC", () => {
    const result = runCli("cli-parse-error", "Root");
    expect(result.status).toBe(150);
    expect(result.stdout.replace(/\(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\)/g, "(DATE)")).toContain(
      [
        "***Parse Error***",
        'Encountered "]" at line 2, column 24 and token "|->" ',
        "",
        "Residual stack trace follows:",
        "ExtendableExpr starting at line 2, column 24.",
        "Expression starting at line 2, column 24.",
        "Field Value starting at line 2, column 18.",
        "Some [] Form starting at line 2, column 8.",
        "ExtendableExpr starting at line 2, column 8.",
        "",
        "",
        "Fatal errors while parsing TLA+ spec in file Root",
        "",
        "In module Base",
        "",
        "Could not parse module Base from file Base.tla",
        "*** Errors: 1",
        "",
        "In module Base",
        "",
        "Could not parse module Base from file Base.tla",
        "",
        "",
        "",
        "Starting... (DATE)",
        "Error: Parsing or semantic analysis failed.",
      ].join("\n"),
    );
  });

  it("rejects -lncheck without a strategy like TLC", () => {
    const result = runCli("cli-output", "Lasso", ["-lncheck"]);
    expect(result.status).toBe(1);
    expect(result.stdout.split("\n").slice(1)).toEqual([
      "Error: Error: expect a strategy such as final for -lncheck option.",
      "Usage: java tlc2.TLC [-help] [-option] inputfile",
      "",
    ]);
  });

  it("names a spec given by an absolute path by its file name, as TLC runs from its directory", () => {
    const directory = join(cli.fixtures, "cli-output");
    const result = cli.runCliWith("cli-output", [
      "-config",
      "Success.cfg",
      join(directory, "Missing.tla"),
    ]);
    expect(result.status).toBe(150);
    expect(result.stderr).toBe(
      `File does not exist: ${directory}/Missing.tla while looking in these directories: ${directory}, , classpath:/tla2sany/StandardModules, classpath:/\n`,
    );
    expect(result.stdout).toContain("\nFatal errors while parsing TLA+ spec in file Missing\n");
  });

  it("reports its version and runtime, then the files SANY parses, the modules it analyzes and the modules it lints", () => {
    const directory = join(cli.fixtures, "cli-output");
    const args = [
      "-Djava.io.tmpdir=/tmp",
      "-cp",
      "/lib/tla2tools.jar",
      "tlc2.TLC",
      "-workers",
      "2",
      "-seed",
      "7",
      "-fp",
      "0",
      "Success",
    ];
    const result = cli.runCliWith("cli-output", args);
    const lines = result.stdout.split("\n");
    expect(lines[0]).toMatch(/^TLC2 Version \d+\.\d+\.\d+ \(rev: tla-ts\)$/);
    expect(lines[1]).toMatch(
      /^Running breadth-first search Model-Checking with fp 0 and seed 7 with 2 workers on \d+ cores with \d+MB heap and 64MB offheap memory \[pid: \d+\] \(.+, Node\.js .+, MSBDiskFPSet, DiskStateQueue\)\.$/,
    );
    expect(lines[2]).toBe(`Parsing file ${realpathSync(join(directory, "Success.tla"))}`);
    const standardModules = ["Naturals", "_TLCTrace", "TLC", "TLCExt", "Sequences", "FiniteSets"];
    expect(lines.slice(3, 10)).toEqual(
      [...standardModules, "Integers"].map((name) =>
        expect.stringMatching(
          new RegExp(
            `^Parsing file ${realpathSync("/tmp")}/tlc-\\d+/${name}\\.tla \\(jar:file:/lib/tla2tools\\.jar!/tla2sany/StandardModules/${name}\\.tla\\)$`,
          ),
        ),
      ),
    );
    expect(lines.slice(10, 21)).toEqual([
      "Semantic processing of module Naturals",
      "Semantic processing of module Sequences",
      "Semantic processing of module FiniteSets",
      "Semantic processing of module TLC",
      "Semantic processing of module Integers",
      "Semantic processing of module TLCExt",
      "Semantic processing of module _TLCTrace",
      "Semantic processing of module Success",
      "Linting of module TLCExt",
      "Linting of module _TLCTrace",
      "Linting of module Success",
    ]);
    // Deviation from TLC: TLC names its copies of the standard modules at random, and tla-ts the same way each run.
    expect(cli.runCliWith("cli-output", args).stdout.split("\n")[3]).toBe(lines[3]);
    expect(
      cli
        .runCliWith("cli-output", [...args, "-noTE"])
        .stdout.split("\n")
        .slice(4, 7),
    ).toEqual([
      "Semantic processing of module Naturals",
      "Semantic processing of module Success",
      "Linting of module Success",
    ]);
  });

  it.each([
    ["Clash", "line 3, col 9 to line 3, col 13"],
    ["LetClash", "line 3, col 31 to line 3, col 35"],
    ["Exempt", undefined],
  ])("lints %s as SANY does", (name, location) => {
    const output = cli.runCliWith("sany-lint", ["-noTE", `${name}.tla`]).stdout;
    const warning =
      location === undefined
        ? ""
        : `${location} of module ${name}\n\nThe field name "phase" in the record constructor is identical to the existing definition or declaration\nnamed phase, located at line 2, col 10 to line 2, col 14 of module ${name}.\nThe field in the record will not take the value of the phase definition or declaration.\nIn TLA+, field names in records are strings, regardless of any similarly named declarations or definitions.\nTherefore, DOMAIN [phase |-> ...] = {"phase"} holds true.\n\n\n\n`;
    expect(output.slice(output.indexOf("Semantic processing"), output.indexOf("Starting..."))).toBe(
      `Semantic processing of module ${name}\nLinting of module ${name}\n${warning}`,
    );
  });

  it("reports the JVM's default offheap memory when it simulates or searches depth first", () => {
    expect(
      cli
        .runCliWith("cli-output", ["-simulate", "num=1", "-seed", "7", "Success"])
        .stdout.split("\n")[1],
    ).toMatch(
      /^Running Random Simulation with seed 7 with 1 worker on \d+ cores with \d+MB heap and 64MB offheap memory \[pid: \d+\] \(.+, Node\.js .+\)\.$/,
    );
    expect(
      cli
        .runCliWith("cli-output", ["-dfid", "3", "-fp", "0", "-seed", "0", "Success"])
        .stdout.split("\n")[1],
    ).toMatch(
      /^Running depth-first search Model-Checking with fp 0 and seed 0 with 1 worker on \d+ cores with \d+MB heap and 64MB offheap memory \[pid: \d+\] \(.+, Node\.js .+\)\.$/,
    );
  });

  it("simulates with the seed it draws without -seed and without -aril, as TLC does", () => {
    const stdout = cli.runCliWith("cli-output", [
      "-simulate",
      "num=1",
      "-aril",
      "5",
      "Success",
    ]).stdout;
    const seed = stdout.match(/^Running Random Simulation with seed (-?\d+) /m)?.[1];
    expect(stdout).toContain(`\nSimulation using seed ${seed} and aril 0\n`);
  });

  it("draws a polynomial and a seed for each spec it checks without -fp and -seed, as each TLC run does", () => {
    const banners = [
      ...cli.runCliWith("tlc-spec", ["*.tla"]).stdout.matchAll(/ with fp (\d+) and seed (-?\d+) /g),
    ];
    expect(banners).toHaveLength(5);
    expect(new Set(banners.map((banner) => banner[1])).size).toBeGreaterThan(1);
    expect(new Set(banners.map((banner) => banner[2])).size).toBe(5);
  });

  it.each(["UnfingerprintedConstraint", "UnfingerprintedImpliedAction"])(
    "prints TLC 1.7.4 coverage headings for %s",
    (name) => {
      const result = cli.runCliWith("cli-output", [
        "-Dtla-ts.tlc=1.7.4",
        "tlc2.TLC",
        "-workers",
        "1",
        "-seed",
        "0",
        "-fp",
        "0",
        "-coverage",
        "1",
        name,
      ]);
      const lines = getSteadyLines(result.stdout);
      expect(lines).toContain("The coverage statistics at _");
      expect(
        lines
          .filter((line) => line.startsWith("<"))
          .map((line) => line.slice(0, line.indexOf(">") + 1)),
      ).toEqual([
        `<Init line 5, col 1 to line 5, col 4 of module ${name}>`,
        `<Next line 6, col 1 to line 6, col 4 of module ${name}>`,
      ]);
    },
  );

  it("reports the coverage of a simulation, again with its last progress, and of a depth-first search", () => {
    const getCoverage = (args: string[]) => {
      const lines = getSteadyLines(cli.runCliWith("cli-output", [...args, "Coverage"]).stdout);
      const start = lines.findIndex((line) => line.startsWith("The coverage statistics"));
      return lines.slice(
        start,
        lines.findIndex((line, index) => index > start && line.includes("states generated")),
      );
    };
    const heading =
      "The coverage statistics at _ (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).";
    const simulation = [
      heading,
      "<x line 3, col 10 to line 3, col 10 of module Coverage>: 0",
      "<Init line 4, col 1 to line 4, col 4 of module Coverage>: 2:2",
      "  line 4, col 9 to line 4, col 20 of module Coverage: 2",
      "  |line 4, col 15 to line 4, col 20 of module Coverage: 1:3",
      "<A line 5, col 1 to line 5, col 1 of module Coverage>: 6:6",
      "  line 5, col 6 to line 5, col 10 of module Coverage: 6",
      "  |line 5, col 6 to line 5, col 6 of module Coverage: 8",
      "  line 5, col 15 to line 5, col 24 of module Coverage: 6",
      "<B line 6, col 1 to line 6, col 1 of module Coverage>: 6:6",
      "  line 6, col 6 to line 6, col 24 of module Coverage: 6",
      "<Inv line 8, col 1 to line 8, col 3 of module Coverage>",
      "  line 8, col 8 to line 8, col 13 of module Coverage: 14",
      "End of statistics.",
    ];
    expect(
      getCoverage(["-simulate", "num=3", "-depth", "4", "-seed", "4", "-coverage", "1"]),
    ).toEqual([...simulation, ...simulation]);
    expect(getCoverage(["-dfid", "3", "-coverage", "1"])).toEqual([
      heading,
      "<x line 3, col 10 to line 3, col 10 of module Coverage>: 0",
      "<Init line 4, col 1 to line 4, col 4 of module Coverage>: 2:2",
      "  line 4, col 9 to line 4, col 20 of module Coverage: 2",
      "  |line 4, col 15 to line 4, col 20 of module Coverage: 1:3",
      "<A line 5, col 1 to line 5, col 1 of module Coverage>: 0:5",
      "  line 5, col 6 to line 5, col 24 of module Coverage: 5",
      "<B line 6, col 1 to line 6, col 1 of module Coverage>: 0:3",
      "  line 6, col 6 to line 6, col 10 of module Coverage: 3",
      "  |line 6, col 6 to line 6, col 6 of module Coverage: 5",
      "  line 6, col 15 to line 6, col 24 of module Coverage: 3",
      "<Inv line 8, col 1 to line 8, col 3 of module Coverage>",
      "  line 8, col 8 to line 8, col 13 of module Coverage: 4",
      "End of statistics.",
    ]);
  });

  it.each([
    { mode: "without coverage", args: [], coverage: [] },
    {
      mode: "with -coverage 1",
      args: ["-coverage", "1"],
      coverage: [
        "The coverage statistics at _ (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).",
        "<x line 3, col 10 to line 3, col 10 of module OutOfMemoryFunctionSet>: 0",
        "<Init line 4, col 1 to line 4, col 4 of module OutOfMemoryFunctionSet>: 0:0",
        "  line 4, col 9 to line 4, col 52 of module OutOfMemoryFunctionSet: 2",
        "<Next line 5, col 1 to line 5, col 4 of module OutOfMemoryFunctionSet>: 0:0",
        "  line 5, col 9 to line 5, col 19 of module OutOfMemoryFunctionSet: 0",
        "End of statistics.",
      ],
    },
  ])(
    "reports running out of memory where it enumerates a set of functions past V8's array limit $mode, as TLC's SetOfFcnsValue#elements does",
    (row) => {
      const result = runCli("out-of-memory", "OutOfMemoryFunctionSet", row.args);
      expect(result.status).toBe(75);
      expect(getSteadyLines(result.stdout)).toEqual([
        "Starting... (_)",
        "Computing initial states...",
        "Error: Java heap space",
        "Error: TLC was unable to fingerprint.",
        "",
        "Fingerprint Stack Trace:",
        "0. Line 4, column 9 to line 4, column 52 in OutOfMemoryFunctionSet",
        "1. Line 4, column 22 to line 4, column 44 in OutOfMemoryFunctionSet",
        "",
        "",
        "Reason:",
        "Java heap space",
        ...row.coverage,
        "0 states generated, 0 distinct states found, 0 states left on queue.",
        "The depth of the complete state graph search is 0.",
        "Finished in _ at (_)",
        "",
      ]);
    },
  );

  it.each([
    ["[v \\in [{w \\in UNION {1..2} : PrintT(w)} -> {x}] |-> x] # [v \\in {1} |-> x]", "111211112"],
    ["<<x>> # [v \\in [{w \\in UNION {1..2} : PrintT(w)} -> {x}] |-> x]", "11211121121112"],
    ["PrintT([{w \\in UNION {1..2} : PrintT(w)} -> {x}] \\X {x})", "11112"],
    ["PrintT([a : [{w \\in UNION {1..2} : PrintT(w)} -> {x}]])", "11112"],
    ["PrintT([{x} -> [{w \\in UNION {1..2} : PrintT(w)} -> {x}]])", "11112"],
    [
      "(SUBSET SUBSET {w \\in UNION {1..2} : PrintT(w)}) \\subseteq (SUBSET SUBSET {w \\in UNION {1..2} : PrintT(w)})",
      "1122",
    ],
    ["\\A q \\in SUBSET ({w \\in UNION {1..2} : PrintT(w)} \\cup {3}) : TRUE", "12"],
    ["(CHOOSE q \\in SUBSET [{w \\in UNION {1..2} : PrintT(w)} -> {x}] : TRUE) = {}", "1112"],
    ["(SUBSET [{w \\in UNION {1..2} : PrintT(w)} -> {x}]) \\subseteq {{}}", "1112"],
    ["PrintT(SUBSET [{w \\in UNION {1..2} : PrintT(w)} -> {x}])", "111112"],
    ["PrintT((SUBSET [{w \\in UNION {1..2} : PrintT(w)} -> {x}]) \\X {x})", "11112"],
    ["PrintT([q \\in SUBSET [{w \\in UNION {1..2} : PrintT(w)} -> {x}] |-> x])", "11112"],
    [
      "PrintT([q \\in SUBSET [{w \\in UNION {1..2} : PrintT(w)} -> {x}], r \\in {x} |-> x])",
      "11112",
    ],
  ])("prints the same with and without -coverage in %s, like TLC", (predicate, expected) => {
    const directory = mkdtempSync(join(tmpdir(), "cli-coverage-prints-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC\nVARIABLE x\nInit == x = 0 /\\ ${predicate}\nNext == x' = x\n====\n`,
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\n");
    const getPrints = (args: string[]) =>
      cli
        .runCliWith(directory, ["M.tla", "-noGenerateSpecTE", ...args])
        .stdout.split("\n")
        .filter((line) => line === "1" || line === "2")
        .join("");
    expect([getPrints([]), getPrints(["-coverage", "1"])]).toEqual([expected, expected]);
  });

  it.each([
    { mode: "without coverage", args: [], coverage: [] },
    {
      mode: "with -coverage 1",
      args: ["-coverage", "1"],
      coverage: [
        "The coverage statistics at _ (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).",
        "<v line 3, col 10 to line 3, col 10 of module M>: 2",
        "<Init line 4, col 1 to line 4, col 4 of module M>: 3:3",
        "  line 4, col 9 to line 4, col 35 of module M: 3",
        "<Next line 5, col 1 to line 5, col 4 of module M>: 3:7",
        "  line 5, col 9 to line 5, col 22 of module M: 6",
        "  line 5, col 27 to line 5, col 49 of module M: 6",
        "  |line 5, col 32 to line 5, col 49 of module M: 7",
        "<Inv line 6, col 1 to line 6, col 3 of module M>",
        "  line 6, col 8 to line 6, col 15 of module M: 4",
        "End of statistics.",
      ],
    },
  ])("ends a trace at the first state it can't print $mode, as TLC does", (row) => {
    const directory = mkdtempSync(join(tmpdir(), "cli-unprintable-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----
EXTENDS Integers, TLC
VARIABLE v
Init == v = <<[{1, "a"} -> {}], 1>>
Next == PrintT("next") /\\ v' = <<v[1], v[2] + 1>>
Inv == v[2] < 4
====
`,
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const result = cli.runCliWith(directory, [
      "M.tla",
      "-noGenerateSpecTE",
      "-fp",
      "0",
      ...row.args,
    ]);
    const lines = getSteadyLines(result.stdout);
    expect(result.status).toBe(12);
    expect(lines.slice(lines.indexOf("Error: Invariant Inv is violated."), -2)).toEqual([
      "Error: Invariant Inv is violated.",
      '"next"',
      "Error: The behavior up to this point is:",
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      ': Attempted to compare string "a" with non-string:',
      "1",
      '"next"',
      '"next"',
      '"next"',
      ...row.coverage,
      "4 states generated, 4 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 4.",
    ]);
  });

  it.each([
    {
      alias: "that shows its value",
      fields: "v |-> v, w |-> w",
      trace: [
        "State 1: <Initial predicate>",
        "/\\ v = 1",
        "/\\ w = 0",
        "",
        "Error: TLC threw an unexpected exception.",
        "This was probably caused by an error in the spec or model.",
        "See the User Output or TLC Console for clues to what happened.",
        "The exception was a java.lang.RuntimeException",
        ': Attempted to compare string "a" with non-string:',
        "1",
      ],
    },
    {
      alias: "that leaves its value out, where TLC ends the trace",
      fields: "v |-> v",
      trace: [
        "State 1: <Initial predicate>",
        "v = 1",
        "",
        "State 2: <Next line 5, col 9 to line 5, col 82 of module M>",
        "v = 2",
        "",
        "State 3: <Next line 5, col 9 to line 5, col 82 of module M>",
        "v = 3",
        "",
      ],
    },
  ])("reports a violation after a state it can't print, with an ALIAS $alias", (row) => {
    const directory = mkdtempSync(join(tmpdir(), "cli-unprintable-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----
EXTENDS Integers, TLC
VARIABLES v, w
Init == v = 1 /\\ w = 0
Next == PrintT("next") /\\ v' = v + 1 /\\ w' = IF v = 1 THEN [{1, "a"} -> {}] ELSE 0
Inv == v < 3
Shown == [${row.fields}]
====
`,
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Shown\n");
    const result = cli.runCliWith(directory, ["M.tla", "-noGenerateSpecTE"]);
    const lines = getSteadyLines(result.stdout).filter((line) => line !== '"next"');
    expect(result.status).toBe(12);
    expect(lines.slice(lines.indexOf("Error: Invariant Inv is violated."), -2)).toEqual([
      "Error: Invariant Inv is violated.",
      "Error: The behavior up to this point is:",
      ...row.trace,
      "3 states generated, 3 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 3.",
    ]);
  });

  it.each([
    [
      '(SUBSET ({1} \\cup {2})) \\subseteq (SUBSET {"a"})',
      [
        "0. Line 4, column 9 to line 4, column 65 in M",
        "1. Line 4, column 9 to line 4, column 13 in M",
        "2. Line 4, column 18 to line 4, column 65 in M",
        "3. Line 4, column 19 to line 4, column 39 in M",
        "4. Line 4, column 27 to line 4, column 38 in M",
        "5. Line 4, column 60 to line 4, column 64 in M",
      ],
    ],
    [
      '(SUBSET SUBSET (1..2)) \\subseteq (SUBSET SUBSET {"a"})',
      [
        "0. Line 4, column 9 to line 4, column 71 in M",
        "1. Line 4, column 9 to line 4, column 13 in M",
        "2. Line 4, column 18 to line 4, column 71 in M",
        "3. Line 4, column 19 to line 4, column 38 in M",
        "4. Line 4, column 26 to line 4, column 38 in M",
        "5. Line 4, column 66 to line 4, column 70 in M",
      ],
    ],
  ])("lists each SUBSET of %s in the Fingerprint Stack Trace, like TLC", (predicate, expected) => {
    const directory = mkdtempSync(join(tmpdir(), "cli-power-set-frames-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC\nVARIABLE x\nInit == x = 0 /\\ ${predicate}\nNext == x' = x\n====\n`,
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\n");
    const getFrames = (args: string[]) =>
      cli
        .runCliWith(directory, ["M.tla", "-noGenerateSpecTE", ...args])
        .stdout.split("\n")
        .filter((line) => /^\d+\. Line/.test(line));
    expect([getFrames([]), getFrames(["-coverage", "1"])]).toEqual([expected, expected]);
  });

  it("reports the same Fingerprint Stack Trace with and without -coverage when a function set's domain doesn't compare, like TLC", () => {
    const directory = mkdtempSync(join(tmpdir(), "cli-coverage-frames-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 2 /\\ [((SUBSET {x}) \\cup [{1} -> {x}]) -> {1, 2}] # {}\nNext == x' = x\n====\n",
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\n");
    const getFrames = (args: string[]) =>
      cli
        .runCliWith(directory, ["M.tla", "-noGenerateSpecTE", ...args])
        .stdout.split("\n")
        .filter((line) => /^\d+\. Line/.test(line));
    const expected = [
      "0. Line 4, column 9 to line 4, column 66 in M",
      "1. Line 4, column 9 to line 4, column 13 in M",
      "2. Line 4, column 18 to line 4, column 66 in M",
      "3. Line 4, column 18 to line 4, column 61 in M",
    ];
    expect([getFrames([]), getFrames(["-coverage", "1"])]).toEqual([expected, expected]);
  });

  it("writes the output of Print and PrintT to -userFile, also while it rebuilds the trace, like TLC", () => {
    const run = runCliWithUserFile("cli-output", ["UserFile.tla"]);
    expect(run.result.status).toBe(12);
    expect(run.result.stdout.split("\n").filter((line) => line.startsWith("<<"))).toEqual([]);
    expect(run.written).toBe(
      [
        '<<"init", 0>>',
        '<<"next", 0>>  TRUE',
        '<<"next", 1>>  TRUE',
        '<<"init", 0>>',
        '<<"next", 0>>  TRUE',
        '<<"next", 1>>  TRUE',
        '<<"init", 0>>',
        '<<"next", 0>>  TRUE',
        '<<"next", 1>>  TRUE',
        "",
      ].join("\n"),
    );
  });

  it("writes the counts of the _POSSIBLE predicates to -userFile like TLC", () => {
    const run = runCliWithUserFile("cli-output", ["UserFilePossible.tla"]);
    expect(run.result.status).toBe(10);
    expect(run.result.stdout).not.toContain("[Seen |-> 1, Unseen |-> 0]");
    expect(run.written).toBe("[Seen |-> 1, Unseen |-> 0]\n");
  });

  it("writes the value of PrintT and the counts of the _POSSIBLE predicates to -userFile on one line, and that of Print pretty-printed, like TLC", () => {
    const run = runCliWithUserFile("cli-output", ["UserFileLong.tla"]);
    expect(run.result.status).toBe(10);
    expect(run.written).toBe(
      [
        "<<100000, 200000, 300000, 400000, 500000, 600000, 700000, 800000, 900000, 1000000, 1100000, 1200000>>",
        "<< 100000,",
        "   200000,",
        "   300000,",
        "   400000,",
        "   500000,",
        "   600000,",
        "   700000,",
        "   800000,",
        "   900000,",
        "   1000000,",
        "   1100000,",
        "   1200000 >>  TRUE",
        "[ReachesTheFirstLongState |-> 1, ReachesTheSecondLongState |-> 1, ReachesTheThirdLongStateNever |-> 0, AlsoNeverReachedWithLongName |-> 0]",
        "",
      ].join("\n"),
    );
  });
});

describe("the CLI finishes a check whose output nobody reads, as TLC does", () => {
  const getRun = (directory: string, args: string[], closed: "stdout" | "stderr") => {
    const child = spawn(process.execPath, [DIST_CLI, ...args], {
      cwd: join(cli.fixtures, directory),
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk;
      });
    child[closed].destroy();
    return new Promise<{ status: number | null; output: string }>((resolve) => {
      child.on("close", (status) => resolve({ status, output }));
    });
  };

  it("keeps the exit code of a TLA+ check and reports no crash", async () => {
    expect(await getRun("counter", ["Counter.tla"], "stdout")).toEqual({ status: 11, output: "" });
  });

  it("writes the XML of a module to no reader without an error", async () => {
    expect(
      await getRun("counter", ["tla2sany.xml.XMLExporter", "-o", "Counter.tla"], "stdout"),
    ).toEqual({ status: 0, output: "" });
  });

  it("keeps the exit code of a TypeScript check that runs on a worker", async () => {
    const directory = join(cli.fixtures, "unread");
    mkdirSync(directory);
    writeFileSync(
      join(directory, "count.ts"),
      "let count = 0;\nexport const add = () => {\n  if (count < 3) count++;\n};\nexport const checkCount = () => count < 2;\n",
    );
    expect(await getRun("unread", ["count.ts"], "stdout")).toEqual({ status: 12, output: "" });
  });

  it("prints the output when only the error stream is closed", async () => {
    const run = await getRun("counter", ["Counter.tla"], "stderr");
    expect(run.status).toBe(11);
    expect(run.output).toContain("Error: Deadlock reached.");
  });
});

describe("the CLI prints the start of a search that never ends as TLC does", () => {
  const getRun = (
    next: string,
    stopPattern: RegExp | undefined,
    variables = "x",
    init = "x = 0",
  ) => {
    const directory = mkdtempSync(join(tmpdir(), "endless-"));
    writeFileSync(
      join(directory, "Endless.tla"),
      `---- MODULE Endless ----\nEXTENDS Naturals\nVARIABLES ${variables}\nInit == ${init}\nNext == ${next}\n====\n`,
    );
    writeFileSync(join(directory, "Endless.cfg"), "INIT Init\nNEXT Next\n");
    const child = spawn(process.execPath, [DIST_CLI, "-noGenerateSpecTE", "Endless.tla"], {
      cwd: directory,
    });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (stopPattern?.test(stdout)) child.kill();
    });
    return new Promise<{ status: number | null; signal: string | null; stdout: string }>(
      (resolve) => {
        child.on("close", (status, signal) => {
          rmSync(directory, { recursive: true });
          resolve({ status, signal, stdout });
        });
      },
    );
  };

  it("prints the start before the run stops", async () => {
    const started = /\nStarting\.\.\. \(.*\)\nComputing initial states\.\.\.\n/;
    const result = await getRun("x' = x + 1", started);
    expect(result.signal).toBe("SIGTERM");
    expect(result.stdout).toContain("Semantic processing of module Endless\n");
    expect(result.stdout).toMatch(started);
  });

  it("prints the initial states and the progress of a long search on the typed tier", async () => {
    const progress =
      /\nProgress\(\d+\) at \S+ \S+: [\d,]+ states generated \([\d,]+ s\/min\), [\d,]+ distinct states found \([\d,]+ ds\/min\), [\d,]+ states left on queue\.\n/;
    const result = await getRun(
      [
        "\\/ x' = (x + 1) % 3000 /\\ UNCHANGED <<y, z>>",
        "\\/ y' = (y + 1) % 3000 /\\ UNCHANGED <<x, z>>",
        "\\/ z' = (z + 1) % 3000 /\\ UNCHANGED <<x, y>>",
      ].join("\n        "),
      progress,
      "x, y, z",
      "x = 0 /\\ y = 0 /\\ z = 0",
    );
    expect(result.signal).toBe("SIGTERM");
    expect(result.stdout).toMatch(
      /\nFinished computing initial states: 1 distinct state generated at \S+ \S+\.\n/,
    );
    expect(result.stdout).toMatch(progress);
  });

  it("prints the end of a search that ends", async () => {
    const result = await getRun("x < 3 /\\ x' = x + 1", undefined);
    expect(result.status).toBe(11);
    expect(result.stdout).toContain("Error: Deadlock reached.");
  });
});

describe("the CLI answers PickSuccessor from standard input like TLC", () => {
  const getPickLines = (output: string) => {
    const lines = output.split("\n");
    return lines.slice(
      lines.findIndex((line) => line.startsWith("Finished computing initial states")) + 1,
      lines.findIndex((line) => /^(Model checking completed|Progress:)/.test(line)),
    );
  };
  const ask = (length: number, line: number) =>
    `Extend behavior of length ${length} with a "Next" step [<Action line ${line}, col 12 to line ${line}, col 45 of module PickAsk>]? (Yes/no/explored/states/diff):`;
  const getCoverageLines = (output: string) => {
    const lines = output.split("\n");
    return lines.slice(
      lines.findIndex((line) => line.startsWith("The coverage statistics")) + 1,
      lines.indexOf("End of statistics."),
    );
  };
  const askExplored = (length: number, line: number) =>
    `Extend behavior of length ${length} with a "Next" step [<Action line ${line}, col 12 to line ${line}, col 41 of module PickExplored>]? (Yes/no/explored/states/diff):`;

  it("shows the states or their difference and asks again until an answer extends the behavior or not", () => {
    const result = cli.runCliWith("tlc-ext", ["PickAsk.tla"], "s\nd\nzz\nN\ny\n \nno\nYes\n\n");
    expect(result.status).toBe(0);
    expect(getPickLines(result.stdout)).toEqual([
      ask(1, 8),
      "/\\ x = 0",
      "/\\ y = 0",
      "~>",
      "/\\ x = 1",
      "/\\ y = 0",
      ask(1, 8),
      "/\\ x = 1",
      "",
      ask(1, 8),
      ask(1, 8),
      ask(1, 8),
      ask(1, 9),
      ask(2, 8),
      ask(2, 9),
      ask(3, 8),
    ]);
  });

  it("prints its questions and states to the console, not to -userFile, and none of them with -suppressMessages 20000, as TLC's MP#printMessage does", () => {
    const answers = `s\n${"y\n".repeat(6)}`;
    const run = runCliWithUserFile("tlc-ext", ["PickAsk.tla"], answers);
    expect(run.result.status).toBe(0);
    expect(getPickLines(run.result.stdout)).toEqual([
      ask(1, 8),
      "/\\ x = 0",
      "/\\ y = 0",
      "~>",
      "/\\ x = 1",
      "/\\ y = 0",
      ask(1, 8),
      ask(1, 9),
      ask(2, 8),
      ask(2, 9),
      ask(3, 9),
    ]);
    expect(run.written).toBe("");
    const suppressed = cli.runCliWith(
      "tlc-ext",
      ["PickAsk.tla", "-suppressMessages", "20000"],
      answers,
    );
    expect(suppressed.status).toBe(0);
    expect(getPickLines(suppressed.stdout)).toEqual([]);
  });

  it('prints the prompt of TLCSet("pause") to the console, not to -userFile, like TLC', () => {
    const run = runCliWithUserFile("tlc-ext", ["Pause.tla"], "\n");
    expect(run.result.status).toBe(0);
    expect(getPickLines(run.result.stdout)).toEqual(["Press enter to resume model checking."]);
    expect(run.written).toBe('<<"next", 0>>\n<<"next", 1>>\n<<"next", 2>>\n');
  });

  it("marks a successor explored, which TLC neither checks nor asks about again", () => {
    const result = cli.runCliWith("tlc-ext", ["PickExplored.tla"], "y\ny\ne\n");
    expect(result.status).toBe(0);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      askExplored(1, 10),
      askExplored(1, 11),
      askExplored(2, 11),
      "Progress(2) at _: 5 states generated, 4 distinct states found, 0 states left on queue.",
      "Checking temporal properties for the complete state space with 4 total distinct states at (_)",
      "Finished checking temporal properties in _ at _",
      "Model checking completed. No error has been found.",
      "  Estimates of the probability that TLC did not check all reachable states",
      "  because two distinct states had the same fingerprint:",
      "  calculated (optimistic):  val = 2.2E-19",
      "5 states generated, 4 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 2 and the 95th percentile is 2).",
      "Finished in _ at (_)",
      "",
    ]);
  });

  describe("an ALIAS that asks as it prints the trace of a violation", () => {
    const getBehaviorLines = (args: string[]) => {
      const result = cli.runCliWith("tlc-ext", ["PickAlias.tla", ...args], "y\n".repeat(8));
      expect(result.status).toBe(12);
      const lines = result.stdout.split("\n");
      return lines
        .slice(
          lines.indexOf("Error: The behavior up to this point is:") + 1,
          lines.findIndex((line) =>
            /^(\d+ states generated|The number of states generated)/.test(line),
          ),
        )
        .filter((line) => line !== "");
    };
    const askTraced = (length: number) =>
      `Extend behavior of length ${length} with a "Next" step [<Action line 7, col 9 to line 7, col 18 of module PickAlias>]? (Yes/no/explored/states/diff):`;
    const getState = (position: number, initial = "Initial predicate") => [
      `State ${position}: <${position === 1 ? initial : "Next line 7, col 9 to line 7, col 18 of module PickAlias"}>`,
      `/\\ x = ${position - 1}`,
      "/\\ picked = TRUE",
    ];

    it("asks nothing and evaluates no guard, as TLC has seen every state of the trace", () => {
      expect(getBehaviorLines([])).toEqual([1, 2, 3].flatMap((position) => getState(position)));
    });

    it("asks about a violating state that a constraint excludes, which TLC doesn't store, but not to extend it with itself, which crashes TLC", () => {
      expect(getBehaviorLines(["-config", "PickAliasExcluded.cfg"])).toEqual([
        ...getState(1),
        '<<"guard", 1, 2>>',
        askTraced(2),
        ...getState(2),
        '<<"guard", 2, 2>>',
        ...getState(3),
        '<<"guard", 1, 2>>',
        askTraced(2),
        '<<"guard", 2, 2>>',
      ]);
    });

    it("asks about every step of a simulation, which remembers no state", () => {
      expect(getBehaviorLines(["-simulate", "num=1", "-depth", "5"])).toEqual([
        '<<"guard", 0, 1>>',
        askTraced(1),
        ...getState(1, "Init line 5, col 9 to line 5, col 13 of module PickAlias"),
        '<<"guard", 1, 2>>',
        askTraced(2),
        ...getState(2),
        '<<"guard", 2, 2>>',
        askTraced(3),
        ...getState(3),
      ]);
    });
  });

  it("asks nothing after an invariant violation, as TLC has seen the successor that violates it", () => {
    const result = cli.runCliWith("tlc-ext", ["PickExplored.tla"], "y\ny\ny\ny\n");
    expect(result.status).toBe(12);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Implied-temporal checking--satisfiability problem has 1 branches.",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      askExplored(1, 10),
      askExplored(1, 11),
      askExplored(2, 11),
      "Error: Invariant Unmarked is violated.",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ x = 0",
      "/\\ y = 0",
      "",
      "State 2: <Next line 10, col 12 to line 10, col 41 of module PickExplored>",
      "/\\ x = 1",
      "/\\ y = 0",
      "",
      "State 3: <Next line 11, col 12 to line 11, col 41 of module PickExplored>",
      "/\\ x = 1",
      "/\\ y = 1",
      "",
      "4 states generated, 4 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 3.",
      "Finished in _ at (_)",
      "Trace exploration spec path: ./PickExplored_TTrace__.tla",
      "",
    ]);
  });

  it.each([
    ["PickExploredPlain", "temporal properties for the complete state space with 3"],
    ["PickExploredBoth", "2 branches of temporal properties for the complete state space with 7"],
  ])(
    "counts the states of each branch's graph for the temporal check of %s like TLC",
    (config, checking) => {
      const result = cli.runCliWith(
        "tlc-ext",
        ["PickExplored.tla", "-config", `${config}.cfg`],
        "y\ny\ne\n",
      );
      expect(result.status).toBe(0);
      expect(getSteadyLines(result.stdout)).toEqual(
        expect.arrayContaining([
          `Checking ${checking} total distinct states at (_)`,
          "5 states generated, 4 distinct states found, 0 states left on queue.",
        ]),
      );
    },
  );

  it("counts the successors TLC generates again to find the action of a step in the coverage", () => {
    const result = cli.runCliWith(
      "tlc-ext",
      ["PickAsk.tla", "-coverage", "1", "-fp", "0"],
      "y\n".repeat(7),
    );
    expect(result.status).toBe(0);
    expect(getCoverageLines(result.stdout)).toEqual([
      "<x line 4, col 11 to line 4, col 11 of module PickAsk>: 3",
      "<y line 4, col 14 to line 4, col 14 of module PickAsk>: 2",
      "<Init line 6, col 1 to line 6, col 4 of module PickAsk>: 1:1",
      "  line 6, col 9 to line 6, col 22 of module PickAsk: 1",
      "<Next line 8, col 1 to line 8, col 4 of module PickAsk (8 12 8 45)>: 2:8",
      "  line 8, col 12 to line 8, col 16 of module PickAsk: 8",
      "  |line 8, col 12 to line 8, col 12 of module PickAsk: 11",
      "  line 8, col 21 to line 8, col 30 of module PickAsk: 8",
      "  line 8, col 35 to line 8, col 45 of module PickAsk: 8",
      "<Next line 8, col 1 to line 8, col 4 of module PickAsk (9 12 9 45)>: 3:6",
      "  line 9, col 12 to line 9, col 16 of module PickAsk: 6",
      "  |line 9, col 12 to line 9, col 12 of module PickAsk: 9",
      "  line 9, col 21 to line 9, col 30 of module PickAsk: 6",
      "  line 9, col 35 to line 9, col 45 of module PickAsk: 6",
      "<Ask line 11, col 1 to line 11, col 3 of module PickAsk>: 7:7",
      "  line 11, col 8 to line 11, col 27 of module PickAsk: 7",
      "  |line 11, col 22 to line 11, col 26 of module PickAsk: 5",
    ]);
  });

  it("estimates fewer distinct values of a variable where two of their fingerprints share a register, as TLC does", () => {
    const result = cli.runCliWith(
      "tlc-ext",
      ["PickAsk.tla", "-coverage", "1", "-fp", "39"],
      "y\n".repeat(7),
    );
    expect(getCoverageLines(result.stdout).slice(0, 2)).toEqual([
      "<x line 4, col 11 to line 4, col 11 of module PickAsk>: 2",
      "<y line 4, col 14 to line 4, col 14 of module PickAsk>: 1",
    ]);
  });

  it("counts the successors the behavior graph generates again in the coverage, also after a violation", () => {
    const result = cli.runCliWith(
      "tlc-ext",
      ["PickExplored.tla", "-coverage", "1", "-fp", "0"],
      "y\ny\ny\n",
    );
    expect(result.status).toBe(12);
    expect(getCoverageLines(result.stdout)).toEqual([
      "<x line 4, col 11 to line 4, col 11 of module PickExplored>: 2",
      "<y line 4, col 14 to line 4, col 14 of module PickExplored>: 2",
      "<Init line 8, col 1 to line 8, col 4 of module PickExplored>: 3:3",
      "  line 8, col 9 to line 8, col 22 of module PickExplored: 3",
      "<Next line 10, col 1 to line 10, col 4 of module PickExplored (10 12 10 41)>: 1:5",
      "  line 10, col 12 to line 10, col 16 of module PickExplored: 15",
      "  |line 10, col 12 to line 10, col 12 of module PickExplored: 10",
      "  line 10, col 21 to line 10, col 26 of module PickExplored: 5",
      "  line 10, col 31 to line 10, col 41 of module PickExplored: 5",
      "<Next line 10, col 1 to line 10, col 4 of module PickExplored (11 12 11 41)>: 2:7",
      "  line 11, col 12 to line 11, col 16 of module PickExplored: 13",
      "  |line 11, col 12 to line 11, col 12 of module PickExplored: 7",
      "  line 11, col 21 to line 11, col 26 of module PickExplored: 6",
      "  line 11, col 31 to line 11, col 41 of module PickExplored: 6",
      "<Unmarked line 17, col 1 to line 17, col 8 of module PickExplored>",
      "  line 17, col 13 to line 17, col 21 of module PickExplored: 4",
      "<Ask line 15, col 1 to line 15, col 3 of module PickExplored>: 4:4",
      "  line 15, col 8 to line 15, col 27 of module PickExplored: 4",
      "  |line 15, col 22 to line 15, col 26 of module PickExplored: 3",
    ]);
  });

  it("tells a simulation it can't mark a state explored and asks again", () => {
    const lines = getPickLines(
      cli.runCliWith(
        "tlc-ext",
        ["-simulate", "num=1", "-seed", "1", "-depth", "2", "PickAsk.tla"],
        "e\ny\nn\n",
      ).stdout,
    );
    expect(lines).toEqual([
      ask(1, 9),
      "Marking a state explored is unsupported by the current TLC mode. Is TLC running in simulation mode?",
      ask(1, 9),
      ask(2, 8),
    ]);
  });

  it("evaluates the guard of a partial successor in a simulation, which remembers no states", () => {
    const lines = getPickLines(
      cli.runCliWith("tlc-ext", [
        "-simulate",
        "num=1",
        "-seed",
        "1",
        "-depth",
        "3",
        "PickGuard.tla",
      ]).stdout,
    );
    expect(lines).toEqual(['"guard"', '"guard"', '"guard"']);
  });
});

describe("the CLI checks an invariant of -inv in a module of its own like TLC", () => {
  const runInvariants = (name: string, args: string[]) =>
    cli.runCliWith("runtime-invariants", [`${name}.tla`, "-noGenerateSpecTE", ...args]);

  it("leaves the invariant out of the coverage statistics", () => {
    const result = runInvariants("InvParameterizedTest", [
      "-coverage",
      "1",
      "-inv",
      "~(small = 3 /\\ big = 0)",
    ]);
    expect(result.status).toBe(12);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      "Error: Invariant __DebuggerExpr__ is violated.",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "/\\ big = 0",
      "/\\ small = 0",
      "",
      "State 2: <FillSmall line 12, col 14 to line 13, col 28 of module InvParameterizedTest>",
      "/\\ big = 0",
      "/\\ small = 3",
      "",
      "The coverage statistics at _ (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).",
      "<big line 4, col 18 to line 4, col 20 of module InvParameterizedTest>: 0",
      "<small line 4, col 11 to line 4, col 15 of module InvParameterizedTest>: 0",
      "<Init line 9, col 1 to line 9, col 4 of module InvParameterizedTest>: 2:2",
      "  line 9, col 9 to line 10, col 20 of module InvParameterizedTest: 2",
      "<FillSmall line 12, col 1 to line 12, col 9 of module InvParameterizedTest>: 1:3",
      "  line 12, col 17 to line 12, col 26 of module InvParameterizedTest: 2",
      "  line 13, col 17 to line 13, col 28 of module InvParameterizedTest: 2",
      "  |line 13, col 26 to line 13, col 28 of module InvParameterizedTest: 3",
      "<FillBig line 15, col 1 to line 15, col 7 of module InvParameterizedTest>: 0:0",
      "  line 15, col 15 to line 15, col 24 of module InvParameterizedTest: 0",
      "  line 16, col 15 to line 16, col 28 of module InvParameterizedTest: 0",
      "<EmptySmall line 18, col 1 to line 18, col 10 of module InvParameterizedTest>: 0:0",
      "  line 18, col 18 to line 18, col 27 of module InvParameterizedTest: 0",
      "  line 19, col 18 to line 19, col 29 of module InvParameterizedTest: 0",
      "<EmptyBig line 21, col 1 to line 21, col 8 of module InvParameterizedTest>: 0:0",
      "  line 21, col 16 to line 21, col 25 of module InvParameterizedTest: 0",
      "  line 22, col 16 to line 22, col 29 of module InvParameterizedTest: 0",
      "<SmallToBig line 24, col 1 to line 24, col 10 of module InvParameterizedTest>: 0:0",
      "  line 25, col 24 to line 25, col 43 of module InvParameterizedTest: 0",
      "  line 26, col 24 to line 26, col 33 of module InvParameterizedTest: 0",
      "  line 27, col 24 to line 27, col 33 of module InvParameterizedTest: 0",
      "  line 28, col 24 to line 28, col 49 of module InvParameterizedTest: 0",
      "<BigToSmall line 30, col 1 to line 30, col 10 of module InvParameterizedTest>: 0:0",
      "  line 31, col 24 to line 31, col 33 of module InvParameterizedTest: 0",
      "  line 32, col 24 to line 32, col 43 of module InvParameterizedTest: 0",
      "  line 33, col 24 to line 33, col 49 of module InvParameterizedTest: 0",
      "  line 34, col 24 to line 34, col 33 of module InvParameterizedTest: 0",
      "End of statistics.",
      "2 states generated, 2 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "Finished in _ at (_)",
      "",
    ]);
  });

  it("locates an error in the invariant in the generated module", () => {
    const result = runInvariants("InvParameterizedTest", [
      "-inv",
      "small = CHOOSE n \\in {} : TRUE",
    ]);
    expect(result.status).toBe(75);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Computing initial states...",
      "Error: Attempted to compute the value of an expression of form",
      "CHOOSE x \\in S: P, but no element of S satisfied P.",
      "line 4, col 42 to line 4, col 63 of module __DebuggerModule__",
      "While working on the initial state:",
      "/\\ big = 0",
      "/\\ small = 0",
      "",
      "Error: The error occurred when TLC was evaluating the nested",
      "expressions at the following positions:",
      "0. Line 9, column 9 to line 10, column 20 in InvParameterizedTest",
      "1. Line 9, column 12 to line 9, column 20 in InvParameterizedTest",
      "2. Line 10, column 12 to line 10, column 20 in InvParameterizedTest",
      "3. Line 4, column 34 to line 4, column 63 in __DebuggerModule__",
      "4. Line 4, column 42 to line 4, column 63 in __DebuggerModule__",
      "",
      "",
      "1 states generated, 1 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
      "",
    ]);
  });

  it("leaves the invariants out of TLCGet and parses them after the spec", () => {
    const result = runInvariants("RuntimeInvariants", ["-inv", "Small", "-inv", "[q |-> x].q < 4"]);
    expect(result.status).toBe(11);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      '<<{"p", "q"}, {}>>',
      "Error: Deadlock reached.",
      "Error: The behavior up to this point is:",
      "State 1: <Initial predicate>",
      "x = 0",
      "",
      '<<{"p", "q"}, {}>>',
      "State 2: <Next line 5, col 9 to line 5, col 80 of module RuntimeInvariants>",
      "x = 1",
      "",
      '<<{"p", "q"}, {}>>',
      "2 states generated, 2 distinct states found, 0 states left on queue.",
      "The depth of the complete state graph search is 2.",
      "Finished in _ at (_)",
      "",
    ]);
  });

  it("parses a module the invariant instances with the spec, which neither assumes its ASSUME nor declares its constant", () => {
    const result = runInvariants("RuntimeInvariants", [
      "-inv",
      "LET I == INSTANCE Instanced WITH N <- 1 IN I!Positive",
    ]);
    expect(result.status).toBe(11);
    expect(
      result.stdout.split("\n").filter((line) => /^(Semantic processing|Linting) of /.test(line)),
    ).toEqual([
      "Semantic processing of module Naturals",
      "Semantic processing of module Sequences",
      "Semantic processing of module FiniteSets",
      "Semantic processing of module TLC",
      "Semantic processing of module Instanced",
      "Semantic processing of module RuntimeInvariants",
      "Linting of module Instanced",
      "Linting of module RuntimeInvariants",
    ]);
    expect(getSteadyLines(result.stdout).slice(0, 4)).toEqual([
      "Starting... (_)",
      "Computing initial states...",
      "Finished computing initial states: 1 distinct state generated at _.",
      '<<{"p", "q"}, {}>>',
    ]);
  });

  it("evaluates the body of a named operator, even one that takes arguments", () => {
    const result = runInvariants("RuntimeInvariants", ["-inv", "Below"]);
    expect(result.status).toBe(75);
    expect(getSteadyLines(result.stdout)).toEqual([
      "Starting... (_)",
      "Computing initial states...",
      "Error: In evaluation, the identifier n is either undefined or not an operator.",
      "line 7, col 17 to line 7, col 17 of module RuntimeInvariants",
      "While working on the initial state:",
      "x = 0",
      "",
      "Error: The error occurred when TLC was evaluating the nested",
      "expressions at the following positions:",
      "0. Line 4, column 9 to line 4, column 13 in RuntimeInvariants",
      "1. Line 7, column 13 to line 7, column 17 in RuntimeInvariants",
      "2. Line 7, column 17 to line 7, column 17 in RuntimeInvariants",
      "",
      "",
      "1 states generated, 1 distinct states found, 1 states left on queue.",
      "The depth of the complete state graph search is 1.",
      "Finished in _ at (_)",
      "",
    ]);
  });

  it.each([
    [
      "after an undefined invariant",
      "MissingInvariant.cfg",
      151,
      [
        "Error: The invariant Missing specified in the configuration file",
        "is not defined in the specification.",
      ],
    ],
    [
      "before an undefined constraint",
      "MissingConstraint.cfg",
      150,
      [
        'Error: Parsing or semantic analysis failed.Parsing or semantic analysis failed.Syntax error while parsing breakpoint expression "x <"',
      ],
    ],
  ])(
    "reports an invariant that doesn't parse %s, as TLC's SpecProcessor#processConfig does",
    (_title, config, status, failure) => {
      const result = runInvariants("RuntimeInvariants", ["-config", config, "-inv", "x <"]);
      expect(result.status).toBe(status);
      expect(getSteadyLines(result.stdout)).toEqual([
        "Starting... (_)",
        ...failure,
        "Finished in _ at (_)",
        "",
      ]);
    },
  );
});

describe("the CLI takes several specs and globs", () => {
  it("checks each spec a glob matches and exits with the first failure", () => {
    const result = cli.runCliWith("cli-output", ["*.tla"]);
    expect(result.status).toBe(10);
    expect(getCheckedSpecs(result.stdout)).toEqual([
      "Checking AssumptionFalse.tla with AssumptionFalse.cfg",
      "Checking Coverage.tla with Coverage.cfg",
      "Checking EventualAction.tla with EventualAction.cfg",
      "Checking FailedAssert.tla with FailedAssert.cfg",
      "Checking FailedInitialInvariant.tla with FailedInitialInvariant.cfg",
      "Checking FailedInvariant.tla with FailedInvariant.cfg",
      "Checking IllegalInitialState.tla with IllegalInitialState.cfg",
      "Checking InitialInvariant.tla with InitialInvariant.cfg",
      "Checking Lasso.tla with Lasso.cfg",
      "Checking Lassos.tla with Lassos.cfg",
      "Checking LivenessError.tla with LivenessError.cfg",
      "Checking NoNext.tla with NoNext.cfg",
      "Checking NonBooleanLasso.tla with NonBooleanLasso.cfg",
      "Checking NonBooleanSafety.tla with NonBooleanSafety.cfg",
      "Checking PrefixProduct.tla with PrefixProduct.cfg",
      "Checking RebuildFailure.tla with RebuildFailure.cfg",
      "Checking RecursiveSectionLevel.tla with RecursiveSectionLevel.cfg",
      "Checking Redefined.tla with Redefined.cfg",
      "Checking SafetyProperty.tla with SafetyProperty.cfg",
      "Checking Success.tla with Success.cfg",
      "Checking Undefined.tla with Undefined.cfg",
      "Checking UnfingerprintedConcat.tla with UnfingerprintedConcat.cfg",
      "Checking UnfingerprintedConstraint.tla with UnfingerprintedConstraint.cfg",
      "Checking UnfingerprintedDifference.tla with UnfingerprintedDifference.cfg",
      "Checking UnfingerprintedDifferenceStep.tla with UnfingerprintedDifferenceStep.cfg",
      "Checking UnfingerprintedEnabled.tla with UnfingerprintedEnabled.cfg",
      "Checking UnfingerprintedEnabledUnchanged.tla with UnfingerprintedEnabledUnchanged.cfg",
      "Checking UnfingerprintedEquality.tla with UnfingerprintedEquality.cfg",
      "Checking UnfingerprintedFairUnchanged.tla with UnfingerprintedFairUnchanged.cfg",
      "Checking UnfingerprintedFairness.tla with UnfingerprintedFairness.cfg",
      "Checking UnfingerprintedImpliedAction.tla with UnfingerprintedImpliedAction.cfg",
      "Checking UnfingerprintedLazyArgument.tla with UnfingerprintedLazyArgument.cfg",
      "Checking UnfingerprintedLiveAction.tla with UnfingerprintedLiveAction.cfg",
      "Checking UnfingerprintedLiveReplay.tla with UnfingerprintedLiveReplay.cfg",
      "Checking UnfingerprintedPrints.tla with UnfingerprintedPrints.cfg",
      "Checking UnfingerprintedProduct.tla with UnfingerprintedProduct.cfg",
      "Checking UnfingerprintedState.tla with UnfingerprintedState.cfg",
      "Checking UnfingerprintedTupleBound.tla with UnfingerprintedTupleBound.cfg",
      "Checking UnprintableInitialAlias.tla with UnprintableInitialAlias.cfg",
      "Checking UnprintableInitialState.tla with UnprintableInitialState.cfg",
      "Checking UnrecoveredViolation.tla with UnrecoveredViolation.cfg",
      "Checking UnspecifiedFairness.tla with UnspecifiedFairness.cfg",
      "Checking UserFile.tla with UserFile.cfg",
      "Checking UserFileLong.tla with UserFileLong.cfg",
      "Checking UserFilePossible.tla with UserFilePossible.cfg",
      "Checking ViewLasso.tla with ViewLasso.cfg",
      "Checking Warned.tla with Warned.cfg",
    ]);
  });

  it("skips a module a glob matches when it has no configuration", () => {
    const result = cli.runCliWith("tlc-spec", ["*.tla"]);
    expect(result.status).toBe(0);
    expect(getCheckedSpecs(result.stdout)).toEqual([
      "Checking Inst.tla with Inst.cfg",
      "Checking Param.tla with Param.cfg",
      "Checking Rich.tla with Rich.cfg",
      "Checking Subst.tla with Subst.cfg",
      "Checking Unnamed.tla with Unnamed.cfg",
    ]);
  });

  it("checks the spec beside a configuration", () => {
    const [, , lines] = TLC_REPORTS.find((report) => report[0] === "Success") ?? [];
    const result = cli.runCliWith("cli-output", ["Success.cfg"]);
    expect(result.status).toBe(0);
    expect(getSteadyLines(result.stdout)).toEqual([...(lines ?? []), ""]);
  });

  it("rejects -config with a glob of several specs", () => {
    const result = cli.runCliWith("cli-output", ["Lasso*.tla", "-config", "Success.cfg"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(
      "Error: -config applies to one specification, but several were given.\n",
    );
  });

  it("rejects -config with several specs as TLC does", () => {
    const result = cli.runCliWith("cli-output", [
      "Lasso.tla",
      "Success.tla",
      "-config",
      "Success.cfg",
    ]);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      "Error: more than one input files: Lasso and Success.tla\nUsage: java tlc2.TLC [-help] [-option] inputfile",
    );
  });
});

describe("the CLI prints messages for a program to read like TLC", () => {
  const runTool = (name: string, args: string[] = []) =>
    runCli("tool-output", name, [
      "-tool",
      "-workers",
      "1",
      "-fp",
      "0",
      "-lncheck",
      "final",
      ...args,
    ]);

  it.each([
    [
      [],
      0,
      [
        "2262",
        "2187",
        "2220",
        "2219",
        "2185",
        '<<"assume", 4>>',
        "2189",
        "2190",
        "2193",
        "2200",
        "2199",
        "2194",
        "2186",
      ],
    ],
    [
      ["-dfid", "3"],
      0,
      [
        "2262",
        "2271",
        "2220",
        "2219",
        "2185",
        '<<"assume", 4>>',
        "2208",
        "2193",
        "2206",
        "2204",
        "2186",
      ],
    ],
    [
      ["-simulate", "num=2", "-depth", "3", "-seed", "7"],
      255,
      ["2262", "2188", "2220", "2219", "2185", '<<"assume", 4>>', "2269", "2118", "2186"],
    ],
  ])(
    "checks the assumptions of a specification without variables and then finds no initial state with %j, as TLC's Tool#getInitStates does without an initial predicate",
    (args, status, sequence) => {
      const result = runTool("NoVariables", args);
      expect([result.status, getToolSequence(result.stdout)]).toEqual([status, sequence]);
    },
  );

  it("prints again what the spec prints as it rebuilds a safety trace", () => {
    const result = runTool("Steps");
    expect(result.status).toBe(12);
    const getStep = (count: number) => `<<"step", ${count}>>`;
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2187",
      "2220",
      "2219",
      "2185",
      "2189",
      "2190",
      getStep(0),
      getStep(1),
      "2110",
      "2121",
      "2217",
      getStep(0),
      "2217",
      getStep(1),
      "2217",
      getStep(0),
      getStep(1),
      "2200",
      "2199",
      "2194",
      "2186",
    ]);
  });

  it("prints what the ALIAS prints right before each state, and again as TLC's Worker#doPostCondition evaluates it", () => {
    const result = runTool("AliasSteps");
    expect(result.status).toBe(12);
    const [getStep, getAlias] = ["step", "alias"].map(
      (name) => (count: number) => `<<"${name}", ${count}>>`,
    );
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2187",
      "2220",
      "2219",
      "2185",
      "2189",
      "2190",
      getStep(0),
      getStep(1),
      "2110",
      "2121",
      getAlias(0),
      "2217",
      getStep(0),
      getAlias(1),
      "2217",
      getStep(1),
      getAlias(2),
      "2217",
      getStep(0),
      getStep(1),
      getAlias(0),
      getAlias(1),
      getAlias(2),
      "2200",
      "2199",
      "2194",
      "2186",
    ]);
  });

  const getView = (value: number, level: number) => `<<"view", ${value}, ${level}>>`;

  it("evaluates the VIEW as TLC fingerprints the states of a trace it prints and rebuilds, and seeds its random generator for them", () => {
    const result = runTool("ViewSteps");
    expect(result.status).toBe(11);
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2187",
      "2220",
      "2219",
      "2185",
      "2189",
      getView(0, 1),
      getView(1, 1),
      "2190",
      getView(1, 2),
      getView(2, 2),
      getView(3, 3),
      "2114",
      getView(0, 1),
      getView(1, 1),
      getView(2, 2),
      getView(1, 1),
      "2121",
      "2217",
      getView(2, 2),
      "2217",
      getView(3, 3),
      getView(3, 3),
      getView(3, 3),
      "2217",
      getView(2, 2),
      getView(0, 1),
      getView(1, 1),
      getView(2, 2),
      getView(1, 1),
      "2200",
      "2199",
      "2194",
      "2186",
    ]);
  });

  it("evaluates the VIEW as TLC fingerprints an initial state it prints alone and rebuilds", () => {
    const result = runTool("ViewSteps", ["-config", "ViewInitial.cfg"]);
    expect(result.status).toBe(11);
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2187",
      "2220",
      "2219",
      "2185",
      "2189",
      getView(0, 1),
      getView(1, 1),
      "2190",
      getView(1, 2),
      "2114",
      "2121",
      getView(1, 1),
      "2217",
      getView(1, 1),
      getView(0, 1),
      getView(1, 1),
      "2200",
      "2199",
      "2194",
      "2186",
    ]);
  });

  // Deviation from TLC: TLC 40a7882 ends the first two traces with "State 2: Stuttering" and "State 3: Stuttering", which break WF_vars(A).
  it.each([
    [
      "its first state",
      "ViewLasso.cfg",
      [
        "State 1: <Initial predicate>",
        "/\\ x = 0",
        "/\\ y = FALSE",
        "State 2: <A line 7, col 6 to line 7, col 66 of module ViewLasso>",
        "/\\ x = 1",
        "/\\ y = TRUE",
        "State 3: <A line 7, col 6 to line 7, col 66 of module ViewLasso>",
        "/\\ x = 0",
        "/\\ y = TRUE",
        "Back to state 1",
      ],
      "1: Back to state",
    ],
    [
      "a later state",
      "ViewLassoLater.cfg",
      [
        "State 1: <Initial predicate>",
        "/\\ x = 2",
        "/\\ y = FALSE",
        "State 2: <A line 7, col 6 to line 7, col 66 of module ViewLasso>",
        "/\\ x = 0",
        "/\\ y = FALSE",
        "State 3: <A line 7, col 6 to line 7, col 66 of module ViewLasso>",
        "/\\ x = 1",
        "/\\ y = TRUE",
        "State 4: <A line 7, col 6 to line 7, col 66 of module ViewLasso>",
        "/\\ x = 0",
        "/\\ y = TRUE",
        "Back to state 2",
      ],
      "2: Back to state",
    ],
  ])(
    "prints a cycle that ends on the VIEW of %s as a way back to it, not as stuttering",
    (_title, config, trace, toolLine) => {
      const args = ["-config", config, "-noGenerateSpecTE"];
      const result = runCli("tool-output", "ViewLasso", [
        "-workers",
        "1",
        "-fp",
        "0",
        "-lncheck",
        "final",
        ...args,
      ]);
      expect([result.status, getTraceLines(result.stdout)]).toEqual([13, trace]);
      const toolLines = runTool("ViewLasso", args).stdout.split("\n");
      expect(toolLines[toolLines.indexOf("@!@!@STARTMSG 2122:4 @!@!@") + 1]).toBe(toolLine);
    },
  );

  it("finds the cycle it prints under the VIEW as a behavior of the spec without the VIEW, and no behavior that stutters forever", () => {
    const runWith = (config: string) =>
      runCli("tool-output", "ViewLasso", ["-config", config, "-noGenerateSpecTE", "-fp", "0"]);
    const loop = runWith("ViewLassoLoop.cfg");
    expect([loop.status, getTraceLines(loop.stdout)]).toEqual([
      13,
      [
        "State 1: <Initial predicate>",
        "/\\ x = 0",
        "/\\ y = FALSE",
        "State 2: <A line 7, col 6 to line 7, col 66 of module ViewLasso>",
        "/\\ x = 1",
        "/\\ y = TRUE",
        "State 3: <A line 7, col 6 to line 7, col 66 of module ViewLasso>",
        "/\\ x = 0",
        "/\\ y = TRUE",
        "Back to state 1: <B line 8, col 6 to line 8, col 36 of module ViewLasso>",
      ],
    ]);
    expect(runWith("ViewLassoMoves.cfg").status).toBe(0);
  });

  it("evaluates the VIEW only for the candidates as TLC rebuilds a lasso from the fingerprints the search stored", () => {
    const result = runTool("ViewLoop");
    expect(result.status).toBe(13);
    const sequence = getToolSequence(result.stdout);
    expect(sequence.slice(sequence.indexOf("2192"))).toEqual([
      "2192",
      getView(0, 1),
      getView(1, 2),
      getView(2, 3),
      getView(3, 4),
      "2116",
      "2264",
      "2217",
      "2217",
      "2217",
      "2217",
      getView(1, 5),
      "2122",
      "2267",
      "2200",
      "2199",
      "2194",
      "2186",
    ]);
  });

  it("prints what the ALIAS prints right before each state of a simulated behavior, as TLC's Simulator evaluates it", () => {
    const result = runCli("tool-output", "AliasSteps", [
      "-tool",
      "-workers",
      "1",
      "-fp",
      "0",
      "-simulate",
      "num=1",
      "-depth",
      "6",
      "-seed",
      "4",
    ]);
    expect(result.status).toBe(12);
    const [getStep, getAlias] = ["step", "alias"].map(
      (name) => (count: number) => `<<"${name}", ${count}>>`,
    );
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2188",
      "2220",
      "2219",
      "2185",
      "2269",
      "2190",
      getStep(0),
      getStep(1),
      "2110",
      "2121",
      getAlias(0),
      "2217",
      getAlias(1),
      "2217",
      getAlias(2),
      "2217",
      "2209",
      "2210",
      getAlias(0),
      getAlias(1),
      getAlias(2),
      "2209",
      "2186",
    ]);
  });

  it("prints what the ALIAS prints as TLC's LiveWorker evaluates it on the loop of a counterexample", () => {
    const result = runTool("AliasLoop");
    expect(result.status).toBe(13);
    const [getStep, getAlias] = ["step", "alias"].map(
      (name) => (count: number) => `<<"${name}", ${count}>>`,
    );
    expect(getToolSequence(result.stdout).slice(24)).toEqual([
      "2200",
      "2192",
      getStep(0),
      getStep(1),
      getAlias(0),
      getAlias(1),
      getStep(2),
      getAlias(2),
      getAlias(3),
      "2116",
      "2264",
      "2217",
      "2217",
      "2217",
      "2217",
      getStep(3),
      "2122",
      "2267",
      "2200",
      "2199",
      "2194",
      "2186",
    ]);
  });

  it("reports an invariant its replay of the initial states finds violated", () => {
    const result = runTool("Replayed");
    expect(result.status).toBe(255);
    expect(result.stdout).toContain(
      [
        "@!@!@STARTMSG 1000:1 @!@!@",
        "@!@!@STARTMSG 2184:0 @!@!@",
        "Attempted to apply Head to the empty sequence.",
        "@!@!@ENDMSG 2184 @!@!@",
        "@!@!@ENDMSG 1000 @!@!@",
        "@!@!@STARTMSG 2107:1 @!@!@",
        "Invariant Small is violated by the initial state:",
        "x = 1",
        "",
        "@!@!@ENDMSG 2107 @!@!@",
        "@!@!@STARTMSG 2200:0 @!@!@",
      ].join("\n"),
    );
  });

  it("reports the temporal properties it checks on the complete state graph", () => {
    const result = runTool("Loop");
    expect(result.status).toBe(13);
    const [getInit, getUp, getReset] = ["init", "up", "reset"].map(
      (name) => (count: number) => `<<"${name}", ${count}>>`,
    );
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2187",
      "2220",
      "2219",
      "2185",
      "2212",
      "2189",
      getInit(0),
      "2190",
      getUp(0),
      getUp(0),
      getUp(0),
      getUp(0),
      getUp(1),
      getUp(1),
      getUp(1),
      getUp(1),
      getReset(2),
      getReset(2),
      getReset(2),
      getReset(2),
      "2200",
      "2192",
      getInit(0),
      getUp(0),
      getUp(1),
      "2116",
      "2264",
      "2217",
      "2217",
      "2217",
      getReset(2),
      "2122",
      "2267",
      "2200",
      "2199",
      "2194",
      "2186",
    ]);
    expect(result.stdout).toContain(
      "Implied-temporal checking--satisfiability problem has 1 branches.",
    );
    expect(result.stdout).toContain(
      "Checking temporal properties for the complete state space with 3 total distinct states",
    );
  });

  it("warns about a state-level property and names an invariant that a property asserts", () => {
    const result = runTool("Always");
    expect(result.status).toBe(12);
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2187",
      "2220",
      "2219",
      "2185",
      "2255",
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
      "2186",
    ]);
    expect(result.stdout).toContain("The formula Small is a state-level formula");
    expect(result.stdout).toContain("Invariant Small is violated.");
  });

  it("fails on a warning -messagesAsErrors lists as the replay for the call stack raises it, as TLC's MP#printWarning does", () => {
    const result = runCli("tool-output", "PromotedWarning", [
      "-tool",
      "-workers",
      "1",
      "-messagesAsErrors",
      "2143",
    ]);
    expect(result.status).toBe(75);
    expect(getToolSequence(result.stdout)).toEqual([
      "2262",
      "2187",
      "2220",
      "2219",
      "2185",
      "2189",
      "2102",
      "2143",
      "2103",
      "2200",
      "2199",
      "2194",
      "2186",
    ]);
    expect(result.stdout).toContain("6. Line 5, column 26 to line 5, column 26 in PromotedWarning");
  });
});

describe("the CLI reports where an EXCEPT warning that -messagesAsErrors names fails, as TLC does", () => {
  it.each(["InitExcept", "OperatorExcept", "NextExcept", "LazyExcept"])("reports %s", (name) => {
    const result = runCli("warning-errors", name, [
      "-workers",
      "1",
      "-deadlock",
      "-messagesAsErrors",
      "2144",
      "-noGenerateSpecTE",
    ]);
    expect(result.status).toBe(75);
    expect(getSteadyLines(result.stdout)).toEqual(
      readFileSync(join(cli.fixtures, "warning-errors", `${name}.out`), "utf8").split("\n"),
    );
  });
});

describe("the CLI repeats an EXCEPT warning on a successor that leaves the variables a predicate reads unchanged, as TLC does", () => {
  it.each(["WarnedInvariant", "WarnedConstraint"])("reports %s", (name) => {
    const result = runCli("reused-warnings", name, [
      "-workers",
      "1",
      "-deadlock",
      "-noGenerateSpecTE",
    ]);
    expect(result.status).toBe(0);
    expect(getSteadyLines(result.stdout)).toEqual(
      readFileSync(join(cli.fixtures, "reused-warnings", `${name}.out`), "utf8").split("\n"),
    );
  });
});

it("reports an initial state that a simulation can't sort as an unexpected exception, as TLC does", () => {
  const result = cli.runCliWith("tool-output", [
    "-simulate",
    "num=1",
    "-depth",
    "3",
    "UncomparableInitialSet.tla",
  ]);
  const lines = result.stdout.split("\n");
  expect(lines.slice(lines.indexOf("Computed 1 initial states...") + 2, -2)).toEqual([
    "Error: TLC threw an unexpected exception.",
    "This was probably caused by an error in the spec or model.",
    "See the User Output or TLC Console for clues to what happened.",
    "The exception was a java.lang.RuntimeException",
    ': Attempted to compare string "a" with non-string:',
    "1",
  ]);
  expect(result.status).toBe(255);
});

describe("the CLI reports an ACTION_CONSTRAINT that is not a boolean like TLC", () => {
  const getError = (args: string[]) => {
    const lines = cli
      .runCliWith("tool-output", ["ActionConstraintValue.tla", ...args])
      .stdout.split("\n");
    return lines.slice(
      lines.findIndex((line) => line.startsWith("Error: ")),
      lines.indexOf("Error: The behavior up to this point is:"),
    );
  };
  const expected =
    "TLC expected a boolean value, but did not find one. line 10, col 8 to line 10, col 33 of module ActionConstraintValue";

  it("in a breadth-first search, which wraps it once as an unexpected exception", () => {
    expect(getError([])).toEqual([
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "See the User Output or TLC Console for clues to what happened.",
      "The exception was a java.lang.RuntimeException",
      `: ${expected}`,
    ]);
  });

  it("in a simulation, whose SimulationWorker reports the EvalException of Tool#isInActions", () => {
    expect(getError(["-simulate", "num=1", "-depth", "4"])).toEqual([`Error: ${expected}`]);
  });

  it("in a depth-first search, which wraps it once as the failure of the next states", () => {
    expect(getError(["-dfid", "4"])).toEqual([
      "Error: TLC threw an unexpected exception.",
      "This was probably caused by an error in the spec or model.",
      "The error occurred when TLC was computing the set of next states.",
      "The exception was a java.lang.RuntimeException",
      `: ${expected}`,
    ]);
  });
});

describe("the CLI reads a monolith's configs and modules like TLC", () => {
  const getModule = (isExtendingB: boolean) => [
    "---- MODULE M ----",
    `EXTENDS Naturals, TLC${isExtendingB ? ", B" : ""}`,
    "VARIABLE x",
    ...(isExtendingB ? ['ASSUME PrintT(<<"B", Bv>>)'] : []),
    "Init == x = 0",
    "Init2 == x = 1",
    "Next == x < 2 /\\ x' = x + 1",
    "Inv2 == x < 1",
    "====",
  ];
  const config = ["INIT Init2", "NEXT Next", "CHECK_DEADLOCK FALSE"];
  const module = getModule(false);
  const embedded = (lines: string[], separator = "\n") => ({
    "M.tla": [...module, "---- CONFIG M ----", ...lines, "===="].join(separator),
  });
  const success = "Model checking completed. No error has been found.";

  it.each([
    ["lines that end with CR", embedded(config, "\r"), ["-config", "M.tla"], 0, success],
    [
      "a control character, which String#trim drops",
      embedded([...config.slice(0, 2), "CHECK_DEADLOCK FALSE\u0001"]),
      ["-config", "M.tla"],
      0,
      success,
    ],
    [
      "a byte order mark, which String#trim keeps",
      embedded([`\ufeff${config[0]}`, ...config.slice(1)]),
      ["-config", "M.tla"],
      151,
      'Lexical error at line 1, column 1.  Encountered: "\\ufeff" (65279), after : ""',
    ],
    [
      "a no-break space in the marker, which Java's \\s doesn't match",
      { "M.tla": [...module, "---- CONFIG M\u00a0----", ...config, "===="].join("\n") },
      ["-config", "M.tla"],
      151,
      "The configuration file did not specify the initial state predicate.",
    ],
    [
      "an end marker followed by U+2028, which Java's . doesn't match",
      embedded([...config, "====\u2028", "INVARIANT Inv2"]),
      ["-config", "M.tla"],
      151,
      "TLC found an error in the configuration file at line 4\nIt was expecting a keyword, but did not find it.",
    ],
    [
      "a name that ends with a dash",
      {
        "M.tla": module.join("\n"),
        "M-.tla": ["---- CONFIG M-----", ...config, "===="].join("\n"),
      },
      ["-config", "M-.tla"],
      0,
      success,
    ],
    [
      "a module in lines that end with CR",
      {
        "M.tla": [...getModule(true), "---- MODULE B ----", 'Bv == "mono"', "===="].join("\r"),
        "M.cfg": config.join("\n"),
      },
      [],
      0,
      '<<"B", "mono">>',
    ],
    [
      "a module whose marker has a no-break space",
      {
        "M.tla": [...getModule(true), "---- MODULE B\u00a0----", 'Bv == "mono"', "===="].join("\n"),
        "M.cfg": config.join("\n"),
      },
      [],
      150,
      "Cannot find source file for module B imported in module M.",
    ],
    [
      "an inner module that extends a missing module its parent instantiates",
      {
        "M.tla":
          "---- MODULE M ----\n---- MODULE Inner ----\nEXTENDS Zq\n====\nI == INSTANCE Zq\n====",
        "M.cfg": "",
      },
      [],
      150,
      "Cannot find source file for module Zq imported in module Inner.",
    ],
  ])("%s", (_name, files, args, status, line) => {
    const directory = mkdtempSync(join(tmpdir(), "monolith-"));
    for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
    const result = cli.runCliWith(directory, [...args, "M.tla"]);
    rmSync(directory, { recursive: true });
    expect([result.status, result.stdout]).toEqual([status, expect.stringContaining(line)]);
  });
});

describe("the CLI checks a spec's recursion on Node's main thread as deep as TLC does", () => {
  const runBuiltCli = (args: string[]) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "../../dist/cli.js"), ...args], {
      cwd: join(cli.fixtures, "cli-stack"),
      encoding: "utf8",
    });

  it("checks a recursion that TLC's stack holds", () => {
    const result = runBuiltCli(["Sum.tla"]);
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
  });

  it("reports a recursion deeper than its own stack holds as TLC reports an overflow", () => {
    const result = runBuiltCli(["Sum.tla", "-config", "Overflow.cfg"]);
    expect(result.stdout).toContain("Error: This was a Java StackOverflowError.");
    expect(result.status).toBe(255);
  });
});

it.each([[[]], [["-dfid", "3"]]])(
  "prints the filtered elements as the set a fingerprinted filter draws from with -terse %j, as TLC's SetPredValue#convertAndCache replaces inVal",
  (args) => {
    const directory = mkdtempSync(join(tmpdir(), "terse-filter-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      "---- MODULE M ----\nVARIABLE x\nInit == x = {r \\in [a : {1, 2, 3}, b : {1, 2}] : r.a = 3}\nNext == UNION x\n====\n",
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\n");
    const output = cli.runCliWith(directory, [
      "-terse",
      "-noGenerateSpecTE",
      ...args,
      "M.tla",
    ]).stdout;
    const filter =
      "{r \\in {[a |-> 3, b |-> 1], [a |-> 3, b |-> 2]} : <expression line 3, col 50 to line 3, col 56 of module M> }";
    expect([
      output.includes(`but instead found UNION(${filter}).`),
      output.includes(`x = ${filter}`),
    ]).toEqual([true, true]);
  },
);

it.each([
  ["y", "INVARIANT Inv", ["{1}", "{1}", "State 1", "{1}", "{1}", "State 2", "{1}", "State 3"]],
  [
    "y",
    "PROPERTY Live",
    ["{1}", "{1}", "State 1", "{1}", "{1}", "State 2", "{1}", "{1}", "State 3", "State 4"],
  ],
  [
    "{v \\in SUBSET {1} : PrintT(v)}",
    "INVARIANT Inv",
    [
      "{1}",
      "{1}",
      "State 1",
      "{1}",
      "{1}",
      "State 2",
      "{1}",
      "{1}",
      "{1}",
      "{1}",
      "State 3",
      "{1}",
    ],
  ],
  [
    "{v \\in SUBSET {1} : PrintT(v)}",
    "PROPERTY Live",
    ["{1}", "{1}", "State 1", "{1}", "{1}", "State 2", "{1}", "{1}", "State 3", "State 4"],
  ],
])(
  "prints a filter that a state holds each time TLC formats the state in a trace, with a VIEW, the step %j and %s",
  (step, property, expected) => {
    const directory = mkdtempSync(join(tmpdir(), "view-filter-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = {v \\in SUBSET {1} : PrintT(v)}\nNext == x < 2 /\\ x' = x + 1 /\\ y' = ${step}\nSpec == Init /\\ [][Next]_<<x, y>>\nInv == x < 2\nLive == <>(x = 3)\nView == <<x>>\n====\n`,
    );
    writeFileSync(
      join(directory, "M.cfg"),
      `SPECIFICATION Spec\nVIEW View\nCHECK_DEADLOCK FALSE\n${property}\n`,
    );
    const output = cli.runCliWith(directory, [
      "-noGenerateSpecTE",
      "-workers",
      "1",
      "M.tla",
    ]).stdout;
    expect(output.match(/^(?:State \d+|\{1\}$)/gm)).toEqual(expected);
  },
);

it.each([
  ["a deadlock in the first state", "FALSE", "TRUE", "", ["{1}", "{1}", "State 1"]],
  ["a violation in the first state", "TRUE", "x # 0", "", ["{1}"]],
  [
    "a violation in the second state",
    "TRUE",
    "x # 1",
    "ALIAS Al\n",
    ["{1}", "State 1", "{1}", "State 2"],
  ],
])(
  "prints a filter that a state holds as often as TLC formats the state for %s, with a VIEW",
  (_name, guard, invariant, config, expected) => {
    const directory = mkdtempSync(join(tmpdir(), "short-trace-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = {v \\in SUBSET {1} : PrintT(v)}\nNext == ${guard} /\\ x' = x + 1 /\\ y' = y\nInv == ${invariant}\nView == x\nAl == [x |-> x]\n====\n`,
    );
    writeFileSync(
      join(directory, "M.cfg"),
      `INIT Init\nNEXT Next\nVIEW View\nINVARIANT Inv\n${config}`,
    );
    const output = cli.runCliWith(directory, [
      "-noGenerateSpecTE",
      "-workers",
      "1",
      "M.tla",
    ]).stdout;
    expect(output.match(/^(?:State \d+|\{1\}$)/gm)).toEqual(expected);
  },
);

it.each([
  [
    "an invariant under -difftrace",
    ["-difftrace"],
    "INVARIANT Inv\n",
    ["Error: The behavior", "{1}", "{1}", "State 1", "{1}", "State 2", "{1}", "State 3"],
  ],
  [
    "a temporal property under -difftrace",
    ["-difftrace"],
    "PROPERTY Live\n",
    [
      "Error: The following behavior",
      "{1}",
      "{1}",
      "State 1",
      "{1}",
      "State 2",
      "State 3",
      "State 4",
    ],
  ],
  [
    "an invariant under -difftrace with an ALIAS",
    ["-difftrace"],
    "INVARIANT Inv\nALIAS Al\n",
    ["Error: The behavior", "{1}", "{1}", "State 1", "{1}", "State 2", "{1}", "State 3"],
  ],
  [
    "a violation in the second state with an ALIAS",
    [],
    "INVARIANT Early\nALIAS Al\n",
    ["Error: The behavior", "{1}", "{1}", "State 1", "{1}", "State 2"],
  ],
])(
  "prints a filter that the states of a trace share where TLC formats, compares and records each state, for %s",
  (_name, flags, config, expected) => {
    const directory = mkdtempSync(join(tmpdir(), "shared-trace-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nInit == x \\in {0, 5} /\\ y = {v \\in SUBSET {1} : PrintT(v)}\nNext == x < 2 /\\ x' = x + 1 /\\ y' = y\nSpec == Init /\\ [][Next]_<<x, y>>\nInv == x # 2\nEarly == x # 1\nLive == <>(x > 4)\nView == x\nAl == [renamed |-> y, x |-> x]\n====\n`,
    );
    writeFileSync(
      join(directory, "M.cfg"),
      `SPECIFICATION Spec\nVIEW View\nCHECK_DEADLOCK FALSE\n${config}`,
    );
    const output = cli.runCliWith(directory, [
      "-noGenerateSpecTE",
      "-workers",
      "1",
      ...flags,
      "M.tla",
    ]).stdout;
    expect(
      output.match(/^(?:State \d+|\{1\}$|Error: (?:The behavior|The following behavior))/gm),
    ).toEqual(expected);
  },
);

it.each([
  [
    [],
    "State 1: <Initial predicate>\n/\\ x = 0\n/\\ y = 0\n\nError: TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: In evaluation, the identifier x is either undefined or not an operator.\nline 3, col 11 to line 3, col 11 of module M\n2 states generated, 1 distinct states found, 0 states left on queue.\n",
    75,
  ],
  [
    ["-simulate", "num=1"],
    "State 1: <Init line 4, col 9 to line 4, col 22 of module M>\n/\\ x = 0\n/\\ y = 0\n\nError: In evaluation, the identifier x is either undefined or not an operator.\nline 3, col 11 to line 3, col 11 of module M\nFinished in ",
    151,
  ],
  [
    ["-dfid", "2"],
    "State 1:\n/\\ x = 0\n/\\ y = 0\n\n2 states generated, 1 distinct states found.\n",
    75,
  ],
])(
  "evaluates the VIEW -view %j prints on the successor that leaves x unassigned, as TLC fails to look x up",
  (args, printed, status) => {
    const directory = mkdtempSync(join(tmpdir(), "view-unassigned-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      "---- MODULE M ----\nVARIABLES x, y\nview == <<x, y>>\nInit == x = 0 /\\ y = 0\nNext == y' = 1\n====\n",
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\nVIEW view\n");
    const result = cli.runCliWith(directory, ["-view", "-noGenerateSpecTE", ...args, "M.tla"]);
    expect([result.stdout.includes(printed), result.status]).toEqual([true, status]);
  },
);

it.each([[[]], [["-simulate", "num=1"]], [["-dfid", "2"]]])(
  "evaluates the VIEW -view %j prints on the initial state that leaves x unassigned, as TLC fails to look x up",
  (args) => {
    const directory = mkdtempSync(join(tmpdir(), "view-unassigned-init-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      "---- MODULE M ----\nVARIABLES x, y\nview == <<x, y>>\nInit == y = 0\nNext == UNCHANGED <<x, y>>\n====\n",
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\nVIEW view\n");
    const result = cli.runCliWith(directory, ["-view", "-noGenerateSpecTE", ...args, "M.tla"]);
    expect([result.status, result.stdout]).toEqual([
      151,
      expect.stringContaining(
        "\nError: In evaluation, the identifier x is either undefined or not an operator.\nline 3, col 11 to line 3, col 11 of module M\nFinished in ",
      ),
    ]);
  },
);

describe("the CLI reruns a failed Init for TLC's positions without keeping each conjunct's value", () => {
  const CONJUNCTS = 80;

  it("prints the positions TLC prints within a heap that holds one conjunct's set at a time", () => {
    const directory = mkdtempSync(join(tmpdir(), "init-rerun-"));
    const conjuncts = Array.from(
      { length: CONJUNCTS },
      (_value, index) => `  /\\ Cardinality((1..100000) \\cup {100000 + ${index + 1}}) = 100001`,
    );
    writeFileSync(
      join(directory, "Union.tla"),
      `---- MODULE Union ----\nEXTENDS Naturals, FiniteSets, TLC\nVARIABLE x\nInit ==\n${conjuncts.join("\n")}\n  /\\ Assert(FALSE, "stop")\n  /\\ x = 0\nNext == x' = x\n====\n`,
    );
    writeFileSync(join(directory, "Union.cfg"), "INIT Init\nNEXT Next\n");
    const result = spawnSync(
      process.execPath,
      ["--max-old-space-size=64", DIST_CLI, "-noGenerateSpecTE", "Union.tla"],
      { cwd: directory, encoding: "utf8" },
    );
    rmSync(directory, { recursive: true });
    const positions = [
      `0. Line 5, column 3 to line ${CONJUNCTS + 6}, column 10 in Union`,
      ...conjuncts.map(
        (conjunct, index) =>
          `${index + 1}. Line ${index + 5}, column 6 to line ${index + 5}, column ${conjunct.length} in Union`,
      ),
      `${CONJUNCTS + 1}. Line ${CONJUNCTS + 5}, column 6 to line ${CONJUNCTS + 5}, column 26 in Union`,
    ];
    expect(result.stdout).toContain(
      `Computing initial states...\nError: The first argument of Assert evaluated to FALSE; the second argument was:\n"stop"\nError: The error occurred when TLC was evaluating the nested\nexpressions at the following positions:\n${positions.join("\n")}\n\n\n0 states generated, 0 distinct states found, 0 states left on queue.\n`,
    );
    expect(result.status).toBe(75);
  });
});

describe("the CLI checks a spec with one state on each of millions of levels in a small heap", () => {
  it("counts the states and the depth", () => {
    const directory = mkdtempSync(join(tmpdir(), "many-levels-"));
    writeFileSync(
      join(directory, "Chain.tla"),
      "---- MODULE Chain ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 3000000 /\\ x' = x + 1\n====\n",
    );
    writeFileSync(join(directory, "Chain.cfg"), "INIT Init\nNEXT Next\n");
    const result = spawnSync(
      process.execPath,
      ["--max-old-space-size=24", DIST_CLI, "-deadlock", "-workers", "1", "Chain.tla"],
      { cwd: directory, encoding: "utf8" },
    );
    rmSync(directory, { recursive: true });
    expect([result.status, result.stdout]).toEqual([
      0,
      expect.stringContaining(
        "\n3000001 states generated, 3000001 distinct states found, 0 states left on queue.\nThe depth of the complete state graph search is 3000001.\n",
      ),
    ]);
  });
});

describe("the CLI prints a file it parses through a link or an unnormalized path, as TLC's ParseUnit#parseFile does", () => {
  const ODD_DIRECTORY = "dir with space%é\u00a0#";
  const createFiles = () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "parsing-file-")));
    for (const directory of [
      "real",
      "libreal",
      "libfiles",
      "mono",
      "monolink",
      "metareal",
      ODD_DIRECTORY,
    ])
      mkdirSync(join(base, directory));
    const files = {
      "real/Spec.tla":
        "---- MODULE Spec ----\nEXTENDS Ext, Lib\nVARIABLE x\nInit == x = <<A, B>>\nNext == UNCHANGED x\n====",
      "real/Spec.cfg": "INIT Init\nNEXT Next",
      "real/Ext.tla": "---- MODULE Ext ----\nA == 1\n====",
      "libreal/Lib.tla": "---- MODULE Lib ----\nB == 2\n====",
      "mono/Mono.tla":
        "---- MODULE Mono ----\nEXTENDS Inner\nVARIABLE x\nInit == x = C\nNext == UNCHANGED x\n====\n---- MODULE Inner ----\nC == 3\n====",
      "mono/Mono.cfg": "INIT Init\nNEXT Next",
      "monolink/Mono.cfg": "INIT Init\nNEXT Next",
    };
    for (const entry of Object.entries(files)) writeFileSync(join(base, entry[0]), entry[1]);
    symlinkSync("real", join(base, "linkdir"));
    symlinkSync("metareal", join(base, "metalink"));
    symlinkSync("../mono/Mono.tla", join(base, "monolink/Mono.tla"));
    symlinkSync("../libreal/Lib.tla", join(base, "libfiles/Lib.tla"));
    symlinkSync("../libreal/Lib.tla", join(base, ODD_DIRECTORY, "Lib.tla"));
    return base;
  };
  const getParsedFiles = (output: string, base: string) =>
    output
      .split("\n")
      .filter((line) => line.startsWith(`Parsing file ${base}/`))
      .map((line) =>
        line.slice("Parsing file ".length).replace(/\/\d+\/Inner\.tla /, "/N/Inner.tla "),
      );

  it.each([
    [
      "a spec in a linked directory and the module beside it",
      "",
      (base: string) => [`-DTLA-Library=${base}/libreal`, "tlc2.TLC", `${base}/linkdir/Spec.tla`],
      (base: string) => [
        `${base}/real/Spec.tla (file:${base}/linkdir/Spec.tla)`,
        `${base}/real/Ext.tla (file:${base}/linkdir/Ext.tla)`,
        `${base}/libreal/Lib.tla`,
      ],
    ],
    [
      "a linked library module, with its path quoted as java.net.URI quotes it",
      "",
      (base: string) => [
        `-DTLA-Library=${base}/${ODD_DIRECTORY}`,
        "tlc2.TLC",
        `${base}/real/Spec.tla`,
      ],
      (base: string) => [
        `${base}/real/Spec.tla`,
        `${base}/real/Ext.tla`,
        `${base}/libreal/Lib.tla (file:${base}/dir%20with%20space%25é%C2%A0%23/Lib.tla)`,
      ],
    ],
    [
      "a library path with a repeated slash and a parent step, which Java's Path keeps",
      "",
      (base: string) => [
        `-DTLA-Library=${base}/real/..//libfiles`,
        "tlc2.TLC",
        `${base}/real/Spec.tla`,
      ],
      (base: string) => [
        `${base}/real/Spec.tla`,
        `${base}/real/Ext.tla`,
        `${base}/libreal/Lib.tla (file:${base}/real/../libfiles/Lib.tla)`,
      ],
    ],
    [
      "a spec path that starts with ./",
      "real",
      () => ["./Spec.tla"],
      (base: string) => [
        `${base}/real/Spec.tla (file:${base}/real/./Spec.tla)`,
        `${base}/real/Ext.tla`,
      ],
    ],
    [
      "a linked monolith and the module it holds, at the path it was found by",
      "",
      (base: string) => [`${base}/monolink/Mono.tla`],
      (base: string) => [
        `${base}/mono/Mono.tla (file:${base}/monolink/Mono.tla)`,
        `${base}/meta/N/Inner.tla (${base}/monolink/Mono.tla)`,
      ],
    ],
  ])("%s", (_name, directory, getArgs, getLines) => {
    const base = createFiles();
    const result = cli.runCliWith(join(base, directory), [
      ...getArgs(base),
      "-metadir",
      `${base}/meta`,
    ]);
    rmSync(base, { recursive: true });
    expect(getParsedFiles(result.stdout, base)).toEqual(getLines(base));
  });

  it("prints the real path of a monolith's module that it extracts under a linked metadir", () => {
    const base = createFiles();
    const result = cli.runCliWith(base, [
      "-metadir",
      `${base}/metalink/m`,
      `${base}/mono/Mono.tla`,
    ]);
    rmSync(base, { recursive: true });
    expect(getParsedFiles(result.stdout, base)).toEqual([
      `${base}/mono/Mono.tla`,
      `${base}/metareal/m/N/Inner.tla (${base}/mono/Mono.tla)`,
    ]);
  });
});

describe("the CLI searches for a module where TLC's SimpleFilenameToStream does", () => {
  const getModule = (name: string, extendees: string, printed: string) =>
    `---- MODULE ${name} ----\nEXTENDS ${extendees}, TLC\nVARIABLE x\nASSUME PrintT(${printed})\nInit == x = 0\nNext == UNCHANGED x\n====`;

  it.each([
    [
      "an absolute path, in the spec's directory and not the working directory",
      "work",
      false,
      "/work/spec/Spec.tla",
      '"spec"',
    ],
    [
      "an absolute path with a library, in the spec's directory first",
      "work",
      true,
      "/work/spec/Both.tla",
      '<<"spec", "lib">>',
    ],
    ["a bare path, in the working directory", "work/spec", false, "Spec.tla", '"spec"'],
    [
      "a bare path with a library, in the working directory first",
      "work/spec",
      true,
      "Both.tla",
      '<<"spec", "lib">>',
    ],
    [
      "a path with a directory part, in the working directory first",
      "work",
      false,
      "spec/Spec.tla",
      '"cwd"',
    ],
    [
      "a path with a directory part, in that directory next",
      "",
      false,
      "work/spec/Spec.tla",
      '"spec"',
    ],
    // Deviation from TLC: TLC drops the library for the next two paths and exits with 150.
    [
      "a path with a directory part and a library, in the library last",
      "work",
      true,
      "spec/Both.tla",
      '<<"cwd", "lib">>',
    ],
    [
      "a path with a directory part and a library, in the library after that directory",
      "",
      true,
      "work/spec/Both.tla",
      '<<"spec", "lib">>',
    ],
  ])("finds a module of %s", (_name, directory, isLibraryPassed, path, printed) => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "module-search-")));
    mkdirSync(join(base, "work/spec"), { recursive: true });
    mkdirSync(join(base, "lib"));
    const files = {
      "work/spec/Spec.tla": getModule("Spec", "Ext", "A"),
      "work/spec/Both.tla": getModule("Both", "Ext, Lib", "<<A, B>>"),
      "work/spec/Spec.cfg": "INIT Init\nNEXT Next",
      "work/spec/Both.cfg": "INIT Init\nNEXT Next",
      "work/Ext.tla": '---- MODULE Ext ----\nA == "cwd"\n====',
      "work/spec/Ext.tla": '---- MODULE Ext ----\nA == "spec"\n====',
      "lib/Ext.tla": '---- MODULE Ext ----\nA == "lib"\n====',
      "lib/Lib.tla": '---- MODULE Lib ----\nB == "lib"\n====',
    };
    for (const entry of Object.entries(files)) writeFileSync(join(base, entry[0]), entry[1]);
    const result = cli.runCliWith(join(base, directory), [
      ...(isLibraryPassed ? [`-DTLA-Library=${base}/lib`, "tlc2.TLC"] : []),
      path.startsWith("/") ? `${base}${path}` : path,
      "-metadir",
      `${base}/meta`,
    ]);
    rmSync(base, { recursive: true });
    expect([result.status, result.stdout]).toEqual([0, expect.stringContaining(`\n${printed}\n`)]);
  });
});

describe("the CLI dumps a counterexample with -dumpTrace json", () => {
  it("writes the states of two variables as TLC does", () => {
    const directory = mkdtempSync(join(tmpdir(), "dump-json-"));
    writeFileSync(
      join(directory, "M.tla"),
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ y = 5\nNext == x < 2 /\\ x' = x + 1 /\\ UNCHANGED y\nInv == x < 1\n====",
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv");
    const result = cli.runCliWith(directory, [
      "-noGenerateSpecTE",
      "-metadir",
      join(directory, "meta"),
      "-dumpTrace",
      "json",
      "trace.json",
      "M",
    ]);
    const trace = readFileSync(join(directory, "trace.json"), "utf8");
    rmSync(directory, { recursive: true });
    expect([result.status, trace]).toEqual([
      12,
      '{"counterexample":{"action":[[[1,{"x":0,"y":5}],{"name":"Next","location":{"beginLine":5,"beginColumn":9,"endLine":5,"endColumn":42,"module":"M"}},[2,{"x":1,"y":5}]]],"state":[[1,{"x":0,"y":5}],[2,{"x":1,"y":5}]]},"vars":["x","y"]}',
    ]);
  });
});

describe("the CLI requires the CommunityModules module of a -dumpTrace format before it starts, as TLC 40a7882 does", () => {
  const runDumpTrace = (args: string[], options: { isIoUtilsPresent: boolean }) => {
    const directory = mkdtempSync(join(tmpdir(), "dump-trace-"));
    writeFileSync(
      join(directory, "M.tla"),
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nInv == x < 1\n====",
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv");
    if (options.isIoUtilsPresent) {
      writeFileSync(join(directory, "IOUtils.tla"), "---- MODULE IOUtils ----\n====");
    }
    const result = cli.runCliWith(directory, [...args, "-metadir", join(directory, "meta"), "M"]);
    rmSync(directory, { recursive: true });
    return result;
  };

  const getMessage = (format: string, module: string) =>
    `-dumpTrace ${format} requires the CommunityModules (https://github.com/tlaplus/CommunityModules) on the classpath, but TLC cannot find its module ${module}.`;

  it.each([
    [["-dumpTrace", "tla", "t.out"], false, getMessage("tla", "IOUtils")],
    [["-dumpTrace", "TLCTESPEC", "t.out"], false, getMessage("tlcTESpec", "IOUtils")],
    [["-dumpTrace", "dot", "t.out"], false, getMessage("dot", "GraphViz")],
    [["-dumpTrace", "cbor", "t.out"], false, getMessage("cbor", "CBOR")],
    [["-simulate", "-dumpTrace", "tlcaction", "t.out"], false, getMessage("tlcaction", "IOUtils")],
    [
      ["-dumpTrace", "json", "j.out", "-dumpTrace", "tlcplain", "t.out"],
      false,
      getMessage("tlcplain", "IOUtils"),
    ],
    [
      ["-dumpTrace", "tla", "t.out", "-dumpTrace", "dot", "d.out"],
      true,
      getMessage("dot", "GraphViz"),
    ],
  ])("fails for %j, with IOUtils next to the spec: %s", (args, isIoUtilsPresent, message) => {
    const result = runDumpTrace(args, { isIoUtilsPresent });
    expect([result.status, result.stdout.split("\n").slice(1, -2)]).toEqual([
      150,
      ["Error: Parsing or semantic analysis failed.", message],
    ]);
  });

  it("frames the failure as message 2171 under -tool", () => {
    const result = runDumpTrace(["-tool", "-dumpTrace", "dot", "t.out"], {
      isIoUtilsPresent: false,
    });
    expect([result.status, result.stdout]).toEqual([
      150,
      expect.stringContaining(
        `\n@!@!@STARTMSG 2171:1 @!@!@\nParsing or semantic analysis failed.\n${getMessage("dot", "GraphViz")}\n@!@!@ENDMSG 2171 @!@!@\n@!@!@STARTMSG 2186:0 @!@!@\nFinished in `,
      ),
    ]);
  });
});

describe("the CLI fails to open a file as TLC does", () => {
  const getSerialize = (payload: string, path: string, openOptions: string) =>
    `Serialize(<<${payload}>>, "${path}", [format |-> "NDJSON", charset |-> "UTF-8", openOptions |-> <<${openOptions}>>])`;

  const runAssumption = (expression: string) => {
    const directory = mkdtempSync(join(tmpdir(), "open-"));
    writeFileSync(
      join(directory, "IOUtils.tla"),
      "---- MODULE IOUtils ----\nLOCAL INSTANCE Integers\nSerialize(value, dest, options) ==\n  CHOOSE r \\in [exitValue : Int, stdout : STRING, stderr : STRING] : TRUE\n====",
    );
    writeFileSync(join(directory, "f.txt"), "x\n");
    mkdirSync(join(directory, "d2"));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Integers, TLC, Json, IOUtils\nVARIABLE x\nASSUME PrintT(${expression})\nInit == x = 0\nNext == x' = x\n====`,
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next");
    const result = cli.runCliWith(directory, ["M.tla"]);
    rmSync(directory, { recursive: true });
    return result;
  };

  it.each([
    [
      getSerialize("1", "d/s.json", '"CREATE", "WRITE"'),
      "java.nio.file.NoSuchFileException: d/s.json",
    ],
    [
      getSerialize("Nat", "d/s.json", '"CREATE", "WRITE"'),
      "java.nio.file.NoSuchFileException: d/s.json",
    ],
    [getSerialize("1", "d/s.json", ""), "java.nio.file.NoSuchFileException: d/s.json"],
    [
      getSerialize("1", "f.txt/s.json", '"CREATE", "WRITE"'),
      "java.nio.file.FileSystemException: f.txt/s.json: Not a directory",
    ],
    [
      getSerialize("1", "f.txt/s.json", '"WRITE"'),
      "java.nio.file.FileSystemException: f.txt/s.json: Not a directory",
    ],
    [
      getSerialize("1", "d2", '"CREATE", "WRITE"'),
      "java.nio.file.FileSystemException: d2: Is a directory",
    ],
    ['JsonDeserialize("f.txt/s.json")', "f.txt/s.json (Not a directory)"],
    ['JsonDeserialize("d2")', "d2 (Is a directory)"],
  ])("reports %s with the exception its Java method opens the file with", (expression, error) => {
    const result = runAssumption(expression);
    expect([result.status, result.stdout]).toEqual([
      10,
      expect.stringContaining(`but it produced the following error:\n${error}\n`),
    ]);
  });

  it("fails to open the file before it converts the value, as TLC's textSerialize does", () => {
    const result = runAssumption(
      getSerialize("[s \\in SUBSET {1} |-> PrintT(s)]", "d/s.json", '"CREATE"'),
    );
    expect([result.status, /^\{1\}$/m.test(result.stdout), result.stdout]).toEqual([
      10,
      false,
      expect.stringContaining("error:\njava.nio.file.NoSuchFileException: d/s.json\n"),
    ]);
  });

  it.each(["JsonSerialize", "ndJsonSerialize"])(
    "fails to open the file before %s converts the value, as TLC's FileWriter does",
    (operator) => {
      const result = runAssumption(`${operator}("d2", <<[s \\in SUBSET {1} |-> PrintT(s)]>>)`);
      expect([result.status, /^\{1\}$/m.test(result.stdout), result.stdout]).toEqual([
        10,
        false,
        expect.stringContaining("error:\nd2 (Is a directory)\n"),
      ]);
    },
  );
});

it.each<[string, string, string, string[], string[]]>([
  [
    "the VIEW fails on",
    "x' = x + 1",
    "VIEW Failing",
    [],
    ["State 1", "/\\ x = 0", "/\\ y = 7", "State 2", "/\\ x = 1", "State 3", "/\\ x = 2"],
  ],
  [
    "the VIEW fails on, with an ALIAS",
    "x' = x + 1",
    "VIEW Failing\nALIAS Alias",
    [],
    ["State 1", "/\\ y = 7", "/\\ x = 0", "State 2", "/\\ x = 1", "State 3", "/\\ x = 2"],
  ],
  [
    "leaves x unassigned, under -coverage",
    "IF x < 2 THEN x' = x + 1 ELSE TRUE",
    "",
    ["-coverage", "1"],
    [
      "State 1",
      "/\\ x = 0",
      "/\\ y = 7",
      "State 2",
      "/\\ x = 1",
      "State 3",
      "/\\ x = 2",
      "State 4",
      "/\\ x = null",
      "/\\ y = 7",
    ],
  ],
])(
  "prints with -difftrace only what changed in the state before a successor that %s, as TLC does",
  (_name, next, config, flags, expected) => {
    const directory = mkdtempSync(join(tmpdir(), "diff-failed-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Integers, Sequences\nVARIABLES x, y\nInit == x = 0 /\\ y = 7\nNext == (${next}) /\\ y' = y\nFailing == <<1, 2, 3>>[x + 1]\nAlias == [y |-> y, x |-> x]\n====\n`,
    );
    writeFileSync(join(directory, "M.cfg"), `INIT Init\nNEXT Next\n${config}\n`);
    const result = cli.runCliWith(directory, [
      "-difftrace",
      "-noGenerateSpecTE",
      ...flags,
      "M.tla",
    ]);
    expect([result.status, result.stdout.match(/^(?:State \d+|\/\\ .*)/gm)]).toEqual([
      75,
      expected,
    ]);
  },
);

it.each<[string, string, string[], number, string[]]>([
  [
    "Printed",
    "INVARIANT Inv",
    ["-simulate", "num=1"],
    12,
    [
      '<<"view", 0>>',
      '<<"view", 0>>',
      "State 1",
      "0",
      '<<"view", 1>>',
      '<<"view", 1>>',
      "State 2",
      "1",
      '<<"view", 2>>',
      '<<"view", 2>>',
      "State 3",
      "2",
    ],
  ],
  [
    "Printed",
    "PROPERTY Live",
    ["-simulate", "num=1", "-depth", "5"],
    13,
    [
      '<<"view", 0>>',
      '<<"view", 0>>',
      "State 1",
      "0",
      '<<"view", 1>>',
      '<<"view", 1>>',
      "State 2",
      "1",
      '<<"view", 2>>',
      '<<"view", 2>>',
      "State 3",
      "2",
      '<<"view", 2>>',
      '<<"view", 0>>',
    ],
  ],
  [
    "Printed",
    "INVARIANT Inv",
    ["-dfid", "3"],
    12,
    [
      '<<"view", 0>>',
      '<<"view", 0>>',
      "State 1",
      "0",
      '<<"view", 1>>',
      '<<"view", 1>>',
      "State 2",
      "1",
      '<<"view", 2>>',
      '<<"view", 2>>',
      "State 3",
      "2",
    ],
  ],
  [
    "Printed",
    "INVARIANT Inv\nALIAS Alias",
    ["-simulate", "num=1"],
    12,
    ["State 1", "z = 10", "State 2", "z = 11", "State 3", "z = 12"],
  ],
  [
    "Failing",
    "INVARIANT Inv\nALIAS Alias",
    ["-simulate", "num=1"],
    12,
    ["State 1", "z = 10", "State 2", "z = 11", "State 3", "z = 12"],
  ],
  [
    "FailingAtOnce",
    "INVARIANT Inv\nALIAS Alias",
    ["-simulate", "num=1"],
    12,
    ["State 1", "z = 10", "State 2", "z = 11", "State 3", "z = 12"],
  ],
])(
  "evaluates the VIEW %s that -view prints as often as TLC, with %j and %j",
  (view, config, flags, status, expected) => {
    const directory = mkdtempSync(join(tmpdir(), "view-printed-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 3\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nInv == x < 2\nLive == <>(x = 5)\nPrinted == IF PrintT(<<"view", x>>) THEN x ELSE 0\nFailing == <<5, 6>>[x + 1]\nFailingAtOnce == <<5, 6>>[x]\nAlias == [z |-> x + 10]\n====\n`,
    );
    writeFileSync(join(directory, "M.cfg"), `SPECIFICATION Spec\nVIEW ${view}\n${config}\n`);
    const result = cli.runCliWith(directory, ["-view", "-noGenerateSpecTE", ...flags, "M.tla"]);
    const trace = result.stdout.slice(result.stdout.search(/^Error: The /m));
    expect([result.status, trace.match(/^(?:State \d+|<<"view".*|\d+$|z = .*)/gm)]).toEqual([
      status,
      expected,
    ]);
  },
);

describe("the CLI fails to print an initial state through -view as TLC does", () => {
  const getUnexpected = (exception: string, message: string) =>
    `Error: TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a ${exception}\n: ${message}\n`;
  const errors: [string, string][] = [
    ["DivView", getUnexpected("tlc2.tool.EvalException", "The second argument of \\div is 0.")],
    [
      "EqualView",
      getUnexpected(
        "java.lang.RuntimeException",
        'Attempted to check equality of integer 0 with non-integer:\n"a"',
      ),
    ],
    [
      "JsonView",
      "Error: Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.IValue tlc2.module.Json.deserialize(tlc2.value.impl.StringValue) throws java.io.IOException,\nbut it produced the following error:\nmissing.json (No such file or directory)\n",
    ],
  ];
  const modes = [[], ["-simulate", "num=1"], ["-dfid", "1"]];

  it.each(
    errors.flatMap((error): [string, string[], string][] =>
      modes.map((mode) => [error[0], mode, error[1]]),
    ),
  )(
    "reports %s failing on the state that a constraint failed on, under %j",
    (view, mode, error) => {
      const directory = mkdtempSync(join(tmpdir(), "view-print-"));
      writeFileSync(
        join(directory, "M.tla"),
        '---- MODULE M ----\nEXTENDS Naturals, TLC, Json\nVARIABLE x\nInit == x = 0\nNext == x\' = x\nBad == x \\in 1\nDivView == 1 \\div x\nEqualView == x = "a"\nJsonView == <<x, JsonDeserialize("missing.json")>>\n====\n',
      );
      writeFileSync(
        join(directory, "M.cfg"),
        `INIT Init\nNEXT Next\nCONSTRAINT Bad\nVIEW ${view}\n`,
      );
      const result = cli.runCliWith(directory, ["-view", ...mode, "M.tla"]);
      rmSync(directory, { recursive: true });
      expect([result.status, result.stdout]).toEqual([
        255,
        expect.stringContaining(`\n${error}Finished in `),
      ]);
    },
  );
});

it.each([
  [
    [],
    "Error: Successor state is not completely specified by the next-state action. The following variables are not defined: a, b.",
  ],
  [
    ["-dfid", "3"],
    "Error: Successor state is not completely specified by the next-state action. The following variables are not defined: a, b.",
  ],
  [
    ["-simulate", "num=1", "-depth", "3"],
    "Error: Successor state is not completely specified by the next-state action. The following variables are not defined: a, b.",
  ],
  [
    ["-config", "Trace.cfg"],
    "In evaluating TLCExt!Trace, the state is not completely specified yet (variables a, b, y undefined).",
  ],
])(
  "lists the unassigned variables by name under %j, as TLC's TLCStateMut#getUnassigned does",
  (args, error) => {
    const directory = mkdtempSync(join(tmpdir(), "unassigned-"));
    writeFileSync(
      join(directory, "U.tla"),
      "---- MODULE U ----\nEXTENDS TLC, TLCExt\nVARIABLES y, b, a\nInit == y = 0 /\\ b = 0 /\\ a = 0\nNext == y' = 1\nTraceInit == PrintT(Trace) /\\ y = 0 /\\ b = 0 /\\ a = 0\n====\n",
    );
    writeFileSync(join(directory, "U.cfg"), "INIT Init\nNEXT Next\n");
    writeFileSync(join(directory, "Trace.cfg"), "INIT TraceInit\nNEXT Next\n");
    const result = cli.runCliWith(directory, [...args, "U.tla"]);
    rmSync(directory, { recursive: true });
    expect([
      result.status,
      result.stdout.split("\n").filter((line) => line.includes("not completely specified")),
    ]).toEqual([75, [error]]);
  },
);

describe("the CLI takes -checkpoint only where it writes no checkpoint", () => {
  it.each(["5", "30"])("rejects -checkpoint %s, as tla-ts doesn't write checkpoints", (minutes) => {
    const result = runCli("counter", "Counter", ["-noGenerateSpecTE", "-checkpoint", minutes]);
    expect([result.status, result.stdout]).toEqual([
      255,
      expect.stringContaining("\nError: tla-ts doesn't write checkpoints.\n"),
    ]);
  });

  it.each(["0", "134217728"])(
    "takes -checkpoint %s, whose interval of 0 milliseconds turns TLC's checkpoints off",
    (minutes) => {
      const result = runCli("counter", "Counter", ["-noGenerateSpecTE", "-checkpoint", minutes]);
      expect([result.status, result.stdout]).toEqual([
        11,
        expect.stringContaining("\nError: Deadlock reached.\n"),
      ]);
    },
  );
});

describe("the CLI writes no metadir", () => {
  it("checks the spec when -metadir names a file, where TLC can't make the directory and throws", () => {
    const directory = mkdtempSync(join(tmpdir(), "metadir-file-"));
    onTestFinished(() => rmSync(directory, { recursive: true, force: true }));
    const file = join(directory, "file");
    writeFileSync(file, "");
    const result = runCli("counter", "Counter", ["-noGenerateSpecTE", "-metadir", file]);
    expect([result.status, result.stdout]).toEqual([
      11,
      expect.stringContaining("\nError: Deadlock reached.\n"),
    ]);
  });
});

describe("the CLI rejects -recover", () => {
  it("names a directory that holds no checkpoint, where TLC throws a FileNotFoundException", () => {
    const result = runCli("counter", "Counter", ["-noGenerateSpecTE", "-recover", "nowhere"]);
    expect([result.status, result.stdout]).toEqual([
      255,
      expect.stringContaining(
        "\nError: The directory nowhere holds no checkpoint to recover from.\n",
      ),
    ]);
  });
});

describe("the CLI reports a stack overflow while it prints a trace and keeps the verdict, as TLC does", () => {
  // TLC's search holds states nested 3,000 tuples deep, which its printer overflows.
  it("prints the counts and exits 12 when -difftrace overflows comparing states nested 3,000 tuples deep", () => {
    const directory = mkdtempSync(join(tmpdir(), "deep-difftrace-"));
    writeFileSync(
      join(directory, "M.tla"),
      `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == y' = y + 1 /\\ x' = ${"<< ".repeat(100)}x${" >>".repeat(100)}\nInv == y < 30\n====\n`,
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\n");
    const result = spawnSync(
      process.execPath,
      [DIST_CLI, "M.tla", "-difftrace", "-noGenerateSpecTE", "-metadir", join(directory, "states")],
      { cwd: directory, encoding: "utf8" },
    );
    rmSync(directory, { recursive: true });
    expect([result.status, result.stderr]).toEqual([12, ""]);
    expect(result.stdout).toContain("\nError: This was a Java StackOverflowError.");
    expect(result.stdout).toContain(
      "\n31 states generated, 31 distinct states found, 0 states left on queue.\nThe depth of the complete state graph search is 31.\n",
    );
  });
});

describe("the CLI reports a trace state longer than V8's strings and keeps the verdict", () => {
  it("prints the states before it and exits 12", () => {
    const directory = mkdtempSync(join(tmpdir(), "long-trace-"));
    writeFileSync(
      join(directory, "M.tla"),
      '---- MODULE M ----\nEXTENDS Naturals, Sequences\nVARIABLE x\nRECURSIVE Text(_)\nText(n) == IF n = 0 THEN "a" ELSE LET t == Text(n - 1) IN t \\o t\nInit == x = 0\nNext == x\' = x + 1\nInv == x < 1\nAlias == [x |-> x, text |-> IF x = 0 THEN <<>> ELSE <<Text(28), Text(28)>>]\n====\n',
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\nINVARIANT Inv\nALIAS Alias\n");
    const result = spawnSync(
      process.execPath,
      [DIST_CLI, "M.tla", "-noGenerateSpecTE", "-metadir", join(directory, "states")],
      { cwd: directory, encoding: "utf8" },
    );
    rmSync(directory, { recursive: true });
    expect([result.status, result.stderr]).toEqual([12, ""]);
    expect(result.stdout).toContain(
      "State 1: <Initial predicate>\n/\\ x = 0\n/\\ text = <<>>\n\nError: tla-ts can't print the rest of the trace: the text of its next state passes V8's maximum string length of 2^29 - 24 characters\n",
    );
    expect(result.stdout).toContain(
      "\n2 states generated, 2 distinct states found, 0 states left on queue.\n",
    );
  });
});

describe("the CLI stops at a state of a lasso that it can't print, as TLC's LiveCheck#check does", () => {
  it("prints the states before it and the error, and exits 1 without a summary", () => {
    const directory = mkdtempSync(join(tmpdir(), "unprintable-lasso-"));
    writeFileSync(
      join(directory, "M.tla"),
      '---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ x\' = 1\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nProp == <>(x = 7)\nAl == [x |-> IF x = 0 THEN 0 ELSE {{"a"}, {2}}]\n====\n',
    );
    writeFileSync(
      join(directory, "M.cfg"),
      "SPECIFICATION Spec\nPROPERTY Prop\nALIAS Al\nCHECK_DEADLOCK FALSE\n",
    );
    const result = spawnSync(
      process.execPath,
      [DIST_CLI, "M.tla", "-noGenerateSpecTE", "-metadir", join(directory, "states")],
      { cwd: directory, encoding: "utf8" },
    );
    rmSync(directory, { recursive: true });
    expect([result.status, result.stderr]).toEqual([1, ""]);
    expect(result.stdout.slice(result.stdout.indexOf("State 1:")).trimEnd()).toBe(
      'State 1: <Initial predicate>\nx = 0\n\nError: TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to compare integer 2 with non-integer:\n"a"',
    );
  });
});

describe("the CLI checks with -workers as TLC does with one worker", () => {
  it.each([
    ["Admitted", "Admitted", 1, 0],
    ["Admitted", "Admitted", 4, 0],
    ["Interpreted", "Interpreted", 1, 0],
    ["Interpreted", "Interpreted", 4, 0],
    ["Fallback", "Fallback", 1, 0],
    ["Fallback", "Fallback", 4, 0],
    ["Fallback", "FallbackInvariant", 1, 12],
    ["Fallback", "FallbackInvariant", 4, 12],
    ["Grid", "Grid", 1, 0],
    ["Grid", "Grid", 4, 0],
    ["Repeats", "Repeats", 1, 12],
    ["Repeats", "Repeats", 4, 12],
  ])("checks %s with %s.cfg and -workers %i", (name, config, workers, status) => {
    const result = runCli("tier-workers", name, [
      "-config",
      `${config}.cfg`,
      "-workers",
      String(workers),
      "-noGenerateSpecTE",
    ]);
    expect(result.status).toBe(status);
    expect(getSteadyLines(result.stdout)).toEqual(
      readFileSync(join(cli.fixtures, "tier-workers", `${config}.out`), "utf8").split("\n"),
    );
  });

  it("notes where -workers 4 checks with one worker, as -coverage makes it", () => {
    const getStderr = (flags: string[]) =>
      runCli("tier-workers", "Grid", [
        "-config",
        "Grid.cfg",
        "-workers",
        "4",
        ...flags,
        "-noGenerateSpecTE",
      ]).stderr;
    expect([getStderr([]), getStderr(["-coverage", "1"])]).toEqual([
      "",
      "Warning: tla-ts checks this model with one worker, as its workers can't share this search.\n",
    ]);
  });
});

describe("the CLI checks deeply nested values, as TLC does", () => {
  it("checks a variable that holds sets nested 2,000 deep", () => {
    const directory = mkdtempSync(join(tmpdir(), "deep-set-"));
    writeFileSync(
      join(directory, "DeepSet.tla"),
      "---- MODULE DeepSet ----\nEXTENDS Naturals\nCONSTANT C\nVARIABLES x, y\nInit == x = C /\\ y = 0\nNext == y' = y + 1 /\\ UNCHANGED x\nInv == y < 1\n====\n",
    );
    writeFileSync(
      join(directory, "DeepSet.cfg"),
      `CONSTANT C = ${"{".repeat(2000)}1${"}".repeat(2000)}\nINIT Init\nNEXT Next\nINVARIANT Inv\n`,
    );
    const result = spawnSync(
      process.execPath,
      [DIST_CLI, "DeepSet.tla", "-noGenerateSpecTE", "-metadir", join(directory, "states")],
      { cwd: directory, encoding: "utf8" },
    );
    rmSync(directory, { recursive: true });
    expect([result.status, result.stderr]).toEqual([12, ""]);
    expect(result.stdout).toContain("\nError: Invariant Inv is violated.\n");
    expect(result.stdout).toContain(
      "\n2 states generated, 2 distinct states found, 0 states left on queue.\n",
    );
  });
});

const TRACE_SPEC_FIXTURES = join(cli.fixtures, "trace-spec");

const GENERATED_DATE = /\\\* Generated on .*$/;

const readTraceSpecFixture = (name: string) =>
  readFileSync(join(TRACE_SPEC_FIXTURES, `${name}_TTrace.tla`), "utf8").replace(GENERATED_DATE, "");

const runCopiedFixture = (fixtures: string, name: string, args: string[], outputs: string[]) => {
  const directory = mkdtempSync(join(tmpdir(), "cli-fixture-"));
  copyFileSync(join(fixtures, `${name}.tla`), join(directory, `${name}.tla`));
  copyFileSync(join(fixtures, `${name}.cfg`), join(directory, `${name}.cfg`));
  const result = spawnSync(
    process.execPath,
    [DIST_CLI, `${name}.tla`, ...args, "-metadir", join(directory, "states")],
    { cwd: directory, encoding: "utf8" },
  );
  const written = outputs.map((output) => {
    const path = join(directory, output);
    return existsSync(path) ? readFileSync(path, "utf8") : undefined;
  });
  rmSync(directory, { recursive: true });
  return { result, written };
};

const runTraceSpecFixture = (name: string, module: string, args: string[]) => {
  const run = runCopiedFixture(
    TRACE_SPEC_FIXTURES,
    name,
    [...args, "-fp", "0", "-teSpecOutDir", `${module}.tla`],
    [`${module}.tla`],
  );
  return { result: run.result, written: run.written[0]?.replace(GENERATED_DATE, "") };
};

describe("the CLI writes the trace exploration spec in every mode, as TLC does", () => {
  it.each([
    ["-simulate", ["-simulate", "-depth", "10"]],
    ["-generate", ["-generate", "-depth", "10"]],
    ["-dfid", ["-dfid", "5"]],
  ])("writes TLC's spec for Safety under %s and prints its path last", (_mode, args) => {
    const run = runTraceSpecFixture("Safety", "te_out", [...args, "-seed", "0"]);
    expect([run.result.status, run.result.stdout.split("\n").slice(-2)]).toEqual([
      12,
      ["Trace exploration spec path: ./te_out.tla", ""],
    ]);
    expect(run.written).toBe(readTraceSpecFixture("Safety"));
  });
});

describe("the CLI sorts the records of a state once it prints it, as TLC's StatePrinter fingerprints it", () => {
  it("prints sorted a record a later simulated state shares, and writes TLC's spec", () => {
    const run = runTraceSpecFixture("Records", "te", ["-simulate", "-depth", "10", "-seed", "0"]);
    expect(run.result.stdout).toContain(
      "State 2: <Next line 5, col 9 to line 5, col 102 of module Records>\n/\\ n = 1\n/\\ q = [b |-> 1, a |-> 1]\n/\\ r = [b |-> 0, a |-> 0]\n\nState 3: <Next line 5, col 9 to line 5, col 102 of module Records>\n/\\ n = 2\n/\\ q = [a |-> 1, b |-> 1]\n/\\ r = [b |-> 1, a |-> 1]\n",
    );
    expect(run.written).toBe(readTraceSpecFixture("Records"));
  });

  it("writes TLC's spec under -dfid, with the successor outside the model sorted", () => {
    expect(runTraceSpecFixture("Records", "te", ["-dfid", "5"]).written).toBe(
      readTraceSpecFixture("Records"),
    );
  });

  it("evaluates a simulated state's ALIAS once the state before it prints, and writes each state as TLC records it", () => {
    const run = runTraceSpecFixture("Alias", "te", ["-simulate", "-depth", "10", "-seed", "0"]);
    expect(run.result.stdout).toContain(
      'State 3: <Next line 5, col 9 to line 5, col 98 of module Alias>\n/\\ r = [b |-> 1, a |-> 1]\n/\\ s = [b |-> 1, a |-> 1]\n/\\ q = <<[a |-> 0, b |-> 0], [b |-> 0, a |-> 0]>>\n/\\ n = 2\n/\\ t = "<<[a |-> 0, b |-> 0], [b |-> 0, a |-> 0]>>"\n\nState 4: <Next line 5, col 9 to line 5, col 98 of module Alias>\n/\\ r = [b |-> 2, a |-> 2]\n/\\ s = [b |-> 2, a |-> 2]\n/\\ q = <<[a |-> 1, b |-> 1], [b |-> 1, a |-> 1]>>\n/\\ n = 3\n/\\ t = "<<[a |-> 1, b |-> 1], [b |-> 1, a |-> 1]>>"\n',
    );
    expect(run.written).toBe(readTraceSpecFixture("Alias"));
  });
});

describe("the CLI writes the spec of the last trace under -continue", () => {
  it("writes the last of two simulated traces, where TLC's spec appends both", () => {
    const run = runTraceSpecFixture("Continue", "te", [
      "-simulate",
      "num=2",
      "-depth",
      "10",
      "-continue",
      "-generateSpecTE",
      "-seed",
      "1",
    ]);
    expect(run.written).toBe(
      readTraceSpecFixture("ContinueSimulation").replace(
        "    ([x |-> 0]),\n    ([x |-> 2]),\n",
        "",
      ),
    );
  });
});

describe("the CLI ends -simulate -continue with the status of its violations", () => {
  it.each([
    [
      "trace-spec",
      "Continue",
      "num=2",
      ["-depth", "10", "-seed", "1"],
      12,
      "Progress: 5 states checked, 2 traces generated (trace length: mean=0, var(x)=0, sd=0)",
    ],
    [
      "behavior-file",
      "Behaviors",
      "num=6",
      ["-depth", "8", "-seed", "3"],
      11,
      "Progress: 26 states checked, 6 traces generated (trace length: mean=3, var(x)=11, sd=3)",
    ],
  ])(
    "exits with the status of %s/%s's violations and prints no second summary, where TLC exits 0 and repeats it",
    (directory, name, count, args, status, progress) => {
      const run = runCopiedFixture(
        join(cli.fixtures, directory),
        name,
        ["-simulate", count, ...args, "-continue", "-noGenerateSpecTE"],
        [],
      );
      const lines = getSteadyLines(run.result.stdout);
      const end = lines.indexOf(progress);
      expect([run.result.status, lines.slice(end)]).toEqual([
        status,
        [progress, "Finished in _ at (_)", ""],
      ]);
    },
  );

  const invariant = "Error: Invariant Inv is violated.";
  const deadlock = "Error: Deadlock reached.";
  it.each([
    ["1", [invariant, deadlock, deadlock], 12],
    ["2", [deadlock, deadlock, invariant], 11],
  ])(
    "exits with the status of the first violation under seed %s, as the model checker does",
    (seed, errors, status) => {
      const run = runCopiedFixture(
        join(cli.fixtures, "tlc-continue"),
        "MixedErrors",
        ["-simulate", "num=3", "-depth", "5", "-seed", seed, "-continue", "-noGenerateSpecTE"],
        [],
      );
      expect([
        run.result.status,
        run.result.stdout.split("\n").filter((line) => line === invariant || line === deadlock),
      ]).toEqual([status, errors]);
    },
  );
});

describe("the CLI writes the action graph of -simulate stats=, as TLC does", () => {
  it.each(["basic", "full"])("writes TLC's %s graph of Mutex's behaviors", (statistics) => {
    const fixtures = join(cli.fixtures, "mutex");
    const run = runCopiedFixture(
      fixtures,
      "Mutex",
      ["-simulate", `num=5,stats=${statistics}`, "-depth", "10", "-seed", "0"],
      ["Mutex_actions.dot"],
    );
    expect([run.result.status, ...run.written]).toEqual([
      0,
      readFileSync(join(fixtures, `Mutex_actions_${statistics}.dot`), "utf8"),
    ]);
  });

  it("labels an unnamed action by its location and leaves an unnamed initial predicate unfilled", () => {
    const fixtures = join(cli.fixtures, "action-graph");
    const run = runCopiedFixture(
      fixtures,
      "UnnamedActions",
      ["-simulate", "num=4,stats=basic", "-depth", "6", "-seed", "2"],
      ["UnnamedActions_actions.dot"],
    );
    expect([run.result.status, ...run.written]).toEqual([
      0,
      readFileSync(join(fixtures, "UnnamedActions_actions_basic.dot"), "utf8"),
    ]);
  });

  const unwritable = "Error: Unable to write to file Mutex_actions.dot";
  const reporterDied = [
    "@!@!@STARTMSG 2124:2 @!@!@",
    "Progress report thread died.",
    "@!@!@ENDMSG 2124 @!@!@",
  ];
  it.each([
    [
      "num=5,stats=basic",
      [],
      [
        "Progress: 52 states checked, 5 traces generated (trace length: mean=10, var(x)=0, sd=0)",
        unwritable,
        "TLC Bug: Progress report thread died.",
        unwritable,
        "TLC Bug: Progress report thread died.",
        "The number of states generated: 52",
      ],
    ],
    ["num=5,stats=full", ["-tool"], [unwritable, ...reporterDied, unwritable, ...reporterDied]],
  ])(
    "reports both failed writes under %s %j and goes on, as TLC does",
    (options, mode, expected) => {
      const fixtures = join(cli.fixtures, "mutex");
      const directory = mkdtempSync(join(tmpdir(), "action-graph-"));
      copyFileSync(join(fixtures, "Mutex.tla"), join(directory, "Mutex.tla"));
      copyFileSync(join(fixtures, "Mutex.cfg"), join(directory, "Mutex.cfg"));
      mkdirSync(join(directory, "Mutex_actions.dot"));
      const result = spawnSync(
        process.execPath,
        [
          DIST_CLI,
          "Mutex.tla",
          "-simulate",
          options,
          "-depth",
          "10",
          "-seed",
          "0",
          ...mode,
          "-metadir",
          join(directory, "states"),
        ],
        { cwd: directory, encoding: "utf8" },
      );
      rmSync(directory, { recursive: true });
      const lines = result.stdout.split("\n");
      const start = lines.indexOf(expected[0]);
      expect([result.status, lines.slice(start, start + expected.length)]).toEqual([0, expected]);
    },
  );
});

describe("the CLI writes the behaviors of -simulate file=, as TLC does", () => {
  it("writes each behavior that ends without an error, numbered among all behaviors and without stuttering", () => {
    const behaviors = ["t_0_0", "t_0_1", "t_0_2", "t_0_3", "t_0_4", "t_0_5"];
    const run = runCopiedFixture(
      join(cli.fixtures, "behavior-file"),
      "Behaviors",
      ["-simulate", "num=6,file=t", "-depth", "8", "-seed", "3", "-continue"],
      behaviors,
    );
    expect(run.written).toEqual(
      behaviors.map((behavior) =>
        behavior === "t_0_2" || behavior === "t_0_5"
          ? `---------------- MODULE ${behavior} -----------------\n\\* <Init line 4, col 9 to line 4, col 20 of module Behaviors>\nSTATE_1 == \nx = 1\n\n\n\\* <Next line 6, col 12 to line 6, col 26 of module Behaviors>\nSTATE_2 == \nx = 5\n\n\n=================================================\n`
          : undefined,
      ),
    );
  });

  it("learns from each whole behavior under sched=rl, where TLC's RLSimulationWorker throws a NullPointerException", () => {
    const run = runCopiedFixture(
      join(cli.fixtures, "behavior-file"),
      "Learning",
      ["-simulate", "sched=rl,num=8,file=t", "-depth", "8", "-seed", "1"],
      ["t_0_0"],
    );
    expect([
      run.result.status,
      run.result.stdout.split("\n").findLast((line) => line.startsWith("Progress: ")),
      ...run.written,
    ]).toEqual([
      0,
      "Progress: 54 states checked, 8 traces generated (trace length: mean=6, var(x)=3, sd=2)",
      "---------------- MODULE t_0_0 -----------------\n\\* <Init line 4, col 9 to line 4, col 13 of module Learning>\nSTATE_1 == \nx = 0\n\n\n\\* <Next line 6, col 12 to line 6, col 30 of module Learning>\nSTATE_2 == \nx = 1\n\n\n=================================================\n",
    ]);
  });

  it("reports a behavior it can't write as TLC's FileNotFoundException", () => {
    const run = runCopiedFixture(
      join(cli.fixtures, "mutex"),
      "Mutex",
      ["-simulate", "num=2,file=nodir/tr", "-depth", "2", "-seed", "0"],
      [],
    );
    const lines = run.result.stdout.split("\n");
    const start = lines.indexOf("Error: Unable to write to file nodir/tr_0_0");
    expect([run.result.status, lines.slice(start, start + 7)]).toEqual([
      255,
      [
        "Error: Unable to write to file nodir/tr_0_0",
        "Error: TLC threw an unexpected exception.",
        "This was probably caused by an error in the spec or model.",
        "See the User Output or TLC Console for clues to what happened.",
        "The exception was a java.io.FileNotFoundException",
        ": nodir/tr_0_0 (No such file or directory)",
        "Error: The behavior up to this point is:",
      ],
    ]);
  });
});

describe("the CLI checks a spec when -Djava.io.tmpdir is missing", () => {
  const getModule = (extendees: string[]) =>
    [
      "---- MODULE M ----",
      ...extendees.map((name) => `EXTENDS ${name}`),
      "VARIABLE x",
      "Init == x = 0",
      "Next == UNCHANGED x",
      "====",
    ].join("\n");

  it.each([
    ["prints TLC's NoSuchFileException for a spec without standard modules", [], [], true],
    // Deviation from TLC: TLC fails with a NullPointerException at Naturals and exits with 150.
    ["prints TLC's NoSuchFileException and reads Naturals", ["Naturals"], [], true],
    [
      "prints nothing under TLC 1.7.4, which creates no directory",
      [],
      ["-Dtla-ts.tlc=1.7.4"],
      false,
    ],
    // Deviation from TLC: TLC 1.7.4 can't copy Naturals into the directory and exits with 150.
    ["reads Naturals under TLC 1.7.4", ["Naturals"], ["-Dtla-ts.tlc=1.7.4"], false],
  ])("%s", (_name, extendees, properties, isExceptionPrinted) => {
    const base = mkdtempSync(join(tmpdir(), "missing-tmpdir-"));
    writeFileSync(join(base, "M.tla"), getModule(extendees));
    writeFileSync(join(base, "M.cfg"), "INIT Init\nNEXT Next");
    const temporary = join(base, "missing");
    const result = cli.runCliWith(base, [
      `-Djava.io.tmpdir=${temporary}`,
      ...properties,
      "tlc2.TLC",
      "-noGenerateSpecTE",
      "M.tla",
    ]);
    rmSync(base, { recursive: true });
    expect([result.status, result.stdout, result.stderr.replace(/tlc-\d+/, "tlc-N")]).toEqual([
      0,
      expect.stringContaining("Model checking completed. No error has been found."),
      isExceptionPrinted ? `java.nio.file.NoSuchFileException: ${temporary}/tlc-N\n` : "",
    ]);
  });
});

describe("the CLI gives TLCGet the system properties of its Java launch, as TLC's System#getProperty does", () => {
  const files = {
    "P.tla": [
      "---- MODULE P ----",
      "EXTENDS Naturals, TLC",
      "VARIABLE x",
      'ASSUME PrintT(<<TLCGet("-Dfoo"), TLCGet("-Dempty"), TLCGet("-Dunset"), TLCGet("-DTLA-Library")>>)',
      'ASSUME TLCSet("-Dset", "later") /\\ TLCSet("-Dfoo", 3) /\\ PrintT(<<TLCGet("-Dset"), TLCGet("-Dfoo")>>)',
      "Init == x = 0",
      "Next == x < 2 /\\ x' = x + 1",
      'Inv == x < 2 \\/ TLCGet("-Dbar") = "baz"',
      "====",
    ].join("\n"),
    "P.cfg": ["INIT Init", "NEXT Next", "INVARIANT Inv", "CHECK_DEADLOCK FALSE"].join("\n"),
  };
  const simulate = ["-simulate", "num=1", "-depth", "5"];
  const set = ["-Dfoo=bar", "-Dempty", "-Dbar=baz", "-Dbar=qux", "-DTLA-Library=/nonexistent"];
  const setLines = ['<<"bar", "", "-Dunset", "/nonexistent">>', '<<"\\"later\\"", "3">>'];
  const unset = ["-Dfoo=bar", "-Dbar=baz"];
  const unsetLines = ['<<"bar", "-Dempty", "-Dunset", "-DTLA-Library">>', '<<"\\"later\\"", "3">>'];

  it.each([
    ["checks", set, [], 12, [...setLines, "Error: Invariant Inv is violated."]],
    ["simulates", set, simulate, 12, [...setLines, "Error: Invariant Inv is violated."]],
    ["checks", unset, [], 0, [...unsetLines, "Model checking completed. No error has been found."]],
    ["simulates", unset, simulate, 0, [...unsetLines, "The number of states generated: 3"]],
  ])("when it %s with %j", (_mode, properties, modeArgs, status, lines) => {
    const directory = mkdtempSync(join(tmpdir(), "properties-"));
    for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
    const result = cli.runCliWith(directory, [
      ...properties,
      "tlc2.TLC",
      "-workers",
      "1",
      "-noGenerateSpecTE",
      ...modeArgs,
      "P",
    ]);
    rmSync(directory, { recursive: true });
    expect([result.status, result.stdout.split("\n")]).toEqual([
      status,
      expect.arrayContaining(lines),
    ]);
  });
});

describe("the CLI leaves a missing -Djava.io.tmpdir uncreated, as TLC does", () => {
  it("checks the spec without a compile cache", () => {
    const base = mkdtempSync(join(tmpdir(), "missing-tmpdir-"));
    writeFileSync(
      join(base, "M.tla"),
      "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\n====",
    );
    writeFileSync(join(base, "M.cfg"), "INIT Init\nNEXT Next");
    const temporary = join(base, "missing");
    const result = cli.runCliWith(base, [`-Djava.io.tmpdir=${temporary}`, "tlc2.TLC", "M.tla"]);
    const isCreated = existsSync(temporary);
    rmSync(base, { recursive: true });
    expect([result.status, isCreated]).toEqual([0, false]);
  });
});

describe("the CLI asks for a bug report when tla-ts itself crashes", () => {
  const PLANTED = [
    'import fs from "node:fs";',
    "const read = fs.readFileSync;",
    "fs.readFileSync = function (path, ...rest) {",
    '  if (/(M\\.tla|p\\.ts)$/.test(String(path))) throw new Error("planted failure");',
    "  return read.call(this, path, ...rest);",
    "};",
  ].join("\n");

  const runIn = (file: string, preload: string[]) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-crash-"));
    onTestFinished(() => rmSync(directory, { recursive: true }));
    writeFileSync(
      join(directory, "M.tla"),
      "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====\n",
    );
    writeFileSync(join(directory, "M.cfg"), "INIT Init\nNEXT Next\n");
    writeFileSync(join(directory, "p.ts"), "export const f = (a: boolean): boolean => a;\n");
    writeFileSync(join(directory, "planted.mjs"), PLANTED);
    return spawnSync(process.execPath, [...preload, DIST_CLI, "-noGenerateSpecTE", file], {
      cwd: directory,
      encoding: "utf8",
    });
  };

  it.each(["M.tla", "p.ts"])(
    "prints the error and a prefilled issue link when %s's run throws",
    (file) => {
      const result = runIn(file, ["--import", "./planted.mjs"]);
      const link = result.stderr.split("\n").find((line) => line.startsWith("https://"));
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Error: planted failure");
      expect(result.stderr).toContain("tla-ts crashed. This is a bug in tla-ts.");
      const query = new URL(link ?? "").searchParams;
      expect(query.get("title")).toBe("Crash: Error: planted failure");
      expect(query.get("body")).toContain(`Command: \`tla-ts -noGenerateSpecTE ${file}\``);
    },
  );

  it("asks for no report when the run ends normally", () => {
    const result = runIn("M.tla", []);
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain("tla-ts crashed");
  });
});
