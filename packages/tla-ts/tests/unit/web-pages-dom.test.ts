import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

// https://webidl.spec.whatwg.org/#call-a-user-objects-operation
it("throws for a revoked filter in the filter's own realm", async () => {
  expect(
    await checkPage(`<iframe srcdoc="framed"></iframe>
<script>
onload = () => {
  const made = [{}, () => {}].map((target) => frames[0].Proxy.revocable(target, {}));
  for (const one of made) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ALL, one.proxy);
    one.revoke();
    let thrown = null;
    try { walker.nextNode(); } catch (error) { thrown = error; }
    if (thrown?.constructor !== frames[0].TypeError) throw new Error("the error is of another realm");
  }
};
</script>`),
  ).toEqual([undefined, undefined]);
});
