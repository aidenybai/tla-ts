import { describe, expect, it } from "vite-plus/test";
import { TlaEvalSourceError } from "../../src/errors";
import { check } from "../../src/parallel";

const STOP = 'Assert(FALSE, "stop")';

const getSource = (definitions: string) => `---- MODULE Stops ----
EXTENDS Integers, TLC, TLCExt
VARIABLE count
Init == count = 0
Next == count < 2 /\\ count' = count + 1
Spec == Init /\\ [][Next]_count /\\ WF_count(Next)
AtTwo(value) == count # 2 \\/ value
${definitions}
====`;

const SPECIFICATION = "SPECIFICATION Spec\nCHECK_DEADLOCK FALSE";

const checkStops = (definitions: string, config: string, options: { isLearned?: boolean } = {}) =>
  check({
    source: getSource(definitions),
    config: `${SPECIFICATION}\n${config}`,
    shouldLearnStop: (message) => options.isLearned !== false && message.endsWith('"stop"'),
    onPrint: () => {},
  });

const PLACES: readonly [string, string, string][] = [
  ["an initial predicate", `Start == Init /\\ ${STOP}\nAll == Start /\\ [][Next]_count`, "All"],
  ["an action", `Move == Next /\\ AtTwo(${STOP})'\nAll == Init /\\ [][Move]_count`, "All"],
];

const CHECKS: readonly [string, string, string][] = [
  ["an invariant", `Check == AtTwo(${STOP})`, "INVARIANT Check"],
  ["an action property", `Check == [][AtTwo(${STOP})']_count`, "PROPERTY Check"],
  ["a constraint", `Check == AtTwo(${STOP})`, "CONSTRAINT Check"],
  ["an action constraint", `Check == AtTwo(${STOP})'`, "ACTION_CONSTRAINT Check"],
  ["a view", `Check == <<count, AtTwo(${STOP})>>`, "VIEW Check"],
  ["a liveness property", `Check == <>[](AtTwo(${STOP}))`, "PROPERTY Check"],
  ["an assumption", `ASSUME ${STOP}`, ""],
  ["a postcondition", `Check == ${STOP}`, "POSTCONDITION Check"],
  [
    "an alias",
    `Check == [count |-> AtTwo(${STOP})]\nIsSmall == count < 2`,
    "INVARIANT IsSmall\nALIAS Check",
  ],
];

describe("a failed Assert that the check learns from", () => {
  it.each(CHECKS)("leaves the search in %s", async (_name, definitions, config) => {
    await expect(checkStops(definitions, config)).rejects.toBeInstanceOf(TlaEvalSourceError);
  });

  it.each(PLACES)("leaves the search in %s", async (_name, definitions, specification) => {
    await expect(
      check({
        source: getSource(definitions),
        config: `SPECIFICATION ${specification}\nCHECK_DEADLOCK FALSE`,
        shouldLearnStop: () => true,
        onPrint: () => {},
      }),
    ).rejects.toBeInstanceOf(TlaEvalSourceError);
  });

  it("stays an error where the check has nothing to learn from its message", async () => {
    const result = await checkStops(`Check == AtTwo(${STOP})`, "INVARIANT Check", {
      isLearned: false,
    });
    expect(result.failure?.message).toMatch(/"stop"$/);
  });

  it("stays unseen in a constant that nothing uses", async () => {
    const result = await checkStops(`Unused == ${STOP}`, "");
    expect(result).toMatchObject({ status: "success", distinctStates: 3 });
  });
});
