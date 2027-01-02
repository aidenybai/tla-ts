import { expect, it } from "vite-plus/test";
import { getPageScripts } from "../../src/typescript/spec/page";
import { checkPage } from "./web-page-check";

// https://html.spec.whatwg.org/multipage/urls-and-fetching.html#encoding-parsing-a-url
it("writes lone surrogates in the URL of a link as U+FFFD", async () => {
  expect(
    await checkPage(`<a id="link"></a>
<script>
link.setAttribute("href", "http://a.test/\\uD800?\\uDC00#\\uD800b");
if (link.href !== "http://a.test/%EF%BF%BD?%EF%BF%BD#%EF%BF%BDb") throw new Error(link.href);
</script>`),
  ).toEqual([undefined, undefined]);
});

it("compiles a long script as a module where a module of the page's server imports it", () => {
  const script = {
    url: "http://a.test/long.js",
    type: "text/javascript",
    source: "self.count = 1;\n".repeat(2000),
  };
  const modules = [true, false].map((isModule) =>
    getPageScripts({
      url: "http://a.test/",
      source: '<script src="long.js"></script>',
      resources: [{ ...script, isModule }],
    })
      .filter((innerScript) => innerScript.isModule)
      .map((innerScript) => innerScript.url),
  );
  expect(modules).toEqual([[script.url], []]);
});

// https://fetch.spec.whatwg.org/#dom-request
it("writes the URLs of fetch as UTF-8 in a page of another encoding, and keeps the mark of a form", async () => {
  expect(
    await checkPage(
      `<iframe src="data:text/html;charset=windows-1252,${encodeURIComponent(`<a id="link" href="http://a.test/?&eacute;"></a>
<script>
const ask = (isTrue, name) => { if (!isTrue) throw new Error(name); };
ask(link.href === "http://a.test/?%E9", "a link: " + link.href);
ask(new Request("http://a.test/?\\u00e9").url === "http://a.test/?%C3%A9", "a request");
ask(Response.redirect("http://a.test/?\\u00e9").headers.get("location") === "http://a.test/?%C3%A9", "a redirect");
(async () => {
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  const form = await new Response("\\ufeffa=b", { headers }).formData();
  ask([...form.keys()][0] === "\\ufeffa", "a form");
})();
</script>`)}"></iframe>`,
    ),
  ).toEqual([undefined, undefined]);
});

// https://w3c.github.io/FileAPI/#slice-blob
it("makes the parts of another page's blob in the realm of that page", async () => {
  expect(
    await checkPage(`<iframe id="frame"></iframe>
<script>
const other = frame.contentWindow;
const blob = new other.Blob(["text"]);
if (!(Blob.prototype.slice.call(blob) instanceof other.Blob)) throw new Error("a part");
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://html.spec.whatwg.org/multipage/workers.html#runtime-script-errors-2
it("tells a Worker of an error that its own error handler throws", async () => {
  expect(
    await checkPage(`<script>
const source = "onerror = () => { setTimeout(() => postMessage(0)); throw new Error('second'); }; throw new Error('first');";
const worker = new Worker("data:text/javascript," + encodeURIComponent(source));
const messages = [];
worker.onerror = (event) => { event.preventDefault(); messages.push(event.message); };
worker.onmessage = () => {
  if (messages.length !== 2 || !messages.some((message) => message.includes("second"))) throw new Error("heard " + messages);
};
</script>`),
  ).toEqual([undefined, undefined]);
});

it("counts the timers of a page whose functions aren't all written in scripts", async () => {
  expect(
    await checkPage(`<script>
setTimeout(() => {}, 1);
new Promise((done) => setTimeout(done, 5));
setTimeout(() => {}, 5);
</script>`),
  ).toEqual([undefined, undefined]);
});
