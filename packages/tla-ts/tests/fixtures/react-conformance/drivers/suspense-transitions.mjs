import {
  createElement,
  startTransition,
  Suspense,
  useActionState,
  useDeferredValue,
  useOptimistic,
  useState,
  useTransition,
} from "react";
import { unstable_advanceTime } from "scheduler";
import { waitForImmediate } from "../host.mjs";

export const createDriver = (host) => {
  const root = host.createRoot();
  const settled = new Set();
  const waits = {
    a: Promise.withResolvers(),
    b: Promise.withResolvers(),
    one: Promise.withResolvers(),
    two: Promise.withResolvers(),
  };
  let controls;
  let stepName;
  let lastIdentity = 0;

  const report = (op, payload) =>
    host.record("suspense", { step: stepName, op, payload: JSON.stringify(payload) });
  const getView = () =>
    host.container.children.map((child) => ({
      type: child.type,
      hidden: Boolean(child.hidden),
      ...child.props,
    }));
  host.onPublish(() => report("publish", getView()));

  const useIdentity = () => {
    const [identity] = useState(() => {
      lastIdentity += 1;
      return lastIdentity;
    });
    return identity;
  };
  const suspendUntil = (id) => {
    if (settled.has(id)) return;
    report("throw", id);
    throw waits[id].promise;
  };

  const Primary = (props) => {
    const identity = useIdentity();
    if (props.value > 0) {
      suspendUntil("a");
      suspendUntil("b");
    }
    return createElement("primary", { identity, ...props });
  };
  const App = (props) => {
    const [value, setValue] = useState(props.initial);
    const [pending, startPending] = useTransition();
    const [base, setBase] = useState(10);
    const [optimistic, addOptimistic] = useOptimistic(base, (sum, delta) => sum + delta);
    const deferred = useDeferredValue(value);
    const [result, dispatch, actionPending] = useActionState(async (previous, id) => {
      report("action", [previous, id]);
      await waits[id].promise;
      return previous + 1;
    }, 0);
    controls = { setValue, startPending, setBase, addOptimistic, dispatch };
    const values = { deferred, action: result };
    return createElement(Primary, {
      value: values[props.kind] ?? value,
      pending,
      input: props.kind === "deferred" ? value : 0,
      base,
      optimistic,
      actionPending,
    });
  };
  const PreviewApp = () => {
    const identity = useIdentity();
    const [value, setValue] = useState(0);
    const [input, setInput] = useState(0);
    const [pending, startPending] = useTransition();
    controls = { setValue, setInput, startPending };
    if (value > 0) suspendUntil(value === 1 ? "a" : "b");
    return createElement("primary", {
      identity,
      value,
      input,
      pending,
      base: 10,
      optimistic: 10,
      actionPending: false,
    });
  };

  const createTree = (kind, initial) =>
    createElement(
      Suspense,
      { fallback: createElement("fallback") },
      kind === "urgent-over-preview"
        ? createElement(PreviewApp)
        : createElement(App, { kind, initial }),
    );
  const reportStart = (start, run) => {
    const result = start(() => {
      report("callback", true);
      return run();
    });
    report("returned", result === undefined);
  };
  const setFirst = () => controls.setValue(1);
  const settleWait = (step) => {
    unstable_advanceTime(1000);
    settled.add(step.op);
    report("settle", step.op);
    waits[step.op].resolve();
    report("after-notify", getView());
    return waitForImmediate();
  };

  const runs = {
    mount: (step) => root.renderSync(createTree(step.kind, 0)),
    first: (step) => reportStart(startTransition, () => root.render(createTree(step.kind, 1))),
    urgent: () => host.flushSync(setFirst),
    deferred: () => host.flushSync(setFirst),
    transition: () => reportStart(controls.startPending, setFirst),
    preview: () =>
      host.flushSync(() => {
        controls.setInput(1);
        reportStart(controls.startPending, setFirst);
      }),
    interrupt: () =>
      host.flushSync(() => {
        controls.setInput(3);
        controls.setValue(3);
      }),
    optimistic: () =>
      reportStart(controls.startPending, () => {
        controls.addOptimistic(5);
        controls.setValue(1);
      }),
    rebase: () => host.flushSync(() => controls.setBase(20)),
    async: () => {
      reportStart(controls.startPending, () => {
        controls.setValue(1);
        return waits.one.promise;
      });
      reportStart(controls.startPending, () => waits.two.promise);
    },
    action: () =>
      reportStart(startTransition, () => {
        controls.dispatch("one");
        controls.dispatch("two");
      }),
    a: settleWait,
    b: settleWait,
    one: settleWait,
    two: settleWait,
  };
  return async (step) => {
    stepName = step.op;
    await runs[step.op](step);
    host.flushAll();
    report("view", getView());
  };
};
