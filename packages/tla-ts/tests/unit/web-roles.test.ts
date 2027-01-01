import { expect, it } from "vite-plus/test";
import { prepareWebRuntime } from "../../src/compile";
import { check } from "../../src/parallel";
import { getScriptSteps } from "../../src/typescript/spec/prepare";

const STEPS = getScriptSteps(
  `PrintT([told |-> ApplyTo(LAMBDA t : Val(Get(t.s, Intrinsic(t.s, "GlobalObject"), SV("told"))).value, r)])`,
).replaceAll("InitialState", "WebInitialState");

const readNames = async (source: string) => {
  const prints: string[] = [];
  const script = `<script>
const read = async (key, element) => tlaUser({ kind: "host", view: window, key, name: "", data: element });
const readAll = async () => {
  const wrong = [];
  for (const element of document.querySelectorAll("[data-told]")) {
    const told = (await read("role", element)) + ": " + (await read("label", element));
    if (told !== element.dataset.told) wrong.push(element.dataset.told + " is " + told);
  }
  for (const element of document.querySelectorAll("[data-tree]")) {
    const above = await read("above", element);
    const below = await read("below", element);
    const told = [await read("checked", element), await read("pressed", element), above && above.id, ...below.map((one) => one.id)].join();
    if (told !== element.dataset.tree) wrong.push(element.dataset.tree + " is " + told);
  }
  window.told = wrong.join("; ") || "right";
  tlaUser({ kind: "quit" });
};
readAll();
</script>`;
  const spec = (await prepareWebRuntime()).compilePage(
    {
      url: "http://localhost/",
      source: `<!DOCTYPE html>\n${source}${script}`,
      resources: [],
      userFunction: "tlaUser",
    },
    STEPS,
    "",
  );
  const result = await check({ ...spec, onPrint: (text) => void prints.push(text) });
  const told = prints.find((text) => /^\[\s*told \|->/.test(text)) ?? "";
  return result.failure === undefined || told !== ""
    ? String.fromCharCode(...(told.match(/\d+/g) ?? []).map(Number))
    : result.failure.message;
};

// https://w3c.github.io/accname/#mapping_additional_nd_te
it("computes the role and the name of elements", async () => {
  expect(
    await readNames(`<style>
.led::before { content: "ab" / "before " }
.led::after { content: " after" }
.parted > b { display: block }
</style>
<nav role="region group" data-told="group: "></nav>
<nav role="command" aria-label="main" data-told="navigation: main"></nav>
<h1 role="none" tabindex="0" data-told="heading: Call">Call</h1>
<ul role="none"><li data-told="generic: ">one</li></ul><ul><i><li data-told="listitem: ">two</li></i></ul><div role="list" aria-owns="taken"></div><li id="taken" data-told="listitem: ">three</li>
<table data-told="table: Sizes"><caption>Sizes</caption><tr><th data-told="columnheader: ">a</th><th>b</th></tr>
<tr><th data-told="rowheader: ">1</th><td title="two" data-told="cell: two">2</td></tr></table>
<main><aside data-told="complementary: "></aside><article><aside data-told="generic: "></aside></article></main>
<button class="led" data-told="button: before go after">go</button>
<button class="parted" data-told="button: one two"><b>one</b><b>two</b></button>
<button aria-labelledby="lost" data-told="button: foo bar">x</button><span id="lost" hidden>foo <i hidden>bar</i></span>
<h2 data-told="heading: seen, shown">seen, <i style="visibility: hidden">gone <b style="visibility: visible">shown</b></i><s aria-hidden="true">aside</s></h2>
<details><summary data-told="html-summary: More">More</summary></details>
<label>Flash <input type="checkbox" data-told="checkbox: Flash 3 times"> <input value="3" aria-label="count" data-told="textbox: count"> times</label>
<img data-told="none: "><img src="data:,a" data-told="image: "><img alt="" aria-labelledby="lost" data-told="image: foo bar">
<a href="#" title="tip" data-told="link: tip"><img alt=""></a>
<a href="#" aria-owns="moved" data-told="link: to there">to </a><p><span id="moved">there</span></p>
<section id="bar" role="toolbar" data-tree=",,,mixed,held,far"><div><b id="mixed" role="checkbox" aria-checked="mixed" data-tree="mixed,,bar"></b>
<i role="tab" hidden></i><input id="held" type="checkbox" checked data-tree="true,,bar"></div><u id="far" role="button" aria-pressed="false" data-tree=",false,bar"></u></section>
<svg><g data-told="none: "></g><circle data-told="graphics-symbol: dot"><title>dot</title></circle></svg>`),
  ).toBe("right");
});
