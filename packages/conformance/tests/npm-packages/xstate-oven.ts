import {
  assign,
  cancel,
  createActor,
  fromCallback,
  fromTransition,
  raise,
  sendParent,
  sendTo,
  setup,
  spawnChild,
  stopChild,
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

const bell = fromCallback<{ type: "RING" }>(({ sendBack, receive }) => {
  receive(() => sendBack({ type: "RUNG", id: "bell" }));
});

const oven = setup({
  types: { context: Object({}) as Context, events: Object({}) as OvenEvent },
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
            assign({ baked: ({ context }) => context.baked + 1 }),
            sendTo("bell", { type: "RING" }),
          ],
        },
        ALARM: { target: "empty", actions: assign({ burnt: ({ context }) => context.burnt + 1 }) },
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

const readLoads = () => Number(actor.getSnapshot().children.loads?.getSnapshot().context);
const readTotal = () => actor.getSnapshot().context.baked + actor.getSnapshot().context.burnt;

export const load = () => {
  if (readLoads() < 3 && readTotal() < 3) actor.send({ type: "LOAD" });
};
export const take = () => {
  actor.send({ type: "TAKE" });
};
export const wait = () => {
  tick();
};
export const isEachLoafCounted = () =>
  readTotal() <= readLoads() &&
  actor.getSnapshot().context.baked >= 0 &&
  actor.getSnapshot().context.burnt >= 0;
export const isOvenKnown = () =>
  ["empty", "baking", "ready"].includes(String(actor.getSnapshot().value));
export const isAlarmCancelled = () => ring === undefined || actor.getSnapshot().value !== "empty";
