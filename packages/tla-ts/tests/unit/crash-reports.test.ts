import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

// https://wicg.github.io/crash-reporting/#dom-crashreportcontext-set
it("writes what a page stores for its crash report as JSON", async () => {
  const pairs = '<<<<N("a"), N("b")>>, <<N("c"), <<34>>>>>>';
  const text = JSON.stringify('{"a":"b","c":"\\""}');
  expect(
    await print([`CrashText(${pairs}) = N(${text})`, "CrashText(<<>>)"], { isNative: true }),
  ).toEqual(["TRUE", "<<123, 125>>"]);
});
