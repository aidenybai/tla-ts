import { assign, createActor, setup } from "xstate";

interface Context {
  laps: number;
}

interface PlayerTypes {
  context: Context;
  events: { type: "POWER" | "NEXT" | "DEEP" | "SHALLOW" | "key.up" };
}

const TYPES: PlayerTypes = Object({});

const player = setup({
  types: TYPES,
  guards: { isLast: (state) => state.context.laps >= 3 },
}).createMachine({
  id: "player",
  initial: "on",
  context: { laps: 0 },
  states: {
    off: { on: { DEEP: "on.deep", SHALLOW: "on.shallow" } },
    on: {
      initial: "track",
      on: { POWER: "off", "key.*": { target: "on", reenter: true } },
      states: {
        shallow: { type: "history" },
        deep: { type: "history", history: "deep" },
        track: {
          initial: "intro",
          states: { intro: { on: { NEXT: "verse" } }, verse: { on: { NEXT: "#player.lap" } } },
        },
      },
    },
    lap: {
      always: [
        { guard: "isLast", target: "finished" },
        { target: "on", actions: assign({ laps: (state) => state.context.laps + 1 }) },
      ],
    },
    finished: {},
  },
});

const EVENTS = ["POWER", "NEXT", "DEEP", "SHALLOW", "key.up"] as const;
const VALUES = ["off", { on: { track: "intro" } }, { on: { track: "verse" } }, "finished"];

for (const value of VALUES) {
  const snapshot = player.resolveState({ value, context: { laps: 0 } });
  for (const type of EVENTS) snapshot.can({ type });
}

const actor = createActor(player).start();

let last = "intro";

const isPlaying = (part: "intro" | "verse") => actor.getSnapshot().matches({ on: { track: part } });

const rememberPart = () => {
  if (isPlaying("intro")) last = "intro";
  if (isPlaying("verse")) last = "verse";
};

let isResumeRight = true;

export const press = () => {
  actor.send({ type: "POWER" });
};

export const next = () => {
  actor.send({ type: "NEXT" });
  rememberPart();
};

export const restart = () => {
  actor.send({ type: "key.up" });
  rememberPart();
};

export const resume = () => {
  if (!actor.getSnapshot().matches("off")) return;
  actor.send({ type: "DEEP" });
  isResumeRight = isPlaying(last === "verse" ? "verse" : "intro");
};

export const resumeTrack = () => {
  if (!actor.getSnapshot().matches("off")) return;
  actor.send({ type: "SHALLOW" });
  isResumeRight = isPlaying("intro");
  rememberPart();
};

export const isPartResumed = () => isResumeRight;

export const isLapCounted = () => {
  const laps = actor.getSnapshot().context.laps;
  return laps >= 0 && laps <= 3;
};

export const isLapPassed = () => !actor.getSnapshot().matches("lap");

export const isEndEarned = () => {
  const snapshot = actor.getSnapshot();
  return !snapshot.matches("finished") || snapshot.context.laps === 3;
};
