// test262's harness/doneprintHandle.js, typed so that tla-ts can compile it. $DONE prints whether
// the test completed. An async test passes where, once no task is left, the host has printed that
// it completed and never that it failed.

declare function print(text: string): void;

// oxlint-disable-next-line no-unused-vars
function $DONE(error?: unknown): void {
  const isFalsy =
    error === undefined ||
    error === null ||
    error === false ||
    error === 0 ||
    error === "" ||
    (typeof error === "number" && error !== error);
  print(isFalsy ? "Test262:AsyncTestComplete" : "Test262:AsyncTestFailure");
}
