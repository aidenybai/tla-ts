import { expect, it } from "vite-plus/test";
import { RUN_EDITS } from "./web-edits";
import { checkPage } from "./web-page-check";

// https://w3c.github.io/editing/docs/execCommand/#inline-formatting-commands
it("makes text bold and plain again", async () => {
  expect(
    await checkPage(`<div id="host" contenteditable></div>
<script>${RUN_EDITS}
runEach([
  ["bold", "", "<p>[foo</p> <p>bar]</p>", "<p><b>foo</b></p> <p><b>bar</b></p>"],
  ["bold", "", "<span>[foo</span> <span>bar]</span>", "<b><span>foo</span> <span>bar</span></b>"],
  ["bold", "", "<b>foo</b>[bar]<b>baz</b>", "<b>foobarbaz</b>"],
  ["bold", "", '<b id="purple">bar [baz] qoz</b>', '<span id="purple"><b>bar </b>baz<b> qoz</b></span>'],
  ["bold", "", 'foo<span style="font-weight: 800">[bar]</span>baz', "foobarbaz"],
  ["underline", "", "<u>foo[b<i>ar]ba</i>z</u>", "<u>foo</u>b<i>ar<u>ba</u></i><u>z</u>"],
  ["superscript", "", "foo<sub>b[a]r</sub>baz", "foo<sub>b</sub><sup>a</sup><sub>r</sub>baz"],
]);
</script>`),
  ).toEqual([undefined, undefined]);
});

it("gives text a color, a font and a link and takes its format away", async () => {
  expect(
    await checkPage(`<div id="host" contenteditable></div>
<script>${RUN_EDITS}
runEach([
  ["foreColor", "0000ff", "foo[bar]baz", 'foo<font color="#0000ff">bar</font>baz'],
  ["fontName", "sans-serif", "foo<pre>b[a]r</pre>baz", 'foo<pre>b<font face="sans-serif">a</font>r</pre>baz'],
  ["fontSize", "+1", "foo[bar]baz", 'foo<font size="4">bar</font>baz'],
  ["createLink", "http://www.google.com/", "foo<a href=otherurl>[bar]</a>baz", 'foo<a href="http://www.google.com/">bar</a>baz'],
  ["unlink", "", '<a id="foo" href="http://www.google.com/">foo[bar]baz</a>', '<a id="foo">foobarbaz</a>'],
  ["removeFormat", "", '[foo<span style="font-weight: bold">b<i>ar</i></span>baz]', "foobarbaz"],
]);
</script>`),
  ).toEqual([undefined, undefined]);
});

it("tells the styles of a selection, and gives typed text what a command set before", async () => {
  expect(
    await checkPage(`<div id="host" contenteditable></div>
<script>${RUN_EDITS}
const seen = [];
host.addEventListener("input", (event) => seen.push(event.inputType + " " + event.data));
select("foo<b>ba[r</b>b]az");
expectSame("the state", document.queryCommandState("bold"), false);
expectSame("the mix", document.queryCommandIndeterm("bold"), true);
document.execCommand("styleWithCSS", false, "true");
document.execCommand("hiliteColor", false, "orange");
expectSame("the value", document.queryCommandValue("hiliteColor"), "rgb(255, 165, 0)");
expectSame("the size", document.queryCommandValue("fontSize"), "3");
document.execCommand("styleWithCSS", false, "false");
select("ab[]");
document.execCommand("italic");
expectSame("the state to come", document.queryCommandState("italic"), true);
document.execCommand("insertText", false, "c");
expectSame("the page", host.innerHTML, "ab<i>c</i>");
expectSame("the events", String(seen), "formatBackColor rgb(255, 165, 0),insertText c");
host.remove();
</script>`),
  ).toEqual([undefined, undefined]);
});
