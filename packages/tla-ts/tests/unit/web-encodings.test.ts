import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

interface FormCase {
  readonly charset: string;
  readonly written: string;
}

const CASES: readonly FormCase[] = [
  { charset: "UTF-8", written: "a=%E5%B9%B3%26%F0%A4%AD%AE" },
  { charset: "Shift_JIS", written: "a=%95%BD%26%26%23150382%3B" },
  { charset: "EUC-JP", written: "a=%CA%BF%26%26%23150382%3B" },
  { charset: "EUC-KR", written: "a=%F8%C1%26%26%23150382%3B" },
  { charset: "Big5", written: "a=%A5%AD%26%26%23150382%3B" },
];

describe.each([
  { title: "native operators", isNative: true },
  { title: "the specification", isNative: false },
])("encodings with $title", (mode) => {
  // https://url.spec.whatwg.org/#concept-urlencoded-serializer
  it("writes the fields of a form in the form's encoding", async () => {
    expect(
      await print(
        CASES.map(
          (innerCase) =>
            `WebWriteFormAs(<<<<N("a"), CodePointsToUnits(<<24179, 38, 150382>>)>>>>, "${innerCase.charset}") = N("${innerCase.written}")`,
        ),
        { isNative: mode.isNative },
      ),
    ).toEqual(CASES.map(() => "TRUE"));
  });
});
