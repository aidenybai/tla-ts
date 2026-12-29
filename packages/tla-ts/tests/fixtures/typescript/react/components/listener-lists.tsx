import { useLayoutEffect, useRef } from "react";

type Listen = (add: (name: string) => void) => void;

const Heard = (props: { id: string; listen: Listen }) => {
  const log = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const write = (text: string) => {
      if (log.current !== null) log.current.textContent = text;
    };
    window.addEventListener("click", () => write(""), true);
    props.listen((name) => write(`${log.current?.textContent}${name} `));
  }, []);
  return (
    <button>
      <i id={props.id} ref={log} />
    </button>
  );
};

export const Once = () => (
  <Heard
    id="once"
    listen={(add) => document.addEventListener("click", () => add("once"), { once: true })}
  />
);

export const Twice = () => (
  <Heard
    id="twice"
    listen={(add) => {
      const hear = (event: Event) => add(`phase-${event.eventPhase}`);
      document.addEventListener("click", hear);
      document.addEventListener("click", hear, { once: true });
      document.addEventListener("click", hear, { capture: true });
    }}
  />
);

export const Signal = () => (
  <Heard
    id="signal"
    listen={(add) => {
      const controller = new AbortController();
      document.addEventListener("click", () => add("aborted"), { signal: AbortSignal.abort() });
      document.addEventListener(
        "click",
        () => {
          add("first");
          controller.abort();
        },
        { signal: controller.signal },
      );
      document.addEventListener("click", () => add("second"), { signal: controller.signal });
    }}
  />
);

export const Removed = () => (
  <Heard
    id="removed"
    listen={(add) => {
      const hear = () => add("second");
      document.addEventListener("click", () => {
        add("first");
        document.removeEventListener("click", hear);
      });
      document.addEventListener("click", hear);
    }}
  />
);

export const Added = () => (
  <Heard
    id="added"
    listen={(add) => {
      const hear = () => add("added");
      document.addEventListener("click", () => {
        add("first");
        document.addEventListener("click", hear);
      });
    }}
  />
);

export const Listener = () => (
  <Heard
    id="listener"
    listen={(add) => {
      const listener = { name: "object", handleEvent: () => add(listener.name) };
      document.addEventListener("click", listener);
      document.addEventListener("click", null);
      document.addEventListener("click", function (event) {
        add(String(this === event.currentTarget));
      });
    }}
  />
);

const HEARD_IN_CHROME = new Map([
  ["once", ["once "]],
  ["twice", ["phase-1 phase-3 "]],
  ["signal", ["first "]],
  ["removed", ["first "]],
  ["added", ["first ", "first added "]],
  ["listener", ["object true "]],
]);

export const hearsAsInChrome = () => {
  const log = document.querySelector("i");
  const text = log?.textContent ?? "";
  return text === "" || HEARD_IN_CHROME.get(log?.getAttribute("id") ?? "")?.includes(text) === true;
};
