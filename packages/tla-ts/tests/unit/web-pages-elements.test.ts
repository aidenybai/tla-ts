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

// https://html.spec.whatwg.org/multipage/input.html#email-state-(type=email)
it("selects the text of an e-mail field as it was typed, until a script sets its value", async () => {
  expect(
    await checkPage(`<input id="field" type="email">
<script>
const expectText = (expected) => {
  field.select();
  const text = getSelection().toString();
  if (text !== expected) throw new Error("the field shows [" + text + "]");
};
field.focus();
document.execCommand("insertText", false, " a@b ");
if (field.value !== "a@b") throw new Error("the value is [" + field.value + "]");
expectText(" a@b ");
field.value = "a@b";
expectText("a@b");
field.remove();
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://html.spec.whatwg.org/multipage/input.html#radio-button-group
it("unchecks a radio group for a button that gets connected or another form", async () => {
  expect(
    await checkPage(`<body>
<script>
const markup = '<input type="radio" name="group" checked><input type="radio" name="group" checked>';
const expectChecked = (name, buttons, expected) => {
  const checked = Array.from(buttons, (button) => button.checked);
  if (String(checked) !== expected) throw new Error(name + " has " + checked);
};
const box = document.createElement("div");
box.innerHTML = markup;
expectChecked("a box outside of the document", box.children, "true,true");
const form = document.createElement("form");
form.innerHTML = markup;
expectChecked("a form outside of the document", form.children, "false,true");
const outer = document.createElement("div");
outer.innerHTML = '<form id="other"></form><form><input type="radio" name="group"><input type="radio" name="group" form="other"></form>';
document.body.append(outer);
const buttons = outer.querySelectorAll("input");
for (const button of buttons) button.checked = true;
expectChecked("two forms", buttons, "true,true");
outer.remove();
expectChecked("the form around both buttons", buttons, "false,true");
</script>`),
  ).toEqual([undefined, undefined]);
});
