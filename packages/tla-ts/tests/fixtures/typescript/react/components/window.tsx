import { type RefObject, useLayoutEffect, useRef } from "react";

const useLog = (type: "click" | "focus", stopped?: "document") => {
  const log = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const removals = (["window", "document", "body"] as const).flatMap((name) => {
      const target = name === "window" ? window : name === "document" ? document : document.body;
      return [true, false].map((isCapture) => {
        const add = (event: Event) => {
          addName(log, isCapture ? `${name}:capture` : name);
          if (name === stopped && !isCapture) event.stopPropagation();
        };
        target.addEventListener(type, add, isCapture);
        return () => target.removeEventListener(type, add, isCapture);
      });
    });
    return () => removals.forEach((remove) => remove());
  }, []);
  return log;
};

const addName = (log: RefObject<HTMLElement | null>, name: string) => {
  if (log.current === null) return;
  log.current.textContent =
    name === "window:capture" ? name : `${log.current.textContent}, ${name}`;
};

export function Order() {
  const log = useLog("click");
  return (
    <button onClick={() => addName(log, "react")}>
      <i id="order" ref={log} />
    </button>
  );
}

export function Stopped() {
  const log = useLog("click", "document");
  return (
    <button onClick={() => addName(log, "react")}>
      <i id="stopped" ref={log} />
    </button>
  );
}

export function Focused() {
  const log = useLog("focus");
  return (
    <button onFocus={() => addName(log, "react")}>
      <i id="focused" ref={log} />
    </button>
  );
}

const ORDER = "window:capture, document:capture, body:capture, react, body, document";

const READ_IN_CHROME = new Map([
  ["order", `${ORDER}, window`],
  ["stopped", ORDER],
  ["focused", "window:capture, document:capture, body:capture, react"],
]);

export const runsAsInChrome = () => {
  const log = document.querySelector("i");
  return (
    log === null ||
    log.textContent === "" ||
    log.textContent === READ_IN_CHROME.get(log.getAttribute("id") ?? "")
  );
};
