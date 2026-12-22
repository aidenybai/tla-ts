import { createElement, startTransition, useState } from "react";
import { DiscreteEventPriority } from "react-reconciler/constants.js";
import { log, unstable_clearLog, unstable_flushNumberOfYields } from "scheduler";

export const createDriver = (host) => {
  const root = host.createRoot();
  let setValue;
  let updateCount = 0;
  let transitionGroup;

  const recordUpdate = (name, label, fields) => {
    updateCount += 1;
    host.record(name, { id: updateCount, label, ...fields });
  };

  const Tail = () => null;
  const Queue = (props) => {
    const [value, setState] = useState("");
    setValue = setState;
    const adjustment = props.adjustment;
    if (
      adjustment === undefined ||
      value.includes(adjustment.id) ||
      (adjustment.unless !== undefined && value.includes(adjustment.unless))
    ) {
      log(value);
    } else {
      recordUpdate("queue-adjustment", adjustment.id);
      setState((previous) => previous + adjustment.id);
    }
    return createElement("queue-value", { value }, createElement(Tail));
  };
  const renderQueue = (adjustment) => root.render(createElement(Queue, { adjustment }));
  renderQueue();

  const runUpdate = (priority, update) => {
    if (priority === "transition") startTransition(update);
    else host.runWithPriority(DiscreteEventPriority, update);
  };
  const flushMicrotasks = () => {
    host.record("queue-run");
    host.flushMicrotasks();
  };
  const runs = {
    update: (step) => {
      if (step.priority === "transition") {
        if (
          transitionGroup !== undefined &&
          step.group !== undefined &&
          step.group !== transitionGroup
        ) {
          flushMicrotasks();
          host.record("queue-yield");
        }
        transitionGroup = step.group;
      }
      runUpdate(step.priority, () => {
        recordUpdate("queue-request", step.id, { priority: step.priority, kind: step.kind });
        setValue((previous) => (step.kind === "identity" ? previous : previous + step.id));
      });
    },
    adjust: (step) => runUpdate(step.priority, () => renderQueue(step)),
    "clear-adjustment": () => runUpdate("sync", () => renderQueue()),
    yield: () => {
      flushMicrotasks();
      unstable_clearLog();
      unstable_flushNumberOfYields(1);
      host.record("queue-yield");
    },
    drain: () => {
      host.record("queue-run");
      host.flushAll();
      unstable_clearLog();
      host.record("queue-drain", { value: host.container.children[0].props.value });
    },
  };
  return (step) => runs[step.op](step);
};
