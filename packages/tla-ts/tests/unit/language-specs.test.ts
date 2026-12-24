import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, prove } from "../../src";
import { readSpecProgram } from "../../src/contracts/program";
import { writeSpecModules } from "../../src/contracts/module-writer";
import { TLAPM_LIBRARY } from "../../src/prover/tlapm-library";
import { createCliHarness } from "./cli-harness";

const FIXTURES = join(import.meta.dirname, "../fixtures");
const LANGUAGE = join(import.meta.dirname, "../../src/contracts/language.ts");

const readOriginal = (file: string) => {
  const path = [
    "specs/examples",
    "typescript/examples/die-hard",
    "typescript/examples/two-phase",
    "typescript/examples/transaction-commit",
  ]
    .map((directory) => join(FIXTURES, directory, file))
    .find((candidate) => existsSync(candidate));
  return path === undefined ? undefined : readFileSync(path, "utf8");
};

const generateModules = (name: string) =>
  writeSpecModules(readSpecProgram(join(FIXTURES, "specs", `${name}.tla.ts`), LANGUAGE));

const checkModel = async (
  model: string,
  config: string,
  generated: ReadonlyMap<string, string>,
) => {
  const loadModule = (name: string) =>
    generated.get(name) ?? readOriginal(`${name}.tla`) ?? TLAPM_LIBRARY.get(name);
  const result = await check({
    source: loadModule(model) ?? "",
    config: readOriginal(`${config}.cfg`) ?? "",
    loadModule,
    workers: 1,
  });
  return {
    status: result.status,
    violated: result.violation?.name,
    generated: result.generatedStates,
    distinct: result.distinctStates,
    depth: result.depth,
  };
};

describe("a spec written in TypeScript behaves like its original in tlaplus/Examples", () => {
  it.each([
    ["DieHard", "DieHard", "DieHard", 73, 14, 7],
    ["TCommit", "TCommit", "TCommit", 94, 34, 7],
    ["TwoPhase", "TwoPhase", "TwoPhase", 1146, 288, 11],
    ["EWD840", "EWD840", "EWD840", 2001, 302, 9],
    ["EWD840", "SyncTerminationDetection", "SyncTerminationDetection", 3722, 129, 1],
    ["Paxos", "MCConsensus", "MCConsensus", 4, 4, 2],
    ["Paxos", "MCVoting", "MCVoting", 41017, 6752, 16],
    ["Paxos", "MCPaxos", "MCPaxosTiny", 23563, 3921, 17],
  ])("%s.tla.ts checks %s with %s.cfg", async (spec, model, config, generated, distinct, depth) => {
    const original = await checkModel(model, config, new Map());
    expect(original).toMatchObject({ generated, distinct, depth });
    expect(await checkModel(model, config, generateModules(spec))).toEqual(original);
  });

  it.each([
    ["DieHard", "DieHard", 34, 55],
    ["TCommit", "TCommit", 7, 9],
    ["TwoPhase", "TwoPhase", 26, 41],
    ["EWD840", "SyncTerminationDetection", 14, 18],
    ["EWD840", "EWD840", 86, 143],
    ["Paxos", "Voting", 44, 75],
  ])("%s.tla.ts proves %s_proof.tla", async (spec, module, proved, trivial) => {
    const modules = generateModules(spec);
    const result = await prove({
      source: readOriginal(`${module}_proof.tla`) ?? "",
      cache: false,
      loadModule: (name) => {
        const original = readOriginal(`${name}.tla`);
        const generated = modules.get(name);
        return /^EXTENDS .*TLAPS/m.test(original ?? "")
          ? (generated?.replace(/^EXTENDS .*$/m, "$&, TLAPS") ?? original)
          : (generated ?? original);
      },
    });
    const count = (status: string) =>
      result.obligations.filter((obligation) => obligation.status === status).length;
    expect({
      proved: count("proved"),
      trivial: count("trivial"),
      total: result.obligations.length,
      missing: result.missingProofCount,
    }).toEqual({ proved, trivial, total: proved + trivial, missing: 0 });
  });
});

