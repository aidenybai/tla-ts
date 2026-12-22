import { createElement, createRef, useImperativeHandle } from "react";

export const createDriver = (host) => {
  const root = host.createRoot();
  let isAttached = false;
  let kind = "none";
  let handle = "h1";
  let hostRef = null;
  let current = null;
  let registered = 0;
  let ran = 0;

  const createCallbackRef = () => (value) => {
    registered += 1;
    current = value;
    return () => {
      ran += 1;
      current = null;
    };
  };
  const imperativeRef = createCallbackRef();

  const RefHost = () => {
    useImperativeHandle(kind === "imperative" ? imperativeRef : null, () => handle, [kind, handle]);
    return createElement("ref-host", { ref: hostRef });
  };

  const getHeld = () => {
    if (kind === "imperative") return current ?? "clear";
    const instance = kind === "object" ? hostRef.current : current;
    return instance === null ? "clear" : "instance";
  };
  const setKind = (nextKind) => {
    kind = nextKind;
    hostRef = null;
    if (kind === "object") hostRef = createRef();
    if (kind === "callback") hostRef = createCallbackRef();
  };
  const runs = {
    mount: (step) => {
      isAttached = true;
      handle = "h1";
      setKind(step.kind);
    },
    retarget: (step) => setKind(step.kind),
    "replace-handle": (step) => {
      handle = step.handle;
    },
    unmount: () => {
      isAttached = false;
      setKind("none");
    },
  };
  return (step) => {
    runs[step.op](step);
    root.render(isAttached ? createElement(RefHost) : null);
    host.flushAll();
    host.record("ref-commit", {
      attached: isAttached,
      kind,
      held: getHeld(),
      cleanup: registered !== ran,
      registered,
      ran,
    });
  };
};
