import { describe, expect, it } from "vite-plus/test";
import { getError, HEAP } from "./js-tla-native-harness";

describe("runs JS.tla's native operators as their TLA+ does", () => {
  it.each([
    ["RxInput with a non-numeric code unit", 'RxInput(<<97, "x">>, TRUE)'],
    ["PropBucket of a key that isn't a record", "PropBucket(3)"],
    [
      "IsArrayIndex of a string whose units aren't integers",
      'IsArrayIndex([type |-> "string", value |-> <<49, "a">>])',
    ],
    ["HeapGet of an address past the heap", `HeapGet(${HEAP}, 601)`],
    [
      "CanonicalNumericIndexString of units that aren't integers",
      'CanonicalNumericIndexString(<<49, "a">>)',
    ],
    ["OrdinaryGetOwnProperty of an object without props", "OrdinaryGetOwnProperty(3, Str(<<97>>))"],
    [
      "OrdinaryGetOwnProperty of a bucket that isn't a function",
      "OrdinaryGetOwnProperty([props |-> (-1 :> 5)], Str(<<97>>))",
    ],
    [
      "CanonicalNumericIndexString of a lazy function",
      "CanonicalNumericIndexString([i \\in Nat |-> 49])",
    ],
    [
      "UnhandledRejection of an object without a class",
      "UnhandledRejection([objs |-> HeapOf(<<[slots |-> <<>>]>>)])",
    ],
    [
      "UnhandledRejection of a promise whose state isn't a string",
      'UnhandledRejection([objs |-> HeapOf(<<MakeObject(Null, "promise", [state |-> 3, isHandled |-> FALSE])>>)])',
    ],
    [
      "UnhandledRejection of a rejected promise whose isHandled isn't a Boolean",
      'UnhandledRejection([objs |-> HeapOf(<<MakeObject(Null, "promise", [state |-> "rejected", isHandled |-> 3])>>)])',
    ],
    [
      "UnhandledRejection of a heap whose size passes its pages",
      'UnhandledRejection([objs |-> [size |-> 2, pages |-> <<<<MakeObject(Null, "ordinary", <<>>)>>>>]])',
    ],
  ])("fails as the TLA+ fails on %s", { timeout: 120_000 }, async (_value, expression) => {
    const error = await getError("JS", expression);
    expect(error).toBeDefined();
    expect(await getError("ESRuntime", expression)).toBe(error);
  });
});
