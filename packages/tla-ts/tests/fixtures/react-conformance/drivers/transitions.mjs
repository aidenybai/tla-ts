import {
  Component,
  createElement,
  startTransition,
  useActionState,
  useDeferredValue,
  useOptimistic,
  useState,
  useTransition,
} from "react";
import { waitForImmediate } from "../host.mjs";

export const createDriver = (host) => {
  const root = host.createRoot({ onCaughtError: () => {} });
  const waits = new Map();
  let controls;
  let stepName;
  let firstStart;

  const report = (op, payload) =>
    host.record("transitions", { step: stepName, op, payload: JSON.stringify(payload) });
  const waitFor = (id) => {
    const wait = Promise.withResolvers();
    waits.set(id, wait);
    return wait.promise;
  };

  const App = (props) => {
    const [value, setValue] = useState(0);
    const [base, setBase] = useState(10);
    const [optimistic, addOptimistic] = useOptimistic(base, (sum, delta) => sum + delta);
    const [input, setInput] = useState(1);
    const deferred = useDeferredValue(input, props.initialDeferred);
    const [pendingA, startA] = useTransition();
    const [pendingB, startB] = useTransition();
    const [state, dispatch, actionPending] = useActionState(async (previous, id) => {
      report("action", { previous, id });
      await waitFor(id);
      return previous * 10 + id;
    }, 0);
    firstStart ??= startA;
    controls = { setValue, setBase, addOptimistic, setInput, startA, startB, dispatch };
    return createElement("view", {
      value,
      base,
      optimistic,
      input,
      deferred,
      pendingA,
      pendingB,
      state,
      actionPending,
      stable: firstStart === startA,
    });
  };
  class Boundary extends Component {
    state = { hasFailed: false };
    static getDerivedStateFromError() {
      return { hasFailed: true };
    }
    render() {
      return this.state.hasFailed ? createElement("error") : this.props.children;
    }
  }

  const getView = () => {
    const view = host.container.children[0];
    if (view === undefined) return null;
    return view.type === "error" ? { error: true } : view.props;
  };
  host.onPublish(() => report("publish", getView()));

  const addValue = (delta) => controls.setValue((value) => value + delta);
  const settleWait = (id, settle) => {
    report("settle", id);
    settle(waits.get(id));
    return waitForImmediate();
  };
  const resolveWait = async (id) => {
    await settleWait(id, (wait) => wait.resolve());
    host.flushAll();
  };

  const runs = {
    mount: (step) => {
      const isDeferred = step.id === "deferred";
      const app = createElement(App, { initialDeferred: isDeferred ? 0 : undefined });
      root.renderSync(createElement(Boundary, null, app));
      if (!isDeferred) host.flushAll();
    },
    initial: () => {},
    drain: host.flushAll,
    global: () =>
      host.flushSync(() => {
        const result = startTransition(() => {
          report("callback", "global");
          addValue(10);
        });
        report("returned", { undefined: result === undefined });
        addValue(1);
      }),
    "start-await": () => {
      startTransition(async () => {
        report("callback", "async");
        await waitFor("scope");
        host.flushSync(() => {
          addValue(1);
          startTransition(() => addValue(10));
        });
      });
      host.flushAll();
    },
    "settle-scope": () => settleWait("scope", (wait) => wait.resolve()),
    "start-a": () => {
      controls.startA(() => waitFor("a"));
      host.flushAll();
    },
    "start-b": () => {
      controls.startB(() => waitFor("b"));
      host.flushAll();
    },
    "settle-a": () => resolveWait("a"),
    "settle-b": () => resolveWait("b"),
    optimistic: () => {
      controls.startA(() => {
        controls.addOptimistic(5);
        return waitFor("optimistic");
      });
      host.flushAll();
    },
    rebase: () => host.flushSync(() => controls.setBase(20)),
    "settle-optimistic": () => resolveWait("optimistic"),
    "urgent-one": () => host.flushSync(() => controls.setInput(2)),
    "urgent-two": () => host.flushSync(() => controls.setInput(3)),
    "deferred-three": () => {
      startTransition(() => controls.setInput(4));
      host.flushAll();
    },
    actions: () => {
      startTransition(() => {
        controls.dispatch(1);
        controls.dispatch(2);
      });
      host.flushAll();
    },
    "settle-first": () => resolveWait(1),
    "settle-second": () => resolveWait(2),
    "reject-first": async () => {
      await settleWait(1, (wait) => wait.reject(new Error("action failed")));
      host.flushAll();
    },
  };
  return async (step) => {
    stepName = step.op;
    await runs[step.op](step);
    report("view", getView());
  };
};
