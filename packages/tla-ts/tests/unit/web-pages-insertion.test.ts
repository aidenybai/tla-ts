import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

// https://dom.spec.whatwg.org/#concept-node-insert
it("runs every insertion step before the first script, and the steps of links and pragmas after it", async () => {
  expect(
    await checkPage(`<style title="one">#shown { display: none }</style><style title="two">#shown { display: inline }</style>
<div id="shown"></div>
<script>
const seen = [];
const look = (name) => seen.push(name, getComputedStyle(shown).display);
const make = (name, fields) => Object.assign(document.createElement(name), fields);
const batch = document.createDocumentFragment();
batch.append(
  make("script", { textContent: "seen.push(document.styleSheets.length, late.sheet); look('first'); gone.remove()" }),
  make("style", { textContent: "#shown { color: red }" }),
  make("link", { id: "late", rel: "stylesheet", href: "data:text/css," }),
  make("script", { id: "gone", textContent: "look('gone')" }),
  make("meta", { httpEquiv: "default-style", content: "two" }),
  make("script", { textContent: "look('last')" }),
);
document.head.append(batch);
if (String(seen) !== "3,,first,none,last,inline") throw new Error("the scripts saw " + seen);
</script>`),
  ).toEqual([undefined, undefined]);
});
