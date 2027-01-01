import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const ABOUT = { "transform-style": "preserve-3d", transform: "rotateY(180deg)" };

const getNode = (index: number) => `[type |-> "object", id |-> ${index}]`;

const getStyles = (own: Record<string, string>) =>
  `${Object.entries(own)
    .map((entry) => `(N("${entry[0]}") :> N("${entry[1]}")) @@ `)
    .join("")}(N("display") :> N("block")) @@ LayoutBare`;

const getPage = (elements: readonly Record<string, string>[], result: string) => {
  const known = elements.map(
    (own, index) => `(LayoutTarget(${getNode(index + 1)}) :> [used |-> ${getStyles(own)}])`,
  );
  const objects = elements.map(
    (_own, index) =>
      `[slots |-> [iface |-> "HTMLElement", ns |-> WebHtmlNamespace, local |-> N("div"), attrs |-> <<>>, parent |-> ${index === 0 ? "Null" : getNode(index)}, next |-> Null, first |-> Null]]`,
  );
  return `LET s == [realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> ${elements.length + 1}]]>>, objs |-> PackHeap(<<${objects.join(", ")}, [slots |-> [hasOverlays |-> FALSE, morphs |-> <<>>]]>>)]
      got == [s |-> s, cx |-> [known |-> ${known.join(" @@ ")}]]
  IN ${result}`;
};

const getIsHidden = (elements: readonly Record<string, string>[]) =>
  getPage(
    elements,
    `ViewHidesOn(got, LayoutUps(s, ${getNode(elements.length)}), LAMBDA up : up = ${getNode(1)})`,
  );

// https://drafts.csswg.org/css-transforms-2/#3d-rendering-contexts
it("hides what is on a hidden back, but no plane of its own", async () => {
  const moved = { transform: "translateX(0px)" };
  expect(
    await print(
      [
        getIsHidden([ABOUT, {}]),
        getIsHidden([ABOUT, { "will-change": "transform" }]),
        getIsHidden([ABOUT, moved, {}]),
        getIsHidden([ABOUT, {}, moved]),
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "FALSE", "FALSE", "TRUE"]);
});

it("keeps the depth of an element across one without a box", async () => {
  const getDepth = (own: Record<string, string>) =>
    getPage(
      [own],
      `LayoutPassed(got, ${getNode(1)}, [m |-> [i \\in 1..16 |-> NumFromInt(i)], is2D |-> FALSE]).m[11] = NumFromInt(11)`,
    );
  expect(
    await print(
      [getDepth(ABOUT), getDepth({ display: "contents" }), getDepth({ transform: "none" })],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE"]);
});
