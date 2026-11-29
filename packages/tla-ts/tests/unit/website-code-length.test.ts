import { describe, expect, it } from "vite-plus/test";
import { checkCodeLength } from "../../../website/src/lib/code-length";
import { TlaError } from "../../src/errors";

// The website shows and checks a program's TLA+ up to the most characters that Chromium's heap
// held, which it measured on Effect's programs.
describe("bound a program's TLA+ on the website", () => {
  it("checks a program as large as Effect's TxSubscriptionRef.ts", () => {
    expect(() => checkCodeLength("a".repeat(14_537_201))).not.toThrow();
  });

  it("stops at a program as large as Effect's Schema.ts, whose check ran out of memory", () => {
    expect(() => checkCodeLength("a".repeat(21_740_337))).toThrow(TlaError);
    expect(() => checkCodeLength("a".repeat(21_740_337))).toThrow(
      "tla-ts can't check a program whose TLA+ spec has more than 20000000 characters on the website: this program's has 21740337",
    );
  });
});
