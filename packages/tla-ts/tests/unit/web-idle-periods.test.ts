import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getState = (delays: string) =>
  `[realmId |-> 1, realms |-> <<[cell |-> 1, intrinsics |-> [WebAgent |-> 1]]>>, objs |-> PackHeap(<<[slots |-> [isClosed |-> FALSE, navigation |-> 0, delays |-> ${delays}, tasks |-> <<[at |-> 0, page |-> 1, task |-> [kind |-> "load"]], [at |-> 9, page |-> 1, task |-> [kind |-> "timer"]], [at |-> 0, page |-> 1, task |-> [kind |-> "idle"]]>>]]>>)]`;

// https://www.w3.org/TR/requestidlecallback/#start-an-idle-period-algorithm
it("ends an idle period for a load only once nothing holds the load", async () => {
  const printed = await print(
    ["{1}", "{}"].map((delays) => `Len(IdleRivals(${getState(delays)}))`),
    { isNative: false },
  );
  expect(printed).toEqual(["1", "2"]);
});
