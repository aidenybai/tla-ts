import * as actions from "xstate/actions";
import {
  __unsafe_getAllOwnEventDescriptors,
  Actor,
  assertEvent,
  assign,
  createActor,
  createEmptyActor,
  createMachine,
  forwardTo,
  fromCallback,
  fromEventObservable,
  fromObservable,
  fromPromise,
  fromTransition,
  getInitialMicrosteps,
  getInitialSnapshot,
  getMicrosteps,
  getNextSnapshot,
  getNextTransitions,
  getStateNodes,
  initialTransition,
  interpret,
  isMachineSnapshot,
  log,
  mapState,
  matchesState,
  pathToStateValue,
  sendParent,
  sendTo,
  setup,
  SimulatedClock,
  SpecialTargets,
  StateMachine,
  StateNode,
  stop,
  stopChild,
  spawnChild,
  toObserver,
  toPromise,
  transition,
  waitFor,
} from "xstate";
import * as actors from "xstate/actors";
import { devToolsAdapter, getGlobal, registerService } from "xstate/dev";
import {
  adjacencyMapToArray,
  createShortestPathsGen,
  createSimplePathsGen,
  createTestModel,
  getAdjacencyMap,
  getPathsFromEvents,
  getShortestPaths,
  getSimplePaths,
  joinPaths,
  serializeSnapshot,
  TestModel,
  toDirectedGraph,
  getStateNodes as listNodes,
} from "xstate/graph";
import * as guards from "xstate/guards";

Math.random = () => 0.5;
Date.now = () => 0;

type Row = readonly [run: () => unknown, expected: unknown];
type AsyncRow = readonly [run: () => Promise<unknown>, expected: unknown];

const show = (value: unknown) => JSON.stringify(value) ?? "undefined";

const isRowKept = (row: Row) => {
  try {
    return show(row[0]()) === show(row[1]);
  } catch (error) {
    return error instanceof Error && error.message.split("\n")[0] === row[1];
  }
};

const isAsyncRowKept = async (row: AsyncRow) => {
  try {
    return show(await row[0]()) === show(row[1]);
  } catch (error) {
    return error instanceof Error && error.message === row[1];
  }
};

const light = createMachine({
  id: "light",
  initial: "green",
  states: { green: { tags: ["go"], on: { TURN: "red" } }, red: { on: { TURN: "green" } } },
});

const getEvent = (): { type: "A" } | { type: "B" } => ({ type: "A" });

const PURE: readonly Row[] = [
  [() => getInitialSnapshot(light).value, "green"],
  [() => getNextSnapshot(light, getInitialSnapshot(light), { type: "TURN" }).value, "red"],
  [
    () => {
      const first = initialTransition(light)[0];
      return [first.value, transition(light, first, { type: "TURN" })[0].value];
    },
    ["green", "red"],
  ],
  [() => getMicrosteps(light, getInitialSnapshot(light), { type: "TURN" }).length, 1],
  [() => getInitialMicrosteps(light).length, 1],
  [() => getNextTransitions(getInitialSnapshot(light)).map((next) => next.eventType), ["TURN"]],
  [() => getStateNodes(light.root, "red").map((node) => node.key), ["light", "red"]],
  [() => __unsafe_getAllOwnEventDescriptors(getInitialSnapshot(light)), ["TURN"]],
  [() => [matchesState("a", { a: "b" }), matchesState({ a: "c" }, { a: "b" })], [true, false]],
  [() => pathToStateValue(["a", "b", "c"]), { a: { b: "c" } }],
  [() => SpecialTargets, { Parent: "#_parent", Internal: "#_internal" }],
  [() => [isMachineSnapshot(getInitialSnapshot(light)), isMachineSnapshot({})], [true, false]],
  [
    () =>
      mapState(getInitialSnapshot(light), { states: { green: { map: () => "walk" } } }).map(
        (entry) => entry.result,
      ),
    ["walk"],
  ],
  [() => assertEvent({ type: "A" }, "A"), undefined],
  [() => assertEvent(getEvent(), "B"), 'Expected event {"type":"A"} to have type matching "B"'],
  [() => [light instanceof StateMachine, light.root instanceof StateNode], [true, true]],
  [
    () =>
      [
        "assign",
        "cancel",
        "emit",
        "enqueueActions",
        "forwardTo",
        "log",
        "raise",
        "sendParent",
        "sendTo",
        "spawnChild",
        "stop",
        "stopChild",
      ].every((name) => name in actions),
    true,
  ],
  [
    () => [
      actors.fromPromise === fromPromise,
      actors.createEmptyActor === createEmptyActor,
      stop === stopChild,
    ],
    [true, true, true],
  ],
  [() => Object.keys(guards).sort(), ["and", "evaluateGuard", "not", "or", "stateIn"]],
  [
    () => [registerService(Object({})), devToolsAdapter(Object({})), getGlobal() === globalThis],
    [undefined, undefined, true],
  ],
];

