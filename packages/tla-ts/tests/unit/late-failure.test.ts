import { describe, expect, it } from "vite-plus/test";
import { check, type CheckOptions, formatValue } from "../../src";
import { TlaStoreLimitError } from "../../src/errors";
import { formatCallStackLines } from "./check-harness";

// TLC's default set bound, given explicitly, keeps the search on the interpreter.
const INTERPRETED_SET_SIZE = 1_000_000;

const GRID = `VARIABLES x, y, copy
vars == <<x, y, copy>>
Init == x = 0 /\\ y = 0 /\\ copy \\in 0..9
Right == x < 6 /\\ x' = x + 1 /\\ UNCHANGED <<y, copy>>
Up == y < 6 /\\ y' = y + 1 /\\ UNCHANGED <<x, copy>>
Stay == UNCHANGED vars`;

const REPEAT = `RECURSIVE Repeat(_, _)
Repeat(n, value) == IF n = 0 THEN value ELSE IF n = 2 THEN 5 ELSE Repeat(n - 1, value)`;

const checkSpec = async (body: string, config = "", options: Partial<CheckOptions> = {}) => {
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE M ----\nEXTENDS Integers, Sequences, FiniteSets, TLC\n${body}\nSmall == x < 9999\n====`,
    config: `INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nINVARIANT Small\n${config}`,
    onPrint: (line) => printed.push(String(line)),
    onProgress: (progress) => {
      if (progress.kind === "warning") printed.push(progress.text);
    },
    ...options,
  });
  return {
    status: result.status,
    message: result.failure?.message,
    exitCode: result.failure?.exitCode,
    callStack: formatCallStackLines(result),
    violated: result.violation?.name,
    trace: (result.failure ?? result.violation)?.trace.map((step) => [
      step.action,
      Object.entries(step.state).map((entry) => `${entry[0]} = ${formatValue(entry[1])}`),
    ]),
    counts: [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
    outDegrees: result.outDegrees,
    printed,
  };
};

const checkBothWays = async (body: string, config?: string) => {
  const compiled = await checkSpec(body, config);
  expect(compiled).toEqual(await checkSpec(body, config, { maxSetSize: INTERPRETED_SET_SIZE }));
  return compiled;
};

describe("an error that the compiled search meets late", () => {
  it("reports the first of two errors in one expansion with TLC's counts", async () => {
    const result = await checkBothWays(`${GRID}
Next == \\/ Right
        \\/ Up
        \\/ x = 3 /\\ y = 3 /\\ <<1>>[x] = 1 /\\ Stay
        \\/ x = 3 /\\ y = 3 /\\ Assert(FALSE, "second") /\\ Stay`);
    expect(result).toMatchObject({
      status: "error",
      exitCode: 75,
      counts: [437, 284, 70, 8],
    });
    expect(result.message).toContain("Attempted to access index 3 of tuple");
    expect(result.trace).toHaveLength(7);
  });

  it("counts a state once when the failing expansion adds it twice or finds it again", async () => {
    const result = await checkBothWays(`${GRID}
IsLate == x = 3 /\\ y = 2
Next == \\/ Right
        \\/ IsLate /\\ x' = 9 /\\ y' = 9 /\\ copy' = copy
        \\/ IsLate /\\ x' = 9 /\\ y' = 9 /\\ copy' = copy
        \\/ IsLate /\\ x' = 1 /\\ y' = 1 /\\ copy' = copy
        \\/ IsLate /\\ Assert(FALSE, "late") /\\ Stay
        \\/ Up`);
    expect(result).toMatchObject({ status: "error", counts: [318, 214, 61, 7] });
  });

  it.each([
    ["the first state", "x = 0 /\\ y = 0", 1, [12, 12, 11, 2]],
    ["the last state", "x = 6 /\\ y = 6", 13, [850, 490, 9, 13]],
  ])("reports an error in %s", async (_name, trigger, traceLength, counts) => {
    const result = await checkBothWays(
      `${GRID}\nNext == Right \\/ Up \\/ (${trigger} /\\ Assert(FALSE, "late") /\\ Stay)`,
    );
    expect(result).toMatchObject({ status: "error", counts });
    expect(result.trace).toHaveLength(traceLength);
  });

  it.each([
    ["an invariant", "INVARIANT Check", "Check == x + y < 7 \\/ Head(<<>>) = 1", [431, 281, 69, 8]],
    [
      "a constraint",
      "CONSTRAINT Check",
      "Check == x + y < 7 \\/ <<1>>[x + 5] = 1",
      [431, 280, 69, 7],
    ],
    [
      "an action constraint",
      "ACTION_CONSTRAINT Check",
      "Check == x' + y < 7 \\/ (CHOOSE e \\in {1} : e = 2) = 1",
      [432, 281, 69, 8],
    ],
    [
      "a property",
      "PROPERTY Check",
      "Check == [][x' + y < 7 \\/ (CASE x = 77 -> TRUE)]_vars",
      [432, 281, 69, 8],
    ],
  ])("reports an error in %s", async (_name, config, definition, counts) => {
    const result = await checkBothWays(`${GRID}\nNext == Right \\/ Up\n${definition}`, config);
    expect(result).toMatchObject({ status: "error", counts });
  });

  it.each([
    ["symmetry", "SYMMETRY Swapped", "Swapped == Permutations(Names)"],
    ["a view", "VIEW Seen", "Seen == <<x, Cardinality(s)>>"],
    ["a temporal property", "PROPERTY Done", "Done == <>[](x = 5)"],
  ])("matches the full search with %s", async (_name, config, definition) => {
    const result = await checkBothWays(
      `CONSTANTS Names, a, b
VARIABLES x, s
Init == x = 0 /\\ s = {}
Next == \\/ x < 5 /\\ x' = x + 1 /\\ s' = s
        \\/ \\E name \\in Names : s' = s \\cup {name} /\\ x' = x
        \\/ x = 5 /\\ \\E name \\in Names : s' = {name} /\\ x' = 0
        \\/ x = 5 /\\ Cardinality(s) = 1 /\\ Assert(FALSE, <<"late", s>>) /\\ UNCHANGED <<x, s>>
${definition}`,
      `CONSTANTS a = a b = b Names = {b, a}\n${config}`,
    );
    expect(result.status).toBe("error");
  });

  it("prints a set that the configuration gives a definition in the order TLC does", async () => {
    const result = await checkBothWays(
      `Order == {9}
${GRID}
Next == \\/ Right
        \\/ Up
        \\/ x = 1 /\\ y = 1 /\\ (\\E entry \\in Order : entry > 5) /\\ Stay
        \\/ x = 5 /\\ y = 5 /\\ Assert(FALSE, <<"late", Order>>) /\\ Stay`,
      "CONSTANT Order = {3, 1, 2}",
    );
    expect(result.message).toContain('<<"late", {1, 2, 3}>>');
  });

  it.each([
    ["a state the search has seen", "x' >= x", [438, 284, 70, 8]],
    ["a new state", "x' + y < 7", [432, 281, 69, 8]],
  ])("counts the states of a property violated by a step to %s", async (_name, step, counts) => {
    const result = await checkBothWays(
      `${GRID}
Next == Right \\/ Up \\/ (x = 3 /\\ y = 3 /\\ x' = 1 /\\ y' = 1 /\\ copy' = copy)
Ordered == [][${step}]_vars`,
      "PROPERTY Ordered",
    );
    expect(result).toMatchObject({ violated: "Ordered", counts });
  });

  it.each([
    ["updates a missing key", "[[i \\in 1..x |-> 5] EXCEPT ![x + 1] = 1][1]"],
    ["never reads an entry that fails", "LET f == [i \\in 1..x |-> <<5, 6>>[i]] IN f[1]"],
    ["applies a function with another entry that fails", "[i \\in 1..x |-> <<5, 6>>[i]][1]"],
    ["never reads an argument that fails", "Repeat(2, <<5, 6>>[x])"],
  ])("searches again when a step %s", async (_name, value) => {
    const result = await checkBothWays(`${GRID}
${REPEAT}
Next == \\/ Right
        \\/ Up
        \\/ x = 3 /\\ y = 3 /\\ copy' = copy /\\ x' = 8 /\\ y' = ${value}`);
    expect(result).toMatchObject({ status: "success", counts: [870, 510, 0, 13] });
  });

  it.each([
    ["an entry", "LET f == [i \\in 1..x |-> <<5, 6>>[i]] IN f[3]"],
    ["an argument", "Repeat(0, <<5, 6>>[x])"],
  ])("reports an error in %s that a step reads lazily", async (_name, value) => {
    const result = await checkBothWays(`${GRID}
${REPEAT}
Next == \\/ Right
        \\/ Up
        \\/ x = 3 /\\ y = 3 /\\ copy' = copy /\\ x' = 8 /\\ y' = ${value}`);
    expect(result).toMatchObject({ status: "error", counts: [437, 284, 70, 8] });
    expect(result.message).toContain("Attempted to access index 3 of tuple");
    expect(result.trace).toHaveLength(7);
  });

  it("reports an error at the end of a chain", async () => {
    const result = await checkBothWays(`VARIABLES x, seen
Init == x = 0 /\\ seen = {}
Next == /\\ Assert(x < 40, "late")
        /\\ x' = x + 1
        /\\ seen' = {x}`);
    expect(result).toMatchObject({ status: "error", counts: [41, 41, 0, 41] });
    expect(result.trace).toHaveLength(41);
  });

  it("prints the warnings that the failing expansion raises before the error", async () => {
    const result = await checkBothWays(`${GRID}
IsLate == x = 3 /\\ y = 3
Next == \\/ Right
        \\/ Up
        \\/ IsLate /\\ copy' = copy /\\ x' = 8 /\\ y' = LET f == [i \\in 1..x |-> <<5, 6>>[i]] IN f[1]
        \\/ IsLate /\\ copy' = copy /\\ x' = 9 /\\ y' = [[i \\in 1..x |-> 5] EXCEPT ![x + 1] = 1][1]
        \\/ IsLate /\\ Assert(FALSE, "late") /\\ Stay`);
    expect(result).toMatchObject({ status: "error", counts: [439, 286, 72, 8] });
    expect(result.printed).toEqual([
      expect.stringContaining("The EXCEPT was applied to non-existing fields"),
    ]);
  });

  it.each([
    ["a step", `x = 6 /\\ y = 6 /\\ Assert(FALSE, "late") /\\ Stay`, [850, 490, 9, 13]],
    ["an invariant", "x = 6 /\\ y = 6 /\\ x' = 7 /\\ UNCHANGED <<y, copy>>", [851, 491, 9, 14]],
  ])(
    "reports an error in %s without a second search from the start",
    async (_name, step, counts) => {
      const body = `${GRID}
Next == Right \\/ Up \\/ (${step})
Late == x < 7 \\/ Assert(FALSE, "late")`;
      const options = { maxStoredValues: 1930 };
      await expect(
        checkSpec(body, "INVARIANT Late", { ...options, maxSetSize: INTERPRETED_SET_SIZE }),
      ).rejects.toThrow(TlaStoreLimitError);
      expect(await checkSpec(body, "INVARIANT Late", options)).toMatchObject({
        status: "error",
        counts,
      });
    },
  );
});
