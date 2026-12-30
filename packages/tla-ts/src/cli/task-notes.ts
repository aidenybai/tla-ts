import { type CallLimitListener, MODULE_LOAD, type LeftTask, type TaskListener } from "../runtime";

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

export const createCallLimitNotes = (
  callNames: ReadonlyMap<string, string>,
  print: (note: string) => void,
): CallLimitListener => {
  const noted = new Set<string>();
  return (binding, limit) => {
    if (noted.has(binding)) return;
    noted.add(binding);
    print(
      `tla-ts keeps at most ${limit} ${limit === 1 ? "call" : "calls"} of ${callNames.get(binding) ?? binding} waiting for a timer or an immediate at once, so it doesn't check one more. -calls ${limit + 1} raises the limit`,
    );
  };
};
