import { Component, createElement, startTransition } from "react";
import { DiscreteEventPriority } from "react-reconciler/constants.js";
import {
  log,
  unstable_clearLog,
  unstable_flushAllWithoutAsserting,
  unstable_flushNumberOfYields,
  unstable_hasPendingWork,
} from "scheduler";

const ignoreError = () => {};

export const createDriver = (host) => {
  const root = host.createRoot({
    onCaughtError: ignoreError,
    onUncaughtError: ignoreError,
    onRecoverableError: ignoreError,
  });
  let levels = [];
  let label = 0;
  let isThrowing = false;
  let isSliced = false;

  const Chain = (props) => {
    levels.push(props.level);
    log(String(props.level));
    if (props.level > 1)
      return createElement(Chain, { level: props.level - 1, label: props.label });
    if (isThrowing) throw new Error("unwind");
    return createElement("render-leaf", { label: String(props.label) });
  };
  class Boundary extends Component {
    state = { hasFailed: false };
    static getDerivedStateFromError() {
      return { hasFailed: true };
    }
    render() {
      return this.state.hasFailed ? createElement("render-fallback") : this.props.children;
    }
  }

  const renderNext = () => {
    label += 1;
    root.render(createElement(Boundary, null, createElement(Chain, { level: 3, label })));
  };
  renderNext();
  host.flushAll();
  unstable_clearLog();

  const getLabel = () => host.container.children[0].props.label ?? "";
  const reportRun = (input, run) => {
    levels = [];
    const before = getLabel();
    run();
    host.record("render-view", {
      input,
      log: levels.join(","),
      pending: Number(unstable_hasPendingWork()),
      published: Number(getLabel() !== before),
      fallback: Number(host.container.children[0].type === "render-fallback"),
    });
  };
  const flushTasks = () => {
    unstable_flushAllWithoutAsserting();
    host.flushMicrotasks();
  };
  const renderNow = () => {
    host.runWithPriority(DiscreteEventPriority, renderNext);
    host.flushMicrotasks();
  };
  const renderSlice = () => {
    unstable_clearLog();
    if (!isSliced) startTransition(renderNext);
    host.flushMicrotasks();
    unstable_flushNumberOfYields(1);
  };
  const finishRender = () => reportRun("flush", flushTasks);
  const restartRender = () => {
    reportRun("sync", renderNow);
    finishRender();
  };
  const runs = {
    complete: finishRender,
    begin: restartRender,
    restart: restartRender,
    yield: () => reportRun("slice", renderSlice),
    unwind: () => {
      isThrowing = true;
      reportRun("throw", () => {
        renderNow();
        flushTasks();
      });
      isThrowing = false;
    },
  };
  return (step) => {
    runs[step.op]();
    isSliced = step.op === "yield" && unstable_hasPendingWork();
  };
};
