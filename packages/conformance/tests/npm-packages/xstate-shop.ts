import {
  and,
  assign,
  createActor,
  emit,
  enqueueActions,
  not,
  or,
  raise,
  setup,
  stateIn,
} from "xstate";

interface Context {
  stock: number;
  sold: number;
  refused: number;
}

type ShopEvent = { type: "BUY" } | { type: "SELL" } | { type: "TURN" } | { type: "REFUSED" };

const EVENTS = ["BUY", "SELL", "REFUSED"] as const;

interface ShopTypes {
  context: Context;
  events: ShopEvent;
  emitted: { type: "sale"; sold: number };
}

const TYPES: ShopTypes = Object({});

const shop = setup({
  types: TYPES,
  guards: {
    isStocked: (state) => state.context.stock > 0,
    hasRoom: (state) => state.context.stock + state.context.sold < 3,
    isPatient: (state) => state.context.refused < 2,
  },
}).createMachine({
  id: "shop",
  type: "parallel",
  context: { stock: 0, sold: 0, refused: 0 },
  states: {
    door: {
      initial: "closed",
      states: { closed: { on: { TURN: "open" } }, open: { on: { TURN: "closed" } } },
    },
    till: {
      on: {
        BUY: { guard: "hasRoom", actions: assign({ stock: (state) => state.context.stock + 1 }) },
        SELL: [
          {
            guard: and(["isStocked", stateIn({ door: "open" })]),
            actions: [
              assign({
                stock: (state) => state.context.stock - 1,
                sold: (state) => state.context.sold + 1,
              }),
              emit((state) => ({ type: "sale", sold: state.context.sold })),
            ],
          },
          {
            guard: or([not("isStocked"), stateIn({ door: "closed" })]),
            actions: raise({ type: "REFUSED" }),
          },
        ],
        REFUSED: {
          actions: enqueueActions((queue) => {
            if (queue.check("isPatient"))
              queue.enqueue.assign({ refused: (state) => state.context.refused + 1 });
          }),
        },
      },
    },
  },
});

const warm = createActor(shop).start();
for (let round = 0; round < 10; round++) {
  for (const type of EVENTS) for (let count = 0; count < 4; count++) warm.send({ type });
  warm.send({ type: "TURN" });
}
warm.stop();

const actor = createActor(shop).start();
let emitted = 0;
actor.on("sale", (event) => {
  emitted = event.sold;
});

export const buy = () => {
  actor.send({ type: "BUY" });
};

export const sell = () => {
  actor.send({ type: "SELL" });
};

export const turn = () => {
  actor.send({ type: "TURN" });
};

export const isStockKept = () => {
  const context = actor.getSnapshot().context;
  return context.stock >= 0 && context.sold >= 0 && context.refused >= 0;
};

export const isSaleEmitted = () => emitted === actor.getSnapshot().context.sold;

export const isSaleAllowed = () => {
  const snapshot = actor.getSnapshot();
  return snapshot.can({ type: "BUY" }) === snapshot.context.stock + snapshot.context.sold < 3;
};

export const isDoorKnown = () => {
  const snapshot = actor.getSnapshot();
  return snapshot.matches({ door: "open" }) !== snapshot.matches({ door: "closed" });
};
