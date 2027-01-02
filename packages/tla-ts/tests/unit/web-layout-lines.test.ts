import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getItem = (kind: string, width: number, rest = "stay") =>
  `[k |-> "${kind}", w |-> ${width}, rest |-> "${rest}"]`;

const WIDTHS: readonly (readonly [readonly string[], string])[] = [
  [[getItem("text", 30), getItem("space", 5, "drop")], "30"],
  [[getItem("text", 30), getItem("space", 5, "drop"), getItem("close", 8)], "38"],
  [[getItem("text", 30), getItem("space", 5, "hang"), getItem("close", 8)], "43"],
  [
    [getItem("text", 30), getItem("space", 5, "drop"), getItem("close", 8), getItem("text", 20)],
    "63",
  ],
];

// https://drafts.csswg.org/css-text-4/#white-space-phase-2
it("drops the space at the end of a line that an inline box closes after", async () => {
  const printed = await print(
    WIDTHS.map((row) => `LayoutTight(<<${row[0].join(", ")}>>, FALSE)`),
    { isNative: false },
  );
  expect(printed).toEqual(WIDTHS.map((row) => row[1]));
});

const getStyle = (own: string, container: string) =>
  [
    ["position", "relative"],
    ["left", "10px"],
    ["right", "20px"],
    ["top", "auto"],
    ["bottom", "5px"],
    ["direction", own],
    ["-ahead", container],
  ]
    .map((entry) => `(N("${entry[0]}") :> N("${entry[1]}"))`)
    .join(" @@ ");

// https://drafts.csswg.org/css2/#relative-positioning
it("offsets a relatively positioned box by the direction of its container", async () => {
  const printed = await print(
    [getStyle("rtl", "ltr"), getStyle("ltr", "rtl")].map(
      (style) => `LayoutNudge(${style}, 6400, 6400)`,
    ),
    { isNative: false },
  );
  expect(printed).toEqual(["<<640, -320>>", "<<-1280, -320>>"]);
});

// https://drafts.csswg.org/css-text-4/#white-space-phase-1
it("collapses a space only into a collapsible one right before it", async () => {
  const items = [
    '[k |-> "space", isKept |-> FALSE]',
    '[k |-> "space", isKept |-> TRUE]',
    '[k |-> "text"]',
    '[k |-> "open"]',
    '[k |-> "break"]',
  ];
  expect(
    await print(
      items.map(
        (item) => `<<LayoutLetsCollapse(${item}, TRUE), LayoutLetsCollapse(${item}, FALSE)>>`,
      ),
      { isNative: false },
    ),
  ).toEqual([
    "<<TRUE, TRUE>>",
    "<<FALSE, FALSE>>",
    "<<FALSE, FALSE>>",
    "<<TRUE, FALSE>>",
    "<<TRUE, TRUE>>",
  ]);
});

// https://drafts.csswg.org/css-text-4/#white-space-phase-1
it("lets a line end after a collapsed space behind an inline or positioned box", async () => {
  const text = '[k |-> "text"]';
  const open = '[k |-> "open"]';
  const getLoose = (flow: string) => `[k |-> "loose", box |-> [flow |-> "${flow}"]]`;
  const rows = [
    { items: [], isHeld: false },
    { items: [open], isHeld: false },
    { items: [text], isHeld: false },
    { items: [text, open], isHeld: true },
    { items: [text, getLoose("positioned")], isHeld: true },
    { items: [text, getLoose("float")], isHeld: false },
  ];
  expect(
    await print(
      rows.map((row) => `LayoutHoldsEnd(<<${row.items.join(", ")}>>)`),
      { isNative: false },
    ),
  ).toEqual(rows.map((row) => (row.isHeld ? "TRUE" : "FALSE")));
});
