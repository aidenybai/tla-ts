import { createElement, Fragment } from "react";

export const createDriver = (host) => {
  host.createRoot().render(createElement(Fragment));
  return () => {
    host.flushAll();
    host.record("idle", host.container.children.length);
  };
};