const GRAPHS: readonly Row[] = [
  [
    () => getShortestPaths(light).map((path) => path.steps.map((step) => step.event.type).join()),
    ["xstate.init", "xstate.init,TURN"],
  ],
  [() => getSimplePaths(light).length, 2],
  [() => getPathsFromEvents(light, [{ type: "TURN" }]).map((path) => path.state.value), ["red"]],
  [
    () =>
      adjacencyMapToArray(getAdjacencyMap(light)).map((edge) => [
        edge.state.value,
        edge.event.type,
        edge.nextState.value,
      ]),
    [
      ["green", "TURN", "red"],
      ["red", "TURN", "green"],
    ],
  ],
  [
    () => {
      const graph = toDirectedGraph(light);
      return [graph.id, graph.children.length, graph.edges.length];
    },
    ["light", 2, 0],
  ],
  [() => listNodes(light).map((node) => node.key), ["green", "red"]],
  [
    () => [createShortestPathsGen()(light, {}).length, createSimplePathsGen()(light, {}).length],
    [2, 2],
  ],
  [
    () => {
      const path = getShortestPaths(light)[1];
      return joinPaths(path, path);
    },
    "Paths cannot be joined",
  ],
  [() => JSON.parse(serializeSnapshot(getInitialSnapshot(light))).value, "green"],
];

const list = <Value>(values: readonly Value[]) => ({
  subscribe: (observer: { next: (value: Value) => void; complete: () => void }) => {
    for (const value of values) observer.next(value);
    observer.complete();
    return { unsubscribe: () => {} };
  },
});

