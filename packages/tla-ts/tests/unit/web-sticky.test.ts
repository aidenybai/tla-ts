import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

interface Sticky {
  kind: "box" | "inline";
  start: number;
  height: number;
  styles: Readonly<Record<string, string>>;
}

const LIMIT = 10_000;

const AGENT = "[slots |-> [hasOverlays |-> FALSE, morphs |-> <<>>]]";

const getNode = (id: number) => `[type |-> "object", id |-> ${id}]`;

const getElement = (id: number, count: number) =>
  `[slots |-> [iface |-> "HTMLElement", ns |-> WebHtmlNamespace, local |-> N("div"), attrs |-> <<>>, parent |-> ${id === 1 ? "Null" : getNode(id - 1)}, children |-> <<${id === count ? "" : getNode(id + 1)}>>]]`;

const getValues = (styles: Readonly<Record<string, string>>) =>
  [
    ...Object.entries(styles).map((entry) => `(N("${entry[0]}") :> N("${entry[1]}"))`),
    'LayoutBare @@ (N("direction") :> N("ltr")) @@ (N("border-collapse") :> N("separate"))',
  ].join(" @@ ");

const getFrag = (box: Sticky, index: number) =>
  `[k |-> "${box.kind}", node |-> ${getNode(index + 2)}, x |-> 0, y |-> ${box.start}, w |-> 100, h |-> ${box.height}, clip |-> <<>>, border |-> LayoutFlush, padding |-> LayoutFlush, v |-> ${getValues(box.styles)}]`;

const getStarts = (
  boxes: readonly Sticky[],
  shown: readonly number[],
  content: number,
  padding: number,
) => {
  const scroller: Sticky = { kind: "box", start: 0, height: 0, styles: { display: "block" } };
  const elements = [scroller, ...boxes];
  const known = elements.map(
    (box, index) => `(LayoutTarget(${getNode(index + 1)}) :> [used |-> ${getValues(box.styles)}])`,
  );
  const objects = elements.map((_box, index) => getElement(index + 1, elements.length));
  return `LET g == [s |-> [realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> ${elements.length + 1}]]>>, objs |-> PackHeap(<<${[...objects, AGENT].join(", ")}>>)], mode |-> N("horizontal-tb"), cx |-> [known |-> ${known.join(" @@ ")}]]
      moved == LayoutStuck(g, <<${boxes.map(getFrag).join(", ")}>>, LAMBDA node : <<0, ${shown[0]}, 100, ${shown[1]}>>, <<0, 0, 100, ${content}>>, <<${padding}, ${padding}, ${padding}, ${padding}>>, <<FALSE, TRUE>>)
  IN [i \\in DOMAIN moved |-> moved[i].y]`;
};

const getSticky = (kind: Sticky["kind"], start: number, height: number, top: string): Sticky => ({
  kind,
  start,
  height,
  styles: { display: kind === "box" ? "block" : "inline", position: "sticky", top },
});

// https://drafts.csswg.org/css-position-3/#stickypos-insets
it("keeps a sticky box in the block around it, and at the end of its container's padding", async () => {
  const block: Sticky = { kind: "box", start: 100, height: 200, styles: { display: "block" } };
  const nested = [block, getSticky("inline", 150, 25, "0px"), getSticky("inline", 150, 25, "1px")];
  const tall = [getSticky("box", 10, 300, "0px")];
  expect(
    await print(
      [
        getStarts(nested, [180, 380], LIMIT, 0),
        getStarts(nested, [290, 490], LIMIT, 0),
        getStarts(tall, [390, 610], 610, 10),
        getStarts(tall, [390, 610], 610, 0),
      ],
      { isNative: false },
    ),
  ).toEqual(["<<100, 180, 244>>", "<<100, 275, 275>>", "<<300>>", "<<310>>"]);
});
