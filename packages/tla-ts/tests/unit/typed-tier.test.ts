import { existsSync, readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, type CheckProgress, formatValue } from "../../src";
import { checkSequentially, type SearchStatistics } from "../../src/check";
import { checkWithClock } from "../../src/parallel";
import { UNEXPECTED_EXCEPTION, WRONG_INVOCATION_EXCEPTION } from "../../src/errors";
import { getActualProbability } from "../../src/tlc/summary";
import { checkOnTier, formatCallStackLines } from "./check-harness";

const FIXTURES = join(import.meta.dirname, "../fixtures/typed-tier");

// TLC's default set bound, given explicitly, keeps the search on the interpreter.
const INTERPRETED_SET_SIZE = 1_000_000;

const SET_BOUND_FAILURE = `${WRONG_INVOCATION_EXCEPTION}Attempted to construct a set with too many elements (>1000000).`;

const RAISED_SET_BOUND_FAILURE = SET_BOUND_FAILURE.replace("1000000", "1000001");

const getModuleLoader = (directory: string) => (module: string) => {
  const path = join(directory, `${module}.tla`);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
};

const readFixture = (directory: string, name: string) => ({
  source: readFileSync(join(directory, `${name}.tla`), "utf8"),
  config: readFileSync(join(directory, `${name}.cfg`), "utf8"),
  loadModule: getModuleLoader(directory),
});

const getPrintedLines = async (directory: string, name: string, options: { isTyped: boolean }) => {
  const lines: string[] = [];
  await check({
    ...readFixture(directory, name),
    maxSetSize: options.isTyped ? undefined : INTERPRETED_SET_SIZE,
    onPrint: (line) => lines.push(String(line)),
  });
  return lines;
};

const checkFixture = (
  name: string,
  options: { isWarningEnabled: boolean; isTyped?: boolean },
  maxSetSize = options.isTyped !== false ? undefined : INTERPRETED_SET_SIZE,
) =>
  check({ ...readFixture(FIXTURES, name), isWarningEnabled: options.isWarningEnabled, maxSetSize });

const getAccessModule = (variables: string, spec: string) => `---- MODULE Access ----
EXTENDS Integers, FiniteSets, TLC
VARIABLE ${variables}
Users == {"u1", "u2"}
Areas == {"chat", "files"}
Levels == {"none", "read", "write"}
${spec}
====`;

