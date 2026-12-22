import { createContext, createElement, memo, startTransition, useContext, useState } from "react";
import {
  log,
  unstable_clearLog,
  unstable_flushAllWithoutAsserting,
  unstable_flushNumberOfYields,
  unstable_hasPendingWork,
} from "scheduler";

export const createDriver = (host) => {
  const root = host.createRoot();
  const OuterContext = createContext(0);
  const OtherContext = createContext(0);
  const setVersions = {};
  let stepIndex = 0;

  const report = (op, data) =>
    host.record("context-propagation", { step: stepIndex, op, data: JSON.stringify(data) });

  const Reader = memo((props) => {
    const version = useContext(OuterContext);
    report("read", { id: props.id, version });
    log(props.id);
    return createElement("context-reader", { version });
  });
  const Provider = (props) => {
    const [version, setVersion] = useState(0);
    setVersions[props.id] = setVersion;
    return createElement(
      props.context,
      { value: version },
      createElement("context-provider", { version }),
      props.children,
    );
  };
  const createTree = (isShadowed) =>
    createElement(
      Provider,
      { id: 1, context: OuterContext },
      createElement(Reader, { id: 1 }),
      createElement(Reader, { id: 2 }),
      createElement(
        Provider,
        { id: 2, context: isShadowed ? OuterContext : OtherContext },
        createElement(Reader, { id: 3 }),
        createElement(Reader, { id: 4 }),
      ),
    );

  const getVersions = (type) =>
    host.container.children
      .filter((child) => child.type === type)
      .map((child) => child.props.version);
  const getView = () => ({
    providers: getVersions("context-provider"),
    readings: getVersions("context-reader"),
  });
  host.onPublish(() => report("publish", getView()));

  return (step) => {
    stepIndex += 1;
    unstable_clearLog();
    report("start", step.op);
    const setVersion = () => setVersions[step.provider](step.version);
    if (step.op === "mount") root.renderSync(createTree(step.topology === "shadow"));
    if (step.op === "defer") startTransition(setVersion);
    if (step.op === "sync") host.flushSync(setVersion);
    host.flushMicrotasks();
    if (step.op === "slice") unstable_flushNumberOfYields(1);
    if (step.op === "drain") unstable_flushAllWithoutAsserting();
    host.flushMicrotasks();
    report("view", { snapshot: getView(), pending: unstable_hasPendingWork() });
  };
};
