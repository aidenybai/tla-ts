import { createElement, startTransition, useReducer } from "react";
import {
  log,
  unstable_clearLog,
  unstable_flushAllWithoutAsserting,
  unstable_flushNumberOfYields,
  unstable_hasPendingWork,
} from "scheduler";

export const createDriver = (host) => {
  const root = host.createRoot();
  let reads = [];
  let publications = [];
  let addId;

  const getValue = () => host.container.children[0]?.props.value ?? [];
  host.onPublish(() => publications.push(getValue()));

  const Reader = () => {
    const [value, dispatch] = useReducer((ids, id) => [...ids, id], []);
    addId = dispatch;
    reads.push(value);
    log("hook");
    return createElement("concurrent-value", { value });
  };
  const Parent = () => createElement(Reader);
  root.renderSync(createElement(Parent));
  host.flushMicrotasks();
  host.record("concurrent-mounted");

  return (step) => {
    reads = [];
    publications = [];
    unstable_clearLog();
    const before = getValue();
    const addIds = () => {
      for (const id of step.ids) addId(id);
    };
    if (step.op === "defer") startTransition(addIds);
    if (step.op === "sync") host.flushSync(addIds);
    host.flushMicrotasks();
    if (step.op === "slice") unstable_flushNumberOfYields(1);
    if (step.op === "drain") unstable_flushAllWithoutAsserting();
    host.record("concurrent-window", {
      data: JSON.stringify({
        op: step.op,
        before,
        after: getValue(),
        reads,
        publications,
        more: unstable_hasPendingWork(),
      }),
    });
  };
};
