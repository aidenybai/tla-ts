import { createElement, Fragment, startTransition, Suspense, useState } from "react";
import { ContinuousEventPriority, IdleEventPriority } from "react-reconciler/constants.js";
import {
  log,
  unstable_advanceTime,
  unstable_clearLog,
  unstable_flushAllWithoutAsserting,
  unstable_flushNumberOfYields,
  unstable_flushUntilNextPaint,
} from "scheduler";

export const createDriver = (host) => {
  const root = host.createRoot();
  const setValues = {};
  const listeners = new Set();
  const blocker = { then: (resolve) => listeners.add(resolve) };
  let isResolved = false;
  let stepIndex = 0;

  const report = (op, data) =>
    host.record("starvation", { step: stepIndex, op, data: JSON.stringify(data) });

  const Counter = (props) => {
    const [value, setValue] = useState(0);
    setValues[props.id] = setValue;
    log(props.id);
    if (props.id === "blocked" && value > 0 && !isResolved) throw blocker;
    return createElement(props.id, { value });
  };
  const App = (props) =>
    createElement(
      Fragment,
      null,
      createElement(Counter, { id: "urgent" }),
      createElement(Counter, { id: "deferred" }),
      props.hasBlocked &&
        createElement(
          Suspense,
          { fallback: createElement("fallback", { value: 0 }) },
          createElement(Counter, { id: "blocked" }),
        ),
    );

  const getView = () =>
    host.container.children.map((child) => [child.type, child.props.value, Boolean(child.hidden)]);
  host.onPublish(() => report("publish", getView()));

  const incrementUrgent = () => setValues.urgent((value) => value + 1);
  const runs = {
    mount: (step) => root.renderSync(createElement(App, { hasBlocked: step.kind === "blocked" })),
    offer: (step) => {
      if (step.kind === "idle")
        host.runWithPriority(IdleEventPriority, () => setValues.deferred(1));
      else startTransition(() => setValues[step.kind === "blocked" ? "blocked" : "deferred"](1));
    },
    advance: (step) => unstable_advanceTime(step.ms),
    boost: () => host.runWithPriority(ContinuousEventPriority, incrementUrgent),
    preempt: () => host.flushSync(incrementUrgent),
    resolve: () => {
      isResolved = true;
      for (const resolve of listeners) resolve();
    },
    slice: () => unstable_flushNumberOfYields(1),
    paint: unstable_flushUntilNextPaint,
    drain: unstable_flushAllWithoutAsserting,
  };
  return (step) => {
    stepIndex += 1;
    unstable_clearLog();
    report("start", step.op);
    runs[step.op](step);
    host.flushMicrotasks();
    report("view", { screen: getView(), renders: unstable_clearLog() });
  };
};
