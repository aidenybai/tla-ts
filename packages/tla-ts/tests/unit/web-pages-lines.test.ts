import { expect, it } from "vite-plus/test";
import { RUN_EDITS } from "./web-edits";
import { checkPage } from "./web-page-check";

const PAGE = `<div id="host" contenteditable></div>
<script>${RUN_EDITS}
document.execCommand("defaultParagraphSeparator", false, "p");`;

// https://w3c.github.io/editing/docs/execCommand/#toggling-lists
it("makes lists of lines and lines of lists", async () => {
  expect(
    await checkPage(`${PAGE}
runEach([
  ["insertOrderedList", "", "<ul><li>foo<li>[bar<li>baz]</ul>", "<ul><li>foo</li></ul><ol><li>bar</li><li>baz</li></ol>"],
  ["insertOrderedList", "", "[foo<ul><li>bar]</ul><ol><li>baz</ol>quz", "<ol><li>foo</li><li>bar</li><li>baz</li></ol>quz"],
  ["insertOrderedList", "", "<p>[foo<blockquote>bar]</blockquote><p>baz", "<ol><li>foo</li><ol><li>bar</li></ol></ol><p>baz</p>"],
  ["insertUnorderedList", "", "<ul><li>[foo<ul><li>bar]</ul><li>baz</ul>", "<p>foo</p><ul><li>bar</li><li>baz</li></ul>"],
]);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://w3c.github.io/editing/docs/execCommand/#the-indent-command
it("moves lines in and out and aligns them", async () => {
  expect(
    await checkPage(`${PAGE}
runEach([
  ["indent", "", "foo[bar]<br>baz<p>extra", "<blockquote>foobar</blockquote>baz<p>extra</p>"],
  ["indent", "", "<ol><li>foo<ol><li>b[a]r</ol><li>baz</ol>", "<ol><li>foo</li><ol><ol><li>bar</li></ol></ol><li>baz</li></ol>"],
  ["outdent", "", "<blockquote><p>foo[bar]</p><p>baz</p></blockquote><p>extra", "<p>foobar</p><blockquote><p>baz</p></blockquote><p>extra</p>"],
  ["outdent", "", "<ol><li>foo<br>[bar]<li>baz</ol>", "<p>foo<br>bar</p><ol><li>baz</li></ol>"],
  ["justifyCenter", "", "<div align=right><p>[foo<p>bar]</div><p>extra", '<div style="text-align: center;"><p>foo</p><p>bar</p></div><p>extra</p>'],
  ["justifyCenter", "", "[foo]<div align=center>bar</div><p>extra", '<div align="center">foo<br>bar</div><p>extra</p>'],
]);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://w3c.github.io/editing/docs/execCommand/#the-formatblock-command
it("changes what lines are, and puts markup, an image and a rule between them", async () => {
  expect(
    await checkPage(`${PAGE}
select("<h1>foo<br>[bar]</h1>");
expectSame("the block", document.queryCommandValue("formatBlock"), "h1");
runEach([
  ["formatBlock", "<p>", "<h1>foo<br>[bar]</h1>", "<h1>foo</h1><p>bar</p>"],
  ["formatBlock", "<h1>", "<pre>[foo<br>bar]</pre>", "<h1>foo<br>bar</h1>"],
  ["insertHTML", "<p>abc", "<p>foo[bar]baz", "<p>foo</p><p>abc</p><p>baz</p>"],
  ["insertHTML", "ab<b>c</b>d", "foo[]bar", "fooab<b>c</b>dbar"],
  ["insertHorizontalRule", "", "<p>foo[bar]baz</p>", "<p>foo</p><hr><p>baz</p>"],
  ["insertImage", "data:,", "foo[bar]baz", 'foo<img src="data:,">baz'],
]);
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://w3c.github.io/editing/docs/execCommand/#canonicalize-whitespace
it("keeps a space that a line break brings to the start of a line", async () => {
  expect(
    await checkPage(`${PAGE}
runEach([["insertLineBreak", "", "foo[] bar", "foo<br>&nbsp;bar"]]);
</script>`),
  ).toEqual([undefined, undefined]);
});
