import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getNode = (id: number) => `[type |-> "object", id |-> ${id}]`;

const FORM = getNode(3);
const FIELD = getNode(4);

const getObject = (slots: string) => `[slots |-> ${slots}]`;
const STATE = `[realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 5]]>>, objs |-> PackHeap(<<${[
  getObject("[parent |-> Null]"),
  getObject(`[parent |-> ${getNode(1)}]`),
  getObject(`[parent |-> ${getNode(1)}, parserFields |-> <<${FIELD}>>]`),
  getObject(`[parent |-> ${getNode(2)}, parserForm |-> ${FORM}]`),
  getObject("[layouts |-> <<>>, styled |-> {}, laids |-> <<>>]"),
].join(", ")}>>)]`;

const getKept = (nodes: readonly number[], options: { isMove: boolean }) => {
  const list = nodes.map(getNode).join(", ");
  return `"parserForm" \\in DOMAIN O(WebDissociate(${STATE}, <<${list}>>, ${options.isMove ? `{${list}}` : "{}"}), ${FIELD}).slots`;
};

// https://html.spec.whatwg.org/multipage/infrastructure.html#html-moving-steps
it("keeps the form that the parser gave a moved field only when both move", async () => {
  const printed = await print(
    [
      getKept([2, 4], { isMove: true }),
      getKept([3], { isMove: true }),
      getKept([1, 2, 4, 3], { isMove: true }),
      getKept([2, 4], { isMove: false }),
    ],
    { isNative: true },
  );
  expect(printed).toEqual(["FALSE", "FALSE", "TRUE", "TRUE"]);
});