describe("every operator of TLA+ has a form in TypeScript", () => {
  it("translates each one to the operator it is named after", () => {
    expect(generateModules("Abstraction").get("Abstraction")).toMatchInlineSnapshot(`
      "---- MODULE Abstraction ----
      EXTENDS Integers, Sequences, FiniteSets, Reals

      VARIABLES total

      Half ==
        1 / 2

      THEOREM HalfIsReal == Half \\in Real /\\ 2 * Half = 1

      THEOREM Unbounded == (\\A value : \\E other : other = value) /\\ (CHOOSE value_1 : ~(value_1 \\in Int)) = (CHOOSE value_2 : ~(value_2 \\in Int))

      Inner(queue) == INSTANCE Operators WITH Workers <- {"a", "b"}, Weight <- LAMBDA _worker : 1, count <- total

      Hides ==
        \\EE queue : Inner(queue)!Spec

      HoldsForAll ==
        (\\AA queue : ~Inner(queue)!Spec) \\/ Hides

      Init ==
        total = 0

      Grow ==
        total' = total + 1

      GrowTwice ==
        Grow \\cdot Grow

      Next ==
        Grow \\/ GrowTwice

      Spec ==
        Init /\\ [][Next]_total /\\ WF_total(Grow)

      Labeled ==
        Lower:: total >= 0

      Guarantees ==
        (([]Labeled) -+-> (<><<Grow>>_total)) \\/ Init

      THEOREM Correct == Spec => []Labeled

      ====
      "
    `);
    expect(generateModules("Operators").get("Operators")).toMatchInlineSnapshot(`
      "---- MODULE Operators ----
      EXTENDS Integers, Sequences, FiniteSets

      CONSTANTS Workers, Weight(_)

      VARIABLES count, queue

      One(_worker) ==
        1

      Colors ==
        {"red", "green"}

      Nested ==
        [inner |-> [x |-> 1, y |-> 2], list |-> <<1, 2>>]

      Square ==
        [value \\in 1 .. 3 |-> value * value]

      Factorial[value \\in Nat] ==
        IF value = 0 THEN 1 ELSE value * Factorial[value - 1]

      RECURSIVE Sum(_)

      Sum(values) ==
        IF Len(values) = 0 THEN 0 ELSE values[1] + Sum(SubSeq(values, 2, Len(values)))

      Twice(apply(_), value) ==
        apply(apply(value))

      ASSUME Logic == (\\A left, right \\in BOOLEAN : (left => right) = (~left \\/ right)) /\\ (\\A left_1, right_1 \\in BOOLEAN : (~(left_1 /\\ right_1)) = (left_1 => right_1 = FALSE)) /\\ (\\E value \\in 1 .. 9 : value = 3) /\\ (CHOOSE value_1 \\in 1 .. 9 : value_1 * value_1 = 49) = 7

      ASSUME Numbers == (\\A value \\in 1 .. 3 : value * 3 - value + 1 > value /\\ 2 ^ value >= 2 /\\ -value < 0) /\\ (-7) \\div 2 = -4 /\\ (-7) % 2 = 1 /\\ 5 \\in Nat /\\ -5 \\in Int

      ASSUME Sets == {1} \\cup {2} = 1 .. 2 /\\ 1 .. 3 \\cap 2 .. 5 = 2 .. 3 /\\ 1 .. 3 \\ {2} = {1, 3} /\\ {"red"} \\subseteq Colors /\\ {value \\in 1 .. 6 : value % 3 = 0} = {3, 6} /\\ {value_1 * 2 : value_1 \\in 1 .. 3} = {2, 4, 6} /\\ UNION (SUBSET (1 .. 3)) = 1 .. 3 /\\ Cardinality(SUBSET (1 .. 3)) = 8 /\\ IsFiniteSet(1 .. 3)

      ASSUME Functions == Square[3] = 9 /\\ Square[2] = 4 /\\ Factorial[5] = 120 /\\ DOMAIN Square = 1 .. 3 /\\ [Square EXCEPT ![2] = 0][2] = 0 /\\ Square \\in [1 .. 3 -> Nat] /\\ Cardinality([Colors -> BOOLEAN]) = 4

      ASSUME Records == [Nested.inner EXCEPT !["x"] = 3] = [x |-> 3, y |-> 2] /\\ [x |-> 1, y |-> "red"] \\in [x : Nat, y : STRING] /\\ DOMAIN [x |-> 1, y |-> 2] = {"x", "y"}

      ASSUME Sequences == SubSeq(<<4, 5, 6>>, 2, Len(<<4, 5, 6>>)) = <<5, 6>> /\\ Append((Nested.list \\o Nested.list), 7) = <<1, 2, 1, 2, 7>> /\\ [position \\in 1 .. 3 |-> <<4, 5, 6>>[position] + 1] = <<5, 6, 7>> /\\ SelectSeq(<<4, 5, 6>>, LAMBDA value : ~(value = 5)) = <<4, 6>> /\\ (\\A position_1 \\in 1 .. 3 : <<4, 5, 6>>[position_1] = position_1 - 1 + 4) /\\ (\\E position_2 \\in 1 .. 3 : <<4, 5, 6>>[position_2] > 5) /\\ (\\E position_3 \\in 1 .. Len(<<4, 5, 6>>) : <<4, 5, 6>>[position_3] = 6) /\\ SubSeq(<<4, 5, 6>>, 1, 2) = <<4, 5>> /\\ [<<4, 5, 6>> EXCEPT ![1] = 9] = <<9, 5, 6>> /\\ 0 .. Len(<<4, 5, 6>>) - 1 = 0 .. 2 /\\ <<4, 5>> \\in Seq(Nat) /\\ <<1, "red">> \\in Nat \\X Colors

      ASSUME Definitions == Sum(<<1, 2, 3>>) = 6 /\\ Twice(LAMBDA value : value + 2, 1) = 5 /\\ (\\A worker \\in Workers : Weight(worker) = 1)

      Table ==
        [<<row, column>> \\in (1 .. 2) \\X (1 .. 2) |-> IF row > column THEN "above" ELSE IF row = column THEN "on" ELSE "below"]

      ASSUME Forms == Table[<<2, 1>>] = "above" /\\ ~(Table[<<1, 1>>] = "below") /\\ [Nested EXCEPT !["inner"] = [Nested.inner EXCEPT !["x"] = Nested.inner.x + 1]] = [inner |-> [x |-> 2, y |-> 2], list |-> <<1, 2>>] /\\ ~(Nested.inner = [x |-> 2, y |-> 2]) /\\ ~(4 \\in 1 .. 3) /\\ (CHOOSE value \\in 1 .. 3 : (value > 1 /\\ value = 2) \\/ value = 2) = 2

      ASSUME Doubles == \\A value \\in 1 .. 3 : value * 2 = value + value

      TypeOK ==
        count \\in Nat /\\ queue \\in Seq(Nat)

      Init ==
        count = 0 /\\ queue = <<>>

      Push ==
        LET next == count + 1 IN count < 2 /\\ count' = next /\\ queue' = Append(queue, next)

      Pop ==
        Len(queue) > 0 /\\ queue' = SubSeq(queue, 2, Len(queue)) /\\ UNCHANGED count

      Next ==
        Push \\/ Pop

      Spec ==
        Init /\\ [][Next]_<<count, queue>> /\\ WF_<<count, queue>>(Push) /\\ SF_queue(Pop)

      CanPop ==
        (ENABLED Pop) = (Len(queue) > 0)

      Rises ==
        [][count' >= count]_<<count, queue>>

      Total ==
        count + Len(queue)

      Bounded ==
        [][Total' <= Total + 2]_Total

      Pauses ==
        ~([](<><<Pop>>_queue))

      PushOrStay ==
        Push \\/ (Pop /\\ ~(UNCHANGED count)) \\/ UNCHANGED count

      Pushes ==
        [][PushOrStay]_<<count, queue>>

      Drains ==
        (Len(queue) > 0) ~> (Len(queue) = 0)

      Settles ==
        <>([](count = 2 /\\ Len(queue) = 0))

      ====
      "
    `);
  });

  it("evaluates the assumptions of Operators.tla.ts and checks its properties", () => {
    const harness = createCliHarness();
    const result = harness.runCliWith(join(harness.fixtures, "specs"), ["Operators.tla.ts"]);
    expect(result.stdout).toContain("7 states generated, 6 distinct states found");
    expect(result.status).toBe(0);
  });
});
