import {
  createContext,
  createElement,
  startTransition,
  Suspense,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";
import {
  log,
  unstable_clearLog,
  unstable_flushAllWithoutAsserting,
  unstable_flushNumberOfYields,
} from "scheduler";
import { waitForImmediate } from "../host.mjs";

export const createDriver = (host) => {
  const root = host.createRoot();
  const DataContext = createContext(0);
  const listeners = new Set();
  const attached = new Set();
  let stepIndex = 0;
  let lastIdentity = 0;
  let version = 0;
  let setData;
  let blocker;

  const report = (op, data) =>
    host.record("reconciler", { step: stepIndex, op, data: JSON.stringify(data) });
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const getVersion = () => version;
  const attachItem = (identity) => {
    attached.add(identity);
    report("attach", identity);
    return () => {
      attached.delete(identity);
      report("detach", identity);
    };
  };

  const useReportedEffects = (node, deps) => {
    useLayoutEffect(() => {
      report("effect", { node, slot: 1, kind: "layout-setup" });
      return () => report("effect", { node, slot: 1, kind: "layout-clean" });
    }, deps);
    useEffect(() => {
      report("effect", { node, slot: 1, kind: "passive-setup" });
      return () => report("effect", { node, slot: 1, kind: "passive-clean" });
    }, deps);
  };
  const BranchChild = () => {
    useReportedEffects(6, []);
    return null;
  };
  const Branch = () => {
    useReportedEffects(5, []);
    return createElement(BranchChild);
  };
  const Item = (props) => {
    const [identity] = useState(() => {
      lastIdentity += 1;
      return lastIdentity;
    });
    useImperativeHandle(attachItem, () => identity, [identity]);
    const hasBranch = props.name === "a" && props.kind === "item";
    return createElement(
      "item",
      { name: props.name, kind: props.kind, identity },
      hasBranch ? createElement(Branch) : null,
    );
  };
  const Replacement = (props) => createElement(Item, props);
  const Reader = (props) => {
    const value = useContext(DataContext);
    const snapshot = useSyncExternalStore(subscribe, getVersion);
    if (props.node === 3) log("reader");
    report("read", { node: props.node, value, snapshot });
    useReportedEffects(props.node, [value]);
    return [createElement("reader", { key: "read", value, snapshot }), props.children];
  };
  const Content = (props) => {
    const data = props.data;
    if (data.isBlocked && blocker !== undefined) {
      report("suspend", data.id);
      throw blocker.promise;
    }
    return createElement(
      DataContext,
      { value: data.context },
      createElement("summary", { ids: data.ids, value: data.context }),
      createElement(
        "group",
        null,
        data.children.map(([name, kind]) =>
          createElement(kind === "item" ? Item : Replacement, { key: name, name, kind }),
        ),
      ),
      createElement(Reader, { node: 3 }, createElement(Reader, { node: 4 })),
    );
  };
  const App = (props) => {
    const [data, setState] = useState({ ...props.initial, ids: [props.initial.id] });
    setData = setState;
    return createElement(
      Suspense,
      { fallback: createElement("fallback") },
      createElement(Content, { data }),
    );
  };

  const getFrame = () => {
    if (host.container.children.length === 0) return null;
    const [summary, group, ...readers] = host.container.children;
    return {
      applied: summary.props.ids,
      context: summary.props.value,
      contextReads: readers.map((reader) => reader.props.value),
      storeReads: readers.map((reader) => reader.props.snapshot),
      children: group.children.map((item) => [
        [item.props.name, item.props.kind],
        item.props.identity,
      ]),
    };
  };
  const getView = () => ({
    frame: getFrame(),
    attached: [...attached].sort((left, right) => left - right),
  });
  host.onPublish(() => report("publish", getView()));

  const addData = (step) => setData((data) => ({ ...step, ids: [...data.ids, step.id] }));
  const runs = {
    mount: (step) => root.renderSync(createElement(App, { initial: step })),
    defer: (step) => {
      if (step.isBlocked) blocker = Promise.withResolvers();
      startTransition(() => addData(step));
    },
    urgent: (step) =>
      host.flushSync(() => {
        if (step.isNotified) {
          version += 1;
          for (const listener of listeners) listener();
        }
        addData(step);
      }),
    slice: () => unstable_flushNumberOfYields(1),
    drain: unstable_flushAllWithoutAsserting,
    ping: () => {
      blocker.resolve();
      blocker = undefined;
      return waitForImmediate();
    },
  };
  return async (step) => {
    stepIndex += 1;
    unstable_clearLog();
    report("start", step.op);
    await runs[step.op](step);
    host.flushMicrotasks();
    report("end", getView());
  };
};
