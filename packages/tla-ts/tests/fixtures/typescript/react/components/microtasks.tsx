import {
  startTransition,
  type ReactNode,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

type Log = RefObject<HTMLElement | null>;

const add = (log: Log, name: string) => {
  if (log.current !== null) log.current.textContent += `${name} `;
};

const getShown = () => document.querySelector("b")?.textContent;

const listen = (target: EventTarget, type: string, listener: (event: Event) => void) => {
  target.addEventListener(type, listener);
  return () => target.removeEventListener(type, listener);
};

const Shown = (props: { id: string; log: Log; text: ReactNode }) => {
  useLayoutEffect(() => {
    const clear = () => {
      if (props.log.current !== null) props.log.current.textContent = "";
    };
    window.addEventListener("click", clear, true);
    return () => window.removeEventListener("click", clear, true);
  }, []);
  return (
    <>
      <b>{props.text}</b>
      <i id={props.id} ref={props.log} />
    </>
  );
};

export function Menu() {
  const log = useRef<HTMLElement>(null);
  const [isOpen, setOpen] = useState(false);
  useLayoutEffect(
    () =>
      isOpen
        ? listen(document, "click", () => {
            add(log, "closed");
            setOpen(false);
          })
        : undefined,
    [isOpen],
  );
  return (
    <p>
      <button
        onClick={() => {
          add(log, "opened");
          setOpen(true);
        }}
      />
      <Shown id="menu" log={log} text={isOpen ? "open" : "shut"} />
    </p>
  );
}

export function Captured() {
  const log = useRef<HTMLElement>(null);
  const [isOn, setOn] = useState(false);
  return (
    <p onClickCapture={() => setOn(!isOn)}>
      <button onClick={() => add(log, isOn ? "on" : "off")} />
      <Shown id={isOn ? "captured-on" : "captured-off"} log={log} text={isOn ? "on" : "off"} />
    </p>
  );
}

export function Dispatched() {
  const log = useRef<HTMLElement>(null);
  const [isOn, setOn] = useState(false);
  useLayoutEffect(() => {
    const first = listen(document, "ping", () => {
      void Promise.resolve().then(() => add(log, `promise-${getShown()}`));
      setOn(true);
      add(log, "first");
    });
    const second = listen(document, "ping", () => add(log, `second-${getShown()}`));
    return () => {
      first();
      second();
    };
  }, []);
  return (
    <p>
      <button
        onClick={() => {
          setOn(false);
          const event = document.createEvent("Event");
          event.initEvent("ping", true, true);
          document.dispatchEvent(event);
          add(log, `after-${getShown()}`);
        }}
      />
      <Shown id="dispatched" log={log} text={isOn ? "on" : "off"} />
    </p>
  );
}

export function Promised() {
  const log = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const first = listen(document, "click", () => {
      add(log, "first");
      void Promise.resolve().then(() => {
        add(log, "promise-1");
        void Promise.resolve().then(() => add(log, "promise-2"));
      });
    });
    const second = listen(document, "click", () => add(log, "second"));
    return () => {
      first();
      second();
    };
  }, []);
  return (
    <p>
      <button />
      <Shown id="promised" log={log} text="" />
    </p>
  );
}

export function DispatchedLater() {
  const log = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const removals = [
      listen(document, "click", () => {
        void Promise.resolve().then(() => {
          const event = document.createEvent("Event");
          event.initEvent("ping", true, true);
          document.dispatchEvent(event);
          add(log, "after");
        });
      }),
      listen(document, "click", () => add(log, "last")),
      listen(document, "ping", () => {
        add(log, "first");
        void Promise.resolve().then(() => add(log, "promise"));
      }),
      listen(document, "ping", () => add(log, "second")),
    ];
    return () => removals.forEach((remove) => remove());
  }, []);
  return (
    <p>
      <button />
      <Shown id="dispatched-later" log={log} text="" />
    </p>
  );
}

export function Transition() {
  const log = useRef<HTMLElement>(null);
  const [now, setNow] = useState(false);
  const [later, setLater] = useState(false);
  useLayoutEffect(() => listen(document, "click", () => add(log, `document-${getShown()}`)), []);
  return (
    <p>
      <button
        onClick={() => {
          startTransition(() => setLater(!later));
          setNow(!now);
        }}
      />
      <Shown id={`transition-${now}`} log={log} text={`${now}-${later}`} />
    </p>
  );
}

export function Removed() {
  const log = useRef<HTMLElement>(null);
  const [isOn, setOn] = useState(true);
  useLayoutEffect(() => {
    const turnOff = () => {
      add(log, "first");
      setOn(false);
    };
    document.addEventListener("click", turnOff, { once: true });
    return () => document.removeEventListener("click", turnOff);
  }, []);
  useLayoutEffect(
    () => (isOn ? listen(document, "click", () => add(log, "second")) : undefined),
    [isOn],
  );
  return (
    <p>
      <button />
      <Shown id="removed" log={log} text="" />
    </p>
  );
}

const LOGGED_IN_CHROME = new Map([
  ["menu", ["opened closed "]],
  ["captured-on", ["on "]],
  ["captured-off", ["off "]],
  [
    "dispatched",
    ["first second-off after-off promise-off ", "first second-on after-on promise-on "],
  ],
  ["promised", ["first promise-1 promise-2 second "]],
  ["dispatched-later", ["first second after promise last "]],
  ["transition-true", ["document-true-false ", "document-true-true "]],
  ["transition-false", ["document-false-true ", "document-false-false "]],
  ["removed", ["first "]],
]);

export const logsAsInChrome = () => {
  const log = document.querySelector("i");
  const text = log?.textContent ?? "";
  return (
    text === "" || LOGGED_IN_CHROME.get(log?.getAttribute("id") ?? "")?.includes(text) === true
  );
};
