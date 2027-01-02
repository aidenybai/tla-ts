import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";
import { checkPage } from "./web-page-check";

// https://drafts.csswg.org/css-ui-4/#valdef-user-select-none
it("leaves out of a selection's text what can't be selected", async () => {
  expect(
    await checkPage(`<p id="nested">start <b style="user-select: none">of <i>a</i> text<br></b> end</p>
<p id="mixed" style="user-select: none"><i style="user-select: text">one</i> two <i style="user-select: text">three</i></p>
<p id="edited" contenteditable style="user-select: none">edited</p>
<script>
for (const [element, wanted] of [[nested, "start  end"], [mixed, "onethree"], [edited, "edited"]]) {
  getSelection().selectAllChildren(element);
  if (String(getSelection()) !== wanted) throw new Error("the text is " + getSelection());
}
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://drafts.csswg.org/css-writing-modes-4/#valdef-unicode-bidi-plaintext
it("moves to the side of a plaintext line that its text tells", async () => {
  expect(
    await checkPage(`<p id="left" dir="rtl" style="unicode-bidi: plaintext">abc def</p>
<p id="right" style="unicode-bidi: plaintext">&#x05D0;&#x05D1;&#x05D2;</p>
<script>
for (const [element, way, wanted] of [[left, "left", 0], [left, "right", 7], [right, "left", 3], [right, "right", 0]]) {
  getSelection().collapse(element.firstChild, 2);
  getSelection().modify("move", way, "lineboundary");
  if (getSelection().focusOffset !== wanted) throw new Error(way + " is at " + getSelection().focusOffset);
}
</script>`),
  ).toEqual([undefined, undefined]);
});

// https://github.com/web-platform-tests/wpt/blob/master/focus/iframe-focuses-parent-same-site.html
it("keeps a window behind the one that asks for its focus", async () => {
  expect(
    await checkPage(`<script>
window.onfocus = () => { throw new Error("the window came to the front"); };
const popup = window.open("");
popup.onfocus = () => new popup.Function("opener.focus()")();
</script>`),
  ).toEqual([undefined, undefined]);
});

const PRESS = `[button |-> 0, at |-> <<25, 25>>, time |-> 100, count |-> 1]`;

// https://github.com/web-platform-tests/wpt/blob/master/selection/drag-selection-extend-to-user-select-none.html
it("starts a selection anew after the pointer was dragged away", async () => {
  const places = ["25, 25", "75, 25"];
  const printed = await print(
    places.map((place) => `UserPressCount(UserPressLeft(${PRESS}, ${place}), 0, 25, 25, 200)`),
    { isNative: false },
  );
  expect(printed).toEqual(["2", "1"]);
});
