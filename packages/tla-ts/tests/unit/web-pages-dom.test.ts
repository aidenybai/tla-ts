import { expect, it } from "vite-plus/test";
import { checkPage } from "./web-page-check";

// https://webidl.spec.whatwg.org/#call-a-user-objects-operation
it("throws for a revoked filter in the filter's own realm", async () => {
  expect(
    await checkPage(`<iframe srcdoc="framed"></iframe>
<script>
onload = () => {
  const made = [{}, () => {}].map((target) => frames[0].Proxy.revocable(target, {}));
  for (const one of made) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ALL, one.proxy);
    one.revoke();
    let thrown = null;
    try { walker.nextNode(); } catch (error) { thrown = error; }
    if (thrown?.constructor !== frames[0].TypeError) throw new Error("the error is of another realm");
  }
};
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://www.w3.org/TR/1999/REC-xpath-19991116/#function-id
it("evaluates XPath in trees outside the document", async () => {
  expect(
    await checkPage(`<div id="inside"></div>
<script>
const loose = document.createElement("div");
loose.innerHTML = '<p id="first"></p><p id="inside"></p>';
const find = (expression, context) => {
  const found = document.evaluate(expression, context, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE);
  return Array.from({ length: found.snapshotLength }, (_value, index) => found.snapshotItem(index));
};
const same = (name, got, wanted) => {
  if (got.length !== wanted.length || got.some((node, index) => node !== wanted[index])) throw new Error(name);
};
same("id", find('id("inside")', loose), [inside]);
same("children", find("p[2] | p[1]", loose), [...loose.children]);
same("following", find("following::p", loose.firstChild), [loose.lastChild]);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://dom.spec.whatwg.org/#concept-range-clone
it("clones the clonable shadow of a host that a range ends in", async () => {
  expect(
    await checkPage(`<p id="text">abcdef</p><div id="host"><i>light</i></div>
<script>
host.attachShadow({ mode: "open", clonable: true }).innerHTML = "<b>dark</b>";
const range = document.createRange();
range.setStart(text.firstChild, 3);
range.setEnd(host, 1);
const shadow = range.cloneContents().querySelector("div").shadowRoot;
if (shadow?.innerHTML !== "<b>dark</b>") throw new Error("the clone has no shadow");
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://webidl.spec.whatwg.org/#legacy-callback-interface-object
it("throws a TypeError for a call of a callback interface's object", async () => {
  expect(
    await checkPage(`<script>
for (const make of [() => NodeFilter(), () => new NodeFilter()]) {
  let thrown = null;
  try { make(); } catch (error) { thrown = error; }
  if (!(thrown instanceof TypeError)) throw new Error("no TypeError");
}
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://html.spec.whatwg.org/multipage/webappapis.html#unhandled-promise-rejections
it("tells a page of each promise that is rejected without a handler", async () => {
  expect(
    await checkPage(`<iframe></iframe>
<script>
const listen = (view, expected) => {
  const heard = [];
  view.addEventListener("unhandledrejection", (event) => {
    event.preventDefault();
    heard.push(event.reason);
    if (event.reason === "last" && String(heard) !== expected) throw new Error("the page heard of " + heard);
  });
};
listen(window, "executor,function,last");
new Promise((_, reject) => reject("executor"));
(async () => { throw "function"; })();
new Promise((_, reject) => reject("handled")).catch(() => {});
Promise.reject("last");
listen(frames[0], "timer,last");
new frames[0].Promise((_, reject) => setTimeout(() => {
  reject("timer");
  frames[0].Promise.reject("last");
}, 1));
</script>`),
  ).toEqual([undefined, undefined]);
});
