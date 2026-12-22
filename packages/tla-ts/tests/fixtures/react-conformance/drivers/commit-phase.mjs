import {
  Component,
  createElement,
  startTransition,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { DiscreteEventPriority } from "react-reconciler/constants.js";
import {
  log,
  unstable_clearLog,
  unstable_flushAllWithoutAsserting,
  unstable_flushNumberOfYields,
  unstable_hasPendingWork,
} from "scheduler";

export const createDriver = (host) => {
  const root = host.createRoot();
  let phases = [];
  let setValue;

  const recordPhase = (phase) => host.record("commit-phase", { phase });

  class Snapshot extends Component {
    getSnapshotBeforeUpdate() {
      recordPhase("snapshot");
      return null;
    }
    componentDidUpdate() {}
    render() {
      return this.props.children;
    }
  }
  const Screen = () => {
    const [value, setState] = useState(0);
    setValue = setState;
    useLayoutEffect(() => {
      phases.push("layout");
      recordPhase("layout");
      log("layout");
    });
    useEffect(() => {
      phases.push("passive");
      recordPhase("passive");
    });
    return createElement(Snapshot, null, createElement("commit-mark", { value: String(value) }));
  };
  root.render(createElement(Screen));
  host.flushAll();
  phases = [];
  recordPhase("ready");

  const increment = () => setValue((value) => value + 1);
  const incrementNow = () => host.runWithPriority(DiscreteEventPriority, increment);
  const runs = {
    begin: (step) => {
      phases = [];
      if (step.lane === "sync") incrementNow();
      else startTransition(increment);
      host.flushMicrotasks();
    },
    layout: () => {
      unstable_clearLog();
      unstable_flushNumberOfYields(1);
      host.flushMicrotasks();
    },
    pause: () => {
      unstable_clearLog();
      unstable_flushNumberOfYields(1);
      return { pending: Number(unstable_hasPendingWork()) };
    },
    discrete: () => {
      incrementNow();
      host.flushMicrotasks();
    },
    flush: () => {
      unstable_flushAllWithoutAsserting();
      host.flushMicrotasks();
    },
    again: () => {
      incrementNow();
      host.flushAll();
    },
  };
  return (step) => {
    const fields = runs[step.op](step);
    host.record("commit-view", { op: step.op, log: phases.join(","), ...fields });
  };
};
