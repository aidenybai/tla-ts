import { createElement, useEffect, useLayoutEffect } from "react";

const MOST_CODES = 6;

const takeCodes = (codes) => {
  const taken = codes.splice(0);
  return Array.from({ length: MOST_CODES }, (_value, index) => taken[index] ?? 0);
};

export const createDriver = (host) => {
  const root = host.createRoot();
  const layoutCodes = [];
  const passiveCodes = [];
  let deps = [0, 0, 0];
  let isShown = false;
  let Effects;

  const createEffects = (kinds) => () => {
    kinds.forEach((kind, slot) => {
      const addCodes = (codes) => () => {
        codes.push(slot + 4);
        return () => codes.push(slot + 1);
      };
      if (kind === "layout") useLayoutEffect(addCodes(layoutCodes), [deps[slot]]);
      if (kind === "passive") useEffect(addCodes(passiveCodes), [deps[slot]]);
    });
    return null;
  };
  const App = () => (isShown ? createElement(Effects) : null);

  const renderApp = () => {
    root.render(createElement(App));
    host.flushAll();
    host.record("effects-layout", { codes: takeCodes(layoutCodes) });
  };
  const showWithDeps = (step) => {
    deps = step.deps;
    isShown = true;
    renderApp();
  };
  const runs = {
    arrange: (step) => {
      Effects = createEffects(step.kinds);
      const [k0, k1, k2] = step.kinds;
      host.record("effects-arrange", { k0, k1, k2 });
    },
    mount: showWithDeps,
    update: showWithDeps,
    unmount: () => {
      isShown = false;
      renderApp();
    },
    passive: () => {
      host.flushAll();
      host.record("effects-passive", { codes: takeCodes(passiveCodes) });
    },
  };
  return (step) => runs[step.op](step);
};
