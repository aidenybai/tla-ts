import {
  assign,
  cancel,
  createActor,
  createMachine,
  enqueueActions,
  fromCallback,
  fromObservable,
  fromPromise,
  fromTransition,
  getInitialSnapshot,
  raise,
  sendTo,
  setup,
  SimulatedClock,
  StateMachine,
  toObserver,
  waitFor,
  type AnyActorLogic,
  type AnyActorRef,
  type EventObject,
  type Observer,
} from "xstate";

type Row = readonly [run: () => unknown, expected: unknown];

const show = (value: unknown) => JSON.stringify(value) ?? "undefined";

const isRowKept = (row: Row) => {
  try {
    return show(row[0]()) === show(row[1]);
  } catch (error) {
    return error instanceof Error && error.message.split("\n")[0] === row[1];
  }
};

const listFailures = (logic: AnyActorLogic, ...events: readonly EventObject[]) => {
  const failures: string[] = [];
  const actor = createActor(logic);
  actor.subscribe({
    error: (error) => failures.push(error instanceof Error ? error.message.split("\n")[0] : ""),
  });
  actor.start();
  for (const event of events) actor.send(event);
  return [...failures, actor.getSnapshot().status];
};

const light = createMachine({
  id: "light",
  initial: "green",
  states: { green: { on: { TURN: "red" } }, red: { meta: { isLit: true }, on: { TURN: "green" } } },
});

const FAILURES: readonly Row[] = [
  [
    () =>
      listFailures(
        createMachine({
          on: {
            GO: {
              actions: () => {
                throw new Error("bad");
              },
            },
          },
        }),
        { type: "GO" },
      ),
    ["bad", "error"],
  ],
  [
    () =>
      listFailures(
        createMachine({
          on: {
            GO: {
              guard: () => {
                throw new Error("bad");
              },
              actions: [],
            },
          },
        }),
        { type: "GO" },
      ),
    ["Unable to evaluate guard in transition for event 'GO' in state node '(machine)':", "error"],
  ],
  [
    () =>
      listFailures(
        createMachine({ on: { GO: { actions: Reflect.apply(raise, undefined, ["END"]) } } }),
        { type: "GO" },
      ),
    ['Only event objects may be used with raise; use raise({ type: "END" }) instead', "error"],
  ],
  [
    () =>
      listFailures(
        fromObservable(() => ({
          subscribe: (listener: Observer<number> | ((value: number) => void)) => {
            toObserver(listener).error?.(new Error("bad"));
            return { unsubscribe: () => {} };
          },
        })),
      ),
    ["bad", "error"],
  ],
  [
    () =>
      listFailures(
        fromTransition(() => {
          throw new Error("bad");
        }, 0),
        { type: "GO" },
      ),
    ["bad", "error"],
  ],
  [
    () =>
      createMachine({ id: "door", initial: "shut", states: { shut: { on: { PUSH: "nope" } } } }),
    "Invalid transition definition for state node 'door.shut':",
  ],
  [
    () => createMachine({ id: "door", states: { shut: {} } }),
    'No initial state specified for compound state node "#door". Try adding { initial: "shut" } to the state config.',
  ],
  [
    () =>
      listFailures(
        createMachine({
          initial: "left",
          options: { maxIterations: 4 },
          states: { left: { always: "right" }, right: { always: "left" } },
        }),
      ).at(-1),
    "error",
  ],
];

