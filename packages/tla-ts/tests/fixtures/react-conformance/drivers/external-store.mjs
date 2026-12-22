import { createElement, startTransition, useLayoutEffect, useSyncExternalStore } from "react";
import { log, unstable_clearLog, unstable_flushNumberOfYields } from "scheduler";

const READERS = [0, 1];
const SUBSCRIPTIONS = [0, 1];

export const createDriver = (host) => {
  const root = host.createRoot();
  const listeners = new Set();
  let version = 0;
  let revision = 0;
  let subscription = 0;
  let isWriteDue = false;
  let isSliced = false;
  let stepName;

  const report = (op, payload) =>
    host.record("external-store", { step: stepName, op, payload: JSON.stringify(payload) });

  const getVersion = () => version;
  const subscribes = SUBSCRIPTIONS.map((key) =>
    READERS.map((reader) => (callback) => {
      const listener = { key, reader, callback };
      listeners.add(listener);
      report("subscribe", { key, reader });
      return () => {
        listeners.delete(listener);
        report("unsubscribe", { key, reader });
      };
    }),
  );

  const notifyListeners = () => {
    for (const listener of listeners) {
      report("notify", { reader: listener.reader, key: listener.key, version });
      listener.callback();
    }
  };
  const writeVersion = () => {
    version += 1;
    report("write", { version, notify: 1 });
    notifyListeners();
  };

  const Reader = (props) => {
    const value = useSyncExternalStore(subscribes[props.subscription][props.reader], getVersion);
    log(props.reader);
    report("read", { reader: props.reader, value, version, revision: props.revision });
    return createElement("store-value", { value, revision: props.revision });
  };
  const App = () => {
    useLayoutEffect(() => {
      if (!isWriteDue) return;
      isWriteDue = false;
      writeVersion();
    }, []);
    return READERS.map((reader) =>
      createElement(Reader, { key: reader, reader, subscription, revision }),
    );
  };
  host.onPublish(() =>
    report("publish", {
      values: JSON.stringify(host.container.children.map((child) => child.props.value)),
      version,
    }),
  );

  const renderApp = () => root.render(createElement(App));
  const flushAll = () => {
    host.flushAll();
    unstable_clearLog();
  };
  const runs = {
    mount: () => {
      renderApp();
      flushAll();
    },
    "mount-gap": () => {
      isWriteDue = true;
      renderApp();
      flushAll();
    },
    replace: () => {
      subscription += 1;
      renderApp();
      flushAll();
    },
    unmount: () => {
      root.render(null);
      flushAll();
    },
    notify: () => {
      report("write", { version, notify: 1 });
      notifyListeners();
      flushAll();
    },
    bump: () => {
      writeVersion();
      if (!isSliced) flushAll();
    },
    silent: () => {
      version += 1;
      report("write", { version, notify: 0 });
    },
    flush: () => {
      flushAll();
      isSliced = false;
    },
    slice: () => {
      revision += 1;
      startTransition(renderApp);
      host.flushMicrotasks();
      unstable_flushNumberOfYields(1);
      unstable_clearLog();
      isSliced = true;
    },
  };
  return (step) => {
    stepName = step.op;
    runs[step.op]();
  };
};