describe("typed tier matches TLC", () => {
  it.each([
    ["ForallBranches", 10],
    ["LetBranches", 6],
    ["ArgumentBranches", 6],
    ["Arithmetic", 269],
    ["MixedValues", 109],
    ["SequenceOperators", 15],
    ["SubsetBounds", 881],
    ["RefinedBounds", 158],
    ["RepeatedActions", 547],
    ["FunctionDefinitions", 5533],
    ["SortedSequences", 3637],
    ["SymmetricProcesses", 553],
    ["SymmetricFunctions", 1361],
    ["SymmetricCounters", 1102],
    ["SubsetOrder", 20],
    ["SubsetUnions", 1033],
    ["ActionProperties", 34],
    ["RecordMembership", 18],
    ["MaskGroups", 97],
    ["UnionSets", 1417],
    ["UnionMembership", 161],
    ["SubsetMembership", 161],
    ["InitialComparers", 4],
    ["LateFields", 45],
    ["PrimedDefinitions", 129],
    ["IntervalSequences", 110],
    ["NullableRecords", 121],
    ["CaseArms", 13],
    ["LetInit", 88],
    ["AssertHolds", 46],
    ["SparseLog", 666],
    ["SparseSymmetry", 109],
    ["FlattenChunks", 293],
    ["FilteredMembership", 280],
    ["RecordBounds", 215],
    ["RecordFieldOrder", 11],
    ["RecordSetValues", 43],
    ["SparseHistory", 79],
    ["StringFields", 97],
    ["PrimedLets", 69],
    ["EmptyReplies", 63],
    ["EnabledGuards", 14],
    ["IntegerUnions", 124],
    ["ProjectedViews", 23],
    ["SymmetricViews", 41],
    ["OptionValues", 35],
    ["SymmetricOptions", 145],
    ["RecordBags", 32],
    ["BoundOrder", 9],
    ["MessageBags", 41],
    ["BagDifferences", 41],
    ["SparseSequences", 1063],
    ["LateSparseSequences", 1063],
    ["SparseConstructions", 11],
    ["RecursiveOperators", 441],
    ["GameOfLife", 1024],
    ["LoopArguments", 31],
    ["AsymmetricViews", 11],
    ["SubSeqPrefixes", 1149],
    ["SingletonSets", 29],
    ["MappedDuplicates", 22],
    ["ScrambledImages", 21],
    ["SparseBags", 13],
    ["PartialSteps", 4],
    ["FairProcesses", 55],
    ["PermutedSchedules", 85],
    ["InfiniteDifference", 8],
    ["HeterogeneousTuples", 52],
    ["SymmetricTuples", 289],
    ["FiniteChecks", 4],
    ["ProductSets", 1159],
    ["RecordMerge", 15],
    ["GuessedFunctions", 29],
    ["ValueOverride", 9],
    ["NestedFolds", 233],
    ["DomainFunctions", 41],
    ["SubsetDifference", 14],
    ["EmptyResponses", 19],
    ["MissingSegments", 145],
    ["SymmetricOrbits", 9361],
    ["SymmetricRotations", 2971],
    ["LetFunctionWays", 235],
    ["RecursiveMessages", 481],
    ["SymmetricMessages", 91],
    ["StreamedSteps", 37],
    ["ConstantFunctions", 20001],
    ["MappedInstance", 145],
    ["PairedFunctions", 1601],
    ["InfiniteSubsets", 385],
    ["AssignedPrimes", 13],
    ["SubstitutedConstants", 13],
    ["EnabledSubstitution", 14],
    ["SharedArguments", 41],
    ["PrimedExpressions", 19],
    ["Powers", 31],
    ["PrimedEnabled", 4],
    ["PrimedEnabledDef", 4],
    ["EnabledAfterStep", 9],
    ["UnusedInstance", 12],
    ["ProductPairs", 7],
    ["LetRecursion", 23],
    ["ZeroBasedFunctions", 37],
    ["BoundedQueues", 55],
    ["TupleFunctions", 14],
    ["PendingRequests", 2523],
    ["SwappedValues", 3],
    ["QueuedPairs", 353],
    ["SharedStepAtoms", 14],
    ["InstancedSpec", 12],
    ["InitialFunctions", 3456],
    ["InitialFilters", 288],
    ["InlineChain", 4],
    ["AssumedClosure", 5],
    ["AssumedPaths", 5],
    ["LoopDependentBounds", 3],
    ["StepLoopBounds", 541],
    ["ConstantTables", 151],
    ["FairDisjuncts", 337],
    ["ScalarMemberships", 96],
  ])("counts each successor TLC generates in %s", async (name, generatedStates) => {
    const results = await Promise.all([
      checkFixture(name, { isWarningEnabled: false }),
      checkFixture(name, { isWarningEnabled: true }),
    ]);
    expect(results.map((result) => result.generatedStates)).toEqual([
      generatedStates,
      generatedStates,
    ]);
  });

  it.each([
    ["ActionFails", "liveness-violation", "Falls"],
    ["InitialFails", "liveness-violation", "StartsLow"],
    ["InstancedProcesses", "liveness-violation", "Visits"],
    ["UnionOutside", "invariant-violation", "TypeOK"],
    ["SubsetOutside", "invariant-violation", "TypeOK"],
    ["PrimedShrinks", "liveness-violation", "Shrinks"],
    ["NullableOutside", "invariant-violation", "Low"],
    ["NullableDomain", "error", undefined],
    ["AssertFails", "error", undefined],
    ["SparseMissing", "error", undefined],
    ["SparseSuffix", "error", undefined],
    ["TupleLengths", "error", undefined],
    ["TupleWidening", "error", undefined],
    ["UnassignedSubscript", "error", undefined],
    ["OperatorDomains", "error", undefined],
    ["SubSeqRanges", "error", undefined],
    ["MissingFields", "error", undefined],
    ["MissingSegmentRead", "error", undefined],
    ["UnenumerableImages", "error", undefined],
    ["TupleDomain", "error", undefined],
    ["EmptyMembership", "error", undefined],
  ])("reports the property %s violates, as TLC does", async (name, status, property) => {
    const result = await checkFixture(name, { isWarningEnabled: true });
    expect([result.status, result.violation?.name]).toEqual([status, property]);
  });

  it.each([
    "DeadlockedCounters",
    "SymmetricDeadlock",
    "ShallowDeadlock",
    "ConstrainedDeadlock",
    "ProjectedDeadlock",
  ])("reports the deadlock in %s as the interpreter does", async (name) => {
    const [typed, interpreted] = await Promise.all([
      checkFixture(name, { isWarningEnabled: true }),
      checkFixture(name, { isWarningEnabled: true, isTyped: false }),
    ]);
    expect(typed).toEqual(interpreted);
  });

  it.each([
    ["ViolatedCounters", "invariant-violation", "Bounded", [36, 16, 2, 6, 6]],
    ["ConstrainedViolation", "invariant-violation", "Low", [13, 9, 3, 4, 4]],
    ["LiveViolation", "invariant-violation", "Short", [21, 12, 1, 6, 6]],
    ["SymmetricViolation", "invariant-violation", "Few", [20, 9, 1, 6, 6]],
    ["ViolatedStep", "liveness-violation", "Monotone", [37, 23, 3, 8, 8]],
    ["SubsetUnionViolation", "invariant-violation", "Small", [13, 13, 10, 3, 3]],
    ["ConjunctChecks", "invariant-violation", "Invariant", [34, 19, 1, 7, 8]],
    ["BoundedZeroSequences", "invariant-violation", "Short", [15, 15, 7, 4, 4]],
    ["MappedUnions", "invariant-violation", "Apart", [64, 27, 1, 14, 14]],
    ["InitialUnions", "invariant-violation", "Apart", [80, 80, 80, 1, 1]],
    ["SubsetRanges", "invariant-violation", "Mixed", [341, 341, 255, 2, 2]],
    ["ActionConstraints", "liveness-violation", "Reaches", [77, 25, 0, 9, 4]],
    ["SharedStepAtomsStuck", "liveness-violation", "Grows", [13, 9, 0, 5, 5]],
    ["ParameterSteps", "liveness-violation", "Both", [4, 3, 0, 3, 3]],
    ["ParameterProperties", "liveness-violation", "StepLow", [3, 3, 0, 3, 3]],
    ["SparseFunctionSets", "invariant-violation", "Small", [3, 3, 1, 2, 2]],
    ["ActionArguments", "invariant-violation", "Small", [27, 14, 4, 4, 4]],
    ["FairDisjunctsViolated", "liveness-violation", "AllDone", [337, 64, 0, 7, 5]],
    [
      "RefinedVotes",
      "liveness-violation",
      "line 14, col 17 to line 14, col 41 of module VoteRounds",
      [6, 6, 3, 3, 3],
    ],
  ])(
    "reports where %s breaks a property as TLC does, as the interpreter does",
    async (name, status, property, counts) => {
      const [typed, interpreted] = await Promise.all([
        checkFixture(name, { isWarningEnabled: true }),
        checkFixture(name, { isWarningEnabled: true, isTyped: false }),
      ]);
      expect([
        typed.status,
        typed.violation?.name,
        [
          typed.generatedStates,
          typed.distinctStates,
          typed.queuedStates,
          typed.depth,
          typed.violation?.trace.length,
        ],
      ]).toEqual([status, property, counts]);
      expect(typed).toEqual(interpreted);
    },
  );

  it.each([
    [
      "an invariant on a number",
      "Init == y = 0\nNext == y' = 1 \\/ y = 0\nInv == y = 0",
      "INVARIANT Inv",
      { status: "invariant-violation", name: "Inv" },
    ],
    [
      "an invariant on a sequence",
      "Init == y = <<>>\nNext == y' = <<1>> \\/ y = <<>>\nInv == y = <<>>",
      "INVARIANT Inv",
      { status: "invariant-violation", name: "Inv" },
    ],
    [
      "an action property",
      "Init == y = 0\nNext == y' = 1 \\/ y = 0\nProp == [][FALSE]_y",
      "PROPERTY Prop",
      { status: "liveness-violation", name: "Prop" },
    ],
  ])(
    "stops at the first step that violates %s, before the disjunct that leaves y unassigned, as TLC does",
    async (_title, definitions, property, violation) => {
      let isTierDeclined = false;
      const result = await checkSequentially(
        {
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE y\n${definitions}\n====`,
          config: `INIT Init\nNEXT Next\n${property}`,
        },
        0,
        { now: () => 0 },
        {
          checkInParallel: () => {
            isTierDeclined = true;
            return undefined;
          },
        },
      );
      expect({
        isTierDeclined,
        status: result.status,
        name: result.violation?.name,
        counts: [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
      }).toEqual({ isTierDeclined: false, ...violation, counts: [2, 2, 0, 2] });
    },
  );

  it.each([
    ["32 numbers", "i \\in 1..32", undefined, [2, 2, 0, 2]],
    ["the subsets of a set of five", "i \\in SUBSET (1..5)", undefined, [2, 2, 0, 2]],
    ["six numbers", "i \\in 1..6", undefined, [2, 2, 0, 2]],
    ["six numbers", "i \\in 1..6", true, [131, 2, 0, 2]],
  ])(
    "takes a step once for each way a disjunction holds for all of %s (%s) until a violation stops the check, as TLC does (isContinued: %s)",
    async (_title, bound, isContinued, counts) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE y\nInit == y = 0\nNext == y' = 1 \\/ ((\\A ${bound} : TRUE \\/ TRUE) /\\ y' = y)\nInv == y = 0\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        isContinued,
        onProgress: () => {},
      });
      expect([
        result.status,
        [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
      ]).toEqual(["invariant-violation", counts]);
    },
  );

  it("stops at the first initial state that violates an invariant, before the 2^32 ways the next one holds, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE y\nInit == y = 1 \\/ ((\\A i \\in 1..32 : TRUE \\/ TRUE) /\\ y = 0)\nNext == y' = 0\nInv == y = 0\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "invariant-violation",
      1,
      1,
    ]);
  });

  it("reads the fourth variable in a map over a set of keys, past the values the map builds, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE MapShadow ----\nEXTENDS Integers, Sequences\nVARIABLES d, f, x, w\nInit == d = {1, 2} /\\ f = [i \\in d |-> 0] /\\ x = 0 /\\ w = <<1, 2, 3>>\nNext == f[1] = 0 /\\ f' = [i \\in d |-> Len(w)] /\\ UNCHANGED <<d, x, w>>\nInv == \\A i \\in DOMAIN f : f[i] # 3\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
    });
    expect([
      result.status,
      result.violation?.name,
      result.violation?.trace.map((step) => formatValue(step.state.f)),
      [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
    ]).toEqual(["invariant-violation", "Inv", ["<<0, 0>>", "<<3, 3>>"], [2, 2, 0, 2]]);
  });

  it.each([
    "FairProcesses",
    "StarvedProcesses",
    "PartialStepsReached",
    "LiveComparers",
    "EnabledInstance",
    "InstancedProcesses",
    "LetFunctionEquality",
    "LiveDeadlock",
    "LiveDeadlockMissed",
    "LiveDeadlockViolated",
    "PartialEnabled",
    "PartialEnabledStarved",
    "SymmetricLiveness",
    "SymmetricStarvation",
    "UnchangedInstance",
    "MappedInstance",
    "PairedFunctions",
    "AssignedPrimes",
    "SubstitutedConstants",
    "EnabledSubstitution",
    "EnabledSubstitutionStarved",
    "EnabledAfterStep",
    "EnabledAfterStepStarved",
    "EnabledReadsStep",
    "UnusedInstance",
    "ProductPairs",
    "LetRecursion",
    "ZeroBasedFunctions",
    "BoundedQueues",
    "PrimedExpressions",
    "PowerOverflow",
    "PrimedAliases",
    "UnchangedFunctions",
    "ActionFails",
    "InitialFails",
    "PrimedShrinks",
    "LateCycle",
    "PendingRequests",
    "SharedStepAtoms",
    "InstancedSpec",
  ])("checks %s as the interpreter does", async (name) => {
    const [typed, interpreted] = await Promise.all([
      checkFixture(name, { isWarningEnabled: true }),
      checkFixture(name, { isWarningEnabled: true, isTyped: false }),
    ]);
    expect(typed).toEqual(interpreted);
  });

  it.each([
    ["FunctionDefinitions", "success", [5533, 919, 0, 11, undefined]],
    ["SymmetricOrbits", "success", [9361, 780, 0, 17, undefined]],
    ["FairProcesses", "success", [55, 27, 0, 7, undefined]],
    ["ViolatedCounters", "invariant-violation", [36, 16, 2, 6, 6]],
    ["ViolatedStep", "liveness-violation", [37, 23, 3, 8, 8]],
    ["DeadlockedCounters", "deadlock", [17, 11, 0, 5, 5]],
    ["ActionFails", "liveness-violation", [4, 3, 1, 2, 2]],
  ])(
    "reports %s as TLC does when it writes a trace spec, as the interpreter does",
    async (name, status, counts) => {
      const [typed, interpreted] = await Promise.all(
        [undefined, INTERPRETED_SET_SIZE].map(async (maxSetSize) => {
          const written = new Map<string, string | Uint8Array>();
          const result = await check({
            source: readFileSync(join(FIXTURES, `${name}.tla`), "utf8"),
            config: readFileSync(join(FIXTURES, `${name}.cfg`), "utf8"),
            isWarningEnabled: true,
            maxSetSize,
            writeFile: (path, content) => written.set(path, content),
            traceSpec: { module: `${name}_TTrace`, traceFile: `${name}_TTrace.bin` },
          });
          return {
            ...result,
            traceSpec: result.traceSpec?.replace(/\\\* Generated on .*/, ""),
            written,
          };
        }),
      );
      expect([
        typed.status,
        [
          typed.generatedStates,
          typed.distinctStates,
          typed.queuedStates,
          typed.depth,
          typed.violation?.trace.length,
        ],
      ]).toEqual([status, counts]);
      expect(typed).toEqual(interpreted);
    },
  );

  it.each(["default", "final", "off"] as const)(
    "reports a deadlock past a stuttering violation with the %s liveness check, as the interpreter does",
    async (livenessCheck) => {
      const [typed, interpreted] = await Promise.all(
        [undefined, INTERPRETED_SET_SIZE].map((maxSetSize) =>
          check({
            source: readFileSync(join(FIXTURES, "LateDeadlock.tla"), "utf8"),
            config: readFileSync(join(FIXTURES, "LateDeadlock.cfg"), "utf8"),
            maxSetSize,
            livenessCheck,
          }),
        ),
      );
      expect([typed.status, typed.distinctStates]).toEqual(["deadlock", 2001]);
      expect(typed).toEqual(interpreted);
    },
  );

  it.each([
    ["a deadlock", "deadlock", "x < 2000", "INIT Init"],
    ["a broken invariant", "invariant-violation", "TRUE", "INVARIANT Small\nINIT Init"],
  ])(
    "searches once where %s comes after a temporal violation that nothing reports",
    async (_name, status, guard, setting) => {
      const options = {
        source: `---- MODULE Late ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == \\/ ${guard} /\\ x' = x + 1
        \\/ x = 3 /\\ x' = 2
Small == x < 2000
Reaches == <>(x > 1990)
====`,
        config: `${setting}\nNEXT Next\nPROPERTY Reaches\n`,
      };
      const [typed, interpreted] = await Promise.all([
        check(options),
        check({ ...options, maxSetSize: INTERPRETED_SET_SIZE }),
      ]);
      expect([typed.status, typed.distinctStates]).toEqual([status, 2001]);
      expect(typed).toEqual(interpreted);
      expect((await checkOnTier(options)).isTierDeclined).toBe(false);
    },
  );

  it.each(["default", "final", "off"] as const)(
    "reports the progress of the %s liveness check, as the interpreter does",
    async (livenessCheck) => {
      const getKinds = async (maxSetSize: number | undefined) => {
        const kinds: string[] = [];
        await check({
          source: readFileSync(join(FIXTURES, "FairProcesses.tla"), "utf8"),
          config: readFileSync(join(FIXTURES, "FairProcesses.cfg"), "utf8"),
          maxSetSize,
          livenessCheck,
          onProgress: (progress) => kinds.push(progress.kind),
        });
        return kinds;
      };
      expect(await getKinds(undefined)).toEqual(await getKinds(INTERPRETED_SET_SIZE));
    },
  );

  it("reports the first assumption that is false, as TLC does", async () => {
    const result = await checkFixture("ViolatedAssumption", { isWarningEnabled: true });
    expect([result.status, result.violation?.name]).toEqual([
      "assumption-violation",
      "line 7, col 8 to line 7, col 62 of module ViolatedAssumption",
    ]);
  });

  it("reports TLC's error where evaluating an assumption fails", async () => {
    const result = await checkFixture("FailedAssumption", { isWarningEnabled: true });
    expect([result.status, result.violation?.name, result.violation?.message]).toEqual([
      "assumption-violation",
      "line 4, col 8 to line 4, col 54 of module FailedAssumption",
      "Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 4, col 25 to line 4, col 49 of module FailedAssumption",
    ]);
  });

  it("evaluates a constant definition that failed as it started again where an assumption uses it, as TLC does", async () => {
    const lines: string[] = [];
    const result = await check({
      source: readFileSync(join(FIXTURES, "FailedPrint.tla"), "utf8"),
      config: readFileSync(join(FIXTURES, "FailedPrint.cfg"), "utf8"),
      onPrint: (line) => lines.push(String(line)),
    });
    expect([lines, result.status, result.violation?.message]).toEqual([
      ["1", "1", "1"],
      "assumption-violation",
      "Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 3, col 26 to line 3, col 47 of module FailedPrint",
    ]);
  });

  it("reports TLC's error where an assumption reads a variable through a replaced operator", async () => {
    const result = await checkFixture("StateAssumption", { isWarningEnabled: true });
    expect([result.status, result.violation?.message]).toEqual([
      "assumption-violation",
      "In evaluation, the identifier x is either undefined or not an operator.\nline 7, col 9 to line 7, col 9 of module StateAssumption",
    ]);
  });

  it("reports TLC's error comparing a function on an interval with one on model values", async () => {
    const result = await checkFixture("MixedKeys", { isWarningEnabled: true });
    expect([result.status, result.failure?.message]).toEqual([
      "error",
      "Attempted to compare an integer with non-integer:\nm1.",
    ]);
  });

  it("reports TLC's error ordering a function on an interval with one on model values", async () => {
    const result = await checkFixture("MixedKeyOrder", { isWarningEnabled: true });
    expect([result.status, result.failure?.message]).toEqual([
      "error",
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to compare integer with non-integer\nm1.",
    ]);
  });

  it.each([
    ["P", "TRUE", [9, 4, 3]],
    ["P \\X P", "<<TRUE, TRUE>>", [65, 16, 5]],
  ])(
    "leaves a function on %s unchanged where EXCEPT names %s, as TLC does",
    async (domain, key, counts) => {
      expect(
        await checkOnTier({
          source: `---- MODULE M ----\nCONSTANT P\nVARIABLE pc\nInit == pc = [p \\in ${domain} |-> 0]\nStart(p) == pc[p] = 0 /\\ pc' = [pc EXCEPT ![p] = 1]\nFinish(p) == pc[p] = 1 /\\ pc' = [pc EXCEPT ![${key}] = 2]\nNext == \\E p \\in ${domain} : Start(p) \\/ Finish(p)\n====`,
          config: "CONSTANT P = {p1, p2}\nINIT Init\nNEXT Next",
        }),
      ).toMatchObject({ counts });
    },
  );

  it.each([
    [
      "the VIEW of the state before it",
      "VARIABLES x, s\nInit == x = 0 /\\ s = 1\nNext == s = 1 /\\ s' = 0 /\\ UNCHANGED x\nInv == s # 0\nProp == [][FALSE]_<<x, s>>\nView == x",
      "VIEW View",
      [2, 1, 0, 1],
      2,
    ],
    [
      "the VIEW of a state on another path",
      "VARIABLES x, s\nInit == x = 0 /\\ s = 1\nNext ==\n  \\/ x = 0 /\\ x' \\in {1, 2} /\\ s' = 1\n  \\/ x = 2 /\\ x' = 1 /\\ s' = 0\nInv == s # 0\nProp == [][s' # 0]_<<x, s>>\nView == x",
      "VIEW View",
      [4, 3, 0, 2],
      3,
    ],
    [
      "a permutation of a state",
      "CONSTANTS a, b\nVARIABLE x\nInit == x = a\nNext == x = a /\\ x' = b\nInv == x # b\nProp == [][FALSE]_x\nSym == Permutations({a, b})",
      "CONSTANTS a = a b = b\nSYMMETRY Sym",
      [2, 1, 0, 1],
      2,
    ],
  ])(
    "reports the action property that a step to %s violates, not the invariant TLC checks only on new states",
    async (_title, definitions, config, counts, traceLength) => {
      const options = {
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\n${definitions}\n====`,
        config: `${config}\nINIT Init\nNEXT Next\nINVARIANT Inv\nPROPERTY Prop\nCHECK_DEADLOCK FALSE`,
      };
      const typed = await check(options);
      expect([
        typed.status,
        typed.violation?.name,
        [typed.generatedStates, typed.distinctStates, typed.queuedStates, typed.depth],
        typed.violation?.trace.length,
      ]).toEqual(["liveness-violation", "Prop", counts, traceLength]);
      expect(typed).toEqual(await check({ ...options, maxSetSize: INTERPRETED_SET_SIZE }));
    },
  );

  it("reports TLC's error applying a function on model values to TRUE", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nCONSTANT P\nVARIABLE pc\nInit == pc = [p \\in P |-> 0]\nNext == \\E p \\in P : pc' = [pc EXCEPT ![p] = 1]\nInv == pc[TRUE] = 0\n====",
      config: "CONSTANT P = {p1, p2}\nINIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect([result.status, result.failure?.message, result.initialStates]).toEqual([
      "error",
      "Attempted to apply function:\n(p1 :> 0 @@ p2 :> 0)\nto argument TRUE, which is not in the domain of the function.",
      undefined,
    ]);
  });

  it("compiles functions on integer and model value keys that it compares, as TLC compares them", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "MixedKeyMaps"))).toEqual({
      isTierDeclined: false,
      counts: [16, 16, 4],
    });
  });

  it("reports a violation that only a state merged by the VIEW has, not the stored state, as TLC does", async () => {
    const result = await check(readFixture(FIXTURES, "MergedState"));
    expect([
      result.status,
      result.violation?.trace.map((step) => formatValue(step.state.hidden)),
      result.violation?.loopStart,
      [result.generatedStates, result.distinctStates, result.depth],
    ]).toEqual(["liveness-violation", ["0"], 0, [3, 1, 1]]);
  });

  it("reports a violated property of a variable that the VIEW hides, with TLC's trace", async () => {
    const result = await check({
      ...readFixture(FIXTURES, "HiddenVariable"),
      config: "SPECIFICATION Spec\nPROPERTY LeavesOne\nVIEW View\nCHECK_DEADLOCK FALSE",
    });
    expect([
      result.status,
      result.violation?.name,
      result.violation?.trace.map((step) => [
        formatValue(step.state.phase),
        formatValue(step.state.hidden),
      ]),
      result.violation?.loopStart,
      [result.generatedStates, result.distinctStates, result.depth],
    ]).toEqual([
      "liveness-violation",
      "LeavesOne",
      [
        ['"new"', "0"],
        ['"grown"', "1"],
        ['"rested"', "1"],
      ],
      1,
      [7, 3, 2],
    ]);
  });

  it("compares nested functions on integer and model value keys, as TLC compares them", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "MixedKeyTables"))).toEqual({
      isTierDeclined: false,
      counts: [1777, 256, 10],
    });
  });

  it("reports TLC's error comparing a nested function on an interval with one on model values", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "MixedKeyClash"))).toEqual({
      isTierDeclined: true,
      counts: [2, 3, 2],
      message:
        "Evaluating invariant Same failed.\nAttempted to compare an integer with non-integer:\nNil.",
    });
  });

  it.each([
    [
      "a function stored over a record",
      "level",
      `Init == level = [u \\in Users |-> [files |-> "none", chat |-> "none"]]
Next == \\E u \\in Users, c \\in Levels :
    level' = [level EXCEPT ![u] = [a \\in Areas |-> IF a = "chat" THEN c ELSE @[a]]]
Inv == \\A u \\in Users : level[u].files = "none" /\\ level[u]["chat"] \\in Levels`,
      [55, 9, 3],
    ],
    [
      "a record of functions and records",
      "level",
      `Init == level = [chat |-> [a \\in Areas |-> 0], files |-> [chat |-> 0, files |-> 0]]
Next == \\/ \\E a, b \\in Areas : level' = [level EXCEPT ![a][b] = (@ + 1) % 3]
        \\/ level' = [chat |-> level.files, files |-> level["chat"]]
Inv == level.chat.files + level.files.chat < 4`,
      [124, 45, 5],
    ],
    [
      "EXCEPT on a field, on a string and on a variable",
      "level",
      `Init == level = [u \\in Users |-> [a \\in Areas |-> "none"]]
Next == \\E u \\in Users, c \\in Levels, a \\in Areas :
    \\/ level' = [level EXCEPT ![u] = [chat |-> c, files |-> @.chat]]
    \\/ level' = [level EXCEPT ![u].files = c]
    \\/ level' = [level EXCEPT ![u]["chat"] = c]
    \\/ level' = [level EXCEPT ![u][a] = @, !["u1"].chat = c]
    \\/ level' = [level EXCEPT ![u] = [[chat |-> c, files |-> c] EXCEPT !.files = level[u][a]]]
Inv == TRUE`,
      [4861, 81, 5],
    ],
    [
      "a set that holds a value once in either form",
      "seen",
      `Init == seen = {}
Next == \\E c \\in Levels :
    \\/ seen' = seen \\cup {[chat |-> c, files |-> "none"]}
    \\/ seen' = seen \\cup {[a \\in Areas |-> c]}
Inv == Cardinality(seen) < 5 \\/ [chat |-> "none", files |-> "none"] \\notin seen`,
      [163, 32, 6],
    ],
    [
      "records and functions of sets",
      "seen",
      `Init == seen = {}
Next == \\E n \\in 0..2 :
    \\/ seen' = seen \\cup {[chat |-> {n}, files |-> {}]}
    \\/ seen' = seen \\cup {[a \\in Areas |-> {n} \\ {0}]}
Inv == \\A s \\in seen : s.chat \\subseteq 0..2`,
      [385, 64, 7],
    ],
    [
      "sets of records and sets of functions",
      "level",
      `Init == level \\in [Users -> [chat : {"none", "read"}, files : {"none"}]]
Next == \\E u \\in Users :
    \\/ \\E r \\in [files : Levels, chat : {"read"}] : level' = [level EXCEPT ![u] = r]
    \\/ \\E g \\in [Areas -> Levels] : level' = [level EXCEPT ![u] = g]
Inv == level \\in [Users -> [chat : Levels, files : Levels]] /\\ level \\in [Users -> [Areas -> Levels]]`,
      [1948, 81, 3],
    ],
    [
      "merged records",
      "level",
      `Init == level = [u \\in Users |-> [a \\in Areas |-> "none"]]
Next == \\E u \\in Users, c \\in Levels :
    level' = [level EXCEPT ![u] = [chat |-> c] @@ [files |-> "read", chat |-> "none"]]
Inv == \\A u \\in Users : level[u].files \\in {"none", "read"}`,
      [97, 16, 3],
    ],
    [
      "the domain of a record stored where a function was",
      "level",
      `Init == level = [u \\in Users |-> [a \\in Areas |-> "none"]]
Next == \\E u \\in Users, c \\in Levels : level' = [level EXCEPT ![u] = [chat |-> c, files |-> "read"]]
Inv == \\A u \\in Users : DOMAIN level[u] = Areas /\\ \\A a \\in DOMAIN level[u] : level[u][a] \\in Levels`,
      [97, 16, 3],
    ],
    [
      "fields too large for a packed function",
      "level",
      `Init == level = [a \\in Areas |-> 0]
Next == \\E n \\in {1, 200000, 70000} : level' = [chat |-> n - 1, files |-> level.chat]
Inv == level.files >= 0`,
      [28, 9, 3],
    ],
    [
      "initial records that it reads again after a value too large to pack",
      "level",
      `Init == level = [last |-> [zed |-> 1, chat |-> 2], pair |-> [zed |-> 3, ask |-> 4]]
Next == \\E n \\in {5, 70000} :
    \\/ level' = [last |-> [a \\in {"zed", "chat"} |-> IF a = "chat" THEN level.pair.ask ELSE n],
                 pair |-> [ask |-> level.last.zed, zed |-> level.last["chat"]]]
    \\/ level' = [level EXCEPT !.last = [chat |-> level.pair.ask, zed |-> n]]
Inv == level.pair.zed # 4 /\\ level.last.zed # 4`,
      [6, 6, 3],
    ],
    [
      "equal initial records whose fields are written in different orders",
      "level, seen",
      `Init == seen = {} /\\ (level = [zed |-> 1, ask |-> 2] \\/ level = [ask |-> 2, zed |-> 1]
    \\/ level = [ask |-> 1, zed |-> 2] \\/ level = [ask |-> 4, mid |-> 1] \\/ level = [ask |-> 3])
Next == \\E n \\in {5, 1000} : IF level.ask < 3
    THEN seen' = {n, level.ask} /\\ level' = [zed |-> level.ask, ask |-> level.zed + 1]
    ELSE UNCHANGED <<level, seen>>
Inv == level.ask # 3 \\/ level = [ask |-> 3] \\/ level.zed = 1`,
      [14, 9, 3],
    ],
    [
      "EXCEPT on a variable key of a record that later holds a function",
      "level",
      `Init == level = [u \\in Users |-> [chat |-> "none", files |-> "none"]]
Next == \\E u \\in Users, a \\in Areas, c \\in Levels :
    \\/ level' = [level EXCEPT ![u][a] = c]
    \\/ level' = [level EXCEPT ![u] = [b \\in Areas |-> IF b = a THEN c ELSE "read"]]
Inv == level["u1"].chat # "write" \\/ level["u2"].files # "write"`,
      [192, 52, 3],
    ],
    [
      "fields in another order than the function's keys",
      "level",
      `Init == level = [u \\in Users |-> [files |-> 7, chat |-> 7]]
Next == \\E u \\in Users, r \\in {[chat |-> 0, files |-> 1], [a \\in Areas |-> IF a = "files" THEN 0 ELSE 1]} :
    level' = [level EXCEPT ![u] = r]
Inv == TRUE`,
      [37, 9, 3],
    ],
    [
      "a record looked up in a set of functions",
      "level, seen",
      `Init == level = [u \\in Users |-> [a \\in Areas |-> 2]] /\\ seen = {}
Next == \\E u \\in Users, n \\in 0..2 :
    \\/ [chat |-> n, files |-> n] \\in seen /\\ seen' = {} /\\ level' = [level EXCEPT ![u] = [chat |-> 1, files |-> 1]]
    \\/ level' = [x \\in Users |-> level[u]] /\\ seen' = {level[x] : x \\in Users}
Inv == TRUE`,
      [61, 8, 5],
    ],
  ])("keeps %s in the fast search, with TLC's states", async (_title, variables, spec, counts) => {
    expect(
      await checkOnTier({
        source: getAccessModule(variables, spec),
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      }),
    ).toEqual({ isTierDeclined: false, counts });
  });

  it.each([
    [
      "a record without one of the function's keys",
      `Init == level = [u \\in Users |-> [a \\in Areas |-> "none"]]
Next == \\E u \\in Users, c \\in Levels : level' = [level EXCEPT ![u] = [chat |-> c]]
Inv == \\A u \\in Users : level[u].chat \\in Levels`,
      [97, 16, 3],
    ],
    [
      "a record with one more key than the function",
      `Init == level = [u \\in Users |-> [a \\in Areas |-> "none"]]
Next == \\E u \\in Users, c \\in Levels : level' = [level EXCEPT ![u] = [chat |-> c, files |-> c, more |-> c]]
Inv == \\A u \\in Users : level[u].chat \\in Levels`,
      [97, 16, 3],
    ],
    [
      "a record whose fields have different types",
      `Init == level = [a \\in Areas |-> 0]
Next == \\E n \\in 0..3 : level' = [chat |-> n, files |-> <<n>>] \\/ level' = [a \\in Areas |-> n]
Inv == level.chat \\in 0..3`,
      [65, 8, 2],
    ],
    [
      "EXCEPT on a field that the record lacks",
      `Init == level = [chat |-> 0, files |-> 0]
Next == level' = [level EXCEPT !.more = 1] \\/ level' = [a \\in Areas |-> (level[a] + 1) % 3]
Inv == level.chat = level.files`,
      [7, 3, 3],
    ],
  ])("checks %s in the interpreter, with TLC's states", async (_title, spec, counts) => {
    expect(
      await checkOnTier({
        source: getAccessModule("level", spec),
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      }),
    ).toEqual({ isTierDeclined: true, counts });
  });

  it.each([
    [
      "a stored function",
      "[chat |-> 0, files |-> 0]",
      "[a \\in Areas |-> 1]",
      'Attempted to apply function:\n[chat |-> 1, files |-> 1]\nto argument "more", which is not in the domain of the function.',
    ],
    [
      "a stored record",
      "[a \\in Areas |-> 0]",
      "[chat |-> 1, files |-> 1]",
      "Attempted to access nonexistent field 'more' of record\n[chat |-> 1, files |-> 1]",
    ],
  ])(
    "reports the read of a key that %s lacks as TLC does",
    async (_title, first, second, message) => {
      expect(
        await checkOnTier({
          source: getAccessModule(
            "level",
            `Init == level = ${first}\nNext == level' = ${second}\nInv == level.chat = 0 \\/ level["more"] = 1`,
          ),
          config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        }),
      ).toEqual({
        isTierDeclined: true,
        counts: [2, 2, 2],
        message: `Evaluating invariant Inv failed.\n${message}`,
      });
    },
  );

  it("reports EXCEPT on a field of a function with integer keys as TLC does", async () => {
    expect(
      await checkOnTier({
        source: getAccessModule(
          "level",
          `Init == level = [n \\in 0..9 \\cup {11} |-> 0]
Next == level' = [level EXCEPT !.chat = 1] \\/ \\E n \\in {1, 3} : level' = [level EXCEPT ![n] = 2]`,
        ),
        config: "INIT Init\nNEXT Next",
      }),
    ).toEqual({
      isTierDeclined: true,
      counts: [1, 1, 1],
      message:
        'TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of integer 0 with non-integer:\n"chat"',
    });
  });

  it("prints a trace whose set held both forms of a value first, as TLC does", async () => {
    const options = {
      source: getAccessModule(
        "seen",
        `Init == seen = {[a \\in Areas |-> "none"], [chat |-> "none", files |-> "none"], [files |-> "read", chat |-> "none"]}
Next == \\E c \\in Levels :
    \\/ seen' = seen \\cup {[chat |-> c, files |-> "none"]}
    \\/ seen' = seen \\cup {[a \\in Areas |-> c]}
Inv == Cardinality(seen) < 4`,
      ),
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    };
    expect((await checkOnTier(options)).isTierDeclined).toBe(false);
    const result = await check(options);
    expect(result.violation?.trace.map((step) => formatValue(step.state.seen))).toEqual([
      '{[chat |-> "none", files |-> "none"], [chat |-> "none", files |-> "read"]}',
      '{[chat |-> "none", files |-> "none"], [chat |-> "none", files |-> "read"], [chat |-> "read", files |-> "none"]}',
      '{[chat |-> "none", files |-> "none"], [chat |-> "none", files |-> "read"], [chat |-> "read", files |-> "none"], [chat |-> "read", files |-> "read"]}',
    ]);
  });

  it.each([
    ["a sequence", "<<>>", "Append(x, n)"],
    ["a function", "[i \\in 0..2 |-> 0]", "[x EXCEPT ![n] = 1]"],
    ["a function whose domain grows", "[i \\in 5..5 |-> n]", "[i \\in 5..5 + n |-> n]"],
    ["a tuple", "<<0, {}>>", "<<n', {n}>>"],
    ["a set", "{}", "x \\cup {n}"],
    ["a set of sequences", "{}", "x \\cup {<<n>>}"],
  ])(
    "compares %s with an untyped model value, which TLC finds unequal",
    async (_title, init, next) => {
      expect(
        await checkOnTier({
          source: `---- MODULE M ----\nEXTENDS Naturals, Sequences\nCONSTANT NIL\nVARIABLES n, x\nIsNil(v) == v = NIL\nInit == n = 0 /\\ x = ${init}\nNext == n < 3 /\\ x # NIL /\\ ~(NIL = x) /\\ ~IsNil(x) /\\ n' = n + 1 /\\ x' = ${next}\nInv == x # NIL\n====`,
          config: "CONSTANT NIL = NIL\nINIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
        }),
      ).toEqual({ isTierDeclined: false, counts: [4, 4, 4] });
    },
  );

  it.each([
    [
      "a sequence with a typed model value",
      "x # T_a",
      [1, 1, 1],
      "Attempted to check equality of the typed model value T_a and the non-model value\n<<>>",
    ],
    [
      "a sequence, whose expression fails an assertion, with an untyped model value",
      "Checked(x) # NIL",
      [3, 3, 3],
      'Evaluating invariant Inv failed.\nThe first argument of Assert evaluated to FALSE; the second argument was:\n"late"',
    ],
  ])("fails as TLC does when it compares %s", async (_title, condition, counts, message) => {
    expect(
      await checkOnTier({
        source: `---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nCONSTANTS NIL, T_a\nVARIABLES n, x\nChecked(v) == IF Assert(n < 2, "late") THEN v ELSE v\nInit == n = 0 /\\ x = <<>>\nNext == n < 5 /\\ n' = n + 1 /\\ x' = Append(x, n)\nInv == ${condition}\n====`,
        config:
          "CONSTANTS NIL = NIL T_a = T_a\nINIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual({ isTierDeclined: true, counts, message });
  });

  it("hashes every variable of a state of three packed functions into both halves of its key, so two such states stay distinct as in TLC", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y, z\nF(s) == [i \\in 1..7 |-> s[i]]\nInit == x = F(<<0, 1, 1, 0, 0, 2, 1>>) /\\ y = F(<<0, 0, 0, 0, 0, 0, 0>>) /\\ z = F(<<2, 2, 1, 0, 0, 0, 0>>)\nNext == x = F(<<0, 1, 1, 0, 0, 2, 1>>) /\\ x' = F(<<0, 1, 1, 0, 0, 1, 0>>) /\\ z' = F(<<0, 0, 0, 1, 0, 0, 0>>) /\\ UNCHANGED y\n====",
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual({ isTierDeclined: false, counts: [2, 2, 2] });
  });

  it.each([
    [
      "{Ka2, Ku1}",
      "x = {Ku1, 1}",
      {
        isTierDeclined: true,
        counts: [1, 0, 1],
        message: "Attempted to compare the typed model value a_2 and the non-model value\n1",
      },
    ],
    [
      "{Ka1, Ka2}",
      "x \\in {{Ka1}, {Ka2}, {Ka1, Ku1}}",
      { isTierDeclined: false, counts: [5, 2, 1] },
    ],
  ])(
    "leaves a symmetry of %s to the interpreter only where it changes a model value's type, since TLC compares the permuted state of %s",
    async (set, initial, expected) => {
      expect(
        await checkOnTier({
          source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANTS Ka1, Ka2, Ku1\nVARIABLE x\nSym == Permutations(${set})\nInit == ${initial}\nNext == UNCHANGED x\n====`,
          config: "CONSTANTS\nKa1 = a_1\nKa2 = a_2\nKu1 = u1\nINIT Init\nNEXT Next\nSYMMETRY Sym",
        }),
      ).toEqual(expected);
    },
  );

  it("infers the type of a sequence applied at index 2147483647 without a type slot for each position, then fails as TLC does", async () => {
    expect(
      await checkOnTier({
        source:
          '---- MODULE M ----\nEXTENDS Naturals\nVARIABLES msgs\nInit == msgs = {[kind |-> "start", n |-> 0]}\nTally ==\n  \\E m \\in msgs :\n    /\\ m.kind = "vote"\n    /\\ m.votes[2147483647] = 1\n    /\\ msgs\' = msgs \\cup {[votes |-> "start", n |-> 1]}\nVote == \\E k \\in 0..2 : msgs\' = msgs \\cup {[kind |-> "vote", votes |-> [i \\in 1..3 |-> k]]}\nNext == Tally \\/ Vote\n====',
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual({
      isTierDeclined: true,
      counts: [4, 4, 2],
      message: `${UNEXPECTED_EXCEPTION}Attempted to apply function:\n<<0, 0, 0>>\nto argument 2147483647, which is not in the domain of the function.`,
    });
  });

  it("compiles membership of a set of records it keeps as a bit mask in SUBSET of a record set, as PaxosCommit's PCTypeOK tests it", async () => {
    expect(
      await checkOnTier({
        source:
          '---- MODULE M ----\nEXTENDS Naturals\nVARIABLE msgs\nMessage == [kind : {"ask", "tell"}, n : 0..2]\nInit == msgs = {}\nNext == \\E m \\in Message : msgs\' = msgs \\cup {m}\nTypeOK == msgs \\in SUBSET Message\n====',
        config: "INIT Init\nNEXT Next\nINVARIANT TypeOK",
      }),
    ).toEqual({ isTierDeclined: false, counts: [385, 64, 7] });
  });

  it.each([
    [
      "a constant record to a key it reads from the state",
      'VARIABLES k, n\nRec == [a |-> 1, b |-> 2, c |-> 3]\nInit == k = "a" /\\ n = 0\nNext == \\E f \\in {"a", "b", "c"} : k\' = f /\\ n\' = (n + Rec[k]) % 7',
      { isTierDeclined: false, counts: [64, 21, 4] },
    ],
    [
      "records of two shapes to a bound key, and EXCEPT to the same key",
      'VARIABLES r, k\nInit == r = [a |-> 0, b |-> 0] /\\ k = "a"\nNext == \\E f \\in {"a", "b", "c"} :\n  /\\ f \\in DOMAIN r\n  /\\ k\' = f\n  /\\ r\' = IF r[f] < 2 THEN [r EXCEPT ![f] = @ + 1] ELSE [c |-> r[f], a |-> 1]',
      { isTierDeclined: false, counts: [35, 17, 5] },
    ],
    [
      "EXCEPT to a key the record lacks, which TLC leaves unchanged on the interpreter",
      'VARIABLES r, k\nInit == r = [a |-> 0, b |-> 0] /\\ k = "a"\nNext == \\E f \\in {"a", "b", "c"} : k\' = f /\\ r\' = [r EXCEPT ![k] = (@ + 1) % 3]',
      { isTierDeclined: true, counts: [82, 27, 6] },
    ],
    [
      "a record to a key it lacks",
      'VARIABLES k, n\nRec == [a |-> 1, b |-> 2]\nInit == k = "a" /\\ n = 0\nNext == /\\ n < 3 /\\ n\' = n + 1 /\\ \\E f \\in {"a", "b", "c"} : k\' = f /\\ Rec[k] > 0',
      {
        isTierDeclined: true,
        counts: [10, 7, 3],
        message: `${UNEXPECTED_EXCEPTION}Attempted to access nonexistent field 'c' of record\n[a |-> 1, b |-> 2]`,
      },
    ],
    [
      "a record to an integer",
      "VARIABLES k, n\nRec == [a |-> 1, b |-> 2]\nInit == k = 1 /\\ n = 0\nNext == n < 3 /\\ n' = n + 1 /\\ k' = k /\\ Rec[k] > 0",
      {
        isTierDeclined: true,
        counts: [1, 1, 1],
        message: `${UNEXPECTED_EXCEPTION}Attempted to access record by a non-string argument: 1`,
      },
    ],
    [
      "a record whose fields differ in type",
      'VARIABLES k, n\nRec == [a |-> 1, b |-> "x"]\nInit == k = "a" /\\ n = 0\nNext == /\\ n < 3 /\\ n\' = n + 1 /\\ \\E f \\in {"a", "b"} : k\' = f /\\ Rec[k] = 1',
      {
        isTierDeclined: true,
        counts: [5, 5, 3],
        message: `${UNEXPECTED_EXCEPTION}Attempted to check equality of string "x" with non-string:\n1`,
      },
    ],
  ])("applies %s as TLC does", async (_title, body, expected) => {
    expect(
      await checkOnTier({
        source: `---- MODULE M ----\nEXTENDS Naturals\n${body}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual(expected);
  });

  it("checks a spec under -continue on the typed tier when nothing fails, with TLC's counts", async () => {
    expect(
      await checkOnTier({ ...readFixture(FIXTURES, "MixedKeyMaps"), isContinued: true }),
    ).toEqual({ isTierDeclined: false, counts: [16, 16, 4] });
  });

  it("joins strings and takes their lengths on the typed tier, with TLC's counts", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "JoinedLabels"))).toEqual({
      isTierDeclined: false,
      counts: [28, 14, 6],
      message: undefined,
    });
  });

  it("orders joined strings by when a step creates them, as TLC does", async () => {
    const result = await checkFixture("JoinedOrder", { isWarningEnabled: true });
    expect([result.status, result.violation?.name, result.distinctStates]).toEqual([
      "invariant-violation",
      "IsLaterNameFirst",
      4,
    ]);
  });

  it("leaves a spec whose joined strings first appear late to the interpreter", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "LateLabels"))).toEqual({
      isTierDeclined: true,
      counts: [51_521, 25_921, 321],
      message: undefined,
    });
  });

  it("checks nine integer variables on the typed tier with TLC's counts", async () => {
    expect(
      await checkOnTier({
        source: `---- MODULE Nine ----
EXTENDS Naturals
VARIABLES a, b, c, d, e, f, g, h, i
Init ==
  /\\ a = 0 /\\ b = 0 /\\ c = 0
  /\\ d = 0 /\\ e = 0 /\\ f = 0
  /\\ g = 0 /\\ h = 0 /\\ i = 0
Next ==
  /\\ a' = 1 - a
  /\\ UNCHANGED <<b, c, d, e, f, g, h, i>>
====`,
        config: "INIT Init\nNEXT Next\n",
      }),
    ).toEqual({ isTierDeclined: false, counts: [3, 2, 2], message: undefined });
  });

  it.each([
    [
      "MismatchedFilter",
      "line 4, col 8 to line 4, col 74 of module MismatchedFilter",
      "Attempted to check if the value:\n<<1, 1, 1>>\nis an element of a set of 2-tuples.",
    ],
    [
      "OutsideDomain",
      "line 4, col 8 to line 4, col 86 of module OutsideDomain",
      "In applying the function\n[n \\in Nat, v \\in 1..2 |-> <expression line 4, col 40 to line 4, col 71 of module OutsideDomain>],\nthe argument number 2 is:\n3\nwhich is not in the function's domain (Nat \\X 1..2).\n",
    ],
  ])("reports TLC's error where %s's assumption fails", async (name, assumption, message) => {
    const result = await checkFixture(name, { isWarningEnabled: true });
    expect([result.status, result.violation?.name, result.violation?.message]).toEqual([
      "assumption-violation",
      assumption,
      message,
    ]);
  });

  it("reports TLC's error where a set outgrows maxSetSize, as the interpreter does", async () => {
    const [typed, interpreted] = await Promise.all([
      checkFixture("GrowingSet", { isWarningEnabled: false, isTyped: true }, 20),
      checkFixture("GrowingSet", { isWarningEnabled: false, isTyped: false }, 20),
    ]);
    expect(typed.failure?.message).toContain("too many elements (>20)");
    expect(typed).toEqual(interpreted);
  });

  const getIntervalSizeMessage = (interval: string) =>
    `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Size of interval value exceeds the maximum representable size (32bits): ${interval}.`;

  it.each([
    [
      "(CHOOSE n \\in 0..2147483647 : TRUE) = x",
      "0..2147483647",
      [
        "Line 5, column 9 to line 5, column 70 in M",
        "Line 5, column 9 to line 5, column 27 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 27 in M",
        "Line 5, column 32 to line 5, column 70 in M",
        "Line 5, column 33 to line 5, column 65 in M",
      ],
    ],
    [
      "\\E n \\in 0..2147483647 : n = x",
      "0..2147483647",
      [
        "Line 5, column 9 to line 5, column 61 in M",
        "Line 5, column 9 to line 5, column 27 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 27 in M",
        "Line 5, column 32 to line 5, column 61 in M",
      ],
    ],
    [
      "\\A n \\in 0..2147483647 : n >= 0",
      "0..2147483647",
      [
        "Line 5, column 9 to line 5, column 62 in M",
        "Line 5, column 9 to line 5, column 27 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 27 in M",
        "Line 5, column 32 to line 5, column 62 in M",
      ],
    ],
    [
      "\\E a \\in 0..1, b \\in 0..2147483647 : a = b",
      "0..2147483647",
      [
        "Line 5, column 9 to line 5, column 73 in M",
        "Line 5, column 9 to line 5, column 27 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 27 in M",
        "Line 5, column 32 to line 5, column 73 in M",
      ],
    ],
    [
      "(CHOOSE n \\in (x - 1)..2147483647 : TRUE) = x",
      "-1..2147483647",
      [
        "Line 5, column 9 to line 5, column 76 in M",
        "Line 5, column 9 to line 5, column 27 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 27 in M",
        "Line 5, column 32 to line 5, column 76 in M",
        "Line 5, column 33 to line 5, column 71 in M",
      ],
    ],
    [
      "\\E n \\in (x - 1)..2147483647 : n = x",
      "-1..2147483647",
      [
        "Line 5, column 9 to line 5, column 67 in M",
        "Line 5, column 9 to line 5, column 27 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 27 in M",
        "Line 5, column 32 to line 5, column 67 in M",
      ],
    ],
    [
      "\\A n \\in (x - 1)..2147483647 : n >= 0",
      "-1..2147483647",
      [
        "Line 5, column 9 to line 5, column 68 in M",
        "Line 5, column 9 to line 5, column 27 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 27 in M",
        "Line 5, column 32 to line 5, column 68 in M",
      ],
    ],
  ])(
    "sizes the interval bound of %s before it enumerates it, as TLC's toSetEnum does",
    async (conjunct, interval, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1 /\\ ${conjunct}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([
        result.failure?.message,
        result.failure?.trace.map((step) => formatValue(step.state.x)),
        formatCallStackLines(result),
        [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
        result.failure?.exitCode,
      ]).toEqual([getIntervalSizeMessage(interval), ["0"], callStack, [1, 1, 0, 1], 75]);
    },
  );

  it("reports the behavior up to a disabled action whose CHOOSE sizes an interval past 32 bits, which the tier took for a deadlock", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nA1 == (x < 4) /\\ (x' = x + 1) /\\ ((CHOOSE n \\in 0..2147483647 : TRUE) = (x - 2)) /\\ (y' = ((-7) \\div (-1)))\nA2 == x >= 4 /\\ UNCHANGED <<x, y>>\nNext == A1 \\/ A2\nInit == x = 0 /\\ y = ((-7) \\div 7)\nInv1 == (y # ((-x) * x))\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv1",
    });
    expect([
      result.failure?.message,
      result.failure?.trace.map((step) => [formatValue(step.state.x), formatValue(step.state.y)]),
      formatCallStackLines(result),
      [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
      result.failure?.exitCode,
    ]).toEqual([
      getIntervalSizeMessage("0..2147483647"),
      [["0", "-1"]],
      [
        "Line 4, column 7 to line 4, column 107 in M",
        "Line 4, column 7 to line 4, column 80 in M",
        "Line 4, column 7 to line 4, column 29 in M",
        "Line 4, column 8 to line 4, column 12 in M",
        "Line 4, column 19 to line 4, column 28 in M",
        "Line 4, column 35 to line 4, column 79 in M",
        "Line 4, column 36 to line 4, column 68 in M",
      ],
      [1, 1, 0, 1],
      75,
    ]);
  });

  it.each([
    ["", "x < 0 /\\ x' = Len([i \\in 1..2147483647 |-> i])"],
    ["", "x < 0 /\\ x' = [i \\in 1..2147483647 |-> i][1]"],
    ["", "x < 0 /\\ <<x>> \\in [1..2147483647 -> Int] /\\ x' = 1"],
    ["S == 1..2147483647", "x < 0 /\\ x' = Cardinality(S \\cup {x})"],
    ["S == SUBSET (1..30)", "x < 0 /\\ x' = Cardinality(S \\cup {{x}})"],
    [
      "S == UNION ([a: [1..12 -> 0..3]] \\cup [b: 1..3])",
      "x < 0 /\\ x' = IF {} \\in S THEN 1 ELSE 2",
    ],
  ])(
    "compiles no constant set too large to enumerate, which TLC never enumerates in a disabled action: %s Next == %s",
    async (definition, next) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences, FiniteSets\nVARIABLE x\n${definition}\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        1,
        1,
      ]);
    },
  );

  it.each([
    ["f = [i \\in 1 .. 3 |-> 0]", "f' = [f EXCEPT ![1] = 1 - @]", ["<<0, 0, 0>>"]],
    ["f = <<0, 0>>", "f' = IF Len(f) < 3 THEN Append(f, 1) ELSE f", ["<<0, 0>>", "<<0, 0, 1>>"]],
  ])(
    "finds a sequence of another length outside a function set on a constant domain, as TLC does: Init == %s",
    async (init, next, trace) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences\nVARIABLE f\nInit == ${init}\nNext == ${next}\nInv == f \\in [{1, 2} -> Int]\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([
        result.status,
        result.violation?.name,
        result.violation?.trace.map((step) => formatValue(step.state.f)),
      ]).toEqual(["invariant-violation", "Inv", trace]);
    },
  );

  it.each([
    ["\\A p, q \\in P : Len(net[p][q]) <= 2", 0, 0, [0, 1, 2, 3]],
    ["\\A q, p \\in P : Len(net[p][q]) <= 2", 0, 0, [0, 1, 2, 3]],
    ["\\A p, q \\in P : Len(net[p][q]) + 2 >= Len(net[q][p])", 0, 0, [0, 1, 2, 3]],
    ["\\A p, q \\in P : Len(net[p][q]) <= Len(net[p][p]) + 2", 0, 0, [0, 1, 2, 3]],
    ["\\A p, q \\in P : Len(net[p][p]) <= bound + q - q + 1", 0, -1, [0, 1, 2, 3, 3]],
    ["\\A p, q \\in P : Len(net[p][q]) <= 2", 3, 0, [3]],
  ])(
    "finds the row of a function that breaks %s from length %i, as TLC does",
    async (invariant, first, change, lengths) => {
      const source = `---- MODULE M ----
EXTENDS Integers, Sequences
VARIABLES net, bound
P == 1 .. 3
Init == net = [p \\in P |-> [q \\in P |-> IF p = 3 /\\ q = 2 THEN SubSeq(<<7, 7, 7>>, 1, ${first}) ELSE <<>>]] /\\ bound = 2
Next == net' = [net EXCEPT ![3][2] = IF Len(@) = 3 THEN @ ELSE Append(@, 7)] /\\ bound' = bound + ${change}
Inv == ${invariant}
====`;
      const config = "INIT Init\nNEXT Next\nINVARIANT Inv";
      const results = await Promise.all(
        [undefined, INTERPRETED_SET_SIZE].map((maxSetSize) =>
          check({ source, config, maxSetSize }),
        ),
      );
      for (const result of results) {
        expect(result.status).toBe("invariant-violation");
        expect(
          result.violation?.trace.map((step) => formatValue(step.state.net).split("7").length - 1),
        ).toEqual(lengths);
      }
      expect(results[0]).toEqual(results[1]);
    },
  );

  it.each([
    ["Append(queue, <<Len(queue) + 1, 7>>)", "1 .. Len(queue)", 4, false],
    ["<<<<Len(queue) + 1, 7>>>> \\o queue", "1 .. Len(queue)", 4, false],
    ["[i \\in 1 .. Len(queue) + 1 |-> <<IF i = 2 THEN 5 ELSE 1, 7>>]", "DOMAIN queue", 2, false],
    [
      "IF Len(queue) = 3 THEN Tail(queue) ELSE Append(queue, <<IF turn > 6 THEN 9 ELSE 1, 7>>)",
      "DOMAIN queue",
      3,
      false,
    ],
    ["Append(queue, <<2, 7>>)", "1 .. Len(queue)", 3, true],
    ["Append(queue, <<IF turn = 2 THEN 9 ELSE 1, 7>>)", "1 .. Len(queue) - 1", 3, false],
    ["Append(queue, <<IF turn = 2 THEN 9 ELSE 1, 7>>)", "2 .. Len(queue)", 3, false],
  ])(
    "finds the item that breaks an invariant after %s in %s, as the interpreter does",
    async (queue, domain, bound, isKept) => {
      const source = `---- MODULE M ----
EXTENDS Integers, Sequences
VARIABLES queue, turn
Init == queue = <<>> /\\ turn = 0
Next == turn < 9 /\\ turn' = turn + 1 /\\ queue' = ${queue}
Inv == \\A i \\in ${domain} : queue[i][2] = 7 => queue[i][1] < ${bound}
====`;
      const config = "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE";
      const [typed, interpreted] = await Promise.all(
        [undefined, INTERPRETED_SET_SIZE].map((maxSetSize) =>
          check({ source, config, maxSetSize }),
        ),
      );
      expect(typed.status === "invariant-violation").toBe(!isKept);
      expect(typed).toEqual(interpreted);
    },
  );

  it.each([
    ["Append(@, new)", 4],
    ["<<new>> \\o @", 4],
    ["IF Len(@) < 3 THEN Append(@, new) ELSE Tail(@)", 5],
    ["IF Len(@) < 3 THEN Append(@, new) ELSE Append(Tail(@), new)", 7],
    ["IF Len(@) < 3 THEN Append(@, new) ELSE <<@[1], new, @[2]>>", 7],
    ["IF Len(@) < 3 THEN Append(@, new) ELSE <<>>", 9],
    ["IF Len(@) < 3 THEN Append(@, new) ELSE Tail(@)", 20],
  ])(
    "finds the message that breaks the type of a channel after %s at turn %i, as the interpreter does",
    async (channel, broken) => {
      const source = `---- MODULE M ----
EXTENDS Integers, Sequences
VARIABLES net, turn
new == [kind |-> IF turn = ${broken} THEN "bad" ELSE "good", at |-> turn % 3]
Init == net = [p \\in 1 .. 2 |-> <<>>] /\\ turn = 0
Next == turn < 12 /\\ turn' = turn + 1 /\\ \\E p \\in 1 .. 2 : net' = [net EXCEPT ![p] = ${channel}]
TypeOK == net \\in [1 .. 2 -> Seq([kind : {"good"}, at : 0 .. 2])]
====`;
      const config = "INIT Init\nNEXT Next\nINVARIANT TypeOK\nCHECK_DEADLOCK FALSE";
      const [typed, interpreted] = await Promise.all(
        [undefined, INTERPRETED_SET_SIZE].map((maxSetSize) =>
          check({ source, config, maxSetSize }),
        ),
      );
      expect(typed.status === "invariant-violation").toBe(broken < 12);
      expect(typed).toEqual(interpreted);
    },
  );

  it("checks the action constraints of a step that changes nothing, as TLC does", async () => {
    const [typed, interpreted] = await Promise.all([
      checkFixture("StutteringConstraint", { isWarningEnabled: true }),
      checkFixture("StutteringConstraint", { isWarningEnabled: true, isTyped: false }),
    ]);
    expect(typed.failure?.message).toBe("The second argument of \\div is 0.");
    expect(typed).toEqual(interpreted);
  });

  it("falls back without enumerating a recursive function that an initial state applies outside its domain, as TLC evaluates Init once", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nTab[n \\in 0..3] == IF n = 0 THEN 0 ELSE Tab[n - 1] + 2\nInit == x = 0 /\\ Tab[x + 5] >= 0\nNext == x' = (x + 1) % 3 /\\ Tab[x] >= 0\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(
      "In applying the function\n(0 :> 0 @@ 1 :> 2 @@ 2 :> 4 @@ 3 :> 6),\nthe first argument is:\n5\nwhich is not in its domain.\n",
    );
  });

  it.each([
    ["in Init", 'PrintT("start") /\\ x \\in 0..2 /\\ Print(2 + 1, TRUE)', "TRUE", "x <= 90", false],
    ["of a state in Init", "x \\in 0..2 /\\ PrintT(x)", "TRUE", "x <= 90", true],
    ["in a branch never taken", "x = 0", "TRUE", 'x <= 90 \\/ PrintT("high")', false],
    ["of a state in a branch never taken", "x = 0", "TRUE", "x <= 90 \\/ PrintT(x)", true],
    [
      "in a function never applied",
      "x = 0",
      "TRUE",
      'x <= 90 \\/ [n \\in 1..2 |-> PrintT("f")][1]',
      true,
    ],
    ["in a late step", "x = 0", 'x = 70 => PrintT("late")', "x <= 90", true],
    ["in Init and a late step", 'Print("start", x = 0)', 'x = 70 => PrintT("late")', "TRUE", true],
    ["in Init before a violation", 'Print("start", x = 0)', "TRUE", "x < 60", true],
    ["in a violated invariant", "x = 0", "TRUE", 'x < 60 \\/ Print("bad", FALSE)', true],
    ["in an Init that fails", 'x = 1 /\\ PrintT("a") /\\ 1 \\div 0 = 0', "TRUE", "TRUE", true],
    [
      "in an Init that fails after a state",
      "x \\in 0..1 /\\ PrintT(x) /\\ 1 \\div (1 - x) = 1",
      "TRUE",
      "TRUE",
      true,
    ],
  ])(
    "prints what Print writes %s once, as the interpreter does",
    async (_name, init, step, invariant, isDeclined) => {
      const source = `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == ${init}\nNext == (${step}) /\\ x' = IF x = 80 THEN x ELSE x + 1\nInv == ${invariant}\n====`;
      const run = async (maxSetSize: number | undefined) => {
        const lines: string[] = [];
        const result = await checkOnTier({
          source,
          config: "INIT Init\nNEXT Next\nINVARIANT Inv",
          maxSetSize,
          onPrint: (line) => lines.push(String(line)),
        });
        return { lines, result };
      };
      const typed = await run(undefined);
      const interpreted = await run(INTERPRETED_SET_SIZE);
      expect(typed.lines).toEqual(interpreted.lines);
      expect(typed.result.counts).toEqual(interpreted.result.counts);
      expect(typed.result.message).toBe(interpreted.result.message);
      expect(interpreted.result.isTierDeclined).toBe(true);
      expect(typed.result.isTierDeclined).toBe(isDeclined);
    },
  );

  it("enumerates an Init that fails before its first state once, as TLC evaluates Init once", async () => {
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nInit == x = 0 /\\ Assert(FALSE, "stop")\nNext == x\' = x\n====',
      config: "INIT Init\nNEXT Next",
    });
    const coverage = await session.post("Profiler.takePreciseCoverage");
    session.disconnect();
    const enumerations = coverage.result
      .flatMap((script) => script.functions)
      .filter((block) => block.functionName === "forEachInitialState")
      .reduce((count, block) => count + block.ranges[0].count, 0);
    expect(result.failure?.message).toBe(
      'The first argument of Assert evaluated to FALSE; the second argument was:\n"stop"',
    );
    expect(enumerations).toBe(1);
  });

  it.each([
    ["Torus", 90153, 45076, 2.8e-13],
    ["SymmetricTorus", 98404, 32801, 1e-12],
    ["ProjectedTorus", 90153, 45076, 5.4e-13],
    ["SymmetricProjection", 98404, 32801, 2.9e-13],
    ["MaskedCounters", 114245, 28561, 2.9e-13],
    ["PagedTorus", 105801, 52900, 1.1e-13],
    ["GridMarks", 147457, 49152, 1e-13],
    ["LongNames", 115201, 57600, 2.5e-13],
  ])(
    "finds the fingerprint distance TLC reports in %s, as the interpreter does",
    async (name, generatedStates, distinctStates, probability) => {
      const [typed, interpreted] = await Promise.all([
        checkFixture(name, { isWarningEnabled: false }),
        checkFixture(name, { isWarningEnabled: false, isTyped: false }),
      ]);
      expect([typed.generatedStates, typed.distinctStates]).toEqual([
        generatedStates,
        distinctStates,
      ]);
      expect(typed.fingerprintDistance).toBeDefined();
      expect(typed.fingerprintDistance).toBe(interpreted.fingerprintDistance);
      expect(getActualProbability(typed.fingerprintDistance ?? 0n)).toBe(probability);
    },
  );

  it.each([false, true])(
    "finds TLC's trace after the state table grows, with isFingerprintDistanceSkipped %s",
    async (isFingerprintDistanceSkipped) => {
      const result = await check({
        source: String.raw`---- MODULE Diagonal ----
EXTENDS Naturals
VARIABLES x, y
Init == x = 0 /\ y = 0
Next == (x' = x + 1 /\ y' = y) \/ (y' = y + 1 /\ x' = x)
Inv == x + y < 500 \/ y # 3
====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        isFingerprintDistanceSkipped,
      });
      expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([
        249507, 125254, 501,
      ]);
      expect(
        result.violation?.trace.map((step) => [
          formatValue(step.state.x),
          formatValue(step.state.y),
        ]),
      ).toEqual([
        ...Array.from({ length: 498 }, (_value, index) => [String(index), "0"]),
        ["497", "1"],
        ["497", "2"],
        ["497", "3"],
      ]);
    },
  );

  it("matches TLC's fingerprints for strings and records across the lookup table limits", async () => {
    const result = await check({
      source: String.raw`---- MODULE Runs ----
EXTENDS Naturals
VARIABLES x, y, tag, seen
Init ==
  /\ x = 0 /\ y = 0
  /\ tag \in {"aaa", "bbbb", "12345678901234567890123456789012345678901234567890123456789", "123456789012345678901234567890123456789012345678901234567890"}
  /\ seen = {[id |-> tag]}
Next ==
  /\ UNCHANGED <<tag, seen>>
  /\ \/ x' = (x + 1) % 110 /\ UNCHANGED y
     \/ y' = (y + 1) % 110 /\ UNCHANGED x
====`,
      config: "INIT Init\nNEXT Next",
    });
    expect([result.generatedStates, result.distinctStates]).toEqual([96804, 48400]);
    expect(getActualProbability(result.fingerprintDistance ?? 0n)).toBe(6.6e-10);
  });

  it.each([
    "tag, counts, flags, isOn, last",
    "counts, flags, isOn, last, tag",
    "isOn, last, flags, tag, counts",
    "last, tag, isOn, counts, flags",
  ])("fingerprints packed functions as the interpreter does, with variables %s", async (names) => {
    const model = {
      source: String.raw`---- MODULE PackedFunctions ----
EXTENDS Naturals
VARIABLES ${names}
Init ==
  /\ tag \in {"a", "longer"}
  /\ counts = [key \in 1..4 |-> 0]
  /\ flags = [key \in {"p", "second", "third", "x4", "x5", "x6", "x7", "x8", "x9"} |-> FALSE]
  /\ isOn = FALSE
  /\ last = [key \in 1..2 |-> 0]
Next ==
  \/ \E key \in 1..4 : counts[key] < 6 /\ counts' = [counts EXCEPT ![key] = @ + 1]
      /\ last' = [last EXCEPT ![1 + (key % 2)] = (@ + key) % 5] /\ UNCHANGED <<tag, flags, isOn>>
  \/ \E key \in {"p", "x9"} : flags' = [flags EXCEPT ![key] = ~@] /\ UNCHANGED <<tag, counts, isOn, last>>
  \/ isOn' = ~isOn /\ UNCHANGED <<tag, counts, flags, last>>
====`,
      config: "INIT Init\nNEXT Next",
    };
    const [typed, interpreted] = await Promise.all([
      check(model),
      check({ ...model, maxSetSize: INTERPRETED_SET_SIZE }),
    ]);
    expect(typed.distinctStates).toBeGreaterThan(1000);
    expect(typed.distinctStates).toBe(interpreted.distinctStates);
    expect(typed.fingerprintDistance).toBeDefined();
    expect(typed.fingerprintDistance).toBe(interpreted.fingerprintDistance);
  });

  it.each([
    [
      "all fields",
      "votes' = [votes EXCEPT ![place][voter].seen = bal, ![place][voter].cast = bal]",
    ],
    ["@ first", "votes' = [votes EXCEPT ![place][voter].seen = IF @ < bal THEN bal ELSE @]"],
    [
      "@ later",
      "votes' = [votes EXCEPT ![place][voter].seen = bal, ![place][voter].cast = IF @ < 1 THEN bal ELSE @]",
    ],
    [
      "one field twice",
      "votes' = [votes EXCEPT ![place][voter].seen = bal, ![place][voter].seen = @ % 2]",
    ],
    [
      "one field twice without @",
      "votes' = [votes EXCEPT ![place][voter].seen = 0, ![place][voter].seen = bal]",
    ],
    [
      "different paths",
      "votes' = [votes EXCEPT ![place][voter].seen = bal, ![1][voter].cast = bal]",
    ],
    ["whole records", "votes' = [votes EXCEPT ![place][voter] = [seen |-> bal, cast |-> 0]]"],
  ])("keeps a function that EXCEPT doesn't change, with %s", async (_name, update) => {
    const model = {
      source: String.raw`---- MODULE KeptFunctions ----
EXTENDS Naturals
VARIABLES votes, sent, log
Init ==
  /\ votes = [place \in 1..2 |-> [voter \in {"a", "b"} |-> [seen |-> 0, cast |-> 0]]]
  /\ sent = {}
  /\ log = [last |-> 0, name |-> "a"]
Next == \E place \in 1..2, voter \in {"a", "b"}, bal \in 0..2 :
  /\ votes[place][voter].seen <= bal
  /\ ${update}
  /\ sent' = sent \cup {<<voter, bal>>}
  /\ log' = [log EXCEPT !.last = IF bal = 2 THEN place ELSE @, !.name = voter]
Inv == \/ votes[1]["a"].seen < 2 \/ votes[2]["b"].seen < 2 \/ log.last # 2
====`,
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    };
    const violating = { ...model, config: `${model.config}\nINVARIANT Inv` };
    const [typed, interpreted, violated, expected] = await Promise.all([
      check(model),
      check({ ...model, maxSetSize: INTERPRETED_SET_SIZE }),
      check(violating),
      check({ ...violating, maxSetSize: INTERPRETED_SET_SIZE }),
    ]);
    expect(typed.distinctStates).toBeGreaterThan(50);
    expect(typed).toEqual(interpreted);
    expect(violated).toEqual(expected);
  });

  it.each([
    [
      "the kind first",
      String.raw`\E mes \in sent : mes.kind = "ask" /\ mes.from # node /\ Answer(mes)`,
    ],
    [
      "the kind second",
      String.raw`\E mes \in sent : mes.from # node /\ mes.kind = "ask" /\ Answer(mes)`,
    ],
    [
      "the kind twice",
      String.raw`\E mes \in sent : mes.kind = "ask" /\ mes.kind = "ask" /\ Answer(mes)`,
    ],
    ["one action for two kinds", String.raw`Take("ask", TRUE) \/ Take("tell", FALSE)`],
    [
      "an operator that tests another message",
      String.raw`\E mes \in sent : /\ mes.kind = "ask"
        /\ \/ \E other \in sent : LET Pick(one) == one.kind = "tell" /\ one.to = node IN Pick(other)
                                  \/ mes.from = 1
        /\ Answer(mes)`,
    ],
    [
      "two messages",
      String.raw`\/ \E mes \in sent : mes.kind = "ask" /\ mes.from # node /\ mes.bal = 2 /\ Answer(mes)
     \/ \E mes \in sent : mes.kind = "ask" /\ \E other \in sent : other.kind = "tell" /\ other.to = mes.from /\ Answer(mes)`,
    ],
    [
      "a message from a filter",
      String.raw`\E mes \in {one \in sent : one.kind = "ask" /\ one.from # node} : mes.kind = "ask" /\ Answer(mes)`,
    ],
  ])("finds the messages of a large set with %s", async (_name, step) => {
    const model = {
      source: String.raw`---- MODULE ManyMessages ----
EXTENDS Naturals
VARIABLES sent, seen
Message == [kind : {"ask"}, from : 1..3, bal : 0..7]
  \cup [kind : {"tell"}, from : 1..3, to : 1..3, bal : 0..7]
TypeOK == sent \subseteq Message /\ seen \in [1..3 -> 0..7]
Init == sent = {} /\ seen = [node \in 1..3 |-> 0]
Send(mes) == sent' = sent \cup {mes}
Next == \E node \in 1..3 :
  LET Answer(mes) == /\ mes.bal > seen[node]
                     /\ seen' = [seen EXCEPT ![node] = mes.bal]
                     /\ Send([kind |-> "tell", from |-> node, to |-> mes.from, bal |-> mes.bal])
      Take(kind, isAnswered) == \E mes \in sent :
        /\ mes.kind = kind
        /\ IF isAnswered THEN Answer(mes)
           ELSE mes.to = node /\ mes.bal = 7 /\ sent' = sent \ {mes} /\ UNCHANGED seen
  IN \/ \E bal \in {2, 7} : Send([kind |-> "ask", from |-> node, bal |-> bal]) /\ UNCHANGED seen
     \/ ${step}
Inv == \E node \in 1..3 : seen[node] < 7
====`,
      config: "INIT Init\nNEXT Next\nINVARIANT TypeOK\nCHECK_DEADLOCK FALSE",
    };
    const violating = { ...model, config: `${model.config}\nINVARIANT Inv` };
    const [typed, interpreted, violated, expected] = await Promise.all([
      check(model),
      check({ ...model, maxSetSize: INTERPRETED_SET_SIZE }),
      check(violating),
      check({ ...violating, maxSetSize: INTERPRETED_SET_SIZE }),
    ]);
    expect(typed.distinctStates).toBeGreaterThan(500);
    expect(typed).toEqual(interpreted);
    const getTrace = (result: typeof violated) =>
      result.violation?.trace.map((entry) => [
        entry.action,
        formatValue(entry.state.sent),
        formatValue(entry.state.seen),
      ]);
    expect(violated.violation?.trace.length).toBeGreaterThan(3);
    expect(getTrace(violated)).toEqual(getTrace(expected));
    expect(violated.distinctStates).toBe(expected.distinctStates);
  });

  it("checks functions that fill a 32-bit word as the interpreter does", async () => {
    const model = {
      source: String.raw`---- MODULE FullWords ----
EXTENDS Naturals, FiniteSets
VARIABLES bytes, nibbles
Init == bytes = [key \in 1..4 |-> 0] /\ nibbles = [key \in 1..8 |-> 15]
Next ==
  \/ \E key \in 1..4, step \in {85, 170} : bytes[key] + step < 256
      /\ bytes' = [bytes EXCEPT ![key] = @ + step] /\ UNCHANGED nibbles
  \/ \E key \in 1..8 : (\A earlier \in 1..key : nibbles[earlier] = 15 <=> earlier = key)
      /\ nibbles' = [nibbles EXCEPT ![key] = key] /\ UNCHANGED bytes
Inv == \/ Cardinality({key \in 1..8 : nibbles[key] = 15}) > 0
       \/ \E key \in 1..4 : bytes[key] # 255
====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    };
    const [typed, interpreted] = await Promise.all([
      check(model),
      check({ ...model, maxSetSize: INTERPRETED_SET_SIZE }),
    ]);
    expect(typed.violation?.trace.length).toBe(17);
    expect(typed).toEqual(interpreted);
  });

  it("finds the fingerprint distance TLC reports when it compares symmetric sets of records as packed numbers", async () => {
    const result = await checkFixture("PackedImages", { isWarningEnabled: false });
    expect([result.generatedStates, result.distinctStates]).toEqual([133645, 22274]);
    expect(getActualProbability(result.fingerprintDistance ?? 0n)).toBe(9.4e-12);
  });

  it("reports the initial states computed so far, as the interpreter does", async () => {
    const getCounts = async (isTyped: boolean) => {
      const counts: number[] = [];
      await check({
        source: readFileSync(join(FIXTURES, "GameOfLife.tla"), "utf8"),
        config: readFileSync(join(FIXTURES, "GameOfLife.cfg"), "utf8"),
        isWarningEnabled: false,
        maxSetSize: isTyped ? undefined : INTERPRETED_SET_SIZE,
        onProgress: (progress) => {
          if (progress.kind === "initial-states-progress") counts.push(progress.count);
        },
      });
      return counts;
    };
    const expected = [2, 4, 8, 16, 32, 64, 128, 256];
    expect(await getCounts(true)).toEqual(expected);
    expect(await getCounts(false)).toEqual(expected);
  });

  const checkCounter = async (init: string, next: string, options: { isTyped: boolean }) => {
    let now = 0;
    const reported: (CheckProgress["kind"] | SearchStatistics)[] = [];
    const result = await checkWithClock(
      {
        source: `---- MODULE Counter ----\nEXTENDS Integers\nVARIABLE x\nInit == ${init}\nNext == x < 1000 /\\ x' = ${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        maxSetSize: options.isTyped ? undefined : INTERPRETED_SET_SIZE,
        onProgress: (progress) =>
          reported.push(progress.kind === "progress" ? progress.statistics : progress.kind),
      },
      { now: () => (now += 1000) },
    );
    return { status: result.status, reported };
  };

  it.each([true, false])(
    "reports its progress every minute after the initial states when isTyped is %s, as TLC does",
    async (isTyped) => {
      const checked = await checkCounter("x = 0", "x + 1", { isTyped });
      const progress = checked.reported.filter((entry) => typeof entry !== "string");
      expect(checked.reported.slice(0, 3)).toEqual([
        "parsed",
        "initial-states-started",
        "initial-states-computed",
      ]);
      expect(progress.length).toBeGreaterThan(0);
      for (const statistics of progress)
        expect([statistics.distinctStates, statistics.depth, statistics.queuedStates]).toEqual([
          statistics.generatedStates,
          statistics.generatedStates,
          0,
        ]);
    },
  );

  it.each([true, false])(
    "leaves the state it expands off the queue it reports when isTyped is %s, as TLC's worker does",
    async (isTyped) => {
      const checked = await checkCounter("x \\in 0..9", "x + 10", { isTyped });
      const progress = checked.reported.filter((entry) => typeof entry !== "string");
      const searched = progress.filter((statistics) => statistics.generatedStates < 1010);
      expect(searched.length).toBeGreaterThan(0);
      for (const statistics of searched) expect(statistics.queuedStates).toBe(9);
    },
  );

  it("checks the temporal properties on the graph so far before its first progress report, as TLC's periodic work does after it expands x = 63", async () => {
    let now = 0;
    const reported: string[] = [];
    const result = await checkWithClock(
      {
        source:
          "---- MODULE Slow ----\nEXTENDS Naturals\nVARIABLE x\nNext == x < 200 /\\ x' = x + 1\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(Next)\nProp == <>(x = 200)\n====",
        config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
        onProgress: (progress) => {
          if (progress.kind === "liveness-started") {
            reported.push(`${progress.isComplete ? "complete" : "current"} ${progress.states}`);
          }
          if (progress.kind === "liveness-finished" || progress.kind === "progress") {
            reported.push(progress.kind);
          }
        },
      },
      { now: () => (now += 4000) },
    );
    expect([result.status, reported]).toEqual([
      "success",
      ["current 65", "liveness-finished", "progress", "complete 201", "liveness-finished"],
    ]);
  });

  it("reports a violation its periodic check finds without searching again", async () => {
    let now = 0;
    const reported: string[] = [];
    const result = await checkWithClock(
      {
        source:
          "---- MODULE Cycle ----\nEXTENDS Naturals\nVARIABLE x\nNext == IF x < 30 THEN x' \\in {(x + 1) % 30, x + 100} ELSE x < 400 /\\ x' = x + 1\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(Next)\nProp == []<>(x >= 100)\n====",
        config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
        onProgress: (progress) => {
          if (progress.kind === "liveness-started") {
            reported.push(`${progress.isComplete ? "complete" : "current"} ${progress.states}`);
          }
        },
      },
      { now: () => (now += 4000) },
    );
    expect([result.status, result.violation?.name, reported]).toEqual([
      "liveness-violation",
      "Prop",
      ["current 64"],
    ]);
    expect([result.violation?.trace.length, result.violation?.loopStart]).toEqual([30, 0]);
  });

  it("orders a state's successors for liveness by the fingerprints of their symmetric representatives, as TLC's SetOfStates does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANTS P, none\nVARIABLES n, u, v\nvars == <<n, u, v>>\nInit == n = 0 /\\ u = [who |-> none, k |-> 0] /\\ v = {}\nA1(p) == n < 3 /\\ n' = n + 1 /\\ v' = v \\cup {p} /\\ UNCHANGED u\nA2(p) == n' = n /\\ u' = [who |-> p, k |-> 1 - u.k] /\\ v' = v \\cup {p}\nNext == \\E p \\in P : A1(p) \\/ A2(p)\nSpec == Init /\\ [][Next]_vars /\\ \\A p \\in P : WF_vars(A2(p))\nProp == <>(n = 3)\nSym == Permutations(P)\n====",
      config:
        "SPECIFICATION Spec\nCONSTANTS P = {p1, p2}\nnone = none\nSYMMETRY Sym\nPROPERTY Prop",
    });
    expect([
      result.status,
      result.violation?.name,
      result.generatedStates,
      result.distinctStates,
    ]).toEqual(["liveness-violation", "Prop", 77, 22]);
  });

  it("rebuilds the paths to a long lasso's states, as TLC prints them", async () => {
    const result = await check({
      source:
        "---- MODULE Fa ----\nEXTENDS Naturals\nCONSTANT K\nVARIABLES x, b\nNext == (x < K /\\ x' = x + 1 /\\ UNCHANGED b) \\/ (x = K /\\ b' = ~b /\\ UNCHANGED x)\nSpec == x = 0 /\\ b = FALSE /\\ [][Next]_<<x, b>> /\\ WF_<<x, b>>(Next)\nReturns == []<>(x = 0)\n====",
      config: "SPECIFICATION Spec\nCONSTANT K = 6000\nPROPERTY Returns",
    });
    expect([
      result.status,
      result.violation?.properties,
      result.violation?.trace.length,
      result.violation?.loopStart,
    ]).toEqual(["liveness-violation", ["Returns"], 6002, 6000]);
  });

  it("rebuilds a lasso through every state of a large ring in one pass over the search's bits", async () => {
    const result = await check({
      source:
        "---- MODULE Fa ----\nEXTENDS Naturals\nCONSTANT K\nVARIABLE x\nNext == x' = (x + 1) % K\nSpec == x = 0 /\\ [][Next]_x /\\ WF_x(Next)\nSettles == <>[](x = 0)\n====",
      config: "SPECIFICATION Spec\nCONSTANT K = 80000\nPROPERTY Settles",
    });
    expect([result.status, result.violation?.trace.length, result.violation?.loopStart]).toEqual([
      "liveness-violation",
      80000,
      0,
    ]);
  });

  it("reports no progress below the last report when the interpreter checks again what the tier searched, as TLC's counts never go back", async () => {
    let now = 0;
    const reported: SearchStatistics[] = [];
    const result = await checkWithClock(
      {
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x, r\nInit == x = 0 /\\ r = [i \\in 1..3 |-> i]\nNext == x < 1000 /\\ x' = x + 1 /\\ r' = IF x = 900 THEN [r EXCEPT ![x] = 0] ELSE r\n====",
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        onProgress: (progress) => {
          if (progress.kind === "progress") reported.push(progress.statistics);
        },
      },
      { now: () => (now += 1000) },
    );
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([
      1001, 1001, 1001,
    ]);
    expect(reported.length).toBeGreaterThan(1);
    for (let index = 0; index < reported.length; index++) {
      const statistics = reported[index];

      const previous = reported[index - 1] ?? statistics;
      expect([
        statistics.generatedStates >= previous.generatedStates,
        statistics.distinctStates >= previous.distinctStates,
      ]).toEqual([true, true]);
    }
  });

  it("reports the initial states once when the interpreter checks again what the tier searched", async () => {
    const checked = await checkCounter("x = 0", "x + 1 + 0 \\div (500 - x)", { isTyped: true });
    expect([
      checked.status,
      checked.reported.filter((entry) => entry === "initial-states-computed").length,
      checked.reported.some((entry) => typeof entry !== "string"),
    ]).toEqual(["error", 1, true]);
  });

  it.each([
    [
      "the same EXCEPT",
      "F(s) == [s EXCEPT !.b = 1]\nInit == x = 0 /\\ r = F([a |-> 0])\nNext == x < 20 /\\ x' = x + 1 /\\ r' = IF x % 5 = 0 THEN F(r) ELSE r",
      4,
    ],
    [
      "different EXCEPTs",
      "Init == x = 0 /\\ r = [[a |-> 0] EXCEPT !.b = 1]\nNext == x < 3 /\\ x' = x + 1 /\\ r' = [r EXCEPT !.c = x]",
      3,
    ],
  ])(
    "raises a warning in Init once when Init and Next warn through %s, as TLC does",
    async (_name, body, nextWarnings) => {
      const reported: string[] = [];
      await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x, r\n${body}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        onProgress: (progress) => {
          if (progress.kind === "warning" || progress.kind === "initial-states-computed") {
            reported.push(progress.kind);
          }
        },
      });
      expect(reported).toEqual([
        "warning",
        "initial-states-computed",
        ...Array.from({ length: nextWarnings }, () => "warning"),
      ]);
    },
  );

  it.each([
    ["c < 3 /\\ c' = c + 1", 4],
    ["c' \\in {1, 2} /\\ c' > 1", 5],
  ])(
    "takes ENABLED %s through an instance that keeps its variable for the instancing module's, as TLC does",
    async (action, states) => {
      const results = await Promise.all(
        [undefined, INTERPRETED_SET_SIZE].map((maxSetSize) =>
          check({
            source:
              "---- MODULE G ----\nEXTENDS Integers\nVARIABLE c\nINSTANCE Hi\nInit == c = 0\nNext == Can /\\ c < 4 /\\ c' = c + 1\n====",
            config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
            maxSetSize,
            loadModule: (name) =>
              name === "Hi"
                ? `---- MODULE Hi ----\nEXTENDS Integers\nVARIABLES c\nA == ${action}\nCan == ENABLED A\n====`
                : undefined,
          }),
        ),
      );
      expect(
        results.map((result) => [result.status, result.generatedStates, result.distinctStates]),
      ).toEqual([
        ["success", states, states],
        ["success", states, states],
      ]);
    },
  );

  it("checks a spec that has no initial state to give a record its fields, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE E ----\nEXTENDS Integers\nVARIABLES x, z\nInit == x = 0 /\\ z = [a |-> 0] /\\ x /= 0\nNext == x' = x /\\ z' = [z EXCEPT !.a = 1]\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      0,
      0,
    ]);
  });

  it("draws a random constant definition once, as TLC run with -fp 0 -seed 4 does", async () => {
    const results = await Promise.all(
      [undefined, INTERPRETED_SET_SIZE].map((maxSetSize) =>
        check({
          source: readFileSync(join(FIXTURES, "RandomEdges.tla"), "utf8"),
          config: readFileSync(join(FIXTURES, "RandomEdges.cfg"), "utf8"),
          maxSetSize,
          seed: 4n,
        }),
      ),
    );
    expect(results.map((result) => result.generatedStates)).toEqual([5724, 5724]);
  });

  it("prints a constant definition once, as TLC does as it starts", async () => {
    const getLines = async (isTyped: boolean) => {
      const lines: string[] = [];
      await check({
        source: readFileSync(join(FIXTURES, "PrintedConstants.tla"), "utf8"),
        config: readFileSync(join(FIXTURES, "PrintedConstants.cfg"), "utf8"),
        isWarningEnabled: false,
        maxSetSize: isTyped ? undefined : INTERPRETED_SET_SIZE,
        onPrint: (line) => lines.push(String(line)),
      });
      return lines;
    };
    const expected = ['"hello"', '"unused"'];
    expect(await getLines(true)).toEqual(expected);
    expect(await getLines(false)).toEqual(expected);
  });

  it("prints a constant definition once with a replaced TLC module, as TLC does as it starts", async () => {
    const directory = join(FIXTURES, "bound-print");
    const getLines = async (isTyped: boolean) => {
      const lines: string[] = [];
      await check({
        source: readFileSync(join(directory, "BoundPrint.tla"), "utf8"),
        config: readFileSync(join(directory, "BoundPrint.cfg"), "utf8"),
        maxSetSize: isTyped ? undefined : INTERPRETED_SET_SIZE,
        loadModule: (name) =>
          name === "TLC" ? readFileSync(join(directory, "TLC.tla"), "utf8") : undefined,
        onPrint: (line) => lines.push(String(line)),
      });
      return lines;
    };
    expect(await getLines(true)).toEqual(['"x"  TRUE']);
    expect(await getLines(false)).toEqual(['"x"  TRUE']);
  });

  it("prints the set filters CarTalkPuzzle defines, as TLC does", async () => {
    const getLines = (isTyped: boolean) =>
      getPrintedLines(join(FIXTURES, "car-talk"), "MCCarTalk", { isTyped });
    const expected = [
      "{<<1, 3, 9>>}",
      [
        "{ << <<1, {}, {1}>>,",
        "     <<2, {1}, {3}>>,",
        "     <<3, {}, {3}>>,",
        "     <<4, {}, {1, 3}>>,",
        "     <<5, {1, 3}, {9}>>,",
        "     <<6, {3}, {9}>>,",
        "     <<7, {3}, {1, 9}>>,",
        "     <<8, {1}, {9}>>,",
        "     <<9, {}, {9}>>,",
        "     <<10, {}, {1, 9}>>,",
        "     <<11, {1}, {3, 9}>>,",
        "     <<12, {}, {3, 9}>>,",
        "     <<13, {}, {1, 3, 9}>> >> }",
      ].join("\n"),
    ];
    expect(await getLines(true)).toEqual(expected);
    expect(await getLines(false)).toEqual(expected);
  });

  it("prints a set filter through a definition that names it, as TLC does", async () => {
    const expected = ["{<<1, 2, 3>>, <<1, 2, 4>>, <<1, 3, 4>>, <<2, 3, 4>>}"];
    expect(await getPrintedLines(FIXTURES, "FilterAlias", { isTyped: true })).toEqual(expected);
    expect(await getPrintedLines(FIXTURES, "FilterAlias", { isTyped: false })).toEqual(expected);
  });

  it.each([
    ["CardinalitySteps", [6, 5, 5]],
    ["SequenceSteps", [9, 8, 8]],
  ])(
    "compiles %s with FiniteSets and Sequences as source modules, whose operators TLC overrides by module name",
    async (name, counts) => {
      expect(await checkOnTier(readFixture(join(FIXTURES, "source-modules"), name))).toEqual({
        isTierDeclined: false,
        counts,
      });
    },
  );

  it.each(["A", "B", "D", "E", "F", "H", "I", "J", "K", "L"])(
    "compiles the @ of Github1521%s.cfg as the f[d] it stands for, so a prime reads the next state",
    async (variant) => {
      const directory = join(import.meta.dirname, "../fixtures/github1521");
      expect(
        await checkOnTier({
          source: readFileSync(join(directory, "Github1521Semantics.tla"), "utf8"),
          config: readFileSync(join(directory, `Github1521${variant}.cfg`), "utf8"),
        }),
      ).toEqual({ isTierDeclined: false, counts: [3, 2, 2], message: undefined });
    },
  );

  it("leaves an operator argument unevaluated until the body reaches it, as TLC does", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nf == [n \\in 0..2 |-> n]\nPick(isLow, high) == IF isLow THEN 0 ELSE high\nLarger(a, b) == IF a > b THEN a ELSE b\nInit == x = 0\nNext == x' = Larger(Pick(x < 3, f[x + 5]), (x + 1) % 3)\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).toEqual({ isTierDeclined: false, counts: [4, 3, 3], message: undefined });
  });

  it.each([
    [
      "a parameter",
      "VARIABLES x, y\nBump(v) == v' = (v + 1) % 3\nInit == x = 0 /\\ y = 0\nNext == (Bump(x) /\\ y' = y) \\/ (Bump(y) /\\ x' = x)",
      [19, 9, 5],
    ],
    ["a definition", "VARIABLE x\nPx == x'\nInit == x = 0\nNext == Px = (x + 1) % 3", [4, 3, 3]],
  ])(
    "assigns the variable that %s primes, as TLC's getPrimedVar finds it",
    async (_name, body, counts) => {
      expect(
        await checkOnTier({
          source: `---- MODULE M ----\nEXTENDS Integers\n${body}\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ).toEqual({ isTierDeclined: false, counts, message: undefined });
    },
  );

  it("compares a next state with a function or sequence EXCEPT one index in a fairness condition, as TLC compares them", async () => {
    const options = {
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES f, s\nvars == <<f, s>>\nInit == f = [n \\in 1..2 |-> 0] /\\ s = <<0, 0>>\nInc(n) == f' = [f EXCEPT ![n] = (@ + 1) % 3] /\\ s' = [s EXCEPT ![n] = f[n]]\nNext == Inc(1) \\/ Inc(2)\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(Inc(1))\nSettles == <>[](f[2] = 0)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Settles",
    };
    expect(await checkOnTier(options)).toEqual({
      isTierDeclined: false,
      counts: [33, 16, 7],
      message: undefined,
    });
    const result = await check(options);
    expect([result.status, result.violation?.trace.length, result.violation?.loopStart]).toEqual([
      "liveness-violation",
      7,
      4,
    ]);
  });

  it("compiles membership, \\subseteq, \\cup, \\cap and \\ on sets of tuples, records and integers past a mask", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "SetOperations"))).toEqual({
      isTierDeclined: false,
      counts: [107, 38, 7],
    });
  });

  it("adds sets of records to a set past a mask and removes them as TLC does", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "RecordSets"))).toEqual({
      isTierDeclined: false,
      counts: [206277, 11097, 12],
    });
  });

  it("binds each record of a set whose loop adds a record that sorts before the others", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE net\nInit == net = {[k |-> 2], [k |-> 3]}\nNext == \\E m \\in net : m.k >= 2 /\\ net' = (net \\ {m}) \\cup {[k |-> m.k - 2]}\n====",
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual({ isTierDeclined: false, counts: [5, 4, 3] });
  });

  it("compiles application, EXCEPT and @@ on functions of tuples and of more than 16 integers past a mask", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "KeyedFunctions"))).toEqual({
      isTierDeclined: false,
      counts: [11885, 3110, 20],
    });
  });

  it("compares records of several shapes, sequences, tuples, sets and functions of growing domains", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "Equalities"))).toEqual({
      isTierDeclined: false,
      counts: [17017, 1872, 9],
    });
  });

  it("compiles RECURSIVE operators that read only their parameters once, and the others where they're applied", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "SharedRecursions"))).toEqual({
      isTierDeclined: false,
      counts: [25, 12, 4],
    });
  });

  it("compiles an operator the model substitutes with Len as Len, as TLC applies it", async () => {
    expect(await checkOnTier(readFixture(FIXTURES, "SubstitutedLength"))).toEqual({
      isTierDeclined: false,
      counts: [9, 8, 8],
    });
  });

  it.each([
    "(1 \\div a) \\in {}",
    "(1 \\div a) \\in {} \\cup {}",
    "(1 \\div a) \\notin {}",
    "~((1 \\div a) \\in {})",
  ])(
    "evaluates the element of %s before it tests membership in the empty set, as TLC's Tool does",
    async (test) => {
      expect(
        await checkOnTier({
          source: `---- MODULE EmptyMembership ----\nEXTENDS Integers\nVARIABLES x, a\nInit == x = 0 /\\ a = 0\nNext == x = 0 /\\ ${test} /\\ x' = 1 /\\ UNCHANGED a\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        }),
      ).toEqual({
        isTierDeclined: true,
        counts: [1, 1, 1],
        message: "The second argument of \\div is 0.",
      });
    },
  );

  it.each([
    [
      "(n + 1) :> 0",
      true,
      [1, 1, 1],
      `${UNEXPECTED_EXCEPTION}Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.TLC.CombineFcn(tlc2.value.impl.Value,tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to construct a set with too many elements (>1000000).`,
    ],
    ["n :> 0", false, [2, 2, 2], undefined],
  ])(
    "combines n keys with %s up to the key TLC's CombineFcn rejects past -maxSetSize",
    async (added, isTierDeclined, counts, message) => {
      expect(
        await checkOnTier({
          source: `---- MODULE LongCombine ----\nEXTENDS Integers, TLC\nVARIABLES x, n\nInit == x = 0 /\\ n = 1000000\nNext == x = 0 /\\ (([i \\in 1 .. n |-> 0] @@ (${added}))[1] = 0) /\\ x' = 1 /\\ UNCHANGED n\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        }),
      ).toEqual({ isTierDeclined, counts, message });
    },
  );

  it("declines a state that holds an interval past -maxSetSize, which TLC stores without enumerating", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE LongInterval ----\nEXTENDS Integers\nVARIABLE y\nInit == y = 1 .. 1000001\nNext == UNCHANGED y\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).toEqual({ isTierDeclined: true, counts: [2, 1, 1], message: undefined });
  });

  it.each([
    "x \\in 0 .. (y + 1000000)",
    "(y - 1) \\notin y .. (y + 1000000)",
    "(y .. y) \\subseteq (y .. (y + 1000000))",
    "~((y .. (y + 1)) \\subseteq ((y + 1) .. (y + 1000001)))",
  ])(
    "tests %s against an interval past -maxSetSize without listing it, as TLC's IntervalValue does",
    async (test) => {
      expect(
        await checkOnTier({
          source: `---- MODULE IntervalTest ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x = 0 /\\ ${test} /\\ x' = 1 /\\ UNCHANGED y\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        }),
      ).toEqual({ isTierDeclined: false, counts: [2, 2, 2], message: undefined });
    },
  );

  it("deopts on a sequence over 1 .. 2147483647 that a step only applies, which TLC's FcnLambdaValue never builds", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE LongSequence ----\nEXTENDS Integers, Sequences\nVARIABLES x, y\nInit == x = 0 /\\ y = 2147483647\nNext == x = 0 /\\ [i \\in 1 .. y |-> i][3] = 3 /\\ x' = 1 /\\ UNCHANGED y\n====",
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual({ isTierDeclined: true, counts: [2, 2, 2], message: undefined });
  });

  it("enumerates the SUBSET of a set whose element type a later disjunct widens to model values", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE WidenedSubset ----\nEXTENDS Naturals\nCONSTANTS N\nVARIABLES c, v\nInit == c = {} /\\ v = {}\nNext ==\n  \\/ \\E S \\in SUBSET ({1, 2} \\ c) : c' = v \\cup S /\\ UNCHANGED v\n  \\/ v' = N /\\ UNCHANGED c\n====",
        config: "CONSTANTS N = {n1}\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual({ isTierDeclined: false, counts: [40, 12, 3], message: undefined });
  });

  it("declines a state that holds a SUBSET past -maxSetSize, which TLC stores in a ValueVec of its size", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE LongSubset ----\nEXTENDS Integers, FiniteSets\nVARIABLES x, y\nInit == x = 0 /\\ y = SUBSET (1 .. 20)\nNext == x = 0 /\\ Cardinality({s \\in y : TRUE}) > 0 /\\ x' = 1 /\\ UNCHANGED y\n====",
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual({
      isTierDeclined: true,
      counts: [1, 1, 1],
      message: `${UNEXPECTED_EXCEPTION}Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to construct a set with too many elements (>1000000).`,
    });
  });

  it("deopts on a sequence past -maxSetSize that becomes a sparse function, whose domain TLC's ValueVec rejects", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE LongSparseSequence ----\nEXTENDS Integers, Sequences, FiniteSets, TLC\nVARIABLES x, s\nInit == x = 0 /\\ s = [i \\in 1 .. 250001 |-> 0]\nNext == /\\ x = 0\n        /\\ IF x = 5 THEN s = (0 :> 0) ELSE TRUE\n        /\\ Cardinality({i \\in (IF x = 0 THEN DOMAIN (s \\o s \\o s \\o s) ELSE {}) : TRUE}) > 0\n        /\\ x' = 1\n        /\\ UNCHANGED s\n====",
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      }),
    ).toEqual({ isTierDeclined: true, counts: [1, 1, 1], message: SET_BOUND_FAILURE });
  });

  it.each([
    ["{i \\in 1 .. 1000001 : TRUE}", true, [1, 1, 1], SET_BOUND_FAILURE],
    ["{i % 2 : i \\in 1 .. 1000001}", true, [1, 1, 1], SET_BOUND_FAILURE],
    ["{0 : a \\in 1 .. 1001, b \\in 1 .. 1000}", true, [1, 1, 1], SET_BOUND_FAILURE],
    ["{i \\in 1 .. 1000000 : TRUE}", false, [2, 2, 2], undefined],
    ["{i % 2 : i \\in 1 .. 1000000}", false, [2, 2, 2], undefined],
    ["{i \\in 1 .. 2000000 : i = 5}", false, [2, 2, 2], undefined],
  ])(
    "builds %s up to the element TLC's ValueVec rejects past -maxSetSize",
    async (set, isTierDeclined, counts, message) => {
      expect(
        await checkOnTier({
          source: `---- MODULE BoundedSet ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ ({} \\subseteq ${set}) /\\ x' = 1\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        }),
      ).toEqual({ isTierDeclined, counts, message });
    },
  );

  it.each([
    ["{i \\in 1 .. 1000001 : TRUE}", 1_000_001, false, [2, 2, 2], undefined],
    ["{i \\in 1 .. 1000002 : TRUE}", 1_000_001, true, [1, 1, 1], RAISED_SET_BOUND_FAILURE],
    ["{i % 2 : i \\in 1 .. 1000001}", 1_000_001, false, [2, 2, 2], undefined],
    ["{i % 2 : i \\in 1 .. 1000002}", 1_000_001, true, [1, 1, 1], RAISED_SET_BOUND_FAILURE],
    ["{x} \\cup (1 .. 1000001)", 1_000_001, true, [1, 1, 1], RAISED_SET_BOUND_FAILURE],
    ["{x} \\cup (1 .. 1100000)", 2_147_483_647, true, [2, 2, 2], undefined],
  ])(
    "stays on the tier for %s only while its elements fit a -maxSetSize of %i and it doesn't expand a long interval",
    async (set, maxSetSize, isTierDeclined, counts, message) => {
      expect(
        await checkOnTier({
          source: `---- MODULE RaisedBound ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ ({} \\subseteq ${set}) /\\ x' = 1\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
          maxSetSize,
        }),
      ).toEqual({ isTierDeclined, counts, message });
    },
  );

  it.each([
    [
      "x' = IF \\E r \\in [a : 1 .. 1001, b : 1 .. 1000 + x] : r.a = 1 THEN 1 ELSE 2",
      true,
      [1, 1, 1],
      SET_BOUND_FAILURE,
    ],
    [
      "x' = IF \\A r \\in [a : 1 .. 1001, b : 1 .. 1000 + x] : r.a > 0 THEN 1 ELSE 2",
      true,
      [1, 1, 1],
      SET_BOUND_FAILURE,
    ],
    [
      "x' = (CHOOSE r \\in [a : 1 .. 1001, b : 1 .. 1000 + x] : TRUE).a",
      true,
      [1, 1, 1],
      SET_BOUND_FAILURE,
    ],
    [
      "\\E r \\in [a : 1 .. 1001, b : 1 .. 1000 + x] : r.a = 1 /\\ x' = 1",
      true,
      [1, 1, 1],
      SET_BOUND_FAILURE,
    ],
    [
      "x' = IF \\E r \\in [a : 1 .. 1000, b : 1 .. 1000 + x] : r.a = 1 THEN 1 ELSE 2",
      false,
      [2, 2, 2],
      undefined,
    ],
  ])(
    "builds the set of records in %s before it tries one, as TLC's toSetEnum does up to -maxSetSize",
    async (step, isTierDeclined, counts, message) => {
      expect(
        await checkOnTier({
          source: `---- MODULE RecordBound ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ ${step}\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        }),
      ).toEqual({ isTierDeclined, counts, message });
    },
  );

  it.each([
    ["x = 0 /\\ \\E s \\in SUBSET (1 .. 20) : Cardinality(s) = 20 /\\ x' = 1", [2, 2, 2]],
    ["x = 0 /\\ x' = IF \\E s \\in SUBSET (1 .. 21) : 21 \\in s THEN 1 ELSE 2", [2, 2, 2]],
    [
      "x = 0 /\\ (CHOOSE s \\in SUBSET (1 .. 21) : Cardinality(s) = 2) = {1, 2} /\\ x' = 1",
      [2, 2, 2],
    ],
    [
      "x < 2 /\\ x' = x + Cardinality(CHOOSE s \\in SUBSET (1 .. 20 + x) : 20 + x \\in s)",
      [3, 3, 3],
    ],
  ])(
    "walks the subsets of a power set past -maxSetSize in TLC's order without building it: %s",
    async (step, counts) => {
      expect(
        await checkOnTier({
          source: `---- MODULE SubsetBound ----\nEXTENDS Integers, FiniteSets\nVARIABLE x\nInit == x = 0\nNext == ${step}\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        }),
      ).toEqual({ isTierDeclined: false, counts, message: undefined });
    },
  );

  it("draws initial states from a power set past -maxSetSize without building it", async () => {
    expect(
      await checkOnTier({
        source:
          "---- MODULE InitialSubset ----\nEXTENDS Integers, FiniteSets\nVARIABLE x\nInit == x \\in SUBSET (1 .. 20) /\\ Cardinality(x) = 19\nNext == UNCHANGED x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).toEqual({ isTierDeclined: false, counts: [40, 20, 1], message: undefined });
  });

  it.each([
    ["[b : 1..7000, a : 1..7000]", "x.a + x.b = 7001", "x.a < 5000", "[b |-> 1, a |-> 7000]"],
    ["(1..7000) \\X (1..7000)", "x[1] + x[2] = 7001", "x[2] < 5000", "<<1, 7000>>"],
    [
      "[b : 1..7000, a : 1..7000] \\cup {[c |-> 1]}",
      "x \\in [b : 1..1, a : 1..7000]",
      "x.a < 5000",
      "[b |-> 1, a |-> 5000]",
    ],
  ])(
    "streams the initial values of %s, which it can't hold at once",
    async (set, predicate, invariant, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x \\in ${set} /\\ ${predicate}\nNext == UNCHANGED x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([
        result.status,
        result.violation?.trace.map((step) => formatValue(step.state.x)),
      ]).toEqual(["invariant-violation", [expected]]);
    },
  );

  it.each([
    [
      "an invariant",
      "[1..40 -> {0, 1}]",
      "INVARIANT Bad",
      "Attempted to check equality of the function",
    ],
    [
      "an invariant",
      "((1..100000) \\X (1..100000)) \\cap ((5..9) \\X Nat)",
      "INVARIANT Bad",
      "Attempted to check equality of the function <<5, 1>> with the value:\n0",
    ],
    [
      "a constraint",
      "SUBSET (1..60)",
      "CONSTRAINT Bad",
      "Attempted to check equality of the set {} with the value:\n0",
    ],
  ])(
    "stops at the first initial state where %s fails to evaluate, not after all of %s",
    async (_kind, set, property, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x \\in ${set}\nNext == UNCHANGED x\nBad == x = 0\n====`,
        config: `INIT Init\nNEXT Next\n${property}`,
      });
      expect([result.status, result.generatedStates]).toEqual(["error", 1]);
      expect(result.failure?.message).toContain(message);
    },
  );

  it("doesn't list the left side of a \\cap in Next to size the set", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ x' \\in ((1..100000) \\X (1..100000)) \\cap ((5..9) \\X Nat) /\\ x' # 7\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.status, result.failure?.message]).toEqual([
      "error",
      `${UNEXPECTED_EXCEPTION}Attempted to check equality of the function <<5, 1>> with the value:\n7`,
    ]);
  });

  it("streams the bound of an ASSUME that filters a power set too large to keep as a constant", async () => {
    const result = await check({
      source:
        "---- MODULE AssumedFilter ----\nEXTENDS Naturals, FiniteSets\nK(k, S) == {s \\in SUBSET S : Cardinality(s) = k}\nASSUME \\E t \\in K(2, 1 .. 21) : t = {20, 21}\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      2,
      1,
    ]);
  });

  it("keeps a filter of a power set past -maxSetSize as a constant without listing the power set", async () => {
    const result = await check({
      source:
        "---- MODULE FilteredSubsets ----\nEXTENDS Naturals, FiniteSets\nF == {s \\in SUBSET (1 .. 21) : Cardinality(s) = 2}\nASSUME Cardinality(F) = 210\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      2,
      1,
    ]);
  });

  it("tries each disjunct of a step ENABLED needs once every variable is assigned, as TLC's Tool#enabled does", async () => {
    const results = await Promise.all(
      [undefined, INTERPRETED_SET_SIZE].map((maxSetSize) =>
        check({
          source:
            '---- MODULE E ----\nEXTENDS Integers, TLC\nVARIABLE x\nA == UNCHANGED x /\\ (x < 2 \\/ Assert(x < 0, "bound"))\nSpec == x = 0 /\\ [][A]_x /\\ WF_x(A)\nProp == []<>(x < 3)\n====',
          config: "SPECIFICATION Spec\nPROPERTY Prop",
          maxSetSize,
        }),
      ),
    );
    expect(results.map((result) => [result.failure?.message, result.failure?.exitCode])).toEqual(
      Array.from({ length: 2 }, () => [
        'The first argument of Assert evaluated to FALSE; the second argument was:\n"bound"',
        14,
      ]),
    );
  });

  it.each([
    ["before", "y' = 1 /\\ UNCHANGED y /\\ x' = x", "line 5, col 29 to line 5, col 29 of module M"],
    ["after", "y' = 1 /\\ x' = x /\\ UNCHANGED y", "line 5, col 39 to line 5, col 39 of module M"],
  ])(
    "warns about a variable UNCHANGED keeps that the step changes %s it assigns every variable, as the interpreter does",
    async (_title, next, location) => {
      const getWarnings = async (maxSetSize: number | undefined) => {
        const warnings: string[] = [];
        await check({
          source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == ${next}\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
          maxSetSize,
          onProgress: (progress) => {
            if (progress.kind === "warning") warnings.push(progress.text);
          },
        });
        return warnings;
      };
      const expected = [
        `The variable y was changed while it is specified as UNCHANGED at\n${location}`,
      ];
      expect(await getWarnings(undefined)).toEqual(expected);
      expect(await getWarnings(INTERPRETED_SET_SIZE)).toEqual(expected);
    },
  );

  it.each([
    ['x + "a"', "Cannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue", 75],
    ['<<"m", Head(<<>>)>>', "Attempted to apply Head to the empty sequence.", 255],
    ['{v \\in {"a"} : v = x}', 'Attempted to check equality of string "a" with non-string:\n0', 75],
  ])(
    "evaluates the message %s of an Assert that holds, as TLC does",
    async (assertion, message, exitCode) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ Assert(x < 2, ${assertion}) /\\ x' = x + 1\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toContain(message);
      expect([result.failure?.exitCode, result.generatedStates]).toEqual([exitCode, 1]);
    },
  );

  it.each([
    "\\E v \\in e, w \\in {1 % z} : TRUE",
    "\\A v \\in e, w \\in 1..(1 % z) : FALSE",
    "\\E v \\in e, <<w, k>> \\in {<<1, 1 % z>>} : TRUE",
    "\\E k \\in s, v \\in e, w \\in SUBSET {1 % z} : TRUE",
    "{v + w : v \\in e, w \\in {1 % z}} = {}",
    "e \\X {1 % z} = {}",
    "e \\X s \\X {1 % z} = {}",
    "1 % z \\in UNION {u \\in SUBSET s : 0 \\in u}",
    "1 % z \\notin UNION {{v, 1} : v \\in e}",
  ])(
    "evaluates each set and element of %s before it finds a set empty, as TLC does",
    async (step) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, z, s, e\nInit == x = 0 /\\ z = 0 /\\ s = {1} /\\ e = {1} \\cap {x}\nNext == x < 2 /\\ x' = (IF ${step} THEN x + 1 ELSE x + 2) /\\ UNCHANGED <<z, s, e>>\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect(result.failure?.message).toBe(
        "The second argument of % should be a positive number, but instead it is:\n0",
      );
      expect([result.failure?.exitCode, result.generatedStates]).toEqual([255, 1]);
    },
  );

  it.each([
    ["", "deadlock", ["0", "-5", "-10"]],
    ["INVARIANT Inv", "invariant-violation", ["0", "-5", "-4"]],
  ])(
    "shows a state that a constraint excludes when it has the view of the one found (%s), as TLC does",
    async (invariant, status, values) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, n\nInit == x = 0 /\\ n = 0\nNext == n < 2 /\\ n' = n + 1 /\\ x' \\in {x - 5, x + 1}\nSmall == x >= 0\nSeen == n\nInv == n < 2\n====",
        config: `INIT Init\nNEXT Next\nCONSTRAINT Small\nVIEW Seen\n${invariant}`,
      });
      expect(result.status).toBe(status);
      expect(result.violation?.trace.map((step) => formatValue(step.state.x))).toEqual(values);
    },
  );

  it.each([
    ["RM \\cup {<<1>>, <<2>>}", "\\E k \\in Keys : f[k] = 0 /\\ f' = [f EXCEPT ![k] = 1]", 33, 16],
    ["RM", "f' = [f EXCEPT ![<<0, 1>>] = 1]", 2, 1],
  ])(
    "finds the states TLC finds for a function over %s with model values in RM and the step %s",
    async (keys, step, generatedStates, distinctStates) => {
      expect(
        await check({
          source: `---- MODULE M ----\nEXTENDS Integers\nCONSTANT RM\nVARIABLE f\nKeys == ${keys}\nInit == f = [k \\in Keys |-> 0]\nNext == ${step}\n====`,
          config: "CONSTANT RM = {r1, r2}\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        }),
      ).toMatchObject({ status: "success", generatedStates, distinctStates });
    },
  );

  it.each([
    ["RM", "<<0, 1>>"],
    ["RM \\X {1, 2}", "<<<<1>>, 1>>"],
  ])(
    "fails as TLC does when a function over %s with model values in RM is applied to %s",
    async (keys, key) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nCONSTANT RM\nVARIABLE f\nKeys == ${keys}\nInit == f = [k \\in Keys |-> 0]\nNext == f[${key}] = 0 /\\ f' = f\n====`,
        config: "CONSTANT RM = {r1, r2}\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect(result.status).toBe("error");
      expect(result.failure?.message).toContain(
        `to argument ${key}, which is not in the domain of the function.`,
      );
    },
  );

  it.each([
    ["x' = {m2, [a |-> 1]} \\/ \\E v \\in Keys : x' = {v, [a |-> 1]}", "success", 13, 3],
    ["x' = x \\cup {m2} \\/ x' = {m2, [a |-> 1]}", "success", 5, 2],
    ["x' = {CHOOSE v \\in x \\cup {m2} : TRUE}", "invariant-violation", 2, 2],
  ])(
    "orders a model value before a record of one field in %s, as TLC does",
    async (step, status, generatedStates, distinctStates) => {
      expect(
        await check({
          source: `---- MODULE M ----\nCONSTANTS m2, m3\nVARIABLE x\nKeys == {m2, m3, [a |-> 1]}\nInit == x = {[a |-> 1]}\nNext == ${step}\nInv == x # {m2}\n====`,
          config:
            "CONSTANTS m2 = m2 m3 = m3\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nINVARIANT Inv",
        }),
      ).toMatchObject({ status, generatedStates, distinctStates });
    },
  );

  it.each([
    [
      "LET Empty == [1..2 -> {}] IN s \\notin Empty",
      "Attempted to check if \n{1}\nwhich is not a TLC function value, is in the set of functions:\n{}",
    ],
    [
      "IsOutside(s, [a: {}])",
      "Attempted to check if non-record\n{1}\nis in the set of records:\n{}",
    ],
    [
      "s \\notin [a: {1}] \\cap [a: {2}]",
      "Attempted to check if non-record\n{1}\nis in the set of records:\n{[a |-> 1]}",
    ],
    [
      "~({s} \\subseteq ([a: {1}] \\cap [a: {2}]))",
      "Attempted to check if non-record\n{1}\nis in the set of records:\n{[a |-> 1]}",
    ],
  ])(
    "fails as TLC does on a value of another kind than an empty set holds in %s",
    async (invariant, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE s\nIsOutside(element, S) == element \\notin S\nInit == s = {1}\nNext == s' = s\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(result.status).toBe("error");
      expect(result.failure?.message).toContain(message);
    },
  );

  describe("a \\A in a step, which TLC runs from its first element and then from its last", () => {
    const checkStep = (step: string, row: string) =>
      check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES row, n\nHolds(i) == [value \\in 0..1 |-> value = 0][row[i]]\nInit == row = ${row} /\\ n = 0\nNext == n < 1 /\\ (${step}) /\\ n' = n + 1 /\\ UNCHANGED row\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });

    it.each([
      "\\A i \\in 1..3 : Holds(i)",
      "\\A j \\in 1..1 : \\A i \\in 1..3 : Holds(i)",
      "n = 0 => \\A i \\in 1..3 : Holds(i)",
      "\\A i \\in 1..3 : CASE n = 0 -> Holds(i)",
      "\\A i \\in 1..3 : (Holds(i) \\/ Holds(i))",
    ])("fails in %s on an element after the false one", async (step) => {
      expect((await checkStep(step, "<<0, 1, 2>>")).status).toBe("error");
    });

    it.each(["<<1, 0, 2>>", "<<0, 2, 1>>"])(
      "stops at the false element of %s before the failing one",
      async (row) => {
        const result = await checkStep("\\A i \\in 1..3 : Holds(i)", row);
        expect(result.status).toBe("success");
        expect(result.generatedStates).toBe(1);
      },
    );
  });

  describe("a function applied outside its domain to a value of another kind", () => {
    const checkApplication = (domain: string, argument: string, step: string) =>
      check({
        source: `---- MODULE M ----\nEXTENDS Integers\nCONSTANTS P, p1\nVARIABLES t, c\nInit == t = [key \\in ${domain} |-> 0] /\\ c = ${argument}\nNext == ${step} /\\ UNCHANGED c\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nCONSTANTS p1 = p1\nP = {p1, p2, p3}",
      });

    const integerDomainMessage =
      "Attempted to apply function with integer domain to the non-integer argument p1";

    it.each([
      ["P", "0", "t[c] < 2 /\\ t' = t", "to argument 0, which is not in the domain"],
      ["0..2", "p1", "t[c] < 2 /\\ t' = t", integerDomainMessage],
      ["0..2", "p1", "t' = [t EXCEPT ![c] = 1]", integerDomainMessage],
    ])("fails on a function on %s at %s in %s", async (domain, argument, step, message) => {
      const result = await checkApplication(domain, argument, step);
      expect(result.status).toBe("error");
      expect(result.failure?.message).toContain(message);
    });

    it.each([
      ["0", 1],
      ["p1", 2],
    ])(
      "updates a function on model values at %s only if it is in the domain",
      async (argument, distinctStates) => {
        const result = await checkApplication("P", argument, "t' = [t EXCEPT ![c] = 1]");
        expect(result.status).toBe("success");
        expect(result.distinctStates).toBe(distinctStates);
      },
    );
  });

  it.each([
    [
      "f \\notin Seq({1}) \\cap [1..2 -> {1}]",
      "Attempted to check if the value:\n(3 :> 3 @@ 4 :> 4)\nis an element of Seq({1}).",
    ],
    [
      "LET S == {w \\in Seq({1}) \\cap [1..2 -> {1}] : TRUE} IN f \\notin S",
      "Cannot decide if element:\n(3 :> 3 @@ 4 :> 4)\n is element of:\n{<<1, 1>>}",
    ],
    [
      "LET S == SUBSET [a: {}] IN {s} \\notin S",
      "Attempted to check if non-record\n{1}\nis in the set of records:\n{}",
    ],
    [
      "LET S == {1} \\cup [a: {}] IN 2 \\notin S",
      "Attempted to check if non-record\n2\nis in the set of records:\n{}",
    ],
    [
      "LET S == (SUBSET [a: {}]) \\X {1} IN <<{s}, 1>> \\notin S",
      "Attempted to check if non-record\n{1}\nis in the set of records:\n{}",
    ],
  ])(
    "fails as TLC does on a value that a part of the set in %s rejects",
    async (invariant, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences\nVARIABLES s, f\nInit == s = {1} /\\ f = [i \\in {3, 4} |-> i]\nNext == UNCHANGED <<s, f>>\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(result.status).toBe("error");
      expect(result.failure?.message).toContain(message);
    },
  );

  it.each([
    [
      "a named product of infinite sets",
      "VARIABLE history\nViews == Nat\nSeqNums == Nat\nTxIDs == Views \\X SeqNums\nInit == history = <<>>\nNext == Len(history) < 3 /\\ \\E view \\in 1..2 : history' = Append(history, [tx_id |-> <<view, Len(history)>>])\nInv == \\A i \\in DOMAIN history : history[i].tx_id \\in TxIDs",
      "",
      [15, 15, 4],
    ],
    [
      "a named difference and a named union of infinite sets",
      "VARIABLES msgs, next\nTs == Nat \\ {0}\nValueTs == Ts \\cup {-1}\nInit == msgs = {} /\\ next = 1\nNext == next < 4 /\\ next' = next + 1 /\\ \\E ts \\in {-1, next} : msgs' = msgs \\cup {[start_ts |-> next, value_ts |-> ts]}\nInv == next \\in Ts /\\ msgs \\in SUBSET [start_ts : Ts, value_ts : ValueTs]",
      "",
      [15, 15, 4],
    ],
    [
      "the quorums of each subset, which the empty set has none of",
      "CONSTANT Server\nVARIABLES config, up\nQuorums(S) == {i \\in SUBSET S : Cardinality(i) * 2 > Cardinality(S)}\nInit == config = Server /\\ up = Server\nReconfig == \\E newConfig \\in SUBSET Server : up \\cap newConfig \\in Quorums(newConfig) /\\ config' = newConfig /\\ UNCHANGED up\nCrash == \\E s \\in up : up' = up \\ {s} /\\ UNCHANGED config\nNext == Reconfig \\/ Crash\nInv == config # {}",
      "CONSTANT Server = {n1, n2, n3}",
      [239, 56, 5],
    ],
  ])(
    "tests membership in %s on the typed tier with TLC's counts",
    async (_kind, body, constants, counts) => {
      expect(
        await checkOnTier({
          source: `---- MODULE M ----\nEXTENDS Integers, Sequences, FiniteSets\n${body}\n====`,
          config: `INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE\n${constants}`,
        }),
      ).toEqual({ isTierDeclined: false, counts, message: undefined });
    },
  );

  it.each([
    [
      "s \\notin Pairs",
      "Attempted to check if non-tuple\n{1}\nis in the set of tuples:\n(Nat \\X Nat)",
    ],
    ["<<s, 1>> \\notin Pairs", "Attempted to check if the value:\n{1}\nis an element of Nat."],
    ["s \\notin Positives", "Attempted to check if the value:\n{1}\nis an element of Nat."],
    ["s \\notin Offsets", "Attempted to compare the set {1} with the value:\n-1"],
    [
      "s \\notin SUBSET Pairs",
      "Attempted to check if non-tuple\n1\nis in the set of tuples:\n(Nat \\X Nat)",
    ],
    [
      "<<1, s>> \\notin EmptyPairs",
      "Attempted to check if non-record\n{1}\nis in the set of records:\n{}",
    ],
    [
      "\\A S \\in SUBSET {1, 2} : s \\notin Records(S)",
      "Attempted to check if non-record\n{1}\nis in the set of records:\n{}",
    ],
    [
      "\\A S \\in SUBSET {1, 2} : 1 \\notin Quorums(S)",
      "Attempted to check if the non-enumerable value\n1\nis element of\n{{}}",
    ],
    [
      "\\A S \\in SUBSET {1, 2} : {s} \\notin Quorums(S)",
      "Attempted to compare the set {1} with the value:\n1",
    ],
  ])(
    "fails as TLC does on a value of another kind than an infinite set or an operator's empty set holds in %s",
    async (invariant, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets\nVARIABLE s\nPairs == Nat \\X Nat\nPositives == Nat \\ {0}\nOffsets == Nat \\cup {-1}\nEmptyPairs == Nat \\X [a : {}]\nRecords(S) == [a : S]\nQuorums(S) == {q \\in SUBSET S : Cardinality(q) * 2 > Cardinality(S)}\nInit == s = {1}\nNext == UNCHANGED s\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(result.status).toBe("error");
      expect(result.failure?.message).toContain(message);
    },
  );

  it("branches on the right side of => only with warnings off, like TLC", async () => {
    const results = await Promise.all([
      checkFixture("ImpliesBranches", { isWarningEnabled: false }),
      checkFixture("ImpliesBranches", { isWarningEnabled: true }),
    ]);
    expect(results.map((result) => [result.generatedStates, result.distinctStates])).toEqual([
      [6, 4],
      [4, 4],
    ]);
  });

  it.each([
    [
      "a LET definition",
      "IsCleared == LET cleared == [levels EXCEPT ![slots[2]] = 0] IN cleared[slots[1]] = 0",
    ],
    [
      "a recursive operator",
      "RECURSIVE Clear(_, _, _)\nClear(row, order, slot) ==\n  IF slot = 3 THEN row ELSE Clear([row EXCEPT ![order[order[slot]]] = 0], order, slot + 1)\nIsCleared == Clear(levels, slots, 2)[slots[1]] = 0",
    ],
  ])(
    "finds the violation TLC finds when %s updates a packed function that an invariant reads at a stored index",
    async (_title, spec) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES levels, slots, tick\nInit ==\n  /\\ levels = [slot \\in 0..2 |-> slot + 1]\n  /\\ slots = [slot \\in 0..2 |-> slot]\n  /\\ tick = 0\nNext == tick' = (tick + 1) % 3 /\\ UNCHANGED <<levels, slots>>\n${spec}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT IsCleared",
      });
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "invariant-violation",
        1,
        1,
      ]);
    },
  );

  it("finds the fields of a JSON object of 1,000 keys without scanning its keys for each", async () => {
    const fieldCount = 1000;
    const keys = Array.from({ length: fieldCount }, (_value, index) => `key${index}`);
    const data = JSON.stringify(Object.fromEntries(keys.map((key, index) => [key, index])));
    const indexOf = Array.prototype.indexOf;
    let scannedCount = 0;
    Array.prototype.indexOf = function (...parameters) {
      const position = Reflect.apply(indexOf, this, parameters);
      scannedCount += position === -1 ? this.length : position + 1;
      return position;
    };
    try {
      const result = await check({
        source: `---- MODULE M ----
EXTENDS Naturals, Sequences, Json, TLC
VARIABLES r, n
T == JsonDeserialize("d.json")
Init == r = T /\\ n = 0
Next == n < 20 /\\ T["key" \\o ToString(n)] = r["key" \\o ToString(n)] /\\ n' = n + 1 /\\ UNCHANGED r
Inv == r["key" \\o ToString(n)] = n
====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
        readFile: () => new TextEncoder().encode(data),
      });
      expect([result.status, result.distinctStates]).toEqual(["success", 21]);
    } finally {
      Array.prototype.indexOf = indexOf;
    }
    expect(scannedCount).toBeLessThan(fieldCount);
  });
});
