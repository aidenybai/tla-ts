import { describe, expect, it } from "vite-plus/test";
import { checkCodeLength } from "../../../website/src/lib/code-length";
import { TlaError } from "../../src/errors";

describe("bound a program's TLA+ on the website", () => {
  it("checks a program as large as Effect's TxSubscriptionRef.ts", () => {
    expect(() => checkCodeLength(14_537_201)).not.toThrow();
  });

  it("stops at a program as large as Effect's Schema.ts, whose check ran out of memory", () => {
    expect(() => checkCodeLength(21_740_337)).toThrow(TlaError);
    expect(() => checkCodeLength(21_740_337)).toThrow(
      "tla-ts can't check a program whose TLA+ spec has more than 20000000 characters on the website: this program's has 21740337",
    );
  });
});
