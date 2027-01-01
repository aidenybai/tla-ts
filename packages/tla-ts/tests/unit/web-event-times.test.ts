import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const EVENT = '[type |-> "object", id |-> 1]';
const STATE = `[realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 2]]>>, objs |-> PackHeap(<<
  [slots |-> [iface |-> "Event"]],
  [slots |-> [time |-> 5, tenths |-> 0, profilers |-> <<>>, born |-> 0]]>>)]`;
const GIVEN = `<<[value |-> N("tick")], [name \\in {} |-> 0]>>`;

// https://w3c.github.io/hr-time/#dfn-coarsened-shared-current-time
it("moves the clock when a script makes an event", async () => {
  const first = `WebEventNew(${STATE}, ${EVENT}, ${GIVEN})`;
  const later = `WebEventNew(${first}.s, ${EVENT}, ${GIVEN})`;
  const printed = await print(
    [`NumLess(O(${first}.s, ${EVENT}).slots.time, O(${later}.s, ${EVENT}).slots.time)`],
    { isNative: false },
  );
  expect(printed).toEqual(["TRUE"]);
});
