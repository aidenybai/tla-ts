import {
  assign,
  cancel,
  createActor,
  fromCallback,
  fromTransition,
  raise,
  sendTo,
  setup,
  spawnChild,
} from "xstate";

Math.random = () => 0.5;
Date.now = () => 0;

interface Context {
  baked: number;
  burnt: number;
}

type OvenEvent =
  | { type: "LOAD" }
  | { type: "TAKE" }
  | { type: "RUNG"; id: string }
  | { type: "ALARM" };

const counter = fromTransition(
  (count: number, event: { type: "ADD" }) => (event.type === "ADD" ? count + 1 : count),
  0,
);

const bell = fromCallback<{ type: "RING" }>((scope) => {
  scope.receive(() => scope.sendBack({ type: "RUNG", id: "bell" }));
});

interface OvenTypes {
  context: Context;
  events: OvenEvent;
}

const TYPES: OvenTypes = Object({});

const oven = setup({
  types: TYPES,
  actors: { counter, bell },
  delays: { bakeTime: 20 },
}).createMachine({
  id: "oven",
  initial: "empty",
  context: { baked: 0, burnt: 0 },
  entry: [spawnChild("counter", { id: "loads" }), spawnChild("bell", { id: "bell" })],
  states: {
    empty: { on: { LOAD: { target: "baking", actions: sendTo("loads", { type: "ADD" }) } } },
    baking: {
      after: { bakeTime: "ready" },
      on: { TAKE: "empty" },
    },
    ready: {
      entry: raise({ type: "ALARM" }, { id: "alarm", delay: 20 }),
      exit: cancel("alarm"),
      on: {
        TAKE: {
          target: "empty",
          actions: [
            assign({ baked: (state) => state.context.baked + 1 }),
            sendTo("bell", { type: "RING" }),
          ],
        },
        ALARM: { target: "empty", actions: assign({ burnt: (state) => state.context.burnt + 1 }) },
      },
    },
  },
});

let ring: (() => void) | undefined;
let left = 0;
const clock = {
  setTimeout: (callback: () => void, delay: number) => {
    ring = callback;
    left = delay;
    return 1;
  },
  clearTimeout: () => {
    ring = undefined;
    left = 0;
  },
};
const tick = () => {
  if (ring === undefined) return;
  left -= 10;
  if (left > 0) return;
  const callback = ring;
  ring = undefined;
  callback();
};

const WARM = [
  "LOAD",
  "TAKE",
  "LOAD",
  "",
  "",
  "TAKE",
  "LOAD",
  "",
  "",
  "",
  "",
  "TAKE",
  "LOAD",
  "LOAD",
  "",
  "",
  "LOAD",
  "TAKE",
] as const;
const warm = createActor(oven, { clock }).start();
for (const type of WARM) {
  if (type === "") tick();
  else warm.send({ type });
}
warm.stop();

const actor = createActor(oven, { clock }).start();

const readLoads = () => {
  const loads = actor.getSnapshot().children.loads?.getSnapshot();
  return loads !== undefined && "context" in loads ? Number(loads.context) : 0;
};
const readTotal = () => {
  const context = actor.getSnapshot().context;
  return context.baked + context.burnt;
};

export const load = () => {
  if (readLoads() < 3 && readTotal() < 3) actor.send({ type: "LOAD" });
};
export const take = () => {
  actor.send({ type: "TAKE" });
};
export const wait = () => {
  tick();
};
export const isEachLoafCounted = () => {
  const context = actor.getSnapshot().context;
  return readTotal() <= readLoads() && context.baked >= 0 && context.burnt >= 0;
};
export const isOvenKnown = () =>
  ["empty", "baking", "ready"].includes(String(actor.getSnapshot().value));
export const isAlarmCancelled = () => ring === undefined || actor.getSnapshot().value !== "empty";
