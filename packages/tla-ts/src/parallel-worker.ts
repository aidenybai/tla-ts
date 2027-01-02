import { evaluateStartupDefinitions } from "./evaluate";
import type { Natives } from "./js-tla-native";
import type { StartMessage } from "./parallel";
import { type CoordinatorMessage, type LevelReport, searchLevels } from "./parallel-levels";
import { createCheckEnvironment, createSearch } from "./search";
import { createStateDecoder } from "./transfer";
import { createCanonicalizer } from "./values";
import { getParentPort, type Port } from "./worker";

const ABORT: LevelReport = { type: "abort" };

const runWorker = (
  start: StartMessage,
  parent: Port<CoordinatorMessage | StartMessage>,
  natives: Natives | undefined,
) => {
  const modules = new Map(start.modules);
  const loadModule = (name: string) => modules.get(name);
  const classes = new Map(start.classes);
  const created = createCheckEnvironment(
    start.config,
    {
      ...start,
      loadModule,
      loadClass: (name) => classes.get(name),
      natives,
      isStringOrderFrozen: true,
    },
    () => {},
  );
  const specification = created.specification;
  const environment = specification.environment;
  evaluateStartupDefinitions(specification.startupModules, environment);
  const decode = createStateDecoder(environment.variables.length);
  const levels = searchLevels({
    search: createSearch(start.config, environment, created, undefined, []),
    environment,
    isDeadlockChecked: start.config.checkDeadlock,
    shared: start.shared,
    start: {
      frontier: decode(start.frontier).map(createCanonicalizer()),
      nextFrontier: decode(start.nextFrontier).map(createCanonicalizer()),
      handled: start.handled,
      added: start.added,
      isInserted: start.isInserted,
    },
    report: (message) =>
      message.type === "level"
        ? parent.postMessage(message, [message.fingerprints.buffer])
        : parent.postMessage(message.type === "hand-back" ? ABORT : message),
  });
  parent.addEventListener("message", (event) => {
    if (event.data.type !== "start") levels.receive(event.data);
  });
};

void getParentPort<CoordinatorMessage | StartMessage>().then((parent) => {
  const onStart = (event: { data: CoordinatorMessage | StartMessage }) => {
    const message = event.data;
    if (message.type !== "start") return;
    parent.removeEventListener?.("message", onStart);
    const start = (natives: Natives | undefined) => {
      try {
        runWorker(message, parent, natives);
      } catch {
        // HACK: the main thread runs the search again after an abort and reports the error itself
        parent.postMessage(ABORT);
      }
    };
    if (!message.hasNatives) return start(undefined);
    void import("./js-tla-native").then((module) => start(module.natives));
  };
  parent.addEventListener("message", onStart);
  parent.start?.();
});
