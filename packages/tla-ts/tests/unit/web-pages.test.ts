import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";
import { compilePageFile } from "../../src/cli/page";
import { prepareWebRuntime } from "../../src/compile";
import { check } from "../../src/parallel";

// https://html.spec.whatwg.org/multipage/nav-history-apis.html#windowproxy-getprototypeof
it("hides the prototypes of a frame's window and location from another origin", async () => {
  const folder = mkdtempSync(join(tmpdir(), "web-pages-"));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const file = join(folder, "frame.html");
  writeFileSync(
    file,
    `<!DOCTYPE html>
<iframe sandbox srcdoc="framed"></iframe>
<script>
setTimeout(() => {
  const protos = [Object.getPrototypeOf(frames[0]), Object.getPrototypeOf(frames[0].location)];
  if (protos.some((proto) => proto !== null)) throw new Error("a prototype leaked");
  if (Object.getPrototypeOf(window) !== Window.prototype) throw new Error("the page's own is hidden");
}, 10);
</script>`,
  );
  const result = await check(compilePageFile(await prepareWebRuntime(), file));
  expect([result.violation?.name, result.failure?.message]).toEqual([undefined, undefined]);
});
