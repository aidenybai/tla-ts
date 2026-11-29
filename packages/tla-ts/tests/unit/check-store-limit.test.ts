import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { TlaStoreLimitError } from "../../src/errors";
import { checkFixture } from "./check-harness";

// TLC's default set bound, given explicitly, keeps the search on the interpreter.
const INTERPRETED_SET_SIZE = 1_000_000;

const checkCounter = (limit: number, maxStoredValues?: number, maxSetSize?: number) =>
  checkFixture("counter", "Counter", "Counter", {
    config: `INIT Init\nNEXT Next\nCONSTANT Limit = ${limit}`,
    maxStoredValues,
    maxSetSize,
  });

// A check that the website runs stops before its states fill the heap that a browser gives its
// worker, which the worker can't recover from running out of.
describe("bound the values a check stores", () => {
  it("checks a search within the bound as it would without one", async () => {
    const bounded = await checkCounter(100, 1000);
    const unbounded = await checkCounter(100);
    expect(bounded.status).toBe("deadlock");
    expect(bounded.distinctStates).toBe(101);
    expect(bounded.violation?.trace).toEqual(unbounded.violation?.trace);
  });

  it("stops the interpreter's search past the bound", async () => {
    await expect(checkCounter(2000, 1000, INTERPRETED_SET_SIZE)).rejects.toThrow(
      new TlaStoreLimitError(1000, 501),
    );
  });

  it("stops the typed tier's search past the bound", async () => {
    await expect(checkCounter(2000, 1000)).rejects.toThrow(new TlaStoreLimitError(1000, 513));
  });

  it("counts the entries of the functions that the states hold", async () => {
    await expect(
      check({
        source: `---- MODULE Log ----
EXTENDS Naturals, Sequences
VARIABLE log
Init == log = <<>>
Next == Len(log) < 2000 /\\ log' = Append(log, Len(log))
====`,
        config: "INIT Init\nNEXT Next",
        maxStoredValues: 1000,
        maxSetSize: INTERPRETED_SET_SIZE,
      }),
    ).rejects.toThrow(new TlaStoreLimitError(1000, 32));
  });
});
