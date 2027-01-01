import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

// https://html.spec.whatwg.org/multipage/dynamic-markup-insertion.html#throw-on-dynamic-markup-insertion-counter
it("keeps an element's constructor from writing to the parser's document after its parent moves", async () => {
  expect(
    await checkPage(`<iframe></iframe><iframe></iframe>
<script>
const parsed = frames[0].document;
const names = [];
window.adopt = (element) => frames[1].document.body.append(element);
frames[1].customElements.define("moved-element", class extends frames[1].HTMLElement {
  constructor() {
    super();
    try { parsed.write(""); } catch (error) { names.push(error.name); }
  }
});
parsed.open();
parsed.write('<div id="moving"><script>parent.adopt(document.getElementById("moving"))<\\/script><moved-element></moved-element></div>');
parsed.close();
if (String(names) !== "InvalidStateError") throw new Error("the parser's document gives " + names);
</script>`),
  ).toEqual([undefined, undefined]);
});
