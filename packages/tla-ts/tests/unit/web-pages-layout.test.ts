import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

it("lays out boxes and scrolls to them", async () => {
  expect(
    await checkPage(`<style>
body { margin: 0; font: 16px/1 monospace }
table { border-spacing: 0 }
td { padding: 0 }
td i { display: inline-block; width: 30px; height: 5px }
</style>
<div id="flex" style="display: flex; flex-flow: column wrap; width: 100px; height: calc-size(auto, min(size, 100px))"><p style="margin: 0; height: 60px; width: 100%"></p><p id="second" style="margin: 0; height: 60px; width: 100%"></p></div>
<div style="position: relative; width: 100px; height: 20px; margin-left: 100px"><table id="pinned" style="position: absolute; left: -100px"><td><i></i> <i></i> <i></i> <i></i></td></table></div>
<table id="grouped"><tbody style="height: 10px"><tr id="row" style="position: relative; top: 100%"><td style="height: 50px">A</td></tr></tbody></table>
<div style="display: table; width: 300px; height: 200px; writing-mode: vertical-lr"><div id="caption" style="display: table-caption; height: 50px; width: 120px; writing-mode: horizontal-tb; margin: auto 0 auto 20%">caption</div></div>
<div style="width: 200px; justify-items: right"><span style="justify-items: center"><div id="stretched" style="min-width: 50px; height: 5px"></div></span></div>
<div style="width: 125px"><div style="float: left; width: 0; height: 50px"></div><div style="float: right; clear: left; width: 25px; height: 50px"></div><div id="beside" style="overflow: hidden; margin-left: -50px; height: 60px"></div></div>
<div style="position: relative; display: flow-root; width: 100px; height: 100px">
  <div style="columns: 5; column-gap: 20px; margin-top: 25px; column-fill: auto; height: 40px"><div style="height: 70px"></div><div style="height: 20px; transform: scale(2); anchor-name: --split"></div></div>
  <div id="around" style="position: absolute; position-anchor: --split; position-area: center; width: 100%; height: 100%"></div>
</div>
<div style="width: 0"><div id="floored" style="float: left"><div style="min-width: calc(160px + 10%); height: 5px"></div></div></div>
<div style="position: relative; width: 400px; height: 20px; clear: both"><svg id="filled" viewBox="0 0 100 10" style="position: absolute; left: 100px; right: 100px"></svg></div>
<input id="trimmed" value="xx" style="display: block; field-sizing: content; appearance: none; border: 0; padding: 0; text-box: trim-both cap alphabetic; font: 20px/40px Ahem">
<div style="display: grid-lanes; fit-tolerance: 10%; grid-template-rows: repeat(2, 200px); position: absolute; width: 150px"><p style="margin: 0; width: 60px"></p><p style="margin: 0; width: 30px"></p><p id="lane" style="margin: 0; width: 20px"></p></div>
<div id="paged" style="columns: 2; column-fill: auto; column-gap: 0; width: 200px; height: 40px"><div style="height: 60px; align-content: end"><div id="broken" style="height: 10px"></div></div></div>
<div style="position: absolute; top: 2000px; left: 0; width: 50px; height: 50px; anchor-name: --far"></div>
<div style="position: fixed; position-anchor: --far; top: anchor(top); left: 0"><button id="link">link</button></div>
<script>
const wrong = [];
const Expect = (name, got, wanted) => { if (String(got) !== wanted) wrong.push(name + " gives " + got); };
Expect("calc-size()", [flex.offsetHeight, second.offsetTop - flex.offsetTop, second.offsetHeight], "100,50,50");
Expect("the pinned table", pinned.offsetWidth, "100");
Expect("the row", row.getBoundingClientRect().top - grouped.getBoundingClientRect().top, "10");
Expect("the caption", [getComputedStyle(caption).marginLeft, getComputedStyle(caption).marginTop], "40px,75px");
Expect("the block in an inline", stretched.offsetWidth, "200");
Expect("the box beside floats", [beside.offsetLeft, beside.offsetWidth], "0,100");
Expect("the split anchor", [around.offsetLeft, around.offsetTop, around.offsetWidth, around.offsetHeight], "22,20,32,50");
Expect("the minimum with a percentage", floored.offsetWidth, "160");
Expect("the picture between its insets", filled.getBoundingClientRect().width, "200");
Expect("the trimmed field", trimmed.offsetHeight, "16");
Expect("the lane within the tolerance", [lane.offsetLeft, lane.offsetTop], "60,0");
Expect("the content of a box that breaks", [broken.offsetLeft - paged.offsetLeft, broken.offsetTop - paged.offsetTop], "0,0");
link.focus();
Expect("focusing", scrollY > 1300, "true");
if (wrong.length > 0) throw new Error(wrong.join("; "));
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://drafts.csswg.org/css-ruby-1/#autohide
it("gives a ruby annotation without a base a box", async () => {
  expect(
    await checkPage(`<rt id="alone"></rt>
<script>
if (alone.getClientRects().length !== 1) throw new Error("the annotation has no box");
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://drafts.csswg.org/css2/#float-position
it("floats the root", async () => {
  expect(
    await checkPage(`<style>:root { float: right } body { margin: 0 }</style>
<div style="width: 100px; height: 20px"></div>
<script>
const box = document.documentElement.getBoundingClientRect();
if (box.width !== 100 || box.right !== innerWidth) throw new Error("the root isn't at the right");
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://github.com/w3c/csswg-drafts/issues/12731
it("finds the scroll parent outside of the shadow trees that an element is assigned to", async () => {
  expect(
    await checkPage(`<div id="scroller" style="overflow: auto; height: 50px"><div id="host"><p id="child">text</p></div></div>
<script>
host.attachShadow({ mode: "open" }).innerHTML = '<div style="overflow: auto; position: relative"><slot></slot></div>';
const got = [child.scrollParent() === scroller, child.offsetParent === document.body, document.body.scrollParent() === document.scrollingElement, document.documentElement.scrollParent()];
if (String(got) !== "true,true,true,") throw new Error(String(got));
</script>`),
  ).toEqual([undefined, undefined]);
});
