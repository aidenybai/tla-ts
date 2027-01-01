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

// https://html.spec.whatwg.org/multipage/custom-elements.html#look-up-a-custom-element-registry
it("keeps null registries in XML and in a new document", async () => {
  expect(
    await checkPage(`<div id="host"><template shadowrootmode="open" shadowrootcustomelementregistry><b></b></template></div>
<script>
const inner = host.shadowRoot.firstChild;
if (inner.customElementRegistry !== null) throw new Error("the HTML parser gives a registry");
document.implementation.createHTMLDocument("other").body.append(inner);
if (inner.customElementRegistry !== null) throw new Error("adoption gives a registry");
const frame = document.createElement("iframe");
const markup = '<html xmlns="http://www.w3.org/1999/xhtml"><body customelementregistry=""><p/></body></html>';
frame.src = URL.createObjectURL(new Blob([markup], { type: "application/xhtml+xml" }));
frame.onload = () => {
  const found = frame.contentDocument.querySelector("p");
  if (found.customElementRegistry !== null) throw new Error("the XML parser gives a registry");
};
document.body.append(frame);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://www.w3.org/TR/pointerevents4/#mouse-events-and-interfaces
it("measures the layer offset of a mouse event from the box as it's drawn", async () => {
  expect(
    await checkPage(`<div style="transform: scale(2); transform-origin: 0 0; padding: 10px">
<div style="transform: scale(2); transform-origin: 0 0; width: 50px"><p id="target">one</p></div></div>
<script>
const box = target.parentNode.getBoundingClientRect();
let seen = "";
target.addEventListener("click", (event) => { seen = event.layerX + ", " + event.layerY; }, { once: true });
target.dispatchEvent(new MouseEvent("click", { clientX: box.x + 30, clientY: box.y + 40 }));
if (seen !== "30, 40") throw new Error("the offset is " + seen);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://github.com/w3c/csswg-drafts/issues/12392
it("finds no offset parent in a shadow tree that an element is only assigned to", async () => {
  expect(
    await checkPage(`<div id="holder" style="position: relative"></div>
<script>
const slotted = (mode, inner, style = "") => {
  holder.innerHTML = '<div><p style="margin: 0; ' + style + '"></p></div>';
  holder.firstChild.attachShadow({ mode }).innerHTML = inner;
  return holder.querySelector("p");
};
const pinned = '<div style="position: fixed; padding-left: 85px"><slot></slot></div>';
const moved = '<div style="transform: translate(10px)">' + pinned + "</div>";
for (const mode of ["open", "closed"]) {
  const near = '<div style="position: relative; padding-left: 85px"><slot></slot></div>';
  for (const [inner, style] of [[near], [moved], [moved, "position: fixed"]]) {
    const element = slotted(mode, inner, style);
    if (element.offsetParent !== holder || element.offsetLeft !== 85) throw new Error(mode + inner);
  }
  if (slotted(mode, pinned).offsetParent !== null) throw new Error(mode);
}
</script>`),
  ).toEqual([undefined, undefined]);
});
