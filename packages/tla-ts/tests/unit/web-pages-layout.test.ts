import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";
import { compilePageFile } from "../../src/cli/page";
import { prepareWebRuntime } from "../../src/compile";
import { check } from "../../src/parallel";

it("lays out boxes and scrolls to them", async () => {
  const folder = mkdtempSync(join(tmpdir(), "web-pages-layout-"));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const file = join(folder, "page.html");
  writeFileSync(
    file,
    `<!DOCTYPE html>
<style>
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
<div style="position: absolute; top: 2000px; left: 0; width: 50px; height: 50px; anchor-name: --far"></div>
<div style="position: fixed; position-anchor: --far; top: anchor(top); left: 0"><button id="link">link</button></div>
<script>
const wrong = [];
const Expect = (name, got, wanted) => { if (String(got) !== wanted) wrong.push(name + " gives " + got); };
Expect("calc-size()", [flex.offsetHeight, second.offsetLeft - flex.offsetLeft], "100,0");
Expect("the pinned table", pinned.offsetWidth, "100");
Expect("the row", row.getBoundingClientRect().top - grouped.getBoundingClientRect().top, "10");
Expect("the caption", [getComputedStyle(caption).marginLeft, getComputedStyle(caption).marginTop], "40px,75px");
Expect("the block in an inline", stretched.offsetWidth, "200");
Expect("the box beside floats", [beside.offsetLeft, beside.offsetWidth], "0,100");
Expect("the split anchor", [around.offsetLeft, around.offsetTop, around.offsetWidth, around.offsetHeight], "22,20,32,50");
link.focus();
Expect("focusing", scrollY > 1300, "true");
if (wrong.length > 0) throw new Error(wrong.join("; "));
</script>`,
  );
  const result = await check(compilePageFile(await prepareWebRuntime(), file));
  expect([result.violation?.name, result.failure?.message]).toEqual([undefined, undefined]);
});
