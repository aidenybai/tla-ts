import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

// https://drafts.csswg.org/cssom-view-1/#document-run-the-scroll-steps
it("ends no scroll of a box that is gone", async () => {
  expect(
    await checkPage(`<div id="box" style="overflow: scroll; width: 100px; height: 100px"><div style="height: 2000px"></div></div>
<script>
const seen = [];
box.onscroll = () => { seen.push("scroll"); box.remove(); };
box.onscrollend = () => seen.push("scrollend");
box.scrollTo({ top: 1000, behavior: "smooth" });
setTimeout(() => {
  if (String(seen) !== "scroll") throw new Error("the page heard " + seen);
}, 500);
</script>`),
  ).toEqual([undefined, undefined]);
});
