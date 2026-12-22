import {
  createElement,
  startTransition,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
} from "react";
import {
  log,
  unstable_clearLog,
  unstable_flushAllWithoutAsserting,
  unstable_flushNumberOfYields,
  unstable_flushUntilNextPaint,
  unstable_hasPendingWork,
} from "scheduler";

export const createDriver = (host) => {
  const root = host.createRoot();
  let events = [];

  const getScreen = () => {
    const parent = host.container.children[0];
    return parent === undefined
      ? []
      : [parent.props.value, ...parent.children.map((child) => child.props.value)];
  };
  host.onCommit((phase) => events.push({ type: phase, screen: getScreen() }));

  const useReportedEffects = (node, value) => {
    const createSetup = (kind) => () => {
      events.push({ type: `${kind}-setup`, node, value, screen: getScreen() });
      return () => events.push({ type: `${kind}-clean`, node, value, screen: getScreen() });
    };
    useLayoutEffect(createSetup("layout"), [value]);
    useEffect(createSetup("passive"), [value]);
  };
  const Child = (props) => {
    events.push({ type: "render", node: 2, value: props.value });
    log("child");
    useReportedEffects(2, props.value);
    return createElement("cycle-child", { value: props.value });
  };
  const Parent = (props) => {
    const [value, childValue] = props.values;
    events.push({ type: "render", node: 1, value });
    log("parent");
    useInsertionEffect(() => {
      if (props.hasInsertion) events.push({ type: "insertion", node: 1 });
    }, [props.hasInsertion]);
    useReportedEffects(1, value);
    return createElement(
      "cycle-parent",
      { value },
      childValue === undefined ? null : createElement(Child, { value: childValue }),
    );
  };

  return (step) => {
    events = [];
    const before = getScreen();
    unstable_clearLog();
    if (step.values !== undefined) {
      const element =
        step.values.length === 0
          ? null
          : createElement(Parent, { values: step.values, hasInsertion: step.hasInsertion });
      if (step.op === "sync") root.renderSync(element);
      else startTransition(() => root.render(element));
      host.flushMicrotasks();
    }
    if (step.op === "slice") unstable_flushNumberOfYields(1);
    else if (step.op === "paint") unstable_flushUntilNextPaint();
    else unstable_flushAllWithoutAsserting();
    host.record("cycle-window", {
      data: JSON.stringify({
        op: step.op,
        before,
        log: events,
        after: getScreen(),
        pending: unstable_hasPendingWork(),
      }),
    });
  };
};
