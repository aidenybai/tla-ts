import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getEntry = (type: string) =>
  `[t |-> "${type}", isBare |-> FALSE, box |-> [k |-> "ruby", node |-> 1, v |-> Empty, kids |-> <<>>, flow |-> "flow", display |-> N("ruby-${type}")]]`;

const getCounts = (types: readonly string[]) =>
  `LET segments == RubySegments(<<${types.map(getEntry).join(", ")}>>, Empty)
IN [i \\in DOMAIN segments |-> <<Len(segments[i].bases), Len(segments[i].levels)>>] \\o <<>>`;

const HOST_FONT =
  '[faces |-> <<>>, size |-> 1024, advance |-> 512, exact |-> Absent, up |-> "none"]';

it("groups bases with the annotations after them, also where there is no base", async () => {
  expect(
    await print([getCounts(["text"]), getCounts(["base", "text", "base"])], { isNative: false }),
  ).toEqual(["<<<<0, 1>>>>", "<<<<1, 1>>, <<1, 0>>>>"]);
});

it("turns a block ruby in a line into a ruby", async () => {
  expect(await print(['CssLineOf(N("block ruby")) = N("ruby")'], { isNative: false })).toEqual([
    "TRUE",
  ]);
});

it("measures ideographs as one em and other letters as half of one", async () => {
  const printed = await print(
    ["<<97, 22269, 12354, 65393>>, 1, 5", "<<55360, 56320>>, 1, 3"].map(
      (run) => `FontRunWidth(${HOST_FONT}, ${run})`,
    ),
    { isNative: false },
  );
  expect(printed).toEqual(["3072", "1024"]);
});

it("makes a level as tall as all its annotations, the white space between them too", async () => {
  const getStyle = (size: number) =>
    `(${Object.entries({
      "font-size": `${size}px`,
      "font-family": "serif",
      "line-height": "normal",
      "white-space-collapse": "collapse",
      "writing-mode": "horizontal-tb",
      "ruby-position": "over",
      "ruby-merge": "separate",
      visibility: "visible",
    })
      .map((entry) => `(N("${entry[0]}") :> N("${entry[1]}"))`)
      .join(" @@ ")})`;
  const getText = (letters: string, size: number) =>
    `[k |-> "text", node |-> 1, v |-> ${getStyle(size)}, start |-> 1, units |-> N("${letters}")]`;
  const getPart = (display: string, letters: string, size: number) =>
    `RubyMade(N("${display}"), ${getStyle(size)}, <<${getText(letters, size)}>>)`;
  const getReach = (space: readonly string[]) =>
    `LET kids == <<${[getPart("ruby-base", "a", 16), getPart("ruby-text", "b", 8), ...space, getPart("ruby-text", "c", 8)].join(", ")}>>
         groups == RubyKids(kids, ${getStyle(16)})
     IN [i \\in DOMAIN groups |-> RubyStack(groups[i]).reach[1] \\div 64] \\o <<>>`;
  expect(await print([getReach([]), getReach([getText(" ", 16)])], { isNative: false })).toEqual([
    "<<23, 23>>",
    "<<31, 31>>",
  ]);
});

it("keeps the box of a base container that has no annotations", async () => {
  const getPart = (id: number, display: string, kids: string) =>
    `[k |-> "ruby", node |-> [type |-> "object", id |-> ${id}], v |-> LayoutBare, kids |-> <<${kids}>>, flow |-> "flow", display |-> N("${display}")]`;
  const container = getPart(5, "ruby-base-container", getPart(6, "ruby-base", ""));
  const printed = await print(
    [
      `LET kids == RubyKids(<<${container}>>, LayoutBare) IN <<Len(kids), kids[1].k, kids[1].node.id, kids[1].kids[1].node.id>>`,
    ],
    { isNative: false },
  );
  expect(printed).toEqual(['<<1, "inline", 5, 6>>']);
});
