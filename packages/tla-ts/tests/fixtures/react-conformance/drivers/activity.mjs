import {
  Activity,
  createElement,
  Fragment,
  startTransition,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { unstable_flushUntilNextPaint } from "scheduler";

const RENDERED_MODES = {
  visible: {},
  hide: { outer: "hidden" },
  "hidden-mount": { outer: "hidden" },
  "nested-hidden": { outer: "hidden", inner: "hidden" },
  reveal: { outer: "visible" },
  "urgent-reveal": { outer: "visible" },
  "outer-reveal": { outer: "visible" },
  "outer-reveal-again": { outer: "visible" },
  "outer-hide": { outer: "hidden" },
  "inner-reveal": { inner: "visible" },
  "inner-hide": { inner: "hidden" },
};

const UNFLUSHED_STEPS = new Set([
  "hidden-mount",
  "nested-hidden",
  "urgent-reveal",
  "ordinary-pair",
  "transition-pair",
]);

export const createDriver = (host) => {
  const root = host.createRoot();
  let modes = { outer: "visible", inner: "visible" };
  let stepName;
  let setInside;
  let setOutside;

  const report = (op, payload) =>
    host.record("activity", { step: stepName, op, payload: JSON.stringify(payload) });

  const Inside = () => {
    const [state, setState] = useState(0);
    setInside = setState;
    useLayoutEffect(() => {
      report("layout", "setup");
      return () => report("layout", "cleanup");
    }, []);
    useEffect(() => {
      report("passive", "setup");
      return () => report("passive", "cleanup");
    }, []);
    report("render", state);
    return createElement("inside", { state });
  };
  const Outside = () => {
    const [state, setState] = useState(0);
    setOutside = setState;
    return createElement("outside", { state });
  };

  const getView = () => {
    const inside = host.container.children.find((child) => child.type === "inside");
    const outside = host.container.children.find((child) => child.type === "outside");
    return {
      shown: inside !== undefined && !inside.hidden,
      inside: inside?.props.state ?? null,
      outside: outside?.props.state ?? null,
    };
  };
  host.onPublish(() => report("publish", getView()));

  const renderTree = (isNested) => {
    const inside = createElement(Inside);
    root.renderSync(
      createElement(
        Fragment,
        null,
        createElement(Outside),
        createElement(
          Activity,
          { mode: modes.outer },
          isNested ? createElement(Activity, { mode: modes.inner }, inside) : inside,
        ),
      ),
    );
  };

  return (step) => {
    stepName = step.op;
    report("begin", step.op);
    if (step.op in RENDERED_MODES) {
      modes = { ...modes, ...RENDERED_MODES[step.op] };
      renderTree(step.id === "nested");
    }
    if (step.op === "increment") host.flushSync(() => setInside((state) => state + 3));
    if (step.op === "hidden-increment") setInside((state) => state + 5);
    if (step.op === "ordinary-pair") {
      setOutside(1);
      setInside(1);
      host.flushMicrotasks();
      unstable_flushUntilNextPaint();
    }
    if (step.op === "transition-pair")
      startTransition(() => {
        setOutside(2);
        setInside(2);
      });
    if (!UNFLUSHED_STEPS.has(step.op)) host.flushAll();
    report("view", getView());
  };
};