const FAMILIES: readonly Row[] = [
  [
    () => {
      const region = {
        initial: "open",
        states: { open: { on: { END: "closed" } }, closed: { type: "final" } },
      } as const;
      const actor = createActor(
        createMachine({
          initial: "both",
          states: {
            both: {
              type: "parallel",
              onDone: "end",
              states: {
                left: region,
                right: {
                  ...region,
                  states: { open: { on: { STOP: "closed" } }, closed: { type: "final" } },
                },
              },
            },
            end: { type: "final" },
          },
          output: "over",
        }),
      ).start();
      actor.send({ type: "END" });
      const half = actor.getSnapshot().value;
      actor.send({ type: "STOP" });
      return [
        half,
        actor.getSnapshot().value,
        actor.getSnapshot().status,
        actor.getSnapshot().output,
      ];
    },
    [{ both: { left: "closed", right: "open" } }, "end", "done", "over"],
  ],
  [
    () => {
      const kinds: string[] = [];
      const actor = createActor(light, {
        inspect: (event) => void kinds.push(event.type.replace("@xstate.", "")),
      }).start();
      actor.send({ type: "TURN" });
      return kinds;
    },
    ["actor", "event", "snapshot", "event", "microstep", "snapshot"],
  ],
  [
    () => {
      const actor = createActor(
        createMachine({
          invoke: { src: fromTransition((count: number) => count, 7), systemId: "seven" },
        }),
      ).start();
      const child = actor.system.get("seven");
      actor.stop();
      return [child.getSnapshot().context, child.getSnapshot().status];
    },
    [7, "active"],
  ],
  [
    () => {
      const parent = setup({ actors: { light } }).createMachine({
        context: (scope) => ({ child: scope.spawn("light", { id: "child" }) }),
        on: { TURN: { actions: sendTo("child", { type: "TURN" }) } },
      });
      const first = createActor(parent).start();
      first.send({ type: "TURN" });
      const second = createActor(parent, {
        snapshot: JSON.parse(JSON.stringify(first.getPersistedSnapshot())),
      }).start();
      return second.getSnapshot().children.child?.getSnapshot().value;
    },
    "red",
  ],
  [
    () => {
      const lines: string[] = [];
      const child = fromCallback((scope) => {
        scope.receive((event) => void lines.push(event.type));
        return () => void lines.push("off");
      });
      const machine = createMachine({
        on: {
          GO: {
            actions: enqueueActions((queue) => {
              queue.enqueue.spawnChild(child, { id: "child" });
              queue.enqueue.sendTo("child", { type: "HI" });
              queue.enqueue(() => void lines.push("ran"));
              queue.enqueue.cancel("none");
            }),
          },
          END: {
            actions: enqueueActions((queue) => {
              queue.enqueue.stopChild("child");
              queue.enqueue.raise({ type: "LAST" });
            }),
          },
          LAST: { actions: [cancel("none"), () => void lines.push("last")] },
        },
      });
      const actor = createActor(machine).start();
      actor.send({ type: "GO" });
      actor.send({ type: "END" });
      return lines;
    },
    ["ran", "HI", "last", "off"],
  ],
  [
    () => {
      const machine = createMachine({
        id: "plan",
        version: "1",
        initial: "first",
        states: {
          first: {
            tags: "early",
            meta: { note: 1 },
            entry: "greet",
            on: { SKIP: { target: "second", guard: "isReady", description: "skip" } },
          },
          second: { type: "history" },
        },
      });
      const snapshot = getInitialSnapshot(machine);
      const definition = JSON.parse(JSON.stringify(machine.definition));
      return [
        definition.version,
        definition.states.first.entry.length,
        snapshot.getMeta(),
        JSON.parse(JSON.stringify(snapshot)).tags,
        machine.provide({ actions: { greet: () => {} } }) === machine,
      ];
    },
    ["1", 1, { "plan.first": { note: 1 } }, ["early"], false],
  ],
  [
    () => {
      const kit = setup({ guards: { isReady: () => true } }).extend({
        actions: { greet: () => {} },
      });
      return (
        kit.createMachine({ entry: "greet", on: { GO: { guard: "isReady" } } }) instanceof
        StateMachine
      );
    },
    true,
  ],
  [
    () => {
      const clock = new SimulatedClock();
      const rings: string[] = [];
      clock.setTimeout(() => void rings.push("late"), 20);
      const dropped = clock.setTimeout(() => void rings.push("dropped"), 5);
      clock.setTimeout(() => {
        rings.push("early");
        clock.setTimeout(() => void rings.push("next"), 5);
      }, 10);
      clock.clearTimeout(dropped);
      clock.set(30);
      clock.increment(5);
      return rings;
    },
    ["early", "late", "next"],
  ],
  [
    () => {
      const clock = new SimulatedClock();
      clock.set(3);
      clock.set(1);
      return clock.now();
    },
    "Unable to travel back in time",
  ],
];

const areRowsKept = [FAILURES, FAMILIES].every((table) => table.every(isRowKept));

const results: string[] = [];

const readMessage = async (promise: Promise<unknown>) => {
  try {
    await promise;
    results.push("none");
  } catch (error) {
    results.push(error instanceof Error ? error.message : "");
  }
};

const readResults = async () => {
  const machine = createMachine({
    initial: "asking",
    states: {
      asking: {
        invoke: { src: fromPromise(() => Promise.reject(new Error("no"))), onError: "refused" },
      },
      refused: { type: "final" },
    },
  });
  const refused = await waitFor(
    createActor(machine).start(),
    (snapshot) => snapshot.status === "done",
  );
  results.push(String(refused.value));
  const controller = new AbortController();
  const waiting = waitFor(createActor(light).start(), () => false, { signal: controller.signal });
  controller.abort(new Error("aborted"));
  await readMessage(waiting);
  const stopping = createActor(light).start();
  const ended = waitFor(stopping, () => false);
  stopping.stop();
  await readMessage(ended);
};
void readResults();

interface HomeTypes {
  context: { lamp: AnyActorRef; turns: number };
  events: { type: "TURN" };
}

const HOME: HomeTypes = Object({});

const home = setup({ types: HOME, actors: { light } }).createMachine({
  context: (scope) => ({
    lamp: scope.spawn("light", { id: "lamp", syncSnapshot: true }),
    turns: 0,
  }),
  on: {
    TURN: {
      guard: (state) => state.context.turns < 5,
      actions: [
        sendTo("lamp", { type: "TURN" }),
        assign({ turns: (state) => state.context.turns + 1 }),
      ],
    },
  },
});

light.resolveState({ value: "green" }).can({ type: "TURN" });
light.resolveState({ value: "red" }).can({ type: "TURN" });

const actor = createActor(home).start();
let selected = 0;
actor
  .select((snapshot) => snapshot.context.turns)
  .subscribe((turns) => {
    selected = turns;
  });

export const turn = () => {
  actor.send({ type: "TURN" });
};

export const isTableKept = () => areRowsKept;

export const isResultKept = () =>
  results.join() === "refused,aborted,Actor terminated without satisfying predicate";

export const isSelectionCurrent = () => selected === actor.getSnapshot().context.turns;

export const isLampTurned = () => {
  const context = actor.getSnapshot().context;
  return (context.lamp.getSnapshot().value === "red") === (context.turns % 2 === 1);
};

export const isTurnCounted = () => actor.getSnapshot().context.turns >= 0;

export const isLampWhole = () => {
  const lamp = actor.getSnapshot().children.lamp?.getSnapshot();
  return lamp !== undefined && lamp.matches("red") === "light.red" in lamp.getMeta();
};
