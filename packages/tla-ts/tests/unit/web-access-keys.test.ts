import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getNode = (id: number) => `[type |-> "object", id |-> ${id}]`;
const getSlots = (slots: string) => `[slots |-> [next |-> Null, ${slots}]]`;
const STATE = `[realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 5]]>>, objs |-> PackHeap(<<${[
  getSlots(`iface |-> "Document", parent |-> Null, first |-> ${getNode(2)}`),
  getSlots(
    `iface |-> "HTMLDivElement", parent |-> ${getNode(1)}, first |-> Null, shadow |-> ${getNode(3)}, attrs |-> <<>>`,
  ),
  getSlots(
    `iface |-> "ShadowRoot", parent |-> Null, first |-> ${getNode(4)}, host |-> ${getNode(2)}`,
  ),
  getSlots(
    `iface |-> "HTMLButtonElement", parent |-> ${getNode(3)}, first |-> Null, attrs |-> <<[ns |-> Null, local |-> N("accesskey"), name |-> N("accesskey"), value |-> N("g")]>>`,
  ),
  "[slots |-> [hasShadows |-> TRUE]]",
].join(", ")}>>)]`;

// https://html.spec.whatwg.org/multipage/interaction.html#the-accesskey-attribute
it("finds the element of an access key in a shadow tree", async () => {
  const printed = await print([`KeyAccessed(${STATE}, ${getNode(1)}, N("g"))`], {
    isNative: false,
  });
  expect(printed).toEqual([getNode(4)]);
});
