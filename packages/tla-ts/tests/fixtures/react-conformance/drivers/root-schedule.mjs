import { createElement, startTransition, useState } from "react";
import {
  ContinuousEventPriority,
  DefaultEventPriority,
  DiscreteEventPriority,
} from "react-reconciler/constants.js";
import {
  log,
  unstable_clearLog,
  unstable_flushNumberOfYields,
  unstable_hasPendingWork,
} from "scheduler";

export const createDriver = (host) => {
  const roots = {
    r1: host.createRoot(),
    r2: host.createRoot({ container: { children: [] } }),
  };
  const setTexts = {};
  let areRootsShown = false;

  const Value = (props) => {
    log(`${props.id}:${props.text}`);
    return createElement("schedule-value", props);
  };
  const Parent = (props) => {
    log(`${props.id}:parent`);
    return createElement(Value, props);
  };
  const Screen = (props) => {
    const [text, setText] = useState("");
    setTexts[props.id] = setText;
    return createElement(Parent, { id: props.id, text });
  };
  for (const [id, root] of Object.entries(roots)) root.render(createElement(Screen, { id }));

  const flushAll = () => {
    host.flushAll();
    unstable_clearLog();
  };
  const getRootFields = () => ({
    task1: roots.r1.fiberRoot.callbackNode !== null,
    task2: roots.r2.fiberRoot.callbackNode !== null,
    lanes1: roots.r1.fiberRoot.pendingLanes,
    lanes2: roots.r2.fiberRoot.pendingLanes,
  });
  const recordView = (step) =>
    host.record("schedule-view", {
      op: step.op,
      root: step.root ?? "r1",
      pending: Number(unstable_hasPendingWork()),
      log: unstable_clearLog().join("|"),
      ...(areRootsShown && getRootFields()),
    });

  const updates = {
    sync: (root) => host.runWithPriority(DiscreteEventPriority, () => setTexts[root](root)),
    blocking: (root) =>
      host.runWithPriority(ContinuousEventPriority, () => setTexts[root]("blocking")),
    default: (root) => host.runWithPriority(DefaultEventPriority, () => setTexts[root]("default")),
    concurrent: (root) => startTransition(() => setTexts[root](root)),
  };
  const runs = {
    drain: flushAll,
    update: (step) => {
      areRootsShown ||= step.lane === "blocking" || step.lane === "default";
      updates[step.lane](step.root);
    },
    microtask: (step) => {
      host.flushMicrotasks();
      recordView(step);
    },
    yield: (step) => {
      host.flushMicrotasks();
      unstable_clearLog();
      unstable_flushNumberOfYields(1);
      recordView(step);
    },
    resume: (step) => {
      unstable_flushNumberOfYields(1);
      recordView(step);
    },
    preempt: (step) => {
      host.runWithPriority(ContinuousEventPriority, () => setTexts.r1("preempt"));
      host.flushMicrotasks();
      recordView(step);
    },
  };
  return (step) => {
    if (setTexts.r1 === undefined && step.op !== "drain") flushAll();
    runs[step.op](step);
  };
};
