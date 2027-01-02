import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getNode = (id: number) => `[type |-> "object", id |-> ${id}]`;
const BUTTONS = [2, 3, 4];

const getStops = (checked: number, start: string) => {
  const group = `[slots |-> [iface |-> "HTMLDivElement", ns |-> WebHtmlNamespace, local |-> N("div"), attrs |-> <<>>, parent |-> Null, next |-> Null, first |-> ${getNode(2)}]]`;
  const buttons = BUTTONS.map(
    (id) =>
      `[slots |-> [iface |-> "HTMLInputElement", ns |-> WebHtmlNamespace, local |-> N("input"), attrs |-> <<WebAttr(Null, Null, N("type"), N("radio")), WebAttr(Null, Null, N("name"), N("group"))>>, parent |-> ${getNode(1)}, next |-> ${id === 4 ? "Null" : getNode(id + 1)}, first |-> Null, isChecked |-> ${id === checked ? "TRUE" : "FALSE"}]]`,
  );
  return `LET s == [realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 5]]>>, objs |-> PackHeap(<<${[group, ...buttons].join(", ")}, [slots |-> [time |-> PosZero]]>>)]
      order == <<${BUTTONS.map(getNode).join(", ")}>>
      stops == SelectSeq(order, LAMBDA one : FocusIsStop(s, order, ${start}, one))
  IN [i \\in DOMAIN stops |-> stops[i].id]`;
};

// https://html.spec.whatwg.org/multipage/input.html#radio-button-group
it("stops once in a group of radio buttons, at the checked one or the first", async () => {
  expect(
    await print(
      [getStops(0, "Null"), getStops(3, "Null"), getStops(3, getNode(4)), getStops(0, getNode(4))],
      {
        isNative: false,
      },
    ),
  ).toEqual(["<<2>>", "<<3>>", "<<3>>", "<<>>"]);
});
