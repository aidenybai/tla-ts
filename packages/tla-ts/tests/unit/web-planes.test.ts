import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getNode = (index: number) => `[type |-> "object", id |-> ${index}]`;

const getStyles = (own: Record<string, string>) =>
  `${Object.entries(own)
    .map((entry) => `(N("${entry[0]}") :> N("${entry[1]}")) @@ `)
    .join("")}(N("display") :> N("block")) @@ LayoutBare`;

const ABOUT = { "transform-style": "preserve-3d", transform: "rotateY(180deg)" };

const getIsAway = (elements: readonly Record<string, string>[]) => {
  const known = elements.map(
    (own, index) => `(LayoutTarget(${getNode(index + 1)}) :> [used |-> ${getStyles(own)}])`,
  );
  const objects = elements.map(
    (_own, index) =>
      `[slots |-> [iface |-> "HTMLElement", ns |-> WebHtmlNamespace, local |-> N("div"), attrs |-> <<>>, parent |-> ${index === 0 ? "Null" : getNode(index)}, next |-> Null, first |-> Null]]`,
  );
  const frags = elements.flatMap((own, index) =>
    own.display === "contents"
      ? []
      : `[k |-> "box", node |-> ${getNode(index + 1)}, x |-> 0, y |-> 0, w |-> 640, h |-> 640, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>]`,
  );
  return `LET s == [realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> ${elements.length + 1}]]>>, objs |-> PackHeap(<<${objects.join(", ")}, [slots |-> [hasOverlays |-> FALSE, morphs |-> <<>>]]>>)]
      cx == [known |-> ${known.join(" @@ ")}]
  IN ViewIsAway([s |-> s, cx |-> cx, turners |-> LayoutTurners(s, cx), frags |-> <<${frags.join(", ")}>>], ${getNode(elements.length)})`;
};

// https://drafts.csswg.org/css-transforms-2/#3d-rendering-contexts
it("hides what is on a hidden back, but no plane of its own", async () => {
  const hidden = { ...ABOUT, "backface-visibility": "hidden" };
  expect(
    await print(
      [
        getIsAway([hidden, {}]),
        getIsAway([hidden, { "will-change": "transform" }]),
        getIsAway([hidden, { transform: "translateX(0px)" }, {}]),
        getIsAway([hidden, {}, { transform: "translateX(0px)" }]),
      ],
      false,
    ),
  ).toEqual(["TRUE", "FALSE", "FALSE", "TRUE"]);
});

it("keeps the depth of an element across one without a box", async () => {
  const back = { transform: "rotateY(180deg)", "backface-visibility": "hidden" };
  const contents = { display: "contents" };
  expect(
    await print(
      [
        getIsAway([ABOUT, back]),
        getIsAway([ABOUT, contents, back]),
        getIsAway([{ transform: "rotateY(180deg)" }, contents, back]),
      ],
      false,
    ),
  ).toEqual(["FALSE", "FALSE", "TRUE"]);
});
