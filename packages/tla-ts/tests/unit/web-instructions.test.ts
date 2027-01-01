import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const NODE = '[type |-> "object", id |-> 1]';
const STATE = `[realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 2]]>>, objs |-> PackHeap(<<
  [slots |-> [iface |-> "ProcessingInstruction", parent |-> Null, data |-> N("a='1'")]],
  [slots |-> [hasIterators |-> FALSE, hasObservers |-> FALSE, ranges |-> <<>>]]>>)]`;

// https://dom.spec.whatwg.org/#update-attributes-from-data
it("reads the attributes of an instruction again when a script sets its data to what it was", async () => {
  const named = `PiPut(${STATE}, ${NODE}, N("1b"), N("2"))`;
  const again = `WebSetData(${named}, ${NODE}, O(${named}, ${NODE}).slots.data)`;
  expect(
    await print(
      [
        `O(${named}, ${NODE}).slots.data = N("a=\\"1\\" 1b=\\"2\\"")`,
        `Len(PiMap(${named}, ${NODE}))`,
        `Len(PiMap(${again}, ${NODE}))`,
        `Len(PiMap(PiPut(${STATE}, ${NODE}, N("a"), N("2")), ${NODE}))`,
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "2", "0", "1"]);
});

// https://www.w3.org/TR/xml-stylesheet/#NT-PseudoAttValue
it("reads no attributes from data with a character that XML doesn't have", async () => {
  expect(
    await print(
      [`PiParse(N("a='") \\o <<0>> \\o N("'"), 1, <<>>)`, `Len(PiParse(N("a='b'"), 1, <<>>))`],
      { isNative: false },
    ),
  ).toEqual(["<<>>", "1"]);
});
