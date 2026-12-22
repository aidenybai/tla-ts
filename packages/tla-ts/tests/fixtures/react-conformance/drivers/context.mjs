import { createContext, createElement, Fragment, useContext } from "react";

const NO_PARENT = -1;

const setReadings = (children, readings) => {
  for (const child of children) {
    if (child.type === "context-read") readings[child.props.index] = child.props.reading;
    setReadings(child.children, readings);
  }
};

export const createDriver = (host) => {
  const root = host.createRoot();
  const contexts = { a: createContext(0), b: createContext(0) };
  const values = [0, 0, 0];
  let shape;
  let innerProvider;

  const Consumer = (props) => {
    const reading = useContext(contexts[props.name]);
    return createElement("context-read", { index: props.index, reading }, props.children);
  };

  const createChildren = (parent) =>
    shape.parents.flatMap((candidate, index) => (candidate === parent ? [createNode(index)] : []));
  const createNode = (index) => {
    const isReused = index === 1 && shape.isInnerReused;
    if (isReused && innerProvider !== undefined) return innerProvider;
    const children = createChildren(index);
    const name = shape.names[index];
    if (shape.roles[index] === "consumer")
      return createElement(Consumer, { key: index, index, name }, children);
    if (shape.roles[index] === "plain") return createElement(Fragment, { key: index }, children);
    const provider = createElement(contexts[name], { key: index, value: values[index] }, children);
    if (isReused) innerProvider = provider;
    return provider;
  };

  const runs = {
    arrange: (step) => {
      shape = step;
      innerProvider = undefined;
      host.record("context-arrange", { p1: step.parents[1] + 1, p2: step.parents[2] + 1 });
    },
    offer: (step) => {
      if (step.index !== 0 && values[step.index] !== step.value) innerProvider = undefined;
      values[step.index] = step.value;
      host.record("context-offer", { fiber: step.index, value: step.value });
    },
    commit: () => {
      root.render(createElement(Fragment, null, createChildren(NO_PARENT)));
      host.flushAll();
      const readings = [0, 0, 0];
      setReadings(host.container.children, readings);
      host.record("context-commit", { readings });
    },
  };
  return (step) => runs[step.op](step);
};
