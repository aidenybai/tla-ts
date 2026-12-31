import { useLayoutEffect, useRef, useState } from "react";

export function Focused() {
  const log = useRef<HTMLElement>(null);
  const [isOn, setOn] = useState(false);
  useLayoutEffect(() => {
    const read = () => {
      if (log.current !== null)
        log.current.textContent = `document-${document.querySelector("b")?.textContent}`;
    };
    document.addEventListener("focusin", read);
    return () => document.removeEventListener("focusin", read);
  }, []);
  return (
    <button onFocus={() => setOn(true)} onBlur={() => setOn(false)}>
      <b>{isOn ? "on" : "off"}</b>
      <i ref={log} />
    </button>
  );
}

export function FocusedByCode() {
  const log = useRef<HTMLElement>(null);
  const other = useRef<HTMLButtonElement>(null);
  const [isOn, setOn] = useState(false);
  return (
    <p>
      <button
        onClick={() => {
          other.current?.focus();
          if (log.current !== null)
            log.current.textContent = `after-${document.querySelector("b")?.textContent}`;
        }}
      />
      <button ref={other} onFocus={() => setOn(true)} onBlur={() => setOn(false)}>
        <b>{isOn ? "on" : "off"}</b>
        <i ref={log} />
      </button>
    </p>
  );
}

export function Throwing() {
  const log = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const add = (name: string) => {
      if (log.current !== null) log.current.textContent += `${name} `;
    };
    window.addEventListener("error", (event) => {
      event.preventDefault();
      add("error");
      void Promise.resolve().then(() => add("promise-of-error"));
    });
    document.addEventListener("click", () => {
      void Promise.resolve().then(() => add("promise"));
      if (log.current !== null) log.current.textContent = "first ";
      throw new Error("no");
    });
    document.addEventListener("click", () => add("second"));
  }, []);
  return (
    <button>
      <i ref={log} />
    </button>
  );
}

const LOGGED_IN_CHROME = [
  "",
  "document-on",
  "after-off",
  "first error promise promise-of-error second ",
];

export const logsAsInChrome = () =>
  LOGGED_IN_CHROME.includes(document.querySelector("i")?.textContent ?? "");
