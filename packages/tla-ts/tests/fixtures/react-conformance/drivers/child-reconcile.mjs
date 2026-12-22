import { createElement, useLayoutEffect, useState } from "react";

export const createDriver = (host) => {
  const root = host.createRoot();
  let stepIndex = 0;
  let lastLifetime = 0;

  const report = (op, payload) =>
    host.record("child-reconcile", { step: stepIndex, op, payload: JSON.stringify(payload) });
  const getView = () =>
    host.container.children.map((child) => [child.props.description, child.props.lifetime]);
  host.onPublish(() => report("publish", getView()));

  const useItem = (props) => {
    const [lifetime] = useState(() => {
      lastLifetime += 1;
      return lastLifetime;
    });
    useLayoutEffect(() => {
      report("start", lifetime);
      return () => report("end", lifetime);
    }, [lifetime]);
    return createElement("item", { description: props.description, lifetime });
  };
  const ItemA = (props) => useItem(props);
  const ItemB = (props) => useItem(props);
  const List = (props) =>
    props.requested.map((description) =>
      createElement(description[1] === "A" ? ItemA : ItemB, { key: description[0], description }),
    );

  return (step) => {
    report("before", getView());
    root.renderSync(createElement(List, { requested: step.requested }));
    host.flushAll();
    report("settled", getView());
    stepIndex += 1;
  };
};
