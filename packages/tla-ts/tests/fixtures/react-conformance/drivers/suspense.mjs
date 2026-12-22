import { createElement, Suspense, useLayoutEffect, useState } from "react";
import { unstable_advanceTime } from "scheduler";
import { waitForImmediate } from "../host.mjs";

const NEEDS = { show: [], "wait-a": ["a"], "wait-both": ["a", "b"] };
const SETTLED = { "settle-a": "a", "settle-b": "b" };

export const createDriver = (host) => {
  const root = host.createRoot();
  let stepName;
  let lastIdentity = 0;

  const report = (op, payload) =>
    host.record("suspense", { step: stepName, op, payload: JSON.stringify(payload) });
  const getView = () =>
    host.container.children.map((child) => [
      child.type,
      child.props.identity ?? null,
      Boolean(child.hidden),
    ]);
  host.onPublish(() => report("publish", getView()));

  const createResource = (id) => {
    const resource = {
      isReady: false,
      listeners: [],
      then: (resolve) => {
        report("listen", { id });
        if (resource.isReady) resolve();
        else resource.listeners.push(resolve);
      },
    };
    return resource;
  };
  const resources = { a: createResource("a"), b: createResource("b") };

  const Primary = (props) => {
    const [identity] = useState(() => {
      lastIdentity += 1;
      return lastIdentity;
    });
    useLayoutEffect(() => {
      report("setup", { identity });
      return () => report("cleanup", { identity });
    }, [identity]);
    const waiting = props.needs.find((id) => !resources[id].isReady);
    report("attempt", { identity, waiting: waiting ?? null });
    if (waiting !== undefined) throw resources[waiting];
    return createElement("primary", { identity });
  };

  const settleResource = async (id) => {
    unstable_advanceTime(1000);
    const resource = resources[id];
    resource.isReady = true;
    report("settle", { id });
    for (const resolve of resource.listeners.splice(0)) resolve();
    report("after-notify", getView());
    await waitForImmediate();
  };

  return async (step) => {
    stepName = step.op;
    if (step.op in NEEDS)
      root.renderSync(
        createElement(
          Suspense,
          { fallback: createElement("fallback") },
          createElement(Primary, { needs: NEEDS[step.op] }),
        ),
      );
    if (step.op in SETTLED) await settleResource(SETTLED[step.op]);
    host.flushAll();
    report("view", getView());
  };
};
