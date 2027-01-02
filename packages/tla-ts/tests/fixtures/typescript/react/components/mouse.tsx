import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const TYPES = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const;

export function Pressed() {
  const log = useRef<HTMLElement>(null);
  const [isDown, setDown] = useState(false);
  useLayoutEffect(() => {
    for (const type of TYPES)
      document.addEventListener(type, (event) => {
        if (log.current === null) return;
        if (type === "pointerdown") log.current.textContent = "";
        log.current.textContent += `${type}-${event.button}-${event.buttons}-${document.querySelector("b")?.textContent} `;
      });
  }, []);
  return (
    <button onPointerDown={() => setDown(true)} onMouseUp={() => setDown(false)}>
      <b>{isDown ? "down" : "up"}</b>
      <i id="pressed" ref={log} />
    </button>
  );
}

export function Pointer() {
  const [text, setText] = useState("");
  return (
    <button
      onPointerDown={(event) =>
        setText(`${event.pointerId}-${event.pointerType}-${event.isPrimary} `)
      }
      onPointerUp={(event) =>
        setText((shown) => `${shown}${event.pointerId}-${event.pointerType}-${event.isPrimary} `)
      }
    >
      <i id="pointer">{text}</i>
    </button>
  );
}

export function Prevented() {
  const [text, setText] = useState("");
  const add = (event: { type: string }) => setText((shown) => `${shown}${event.type} `);
  return (
    <button
      onPointerDown={(event) => {
        event.preventDefault();
        setText("pointerdown ");
      }}
      onMouseDown={add}
      onPointerUp={add}
      onMouseUp={add}
      onClick={add}
    >
      <i id="prevented">{text}</i>
    </button>
  );
}

export function Disabled() {
  const log = useRef<HTMLElement>(null);
  const [isOff, setOff] = useState(false);
  const add = (event: { type: string }) => {
    if (log.current !== null) log.current.textContent += `${event.type} `;
  };
  useLayoutEffect(() => {
    const clear = () => {
      if (log.current !== null) log.current.textContent = "";
    };
    window.addEventListener("pointerdown", clear, true);
    return () => window.removeEventListener("pointerdown", clear, true);
  }, []);
  return (
    <section onPointerUp={add} onMouseDown={add} onMouseUp={add} onClick={add}>
      <button
        disabled={isOff}
        onPointerDown={(event) => {
          add(event);
          setOff(true);
        }}
      />
      <i id="disabled" ref={log} />
    </section>
  );
}

export function Closed() {
  const [isOpen, setOpen] = useState(true);
  return (
    <p>
      {isOpen ? <button onPointerDown={() => setOpen(false)} /> : createPortal(null, document.body)}
      <i>{isOpen ? "" : "closed"}</i>
    </p>
  );
}

const LOGGED_IN_CHROME = new Map([
  [
    "pressed",
    ["pointerdown-0-1-down mousedown-0-1-down pointerup-0-0-down mouseup-0-0-up click-0-0-up "],
  ],
  ["pointer", ["1-mouse-true 1-mouse-true "]],
  ["prevented", ["pointerdown pointerup click "]],
  ["disabled", ["pointerdown pointerup ", "mousedown pointerup mouseup click "]],
]);

export const logsAsInChrome = () => {
  const log = document.querySelector("i");
  const text = log?.textContent ?? "";
  return (
    text === "" || LOGGED_IN_CHROME.get(log?.getAttribute("id") ?? "")?.includes(text) === true
  );
};
