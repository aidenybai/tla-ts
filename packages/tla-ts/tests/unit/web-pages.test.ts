import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";
import { compilePageFile } from "../../src/cli/page";
import { prepareWebRuntime } from "../../src/compile";
import { check } from "../../src/parallel";

const checkPage = async (markup: string) => {
  const folder = mkdtempSync(join(tmpdir(), "web-pages-"));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const file = join(folder, "page.html");
  writeFileSync(file, `<!DOCTYPE html>\n${markup}`);
  const result = await check(compilePageFile(await prepareWebRuntime(), file));
  return [result.violation?.name, result.failure?.message];
};

// https://html.spec.whatwg.org/multipage/nav-history-apis.html#windowproxy-getprototypeof
it("hides the prototypes of a frame's window and location from another origin", async () => {
  expect(
    await checkPage(`<iframe sandbox srcdoc="framed"></iframe>
<script>
setTimeout(() => {
  const protos = [Object.getPrototypeOf(frames[0]), Object.getPrototypeOf(frames[0].location)];
  if (protos.some((proto) => proto !== null)) throw new Error("a prototype leaked");
  if (Object.getPrototypeOf(window) !== Window.prototype) throw new Error("the page's own is hidden");
}, 10);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://html.spec.whatwg.org/multipage/canvas.html#dom-canvas-getcontext
it("gives a canvas one context when its options ask for another, and writes none of rgb() as zero", async () => {
  expect(
    await checkPage(`<canvas id="board"></canvas>
<script>
const inner = [];
const outer = board.getContext("2d", { get alpha() { inner.push(board.getContext("2d")); return false; } });
if (outer === null || outer !== inner[0]) throw new Error("the canvas has two contexts");
const written = ["rgb(none none none)", "rgb(300 none 400)", "color(srgb 1 none 1)"].map((color) => {
  outer.fillStyle = color;
  return outer.fillStyle;
});
if (String(written) !== "#000000,#ff00ff,color(srgb 1 none 1)") throw new Error("the colors are " + written);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-algorithm
it("submits a form once when its submit and invalid events ask for it again", async () => {
  expect(
    await checkPage(`<form id="order" target="none"><input id="count" required><button id="send"></button></form>
<script>
const seen = [];
count.oninvalid = () => { seen.push("invalid"); if (seen.length < 9) send.click(); };
order.onsubmit = (event) => { event.preventDefault(); seen.push("submit"); if (seen.length < 9) order.requestSubmit(); };
send.click();
count.value = "2";
send.click();
send.click();
order.remove();
if (String(seen) !== "invalid,submit,submit") throw new Error("the form fires " + seen);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://w3c.github.io/editing/docs/execCommand/#the-delete-command
it("joins the lines on both sides of a deletion and ends lines and paragraphs", async () => {
  expect(
    await checkPage(`<div id="host" contenteditable></div>
<script>
const edits = [
  ["delete", '<div>abc</div><div style="white-space: pre"><b>|def</b>ghi<br>jkl</div>', '<div>abc<b style="white-space: pre;">def</b><span style="white-space: pre;">ghi</span></div><div style="white-space: pre">jkl</div>'],
  ["forwardDelete", 'abc|<p>def</p>', 'abcdef'],
  ["delete", '<p>abc<br></p><div><p>|def</p>ghi</div>', '<p>abcdef</p><div>ghi</div>'],
  ["insertParagraph", '<p>ab|cd</p>', '<p>ab</p><p>cd</p>'],
  ["insertParagraph", 'ab|<br>cd', '<div>ab</div><div><br></div>cd'],
  ["insertLineBreak", '<p>ab|</p>', '<p>ab<br><br></p>'],
  ["insertLineBreak", '<pre>a|b</pre>', '<pre>a\\nb</pre>'],
];
for (const [command, before, after] of edits) {
  host.innerHTML = before;
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  while (!walker.nextNode().data.includes("|"));
  const text = walker.currentNode;
  const offset = text.data.indexOf("|");
  text.deleteData(offset, 1);
  getSelection().collapse(text, offset);
  if (!document.execCommand(command)) throw new Error(command + " isn't enabled");
  if (host.innerHTML !== after) throw new Error(command + " makes " + host.innerHTML + " of " + before);
}
host.remove();
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://drafts.csswg.org/css-anchor-position-1/#fallback-apply
it("lays out rows of vertical items, a table part in a line, boxes that have no room, sizes from a ratio, keyframes with references and trimmed columns", async () => {
  expect(
    await checkPage(`<style>
body { margin: 0; font: 16px/1 monospace }
.rows { grid-template-rows: auto auto; height: 120px }
.rows > div { writing-mode: vertical-rl; grid-row: 1 }
.rows > div + div { grid-row: 2 }
#anchor { anchor-name: --spot; width: 20px; height: 20px; position: absolute; top: 0 }
#tip { position: absolute; position-anchor: --spot; position-area: top; position-try-fallbacks: flip-block; width: 20px; height: 30px }
#note, #side { position: absolute; transition: 1000s steps(2, start); transition-property: top, left }
#note { position-anchor: --spot; top: anchor(bottom) }
#side { left: 0; width: 50px; position-try-fallbacks: --near }
@position-try --near { left: 20px }
</style>
<style>
@namespace z url(names);
@keyframes wide { from, to { width: var(--far); height: attr(z|tall px) } }
#key { position: absolute; --far: 30px; animation: wide 1000s }
</style>
<div class="rows" style="display: grid"><div>This is some text</div><div>The cat is separated</div></div>
<div class="rows" style="display: grid-lanes"><div>This is some text</div><div>The cat is separated</div></div>
<div id="anchor"></div><div id="tip"></div><div id="note"></div><div id="key"></div>
<div id="cut" style="position: absolute; columns: 2; column-fill: auto; width: 200px; height: 52px; line-height: 32px; text-box-trim: trim-both; orphans: 1; widows: 1"><i>a</i><br><i>b</i><br><i>c</i></div>
<div style="position: relative; width: 100px"><div id="side"></div></div>
<span id="item" style="display: inline list-item">B<b style="display: table-cell">T</b>C</span>
<div class="led" style="aspect-ratio: 1/2; height: 100px; width: calc-size(auto, size + 50px)"></div>
<div class="led" style="aspect-ratio: 1/2; height: 100px; min-width: calc-size(auto, size - 50px)"><div style="width: 150px"></div></div>
<div class="led" style="aspect-ratio: 2/1; width: 100px; height: calc-size(auto, size + 50px)"></div>
<div class="led" style="aspect-ratio: 2/1; width: 100px; min-height: calc-size(auto, size - 50px)"><div style="height: 150px"></div></div>
<script>
const tops = [...document.querySelectorAll(".rows > div, #tip")].map((box) => box.getBoundingClientRect().top);
if (String(tops) !== "0,40,120,160,20") throw new Error("the tops are " + tops);
if (item.getClientRects().length !== 1) throw new Error("the table part splits its line");
const led = [...document.querySelectorAll(".led")].flatMap((box) => [box.offsetWidth, box.offsetHeight]);
if (led.some((size) => size !== 100)) throw new Error("the ratios give " + led);
anchor.style.top = "40px";
side.style.left = "80px";
const moving = [note.offsetTop, side.offsetLeft];
if (String(moving) !== "40,10") throw new Error("the transitions are at " + moving);
key.setAttributeNS("names", "z:tall", "40");
const keyed = [key.offsetWidth, key.offsetHeight];
if (String(keyed) !== "30,40") throw new Error("the keyframes give " + keyed);
const lines = [...cut.children].filter((box) => box.localName === "i").map((box) => box.getBoundingClientRect().top - cut.getBoundingClientRect().top);
if (String(lines) !== "0,32,0") throw new Error("the columns have lines at " + lines);
</script>`),
  ).toEqual([undefined, undefined]);
});
