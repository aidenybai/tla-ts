import { createElement, createRef, useEffect, useLayoutEffect } from "react";

const getId = (instance) => instance?.props.id ?? "clear";

export const createDriver = (host) => {
  const root = host.createRoot();
  const objectRefs = [];
  const attached = new Map();
  const children = new Map();
  let events = [];

  const getHeld = () => {
    const live = host.container.children[0];
    const held = [...objectRefs.map((ref) => ref.current), ...attached.values()].filter(Boolean);
    if (held.length === 0) return "clear";
    return held.length === 1 && held[0] === live ? getId(live) : "stale";
  };
  const report = (op, value) =>
    events.push({ op, live: getId(host.container.children[0]), held: getHeld(), value });
  host.onCommit((phase) => report(phase, 0));

  const createObjectRef = () => {
    const ref = createRef();
    objectRefs.push(ref);
    return ref;
  };
  const createCallbackRef = (key) => (instance) => {
    attached.set(key, instance);
    report("attach", getId(instance));
    return () => {
      attached.delete(key);
      report("detach", getId(instance));
    };
  };
  const getChild = (id, kind) => {
    const key = `${id}:${kind}`;
    const child =
      children.get(key) ??
      createElement("effects-refs-child", {
        key,
        id,
        ref: kind === "object" ? createObjectRef() : createCallbackRef(key),
      });
    children.set(key, child);
    return child;
  };

  const Owner = (props) => {
    useLayoutEffect(() => {
      report("layout-setup", props.dep);
      return () => report("layout-clean", props.dep);
    }, [props.dep]);
    useEffect(() => {
      report("passive-setup", props.dep);
      return () => report("passive-clean", props.dep);
    }, [props.dep]);
    return getChild(props.id, props.kind);
  };

  return (step) => {
    events = [];
    root.renderSync(step.id === "clear" ? null : createElement(Owner, step));
    host.flushAll();
    report("end", 0);
    host.record("effects-refs", { payload: JSON.stringify(events) });
  };
};
