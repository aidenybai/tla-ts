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

export const Repeated = () => (
  <Heard
    id="repeated"
    listen={(add) => {
      const ping = () => {
        const event = document.createEvent("Event");
        event.initEvent("ping", false, false);
        document.dispatchEvent(event);
      };
      const hear = () => {
        add("ping");
        ping();
      };
      document.addEventListener("ping", hear, { once: true });
      document.addEventListener("click", ping);
    }}
  />
);

export const Mismatched = () => (
  <Heard
    id="mismatched"
    listen={(add) => {
      const hear = (event: Event) => add(`phase-${event.eventPhase}`);
      document.addEventListener("click", hear);
      document.removeEventListener("click", hear, true);
      document.addEventListener("click", hear, true);
      document.removeEventListener("click", hear, { capture: false });
    }}
  />
);

export const Passive = () => (
  <Heard
    id="passive"
    listen={(add) => {
      const prevent = (event: Event) => {
        event.preventDefault();
        add(String(event.defaultPrevented));
      };
      document.addEventListener("click", prevent, { passive: true });
      document.body.addEventListener("click", prevent, { passive: true });
      window.addEventListener("click", prevent);
    }}
  />
);

export const Signal = () => (
  <Heard
    id="signal"
    listen={(add) => {
      const controller = new AbortController();
      document.addEventListener("click", () =>
        document.addEventListener("click", () => add("aborted"), { signal: AbortSignal.abort() }),
      );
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

export const Readded = () => (
  <Heard
    id="readded"
    listen={(add) => {
      const controller = new AbortController();
      const hear = () => add("second");
      document.addEventListener("click", hear, { signal: controller.signal });
      document.removeEventListener("click", hear);
      document.addEventListener("click", () => {
        add("first");
        controller.abort();
      });
      document.addEventListener("click", hear);
    }}
  />
);

export const Renewed = () => (
  <Heard
    id="renewed"
    listen={(add) => {
      const controller = new AbortController();
      const hear = () => add("heard");
      controller.signal.addEventListener("abort", () => document.addEventListener("click", hear));
      document.addEventListener("click", hear, { signal: controller.signal });
      document.addEventListener("click", () => {
        add("first");
        controller.abort();
      });
    }}
  />
);

export const Aborting = () => (
  <Heard
    id="aborting"
    listen={(add) => {
      const controller = new AbortController();
      controller.signal.addEventListener("abort", () => {
        add("abort");
        const event = document.createEvent("Event");
        event.initEvent("ping", false, false);
        document.dispatchEvent(event);
      });
      document.addEventListener("ping", () => add("ping"), { signal: controller.signal });
      document.addEventListener("click", () => controller.abort());
    }}
  />
);

export const Refused = () => (
  <Heard
    id="refused"
    listen={(add) =>
      document.addEventListener("click", () => {
        for (const method of ["addEventListener", "removeEventListener"] as const) {
          try {
            document[method]("click", "add" as never);
          } catch (error) {
            add(String(error));
          }
        }
      })
    }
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
  ["repeated", ["ping "]],
  ["mismatched", ["phase-1 "]],
  ["passive", ["false false true "]],
  ["signal", ["first "]],
  ["readded", ["first "]],
  ["renewed", ["heard first ", "first heard "]],
  ["aborting", ["abort "]],
  [
    "refused",
    [
      "TypeError: Failed to execute 'addEventListener' on 'EventTarget': parameter 2 is not of type 'Object'. TypeError: Failed to execute 'removeEventListener' on 'EventTarget': parameter 2 is not of type 'Object'. ",
    ],
  ],
  ["removed", ["first "]],
  ["added", ["first ", "first added "]],
  ["listener", ["object true "]],
]);

export const hearsAsInChrome = () => {
  const log = document.querySelector("i");
  const text = log?.textContent ?? "";
  return text === "" || HEARD_IN_CHROME.get(log?.getAttribute("id") ?? "")?.includes(text) === true;
};
