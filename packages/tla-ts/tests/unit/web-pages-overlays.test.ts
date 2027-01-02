import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

// https://html.spec.whatwg.org/multipage/interaction.html#dom-toggleevent-source
it("shows the source of a toggle event as its current target may see it", async () => {
  expect(
    await checkPage(`<div id="host"></div>
<script>
const root = host.attachShadow({ mode: "open" });
const source = document.createElement("button");
const target = document.createElement("div");
root.append(source, target);
for (const event of [new ToggleEvent("toggle", { source }), new CommandEvent("command", { source })]) {
  let isSeen = false;
  target.addEventListener(event.type, () => { isSeen = event.source === source; });
  target.dispatchEvent(event);
  if (!isSeen) throw new Error("a listener in the tree sees another source of " + event.type);
  if (event.source !== host) throw new Error("the source of " + event.type + " isn't the host after the dispatch");
}
if (new ToggleEvent("toggle").source !== null) throw new Error("an event without a source has one");
host.remove();
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://html.spec.whatwg.org/multipage/interactive-elements.html#dialog-focusing-steps
it("takes the focus from behind a modal dialog that is inert", async () => {
  expect(
    await checkPage(`<input id="outer"><dialog id="inner"><input autofocus></dialog>
<script>
inner.inert = true;
outer.focus();
inner.show();
if (document.activeElement !== outer) throw new Error("a dialog that isn't modal moves the focus");
inner.close();
inner.showModal();
if (document.activeElement !== document.body) throw new Error("the focus stays behind the dialog");
inner.remove();
outer.remove();
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://drafts.csswg.org/css-tables-3/#table-column
it("gives a modal dialog in a column of a table no box", async () => {
  expect(
    await checkPage(`<div id="column" style="display: table-column"><dialog id="inner"></dialog></div>
<script>
inner.showModal();
if (inner.getClientRects().length !== 0) throw new Error("the dialog has a box");
column.style.display = "block";
if (inner.getClientRects().length !== 1) throw new Error("the dialog has no box out of a column");
inner.close();
column.remove();
</script>`),
  ).toEqual([undefined, undefined]);
});
