import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

const SECTION = "<section style='clear: both; height: 120px'>";
const LEFT = "<div style='float: left; width: 50px; height: 100px'></div>";
const RIGHT = "<div style='float: right; width: 70px; height: 100px'></div>";

const getBox = (style: string) =>
  `<div class="box" style="overflow: hidden; ${style}"></div></section>`;

// https://drafts.csswg.org/css2/#blockwidth
it("counts the floats beside a box in its automatic margins", async () => {
  expect(
    await checkPage(`<body style="margin: 0; width: 500px">
${SECTION}${LEFT}${getBox("width: 100px; margin: 0 auto")}
${SECTION}${RIGHT}${getBox("width: 100px; margin: 0 auto")}
${SECTION}${LEFT}${getBox("width: 100px; margin-left: 10px; margin-right: auto")}
${SECTION}${LEFT}${getBox("max-width: 200px; margin-left: auto")}
<script>
const margins = [...document.querySelectorAll(".box")].map((box) => {
  const style = getComputedStyle(box);
  return box.getBoundingClientRect().x + " " + style.marginLeft + " " + style.marginRight;
}).join();
if (margins !== "225 225px 175px,165 165px 235px,50 10px 350px,300 300px 0px") throw new Error("the margins are " + margins);
</script>`),
  ).toEqual([undefined, undefined]);
});
