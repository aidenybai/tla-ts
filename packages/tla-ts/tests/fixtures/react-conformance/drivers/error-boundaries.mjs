import { Component, createElement, useState } from "react";

const THROWS_LEFT = { fail: Infinity, transient: 1 };

export const createDriver = (host) => {
  const childError = new Error("child");
  const fallbackError = new Error("fallback");
  let stepName;
  let setValue;
  let throwsLeft = 0;
  let boundaryKey = 0;

  const report = (op, payload) =>
    host.record("error-boundaries", { step: stepName, op, payload: JSON.stringify(payload) });
  const createErrorReport = (channel) => (error, info) =>
    report("report", {
      channel,
      message: error.message,
      cause: error.cause?.message ?? null,
      stack: typeof info.componentStack === "string",
    });
  const root = host.createRoot({
    onCaughtError: createErrorReport("caught"),
    onUncaughtError: createErrorReport("uncaught"),
    onRecoverableError: createErrorReport("recoverable"),
  });

  class Boundary extends Component {
    state = { hasFailed: false };
    static getDerivedStateFromError() {
      return { hasFailed: true };
    }
    componentDidCatch(error) {
      report("caught-by", [this.props.position, error.message]);
    }
    render() {
      if (!this.state.hasFailed) return this.props.children;
      if (this.props.isFallbackBroken) throw fallbackError;
      return createElement("fallback", { value: this.props.position });
    }
  }
  class PassThrough extends Component {
    render() {
      return this.props.children;
    }
  }
  const Child = () => {
    const [value, setState] = useState(7);
    setValue = setState;
    if (throwsLeft > 0) {
      throwsLeft -= 1;
      report("throw", "child");
      throw childError;
    }
    return createElement("child", { value });
  };
  const createTree = (id) => {
    const child = createElement(Child);
    if (id === "uncaught-and-remount") return child;
    return createElement(
      Boundary,
      { key: boundaryKey, position: 3 },
      createElement(
        Boundary,
        { position: 2, isFallbackBroken: id === "fallback-throws" },
        createElement(PassThrough, null, child),
      ),
    );
  };

  const getView = () =>
    host.container.children.map((child) => [child.type, child.props.value, Boolean(child.hidden)]);
  host.onPublish(() => report("publish", getView()));

  return (step) => {
    stepName = step.op;
    report("begin", step.op);
    throwsLeft = THROWS_LEFT[step.op] ?? 0;
    if (step.op === "replace-key") boundaryKey += 1;
    if (step.op === "increment") host.flushSync(() => setValue(9));
    else if (step.op in THROWS_LEFT) root.render(createTree(step.id));
    else root.renderSync(createTree(step.id));
    host.flushAll();
    report("view", getView());
  };
};