const ACTORS: readonly Row[] = [
  [
    () => {
      const actor = createActor(
        fromTransition(
          (count: number, event: { type: string }) => (event.type === "ADD" ? count + 1 : count),
          0,
        ),
      ).start();
      actor.send({ type: "ADD" });
      return [actor instanceof Actor, actor.getSnapshot().context];
    },
    [true, 1],
  ],
  [
    () => {
      const seen: unknown[] = [];
      const actor = createActor(fromObservable(() => list([1, 2])));
      actor.subscribe({
        next: (snapshot) => seen.push(snapshot.context),
        complete: () => seen.push("end"),
      });
      actor.start();
      return [seen, actor.getSnapshot().status];
    },
    [[null, 1, 2, 2, "end"], "done"],
  ],
  [
    () => {
      const seen: string[] = [];
      const ticks = fromEventObservable(() => list([{ type: "TICK" }]));
      createActor(
        createMachine({
          invoke: { src: ticks },
          on: { TICK: { actions: ({ event }) => void seen.push(event.type) } },
        }),
      ).start();
      return seen;
    },
    ["TICK"],
  ],
  [
    () => {
      const seen: string[] = [];
      const child = fromCallback(({ receive }) => {
        receive((event) => void seen.push(event.type));
        return () => void seen.push("stopped");
      });
      const actor = createActor(
        createMachine({
          invoke: { id: "child", src: child },
          on: { END: { actions: stopChild("child") }, "*": { actions: forwardTo("child") } },
        }),
      ).start();
      actor.send({ type: "ANY" });
      actor.send({ type: "END" });
      return seen;
    },
    ["ANY", "stopped"],
  ],
  [
    () => {
      const child = createMachine({
        entry: sendParent({ type: "HELLO" }),
        on: { DONE: { actions: sendParent({ type: "BYE" }) } },
      });
      const hear = assign<{ heard: string }, { type: string }, undefined, { type: string }, never>({
        heard: ({ context, event }) => `${context.heard}${event.type} `,
      });
      const parent = setup({
        types: { context: Object({}) as { heard: string } },
        actors: { child },
      }).createMachine({
        context: { heard: "" },
        entry: spawnChild("child", { id: "kid" }),
        on: { HELLO: { actions: [hear, sendTo("kid", { type: "DONE" })] }, BYE: { actions: hear } },
      });
      const actor = createActor(parent).start();
      return actor.getSnapshot().context.heard;
    },
    "HELLO BYE ",
  ],
  [
    () => {
      const lines: unknown[] = [];
      createActor(createMachine({ entry: log("hi", "label") }), {
        logger: (...args) => lines.push(args),
      }).start();
      return lines;
    },
    [["label", "hi"]],
  ],
  [
    () => {
      const actor = createEmptyActor();
      return actor.getSnapshot().status;
    },
    "active",
  ],
  [() => interpret(light).start().getSnapshot().hasTag("go"), true],
  [
    () => {
      const seen: unknown[] = [];
      toObserver((value) => seen.push(value)).next?.(1);
      return seen;
    },
    [1],
  ],
  [
    () => {
      const clock = new SimulatedClock();
      const actor = createActor(
        createMachine({ initial: "wait", states: { wait: { after: { 10: "done" } }, done: {} } }),
        { clock },
      ).start();
      clock.increment(9);
      const before = actor.getSnapshot().value;
      clock.increment(1);
      return [before, actor.getSnapshot().value, clock.now()];
    },
    ["wait", "done", 10],
  ],
  [
    () => {
      const first = createActor(light).start();
      first.send({ type: "TURN" });
      return createActor(light, { snapshot: first.getPersistedSnapshot() }).start().getSnapshot()
        .value;
    },
    "red",
  ],
];

const PROMISES: readonly AsyncRow[] = [
  [
    async () => {
      const seen: string[] = [];
      const model = createTestModel(light);
      for (const path of model.getShortestPaths()) {
        await path.test({
          states: { green: () => void seen.push("green"), red: () => void seen.push("red") },
          events: { TURN: () => void seen.push("TURN") },
        });
      }
      return [model instanceof TestModel, seen];
    },
    [true, ["green", "TURN", "red", "TURN", "green"]],
  ],
  [() => toPromise(createActor(fromPromise(async () => 4)).start()), 4],
  [
    async () =>
      (
        await waitFor(
          createActor(fromPromise(async () => 5)).start(),
          (snapshot) => snapshot.status === "done",
        )
      ).output,
    5,
  ],
  [() => toPromise(createActor(fromPromise(() => Promise.reject(new Error("no")))).start()), "no"],
];

const areRowsKept = [PURE, GRAPHS, ACTORS].every((table) => table.every(isRowKept));

let isRead = false;
let isPromiseKept = true;

export const readPromises = async () => {
  if (isRead) return;
  isRead = true;
  const kept: boolean[] = [];
  for (const row of PROMISES) kept.push(await isAsyncRowKept(row));
  isPromiseKept = kept.every(Boolean);
};

export const isTableKept = () => areRowsKept;

export const isResultKept = () => isPromiseKept;
