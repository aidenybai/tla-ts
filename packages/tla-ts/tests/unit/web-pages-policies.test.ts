import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

// https://w3c.github.io/trusted-types/dist/spec/#require-trusted-types-for-pre-navigation-check
it("reports a default policy that gives no javascript: URL", async () => {
  expect(
    await checkPage(`<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">
<script>
const samples = [];
document.addEventListener("securitypolicyviolation", (event) => {
  samples.push(event.sample);
  if (samples[0] !== "Location href|run()") throw new Error("the sample is " + samples[0]);
});
trustedTypes.createPolicy("default", {
  createScript: () => {
    Promise.resolve().then(() => { try { document.head.innerHTML = "last"; } catch {} });
    return "//make:invalid/";
  },
});
location.href = "javascript:run()";
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://w3c.github.io/trusted-types/dist/spec/#should-block-sink-type-mismatch
it("clips the sample of a violation after the name of its sink", async () => {
  expect(
    await checkPage(`<meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'">
<script>
document.addEventListener("securitypolicyviolation", (event) => {
  if (event.sample !== "Element innerHTML|" + "a".repeat(40)) throw new Error("the sample is " + event.sample);
});
try {
  document.head.innerHTML = "a".repeat(50);
} catch {}
</script>`),
  ).toEqual([undefined, undefined]);
});
