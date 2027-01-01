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

// https://drafts.csswg.org/css-anchor-position-1/#fallback-apply
it("lays out rows of vertical items, a table part in a line and a box that has no room", async () => {
  expect(
    await checkPage(`<style>
body { margin: 0; font: 16px/1 monospace }
.rows { grid-template-rows: auto auto; height: 120px }
.rows > div { writing-mode: vertical-rl; grid-row: 1 }
.rows > div + div { grid-row: 2 }
#anchor { anchor-name: --spot; width: 20px; height: 20px; position: absolute; top: 0 }
#tip { position: absolute; position-anchor: --spot; position-area: top; position-try-fallbacks: flip-block; width: 20px; height: 30px }
</style>
<div class="rows" style="display: grid"><div>This is some text</div><div>The cat is separated</div></div>
<div class="rows" style="display: grid-lanes"><div>This is some text</div><div>The cat is separated</div></div>
<div id="anchor"></div><div id="tip"></div>
<span id="item" style="display: inline list-item">B<b style="display: table-cell">T</b>C</span>
<script>
const tops = [...document.querySelectorAll(".rows > div, #tip")].map((box) => box.getBoundingClientRect().top);
if (String(tops) !== "0,40,120,160,20") throw new Error("the tops are " + tops);
if (item.getClientRects().length !== 1) throw new Error("the table part splits its line");
</script>`),
  ).toEqual([undefined, undefined]);
});
