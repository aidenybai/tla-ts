import type { WaitingLimit, WaitingSearch } from "../check";
import { MODULE_LOAD, type LeftTask, type TaskListener } from "../runtime";

const LEFT_TASKS = {
  timer: "sets a timer",
  immediate: "calls setImmediate",
  message: "sends a message to a MessagePort",
  work: "starts work in node:zlib",
  waiters: "wakes a wait of Atomics.waitAsync",
} satisfies Record<LeftTask, string>;

export const createTaskNotes = (
  callNames: ReadonlyMap<string, string>,
  isStateless: boolean,
  print: (note: string) => void,
): TaskListener => {
  const noted = new Set<string>();
  return (binding, task, isInSearch) => {
    if (noted.has(binding) || (isStateless && !isInSearch && binding !== MODULE_LOAD)) return;
    noted.add(binding);
    print(
      `${callNames.get(binding) ?? binding} ${LEFT_TASKS[task]}. tla-ts runs the callback before the next action, so it doesn't check what happens when another action runs first`,
    );
  };
};

const listNames = (names: readonly string[]) => names.join(", ");

const getLimitText = (
  limit: WaitingLimit,
  getCallName: (binding: string) => string,
  getShownName: (name: string) => string,
) => {
  switch (limit.kind) {
    case "calls":
      return `It kept at most ${limit.most} ${limit.most === 1 ? "call" : "calls"} waiting at once, and left out more calls of ${listNames(limit.names.map(getCallName))}. -calls ${limit.most + 1} raises this limit.`;
    case "states":
      return `It stopped at its limit of ${limit.most} states.`;
    case "claims":
      return `It didn't check ${listNames(limit.names.map(getShownName))}.`;
    case "stop":
      return `It stopped early: ${limit.message}`;
  }
};

export const getWaitingNote = (
  waiting: WaitingSearch,
  isViolated: boolean,
  getCallName: (binding: string) => string,
  getShownName: (name: string) => string,
) =>
  [
    "A second search ran other actions while a timer or an immediate waited.",
    ...(isViolated
      ? ["It found the error above."]
      : [
          `It found no error in ${waiting.distinctStates} distinct states${waiting.limits.length === 0 ? "" : ", but it isn't complete"}.`,
          ...waiting.limits.map((limit) => getLimitText(limit, getCallName, getShownName)),
          "It assumes that the code that calls the module sets no timer with the same delay as one of the module's.",
        ]),
    "The counts, the coverage and the dump describe the first search only.",
  ].join(" ");
